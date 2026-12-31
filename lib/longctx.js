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
 * @param {{state:string, text:string, expectedCount?:number}[]} samples
 * @param {number} [chars] 本批使用的背景字符数
 * @returns {{chars:number, samples:number, numbers:number[], counts:number[], lastDigits:number[], tokens:number|null, elapsedMs:number|null, notes:string[]}}
 */
export function summarizeBatch(samples, chars = 0) {
  const usable = samples.filter((sample) => sample.state === 'complete' || sample.state === 'truncated')
  const numbers = []
  let tokens = 0
  let tokensKnown = false
  let elapsedMs = 0
  let elapsedKnown = false
  const notes = []
  for (const sample of usable) {
    const parsed = parseSampleNumbers(sample.text)
    numbers.push(...parsed)
    if (Number.isFinite(sample.outputTokens) && sample.outputTokens > 0) {
      tokens += sample.outputTokens
      tokensKnown = true
    }
    if (Number.isFinite(sample.requestElapsedMs) && sample.requestElapsedMs > 0) {
      elapsedMs += sample.requestElapsedMs
      elapsedKnown = true
    }
  }
  if (usable.length < samples.length) {
    notes.push(`${samples.length - usable.length} 条样本未正常结束，已排除`)
  }
  return {
    chars,
    samples: usable.length,
    numbers,
    counts: countsOf(numbers),
    lastDigits: lastDigitDistribution(numbers),
    tokens: tokensKnown ? tokens : null,
    elapsedMs: elapsedKnown ? elapsedMs : null,
    notes,
  }
}

/** 与 fingerprint.parseNumbers 同语义，但避免循环依赖，这里内联一份最小实现。 */
function parseSampleNumbers(text) {
  const runs = []
  let current = []
  let previousEnd = 0
  const source = String(text ?? '')
  for (const match of source.matchAll(/\d+/g)) {
    const separator = source.slice(previousEnd, match.index)
    const value = Number(match[0])
    if (current.length && /\p{L}/u.test(separator)) {
      runs.push(current)
      current = []
    }
    if (value >= VALUE_MIN && value <= VALUE_MAX) current.push(value)
    previousEnd = match.index + match[0].length
  }
  if (current.length) runs.push(current)
  return runs.reduce((best, run) => (run.length > best.length ? run : best), [])
}

/** 判据阈值。改动需同时更新 longctx-test.mjs 的夹具。 */
export const DRIFT_THRESHOLDS = {
  /** Hellinger 距离超过此值视为分布漂移。 */
  hellinger: 0.12,
  /** 末位数字全变差超过此值视为明显改变。 */
  lastDigit: 0.15,
  /** 一阶自相关变化超过此值视为序列结构改变。 */
  lagOne: 0.25,
  /** 每批至少需要的可用样本数。 */
  minSamples: 2,
}

/** 从 analyze() 的结果里取前若干名候选名。 */
function candidateNames(analysis, limit = 5) {
  const ranking = analysis?.ranking ?? analysis?.candidates ?? []
  return ranking
    .slice(0, limit)
    .map((item) => item?.model ?? item?.name ?? item?.id ?? null)
    .filter((name) => typeof name === 'string' && name.length > 0)
}

/**
 * 短批 vs 长批的比对结论。
 *
 * 三态语义（刻意保守）：
 * - `stable`：两批分布接近、首选候选一致。仍只是「当前长度下没看出差别」。
 * - `length-drift`：首选候选不同或分布距离过阈值。这是**长度相关异常线索**，
 *   不是换模证据，必须由反序复测与人工复核确认。
 * - `undetermined`：任一批可用样本不足，或分布退化（例如恒定序列）。
 *
 * @param {object} params
 * @param {ReturnType<typeof summarizeBatch>} params.shortBatch
 * @param {ReturnType<typeof summarizeBatch>} params.longBatch
 * @param {any} [params.shortAnalysis] analyze() 的短批结果
 * @param {any} [params.longAnalysis] analyze() 的长批结果
 * @returns {any}
 */
export function compareBatches({ shortBatch, longBatch, shortAnalysis, longAnalysis }) {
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
    flags: [],
    notes,
  }
  if (shortBatch.samples < minSamples || longBatch.samples < minSamples) {
    notes.push(`可用样本不足：短批 ${shortBatch.samples}、长批 ${longBatch.samples}，至少各需 ${minSamples} 条`)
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

  if (result.hellinger >= DRIFT_THRESHOLDS.hellinger) result.flags.push('分布漂移')
  if (result.lastDigitTv >= DRIFT_THRESHOLDS.lastDigit) result.flags.push('末位结构改变')
  if (result.lagOneDelta !== null && result.lagOneDelta >= DRIFT_THRESHOLDS.lagOne) result.flags.push('序列结构改变')
  if (result.top1Same === false) result.flags.push('首选候选不同')

  if (result.flags.length === 0 && result.top1Same === true) {
    result.verdict = 'stable'
    notes.push('两批分布接近且首选候选一致；只说明当前长度下未看出差别，不构成身份认证')
  } else if (result.flags.length > 0) {
    result.verdict = 'length-drift'
    notes.push('属长度相关异常线索：需反序复测（先长后短）与人工复核，不能据此判定换模')
  }
  if (result.top1Same === null && result.flags.length === 0) {
    result.verdict = 'undetermined'
  }
  return result
}
