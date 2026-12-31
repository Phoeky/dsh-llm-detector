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

/** 判据阈值。改动需同时更新 longctx-test.mjs 的夹具。 */
export const DRIFT_THRESHOLDS = {
  /** 每批至少需要的可用样本数（任一侧不足即不判）。 */
  minSamples: 2,
  /** 每条可用样本至少需要的有效数字数（向上取整的 55% 比例，最少 80）。 */
  minNumbersPerSample: 80,
  /** 一条可用样本至少应有的不同取值数；低于它视为低多样性/程序生成。 */
  minDistinctValues: 20,
  /** 短周期检测的最大周期（只检查不超过序列长度四分之一的周期）。 */
  maxShortPeriod: 32,
  /** 同分布置换检验的最少重排次数（校准可用性门槛；有限次重排只是蒙特卡洛近似）。 */
  minCalibrationPairs: 40,
  /** 置换检验默认重排次数。 */
  permutationRuns: 999,
  /** 置换检验显著性水平（单侧）：pValue <= significance 才判越过校准基线。 */
  significance: 0.025,
  /** 末位数字全变差默认只展示（10 桶、样本量小时波动大），不参与判定。 */
  lastDigitDisplayOnly: true,
}

/**
 * 检测序列的最短周期：存在 p（1..maxPeriod）使至少 90% 的位置满足 s[i] === s[i-p]。
 * 恒定序列返回 1；随机/正常语言模型序列返回 0。用于过滤交替输出 1、355 这类
 * 短周期退化文本——它们的自相关为强负值，会绕过 analyze() 的序列形态检查。
 * @param {number[]} sequence
 * @param {number} [maxPeriod]
 * @returns {number} 0 表示未发现短周期
 */
export function shortPeriod(sequence, maxPeriod = DRIFT_THRESHOLDS.maxShortPeriod) {
  const n = Array.isArray(sequence) ? sequence.length : 0
  if (n < 8) return 0
  const limit = Math.min(maxPeriod, Math.floor(n / 4))
  for (let period = 1; period <= limit; period += 1) {
    let matches = 0
    for (let i = period; i < n; i += 1) if (sequence[i] === sequence[i - period]) matches += 1
    if (matches / (n - period) >= 0.9) return period
  }
  return 0
}

/** 一条样本里不同取值的个数。 */
function distinctCount(sequence) {
  const seen = new Set(sequence)
  return seen.size
}

/**
 * 把一轮采样的回答收成可比对的批次。
 *
 * 过滤规则（对应审查 P1 第三项、P2 短周期与第二轮复审的批内重复/恒定样本）：
 * 1. 状态必须是 complete / truncated；
 * 2. 每条样本的有效数字数必须达到 `minimumNumbersFor(expectedCount)`（最低 80，
 *    或请求数量的 55%），截断且没有数字的回复不算可用样本；
 * 3. 恒定序列（短周期 period = 1，含 90% 位置相同的近恒定）、短周期（period ≥ 2，
 *    且 90% 位置循环）或低多样性（不同取值 < 20）按**逐条回答**的退化输出排除，
 *    不进入统计与校准；一条恒定混在正常回答里不会再被批中位数掩盖；
 * 4. 在同一批内按**解析后的有序数字序列**逐项比较去重（不看原始文本格式），只剔除
 *    重复出现的副本本身，不跨批去重；被剔除副本的条数、数字与用量都不计权：
 *    - 完全相同只保留最先出现的一条；
 *    - 一条**完整的有效短序列**若是另一条有效回答的前缀（例如同一条回复被不同
 *      题面长度截成 310/311/312 个数字的副本），只保留最长的那条；
 *    - 保留原相对顺序；共享同一前缀后分叉的两条回答互不为前缀，两条都保留，
 *      短共同前缀不能桥接合并；
 * 5. 去重与门控后不足 `minSamples`（2）条的批次不再参与判定（见 compareBatches）；
 *    `modelLike` 仍用与 analyze() 相同的序列检查（lag-1 / 小步占比 / 近邻对占比）
 *    对剩余样本做整体形态复核。
 *
 * @param {{state:string, text:string, expectedCount?:number}[]} samples
 * @param {number} [chars] 本批使用的背景字符数
 * @returns {{chars:number, samples:number, sampleLengths:number[], numbers:number[], counts:number[], lastDigits:number[], tokens:number|null, elapsedMs:number|null, modelLike:boolean, excludedDegenerate:number, excludedDuplicates:number, notes:string[]}}
 */
export function summarizeBatch(samples, chars = 0) {
  const valid = []
  let excluded = 0
  let excludedDegenerate = 0
  let excludedDuplicates = 0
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
    const period = shortPeriod(parsed)
    const distinct = distinctCount(parsed)
    // 恒定（period=1，含 90% 位置相同的近恒定）、短周期与低多样性都在逐条层面排除。
    if (period >= 1 || distinct < DRIFT_THRESHOLDS.minDistinctValues) {
      excluded += 1
      excludedDegenerate += 1
      continue
    }
    valid.push({ sample, parsed })
  }
  // 批内去重（在有效回答内按解析后的数字逐项比较）：
  // - 完全相同只保留最先出现的一条；
  // - 当前序列若是另一条更长有效序列的完整前缀，则它是被截断的副本，剔除。
  // 保留项按原相对顺序输出；分叉的两条互不为前缀，都保留。
  const retained = []
  for (let i = 0; i < valid.length; i += 1) {
    const current = valid[i].parsed
    let duplicate = false
    for (let j = 0; j < valid.length && !duplicate; j += 1) {
      if (j === i) continue
      const other = valid[j].parsed
      if (other.length < current.length) continue
      if (other.length === current.length) {
        if (j < i && sequencesEqual(current, other)) duplicate = true
        continue
      }
      if (isCompletePrefix(current, other)) duplicate = true
    }
    if (duplicate) {
      excludedDuplicates += 1
      continue
    }
    retained.push(valid[i])
  }
  const usable = retained.map((entry) => entry.sample)
  const parsedRuns = retained.map((entry) => entry.parsed)
  const sampleLengths = parsedRuns.map((run) => run.length)
  let tokens = 0
  let tokensKnown = false
  let elapsedMs = 0
  let elapsedKnown = false
  for (const sample of usable) {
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
  const totalExcluded = excluded + excludedDuplicates
  if (totalExcluded > 0) {
    notes.push(`${totalExcluded} 条样本未正常结束、有效数字不足、为恒定/短周期/低多样性退化输出，或在批内重复/是另一条更长有效回答的完整前缀截断副本，已排除（退化 ${excludedDegenerate} 条、批内重复 ${excludedDuplicates} 条）`)
  }
  // 序列检查只在有数字时可用；不足 2 条样本的批次即使形态像模型也不具备比较条件。
  const modelLike = parsedRuns.length > 0 && sequenceModelLike(parsedRuns)
  return {
    chars,
    samples: usable.length,
    sampleLengths,
    numbers,
    counts: countsOf(numbers),
    lastDigits: lastDigitDistribution(numbers),
    tokens: tokensKnown ? tokens : null,
    elapsedMs: elapsedKnown ? elapsedMs : null,
    modelLike,
    excludedDegenerate,
    excludedDuplicates,
    notes,
  }
}

/** 与 fingerprint.parseNumbers 同语义，供批次汇总抽取数字。 */
function parseSampleNumbers(text) {
  return parseNumbers(String(text ?? ''))
}

/** 两条解析后的有序数字序列是否逐项完全相同。 */
function sequencesEqual(a, b) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false
  return true
}

/**
 * `shorter` 是否恰为 `longer` 的完整前缀（逐项比较解析后的数字，不看文本格式）。
 * 只比较前 shorter.length 项；两者长度相等时返回 false（相同序列由相等去重处理）。
 */
function isCompletePrefix(shorter, longer) {
  if (shorter.length >= longer.length) return false
  for (let i = 0; i < shorter.length; i += 1) if (shorter[i] !== longer[i]) return false
  return true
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

/** 线性插值分位数，输入必须已升序。 */
function quantileOfSorted(sorted, quantile) {
  if (!sorted.length) return null
  const position = (sorted.length - 1) * quantile
  const lo = Math.floor(position)
  const hi = Math.ceil(position)
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (position - lo)
}

/**
 * 置换校准：蒙特卡洛近似（同空间、按实际有效数字量），不是精确检验。
 *
 * 原实现把参考库排名特征（中心化/缩放/归一化/加权后的 429 维向量）的前 355 项
 * 平方后当归一化频率——它们既不是频率也不是原始 Hellinger 嵌入，4069/4069 条
 * 前 355 项含负数，平方既不能还原频率也不能给出同长度的零分布。现在改为在
 * **原始计数空间**里做置换检验：
 *
 *  - 统计量就是两批合并前原始 355 桶计数的 Hellinger 距离（与展示的 hellinger 同一个量）；
 *  - 零假设「两批来自同一分布」下，把两侧全部**批内去重后**的有效数字混合后重新排列，
 *    再按两侧**实际有效数字总数**（nShort = 短批去重后有效条数×每条有效数字数，nLong 同理）
 *    切开，每一侧的数字总量与真实数据一一对应；
 *  - 重复 permutations 次得到经验零分布，单侧 pValue = (1 + #{H* ≥ H_obs}) / (B + 1)；
 *    pValue ≤ significance 才判越过校准基线。
 *
 * 可交换性限制：上述零分布只对「同一分布下的独立抽样、交换统计量等价于在合并样本上
 * 无放回重排」成立。单条回答内部以及同回复的副本并非独立（批内复制已在 summarizeBatch
 * 按有序数字去重剔除，不计入数字总量）；不同回答之间即便同源也可能存在序列相关、
 * 近重复或受题面影响，并非严格可交换。有限次 B 重排给出的是蒙特卡洛近似 p 值
 * （标准误差量级约 sqrt(p(1-p)/B)），不能称为精确检验，也不能当作线上误报率。
 * 参考库没有原始计数序列，不参与这里的校准；也不再对排名特征做任何平方/还原。
 *
 * @param {ReturnType<typeof summarizeBatch>} shortBatch 短批汇总（需带计数与有效数字）
 * @param {ReturnType<typeof summarizeBatch>} longBatch 长批汇总
 * @param {{permutations?:number, seed?:string|number}} [options]
 * @returns {{method:string, pairs:number, hellinger:number[], median:number|null, p95:number|null, pValue:number|null, alpha:number, seed:string, pooled:{short:number,long:number}}}
 */
export function calibrateNull(shortBatch, longBatch, options = {}) {
  const alpha = DRIFT_THRESHOLDS.significance
  const seed = options.seed ?? 'longctx-permutation-v1'
  const permutations = Math.floor(Number(options.permutations ?? DRIFT_THRESHOLDS.permutationRuns))
  const empty = {
    method: 'permutation',
    pairs: 0,
    hellinger: [],
    median: null,
    p95: null,
    pValue: null,
    alpha,
    seed: String(seed),
    pooled: { short: 0, long: 0 },
  }
  const countsShort = shortBatch?.counts
  const countsLong = longBatch?.counts
  if (!Array.isArray(countsShort) || !Array.isArray(countsLong) || countsShort.length !== DIMENSION || countsLong.length !== DIMENSION) return empty
  if (!(permutations >= 1)) return empty
  const nShort = countsShort.reduce((sum, value) => sum + value, 0)
  const nLong = countsLong.reduce((sum, value) => sum + value, 0)
  if (nShort < 1 || nLong < 1) return empty
  const total = nShort + nLong
  // 合并后的多重集合（桶索引），零假设下可交换。
  const pool = new Int16Array(total)
  let offset = 0
  for (let bucket = 0; bucket < DIMENSION; bucket += 1) {
    const count = (countsShort[bucket] || 0) + (countsLong[bucket] || 0)
    for (let copy = 0; copy < count; copy += 1) pool[offset++] = bucket
  }
  let state = hashSeed(seed) || 1
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x100000000
  }
  const observed = hellingerDistance(countsShort, countsLong)
  const a = Array(DIMENSION).fill(0)
  const b = Array(DIMENSION).fill(0)
  const values = new Array(permutations)
  let greaterOrEqual = 0
  for (let trial = 0; trial < permutations; trial += 1) {
    for (let i = total - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1))
      const swap = pool[i]
      pool[i] = pool[j]
      pool[j] = swap
    }
    a.fill(0)
    b.fill(0)
    // 按真实两侧的有效数字总量切开：短侧 nShort 个、长侧 nLong 个。
    for (let i = 0; i < nShort; i += 1) a[pool[i]] += 1
    for (let i = nShort; i < total; i += 1) b[pool[i]] += 1
    const h = hellingerDistance(a, b)
    values[trial] = h
    if (h >= observed) greaterOrEqual += 1
  }
  values.sort((x, y) => x - y)
  return {
    method: 'permutation',
    pairs: permutations,
    hellinger: values,
    median: quantileOfSorted(values, 0.5),
    p95: quantileOfSorted(values, 0.95),
    pValue: (1 + greaterOrEqual) / (permutations + 1),
    alpha,
    seed: String(seed),
    pooled: { short: nShort, long: nLong },
  }
}

/**
 * 短批 vs 长批的比对结论。
 *
 * 三态语义（刻意保守）：
 * - `stable`：两批分布未越过同空间置换校准基线，且两侧都有候选排名。仍只是
 *   「当前长度下没看出分布差别」。
 * - `length-drift`：分布越过同空间置换校准基线（pValue ≤ significance）。这是
 *   **长度相关异常线索**，不是换模证据，必须由反序复测与人工复核确认。
 * - `undetermined`：任一批去重+门控后的有效样本不足、序列退化，或没有校准基线可判。
 *
 * 首选候选变化只写入 `candidateChanged` / `hints` 作提示，不进入 flags、不触发
 * length-drift，也不阻止 stable。末位全变差、一阶自相关变化只展示。
 * 距离量（Hellinger / 末位全变差 / 一阶自相关变化）总是展示；是否越过校准基线
 * 由 `calibration` 决定（`calibrateNull` 的置换检验输出）。没有校准时**只展示不判定**。
 *
 * @param {object} params
 * @param {ReturnType<typeof summarizeBatch>} params.shortBatch
 * @param {ReturnType<typeof summarizeBatch>} params.longBatch
 * @param {any} [params.shortAnalysis] analyze() 的短批结果
 * @param {any} [params.longAnalysis] analyze() 的长批结果
 * @param {ReturnType<typeof calibrateNull>|null} [params.calibration]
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
    candidateChanged: null,
    hints: [],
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
    result.candidateChanged = result.top1Same === false
    const inLong = longCandidates.indexOf(result.top1Short)
    const inShort = shortCandidates.indexOf(result.top1Long)
    result.top1ShortRankInLong = inLong >= 0 ? inLong + 1 : null
    result.top1LongRankInShort = inShort >= 0 ? inShort + 1 : null
    const shared = shortCandidates.filter((name) => longCandidates.includes(name))
    result.candidatesShared = shortCandidates.length ? shared.length / shortCandidates.length : null
    if (result.top1Same === false) {
      result.hints.push('首选候选发生变化：仅作提示，不参与漂移判定')
    }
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

  // 同空间置换校准：只有拿到有效校准（置换检验 pValue）才判「越过基线」。
  const calibrated = calibration && calibration.method === 'permutation'
    && Number.isFinite(calibration.pValue)
    && Number.isFinite(calibration.median)
    && Number.isFinite(calibration.p95)
    && Array.isArray(calibration.hellinger)
    && calibration.hellinger.length >= DRIFT_THRESHOLDS.minCalibrationPairs
  if (calibrated) {
    const alpha = Number.isFinite(calibration.alpha) ? calibration.alpha : DRIFT_THRESHOLDS.significance
    result.hellingerNull = {
      median: calibration.median,
      p95: calibration.p95,
      pairs: calibration.pairs,
      pValue: calibration.pValue,
      alpha,
      method: 'permutation',
    }
    result.hellingerAboveNull = calibration.pValue <= alpha
    result.calibrationStatus = 'permutation-null'
    if (result.hellingerAboveNull) result.flags.push('分布越过同长度校准基线')
  } else {
    notes.push('没有可用的同长度同空间校准基线：距离只展示，不判定漂移')
  }
  if (result.candidateChanged) notes.push('首选候选发生变化仅作提示，不参与漂移判定')

  if (calibrated) {
    if (result.hellingerAboveNull) {
      result.verdict = 'length-drift'
      notes.push('属长度相关异常线索：需反序复测（先长后短）与人工复核，不能据此判定换模')
    } else if (result.top1Same === null) {
      notes.push('分布未越过校准基线，但有一侧缺少候选排名，不冒充 stable')
    } else {
      result.verdict = 'stable'
      notes.push(result.top1Same
        ? '两批分布未越过同长度同空间校准基线且首选候选一致；只说明当前长度下未看出差别，不构成身份认证'
        : '两批分布未越过同长度同空间校准基线；首选候选变化仅作提示，不构成漂移判定，也不构成身份认证')
    }
  }
  return result
}

/**
 * 高层入口：从两批回答与两侧 analyze() 结果直接产出比对（含门控与校准）。
 *
 * - 样本数不足 → undetermined
 * - 任一侧序列退化（modelLike=false）→ undetermined
 * - 无校准基线 → 只展示距离、不判漂移
 * - 有校准基线 → 置换检验 pValue ≤ significance 才判 length-drift；候选变化只提示
 *
 * @param {object} params
 * @param {any[]} params.shortSamples 短批样本（runRound 产出的 sample 数组）
 * @param {any[]} params.longSamples 长批样本
 * @param {any} params.shortAnalysis 短批 analyze() 结果
 * @param {any} params.longAnalysis 长批 analyze() 结果
 * @param {any} params.artifact 冻结检测器（用于校准）
 * @param {number} [params.k] 仅为兼容旧调用保留；不再使用——有效条数与数字量一律由
 *   summarizeBatch 的结果决定，绝不使用请求样本数
 * @param {ReturnType<typeof calibrateNull>|null} [params.calibration]
 * @param {number} [params.permutations] 置换次数（默认 DRIFT_THRESHOLDS.permutationRuns）
 * @param {string|number} [params.seed] 置换种子
 * @returns {{verdict:string, short_batch:any, long_batch:any, comparison:any, notes:string[]}}
 */
export function evaluateLongContext({
  shortSamples,
  longSamples,
  shortAnalysis,
  longAnalysis,
  artifact = null,
  k = undefined,
  calibration = null,
  permutations = DRIFT_THRESHOLDS.permutationRuns,
  seed = 'longctx-permutation-v1',
}) {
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
  // 校准只由实际有效样本汇总得到：k 与 artifact 不参与（参考库是排名特征空间，
  // 与这里的原始计数统计量不同空间，且没有批内长度信息）。调用方传入的合法
  // 置换校准（calibration.method === 'permutation'）可复用，否则现场按两侧
  // 实际有效数字总量重排生成。
  const nullCalibration = calibration && calibration.method === 'permutation'
    ? calibration
    : calibrateNull(shortBatch, longBatch, { permutations, seed })
  const comparison = compareBatches({
    shortBatch,
    longBatch,
    shortAnalysis,
    longAnalysis,
    calibration: nullCalibration,
  })
  if (comparison.calibrationStatus === 'unavailable') {
    notes.push('没有可用的同长度同空间校准基线：距离只展示，不判漂移')
  }
  return { verdict: comparison.verdict, short_batch: shortBatch, long_batch: longBatch, comparison, notes }
}

/** 长批样本对应的背景字符数；取不到时用 0 表示无法判断。 */
function longBatchChars(samples) {
  const chars = samples?.length ? Number(samples[0]?.chars ?? samples[0]?.challenge?.chars ?? 0) : 0
  return Number.isFinite(chars) && chars > 0 ? chars : 0
}
