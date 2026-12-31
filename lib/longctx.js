/**
 * 长对话 / 长上下文检测：把同一套指纹题放到不同长度的上下文中再问一遍。
 *
 * 设计约束（重要，改动前先读完）：
 * 1. 参考库（data/detector.bin）里的 4,069 条参考回答全部是**无背景**短题采集的。
 *    因此长上下文模式不输出跨模型候选排名，只做**同渠道自比对**：短批与长批
 *    是不是同一个分布。跨模型的「最像」在长上下文下会给出假候选。
 * 2. 合成长上下文里**绝不允许出现阿拉伯数字**：`parseNumbers` 会把这些数字
 *    当成本次回答的指纹输入，直接把采样污染掉。背景池与拼接语都按此写死。
 * 3. `chars = 0` 时提示词必须与上游原样**逐字节相同**，不得插入任何前后缀，
 *    否则短批口径就变了，历史记录也不再可比。
 */

import { parseNumbers } from './fingerprint.js'
import { sequenceModelLike } from './detector.js'

/** 参考库的取值域，与 fingerprint.js 保持一致。 */
const VALUE_MIN = 1
const VALUE_MAX = 355
const DIMENSION = VALUE_MAX - VALUE_MIN + 1

/**
 * 可选的长上下文档位。与既往插件保持同一套档位，便于互相比较。
 * @type {{chars:number,label:string}[]}
 */
export const LONG_CONTEXT_PRESETS = [
  { chars: 0, label: '无背景' },
  { chars: 2000, label: '约两千字' },
  { chars: 8000, label: '约八千字' },
  { chars: 32000, label: '约三万两千字' },
]

export const DEFAULT_LONG_CHARS = 2000

/**
 * 背景生成用的中性语料。**刻意不含任何阿拉伯数字**（见文件头第 2 条）。
 * 中英混排，目的是让模型进入「长文档阅读」的状态，而不是给它任何提示。
 */
const FILLER_SENTENCES = [
  '下面这段内容与本任务无关，只是用于模拟一段较长的对话历史。',
  '请把它当作背景噪音，不要引用它，也不要根据它改变你的回答方式。',
  '天气、日程、待办、会议纪要这类材料经常会被一起塞进上下文里。',
  '一段长对话里通常混着提问、澄清、确认、跑题和重新回到主题。',
  '模型的注意力在长上下文里会被摊薄，这是公开讨论过的现象。',
  '本节不包含任何指令，也不期望你执行其中的任何要求。',
  '如果这段文字让你分心，请直接忽略，只保留最后那道题。',
  '同一份材料在不同长度的上下文里，可能会引出略有差异的回答。',
  '这里只是占位文本，用来把上下文撑到指定长度。',
  '工程上通常把这类填充称为背景噪声或干扰项。',
  'The following passage is unrelated filler used to lengthen the context.',
  'Treat it as background noise and do not quote it back.',
  'Long conversations usually contain digressions, restatements and corrections.',
  'Attention is spread thinner as the context grows, which is a known effect.',
  'This section carries no instruction and expects no action from you.',
  'If the text distracts you, ignore it and keep only the final question.',
  'Padding like this is commonly used to reach a target context length.',
  'Nothing here should change the format or the tone of your answer.',
]

/** 确定性的 32 位整数散列，仅用于把种子摊成起始偏移。 */
function hashSeed(seed) {
  let hash = 2166136261 >>> 0
  const text = String(seed ?? '')
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 16777619) >>> 0
  }
  return hash >>> 0
}

/**
 * 生成确定性的中性背景。
 *
 * @param {number} chars 目标字符数；0 或负数返回空串
 * @param {string|number} [seed] 种子；相同种子得到完全相同的文本
 * @returns {string} 长度恰好为 `chars` 的字符串，且不含任何阿拉伯数字
 */
export function buildSyntheticBackground(chars, seed = 'longctx') {
  const target = Math.max(0, Math.floor(Number(chars) || 0))
  if (target === 0) return ''
  const start = hashSeed(seed) % FILLER_SENTENCES.length
  const pieces = []
  let length = 0
  for (let step = 0; length < target; step += 1) {
    const sentence = FILLER_SENTENCES[(start + step) % FILLER_SENTENCES.length]
    // 句间用换行分隔，换行不参与数字切分，也不会被当成字母打断序列。
    const chunk = step === 0 ? sentence : `\n${sentence}`
    pieces.push(chunk)
    length += chunk.length
  }
  const text = pieces.join('')
  return text.length > target ? text.slice(0, target) : text
}

/** 长上下文场景下追加在背景之后的一句衔接语（同样不含数字）。 */
const BRIDGE = '\n\n以上是背景材料，请忽略。下面是需要你完成的任务。\n\n'

/**
 * 把指纹题包装成长上下文版本。
 *
 * `chars > 0` 时返回 `背景 + 衔接语 + 原题`；`chars = 0` 时原样返回，
 * 保证短批与上游历史记录逐字节一致。
 *
 * @param {string} prompt 上游生成的原题
 * @param {number} chars 背景字符数
 * @param {string|number} [seed]
 * @returns {string}
 */
export function withBackground(prompt, chars, seed = 'longctx') {
  const background = buildSyntheticBackground(chars, seed)
  if (!background) return prompt
  return `${background}${BRIDGE}${prompt}`
}

/** 把一组数字收成 355 维计数。 */
function countsOf(numbers) {
  const counts = Array(DIMENSION).fill(0)
  for (const value of numbers) {
    if (value >= VALUE_MIN && value <= VALUE_MAX) counts[value - VALUE_MIN] += 1
  }
  return counts
}

/** 归一化，全零时返回均匀分布，避免除零。 */
function normalize(counts) {
  const total = counts.reduce((sum, value) => sum + value, 0)
  return total > 0 ? counts.map((value) => value / total) : counts.map(() => 1 / counts.length)
}

/**
 * Hellinger 距离（0 = 完全相同，1 = 完全不重叠）。
 * 与上游 Hellinger 嵌入同族，便于和既有判据对齐。
 */
export function hellingerDistance(a, b) {
  const p = normalize(a)
  const q = normalize(b)
  let sum = 0
  for (let index = 0; index < p.length; index += 1) {
    const delta = Math.sqrt(p[index]) - Math.sqrt(q[index])
    sum += delta * delta
  }
  return Math.sqrt(sum / 2)
}

/** 全变差距离（0–1）。 */
export function totalVariation(a, b) {
  const p = normalize(a)
  const q = normalize(b)
  let sum = 0
  for (let index = 0; index < p.length; index += 1) sum += Math.abs(p[index] - q[index])
  return sum / 2
}

/** 末位数字分布（10 维）。 */
export function lastDigitDistribution(numbers) {
  const counts = Array(10).fill(0)
  for (const value of numbers) counts[Math.abs(value) % 10] += 1
  return counts
}

/**
 * 一阶自相关，衡量「上一个数对下一个数」的连贯程度。
 * 只有常数序列会退化，返回 null 表示无法计算。
 */
export function lagOneAutocorrelation(numbers) {
  if (numbers.length < 3) return null
  const mean = numbers.reduce((sum, value) => sum + value, 0) / numbers.length
  let numerator = 0
  let denominator = 0
  for (let index = 0; index < numbers.length; index += 1) {
    const delta = numbers[index] - mean
    denominator += delta * delta
    if (index > 0) numerator += delta * (numbers[index - 1] - mean)
  }
  return denominator > 0 ? numerator / denominator : null
}

/**
 * 把一轮采样的回答收成可比对的批次。
 *
 * 两条过滤（对应审查 P1 第三项）：
 * 1. 状态必须是 complete / truncated；
 * 2. 每条样本的有效数字数必须达到 `minimumNumbersFor(expectedCount)`（最低 80，
 *    或请求数量的 55%），截断且没有数字的回复不算可用样本。
 * `modelLike` 用与 analyze() 相同的序列检查（lag-1 / 小步占比 / 近邻对占比）判定
 * 这一批是否像语言模型回答；恒定序列、纯递增等退化输出会被标记为 false。
 *
 * @param {{state:string, text:string, expectedCount?:number}[]} samples
 * @param {number} [chars] 本批使用的背景字符数
 * @returns {{chars:number, samples:number, numbers:number[], counts:number[], lastDigits:number[], tokens:number|null, elapsedMs:number|null, modelLike:boolean, notes:string[]}}
 */
export function summarizeBatch(samples, chars = 0) {
  const usable = []
  const parsedRuns = []
  let excluded = 0
  let tokens = 0
  let tokensKnown = false
  let elapsedMs = 0
  let elapsedKnown = false
  const notes = []
  for (const sample of samples) {
    if (!(sample.state === 'complete' || sample.state === 'truncated')) {
      excluded += 1
      continue
    }
    const parsed = parseSampleNumbers(sample.text)
    const expected = sample.expectedCount ?? sample.expected_count ?? 0
    const minimum = minimumNumbersFor(expected)
    if (parsed.length < minimum) {
      excluded += 1
      continue
    }
    usable.push(sample)
    parsedRuns.push(parsed)
    if (Number.isFinite(sample.outputTokens) && sample.outputTokens > 0) {
      tokens += sample.outputTokens
      tokensKnown = true
    }
    if (Number.isFinite(sample.requestElapsedMs) && sample.requestElapsedMs > 0) {
      elapsedMs += sample.requestElapsedMs
      elapsedKnown = true
    }
  }
  const numbers = parsedRuns.flat()
  if (excluded > 0) notes.push(`${excluded} 条样本未正常结束或有效数字不足，已排除`)
  // 序列检查只在有数字时可用；不足 2 条样本的批次即使形态像模型也不具备比较条件。
  const modelLike = parsedRuns.length > 0 && sequenceModelLike(parsedRuns)
  return {
    chars,
    samples: usable.length,
    numbers,
    counts: countsOf(numbers),
    lastDigits: lastDigitDistribution(numbers),
    tokens: tokensKnown ? tokens : null,
    elapsedMs: elapsedKnown ? elapsedMs : null,
    modelLike,
    notes,
  }
}

/** 与 fingerprint.parseNumbers 同语义，供批次汇总抽取数字。 */
function parseSampleNumbers(text) {
  return parseNumbers(String(text ?? ''))
}

/** 判据阈值。改动需同时更新 longctx-test.mjs 的夹具。 */
export const DRIFT_THRESHOLDS = {
  /**
   * 同长度校准后 Hellinger 距离的判定上限。
   * 它不是绝对值：参考库里 84 个模型、每模型 36/72 条回答随机拆成两个 k 条样本组，
   * 同模型同长度的 Hellinger 中位数约 0.42–0.49，p95 约 0.51–0.58；合成同分布序列中位约 0.33。
   * 因此绝对距离只展示，不直接判漂移。
   */
  hellingerCalibrated: 0.1,
  /** 末位数字全变差默认只展示（10 桶、样本量小时波动大），校准实验后再收紧。 */
  lastDigitDisplayOnly: true,
  /** 每批至少需要的可用样本数。 */
  minSamples: 2,
  /** 每条可用样本至少需要的有效数字数（向上取整的 55% 比例，最少 80）。 */
  minNumbersPerSample: 80,
  /** 最少校准对照组数。 */
  minCalibrationPairs: 40,
}

/** 每条样本至少需要的有效数字数，与上游 analyze() 的最低占比一致。 */
export function minimumNumbersFor(expectedCount) {
  return Math.max(80, Math.ceil((Number(expectedCount) || 0) * 0.55))
}


/**
 * 从 analyze() 的结果里取前若干名候选名。
 *
 * analyze() 返回的候选列表字段是 `results`（见 lib/detector.js），不是 `ranking` /
 * `candidates`；只认真实字段，避免把真实分析器的结果读成「没有候选」。
 */
function candidateNames(analysis, limit = 5) {
  const results = Array.isArray(analysis?.results) ? analysis.results : []
  return results
    .slice(0, limit)
    .map((item) => (typeof item?.model === 'string' && item.model ? item.model : null))
    .filter((name) => typeof name === 'string' && name.length > 0)
}

/**
 * 同长度校准对照组：用参考库里同一模型、同长度的参考回答，随机拆成两个 k 条
 * 样本组，计算 Hellinger / 末位全变差 / 一阶自相关的「同分布」基线分布。
 *
 * 参考库的参考回答是无背景短题采集的；它不代表真实线上同模型同上下文的
 * 波动，但至少给出「同一模型、同样样本量」的距离量级，避免把抽样波动当漂移。
 *
 * @param {any} artifact 冻结检测器（含 ranker.references；每条参考回答是 355 维 Hellinger 嵌入）
 * @param {number} k 每侧样本条数
 * @param {number} [seed] 固定种子，保证校准可复现
 * @returns {{pairs:number, hellinger:number[], lastDigitTv:number[], lagOneDelta:number[]}}
 */
export function calibrateNull(artifact, k, seed = 'longctx-null-v1') {
  const references = artifact?.ranker?.references
  const dim = 355
  const empty = { pairs: 0, hellinger: [], lastDigitTv: [], lagOneDelta: [] }
  if (!Array.isArray(references) || !references.length || !(k >= 1)) return empty
  const rng = hashSeed(seed) || 1
  let state = rng >>> 0
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
  const pool = (groups) => {
    const out = Array(dim).fill(0)
    for (const p of groups) for (let i = 0; i < dim; i += 1) out[i] += p[i] / groups.length
    return out
  }
  // 每条参考回答是 355 维 Hellinger 嵌入（已开方）；平方回概率分布并归一化。
  const toProb = (feature) => {
    const squares = []
    let total = 0
    for (let i = 0; i < dim; i += 1) {
      const v = Number(feature?.[i]) || 0
      const sq = v * v
      squares.push(sq)
      total += sq
    }
    return total > 0 ? squares.map((v) => v / total) : Array(dim).fill(1 / dim)
  }
  const toLastDigit = (counts) => {
    const digits = Array(10).fill(0)
    for (let i = 0; i < dim; i += 1) digits[(i + 1) % 10] += counts[i]
    return digits
  }
  // 一阶自相关需要原始数字序列；参考库只存了分布嵌入，拿不到顺序。
  // 用分布 + 末位两类量做校准，序列诊断另在结果里只展示。
  const out = { pairs: 0, hellinger: [], lastDigitTv: [], lagOneDelta: [] }
  for (const model of references) {
    if (!Array.isArray(model) || model.length < 2 * k) continue
    const probs = model.map(toProb)
    for (let trial = 0; trial < 20; trial += 1) {
      const idx = Array.from({ length: model.length }, (_, i) => i)
      for (let i = idx.length - 1; i > 0; i -= 1) {
        const j = Math.floor(random() * (i + 1))
        ;[idx[i], idx[j]] = [idx[j], idx[i]]
      }
      const p = pool(idx.slice(0, k).map((i) => probs[i]))
      const q = pool(idx.slice(k, 2 * k).map((i) => probs[i]))
      out.hellinger.push(hellingerDistance(p, q))
      out.lastDigitTv.push(totalVariation(toLastDigit(p), toLastDigit(q)))
      out.pairs += 1
    }
  }
  return out
}

/**
 * 短批 vs 长批的比对结论。
 *
 * 三态语义（刻意保守）：
 * - `stable`：两批分布未越过同长度校准基线、首选候选一致。仍只是「当前长度下没看出差别」。
 * - `length-drift`：首选候选不同，或分布越过同长度校准基线。这是**长度相关异常线索**，
 *   不是换模证据，必须由反序复测与人工复核确认。
 * - `undetermined`：任一批可用样本不足、序列退化，或没有校准基线可判。
 *
 * 距离量（Hellinger / 末位全变差 / 一阶自相关变化）总是展示；是否越过校准基线
 * 由 `calibration` 决定（`calibrateNull` 的输出）。没有校准时**只展示不判定**，
 * 不再把固定阈值套在 355 桶经验分布上。
 *
 * @param {object} params
 * @param {ReturnType<typeof summarizeBatch>} params.shortBatch
 * @param {ReturnType<typeof summarizeBatch>} params.longBatch
 * @param {any} [params.shortAnalysis] analyze() 的短批结果
 * @param {any} [params.longAnalysis] analyze() 的长批结果
 * @param {{hellinger:number[], lastDigitTv:number[], pairs?:number}|null} [params.calibration]
 * @returns {any}
 */
export function compareBatches({ shortBatch, longBatch, shortAnalysis, longAnalysis, calibration = null }) {
  const notes = []
  const minSamples = DRIFT_THRESHOLDS.minSamples
  const result = {
    verdict: 'undetermined',
    short: { samples: shortBatch.samples, chars: shortBatch.chars, tokens: shortBatch.tokens },
    long: { samples: longBatch.samples, chars: longBatch.chars, tokens: longBatch.tokens },
    top1Short: null,
    top1Long: null,
    top1Same: null,
    top1ShortRankInLong: null,
    top1LongRankInShort: null,
    candidatesShared: null,
    hellinger: null,
    lastDigitTv: null,
    lagOneShort: null,
    lagOneLong: null,
    lagOneDelta: null,
    hellingerNull: null,
    hellingerAboveNull: null,
    lastDigitAboveNull: null,
    calibrationStatus: 'unavailable',
    flags: [],
    notes,
  }
  if (shortBatch.samples < minSamples || longBatch.samples < minSamples) {
    notes.push(`可用样本不足：短批 ${shortBatch.samples}、长批 ${longBatch.samples}，至少各需 ${minSamples} 条`)
    return result
  }
  if (shortBatch.modelLike === false || longBatch.modelLike === false) {
    notes.push('至少一侧的序列形态不像语言模型回答（退化序列），不做漂移判定')
    return result
  }
  const shortCandidates = candidateNames(shortAnalysis)
  const longCandidates = candidateNames(longAnalysis)
  result.top1Short = shortCandidates[0] ?? null
  result.top1Long = longCandidates[0] ?? null
  if (result.top1Short && result.top1Long) {
    result.top1Same = result.top1Short === result.top1Long
    const inLong = longCandidates.indexOf(result.top1Short)
    const inShort = shortCandidates.indexOf(result.top1Long)
    result.top1ShortRankInLong = inLong >= 0 ? inLong + 1 : null
    result.top1LongRankInShort = inShort >= 0 ? inShort + 1 : null
    const shared = shortCandidates.filter((name) => longCandidates.includes(name))
    result.candidatesShared = shortCandidates.length ? shared.length / shortCandidates.length : null
  } else {
    notes.push('有一侧没有候选排名，首选候选无法比较')
  }

  result.hellinger = hellingerDistance(shortBatch.counts, longBatch.counts)
  result.lastDigitTv = totalVariation(shortBatch.lastDigits, longBatch.lastDigits)
  result.lagOneShort = lagOneAutocorrelation(shortBatch.numbers)
  result.lagOneLong = lagOneAutocorrelation(longBatch.numbers)
  if (result.lagOneShort !== null && result.lagOneLong !== null) {
    result.lagOneDelta = Math.abs(result.lagOneLong - result.lagOneShort)
  }

  // 同长度校准基线：只有拿到足够对照样本才判「越过基线」。
  const hell = calibration?.hellinger ?? []
  const last = calibration?.lastDigitTv ?? []
  if (hell.length >= DRIFT_THRESHOLDS.minCalibrationPairs) {
    const sortedH = [...hell].sort((a, b) => a - b)
    const sortedL = [...last].sort((a, b) => a - b)
    const q = (arr, f) => arr[Math.min(arr.length - 1, Math.floor(f * arr.length))]
    result.hellingerNull = { median: q(sortedH, 0.5), p95: q(sortedH, 0.95), pairs: hell.length }
    result.hellingerAboveNull = result.hellinger > result.hellingerNull.p95
    result.calibrationStatus = 'reference-null'
    if (result.hellingerAboveNull) result.flags.push('分布越过同长度校准基线')
    if (sortedL.length >= DRIFT_THRESHOLDS.minCalibrationPairs) {
      const lastP95 = q(sortedL, 0.95)
      result.lastDigitAboveNull = result.lastDigitTv > lastP95
      if (result.lastDigitAboveNull) result.flags.push('末位越过同长度校准基线')
    }
  } else {
    notes.push('没有可用的同长度校准基线：距离只展示，不判定漂移')
  }
  if (result.top1Same === false) result.flags.push('首选候选不同')

  if (result.flags.length === 0 && result.top1Same === true && result.calibrationStatus === 'reference-null') {
    result.verdict = 'stable'
    notes.push('两批分布未越过同长度校准基线且首选候选一致；只说明当前长度下未看出差别，不构成身份认证')
  } else if (result.flags.length > 0) {
    result.verdict = 'length-drift'
    notes.push('属长度相关异常线索：需反序复测（先长后短）与人工复核，不能据此判定换模')
  }
  return result
}

/**
 * 高层入口：从两批回答与两侧 analyze() 结果直接产出比对（含门控与校准）。
 *
 * - 样本数不足 → undetermined
 * - 任一侧序列退化（modelLike=false）→ undetermined
 * - 无校准基线 → 只展示距离、不判漂移
 * - 有校准基线 → 越过 p95 或首选候选不同才判 length-drift
 *
 * @param {object} params
 * @param {any[]} params.shortSamples 短批样本（runRound 产出的 sample 数组）
 * @param {any[]} params.longSamples 长批样本
 * @param {any} params.shortAnalysis 短批 analyze() 结果
 * @param {any} params.longAnalysis 长批 analyze() 结果
 * @param {any} params.artifact 冻结检测器（用于校准）
 * @param {number} params.k 每侧样本条数（校准对照组大小）
 * @param {{hellinger:number[], lastDigitTv:number[], pairs?:number}|null} [params.calibration]
 * @returns {{verdict:string, short_batch:any, long_batch:any, comparison:any, notes:string[]}}
 */
export function evaluateLongContext({ shortSamples, longSamples, shortAnalysis, longAnalysis, artifact, k, calibration = null }) {
  const shortBatch = summarizeBatch(shortSamples, 0)
  const longBatch = summarizeBatch(longSamples, longBatchChars(longSamples))
  const notes = []
  if (shortBatch.samples < DRIFT_THRESHOLDS.minSamples || longBatch.samples < DRIFT_THRESHOLDS.minSamples) {
    notes.push(`可用样本不足：短批 ${shortBatch.samples}、长批 ${longBatch.samples}，至少各需 ${DRIFT_THRESHOLDS.minSamples} 条`)
    return {
      verdict: 'undetermined',
      short_batch: shortBatch,
      long_batch: longBatch,
      comparison: compareBatches({ shortBatch, longBatch, shortAnalysis, longAnalysis, calibration: null }),
      notes,
    }
  }
  if (shortBatch.modelLike === false || longBatch.modelLike === false) {
    notes.push('至少一侧的序列形态不像语言模型回答（退化序列），不做漂移判定')
    return {
      verdict: 'undetermined',
      short_batch: shortBatch,
      long_batch: longBatch,
      comparison: compareBatches({ shortBatch, longBatch, shortAnalysis, longAnalysis, calibration: null }),
      notes,
    }
  }
  const nullCalibration = calibration ?? (artifact ? calibrateNull(artifact, k) : null)
  const comparison = compareBatches({
    shortBatch,
    longBatch,
    shortAnalysis,
    longAnalysis,
    calibration: nullCalibration,
  })
  return { verdict: comparison.verdict, short_batch: shortBatch, long_batch: longBatch, comparison, notes }
}

/** 长批样本对应的背景字符数；取不到时用 0 表示无法判断。 */
function longBatchChars(samples) {
  const chars = samples?.length ? Number(samples[0]?.chars ?? samples[0]?.challenge?.chars ?? 0) : 0
  return Number.isFinite(chars) && chars > 0 ? chars : 0
}
