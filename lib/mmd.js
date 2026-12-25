/**
 * 无 logprobs 黑盒双样本分布检验（MMD，Maximum Mean Discrepancy）。
 *
 * 参考 "Model Equality Testing: Which Model Is This API Serving?" (ICLR) 的思路，
 * 在无法获取底层 logprobs 的前提下，仅基于文本样本用正定字符串核计算无偏
 * $\widehat{\text{MMD}}^2_u$，并通过分层置换检验给出 p-value 与漂移结论。
 *
 * 零外部依赖，纯 JS 实现。
 */

/** 精选低拒答、高区分度的开放式短提示词（中英混合）。 */
export const MMD_SYSTEM_PROMPT = 'Answer directly and concisely.'

export const MMD_PROMPTS = [
  {
    id: 'mmd-city-list',
    title: '城市联想清单',
    prompt: 'Name 5 interesting coastal cities around the world and give one short phrase describing each.',
    maxTokens: 12288,
    maxVisibleChars: 260,
  },
  {
    id: 'mmd-story-open',
    title: '科幻短句续写',
    prompt: 'Write the opening two sentences of a quiet science fiction story set on a tidal moon.',
    maxTokens: 12288,
    maxVisibleChars: 260,
  },
  {
    id: 'mmd-zh-metaphor',
    title: '中文比喻表达',
    prompt: '用一到两句简洁自然的中文，把“深夜调试代码”比喻成一种日常活动。',
    maxTokens: 12288,
    maxVisibleChars: 260,
  },
  {
    id: 'mmd-zh-breakfast',
    title: '早餐推荐',
    prompt: '随便列举 4 种适合工作日的快手早餐，每项用几个字简要说明。',
    maxTokens: 12288,
    maxVisibleChars: 260,
  },
  {
    id: 'mmd-color-palette',
    title: '配色灵感',
    prompt: 'Suggest 4 evocative color names for an autumn library theme, separated by commas with a brief mood note.',
    maxTokens: 12288,
    maxVisibleChars: 260,
  },
  {
    id: 'mmd-zh-advice',
    title: '学习小贴士',
    prompt: '给出 3 条关于如何高效记技术笔记的简短建议，每条不超过 18 个字。',
    maxTokens: 12288,
    maxVisibleChars: 260,
  },
]

const PREFIX_LEN = 48

const normalizeText = (text) => String(text ?? '')
  .trim()
  .replace(/\s+/g, ' ')
  .toLowerCase()

const addWeight = (map, key, weight = 1) => {
  map.set(key, (map.get(key) ?? 0) + weight)
}

/**
 * 提取文本的稀疏 L2 归一化特征与前缀串，用于正定字符串核计算。
 *
 * 特征组成：字符 3-gram、词 unigram/bigram、长度分桶、前 4 字符 token 前缀。
 *
 * @param {string} text
 * @returns {{ sparse: Map<string, number>, prefix: string }}
 */
export function extractTextFeatures(text) {
  const norm = normalizeText(text)
  const sparse = new Map()

  // 字符 3-gram（同时覆盖中文与英文）
  if (norm.length >= 3) {
    for (let i = 0; i <= norm.length - 3; i++) {
      addWeight(sparse, `c3:${norm.slice(i, i + 3)}`, 1)
    }
  } else if (norm.length > 0) {
    addWeight(sparse, `c3:${norm}`, 1)
  }

  // 词 unigram / bigram（按空白与常见中英文标点切分）
  const words = norm
    .split(/[\s,.;:!?()[\]{}"'`~，。；：！？（）【】“”‘’、/\\|<>+=*^%$#@&-]+/)
    .filter(Boolean)
  for (let i = 0; i < words.length; i++) {
    addWeight(sparse, `w1:${words[i]}`, 1.2)
    if (i < words.length - 1) {
      addWeight(sparse, `w2:${words[i]}\u0000${words[i + 1]}`, 1.0)
    }
  }

  // 长度分桶
  addWeight(sparse, `len:${Math.floor(norm.length / 20)}`, 1.0)

  // 前 4 字符前缀
  if (norm.length > 0) {
    addWeight(sparse, `p4:${norm.slice(0, 4)}`, 1.5)
  }

  // L2 归一化
  let sumSq = 0
  for (const val of sparse.values()) sumSq += val * val
  const invNorm = sumSq > 0 ? 1 / Math.sqrt(sumSq) : 0
  if (invNorm > 0) {
    for (const [k, v] of sparse) sparse.set(k, v * invNorm)
  }

  return {
    sparse,
    prefix: norm.slice(0, PREFIX_LEN),
  }
}

const sparseCosine = (a, b) => {
  if (!a.size || !b.size) return a.size === b.size ? 1 : 0
  const [small, large] = a.size <= b.size ? [a, b] : [b, a]
  let dot = 0
  for (const [k, v] of small) {
    const other = large.get(k)
    if (other !== undefined) dot += v * other
  }
  return Math.max(0, Math.min(1, dot))
}

/**
 * 位置归一化字符匹配核：按前 48 个字符的 one-hot 内积做余弦归一化，
 * 保证严格半正定且对完全相同前缀返回 1。
 */
const prefixOverlap = (a, b) => {
  const lenA = a.length
  const lenB = b.length
  if (lenA === 0 && lenB === 0) return 1
  if (lenA === 0 || lenB === 0) return 0
  const minLen = Math.min(PREFIX_LEN, lenA, lenB)
  let matches = 0
  for (let i = 0; i < minLen; i++) {
    if (a[i] === b[i]) matches++
  }
  return matches / Math.sqrt(Math.min(PREFIX_LEN, lenA) * Math.min(PREFIX_LEN, lenB))
}

/**
 * 组合字符串核：`0.65 * cosine(sparse) + 0.35 * prefixOverlap(prefix)`。
 * 两个分量均为合法半正定核，其非负线性组合仍为半正定核。
 */
export function stringKernel(featA, featB) {
  return 0.65 * sparseCosine(featA.sparse, featB.sparse) + 0.35 * prefixOverlap(featA.prefix, featB.prefix)
}

/**
 * 计算无偏双样本 MMD² U-统计量。
 *
 * @param {Float64Array[]} kernelMatrix `(nX+nY) × (nX+nY)` 对称核矩阵
 * @param {number} nX X 样本数（>= 2）
 * @param {number} nY Y 样本数（>= 2）
 * @param {Int32Array|number[]} [indices] 可选的置换索引数组，前 nX 个为 X，后 nY 个为 Y
 * @returns {number}
 */
export function computeMmd2Unbiased(kernelMatrix, nX, nY, indices = null) {
  if (nX < 2 || nY < 2) return 0
  const total = nX + nY
  let sumXX = 0
  let sumYY = 0
  let sumXY = 0

  for (let a = 0; a < nX; a++) {
    const ia = indices ? indices[a] : a
    const row = kernelMatrix[ia]
    for (let b = a + 1; b < nX; b++) {
      const ib = indices ? indices[b] : b
      sumXX += row[ib]
    }
    for (let b = nX; b < total; b++) {
      const ib = indices ? indices[b] : b
      sumXY += row[ib]
    }
  }
  for (let a = nX; a < total; a++) {
    const ia = indices ? indices[a] : a
    const row = kernelMatrix[ia]
    for (let b = a + 1; b < total; b++) {
      const ib = indices ? indices[b] : b
      sumYY += row[ib]
    }
  }

  const termXX = (2 * sumXX) / (nX * (nX - 1))
  const termYY = (2 * sumYY) / (nY * (nY - 1))
  const termXY = (2 * sumXY) / (nX * nY)
  return termXX + termYY - termXY
}

/** 确定性 mulberry32 PRNG，保证给定 seed 时置换检验可复现。 */
const createSeededRng = (seed) => {
  let state = (seed >>> 0) || 1
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000
  }
}

const shuffleInPlace = (arr, rng) => {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = arr[i]
    arr[i] = arr[j]
    arr[j] = tmp
  }
}

/**
 * 分层双样本 MMD 置换检验。
 *
 * @param {Array<{ promptId: string, title?: string, targetTexts: string[], referenceTexts: string[] }>} promptGroups
 * @param {{ permutations?: number, seed?: number }} [options]
 */
export function twoSampleMmdTest(promptGroups, options = {}) {
  const groups = Array.isArray(promptGroups) ? promptGroups : []
  const permutations = Math.max(1, Math.floor(Number(options.permutations) || 500))
  const seed = Number.isFinite(Number(options.seed)) ? Math.floor(Number(options.seed)) : 42

  let totalTarget = 0
  let totalReference = 0
  const validGroups = []

  for (const group of groups) {
    const targetTexts = Array.isArray(group?.targetTexts)
      ? group.targetTexts.map(t => String(t ?? '')).filter(t => t.trim().length > 0)
      : []
    const referenceTexts = Array.isArray(group?.referenceTexts)
      ? group.referenceTexts.map(t => String(t ?? '')).filter(t => t.trim().length > 0)
      : []
    totalTarget += targetTexts.length
    totalReference += referenceTexts.length
    if (targetTexts.length >= 2 && referenceTexts.length >= 2) {
      validGroups.push({
        promptId: String(group.promptId ?? ''),
        title: String(group.title ?? group.promptId ?? ''),
        targetTexts,
        referenceTexts,
      })
    }
  }

  if (!validGroups.length) {
    return {
      verdict: 'insufficient',
      mmd2: null,
      p_value: null,
      z_score: null,
      permutations: 0,
      total_target: totalTarget,
      total_reference: totalReference,
      per_prompt: [],
    }
  }

  // 预计算每个题目的对称核矩阵与观测 MMD²
  const prepared = validGroups.map(group => {
    const nX = group.targetTexts.length
    const nY = group.referenceTexts.length
    const total = nX + nY
    const features = [...group.targetTexts, ...group.referenceTexts].map(extractTextFeatures)
    const kernelMatrix = Array.from({ length: total }, () => new Float64Array(total))
    for (let i = 0; i < total; i++) {
      kernelMatrix[i][i] = 1
      for (let j = i + 1; j < total; j++) {
        const k = stringKernel(features[i], features[j])
        kernelMatrix[i][j] = k
        kernelMatrix[j][i] = k
      }
    }
    const observed = computeMmd2Unbiased(kernelMatrix, nX, nY)
    const indices = Int32Array.from({ length: total }, (_, idx) => idx)
    return {
      promptId: group.promptId,
      title: group.title,
      nX,
      nY,
      kernelMatrix,
      observed,
      indices,
      geCount: 0,
    }
  })

  const numGroups = prepared.length
  const observedMean = prepared.reduce((sum, g) => sum + g.observed, 0) / numGroups
  const rng = createSeededRng(seed)

  let geTotal = 0
  let nullSum = 0
  let nullSumSq = 0

  for (let p = 0; p < permutations; p++) {
    let permSum = 0
    for (let g = 0; g < numGroups; g++) {
      const item = prepared[g]
      shuffleInPlace(item.indices, rng)
      const val = computeMmd2Unbiased(item.kernelMatrix, item.nX, item.nY, item.indices)
      if (val >= item.observed - 1e-12) item.geCount++
      permSum += val
    }
    const permMean = permSum / numGroups
    if (permMean >= observedMean - 1e-12) geTotal++
    nullSum += permMean
    nullSumSq += permMean * permMean
  }

  const pValue = (1 + geTotal) / (1 + permutations)
  const nullMean = nullSum / permutations
  const nullVar = Math.max(0, nullSumSq / permutations - nullMean * nullMean)
  const nullStd = Math.sqrt(nullVar)
  const zScore = (observedMean - nullMean) / Math.max(nullStd, 1e-9)

  const verdict = pValue < 0.01 ? 'divergent' : pValue < 0.05 ? 'mild_drift' : 'consistent'

  return {
    verdict,
    mmd2: Number(observedMean.toFixed(6)),
    p_value: Number(pValue.toFixed(6)),
    z_score: Number(zScore.toFixed(4)),
    permutations,
    total_target: totalTarget,
    total_reference: totalReference,
    per_prompt: prepared.map(item => ({
      prompt_id: item.promptId,
      title: item.title,
      target_count: item.nX,
      reference_count: item.nY,
      mmd2: Number(item.observed.toFixed(6)),
      p_value: Number(((1 + item.geCount) / (1 + permutations)).toFixed(6)),
    })),
  }
}

/**
 * 10 道高信息熵、确定性 T=0 贪心轨迹分叉探针（中英混合，涵盖续写、代码实现、
 * 概念阐释与创意开头）。同一满血模型在 T=0 下输出高度一致；量化带来的微小
 * logit 扰动容易引发早期 top-1 token 翻转与后续轨迹级联分叉。
 */
export const GREEDY_SYSTEM_PROMPT = 'Answer directly and concisely without lengthy deliberation.'

export const GREEDY_PROMPTS = [
  {
    id: 'greedy-code-lru',
    title: 'LRU 缓存实现开头',
    prompt: 'Write a concise TypeScript class implementing an LRU cache using Map. Output only the code starting from `export class LRUCache`.',
    maxTokens: 12288,
    maxVisibleChars: 360,
  },
  {
    id: 'greedy-code-debounce',
    title: '防抖函数实现',
    prompt: 'Write a concise JavaScript debounce(fn, delayMs) function. Output only the code starting directly with `function debounce`.',
    maxTokens: 12288,
    maxVisibleChars: 360,
  },
  {
    id: 'greedy-en-consensus',
    title: 'Raft 选举机制解释',
    prompt: 'In exactly three crisp sentences, explain how Raft prevents split votes during leader election.',
    maxTokens: 12288,
    maxVisibleChars: 360,
  },
  {
    id: 'greedy-en-story',
    title: '英文叙事开头',
    prompt: 'Continue this opening sentence with two vivid sentences: "The lighthouse had not beamed toward the sea for forty years, until the night the barometer stopped moving."',
    maxTokens: 12288,
    maxVisibleChars: 360,
  },
  {
    id: 'greedy-en-architecture',
    title: '分布式系统权衡',
    prompt: 'Give a concise three-point comparison of optimistic versus pessimistic concurrency control in relational databases.',
    maxTokens: 12288,
    maxVisibleChars: 360,
  },
  {
    id: 'greedy-zh-gc',
    title: '中文技术原理阐释',
    prompt: '用简洁的三句话解释为什么三色标记法垃圾回收需要写屏障（write barrier）。',
    maxTokens: 12288,
    maxVisibleChars: 360,
  },
  {
    id: 'greedy-zh-prose',
    title: '中文散文续写',
    prompt: '请自然续写两句话：“凌晨三点的机房只剩空调低频的嗡鸣，屏幕角落那条监控曲线忽然像心电图一样拉直了。”',
    maxTokens: 12288,
    maxVisibleChars: 360,
  },
  {
    id: 'greedy-zh-sql',
    title: 'SQL 窗口函数查询',
    prompt: '直接给出一条 PostgreSQL 查询，用窗口函数找出每个部门薪资排名前 2 的员工（表名 employees，字段 id、name、dept_id、salary）。不要多余解释。',
    maxTokens: 12288,
    maxVisibleChars: 360,
  },
  {
    id: 'greedy-en-math',
    title: '数学证明开篇',
    prompt: 'State the first three concise steps to prove that there are infinitely many prime numbers congruent to 3 modulo 4.',
    maxTokens: 12288,
    maxVisibleChars: 360,
  },
  {
    id: 'greedy-zh-list',
    title: '中文排查清单',
    prompt: '如果线上 Go 服务出现 goroutine 数量持续上涨，按优先级列出前 4 个最该检查的方向，每条不超过 16 个字。',
    maxTokens: 12288,
    maxVisibleChars: 360,
  },
]

const normalizeGreedy = (text) => String(text ?? '').replace(/\r\n/g, '\n').trim()

/**
 * 计算 A/B 渠道在 T=0 贪心解码下的轨迹分叉率。
 *
 * @param {Array<{ promptId: string, title?: string, targetText: string, referenceText: string }>} pairs
 */
export function computeGreedyDivergence(pairs) {
  const valid = []
  for (const pair of Array.isArray(pairs) ? pairs : []) {
    const a = normalizeGreedy(pair?.targetText)
    const b = normalizeGreedy(pair?.referenceText)
    if (!a || !b) continue
    valid.push({
      promptId: String(pair?.promptId ?? ''),
      title: String(pair?.title ?? pair?.promptId ?? ''),
      targetText: a,
      referenceText: b,
    })
  }

  if (!valid.length) {
    return {
      verdict: 'insufficient',
      total_pairs: 0,
      exact_match_rate: null,
      early_flip_rate: null,
      mean_prefix_match_ratio: null,
      mean_similarity: null,
      per_prompt: [],
    }
  }

  let exactMatches = 0
  let earlyFlips = 0
  let sumPrefixRatio = 0
  let sumSimilarity = 0
  const perPrompt = []

  for (const item of valid) {
    const a = item.targetText
    const b = item.referenceText
    const exactMatch = a === b
    let firstDiff = -1
    if (!exactMatch) {
      const minLen = Math.min(a.length, b.length)
      for (let i = 0; i < minLen; i++) {
        if (a[i] !== b[i]) {
          firstDiff = i
          break
        }
      }
      if (firstDiff < 0) firstDiff = minLen
    }
    const prefixLen = Math.min(120, Math.max(a.length, b.length))
    const prefixMatchRatio = exactMatch
      ? 1
      : (firstDiff >= prefixLen ? 1 : firstDiff / Math.max(1, prefixLen))
    const earlyFlip = !exactMatch && firstDiff < 40
    const similarity = stringKernel(extractTextFeatures(a), extractTextFeatures(b))

    if (exactMatch) exactMatches++
    if (earlyFlip) earlyFlips++
    sumPrefixRatio += prefixMatchRatio
    sumSimilarity += similarity

    perPrompt.push({
      prompt_id: item.promptId,
      title: item.title,
      exact_match: exactMatch,
      first_diff_char: firstDiff,
      prefix_match_ratio: Number(prefixMatchRatio.toFixed(4)),
      early_flip: earlyFlip,
      similarity: Number(similarity.toFixed(4)),
    })
  }

  const totalPairs = valid.length
  const exactMatchRate = exactMatches / totalPairs
  const earlyFlipRate = earlyFlips / totalPairs
  const meanPrefixMatchRatio = sumPrefixRatio / totalPairs
  const meanSimilarity = sumSimilarity / totalPairs

  let verdict = 'divergent'
  if (exactMatchRate >= 0.85 || meanPrefixMatchRatio >= 0.90) {
    verdict = 'identical'
  } else if (meanPrefixMatchRatio >= 0.55 && earlyFlipRate < 0.5) {
    verdict = 'minor_flip'
  } else {
    verdict = 'divergent'
  }

  return {
    verdict,
    total_pairs: totalPairs,
    exact_match_rate: Number(exactMatchRate.toFixed(4)),
    early_flip_rate: Number(earlyFlipRate.toFixed(4)),
    mean_prefix_match_ratio: Number(meanPrefixMatchRatio.toFixed(4)),
    mean_similarity: Number(meanSimilarity.toFixed(4)),
    per_prompt: perPrompt,
  }
}
