/**
 * 检测作业的编排：UI 与模型工具共用这一份实现。
 *
 * - 作业只存在于本进程；页面通过轮询拿快照。
 * - 取消、超时、单条样本失败都留在样本记录里，不丢失整轮结果。
 * - 同时只允许一个作业，避免 UI 与工具同时打同一批渠道。
 */
import { randomUUID } from 'node:crypto'
import { generateChallenges } from './challenge.js'
import { loadData } from './data.js'
import { runRound, sampleOnce } from './detect.js'
import { analyze } from './detector.js'
import { parseNumbers } from './fingerprint.js'
import { createHistoryStore } from './history.js'
import {
  DEFAULT_LONG_CHARS,
  LONG_CONTEXT_PRESETS,
  withBackground,
  summarizeBatch,
  compareBatches,
  evaluateLongContext,
  DRIFT_THRESHOLDS,
} from './longctx.js'

export const MAX_ROUNDS = 3
export const MAX_SAMPLES = 3

/** 允许的长上下文档位（字符数 = 每道题分摊的合成背景长度）。 */
export const LONG_CHARS_ALLOWED = LONG_CONTEXT_PRESETS.map(preset => preset.chars).filter(chars => chars > 0)

/** 解析长上下文档位参数；非法值抛错由路由返回 400。 */
export const resolveLongMode = (args = {}) => {
  const rawMode = args.mode ?? 'short'
  const mode = rawMode === 'long' ? 'long' : rawMode === 'pair' ? 'pair' : rawMode === 'short' ? 'short' : null
  if (!mode) throw new Error(`未知的检测模式：${rawMode}（可选 short / long / pair）`)
  if (mode === 'short') return { mode: 'short', longChars: 0, longSeed: '' }
  const raw = args.long_chars ?? args.longChars ?? args.chars
  const chars = raw === undefined || raw === null || raw === '' ? DEFAULT_LONG_CHARS : Number(raw)
  if (!LONG_CHARS_ALLOWED.includes(chars)) {
    throw new Error(`长上下文档位只能取 ${LONG_CHARS_ALLOWED.join(' / ')} 字符，收到：${raw}`)
  }
  return { mode, longChars: chars, longSeed: String(args.long_seed ?? args.longSeed ?? 'longctx') }
}

/** 长上下文模式下追加的说明性提示（不改变短批口径）。 */
export const longContextNotes = (mode) => mode === 'short' ? [] : [
  '长上下文模式使用合成背景，只做同一渠道的短批/长批自比对；结论是长度相关线索，不构成身份认证，也不能单独作为换模证据。',
  '长背景会随每道题重复发送，输入 token 明显增加；短批与长批各需至少 2 条可用样本才比对。',
  '长批同样沿用参考库闭集排名，但参考库是无背景短题采集的：长批的“最像”仅作参考，请以短批排名与两批一致性为准。',
  `长上下文 Hellinger 距离按「同长度同空间蒙特卡洛置换零分布」判读：把短批与长批实际有效数字合并后重排 ${DRIFT_THRESHOLDS.permutationRuns} 次，以置换 p ≤ α=${DRIFT_THRESHOLDS.significance} 作为越过显著性阈值（length-drift）的判定线；零分布中位数与 p95 仅作展示、不是判定线。没有可用校准时只展示距离、不判漂移；旧历史记录仍按当时的参考库同长度 null（p95）口径显示。`,
]

/**
 * 把长上下文条目裁剪成对外可见的形态：
 * 默认（includeReplies=false）不返回完整数字序列（numbers），只给计数、距离与候选；
 * 显式开启回复时才保留数字序列。历史快照同样按此裁剪，不把完整回复落到不带回复的快照里。
 */
export function redactLongContext(longContext, includeReplies) {
  if (!Array.isArray(longContext)) return longContext
  const trimBatch = (batch) => {
    if (!batch) return batch
    if (includeReplies) return { ...batch }
    // 有序数字序列（numbers）与可反推分布/末位细节的汇总数组（counts / lastDigits）
    // 都只在显式开启回复时返回；默认只保留样本数、字符数、用量与门槛标记。
    const { numbers, counts, lastDigits, ...rest } = batch
    return { ...rest, numbersCount: Array.isArray(numbers) ? numbers.length : 0 }
  }
  return longContext.map(entry => ({
    ...entry,
    short_batch: trimBatch(entry.short_batch),
    long_batch: trimBatch(entry.long_batch),
  }))
}

/** 汇总某一轮的短/长批统计与比对。 */
const summarizeLongContext = (batches, options, roundIndex, status, artifact) => {
  const shortRound = batches.find(batch => batch.chars === 0)
  const longRound = batches.find(batch => batch.chars > 0)
  let evaluated = { verdict: 'undetermined', short_batch: null, long_batch: null, comparison: null, notes: [] }
  if (shortRound && longRound) {
    const longSamples = longRound.samples.map(sample => ({ ...sample, chars: longRound.chars }))
    // 对照组大小按两侧**实际有效样本数**取较小值（summarizeBatch 内部做状态 + 有效数字数两条过滤），
    // 不再用请求的 samples_per_round 当 k：失败/截断/数字不足的样本不能进入校准对照。
    // 若两侧有效条数不相等，逐条匹配不了，取较小值只对齐能对齐的部分。
    const validShort = summarizeBatch(shortRound.samples, 0).samples
    const validLong = summarizeBatch(longSamples, longRound.chars).samples
    const effectiveK = Math.min(validShort, validLong)
    evaluated = evaluateLongContext({
      shortSamples: shortRound.samples,
      longSamples,
      shortAnalysis: shortRound.analysis,
      longAnalysis: longRound.analysis,
      artifact,
      // 两侧原始样本照传（含 failed/truncated），过滤与门控由 evaluateLongContext 按同一口径复核；
      // k 只来自实际有效条数，绝不来自请求数。
      k: effectiveK,
    })
  } else if (longRound) {
    // 仅长批（mode=long）：没有短批对照，仍把长批统计展示出来。
    evaluated = {
      verdict: 'undetermined',
      short_batch: null,
      long_batch: summarizeBatch(longRound.samples.map(sample => ({ ...sample, chars: longRound.chars })), longRound.chars),
      comparison: null,
      notes: [],
    }
  } else if (shortRound) {
    evaluated = {
      verdict: 'undetermined',
      short_batch: summarizeBatch(shortRound.samples, 0),
      long_batch: null,
      comparison: null,
      notes: [],
    }
  }
  const noteList = []
  if (options.mode === 'long') noteList.push('当前为单长批模式，没有短批对照；如需比对请用双批（pair）模式。')
  if (evaluated.notes?.length) noteList.push(...evaluated.notes)
  return {
    status,
    round: roundIndex,
    mode: options.mode,
    chars: options.longChars,
    seed: options.longSeed,
    verdict: evaluated.verdict ?? 'undetermined',
    comparison: evaluated.comparison,
    short_batch: evaluated.short_batch,
    long_batch: evaluated.long_batch,
    notes: noteList,
  }
}

/**
 * 按 linkRound 重建某一轮（或整个作业）的长上下文条目。
 *
 * - 同一轮的短批与长批通过 `linkRound` 关联；逆序查找会被不同轮的错误配对（审查 P2 第三项）。
 * - 重试样本后需要重算对应条目（审查 P2 第一项）；调用后替换原条目，而不是 push 重复项。
 * - 正常完成的轮次写 status='complete'；异常收尾时把失败轮（failure.round）标成
 *   status='error'，同一 linkRound 只保留一条条目，错误说明并入该条 notes。
 *
 * @param {any} job
 * @param {{round:number, message?:string}|null} [failure] 异常收尾的失败轮与说明
 * @returns {any[]|null} 重算后的 longContext 数组（调用方负责赋回）
 */
export function rebuildLongContext(job, failure = null) {
  const options = job.options
  if (options.mode === 'short') return null
  /** @type {Map<number, {short:any, long:any, error:boolean, notes:string[]}>} */
  const slots = new Map()
  const slotOf = (linkRound) => {
    if (!slots.has(linkRound)) slots.set(linkRound, { short: null, long: null, error: false, notes: [] })
    return slots.get(linkRound)
  }
  for (const round of job.rounds) {
    const linkRound = round.linkRound ?? round.index
    const slot = slotOf(linkRound)
    slot[round.chars === 0 ? 'short' : 'long'] = round
  }
  // 同一轮的错误只保留一个条目：已有 error 条目按轮号并入该轮的槽位，
  // 不再在 complete 条目之外另追加一条同轮 error（审查 P2「错误轮重建重复」）。
  for (const item of job.longContext ?? []) {
    if (item?.status !== 'error') continue
    const slot = slotOf(Number(item.round) || 0)
    slot.error = true
    for (const note of item.notes ?? []) {
      if (typeof note === 'string' && note && !slot.notes.includes(note)) slot.notes.push(note)
    }
  }
  if (failure && Number.isFinite(Number(failure.round))) {
    const slot = slotOf(Number(failure.round))
    slot.error = true
    if (failure.message && !slot.notes.includes(failure.message)) slot.notes.push(failure.message)
  }
  const next = []
  for (const [linkRound, slot] of [...slots.entries()].sort((a, b) => a[0] - b[0])) {
    const batches = [slot.short, slot.long].filter(Boolean)
    if (!batches.length) {
      // 该轮在首个批次完成/入列前就失败了：只有错误本身可记录。
      next.push({
        status: 'error',
        round: linkRound,
        mode: options.mode,
        chars: options.longChars,
        seed: options.longSeed,
        verdict: 'undetermined',
        comparison: null,
        short_batch: null,
        long_batch: null,
        notes: slot.notes.length ? [...slot.notes] : ['检测异常终止'],
      })
      continue
    }
    const entry = summarizeLongContext(
      batches,
      options,
      linkRound,
      slot.error ? 'error' : 'complete',
      job.data?.detector,
    )
    if (slot.error) {
      const notes = [...(entry.notes ?? [])]
      for (const note of slot.notes) if (!notes.includes(note)) notes.push(note)
      entry.notes = notes
    }
    next.push(entry)
  }
  return next
}

const MAX_TEXT_CHARS = 12_000

export const notesFor = (defaultSelection, samples, mode = 'short') => [
  '结果是参考库内的闭集排序：库外模型也会得到一个“最像”的候选，置信度不是身份证明。',
  `每次检测会真实调用模型：每批 ${samples} 次、每次约 300 个整数的输出，按所用渠道计费。` +
    (mode === 'pair'
      ? `双批（pair）每轮跑短批与长批各一批，每轮共 ${samples * 2} 次调用（默认每批 3 条时：short 3 次、long 3 次、pair 6 次）。`
      : mode === 'long'
        ? `仅长上下文模式每轮只跑长批一批，每轮共 ${samples} 次调用（默认每批 3 条时：short 3 次、long 3 次、pair 6 次）。`
        : `短上下文模式每轮跑短批一批，每轮共 ${samples} 次调用（默认每批 3 条时：short 3 次、long 3 次、pair 6 次）。`),
  'DSH 的 provider 适配层可能注入系统提示或改写请求，结果可能因此偏离参考库的采样条件。',
  'tok/s = provider 报告的 outputTokens ÷ 本地 llm.stream 请求耗时；该耗时包含上游/网络等待与流式输出，不代表纯模型解码速度。缺少 outputTokens 或未获 usage（例如提前停止）时显示不可用，不做估算。',
  defaultSelection ? '未指定 provider/model，已使用 DSH 当前默认模型。' : '',
  samples < 3 ? '本次每轮不足 3 条回答，只给排名、没有校准置信度。' : '',
].filter(Boolean)

const topResults = (results, count = 5) => results.slice(0, count).map(item => ({
  model: item.model,
  display_name: item.display_name,
  family_name: item.family_name,
  score: item.score.toFixed(6),
  probability: item.probability === null || item.probability === undefined ? '' : item.probability.toFixed(6),
}))

const sampleView = (sample, includeReplies) => ({
  id: sample.challenge.id,
  index: sample.index ?? 0,
  round: sample.round ?? 1,
  expected_count: sample.expectedCount,
  state: sample.state,
  count: sample.count ?? 0,
  completion: sample.completion ?? (sample.state === 'complete' ? 'complete' : sample.state === 'truncated' ? 'abnormal' : ''),
  error: sample.error ?? '',
  note: sample.note ?? '',
  started_at: sample.startedAt ?? 0,
  finished_at: sample.finishedAt ?? 0,
  output_tokens: Number.isFinite(sample.outputTokens) ? sample.outputTokens : null,
  request_elapsed_ms: Number.isFinite(sample.requestElapsedMs) ? sample.requestElapsedMs : null,
  tokens_per_second: Number.isFinite(sample.tokensPerSecond) ? sample.tokensPerSecond : null,
  ...(includeReplies
    ? {
        prompt: sample.challenge.prompt,
        text: (sample.text ?? '').slice(0, MAX_TEXT_CHARS),
      }
    : {}),
})

const summarizeThroughput = (samples) => {
  // 只计入成功样本：失败/取消样本的耗时含异常等待，不代表正常输出速率。
  const measured = samples.filter(sample =>
    (sample.state === 'complete' || sample.state === 'truncated') &&
    Number.isFinite(sample.outputTokens) && sample.outputTokens > 0
    && Number.isFinite(sample.requestElapsedMs) && sample.requestElapsedMs > 0)
  const outputTokens = measured.reduce((sum, sample) => sum + sample.outputTokens, 0)
  const requestElapsedMs = measured.reduce((sum, sample) => sum + sample.requestElapsedMs, 0)
  return {
    tokens_per_second: requestElapsedMs > 0 ? outputTokens / (requestElapsedMs / 1000) : null,
    throughput_samples: measured.length,
  }
}

export const roundSummary = (round, includeReplies = false) => {
  const analysis = round.analysis
  const complete = round.samples.filter(sample => sample.state === 'complete' || sample.state === 'truncated').length
  const abnormal = round.samples.filter(sample => sample.state === 'truncated').length
  // 异常截断（例如 max-tokens）与“收满要求数量后停止”不同：它可能丢掉尾部
  // 分布，因此只给排名，不把这一轮当作三条完整样本来展示校准置信度。
  const confidenceDegraded = abnormal > 0 && analysis.used_outputs === 3
  const throughput = summarizeThroughput(round.samples)
  return {
    index: round.index,
    link_round: round.linkRound ?? round.index,
    batch: round.batch ?? 'short',
    chars: round.chars ?? 0,
    prediction: analysis.prediction || '',
    prediction_name: analysis.prediction_name || '',
    family_name: analysis.family_prediction_name || '',
    probability: confidenceDegraded || analysis.probability === null || analysis.probability === undefined
      ? ''
      : analysis.probability.toFixed(6),
    confidence_status: confidenceDegraded ? 'degraded_by_truncation' : analysis.probability_status ?? '',
    abnormal_samples: abnormal,
    decision: analysis.decision ?? 'ranked',
    evidence_label: analysis.evidence?.label ?? '',
    evidence_reason: confidenceDegraded
      ? `${abnormal} 条样本异常截断，分布可能不完整；仅给出排名，校准置信度不可用。`
      : analysis.evidence?.reason ?? '',
    model_like: analysis.sequence?.model_like ?? null,
    drift: analysis.drift
      ? {
          sample_distance: Number(analysis.drift.sample_distance.toFixed(4)),
          baseline_median: Number(analysis.drift.baseline_median.toFixed(4)),
          baseline_p95: Number(analysis.drift.baseline_p95.toFixed(4)),
          shift_ratio: Number(analysis.drift.shift_ratio.toFixed(4)),
          within_p95: Boolean(analysis.drift.within_p95),
          level: analysis.drift.level,
        }
      : null,
    sequence: analysis.sequence
      ? {
          autocorrelation: Number(analysis.sequence.autocorrelation.toFixed(4)),
          small_step_share: Number(analysis.sequence.small_step_share.toFixed(4)),
          nearby_pair_share: Number(analysis.sequence.nearby_pair_share.toFixed(4)),
        }
      : null,
    used_outputs: analysis.used_outputs,
    top: topResults(analysis.results),
    diagnostics: analysis.diagnostics.map(d => ({
      index: d.index + 1,
      parsed_numbers: d.parsed_numbers,
      minimum_numbers: d.minimum_numbers,
      accepted: d.accepted,
    })),
    samples: round.samples.map((sample, index) => sampleView({ ...sample, index: index + 1, round: round.index }, includeReplies)),
    sample_total: round.samples.length,
    complete_samples: complete,
    usage: round.samples.reduce((total, sample) => ({
      inputTokens: total.inputTokens + (sample.usage?.inputTokens ?? 0),
      outputTokens: total.outputTokens + (sample.usage?.outputTokens ?? 0),
    }), { inputTokens: 0, outputTokens: 0 }),
    ...throughput,
    started_at: round.startedAt ?? 0,
    finished_at: round.finishedAt ?? 0,
  }
}

export const summarize = (rounds) => {
  const ranked = rounds.filter(round => round.analysis?.results?.length)
  const counts = new Map()
  for (const round of ranked) {
    const id = round.analysis.prediction
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  const ordered = [...counts.entries()].sort((a, b) => b[1] - a[1])
  const top = ordered[0]
  const tied = ordered.length > 1 && ordered[1][1] === top?.[1]
  // 总概率必须与总候选是同一个统计对象：只汇总“该候选获胜”的轮次，
  // 而不是把其他候选第一名的概率平均到它头上。
  const topRounds = ranked.filter(round => round.analysis.prediction === top?.[0])
  const probabilities = topRounds
    .map(round => round.analysis.probability)
    .filter(value => typeof value === 'number')
  const throughput = summarizeThroughput(rounds.flatMap(round => round.samples ?? []))
  return {
    ...throughput,
    rounds: rounds.length,
    valid_rounds: ranked.length,
    top_candidate: top?.[0] ?? '',
    top_candidate_name: topRounds[0]?.analysis.prediction_name ?? '',
    top_candidate_rounds: top?.[1] ?? 0,
    tied,
    mean_probability: probabilities.length
      ? (probabilities.reduce((a, b) => a + b, 0) / probabilities.length).toFixed(6)
      : '',
    probability_rounds: probabilities.length,
    uncalibrated_rounds: ranked.length - ranked.filter(round => typeof round.analysis.probability === 'number').length,
  }
}

// 面板的渠道选择器只列出真的能选的渠道：模型目录为空的渠道（或目录读不出来的渠道）
// 选进去也测不了任何东西，所以在列给页面之前就摘掉。目录探测带超时：一个卡住的适配器
// 不能让整个面板的启动跟着挂住，超时按“没有可用模型”处理。
const MODELS_PROBE_TIMEOUT_MS = 3_000

const listModelsWithin = (llm, providerId, timeoutMs) => new Promise((resolve, reject) => {
  const timer = setTimeout(
    () => reject(new Error(`读取 ${providerId} 的模型目录超时（${timeoutMs}ms）`)),
    timeoutMs,
  )
  if (typeof timer.unref === 'function') timer.unref()
  llm.listModels(providerId).then(
    (models) => { clearTimeout(timer); resolve(models) },
    (error) => { clearTimeout(timer); reject(error) },
  )
})

export const listProviders = async (llm, onlyProvider) => {
  const providers = llm.listProviders()
  if (onlyProvider) {
    const known = providers.find(provider => provider.id === onlyProvider)
    if (!known) {
      throw new Error(`未注册的 provider：${onlyProvider}。可用：${providers.map(p => p.id).join(', ') || '（无）'}`)
    }
    const models = await llm.listModels(onlyProvider)
    return {
      providers: [{ id: known.id, name: known.name }],
      models: models.map(model => ({
        provider: onlyProvider,
        id: model.id,
        name: typeof model.name === 'string' && model.name.trim() ? model.name.trim() : model.id,
      })),
    }
  }
  const available = await Promise.all(providers.map(async provider => {
    try {
      const models = await listModelsWithin(llm, provider.id, MODELS_PROBE_TIMEOUT_MS)
      return Array.isArray(models) && models.length ? { id: provider.id, name: provider.name } : null
    } catch {
      return null
    }
  }))
  return {
    providers: available.filter(Boolean),
    models: [],
  }
}

const clamp = (value, min, max, fallback) => {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.max(min, Math.min(max, Math.floor(number)))
}

export function createRunner(ctx, runnerOptions = {}) {
  /** @type {Map<string, any>} */
  const jobs = new Map()
  const history = runnerOptions.history ?? createHistoryStore({ persist: false })
  const isOtherRunning = typeof runnerOptions.isOtherRunning === 'function' ? runnerOptions.isOtherRunning : () => false
  let currentId = null

  const selection = (args) => {
    let provider = args.provider
    let model = args.model
    if (!provider || !model) {
      const current = ctx.get('agentDefaultModel')?.currentSelection?.()
      provider ||= current?.provider
      model ||= current?.model
    }
    if (!provider || !model) {
      throw new Error('未指定 provider/model，且当前 DSH 没有默认模型选择。请先选择 provider 和模型。')
    }
    return { provider, model, usedDefault: !args.provider || !args.model }
  }

  const referenceInfo = (data) => ({
    models: data.models.length,
    built_at: data.builtAt,
    detector_bytes: data.detectorBytes,
    calibration_tau: data.detector.calibration?.tau === undefined
      ? ''
      : String(data.detector.calibration.tau),
  })

  const snapshot = (job) => ({
    id: job.id,
    kind: 'fingerprint',
    source: job.source ?? 'panel',
    status: job.status,
    provider: job.provider,
    model: job.model,
    used_default: job.usedDefault,
    created_at: job.createdAt,
    started_at: job.startedAt ?? null,
    finished_at: job.finishedAt ?? null,
    error: job.error ?? '',
    options: job.options,
    reference: job.reference ?? null,
    current: job.current ?? null,
    retry: job.retry ?? null,
    samples: job.samples ?? [],
    rounds: job.rounds.map(round => roundSummary(round, job.options.includeReplies)),
    summary: summarize(job.rounds),
    long_context: job.longContext?.length ? redactLongContext(job.longContext, job.options.includeReplies) : null,
    notes: [...notesFor(job.usedDefault, job.options.samplesPerRound, job.options.mode), ...longContextNotes(job.options.mode)],
  })

  const viewOf = (job) => {
    const snap = snapshot(job)
    return {
      action: 'detect',
      provider: snap.provider,
      model: snap.model,
      used_default: snap.used_default,
      mode: snap.options.mode,
      long_chars: snap.options.longChars,
      reference: snap.reference ?? { models: 0, built_at: '', detector_bytes: 0, calibration_tau: '' },
      rounds: snap.rounds,
      summary: snap.summary,
      long_context: snap.long_context,
      notes: snap.notes,
      job_id: snap.id,
      status: snap.status,
    }
  }

  function prepare(args) {
    const { provider, model, usedDefault } = selection(args)
    const llm = ctx.llm
    const available = llm.listProviders()
    if (!available.some(item => item.id === provider)) {
      throw new Error(`未注册的 provider：${provider}。可用：${available.map(p => p.id).join(', ') || '（无）'}`)
    }
    const longMode = resolveLongMode(args)
    const options = {
      rounds: clamp(args.rounds, 1, MAX_ROUNDS, 1),
      samplesPerRound: clamp(args.samples_per_round ?? args.samplesPerRound, 1, MAX_SAMPLES, 3),
      parallel: clamp(args.parallel, 1, 3, 3),
      reasoningEffort: args.reasoning_effort ?? args.reasoningEffort ?? '',
      includeReplies: args.include_replies ?? args.includeReplies ?? true,
      mode: longMode.mode,
      longChars: longMode.longChars,
      longSeed: longMode.longSeed,
    }
    const job = {
      id: randomUUID(),
      source: args.source === 'tool' ? 'tool' : 'panel',
      provider,
      model,
      usedDefault,
      createdAt: Date.now(),
      status: 'running',
      options,
      rounds: [],
      longContext: [],
      samples: [],
      current: null,
      controller: new AbortController(),
    }
    jobs.set(job.id, job)
    currentId = job.id
    const finished = [...jobs.values()].filter(item => item !== job && item.status !== 'running' && item.status !== 'cancelling')
    for (const stale of finished.slice(0, Math.max(0, finished.length - 4))) jobs.delete(stale.id)
    return job
  }

  const syncSampleView = (job, sample, roundIndex, index) => {
    const value = sampleView({ ...sample, index: index + 1, round: roundIndex }, job.options.includeReplies)
    const existing = job.samples.findIndex(item => item.round === roundIndex && item.index === index + 1)
    if (existing >= 0) job.samples[existing] = value
    else job.samples.push(value)
  }

  async function execute(args, existingJob) {
    // 同步校验与建作业在 prepare 中完成；之后的拒绝都会落成作业的 error 状态。
    const job = existingJob ?? prepare(args)
    const { provider, model } = job
    const { options } = job
    const llm = ctx.llm
    const signal = args.signal ? AbortSignal.any([args.signal, job.controller.signal]) : job.controller.signal

    const pushSample = (sample, index) => {
      syncSampleView(job, sample, job.current?.index ?? 1, index)
    }

    try {
      // 参考库读取也纳入收尾：失败不能留下永远 running 的作业。
      const data = await loadData()
      job.data = data
      job.reference = referenceInfo(data)
      job.startedAt = Date.now()
      const batchPlan = options.mode === 'short'
        ? [{ chars: 0 }]
        : options.mode === 'long'
          ? [{ chars: options.longChars }]
          : [{ chars: 0 }, { chars: options.longChars }]
      let displayIndex = 0
      for (let index = 0; index < options.rounds; index++) {
        if (signal.aborted) throw new Error('检测已取消')
        // 同一轮内短批与长批共用同一组题面，保证只有背景长度这一个变量。
        const challenges = generateChallenges(options.samplesPerRound)
        job.current = {
          index: displayIndex + 1,
          round: index + 1,
          phase: 'sampling',
          chars: batchPlan[0].chars,
          batch: 'short',
          challenges: challenges.map(challenge => ({ id: challenge.id, expected_count: challenge.expected_count })),
        }
        /** @type {any[]} */
        const batches = []
        for (const plan of batchPlan) {
          if (signal.aborted) throw new Error('检测已取消')
          displayIndex += 1
          const wrapped = plan.chars > 0
            ? challenges.map((challenge, position) => ({
                ...challenge,
                prompt: withBackground(challenge.prompt, plan.chars, `${options.longSeed}:${index}:${position}`),
              }))
            : challenges
          job.current.index = displayIndex
          job.current.linkRound = index + 1
          job.current.phase = 'sampling'
          job.current.chars = plan.chars
          job.current.batch = plan.chars > 0 ? 'long' : 'short'
          const round = await runRound({
            llm,
            provider,
            model,
            challenges: wrapped,
            signal,
            reasoningEffort: options.reasoningEffort,
            parallel: options.parallel,
            includeReplies: options.includeReplies,
            detector: data.detector,
            models: data.models,
            onStart: (live) => {
              live.index = displayIndex
              live.round = index + 1
              live.chars = plan.chars
              live.batch = plan.chars > 0 ? 'long' : 'short'
              job.liveRound = live
            },
            onSample: pushSample,
            beforeScore: async () => {
              if (job.retryPromise) await job.retryPromise.catch(() => {})
            },
            onRound: () => { if (job.current) job.current.phase = 'scoring' },
          })
          // 先落轮次与批次数据，再判断取消：被中途取消的那一批（样本记录、已算出的分析）
          // 也要留在 rounds 里，快照/历史能看见它，取消后仍可对其中失败/取消的样本单独重试。
          round.index = displayIndex
          round.linkRound = index + 1
          round.chars = plan.chars
          round.batch = plan.chars > 0 ? 'long' : 'short'
          batches.push(round)
          job.rounds.push(round)
          job.liveRound = null
          if (signal.aborted) throw new Error('检测已取消')
          job.current = {
            index: displayIndex,
            linkRound: index + 1,
            phase: 'scored',
            chars: plan.chars,
            batch: plan.chars > 0 ? 'long' : 'short',
          }
        }
        if (options.mode !== 'short') {
          job.longContext = rebuildLongContext(job) ?? []
        }
      }
      if (signal.aborted) throw new Error('检测已取消')
      job.status = 'complete'
    } catch (error) {
      job.status = job.controller.signal.aborted || signal.aborted ? 'cancelled' : 'error'
      job.error = error instanceof Error ? error.message : String(error)
      if (job.current && job.current.phase !== 'scored') job.current.phase = 'stopped'
      for (const sample of job.samples) {
        if (sample.state === 'queued' || sample.state === 'requesting' || sample.state === 'streaming') {
          sample.state = 'cancelled'
          sample.error ||= '检测已停止'
        }
      }
      // 已落入 rounds 的最后一批（例如取消时被中止的那批）同步标记为取消，
      // 让快照/历史里的轮次样本状态与 job.samples 视图一致，并可单独重试。
      for (const round of job.rounds) {
        for (const sample of round.samples ?? []) {
          if (sample.state === 'queued' || sample.state === 'requesting' || sample.state === 'streaming') {
            sample.state = 'cancelled'
            sample.error = job.status === 'cancelled' ? '检测已取消' : (sample.error || '检测已停止')
          }
        }
      }
      if (options.mode !== 'short' && job.status !== 'complete') {
        if (job.status === 'cancelled') {
          // 取消收尾：已完成批次的轮次仍按 linkRound 各成一条（缺侧时为 undetermined），
          // 让历史快照能看出取消前哪一批已拿到样本；不把取消伪装成异常报错。
          job.longContext = rebuildLongContext(job) ?? []
        } else {
          // 异常收尾：按 linkRound 逐轮配对（不能逆序独立查找，否则会把不同轮的短长批配在一起）。
          // 错误轮在该轮自己的槽位里合并为唯一一条（status='error'），不再与同轮 complete 条目重复。
          const failedLinkRound = job.current?.linkRound ?? job.current?.round ?? job.rounds.length + 1
          job.longContext = rebuildLongContext(job, {
            round: failedLinkRound,
            message: job.error || '检测异常终止',
          }) ?? []
        }
      }
    } finally {
      job.finishedAt = Date.now()
      await history.save(snapshot(job)).catch(() => {})
    }
    const view = viewOf(job)
    // 工具输出 schema 只接受字符串/数字等基础类型：可空字段用字符串承载。
    view.rounds = view.rounds.map(round => ({
      ...round,
      model_like: round.model_like === null ? '' : String(round.model_like),
      sequence: round.sequence ? JSON.stringify(round.sequence) : '',
    }))
    return view
  }

  /**
   * 重试某轮里失败/被取消的单条样本。
   *
   * 该轮**采样进行中**也可以调用：只补这一条，不阻塞同轮其他样本；等本轮结束时
   * 再一起评分（若该轮已评分，则立即重算）。沿用原挑战，不改变取样条件。
   */
  async function retrySample(id, roundIndex, sampleNumber) {
    const job = jobs.get(id ?? currentId)
    if (!job) throw new Error('没有这个检测作业')
    if (job.status === 'cancelling') throw new Error('正在取消检测，暂时不能重试。')
    if (job.retry) throw new Error('已有一个样本在重试中。')
    const finished = job.rounds.find(item => item.index === roundIndex)
    const live = job.liveRound && job.liveRound.index === roundIndex ? job.liveRound : null
    const round = finished ?? live
    if (!round) throw new Error('该轮还不存在，暂时不能重试。')
    const sample = round.samples[sampleNumber - 1]
    if (!sample) throw new Error(`该轮没有第 ${sampleNumber} 条样本。`)
    if (sample.state !== 'failed' && sample.state !== 'cancelled') {
      throw new Error('只有失败或被取消的样本需要重试。')
    }
    const data = job.data ?? await loadData()
    job.data = data
    const controller = new AbortController()
    job.retry = { round: roundIndex, index: sampleNumber }
    job.retryController = controller

    const pending = (async () => {
      let lastEmit = 0
      try {
        sample.state = 'requesting'
        sample.error = ''
        sample.note = ''
        sample.text = ''
        sample.count = 0
        sample.usage = undefined
        sample.outputTokens = null
        sample.requestElapsedMs = null
        sample.tokensPerSecond = null
        sample.startedAt = Date.now()
        sample.finishedAt = null
        syncSampleView(job, sample, roundIndex, sampleNumber - 1)
        const result = await sampleOnce({
          llm: ctx.llm,
          provider: job.provider,
          model: job.model,
          prompt: sample.challenge.prompt,
          expectedCount: sample.expectedCount,
          reasoningEffort: job.options.reasoningEffort,
          signal: controller.signal,
          onText: (text) => {
            sample.state = 'streaming'
            sample.text = text
            sample.count = parseNumbers(text.replace(/\d+$/, '')).length
            const now = Date.now()
            if (now - lastEmit > 150) {
              lastEmit = now
              syncSampleView(job, sample, roundIndex, sampleNumber - 1)
            }
          },
        })
        sample.text = result.text
        sample.count = parseNumbers(result.text).length
        sample.state = result.state
        sample.completion = result.completion ?? 'complete'
        sample.finish = result.finish
        sample.usage = result.usage
        sample.outputTokens = result.outputTokens
        sample.requestElapsedMs = result.requestElapsedMs
        sample.tokensPerSecond = result.tokensPerSecond
        sample.note = result.note ?? ''
      } catch (error) {
        sample.state = controller.signal.aborted ? 'cancelled' : 'failed'
        sample.error = error instanceof Error ? error.message : String(error)
        sample.outputTokens = Number.isFinite(error?.outputTokens) ? error.outputTokens : null
        sample.requestElapsedMs = Number.isFinite(error?.requestElapsedMs) ? error.requestElapsedMs : null
        sample.tokensPerSecond = Number.isFinite(error?.tokensPerSecond) ? error.tokensPerSecond : null
      } finally {
        sample.finishedAt = Date.now()
        syncSampleView(job, sample, roundIndex, sampleNumber - 1)
        // 已评分的轮次立即重算；还在采样中的轮次等 runRound 返回时统一评分。
        if (finished) {
          const outputs = round.samples.map(item =>
            (item.state === 'complete' || item.state === 'truncated')
              ? { text: item.text, expected_count: item.expectedCount }
              : { text: '', expected_count: item.expectedCount })
          try {
            round.analysis = analyze(outputs, data.detector, data.models, { allowPartial: true })
            round.finishedAt = Date.now()
          } catch (error) {
            job.error = error instanceof Error ? error.message : String(error)
          }
          // 重试改变了这一批的样本/分析，长上下文条目必须按 linkRound 重建并替换原条目，
          // 否则快照与历史里的 short_batch / long_batch / verdict 仍是重试前的旧数值。
          if (job.options.mode !== 'short') {
            const rebuilt = rebuildLongContext(job)
            if (rebuilt) job.longContext = rebuilt
          }
        }
        job.retry = null
        job.retryController = null
        job.retryPromise = null
        if (job.status !== 'running' && job.status !== 'cancelling') {
          await history.save(snapshot(job)).catch(() => {})
        }
      }
    })()
    job.retryPromise = pending
    pending.catch(() => {})
    return { ok: true, round: roundIndex, index: sampleNumber }
  }

  return {
    jobs,
    get currentId() { return currentId },
    get running() {
      return [...jobs.values()].some(job =>
        job.status === 'running' || job.status === 'cancelling' || Boolean(job.retry))
    },
    listProviders: (onlyProvider) => listProviders(ctx.llm, onlyProvider),
    defaultSelection() {
      const current = ctx.get('agentDefaultModel')?.currentSelection?.()
      return current ? { provider: current.provider, model: current.model } : null
    },
    async reference() {
      return referenceInfo(await loadData())
    },
    async modelInfo(provider, model) {
      if (!provider || !model) throw new Error('需要 provider 与 model')
      const info = await ctx.llm.resolveModelInfo(provider, model)
      const reasoning = info?.reasoning
      return {
        provider,
        model: info?.id ?? model,
        name: info?.name ?? model,
        contextWindow: info?.context?.contextWindow ?? null,
        reasoning: reasoning
          ? {
              defaultEffort: reasoning.defaultEffort ?? '',
              efforts: (reasoning.efforts ?? []).map(item => ({
                id: String(item.id),
                name: item.name || String(item.id),
                description: item.description ?? '',
              })),
            }
          : null,
      }
    },
    async start(args) {
      if (this.running || isOtherRunning()) throw new Error('已有一个检测在进行中，请先等待或取消。')
      // 同步完成参数校验与建作业；前置异常直接由路由返回 400，不吞掉。
      const job = prepare(args)
      const pending = execute(args, job)
      pending.catch(() => {})
      return { id: job.id }
    },
    snapshot(id) {
      const job = jobs.get(id ?? currentId)
      return job ? snapshot(job) : null
    },
    cancel(id) {
      const job = jobs.get(id ?? currentId)
      if (!job) return false
      job.controller.abort()
      job.retryController?.abort()
      if (job.status === 'running') {
        // 保持占用运行锁，直到 execute 的 finally 真正收尾，避免取消后立刻并发第二个作业。
        job.status = 'cancelling'
        job.error = '正在取消…'
      }
      return true
    },
    listHistory: (filter) => history.list(filter),
    getHistory: (id) => history.get(id),
    deleteHistory: (id) => history.remove(id),
    clearHistory: () => history.clear(),
    historyCount: () => history.count(),
    retrySample,
    execute,
    viewOf,
    dispose() {
      for (const job of jobs.values()) {
        job.controller.abort()
        job.retryController?.abort()
      }
      jobs.clear()
    },
  }
}
