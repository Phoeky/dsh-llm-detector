/**
 * 降智 / 量化退化体检作业编排：面板与 `llm_quality_check` 工具共用。
 *
 * - 支持 `single`（单渠道动态探针）与 `compare`（双渠道 A/B 同题对比 + 无 logprobs MMD 分布检验）。
 * - 独立于数字指纹作业，但共用同一份持久化历史存储（通过 `kind: 'quality'` 区分）。
 * - 支持实时轮询快照、取消、单条失败探针重试与纵向历史基线对比。
 */
import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import { createHistoryStore } from './history.js'
import {
  GREEDY_PROMPTS,
  GREEDY_SYSTEM_PROMPT,
  MMD_PROMPTS,
  MMD_SYSTEM_PROMPT,
  computeGreedyDivergence,
  twoSampleMmdTest,
} from './mmd.js'
import {
  QUALITY_PRESETS,
  extractJsonObject,
  generateQualityProbes,
  gradeProbe,
  isToolUnsupportedError,
  summarizeQualityResults,
} from './quality-probes.js'

const CALL_TIMEOUT_MS = 180_000
const MAX_REPLY_CHARS = 8_000

const TEMPERATURE_REJECT_RE = /temperature.*(not support|unsupported|only|invalid|ignored|cannot|must be)|unsupported parameter.*temperature|does not support.*temperature/i

const clamp = (value, min, max, fallback) => {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.max(min, Math.min(max, Math.floor(number)))
}

export function notesForQuality(_mode, compareScope = 'both') {
  const notes = [
    '黑盒检测无法直接识别服务端具体量化格式（如 AWQ-4bit / Q4_K_M / FP8），结果仅反映能力退化信号与输出分布偏移。',
    '所有探针题目在每次运行时动态随机生成参数，避免中转站缓存或背题干扰；判定全程在本地 JS 完成，不额外调用 Judge 模型。',
    '同一模型在不同推理框架（vLLM / SGLang / TensorRT-LLM）、显卡架构或系统提示词下也可能产生轻度分布差异，请结合能力分差、T=0 贪心轨迹翻转率与 MMD p-value 综合判断。',
  ]
  if (compareScope === 'both' || compareScope === 'distribution') {
    notes.push('分布检验包含两项无 logprobs 信号：T=0 贪心轨迹分叉率（对轻/中度量化最敏感）与 T=1.0 MMD 字符串核置换检验。')
  }
  return notes
}

/**
 * 基于体检指标生成直白、可操作的中文综合评价。
 * 运行中或取消中返回 null。
 */
export function buildQualityInterpretation({
  compareScope,
  targetSummary,
  referenceSummary,
  comparison,
  mmd,
  greedy,
  temperatureStatus,
  baselineDiff,
  status,
}) {
  if (status === 'running' || status === 'cancelling') return null

  const fmtPct = (v) => `${(v * 100).toFixed(1)}%`
  const fmtSigned = (v) => `${v >= 0 ? '+' : ''}${v}`

  let tone = 'neutral'
  let headline = ''
  const bullets = []
  let advice = ''

  const scoreDelta = Number.isFinite(comparison?.score_delta) ? comparison.score_delta : null
  const greedyV = greedy?.verdict && greedy.verdict !== 'insufficient' ? greedy.verdict : ''
  const mmdV = mmd?.verdict && mmd.verdict !== 'insufficient' ? mmd.verdict : ''
  const anyDivergent = greedyV === 'divergent' || mmdV === 'divergent'
  const anyMinor = greedyV === 'minor_flip' || mmdV === 'mild_drift'
  const hasCap = scoreDelta !== null
  const hasDist = Boolean(greedyV || mmdV)
  const expectsCap = compareScope !== 'distribution'
  const expectsDist = compareScope !== 'capability'

  if (scoreDelta !== null && scoreDelta <= -15 && anyDivergent) {
    tone = 'bad'
    headline = '能力显著落后基准且输出分布明显偏离，高度疑似存在重度量化、模型降级或后端替换。'
  } else if (scoreDelta !== null && scoreDelta <= -5) {
    tone = scoreDelta <= -15 ? 'bad' : 'warn'
    headline = `待测渠道综合能力低于基准 ${Math.abs(scoreDelta)} 分，疑似存在量化精度损失或推理配置缩水。`
  } else if (anyDivergent) {
    tone = 'warn'
    headline = '输出分布/贪心轨迹与基准显著偏离，疑似存在量化精度差异（如 FP8/W4A8/INT4）、不同推理引擎或隐藏系统提示词。'
  } else if (anyMinor) {
    tone = 'warn'
    headline = '与基准渠道整体接近，但检出轻度轨迹或分布偏移（常见于推理框架/显卡差异或轻度量化）。'
  } else if (expectsCap && expectsDist) {
    if (hasCap && hasDist) {
      tone = 'ok'
      headline = '能力得分与输出分布均与基准渠道高度一致，未发现明显量化退化或替换迹象。'
    } else if (hasDist && !hasCap) {
      tone = 'neutral'
      headline = '输出分布/贪心轨迹未见显著偏离，但能力探针有效配对不足，暂无法判定综合能力等效。'
    } else if (hasCap && !hasDist) {
      tone = 'neutral'
      headline = '能力得分与基准接近，但分布/贪心检验有效样本不足，暂无法完整判定两渠道等效。'
    } else {
      tone = 'neutral'
      headline = '有效样本不足，暂无法给出可靠的对比结论。'
    }
  } else if (expectsCap && !expectsDist) {
    if (hasCap) {
      tone = 'ok'
      headline = '能力探针得分与基准渠道高度一致，未发现明显量化退化迹象（本次未运行分布检验）。'
    } else {
      tone = 'neutral'
      headline = '有效配对探针不足，暂无法给出可靠的能力对比结论。'
    }
  } else if (!expectsCap && expectsDist) {
    if (hasDist) {
      tone = 'ok'
      headline = '输出分布与贪心轨迹与基准渠道高度一致，未发现明显偏移（本次未运行能力探针）。'
    } else {
      tone = 'neutral'
      headline = '分布/贪心检验有效样本不足，暂无法给出可靠的对比结论。'
    }
  } else {
    tone = 'neutral'
    headline = '有效样本不足，暂无法给出可靠的对比结论。'
  }

  if (scoreDelta !== null) {
    const dropDims = (comparison?.dimensions ?? [])
      .filter(d => Number.isFinite(d.delta) && d.delta <= -10)
      .sort((a, b) => a.delta - b.delta)
      .map(d => `${d.label}（${fmtSigned(d.delta)} 分）`)
    const pairedTarget = comparison?.paired_target_score ?? targetSummary?.overall_score ?? '—'
    const pairedRef = comparison?.paired_reference_score ?? referenceSummary?.overall_score ?? '—'
    const pairTag = Number.isFinite(comparison?.paired_probes) && Number.isFinite(comparison?.total_probes)
      ? `，配对 ${comparison.paired_probes}/${comparison.total_probes} 题`
      : ''
    bullets.push(
      `A/B 配对能力分差：待测 ${pairedTarget} 分 vs 基准 ${pairedRef} 分（${fmtSigned(scoreDelta)} 分${pairTag}）${dropDims.length ? `；明显掉点维度：${dropDims.join('、')}` : ''}。`,
    )
  }

  if (comparison && Number.isFinite(comparison.unpaired_probes) && comparison.unpaired_probes > 0) {
    const sideDetail = `待测单侧失败 ${comparison.target_only_failed ?? 0} 题、基准单侧失败 ${comparison.reference_only_failed ?? 0} 题`
    if (scoreDelta === null) {
      bullets.push(`有效配对探针不足（仅配对 ${comparison.paired_probes ?? 0}/${comparison.total_probes ?? 0} 题，${comparison.unpaired_probes} 题未配对；${sideDetail}），已跳过 A/B 分差计算以免单侧失败扭曲结论。`)
    } else {
      bullets.push(`已排除 ${comparison.unpaired_probes} 题未配对/单侧失败探针（${sideDetail}），仅在双侧均有效的探针集合上计算 A/B 分差。`)
    }
  }

  const capFb = Boolean(temperatureStatus?.capability_fallback)
  const greedyFb = temperatureStatus ? Boolean(temperatureStatus.greedy_fallback) : Boolean(greedy?.temperature_fallback)
  const mmdFb = temperatureStatus ? Boolean(temperatureStatus.mmd_fallback) : Boolean(mmd?.temperature_fallback)
  const fallbackScopes = []
  if (capFb) fallbackScopes.push('能力探针')
  if (greedyFb) fallbackScopes.push('T=0 贪心')
  if (mmdFb) fallbackScopes.push('T=1 MMD')
  const tempFallbackSides = new Set([
    ...(temperatureStatus?.fallback_sides ?? []),
    ...(capFb ? (temperatureStatus?.capability_fallback_sides ?? []) : []),
    ...(greedyFb ? (temperatureStatus?.greedy_fallback_sides ?? greedy?.temperature_fallback_sides ?? []) : []),
    ...(mmdFb ? (temperatureStatus?.mmd_fallback_sides ?? mmd?.temperature_fallback_sides ?? []) : []),
  ])
  if (fallbackScopes.length > 0 || tempFallbackSides.size > 0 || temperatureStatus?.any_fallback) {
    const sideText = [...tempFallbackSides].map(s => s === 'reference' ? '基准' : '待测').join('、') || '部分'
    const scopeText = fallbackScopes.length ? `（影响：${fallbackScopes.join('、')}）` : ''
    bullets.push(`${sideText}渠道拒绝了 temperature 参数，相关采样已回退至上游默认温度${scopeText}，无法严格保证声称的温度条件。`)
  }

  if (greedyV) {
    const flip = Number.isFinite(greedy.early_flip_rate) ? fmtPct(greedy.early_flip_rate) : '—'
    const prefix = Number.isFinite(greedy.mean_prefix_match_ratio) ? fmtPct(greedy.mean_prefix_match_ratio) : '—'
    const explain = greedyV === 'divergent'
      ? '说明两渠道底层 logit 排序存在明显差异。'
      : greedyV === 'minor_flip'
        ? '说明存在轻微 token 翻转，但主体轨迹接近。'
        : '说明确定性解码路径高度一致。'
    bullets.push(`T=0 贪心对比：早期翻转率 ${flip}、前缀一致率 ${prefix}，${explain}`)
  }

  if (mmdV) {
    const pv = Number.isFinite(mmd.p_value) ? mmd.p_value : null
    const explain = mmdV === 'divergent'
      ? `p=${pv}（< 0.01），统计学上拒绝「两渠道同分布」假设。`
      : mmdV === 'mild_drift'
        ? `p=${pv}（< 0.05），存在轻度统计分布漂移。`
        : `p=${pv}（≥ 0.05），未检出显著统计分布差异。`
    bullets.push(`MMD 分布检验：${explain}`)
  }

  if (targetSummary) {
    const scoredDims = (targetSummary.dimensions ?? []).filter(d => Number.isFinite(d.score))
    const weakDims = scoredDims
      .filter(d => d.score < 85)
      .sort((a, b) => a.score - b.score)
    if (weakDims.length) {
      bullets.push(`薄弱维度：${weakDims.map(d => `${d.label}（${d.score} 分）`).join('、')}。`)
    } else if (scoredDims.length > 0 && scoredDims.every(d => d.score >= 90)) {
      bullets.push('所有已测能力维度均达到 90 分以上。')
    }

    if (targetSummary.repetition_loop_detected) {
      bullets.push('长输出出现复读/循环退化，常见于低 bit 量化或校准不佳的权重。')
    }
    if (Number.isFinite(targetSummary.niah_recall) && targetSummary.niah_recall < 1) {
      bullets.push(`拟真长文多跳/覆写检索召回率为 ${Math.round(targetSummary.niah_recall * 100)}%，提示可能存在 KV Cache 量化损失或长程注意力退化。`)
    }
    if (targetSummary.unsupported_probes > 0) {
      bullets.push(`该渠道不支持原生工具调用（${targetSummary.unsupported_probes} 项已排除在总分外）。`)
    }
  }

  if (baselineDiff && Number.isFinite(baselineDiff.score_delta)) {
    const d = baselineDiff.score_delta
    if (d <= -10) {
      bullets.push(`较上次同模型体检明显下降 ${Math.abs(d)} 分，建议警惕渠道近期切换了量化版本或后端。`)
    } else if (d >= 10) {
      bullets.push(`较上次同模型体检波动 +${d} 分，前后成绩起伏较大说明该渠道输出稳定性偏弱。`)
    } else {
      bullets.push(`与上次同模型体检基本持平（${fmtSigned(d)} 分）。`)
    }
  }

  if (compareScope === 'distribution' && !bullets.length) {
    bullets.push('本次仅运行分布/贪心检验，未包含能力探针评分。')
  }

  advice = tone === 'ok'
    ? '当前可作为等效渠道使用；可定期复测并与历史记录对比，防范后续静默降级。'
    : tone === 'neutral'
      ? '建议检查失败原因或重试失败样本后重新评估，暂不建议仅凭不完整证据判定等效。'
      : '建议核查该自部署或中转渠道的量化位数（如 INT4/W4A8）、KV Cache 精度与是否注入了额外系统提示词。'

  const summary = bullets.slice(0, 3).join(' ')
  return { source: 'fallback', model: '', fallback_reason: '', tone, headline, summary, bullets, advice }
}

const VALID_TONES = new Set(['ok', 'warn', 'bad', 'neutral'])

/**
 * 调用基准模型（Reference）对本次 A/B 比对体检数据生成直白的中文 AI 解读。
 * 若调用失败、被中止或输出为空，自动回退至规则解读 `fallback`。
 */
export async function generateAiInterpretation({
  llm,
  referenceProvider,
  referenceModel,
  referenceReasoningEffort,
  targetProvider,
  targetModel,
  preset,
  compareScope,
  targetSummary,
  referenceSummary,
  comparison,
  mmd,
  greedy,
  temperatureStatus,
  baselineDiff,
  items,
  fallback,
  signal,
}) {
  if (!llm || !referenceProvider || !referenceModel || signal?.aborted) {
    return { ...fallback, source: 'fallback', model: '', fallback_reason: signal?.aborted ? '已取消' : '基准模型不可用' }
  }

  const weakProbes = (items ?? [])
    .filter(i => i.kind === 'probe' && i.side === 'target' && i.grade && Number.isFinite(i.grade.score) && i.grade.score < 1)
    .slice(0, 5)
    .map(i => ({ title: i.title, score: Math.round(i.grade.score * 100), summary: i.grade.summary }))

  const worstGreedy = (greedy?.per_prompt ?? [])
    .filter(p => !p.exact_match)
    .sort((a, b) => a.first_diff_char - b.first_diff_char)
    .slice(0, 4)
    .map(p => ({ title: p.title, first_diff_char: p.first_diff_char, prefix_match_ratio: p.prefix_match_ratio }))

  const digest = {
    target: `${targetProvider}/${targetModel}`,
    reference: `${referenceProvider}/${referenceModel}`,
    preset,
    compare_scope: compareScope,
    capability: comparison
      ? {
          paired_target_score: comparison.paired_target_score ?? null,
          paired_reference_score: comparison.paired_reference_score ?? null,
          paired_probes: comparison.paired_probes ?? 0,
          total_probes: comparison.total_probes ?? 0,
          unpaired_probes: comparison.unpaired_probes ?? 0,
          target_only_failed: comparison.target_only_failed ?? 0,
          reference_only_failed: comparison.reference_only_failed ?? 0,
          target_score: targetSummary?.overall_score ?? null,
          reference_score: referenceSummary?.overall_score ?? null,
          score_delta: comparison.score_delta,
          regression_level: comparison.regression_level,
          dimensions: (comparison.dimensions ?? []).map(d => ({
            label: d.label,
            target: d.target_score,
            reference: d.reference_score,
            delta: d.delta,
            paired_count: d.paired_count ?? 0,
          })),
          weak_target_probes: weakProbes,
          repetition_loop_detected: Boolean(targetSummary?.repetition_loop_detected),
          niah_recall: targetSummary?.niah_recall ?? null,
          unsupported_probes: targetSummary?.unsupported_probes ?? 0,
        }
      : null,
    greedy_t0: greedy && greedy.verdict !== 'insufficient'
      ? {
          verdict: greedy.verdict,
          total_pairs: greedy.total_pairs,
          exact_match_rate: greedy.exact_match_rate,
          early_flip_rate: greedy.early_flip_rate,
          mean_prefix_match_ratio: greedy.mean_prefix_match_ratio,
          temperature_fallback: Boolean(greedy.temperature_fallback),
          temperature_fallback_sides: greedy.temperature_fallback_sides ?? [],
          reasoning_effort_active: Boolean(greedy.reasoning_effort_active),
          worst_prompts: worstGreedy,
        }
      : null,
    mmd_t1: mmd && mmd.verdict !== 'insufficient'
      ? {
          verdict: mmd.verdict,
          p_value: mmd.p_value,
          mmd2: mmd.mmd2,
          total_target: mmd.total_target,
          total_reference: mmd.total_reference,
          temperature_fallback: Boolean(mmd.temperature_fallback),
          temperature_fallback_sides: mmd.temperature_fallback_sides ?? [],
          reasoning_effort_active: Boolean(mmd.reasoning_effort_active),
        }
      : null,
    baseline_diff: baselineDiff
      ? { previous_score: baselineDiff.previous_score, score_delta: baselineDiff.score_delta }
      : null,
    ...(temperatureStatus?.any_fallback || temperatureStatus?.reasoning_effort_active
      ? { temperature_status: temperatureStatus }
      : {}),
  }

  const systemPrompt = [
    '你是一名严谨的大模型评测与量化审计专家。',
    '请仅基于输入的 A/B 比对体检 JSON 数据，用直白、客观、简洁的简体中文向普通用户解释这些数据说明了什么。',
    '禁止编造未出现在数据中的数值；禁止武断声称服务端具体量化格式名称（如“就是 AWQ-4bit”），但可以说明可能的原因（如轻/重度量化、KV Cache 精度、推理框架差异、隐藏系统提示词或模型替换）。',
    '只输出一个合法 JSON 对象（不要 markdown 代码块，不要多余解释）：',
    '{"tone":"ok"|"warn"|"bad"|"neutral","headline":"<=50字的核心中文结论","bullets":["要点1（解释关键指标含义）","要点2","要点3"],"advice":"一条具体的下一步建议"}',
  ].join('\n')

  const res = await streamProbeCall({
    llm,
    provider: referenceProvider,
    model: referenceModel,
    system: systemPrompt,
    prompt: `以下是本次比对体检结果数据，请给出中文评价 JSON：\n${JSON.stringify(digest)}`,
    tools: null,
    temperature: 0.2,
    reasoningEffort: referenceReasoningEffort,
    maxTokens: 8192,
    signal,
  })

  const modelLabel = `${referenceProvider}/${referenceModel}`
  if (res.error) {
    return { ...fallback, source: 'fallback', model: '', fallback_reason: res.error }
  }

  const extracted = extractJsonObject(res.text)
  if (extracted?.value && typeof extracted.value.headline === 'string' && extracted.value.headline.trim()) {
    const v = extracted.value
    const bullets = Array.isArray(v.bullets)
      ? v.bullets.map(b => String(b ?? '').trim()).filter(Boolean).slice(0, 6)
      : []
    if (bullets.length > 0) {
      const tone = VALID_TONES.has(v.tone) ? v.tone : fallback.tone
      const headline = v.headline.trim()
      const advice = typeof v.advice === 'string' && v.advice.trim() ? v.advice.trim() : fallback.advice
      return {
        source: 'ai',
        model: modelLabel,
        fallback_reason: '',
        tone,
        headline,
        summary: bullets.slice(0, 3).join(' '),
        bullets,
        advice,
      }
    }
  }

  // 若基准模型输出的是纯文本中文总结（未严格遵守 JSON），仍保留为 AI 解读
  const plainLines = String(res.text ?? '')
    .split(/\r?\n/)
    .map(l => l.replace(/^[-*•\d.]+\s*/, '').trim())
    .filter(Boolean)
  if (plainLines.length > 0) {
    const headline = plainLines[0].slice(0, 80)
    const bullets = plainLines.slice(1, 6)
    return {
      source: 'ai',
      model: modelLabel,
      fallback_reason: '',
      tone: fallback.tone,
      headline,
      summary: (bullets.length ? bullets : [headline]).slice(0, 3).join(' '),
      bullets: bullets.length ? bullets : [plainLines[0]],
      advice: fallback.advice,
    }
  }

  return {
    ...fallback,
    source: 'fallback',
    model: '',
    fallback_reason: res.reasoningText?.trim() ? '基准模型思考耗尽输出上限，未返回解读正文' : '基准模型未返回有效解读文本',
  }
}

const finalizeToolCalls = (deltaMap, completedMap) => {
  const merged = new Map()
  for (const [key, item] of deltaMap) {
    merged.set(key, {
      id: item.id || '',
      name: item.name || '',
      arguments: item.arguments || '',
    })
  }
  // block-end 携带完整组装结果，直接覆盖同 index 的 delta，避免重复计数
  for (const [key, item] of completedMap) {
    merged.set(key, {
      id: item.id || '',
      name: item.name || '',
      arguments: typeof item.arguments === 'string' ? item.arguments : JSON.stringify(item.arguments ?? {}),
    })
  }
  return [...merged.values()].filter(call => call.name || call.arguments)
}

/**
 * 执行一次 `llm.stream` 探针调用，同时支持 text、reasoning、tool-call 与完整 usage（含缓存字段）。
 *
 * - 即使配置了 `reasoningEffort`，仍尝试传递 `temperature`（避免静默改变采样条件）。
 * - 若上游返回温度参数不支持错误，会自动去掉 `temperature` 重试一次，并显式标记 `temperatureFallback`。
 */
export async function streamProbeCall({
  llm,
  provider,
  model,
  prompt,
  system,
  tools,
  temperature,
  omitTemperature = false,
  reasoningEffort,
  maxTokens = 2048,
  maxVisibleChars = 0,
  usageGraceMs = 400,
  signal,
  onText,
}) {
  const hasTools = Array.isArray(tools) && tools.length > 0
  const wantsTemperature = typeof temperature === 'number'
  let sendTemperature = wantsTemperature && !omitTemperature
  let temperatureFallback = wantsTemperature && omitTemperature

  for (let attempt = 0; attempt < 2; attempt++) {
    const capController = new AbortController()
    const timeout = AbortSignal.timeout(CALL_TIMEOUT_MS)
    const combined = signal
      ? AbortSignal.any([signal, timeout, capController.signal])
      : AbortSignal.any([timeout, capController.signal])

    let text = ''
    let reasoningText = ''
    let finish
    let usage
    let error = ''
    let capped = false
    let graceTimer = null
    let unsupportedTools = false
    const toolDeltas = new Map()
    const toolCompleted = new Map()
    const startedAt = performance.now()
    const stopEarly = () => {
      if (graceTimer) { clearTimeout(graceTimer); graceTimer = null }
      if (!capController.signal.aborted) capController.abort()
    }

    try {
      const options = {
        provider,
        model,
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        ...(system ? { system } : {}),
        ...(hasTools ? { tools } : {}),
        ...(reasoningEffort ? { reasoningEffort } : {}),
        ...(sendTemperature ? { temperature } : {}),
        maxTokens,
        signal: combined,
      }
      for await (const chunk of llm.stream(options)) {
        if (chunk.type === 'text-delta') {
          text += chunk.text
          onText?.(text)
          if (!capped && maxVisibleChars > 0 && text.length >= maxVisibleChars) {
            capped = true
            if (usageGraceMs > 0) {
              graceTimer = setTimeout(stopEarly, usageGraceMs)
              graceTimer.unref?.()
            } else {
              stopEarly()
            }
          }
        } else if (chunk.type === 'reasoning-delta') {
          reasoningText += chunk.text
        } else if (chunk.type === 'tool-call-delta') {
          const key = Number.isInteger(chunk.index) ? chunk.index : (chunk.id || toolDeltas.size)
          const existing = toolDeltas.get(key) ?? { id: chunk.id || '', name: '', arguments: '' }
          if (chunk.id) existing.id = chunk.id
          if (chunk.name) existing.name += chunk.name
          if (chunk.argumentsDelta) existing.arguments += chunk.argumentsDelta
          toolDeltas.set(key, existing)
        } else if (chunk.type === 'block-end' && chunk.block?.type === 'tool-call') {
          const key = Number.isInteger(chunk.index) ? chunk.index : (chunk.block.id || toolCompleted.size)
          toolCompleted.set(key, chunk.block)
        } else if (chunk.type === 'usage') {
          usage = chunk.usage
          if (capped) stopEarly()
        } else if (chunk.type === 'finish') {
          finish = chunk.reason
        }
      }
    } catch (cause) {
      if (capped) {
        // 达到正文上限后的主动停止属于正常截断，不记为错误
      } else if (signal?.aborted) {
        error = '检测已取消'
      } else if (timeout.aborted) {
        error = `请求超时（${CALL_TIMEOUT_MS / 1000} 秒）`
      } else if (cause?.name === 'AbortError') {
        error = '请求被中断'
      } else {
        error = cause instanceof Error ? cause.message : String(cause)
      }
    } finally {
      if (graceTimer) { clearTimeout(graceTimer); graceTimer = null }
    }

    const finishError = capped
      ? ''
      : finish?.kind === 'error'
        ? (finish.failure?.message || '上游返回错误')
        : finish?.kind === 'aborted'
          ? '上游中止了请求'
          : ''
    const effectiveError = capped ? '' : (error || finishError)
    const finalText = capped && maxVisibleChars > 0 ? text.slice(0, maxVisibleChars) : text

    // 若上游明确拒绝 temperature 参数，去掉 temperature 自动重试一次
    if (effectiveError && attempt === 0 && sendTemperature && !signal?.aborted && TEMPERATURE_REJECT_RE.test(effectiveError)) {
      sendTemperature = false
      temperatureFallback = true
      continue
    }

    if (hasTools && effectiveError && isToolUnsupportedError(effectiveError)) {
      unsupportedTools = true
    }

    const requestElapsedMs = Math.max(0, performance.now() - startedAt)
    const outputTokens = Number.isFinite(usage?.outputTokens) && usage.outputTokens > 0
      ? usage.outputTokens
      : null
    const tokensPerSecond = outputTokens !== null && requestElapsedMs > 0
      ? Number((outputTokens / (requestElapsedMs / 1000)).toFixed(2))
      : null
    const toolCalls = finalizeToolCalls(toolDeltas, toolCompleted)

    return {
      text: finalText,
      reasoningText,
      toolCalls,
      finish: capped ? { kind: 'stop', capped: true } : (finish ?? null),
      usage: usage ?? null,
      error: effectiveError,
      unsupportedTools,
      temperatureApplied: sendTemperature,
      temperatureFallback,
      requestElapsedMs: Number(requestElapsedMs.toFixed(1)),
      outputTokens,
      tokensPerSecond,
    }
  }

  return {
    text: '',
    reasoningText: '',
    toolCalls: [],
    finish: null,
    usage: null,
    error: '请求失败',
    unsupportedTools: false,
    temperatureApplied: false,
    temperatureFallback,
    requestElapsedMs: 0,
    outputTokens: null,
    tokensPerSecond: null,
  }
}

const isProbeUnsupported = (item) => item?.state === 'unsupported' || item?.grade?.status === 'unsupported'
const isProbeScorable = (item) => Boolean(item)
  && (item.state === 'complete' || item.grade?.status === 'complete')
  && Number.isFinite(item.grade?.score)

/**
 * 按探针 ID 严格配对计算 A/B 能力分差，避免单侧失败改变有效题集或单侧有分误报“高度一致”。
 */
export function buildPairedComparison(targetProbes, referenceProbes) {
  const byProbe = new Map()
  for (const item of (Array.isArray(targetProbes) ? targetProbes : [])) {
    if (!item || item.diagnosticOnly) continue
    if (item.kind && item.kind !== 'probe') continue
    const id = String(item.probeId ?? item.probe_id ?? '')
    if (!id) continue
    const slot = byProbe.get(id) ?? { target: null, reference: null }
    slot.target = item
    byProbe.set(id, slot)
  }
  for (const item of (Array.isArray(referenceProbes) ? referenceProbes : [])) {
    if (!item || item.diagnosticOnly) continue
    if (item.kind && item.kind !== 'probe') continue
    const id = String(item.probeId ?? item.probe_id ?? '')
    if (!id) continue
    const slot = byProbe.get(id) ?? { target: null, reference: null }
    slot.reference = item
    byProbe.set(id, slot)
  }

  let totalProbes = 0
  let pairedProbes = 0
  let targetOnlyFailed = 0
  let referenceOnlyFailed = 0
  const pairedTargetItems = []
  const pairedRefItems = []

  for (const { target, reference } of byProbe.values()) {
    if (isProbeUnsupported(target) && isProbeUnsupported(reference)) continue
    totalProbes++
    const tOk = isProbeScorable(target)
    const rOk = isProbeScorable(reference)
    if (tOk && rOk) {
      pairedProbes++
      pairedTargetItems.push(target)
      pairedRefItems.push(reference)
    } else if (!tOk && rOk) {
      targetOnlyFailed++
    } else if (tOk && !rOk) {
      referenceOnlyFailed++
    }
  }

  const unpairedProbes = totalProbes - pairedProbes
  const pairedTargetSummary = summarizeQualityResults(pairedTargetItems)
  const pairedRefSummary = summarizeQualityResults(pairedRefItems)
  const minRequired = totalProbes === 0 ? 1 : Math.max(Math.min(2, totalProbes), Math.ceil(totalProbes * 0.5))
  const hasEnoughPairs = pairedProbes >= minRequired
    && Number.isFinite(pairedTargetSummary.overall_score)
    && Number.isFinite(pairedRefSummary.overall_score)

  const scoreDelta = hasEnoughPairs
    ? Number((pairedTargetSummary.overall_score - pairedRefSummary.overall_score).toFixed(1))
    : null

  const refDims = new Map((pairedRefSummary.dimensions ?? []).map(d => [d.category, d]))
  const dimensions = (pairedTargetSummary.dimensions ?? []).map(td => {
    const rd = refDims.get(td.category)
    const delta = Number.isFinite(td.score) && Number.isFinite(rd?.score)
      ? Number((td.score - rd.score).toFixed(1))
      : null
    return {
      category: td.category,
      label: td.label,
      label_en: td.label_en,
      target_score: td.score,
      reference_score: rd?.score ?? null,
      delta,
      paired_count: td.total,
    }
  })

  let regressionLevel = 'insufficient'
  if (scoreDelta !== null) {
    if (scoreDelta <= -15 || (pairedTargetSummary.repetition_loop_detected && !pairedRefSummary.repetition_loop_detected)) {
      regressionLevel = 'severe'
    } else if (scoreDelta <= -5) {
      regressionLevel = 'mild'
    } else {
      regressionLevel = 'none'
    }
  }

  return {
    paired_target_score: hasEnoughPairs ? pairedTargetSummary.overall_score : null,
    paired_reference_score: hasEnoughPairs ? pairedRefSummary.overall_score : null,
    score_delta: scoreDelta,
    regression_level: regressionLevel,
    paired_probes: pairedProbes,
    total_probes: totalProbes,
    unpaired_probes: unpairedProbes,
    target_only_failed: targetOnlyFailed,
    reference_only_failed: referenceOnlyFailed,
    dimensions,
  }
}

const computeBaselineDiff = (summary, baselineEntry) => {
  if (!summary || !baselineEntry) return null
  const prevScore = Number.isFinite(baselineEntry.overall_score)
    ? baselineEntry.overall_score
    : Number.isFinite(baselineEntry.target_summary?.overall_score)
      ? baselineEntry.target_summary.overall_score
      : null
  const prevTps = Number.isFinite(baselineEntry.target_summary?.tokens_per_second)
    ? baselineEntry.target_summary.tokens_per_second
    : (Number.isFinite(baselineEntry.summary?.tokens_per_second) ? baselineEntry.summary.tokens_per_second : null)
  const scoreDelta = Number.isFinite(summary.overall_score) && prevScore !== null
    ? Number((summary.overall_score - prevScore).toFixed(1))
    : null
  const tpsDelta = Number.isFinite(summary.tokens_per_second) && prevTps !== null
    ? Number((summary.tokens_per_second - prevTps).toFixed(2))
    : null
  return {
    previous_id: baselineEntry.id,
    previous_at: baselineEntry.finished_at || baselineEntry.created_at || 0,
    previous_score: prevScore,
    score_delta: scoreDelta,
    previous_tokens_per_second: prevTps,
    tokens_per_second_delta: tpsDelta,
  }
}

const itemView = (item, includeReplies) => ({
  item_id: item.itemId,
  side: item.side,
  kind: item.kind,
  probe_id: item.probeId,
  category: item.category,
  title: item.title,
  state: item.state,
  diagnostic_only: Boolean(item.diagnosticOnly),
  error: item.error ?? '',
  reasoning_length: Number.isFinite(item.reasoningLength) ? item.reasoningLength : 0,
  started_at: item.startedAt ?? 0,
  finished_at: item.finishedAt ?? 0,
  output_tokens: Number.isFinite(item.outputTokens) ? item.outputTokens : null,
  request_elapsed_ms: Number.isFinite(item.requestElapsedMs) ? item.requestElapsedMs : null,
  tokens_per_second: Number.isFinite(item.tokensPerSecond) ? item.tokensPerSecond : null,
  cache_read_tokens: Number.isFinite(item.usage?.cacheReadTokens) ? item.usage.cacheReadTokens : null,
  cache_write_tokens: Number.isFinite(item.usage?.cacheWriteTokens) ? item.usage.cacheWriteTokens : null,
  temperature_applied: typeof item.temperatureApplied === 'boolean' ? item.temperatureApplied : null,
  grade: item.grade
    ? {
        status: item.grade.status ?? '',
        score: Number.isFinite(item.grade.score) ? item.grade.score : null,
        passed: typeof item.grade.passed === 'boolean' ? item.grade.passed : null,
        summary: item.grade.summary ?? '',
        checks: item.grade.checks ?? [],
        metrics: item.grade.metrics ?? {},
      }
    : null,
  ...(includeReplies
    ? {
        prompt: String(item.request?.prompt ?? '').slice(0, MAX_REPLY_CHARS),
        text: String(item.text ?? '').slice(0, MAX_REPLY_CHARS),
        tool_calls: (item.toolCalls ?? []).map(c => ({
          id: String(c.id ?? ''),
          name: String(c.name ?? ''),
          arguments: String(c.arguments ?? '').slice(0, 2000),
        })),
      }
    : {}),
})

export function createQualityRunner(ctx, runnerOptions = {}) {
  /** @type {Map<string, any>} */
  const jobs = new Map()
  const history = runnerOptions.history ?? createHistoryStore({ persist: false })
  const isOtherRunning = typeof runnerOptions.isOtherRunning === 'function' ? runnerOptions.isOtherRunning : () => false
  let currentId = null

  const resolveDefault = () => ctx.get('agentDefaultModel')?.currentSelection?.() ?? null

  const validateProvider = (id, label) => {
    const providers = ctx.llm.listProviders()
    if (!providers.some(item => item.id === id)) {
      throw new Error(`未注册的${label} provider：${id}。可用：${providers.map(p => p.id).join(', ') || '（无）'}`)
    }
  }

  const getContextWindow = async (provider, model) => {
    try {
      const info = await ctx.llm.resolveModelInfo?.(provider, model)
      const win = info?.context?.contextWindow
      return Number.isFinite(win) && win > 0 ? win : null
    } catch {
      return null
    }
  }

  const recomputeJob = (job) => {
    const includeCap = job.options.compareScope === 'both' || job.options.compareScope === 'capability'
    const includeDist = job.options.compareScope === 'both' || job.options.compareScope === 'distribution'
    const reasoningEffortActive = Boolean(job.options.reasoningEffort || job.options.referenceReasoningEffort)
    const collectFallbackSides = (kind) => {
      const sidesSet = new Set()
      for (const item of job.items) {
        if (item.kind === kind && item.temperatureFallback) sidesSet.add(item.side)
      }
      return [...sidesSet]
    }
    const capabilityFallbackSides = collectFallbackSides('probe')
    const greedyFallbackSides = collectFallbackSides('greedy')
    const mmdFallbackSides = collectFallbackSides('mmd')
    const allFallbackSides = [...new Set([...capabilityFallbackSides, ...greedyFallbackSides, ...mmdFallbackSides])]
    job.temperatureStatus = {
      any_fallback: allFallbackSides.length > 0,
      fallback_sides: allFallbackSides,
      capability_fallback: capabilityFallbackSides.length > 0,
      capability_fallback_sides: capabilityFallbackSides,
      greedy_fallback: greedyFallbackSides.length > 0,
      greedy_fallback_sides: greedyFallbackSides,
      mmd_fallback: mmdFallbackSides.length > 0,
      mmd_fallback_sides: mmdFallbackSides,
      reasoning_effort_active: reasoningEffortActive,
    }

    if (includeCap) {
      const targetProbes = job.items.filter(i => i.kind === 'probe' && i.side === 'target')
      const refProbes = job.items.filter(i => i.kind === 'probe' && i.side === 'reference')
      job.targetSummary = summarizeQualityResults(targetProbes)
      job.referenceSummary = summarizeQualityResults(refProbes)
      job.comparison = buildPairedComparison(targetProbes, refProbes)
    } else {
      job.targetSummary = null
      job.referenceSummary = null
      job.comparison = null
    }

    if (includeDist) {
      const groupsMap = new Map()
      for (const item of job.items) {
        if (item.kind !== 'mmd') continue
        if (!groupsMap.has(item.probeId)) {
          groupsMap.set(item.probeId, { promptId: item.probeId, title: item.title, targetTexts: [], referenceTexts: [] })
        }
        const g = groupsMap.get(item.probeId)
        if (item.state === 'complete' && item.text && item.text.trim()) {
          if (item.side === 'target') g.targetTexts.push(item.text)
          else g.referenceTexts.push(item.text)
        }
      }
      job.mmd = {
        ...twoSampleMmdTest([...groupsMap.values()], { permutations: 500, seed: 42 }),
        temperature_fallback: mmdFallbackSides.length > 0,
        temperature_fallback_sides: mmdFallbackSides,
        reasoning_effort_active: reasoningEffortActive,
      }

      const greedyMap = new Map()
      for (const item of job.items) {
        if (item.kind !== 'greedy') continue
        if (!greedyMap.has(item.probeId)) {
          greedyMap.set(item.probeId, { promptId: item.probeId, title: item.title, targetText: '', referenceText: '' })
        }
        const g = greedyMap.get(item.probeId)
        if (item.state === 'complete' && item.text && item.text.trim()) {
          if (item.side === 'target') g.targetText = item.text
          else g.referenceText = item.text
        }
      }
      job.greedy = {
        ...computeGreedyDivergence([...greedyMap.values()]),
        temperature_fallback: greedyFallbackSides.length > 0,
        temperature_fallback_sides: greedyFallbackSides,
        reasoning_effort_active: reasoningEffortActive,
      }
    } else {
      job.mmd = null
      job.greedy = null
    }

    if (job.targetSummary && job.baselineEntry) {
      job.baselineDiff = computeBaselineDiff(job.targetSummary, job.baselineEntry)
    } else {
      job.baselineDiff = null
    }
  }

  const snapshot = (job) => {
    const total = job.items.length
    const done = job.items.filter(i => i.state === 'complete' || i.state === 'unsupported' || i.state === 'failed' || i.state === 'cancelled').length
    const targetSummary = job.targetSummary ?? null
    const referenceSummary = job.referenceSummary ?? null
    const comparison = job.comparison ?? null
    const mmd = job.mmd ?? null
    const greedy = job.greedy ?? null
    let riskLevel = targetSummary?.risk_level ?? 'insufficient'
    if (!targetSummary && (mmd || greedy)) {
      const mmdV = mmd?.verdict ?? ''
      const greedyV = greedy?.verdict ?? ''
      if (mmdV === 'divergent' || greedyV === 'divergent') riskLevel = 'degraded'
      else if (mmdV === 'mild_drift' || greedyV === 'minor_flip') riskLevel = 'warning'
      else if (mmdV === 'consistent' || greedyV === 'identical') riskLevel = 'healthy'
      else riskLevel = 'insufficient'
    }
    return {
      id: job.id,
      kind: 'quality',
      source: job.source ?? 'panel',
      mode: job.mode,
      phase: job.phase ?? 'sampling',
      status: job.status,
      provider: job.provider,
      model: job.model,
      reference_provider: job.referenceProvider ?? '',
      reference_model: job.referenceModel ?? '',
      created_at: job.createdAt,
      started_at: job.startedAt ?? null,
      finished_at: job.finishedAt ?? null,
      error: job.error ?? '',
      options: job.options,
      progress: { completed: done, total },
      retry: job.retry ?? null,
      target_summary: targetSummary,
      reference_summary: referenceSummary,
      comparison,
      mmd,
      greedy,
      temperature_status: job.temperatureStatus ?? null,
      baseline_diff: job.baselineDiff ?? null,
      interpretation: (job.status === 'running' || job.status === 'cancelling')
        ? null
        : (job.aiInterpretation ?? buildQualityInterpretation({
            compareScope: job.options.compareScope,
            targetSummary,
            referenceSummary,
            comparison,
            mmd,
            greedy,
            temperatureStatus: job.temperatureStatus ?? null,
            baselineDiff: job.baselineDiff ?? null,
            status: job.status,
          })),
      summary: {
        overall_score: targetSummary?.overall_score ?? null,
        risk_level: riskLevel,
        passed_probes: targetSummary?.passed_probes ?? 0,
        total_scorable: targetSummary?.total_scorable ?? 0,
        tokens_per_second: targetSummary?.tokens_per_second ?? null,
        throughput_samples: targetSummary?.throughput_samples ?? 0,
        score_delta: comparison?.score_delta ?? null,
        regression_level: comparison?.regression_level ?? '',
        mmd_p_value: mmd?.p_value ?? null,
        mmd_verdict: mmd?.verdict ?? '',
        greedy_verdict: greedy?.verdict ?? '',
        greedy_early_flip_rate: greedy?.early_flip_rate ?? null,
        greedy_prefix_match: greedy?.mean_prefix_match_ratio ?? null,
      },
      items: job.items.map(item => itemView(item, job.options.includeReplies)),
      notes: notesForQuality(job.mode, job.options.compareScope),
    }
  }

  function prepare(args) {
    const mode = 'compare'
    const presetKey = QUALITY_PRESETS[args.preset] ? args.preset : 'standard'
    const compareScope = ['both', 'capability', 'distribution'].includes(args.compare_scope ?? args.compareScope)
      ? (args.compare_scope ?? args.compareScope)
      : 'both'

    let provider = args.provider
    let model = args.model
    if (!provider || !model) {
      const def = resolveDefault()
      provider ||= def?.provider
      model ||= def?.model
    }
    if (!provider || !model) {
      throw new Error('未指定待测 provider/model，且当前 DSH 没有默认模型选择。')
    }
    validateProvider(provider, '待测')

    const referenceProvider = String(args.reference_provider ?? args.referenceProvider ?? '').trim()
    const referenceModel = String(args.reference_model ?? args.referenceModel ?? '').trim()
    if (!referenceProvider || !referenceModel) {
      throw new Error('降智体检为双渠道对比模式，必须指定基准渠道（reference_provider / reference_model）。')
    }
    validateProvider(referenceProvider, '基准')

    const niahRaw = args.niah_chars ?? args.niahChars
    const options = {
      preset: presetKey,
      compareScope,
      parallel: clamp(args.parallel, 1, 3, 2),
      reasoningEffort: String(args.reasoning_effort ?? args.reasoningEffort ?? ''),
      referenceReasoningEffort: String(args.reference_reasoning_effort ?? args.referenceReasoningEffort ?? ''),
      niahChars: niahRaw !== undefined && niahRaw !== null && niahRaw !== ''
        ? Math.max(0, Math.floor(Number(niahRaw) || 0))
        : null,
      includeReplies: args.include_replies ?? args.includeReplies ?? true,
    }

    const job = {
      id: randomUUID(),
      source: args.source === 'tool' ? 'tool' : 'panel',
      mode,
      provider,
      model,
      referenceProvider,
      referenceModel,
      createdAt: Date.now(),
      status: 'running',
      options,
      items: [],
      targetSummary: null,
      referenceSummary: null,
      comparison: null,
      mmd: null,
      greedy: null,
      baselineEntry: null,
      baselineDiff: null,
      aiInterpretation: null,
      temperatureStatus: null,
      tempUnsupportedKeys: new Set(),
      phase: 'sampling',
      controller: new AbortController(),
    }

    jobs.set(job.id, job)
    currentId = job.id
    const finished = [...jobs.values()].filter(item => item !== job && item.status !== 'running' && item.status !== 'cancelling')
    for (const stale of finished.slice(0, Math.max(0, finished.length - 4))) jobs.delete(stale.id)
    return job
  }

  const tempCacheKey = (side, temp) => (typeof temp === 'number' ? `${side}:${temp}` : '')

  const runSingleItem = async (job, item, signal) => {
    if (signal.aborted) {
      item.state = 'cancelled'
      item.error = '已取消'
      return
    }
    item.state = 'requesting'
    item.error = ''
    item.text = ''
    item.toolCalls = []
    item.usage = null
    item.grade = null
    item.startedAt = Date.now()
    item.finishedAt = 0

    const provider = item.side === 'reference' ? job.referenceProvider : job.provider
    const model = item.side === 'reference' ? job.referenceModel : job.model
    const reasoningEffort = item.side === 'reference' ? job.options.referenceReasoningEffort : job.options.reasoningEffort
    const tKey = tempCacheKey(item.side, item.request.temperature)

    let result = await streamProbeCall({
      llm: ctx.llm,
      provider,
      model,
      prompt: item.request.prompt,
      system: item.request.system,
      tools: item.request.tools,
      temperature: item.request.temperature,
      omitTemperature: Boolean(tKey && job.tempUnsupportedKeys.has(tKey)),
      reasoningEffort,
      maxTokens: item.request.maxTokens,
      maxVisibleChars: item.request.maxVisibleChars ?? 0,
      signal,
      onText: (text) => {
        item.state = 'streaming'
        item.text = text
      },
    })
    if (result.temperatureFallback && tKey) {
      job.tempUnsupportedKeys.add(tKey)
    }

    // 对 greedy / mmd 短采样项：若首次因深度思考耗尽输出上限导致无正文，
    // 自动提高上限并附带“直接输出正文、避免长思考”的提示重试 1 次。
    if ((item.kind === 'greedy' || item.kind === 'mmd')
      && !signal.aborted
      && !result.error
      && !result.text.trim()
      && result.reasoningText?.trim()) {
      const nudgeSystem = [item.request.system, 'Answer immediately with only the final text, without extended thinking.'].filter(Boolean).join(' ')
      const retryRes = await streamProbeCall({
        llm: ctx.llm,
        provider,
        model,
        prompt: item.request.prompt,
        system: nudgeSystem,
        tools: null,
        temperature: item.request.temperature,
        omitTemperature: Boolean(tKey && job.tempUnsupportedKeys.has(tKey)),
        reasoningEffort,
        maxTokens: Math.max(16384, (item.request.maxTokens ?? 12288)),
        maxVisibleChars: item.request.maxVisibleChars ?? 0,
        signal,
        onText: (text) => {
          item.state = 'streaming'
          item.text = text
        },
      })
      if (retryRes.temperatureFallback && tKey) {
        job.tempUnsupportedKeys.add(tKey)
      }
      const combinedFallback = Boolean(result.temperatureFallback || retryRes.temperatureFallback)
      if (retryRes.text.trim() || retryRes.error) {
        result = { ...retryRes, temperatureFallback: combinedFallback }
      } else {
        result = {
          ...retryRes,
          temperatureFallback: combinedFallback,
          reasoningText: retryRes.reasoningText || result.reasoningText,
        }
      }
    }

    item.text = result.text
    item.reasoningText = result.reasoningText
    item.reasoningLength = result.reasoningText ? result.reasoningText.length : 0
    item.toolCalls = result.toolCalls
    item.usage = result.usage
    item.finish = result.finish
    item.outputTokens = result.outputTokens
    item.requestElapsedMs = result.requestElapsedMs
    item.tokensPerSecond = result.tokensPerSecond
    item.temperatureApplied = Boolean(result.temperatureApplied)
    item.temperatureFallback = Boolean(result.temperatureFallback)
    item.finishedAt = Date.now()

    if (item.kind === 'probe') {
      const grade = gradeProbe(item.probe, result)
      item.grade = grade
      if (grade.status === 'unsupported') {
        item.state = 'unsupported'
        item.error = result.error || ''
      } else if (signal.aborted) {
        item.state = 'cancelled'
        item.error = result.error || '已取消'
      } else if (result.error) {
        item.state = 'failed'
        item.error = result.error
      } else {
        item.state = 'complete'
        item.error = ''
      }
    } else {
      // MMD / Greedy 短采样项
      if (signal.aborted) {
        item.state = 'cancelled'
        item.error = result.error || '已取消'
      } else if (result.error) {
        item.state = 'failed'
        item.error = result.error
      } else if (!result.text.trim()) {
        item.state = 'failed'
        item.error = result.reasoningText?.trim()
          ? `思考耗尽输出上限，未产出正文（reasoning ${result.reasoningText.length} 字符）`
          : '返回空文本'
      } else {
        item.state = 'complete'
        item.error = ''
      }
    }
  }

  async function execute(args, existingJob) {
    const job = existingJob ?? prepare(args)
    const signal = args.signal ? AbortSignal.any([args.signal, job.controller.signal]) : job.controller.signal

    try {
      job.startedAt = Date.now()
      const preset = QUALITY_PRESETS[job.options.preset]
      const includeCap = job.options.compareScope === 'both' || job.options.compareScope === 'capability'
      const includeDist = job.options.compareScope === 'both' || job.options.compareScope === 'distribution'

      job.baselineEntry = await history.latestBaseline({
        kind: 'quality',
        provider: job.provider,
        model: job.model,
        referenceProvider: job.referenceProvider,
        referenceModel: job.referenceModel,
        excludeId: job.id,
      }).catch(() => null)

      const items = []
      const sides = ['target', 'reference']

      if (includeCap) {
        const targetWin = await getContextWindow(job.provider, job.model)
        const refWin = await getContextWindow(job.referenceProvider, job.referenceModel)
        const effectiveWin = targetWin && refWin ? Math.min(targetWin, refWin) : (targetWin || refWin)
        const probes = generateQualityProbes({
          preset: job.options.preset,
          niahChars: job.options.niahChars ?? undefined,
          contextWindow: effectiveWin,
          includeTools: true,
        })
        for (const side of sides) {
          for (const probe of probes) {
            items.push({
              itemId: `${side}:${probe.id}`,
              side,
              kind: 'probe',
              probeId: probe.id,
              category: probe.category,
              title: probe.title,
              weight: probe.weight,
              diagnosticOnly: probe.diagnosticOnly,
              cacheGroup: probe.cacheGroup || '',
              cacheStep: probe.cacheStep || 0,
              probe,
              request: {
                prompt: probe.prompt,
                system: probe.system || '',
                tools: probe.tools || null,
                temperature: probe.temperature,
                maxTokens: probe.maxTokens,
              },
              state: 'queued',
              text: '',
              toolCalls: [],
              usage: null,
              grade: null,
              error: '',
            })
          }
        }
      }

      if (includeDist) {
        // 交错调度 target 与 reference，避免提前取消或运行中一侧样本长期为空
        const gPrompts = GREEDY_PROMPTS.slice(0, preset.greedyPrompts ?? 6)
        for (const prompt of gPrompts) {
          for (const side of sides) {
            items.push({
              itemId: `${side}:${prompt.id}`,
              side,
              kind: 'greedy',
              probeId: prompt.id,
              category: 'distribution_greedy',
              title: prompt.title,
              weight: 0,
              diagnosticOnly: true,
              cacheGroup: '',
              cacheStep: 0,
              probe: null,
              request: {
                prompt: prompt.prompt,
                system: GREEDY_SYSTEM_PROMPT,
                tools: null,
                temperature: 0,
                maxTokens: prompt.maxTokens ?? 12288,
                maxVisibleChars: prompt.maxVisibleChars ?? 360,
              },
              state: 'queued',
              text: '',
              toolCalls: [],
              usage: null,
              grade: null,
              error: '',
            })
          }
        }
        const prompts = MMD_PROMPTS.slice(0, preset.mmdPrompts)
        for (const prompt of prompts) {
          for (let s = 1; s <= preset.mmdSamples; s++) {
            for (const side of sides) {
              items.push({
                itemId: `${side}:${prompt.id}:${s}`,
                side,
                kind: 'mmd',
                probeId: prompt.id,
                category: 'distribution_mmd',
                title: prompt.title,
                weight: 0,
                diagnosticOnly: true,
                cacheGroup: '',
                cacheStep: 0,
                probe: null,
                request: {
                  prompt: prompt.prompt,
                  system: MMD_SYSTEM_PROMPT,
                  tools: null,
                  temperature: 1.0,
                  maxTokens: prompt.maxTokens ?? 12288,
                  maxVisibleChars: prompt.maxVisibleChars ?? 260,
                },
                state: 'queued',
                text: '',
                toolCalls: [],
                usage: null,
                grade: null,
                error: '',
              })
            }
          }
        }
      }

      job.items = items
      job.phase = 'sampling'

      let cursor = 0
      const worker = async () => {
        while (!signal.aborted && cursor < items.length) {
          const item = items[cursor++]
          await runSingleItem(job, item, signal)
          recomputeJob(job)
        }
      }
      await Promise.all(Array.from({ length: Math.min(job.options.parallel, Math.max(1, items.length)) }, worker))

      if (job.retryPromise) await job.retryPromise.catch(() => {})
      recomputeJob(job)

      if (signal.aborted) {
        job.phase = 'stopped'
        job.status = 'cancelled'
        job.error = '检测已取消'
        for (const item of job.items) {
          if (item.state === 'queued' || item.state === 'requesting' || item.state === 'streaming') {
            item.state = 'cancelled'
            item.error ||= '检测已停止'
          }
        }
      } else {
        job.phase = 'interpreting'
        const fallback = buildQualityInterpretation({
          compareScope: job.options.compareScope,
          targetSummary: job.targetSummary,
          referenceSummary: job.referenceSummary,
          comparison: job.comparison,
          mmd: job.mmd,
          greedy: job.greedy,
          temperatureStatus: job.temperatureStatus,
          baselineDiff: job.baselineDiff,
          status: 'complete',
        })
        job.aiInterpretation = await generateAiInterpretation({
          llm: ctx.llm,
          referenceProvider: job.referenceProvider,
          referenceModel: job.referenceModel,
          referenceReasoningEffort: job.options.referenceReasoningEffort,
          targetProvider: job.provider,
          targetModel: job.model,
          preset: job.options.preset,
          compareScope: job.options.compareScope,
          targetSummary: job.targetSummary,
          referenceSummary: job.referenceSummary,
          comparison: job.comparison,
          mmd: job.mmd,
          greedy: job.greedy,
          temperatureStatus: job.temperatureStatus,
          baselineDiff: job.baselineDiff,
          items: job.items,
          fallback,
          signal,
        })
        job.phase = 'complete'
        job.status = signal.aborted ? 'cancelled' : 'complete'
      }
    } catch (error) {
      job.phase = 'stopped'
      job.status = job.controller.signal.aborted || signal.aborted ? 'cancelled' : 'error'
      job.error = error instanceof Error ? error.message : String(error)
    } finally {
      job.finishedAt = Date.now()
      await history.save(snapshot(job)).catch(() => {})
    }

    return snapshot(job)
  }

  async function retryItem(id, itemId) {
    const job = jobs.get(id ?? currentId)
    if (!job) throw new Error('没有这个体检作业')
    if (job.status === 'cancelling') throw new Error('正在取消体检，暂时不能重试。')
    if (job.retry) throw new Error('已有一个探针正在重试中。')
    const item = job.items.find(entry => entry.itemId === itemId)
    if (!item) throw new Error(`未找到探针项：${itemId}`)
    if (item.state !== 'failed' && item.state !== 'cancelled') {
      throw new Error('只有失败或已取消的探针需要重试。')
    }

    const controller = new AbortController()
    job.retry = { item_id: itemId }
    job.retryController = controller

    const pending = (async () => {
      try {
        await runSingleItem(job, item, controller.signal)
        recomputeJob(job)
        if (job.status === 'complete' && !controller.signal.aborted) {
          const fallback = buildQualityInterpretation({
            compareScope: job.options.compareScope,
            targetSummary: job.targetSummary,
            referenceSummary: job.referenceSummary,
            comparison: job.comparison,
            mmd: job.mmd,
            greedy: job.greedy,
            temperatureStatus: job.temperatureStatus,
            baselineDiff: job.baselineDiff,
            status: 'complete',
          })
          job.aiInterpretation = await generateAiInterpretation({
            llm: ctx.llm,
            referenceProvider: job.referenceProvider,
            referenceModel: job.referenceModel,
            referenceReasoningEffort: job.options.referenceReasoningEffort,
            targetProvider: job.provider,
            targetModel: job.model,
            preset: job.options.preset,
            compareScope: job.options.compareScope,
            targetSummary: job.targetSummary,
            referenceSummary: job.referenceSummary,
            comparison: job.comparison,
            mmd: job.mmd,
            greedy: job.greedy,
            temperatureStatus: job.temperatureStatus,
            baselineDiff: job.baselineDiff,
            items: job.items,
            fallback,
            signal: controller.signal,
          })
        }
      } finally {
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
    return { ok: true, item_id: itemId }
  }

  return {
    jobs,
    get currentId() { return currentId },
    get running() {
      return [...jobs.values()].some(job =>
        job.status === 'running' || job.status === 'cancelling' || Boolean(job.retry))
    },
    async start(args) {
      if (this.running || isOtherRunning()) {
        throw new Error('已有检测或体检任务在进行中，请先等待完成或取消。')
      }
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
        job.status = 'cancelling'
        job.error = '正在取消…'
      }
      return true
    },
    retryItem,
    execute,
    dispose() {
      for (const job of jobs.values()) {
        job.controller.abort()
        job.retryController?.abort()
      }
      jobs.clear()
    },
  }
}
