/**
 * 离线台架：长对话/长上下文检测的合成背景、同空间置换校准与退化门控。
 * 全部夹具可复算，不联网、不调用模型。
 */
import assert from 'node:assert/strict'
import {
  buildSyntheticBackground,
  withBackground,
  summarizeBatch,
  compareBatches,
  calibrateNull,
  evaluateLongContext,
  hellingerDistance,
  lastDigitDistribution,
  shortPeriod,
  DRIFT_THRESHOLDS,
  LONG_CONTEXT_PRESETS,
} from '../lib/longctx.js'
import { analyze } from '../lib/detector.js'
import { loadData } from '../lib/data.js'

let passed = 0
const cases = []
const test = (name, fn) => { cases.push({ name, fn }) }
const runTests = async () => {
  for (const { name, fn } of cases) {
    try {
      await fn()
      passed += 1
      console.log(`  ok  ${name}`)
    } catch (error) {
      console.error(`FAIL  ${name}`)
      throw error
    }
  }
}

const PROMPT = '请凭第一反应写出 300 个 1 到 355 之间的随机整数，用逗号分隔。'

/** 确定性“像语言模型”的生成器：与模型哨兵审查夹具同一 LCG 序列。 */
function modelLikeNumbers(seed, length = 300, cap = 355) {
  let state = seed >>> 0
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
  const output = []
  while (output.length < length) {
    let value = 1 + Math.floor(random() * cap)
    const previous = output[output.length - 1]
    for (let attempt = 0; attempt < 24 && previous !== undefined && Math.abs(value - previous) <= 20; attempt++) {
      if (random() < 0.1) break
      value = 1 + Math.floor(random() * cap)
    }
    output.push(value)
  }
  return output
}

const makeBatch = (numbers, count = 3, chars = 0, tokens = 120, state = 'complete') => Array.from({ length: count }, () => ({
  state,
  text: numbers.join(', '),
  outputTokens: tokens,
  requestElapsedMs: 1000,
  expectedCount: numbers.length,
  ...(chars ? { chars } : {}),
}))

/** 同一分析器结果：候选只读 analyze() 的 results 字段。 */
const fakeAnalysis = (top) => ({
  results: [{ model: top }, { model: 'other-a' }, { model: 'other-b' }],
})

test('档位表：0 / 2000 / 8000 / 32000 四档', () => {
  assert.deepEqual(LONG_CONTEXT_PRESETS.map((p) => p.chars), [0, 2000, 8000, 32000])
})

test('背景长度为 0 时返回空串', () => {
  assert.equal(buildSyntheticBackground(0), '')
  assert.equal(buildSyntheticBackground(-5), '')
})

test('背景长度精确等于目标字符数', () => {
  for (const chars of [2000, 8000, 32000]) {
    assert.equal(buildSyntheticBackground(chars).length, chars)
  }
})

test('背景不含任何阿拉伯数字（否则会污染数字指纹）', () => {
  const text = buildSyntheticBackground(32000)
  assert.equal(/\d/.test(text), false, '背景里出现了阿拉伯数字')
})

test('同一种子生成完全相同的文本', () => {
  assert.equal(buildSyntheticBackground(2000, 'seed-a'), buildSyntheticBackground(2000, 'seed-a'))
})

test('不同种子生成不同文本', () => {
  const a = buildSyntheticBackground(2000, 'seed-a')
  const b = buildSyntheticBackground(2000, 'seed-b')
  assert.notEqual(a, b)
})

test('chars=0 时提示词与原题逐字节一致（短批口径不变）', () => {
  assert.equal(withBackground(PROMPT, 0), PROMPT)
})

test('chars>0 时提示词以背景开头、以原题结尾，且前缀无数字', () => {
  const wrapped = withBackground(PROMPT, 2000)
  assert.equal(wrapped.endsWith(PROMPT), true)
  const prefix = wrapped.slice(0, wrapped.length - PROMPT.length)
  assert.equal(/\d/.test(prefix), false)
  assert.equal(prefix.length >= 2000, true)
})

test('summarizeBatch 只取每条样本的最长数字段并累加用量', () => {
  const batch = summarizeBatch([
    { state: 'complete', text: 'a 1 2 3 b 9, 8, 7, 6, 5, 4', outputTokens: 10, requestElapsedMs: 100, expectedCount: 6 },
    { state: 'failed', text: '', outputTokens: null, requestElapsedMs: null, expectedCount: 6 },
  ], 2000)
  // 6 个数字低于最低 80 个的门槛，按 P1 修复口径不算可用样本。
  assert.equal(batch.samples, 0)
  assert.equal(batch.notes.length, 1)

  const longRun = modelLikeNumbers(1)
  const kept = summarizeBatch([
    { state: 'complete', text: `a 1 2 3 b ${longRun.join(', ')}`, outputTokens: 10, requestElapsedMs: 100, expectedCount: 300 },
    { state: 'failed', text: '', outputTokens: null, requestElapsedMs: null, expectedCount: 300 },
  ], 2000)
  assert.equal(kept.samples, 1)
  assert.deepEqual(kept.numbers, longRun)
  assert.equal(kept.tokens, 10)
  assert.equal(kept.chars, 2000)
  assert.equal(kept.notes.length, 1)
})

test('summarizeBatch：有效数字不足（截断/无数字）的样本被排除', () => {
  const batch = summarizeBatch([
    { state: 'truncated', text: '', expectedCount: 300 },
    { state: 'truncated', text: '3, 5, 7', expectedCount: 300 },
    { state: 'complete', text: modelLikeNumbers(1).join(', '), expectedCount: 300 },
  ], 0)
  assert.equal(batch.samples, 1)
  assert.ok(batch.notes.length >= 1)
})

test('summarizeBatch：恒定序列逐条剔除，不入池且样本数/备注同步', () => {
  const constant = { state: 'complete', text: Array(300).fill(7).join(', '), expectedCount: 300 }
  const batch = summarizeBatch([constant, constant, constant], 0)
  assert.equal(batch.samples, 0)
  assert.equal(batch.excludedDegenerate, 3)
  assert.equal(batch.excludedDuplicates, 0)
  assert.equal(batch.numbers.length, 0)
  assert.equal(batch.counts.reduce((sum, value) => sum + value, 0), 0)
  assert.equal(batch.modelLike, false)
  assert.ok(batch.notes.some(note => note.includes('退化 3 条')))
})

test('summarizeBatch：短周期退化（交替 1/355、三周期）被识别并排除', () => {
  const alternating = Array.from({ length: 300 }, (_, i) => (i % 2 ? 355 : 1))
  const cycle3 = Array.from({ length: 300 }, (_, i) => [7, 200, 355][i % 3])
  assert.equal(shortPeriod(alternating), 2)
  assert.equal(shortPeriod(cycle3), 3)
  assert.equal(shortPeriod(modelLikeNumbers(97)), 0)
  for (const seq of [alternating, cycle3]) {
    const batch = summarizeBatch(makeBatch(seq, 3), 0)
    assert.equal(batch.samples, 0, '短周期样本不应计为可用')
    assert.equal(batch.excludedDegenerate, 3)
    assert.equal(batch.modelLike, false)
  }
})

test('summarizeBatch：低多样性（不同取值 < 20）非恒定序列被排除', () => {
  let state = 12345
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 0x100000000 }
  const lowDiversity = Array.from({ length: 300 }, () => 1 + Math.floor(random() * 10))
  assert.ok(new Set(lowDiversity).size < DRIFT_THRESHOLDS.minDistinctValues)
  const batch = summarizeBatch(makeBatch(lowDiversity, 3), 0)
  assert.equal(batch.samples, 0)
  assert.equal(batch.excludedDegenerate, 3)
})

test('Hellinger 距离：同分布为 0，完全不重叠为 1', () => {
  const a = Array(355).fill(0); a[0] = 10
  const b = Array(355).fill(0); b[0] = 10
  const c = Array(355).fill(0); c[354] = 10
  assert.equal(hellingerDistance(a, b), 0)
  assert.equal(Math.abs(hellingerDistance(a, c) - 1) < 1e-9, true)
})

test('末位分布是 10 维计数', () => {
  const dist = lastDigitDistribution([1, 11, 21, 7])
  assert.equal(dist.length, 10)
  assert.equal(dist[1], 3)
  assert.equal(dist[7], 1)
})

test('相同两侧各用三条不同有效回复 → stable（results 字段契约 + 同空间置换校准）', () => {
  // 按去重口径：不能把同一条回复复制三次当三条；两侧各取三条互不相同的有效回复。
  const shortBatch = summarizeBatch(Array.from({ length: 3 }, (_, i) => makeBatch(modelLikeNumbers(11 + i), 1)[0]), 0)
  const longBatch = summarizeBatch(Array.from({ length: 3 }, (_, i) => makeBatch(modelLikeNumbers(11 + i), 1, 2000)[0]), 2000)
  assert.equal(shortBatch.samples, 3)
  assert.equal(longBatch.samples, 3)
  assert.equal(shortBatch.excludedDuplicates, 0)
  const calibration = calibrateNull(shortBatch, longBatch)
  const result = compareBatches({
    shortBatch,
    longBatch,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-a'),
    calibration,
  })
  assert.equal(result.calibrationStatus, 'permutation-null')
  assert.equal(result.hellinger, 0)
  assert.equal(result.hellingerNull.pValue, 1)
  assert.equal(result.verdict, 'stable')
  assert.equal(result.top1Same, true)
  assert.equal(result.top1Short, 'model-a')
  assert.equal(result.flags.length, 0)
})

test('首选候选不同只作提示：不判 length-drift，也不阻止 stable', () => {
  const shortBatch = summarizeBatch(Array.from({ length: 3 }, (_, i) => makeBatch(modelLikeNumbers(11 + i), 1)[0]), 0)
  const longBatch = summarizeBatch(Array.from({ length: 3 }, (_, i) => makeBatch(modelLikeNumbers(11 + i), 1, 2000)[0]), 2000)
  const result = compareBatches({
    shortBatch,
    longBatch,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-b'),
    calibration: calibrateNull(shortBatch, longBatch),
  })
  assert.equal(result.top1Same, false)
  assert.equal(result.candidateChanged, true)
  assert.equal(result.flags.length, 0)
  assert.equal(result.hints.length >= 1, true)
  assert.equal(result.verdict, 'stable')
})

test('分布越过同空间置换校准基线 → length-drift（强漂移 cap220 / cap120）', () => {
  const shortSamples = Array.from({ length: 3 }, (_, i) => ({ state: 'complete', text: modelLikeNumbers(101 + i).join(', '), expectedCount: 300 }))
  const shortBatch = summarizeBatch(shortSamples, 0)
  for (const cap of [220, 120]) {
    const longSamples = Array.from({ length: 3 }, (_, i) => ({ state: 'complete', text: modelLikeNumbers(500 + i, 300, cap).join(', '), expectedCount: 300, chars: 2000 }))
    const longBatch = summarizeBatch(longSamples, 2000)
    const calibration = calibrateNull(shortBatch, longBatch)
    const result = compareBatches({
      shortBatch,
      longBatch,
      shortAnalysis: fakeAnalysis('model-a'),
      longAnalysis: fakeAnalysis('model-a'),
      calibration,
    })
    assert.ok(result.hellinger > 0.4, `cap=${cap} 实际 H=${result.hellinger}`)
    assert.equal(calibration.pValue <= DRIFT_THRESHOLDS.significance, true, `cap=${cap} p=${calibration.pValue}`)
    assert.equal(result.calibrationStatus, 'permutation-null')
    assert.equal(result.hellingerAboveNull, true)
    assert.equal(result.verdict, 'length-drift')
  }
})

test('轻漂移（长侧只截到 300 上限）也能被校准检出', () => {
  const shortSamples = Array.from({ length: 3 }, (_, i) => ({ state: 'complete', text: modelLikeNumbers(101 + i).join(', '), expectedCount: 300 }))
  const longSamples = Array.from({ length: 3 }, (_, i) => ({ state: 'complete', text: modelLikeNumbers(500 + i, 300, 300).join(', '), expectedCount: 300, chars: 2000 }))
  const result = evaluateLongContext({
    shortSamples,
    longSamples,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-a'),
  })
  assert.equal(result.verdict, 'length-drift')
  assert.equal(result.comparison.hellingerAboveNull, true)
})

test('没有校准基线 → 即使分布差异很大也只展示距离、不判漂移', () => {
  const shortSamples = Array.from({ length: 3 }, (_, i) => ({ state: 'complete', text: modelLikeNumbers(101 + i).join(', '), expectedCount: 300 }))
  const longSamples = Array.from({ length: 3 }, (_, i) => ({ state: 'complete', text: modelLikeNumbers(500 + i, 300, 120).join(', '), expectedCount: 300, chars: 2000 }))
  const shortBatch = summarizeBatch(shortSamples, 0)
  const longBatch = summarizeBatch(longSamples, 2000)
  const result = compareBatches({
    shortBatch,
    longBatch,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-a'),
  })
  assert.ok(result.hellinger > 0.5, `实际 H=${result.hellinger}`)
  assert.equal(result.calibrationStatus, 'unavailable')
  assert.equal(result.verdict, 'undetermined')
  // 旧形状（无 method/pValue 的参考库基线）也不被当作可用校准
  const legacy = compareBatches({
    shortBatch,
    longBatch,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-a'),
    calibration: { pairs: 100, hellinger: Array(100).fill(0.45), lastDigitTv: Array(100).fill(0.08) },
  })
  assert.equal(legacy.calibrationStatus, 'unavailable')
  assert.equal(legacy.verdict, 'undetermined')
})

test('任一批样本不足 → undetermined（即使有校准）', () => {
  const shortBatch = summarizeBatch(makeBatch(modelLikeNumbers(7), 3), 0)
  const longBatch = summarizeBatch([makeBatch(modelLikeNumbers(8), 1)[0]], 2000)
  const result = compareBatches({
    shortBatch,
    longBatch,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-b'),
    calibration: calibrateNull(shortBatch, longBatch),
  })
  assert.equal(result.verdict, 'undetermined')
  assert.equal(result.hellinger, null)
})

test('退化序列（恒定值）→ undetermined，即使首选候选不同', () => {
  const constant = { state: 'complete', text: Array(300).fill(7).join(', '), expectedCount: 300 }
  const shortBatch = summarizeBatch([constant, constant, constant], 0)
  const longBatch = summarizeBatch(makeBatch(modelLikeNumbers(9), 3), 2000)
  const result = compareBatches({
    shortBatch,
    longBatch,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-b'),
    calibration: calibrateNull(shortBatch, longBatch),
  })
  assert.equal(shortBatch.modelLike, false)
  assert.equal(result.verdict, 'undetermined')
  assert.equal(result.flags.length, 0)
})

test('短周期退化（交替 1/355）整批 → undetermined', () => {
  const alternating = Array.from({ length: 300 }, (_, i) => (i % 2 ? 355 : 1))
  const shortSamples = Array.from({ length: 3 }, () => ({ state: 'complete', text: alternating.join(', '), expectedCount: 300 }))
  const longSamples = Array.from({ length: 3 }, () => ({ state: 'complete', text: modelLikeNumbers(9).join(', '), expectedCount: 300, chars: 2000 }))
  const result = evaluateLongContext({
    shortSamples,
    longSamples,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-b'),
  })
  assert.equal(result.short_batch.samples, 0)
  assert.equal(result.short_batch.excludedDegenerate, 3)
  assert.equal(result.verdict, 'undetermined')
})

test('缺少候选排名但分布接近 → undetermined（不冒充 stable）', () => {
  const batch = summarizeBatch(Array.from({ length: 3 }, (_, i) => makeBatch(modelLikeNumbers(11 + i), 1)[0]), 0)
  const result = compareBatches({ shortBatch: batch, longBatch: batch, calibration: calibrateNull(batch, batch) })
  assert.equal(result.calibrationStatus, 'permutation-null')
  assert.equal(result.verdict, 'undetermined')
  assert.equal(result.top1Same, null)
})

test('从 analyze() 的真实 results 字段取候选，不读不存在的 ranking/candidates', () => {
  const batch = summarizeBatch(Array.from({ length: 3 }, (_, i) => makeBatch(modelLikeNumbers(11 + i), 1)[0]), 0)
  const result = compareBatches({
    shortBatch: batch,
    longBatch: batch,
    shortAnalysis: { prediction: 'gpt-4o', results: [{ model: 'gpt-4o' }] },
    longAnalysis: { prediction: 'gpt-4o', results: [{ model: 'gpt-4o' }] },
    calibration: calibrateNull(batch, batch),
  })
  assert.equal(result.top1Short, 'gpt-4o')
  assert.equal(result.top1Long, 'gpt-4o')
  assert.equal(result.top1Same, true)
  assert.equal(result.verdict, 'stable')
})

test('calibrateNull：在原始计数空间做同空间置换，不再平方排名特征', () => {
  const a = summarizeBatch(makeBatch(modelLikeNumbers(7), 3), 0)
  const b = summarizeBatch(makeBatch(modelLikeNumbers(7), 3), 0)
  const calibration = calibrateNull(a, b)
  assert.equal(calibration.method, 'permutation')
  assert.equal(calibration.pairs, DRIFT_THRESHOLDS.permutationRuns)
  assert.equal(calibration.hellinger.length, DRIFT_THRESHOLDS.permutationRuns)
  assert.ok(calibration.hellinger.length >= DRIFT_THRESHOLDS.minCalibrationPairs)
  assert.equal(Number.isFinite(calibration.median), true)
  assert.equal(Number.isFinite(calibration.p95), true)
  assert.ok(calibration.median <= calibration.p95)
  assert.equal(calibration.pValue, 1)
  assert.deepEqual(calibration.pooled, {
    short: a.numbers.length,
    long: b.numbers.length,
  })
  // 零分布与展示的 Hellinger 同一量纲：都在 [0,1] 且中位数不会落到参考库特征的 0.42–0.49 旧值
  assert.ok(calibration.median >= 0 && calibration.median <= 1)
  // 旧签名 calibrateNull(artifact, k) 不再可用：只传排名特征/条数时不产出任何基线
  const artifactLike = { ranker: { references: Array.from({ length: 84 }, () => Array.from({ length: 6 }, () => Array.from({ length: 355 }, () => -0.5))) } }
  const legacy = calibrateNull(artifactLike, 2)
  assert.equal(legacy.pairs, 0)
  assert.equal(legacy.pValue, null)
  assert.equal(legacy.hellinger.length, 0)
  // 源码不再通过平方还原排名特征（artifact/references 不参与校准）
  assert.equal(calibrateNull.length, 2, 'calibrateNull 只接收两侧批次与可选参数')
})

test('calibrateNull / evaluateLongContext：按实际有效条数与实际数字量校准，k 与请求条数不参与', () => {
  // 三条互不相同的有效回复：批内重复的副本会被剔除，不能当作独立样本计数。
  const shortSamples = [
    makeBatch(modelLikeNumbers(201), 1)[0],
    makeBatch(modelLikeNumbers(202), 1)[0],
    makeBatch(modelLikeNumbers(203), 1)[0],
  ]
  const allLong = [
    makeBatch(modelLikeNumbers(301), 1, 2000)[0],
    makeBatch(modelLikeNumbers(302), 1, 2000)[0],
    makeBatch(modelLikeNumbers(303), 1, 2000)[0],
  ]
  // 长批第 3 条失败，实际有效仅 2 条；请求是 3 条，但校准必须按实际的 2 条数字量
  const longSamples = [
    allLong[0],
    allLong[1],
    { state: 'failed', text: '', expectedCount: 300, chars: 2000 },
  ]
  const shortBatch = summarizeBatch(shortSamples, 0)
  const longBatch = summarizeBatch(longSamples, 2000)
  assert.equal(shortBatch.samples, 3)
  assert.equal(longBatch.samples, 2)
  const calibration = calibrateNull(shortBatch, longBatch)
  assert.equal(calibration.pooled.short, shortBatch.numbers.length, '短侧按实际有效数字总量')
  assert.equal(calibration.pooled.long, longBatch.numbers.length, '长侧按实际有效数字总量，不是请求 3×300')
  assert.equal(calibration.pooled.long, allLong[0].text.split(', ').length * 2)

  const withK1 = evaluateLongContext({ shortSamples, longSamples, shortAnalysis: fakeAnalysis('model-a'), longAnalysis: fakeAnalysis('model-a'), k: 1 })
  const withK9 = evaluateLongContext({ shortSamples, longSamples, shortAnalysis: fakeAnalysis('model-a'), longAnalysis: fakeAnalysis('model-a'), k: 9 })
  assert.equal(withK1.short_batch.samples, 3)
  assert.equal(withK1.long_batch.samples, 2)
  assert.equal(withK1.comparison.hellingerNull.pairs, DRIFT_THRESHOLDS.permutationRuns)
  assert.equal(withK1.comparison.hellingerNull.pValue, withK9.comparison.hellingerNull.pValue, 'k 不影响校准结果')
  assert.equal(withK1.verdict, withK9.verdict)
})

test('比较结果不含任何概率/准确率字段（避免被读成身份认证）', () => {
  const batch = summarizeBatch(Array.from({ length: 3 }, (_, i) => makeBatch(modelLikeNumbers(11 + i), 1)[0]), 0)
  const result = compareBatches({
    shortBatch: batch,
    longBatch: batch,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-a'),
    calibration: calibrateNull(batch, batch),
  })
  const keys = Object.keys(result).join(',')
  assert.equal(/probab|accuracy|confidence/i.test(keys), false, keys)
})

test('真实分析器契约：相同回复 → 两侧 analyze() 的 results 一致 → evaluateLongContext 判 stable', async () => {
  const data = await loadData()
  // 每侧三条互不相同的有效回复；两侧使用同一组三条回复（允许跨批相同，只做批内去重）。
  const samples = Array.from({ length: 3 }, (_, i) => makeBatch(modelLikeNumbers(11 + i), 1)[0])
  const outputs = samples.map(s => ({ text: s.text, expected_count: 300 }))
  const analysis = analyze(outputs, data.detector, data.models, { allowPartial: true })
  const shortSamples = samples.map(s => ({ ...s, chars: 0 }))
  const longSamples = samples.map(s => ({ ...s, chars: 2000 }))
  const evaluated = evaluateLongContext({
    shortSamples,
    longSamples,
    shortAnalysis: analysis,
    longAnalysis: analysis,
    artifact: data.detector,
  })
  assert.equal(evaluated.short_batch.samples, 3)
  assert.equal(evaluated.long_batch.samples, 3)
  assert.equal(evaluated.comparison.top1Short, analysis.results[0].model)
  assert.equal(evaluated.comparison.top1Long, analysis.results[0].model)
  assert.equal(evaluated.comparison.top1Same, true)
  assert.equal(evaluated.comparison.calibrationStatus, 'permutation-null')
  assert.equal(evaluated.verdict, 'stable')
})

test('审查反例：同生成器独立双批（3×300）不再被固定阈值误报（100 对漂移 < 5%）', () => {
  let drift = 0
  const seen = 100
  for (let pair = 0; pair < seen; pair++) {
    const shortSamples = Array.from({ length: 3 }, (_, i) => ({ state: 'complete', text: modelLikeNumbers(pair * 6 + 1 + i).join(', '), expectedCount: 300 }))
    const longSamples = Array.from({ length: 3 }, (_, i) => ({ state: 'complete', text: modelLikeNumbers(pair * 6 + 4 + i).join(', '), expectedCount: 300, chars: 2000 }))
    const result = evaluateLongContext({
      shortSamples,
      longSamples,
      shortAnalysis: fakeAnalysis('m1'),
      longAnalysis: fakeAnalysis('m1'),
    })
    assert.equal(result.comparison.calibrationStatus, 'permutation-null')
    assert.ok(result.comparison.hellingerNull.pValue >= 0 && result.comparison.hellingerNull.pValue <= 1)
    if (result.verdict === 'length-drift') drift += 1
  }
  assert.ok(drift < seen * 0.05, `同生成器 100 对中误判漂移 ${drift} 对（应 < 5%）`)
})

test('同长度对照：短侧 355 个数字 vs 长侧 220 个数字（同分布）不被长度差异误判', () => {
  let drift = 0
  const seen = 60
  for (let pair = 0; pair < seen; pair++) {
    const shortSamples = Array.from({ length: 3 }, (_, i) => ({ state: 'complete', text: modelLikeNumbers(pair * 6 + 1 + i, 355, 355).join(', '), expectedCount: 300 }))
    const longSamples = Array.from({ length: 3 }, (_, i) => ({ state: 'complete', text: modelLikeNumbers(pair * 6 + 4 + i, 220, 355).join(', '), expectedCount: 300, chars: 2000 }))
    const result = evaluateLongContext({
      shortSamples,
      longSamples,
      shortAnalysis: fakeAnalysis('m1'),
      longAnalysis: fakeAnalysis('m1'),
    })
    assert.equal(result.comparison.hellingerNull.pairs, DRIFT_THRESHOLDS.permutationRuns)
    if (result.verdict === 'length-drift') drift += 1
  }
  assert.ok(drift < seen * 0.1, `同分布不同长度 60 对中误判漂移 ${drift} 对（应 < 10%）`)
})

test('截断缺样三态：空截断排除致不足 → undetermined；缺 1 条仍按实际 2 条校准；无校准 → undetermined', () => {
  // 每侧有效回复必须互不相同：两条截断缺样（空 + 仅 3 个数字）分别验证“缺 1 条仍可校准”与“只剩 1 条不判”。
  const shortSamples = [
    makeBatch(modelLikeNumbers(301), 1)[0],
    makeBatch(modelLikeNumbers(302), 1)[0],
    makeBatch(modelLikeNumbers(303), 1)[0],
  ]
  const validLong = [
    makeBatch(modelLikeNumbers(301), 1, 2000)[0],
    makeBatch(modelLikeNumbers(302), 1, 2000)[0],
  ]
  // 三态之一：空截断样本被排除，长批只剩 2 条，仍按实际有效条数校准（不是请求 3 条），同分布 → stable
  const withEmptyTruncated = [...validLong, { state: 'truncated', text: '', expectedCount: 300, chars: 2000 }]
  const enough = evaluateLongContext({
    shortSamples,
    longSamples: withEmptyTruncated,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-a'),
  })
  assert.equal(enough.short_batch.samples, 3)
  assert.equal(enough.long_batch.samples, 2)
  assert.equal(enough.comparison.calibrationStatus, 'permutation-null')
  assert.equal(enough.verdict, 'stable')
  // 三态之二：短批只剩 1 条有效 → undetermined
  const shortDeficient = [
    shortSamples[0],
    { state: 'truncated', text: '', expectedCount: 300 },
    { state: 'truncated', text: '1, 2, 3', expectedCount: 300 },
  ]
  const lacking = evaluateLongContext({
    shortSamples: shortDeficient,
    longSamples: validLong,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-a'),
  })
  assert.equal(lacking.short_batch.samples, 1)
  assert.equal(lacking.verdict, 'undetermined')
  // 三态之三：有样本但无可用校准（单批缺对照）→ 只展示，不判
  const single = evaluateLongContext({
    shortSamples: [],
    longSamples: validLong,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-a'),
  })
  assert.equal(single.short_batch.samples, 0)
  assert.equal(single.verdict, 'undetermined')
})

// ===== 第二轮复审：批内重复与恒定样本污染（t6） =====

test('批内去重：同一条回复复制多次只计一次，计数与备注同步', () => {
  const numbers = modelLikeNumbers(7001)
  const batch = summarizeBatch(makeBatch(numbers, 3), 0)
  assert.equal(batch.samples, 1, '复制三次只算一条')
  assert.equal(batch.excludedDuplicates, 2, '两个副本被计为批内重复')
  assert.equal(batch.excludedDegenerate, 0)
  assert.equal(batch.numbers.length, 300, '只保留一份数字')
  assert.equal(batch.counts.reduce((sum, value) => sum + value, 0), 300)
  assert.equal(batch.sampleLengths.length, 1)
  assert.ok(batch.notes.some(note => note.includes('批内重复 2 条')))
  // 重复副本不重复计权：与只给一条时的计数完全相同
  const single = summarizeBatch(makeBatch(numbers, 1), 0)
  assert.deepEqual(batch.counts, single.counts)
  assert.deepEqual(batch.numbers, single.numbers)
  assert.equal(batch.tokens, 120, '被剔除副本的用量不计入')
})

test('批内去重按解析后的有序数字：不同文本格式的同一序列视为重复', () => {
  const numbers = modelLikeNumbers(7101)
  const variants = [
    { state: 'complete', text: numbers.join(', '), expectedCount: 300 },
    { state: 'complete', text: `回答如下：\n${numbers.join(' , ')}\n`, expectedCount: 300 },
    { state: 'complete', text: numbers.join('   '), expectedCount: 300 },
  ]
  const batch = summarizeBatch(variants, 0)
  assert.equal(batch.samples, 1)
  assert.equal(batch.excludedDuplicates, 2)
  assert.equal(batch.numbers.length, 300)
  // 数字顺序不同（倒序）不是同一序列，仍算两条独立回复；跨批相同的三条同序回复也不算重复
  const reversed = [...numbers].reverse()
  const two = summarizeBatch([variants[0], { state: 'complete', text: reversed.join(', '), expectedCount: 300 }], 0)
  assert.equal(two.samples, 2)
  assert.equal(two.excludedDuplicates, 0)
})

test('不跨批去重：相同两侧用各自三条不同有效回复保持 stable', () => {
  const replies = [0, 1, 2].map(i => modelLikeNumbers(7201 + i))
  const shortSamples = replies.map(numbers => ({ state: 'complete', text: numbers.join(', '), expectedCount: 300 }))
  const longSamples = replies.map(numbers => ({ state: 'complete', text: numbers.join(', '), expectedCount: 300, chars: 2000 }))
  const result = evaluateLongContext({
    shortSamples,
    longSamples,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-a'),
    permutations: 199,
  })
  assert.equal(result.short_batch.samples, 3)
  assert.equal(result.long_batch.samples, 3)
  assert.equal(result.short_batch.excludedDuplicates, 0)
  assert.equal(result.long_batch.excludedDuplicates, 0)
  assert.equal(result.comparison.hellinger, 0)
  assert.equal(result.comparison.hellingerNull.pValue, 1)
  assert.equal(result.verdict, 'stable')
})

test('两侧各只有一个答案、各自复制三次 → 去重后不足两条，不再虚假 stable/length-drift', () => {
  const a = modelLikeNumbers(7301)
  const b = modelLikeNumbers(7302)
  const shortSamples = makeBatch(a, 3)
  const longSamples = makeBatch(b, 3, 2000)
  const result = evaluateLongContext({
    shortSamples,
    longSamples,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-a'),
    permutations: 199,
  })
  assert.equal(result.short_batch.samples, 1)
  assert.equal(result.long_batch.samples, 1)
  assert.equal(result.short_batch.excludedDuplicates, 2)
  assert.equal(result.long_batch.excludedDuplicates, 2)
  assert.equal(result.verdict, 'undetermined')
  assert.equal(result.comparison.hellinger, null)
  assert.equal(result.comparison.flags.length, 0)
})

test('两条独立有效回复 + 一个重复副本：副本被剔除，等同只有两条', () => {
  const a = modelLikeNumbers(7401)
  const b = modelLikeNumbers(7402)
  const duplicated = summarizeBatch([
    { state: 'complete', text: a.join(', '), expectedCount: 300 },
    { state: 'complete', text: b.join(', '), expectedCount: 300 },
    { state: 'complete', text: a.join(' , '), expectedCount: 300 },
  ], 0)
  const clean = summarizeBatch([
    { state: 'complete', text: a.join(', '), expectedCount: 300 },
    { state: 'complete', text: b.join(', '), expectedCount: 300 },
  ], 0)
  assert.equal(duplicated.samples, 2)
  assert.equal(duplicated.excludedDuplicates, 1)
  assert.deepEqual(duplicated.counts, clean.counts)
  assert.deepEqual(duplicated.numbers, clean.numbers)
  assert.deepEqual(duplicated.sampleLengths, clean.sampleLengths)
  // 仍满足 ≥2 条有效样本，可参与判定
  const shortSamples = [makeBatch(modelLikeNumbers(7403), 1)[0], makeBatch(modelLikeNumbers(7404), 1)[0], makeBatch(modelLikeNumbers(7405), 1)[0]]
  const longClean = [
    { state: 'complete', text: a.join(', '), expectedCount: 300, chars: 2000 },
    { state: 'complete', text: b.join(', '), expectedCount: 300, chars: 2000 },
  ]
  const longDup = [...longClean, { state: 'complete', text: a.join(', '), expectedCount: 300, chars: 2000 }]
  const evClean = evaluateLongContext({ shortSamples, longSamples: longClean, shortAnalysis: fakeAnalysis('model-a'), longAnalysis: fakeAnalysis('model-a'), permutations: 199 })
  const evDup = evaluateLongContext({ shortSamples, longSamples: longDup, shortAnalysis: fakeAnalysis('model-a'), longAnalysis: fakeAnalysis('model-a'), permutations: 199 })
  assert.equal(evDup.long_batch.samples, 2)
  assert.equal(evDup.verdict, evClean.verdict)
  assert.equal(evDup.comparison.hellinger, evClean.comparison.hellinger)
  assert.equal(evDup.comparison.hellingerNull.pValue, evClean.comparison.hellingerNull.pValue)
})

test('恒定单条混入正常回答：逐条剔除后与去掉该条的结果一致（不再被批中位数掩盖）', () => {
  const shortSamples = [
    makeBatch(modelLikeNumbers(1618033), 1)[0],
    makeBatch(modelLikeNumbers(1618034), 1)[0],
    makeBatch(modelLikeNumbers(1618035), 1)[0],
  ]
  const normalLong = [
    { state: 'complete', text: modelLikeNumbers(7501).join(', '), expectedCount: 300, chars: 2000 },
    { state: 'complete', text: modelLikeNumbers(7502).join(', '), expectedCount: 300, chars: 2000 },
  ]
  const constant = { state: 'complete', text: Array(300).fill(7).join(', '), expectedCount: 300, chars: 2000 }
  const mixed = [...normalLong, constant]
  const evMixed = evaluateLongContext({ shortSamples, longSamples: mixed, shortAnalysis: fakeAnalysis('model-a'), longAnalysis: fakeAnalysis('model-a'), permutations: 199 })
  const evClean = evaluateLongContext({ shortSamples, longSamples: normalLong, shortAnalysis: fakeAnalysis('model-a'), longAnalysis: fakeAnalysis('model-a'), permutations: 199 })
  assert.equal(evMixed.long_batch.samples, 2, '恒定条被剔除，不增加有效条数')
  assert.equal(evMixed.long_batch.excludedDegenerate, 1)
  assert.equal(evMixed.long_batch.excludedDuplicates, 0)
  assert.equal(evMixed.long_batch.numbers.length, 600)
  assert.deepEqual(evMixed.long_batch.counts, evClean.long_batch.counts)
  assert.equal(evMixed.comparison.hellinger, evClean.comparison.hellinger)
  assert.equal(evMixed.comparison.hellingerNull.pValue, evClean.comparison.hellingerNull.pValue)
  assert.equal(evMixed.comparison.lagOneLong, evClean.comparison.lagOneLong)
  assert.equal(evMixed.verdict, evClean.verdict)
  assert.equal(evMixed.verdict, 'stable')
  // 整批恒定（三条 7）→ 全部剔除，0 条，不判
  const allConstant = evaluateLongContext({
    shortSamples,
    longSamples: Array.from({ length: 3 }, () => ({ ...constant })),
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-b'),
    permutations: 199,
  })
  assert.equal(allConstant.long_batch.samples, 0)
  assert.equal(allConstant.long_batch.excludedDegenerate, 3)
  assert.equal(allConstant.long_batch.numbers.length, 0)
  assert.equal(allConstant.verdict, 'undetermined')
  assert.equal(allConstant.comparison.flags.length, 0)
})

test('去重+门控后不足 2 条：1 条有效 + 1 条恒定/短周期 → undetermined', () => {
  const shortSamples = [
    makeBatch(modelLikeNumbers(7601), 1)[0],
    makeBatch(modelLikeNumbers(7602), 1)[0],
    makeBatch(modelLikeNumbers(7603), 1)[0],
  ]
  const alternating = Array.from({ length: 300 }, (_, i) => (i % 2 ? 355 : 1))
  const longSamples = [
    { state: 'complete', text: modelLikeNumbers(7604).join(', '), expectedCount: 300, chars: 2000 },
    { state: 'complete', text: Array(300).fill(9).join(', '), expectedCount: 300, chars: 2000 },
    { state: 'complete', text: alternating.join(', '), expectedCount: 300, chars: 2000 },
  ]
  const result = evaluateLongContext({ shortSamples, longSamples, shortAnalysis: fakeAnalysis('model-a'), longAnalysis: fakeAnalysis('model-b'), permutations: 199 })
  assert.equal(result.long_batch.samples, 1)
  assert.equal(result.long_batch.excludedDegenerate, 2)
  assert.equal(result.verdict, 'undetermined')
})

test('置换校准是有限次蒙特卡洛近似：B 自定、p 值以 (1+#{H*≥H_obs})/(B+1) 计', () => {
  const shortBatch = summarizeBatch(Array.from({ length: 3 }, (_, i) => makeBatch(modelLikeNumbers(7701 + i), 1)[0]), 0)
  const longBatch = summarizeBatch(Array.from({ length: 3 }, (_, i) => makeBatch(modelLikeNumbers(7701 + i), 1, 2000)[0]), 2000)
  const cal = calibrateNull(shortBatch, longBatch, { permutations: 99 })
  assert.equal(cal.pairs, 99)
  assert.equal(cal.hellinger.length, 99)
  // 两侧相同 → 任何重排的 H* 都不会超过 0（H_obs=0），p = (1+99)/(99+1) = 1
  assert.equal(cal.pValue, 1)
  // 换种子只改变蒙特卡洛抽样，不改变 H_obs 本身
  const other = calibrateNull(shortBatch, longBatch, { permutations: 99, seed: 'another-seed' })
  assert.equal(other.pairs, 99)
  assert.equal(other.pValue, 1)
})

// ===== 第三轮复审：同一回答的完整前缀截断副本（capped）只保留最长 =====

const sampleOf = (numbers, extra = {}) => ({
  state: 'complete', text: numbers.join(', '), expectedCount: 300, outputTokens: 120, requestElapsedMs: 1000, ...extra,
})

test('截断副本链：同一回答被截成不同长度的完整前缀，只保留最长一条，计数/用量/备注同步', () => {
  const base = modelLikeNumbers(8101, 300)
  // 顺序打乱：280 在前，300 居中，250 在后 → 保留 300（最长），仍按原相对顺序
  const chain = summarizeBatch([sampleOf(base.slice(0, 280), { outputTokens: 111 }), sampleOf(base, { outputTokens: 222 }), sampleOf(base.slice(0, 250), { outputTokens: 333 })], 0)
  assert.equal(chain.samples, 1, '同一回答的三个截断副本只算一条')
  assert.equal(chain.excludedDuplicates, 2)
  assert.equal(chain.excludedDegenerate, 0)
  assert.deepEqual(chain.sampleLengths, [300])
  assert.deepEqual(chain.numbers, base)
  assert.equal(chain.tokens, 222, '被剔除副本的用量不计入')
  assert.equal(chain.elapsedMs, 1000)
  assert.ok(chain.notes.some(note => note.includes('批内重复 2 条')))
  // 副本按最短前缀→最长出现时也保留最长（不看出现顺序，看完整前缀关系）
  const ascending = summarizeBatch([sampleOf(base.slice(0, 250)), sampleOf(base.slice(0, 280)), sampleOf(base)], 0)
  assert.equal(ascending.samples, 1)
  assert.equal(ascending.excludedDuplicates, 2)
  assert.deepEqual(ascending.numbers, base)
  // 仅两个前缀、没有最长完整时也只保留较长那条
  const pair = summarizeBatch([sampleOf(base.slice(0, 250)), sampleOf(base.slice(0, 280))], 0)
  assert.equal(pair.samples, 1)
  assert.equal(pair.excludedDuplicates, 1)
  assert.deepEqual(pair.numbers, base.slice(0, 280))
})

test('截断副本识别按解析后的有序数字（格式变体不影响），保留原相对顺序不被副本打乱', () => {
  const base = modelLikeNumbers(8201, 300)
  const other = modelLikeNumbers(8202, 300)
  const longReply = modelLikeNumbers(8203, 320)
  const formatted = [
    { state: 'complete', text: `回答如下：\n${longReply.slice(0, 260).join(' , ')}\n`, expectedCount: 300 },
    sampleOf(other),
    { state: 'complete', text: longReply.map(v => String(v)).join('   '), expectedCount: 300 },
  ]
  const batch = summarizeBatch(formatted, 0)
  assert.equal(batch.samples, 2)
  assert.equal(batch.excludedDuplicates, 1)
  // 保留结果按原相对顺序：other 在前、longReply 在后（前缀副本被去掉，不改变 others 顺序）
  assert.deepEqual(batch.sampleLengths, [300, 320])
  assert.deepEqual(batch.numbers, [...other, ...longReply])
  // 较短副本作为完整前缀但最后一项之前的格式/分隔不同，仍识别为副本
  const prefixVariant = summarizeBatch([
    { state: 'complete', text: base.join('，').replace(/,/g, ' , '), expectedCount: 300 },
    sampleOf(base.slice(0, 300)),
    sampleOf(base.slice(0, 280)),
  ], 0)
  assert.equal(prefixVariant.samples, 1)
  assert.equal(prefixVariant.excludedDuplicates, 2)
  assert.deepEqual(prefixVariant.numbers, base)
})

test('共享前缀后分叉的两条都保留；短共同前缀不能桥接合并；只差一个数字不是前缀', () => {
  const base = modelLikeNumbers(8301, 300)
  const shared = base.slice(0, 200)
  const branchA = [...shared, ...modelLikeNumbers(8302, 100)]
  const branchB = [...shared, ...modelLikeNumbers(8303, 100)]
  const fork = summarizeBatch([sampleOf(branchA), sampleOf(branchB)], 0)
  assert.equal(fork.samples, 2, '共享 200 个前缀后分叉的两条都是独立分支')
  assert.equal(fork.excludedDuplicates, 0)
  assert.deepEqual(fork.numbers, [...branchA, ...branchB])
  // 再加入短共同前缀：它是两条分支的完整前缀，作为截断副本剔除；两条分叉分支仍都保留（不能被短前缀桥接合并）
  const forkWithShort = summarizeBatch([sampleOf(shared, { outputTokens: 50 }), sampleOf(branchA), sampleOf(branchB)], 0)
  assert.equal(forkWithShort.samples, 2)
  assert.equal(forkWithShort.excludedDuplicates, 1)
  assert.equal(forkWithShort.tokens, 240)
  assert.deepEqual(forkWithShort.numbers, [...branchA, ...branchB])
  // 两条分叉各自再带一个更长的自身前缀副本 → 各只保留自身最长，两条分支仍在
  const forked = summarizeBatch([sampleOf(shared), sampleOf(branchA.slice(0, 260)), sampleOf(branchA), sampleOf(branchB.slice(0, 280)), sampleOf(branchB)], 0)
  assert.equal(forked.samples, 2)
  assert.equal(forked.excludedDuplicates, 3)
  assert.deepEqual(forked.numbers, [...branchA, ...branchB])
  // 等长且只差最后一个数字：不是前缀关系，两条都保留
  const stem = base.slice(0, 300)
  const changed = [...base.slice(0, 299), base[299] === 355 ? 1 : base[299] + 1]
  const near = summarizeBatch([sampleOf(stem), sampleOf(changed)], 0)
  assert.equal(near.samples, 2)
  assert.equal(near.excludedDuplicates, 0)
})

test('独立有效回复 + 截断副本：副本剔除后与只有两条独立回复的计数/备注同步结果一致', () => {
  const independent = modelLikeNumbers(8401, 300)
  const longReply = modelLikeNumbers(8402, 320)
  const mixed = summarizeBatch([sampleOf(independent), sampleOf(longReply), sampleOf(longReply.slice(0, 280))], 0)
  const clean = summarizeBatch([sampleOf(independent), sampleOf(longReply)], 0)
  assert.equal(mixed.samples, 2)
  assert.equal(mixed.excludedDuplicates, 1)
  assert.deepEqual(mixed.counts, clean.counts)
  assert.deepEqual(mixed.numbers, clean.numbers)
  assert.deepEqual(mixed.sampleLengths, clean.sampleLengths)
  assert.equal(mixed.tokens, clean.tokens)
  assert.equal(mixed.modelLike, clean.modelLike)
})

test('独立反例：同一条 320 数回答被不同题面截成 310/311/312 的副本，每侧只保留最长 → 每侧 1 条、excludedDuplicates=2、undetermined', () => {
  const raw = modelLikeNumbers(8501, 320)
  for (const state of ['complete', 'truncated']) {
    const samples = [310, 311, 312].map((length) => ({
      state, text: raw.slice(0, length).join(', '), expectedCount: length, outputTokens: 100,
    }))
    const batch = summarizeBatch(samples, 0)
    assert.equal(batch.samples, 1, `${state}: 三个截断副本只算一条`)
    assert.equal(batch.excludedDuplicates, 2)
    assert.deepEqual(batch.sampleLengths, [312])
    assert.deepEqual(batch.numbers, raw.slice(0, 312))
    assert.equal(batch.tokens, 100, '只有保留的那条计用量')
  }
  // 短批与长批各自是同一回答的 310/311/312 截断副本；不跨批去重，但每侧去重后都只剩 1 条 → 不判
  const capped = (length) => ({ state: 'truncated', text: raw.slice(0, length).join(', '), expectedCount: length })
  const shortSamples = [capped(310), capped(311), capped(312)]
  const longSamples = [capped(310), capped(311), capped(312)].map(sample => ({ ...sample, chars: 2000 }))
  const evaluated = evaluateLongContext({
    shortSamples, longSamples,
    shortAnalysis: fakeAnalysis('model-a'), longAnalysis: fakeAnalysis('model-a'),
    permutations: 199,
  })
  assert.equal(evaluated.short_batch.samples, 1)
  assert.equal(evaluated.long_batch.samples, 1)
  assert.equal(evaluated.short_batch.excludedDuplicates, 2)
  assert.equal(evaluated.long_batch.excludedDuplicates, 2)
  assert.equal(evaluated.verdict, 'undetermined')
  assert.equal(evaluated.comparison.hellinger, null)
  assert.equal(evaluated.comparison.flags.length, 0)
  assert.equal(evaluated.short_batch.notes.concat(evaluated.long_batch.notes).every(note => !note.includes('批内重复 0 条')), true)
})

await runTests()

console.log(`\nLONGCTX TEST PASS (${passed} cases)`)
