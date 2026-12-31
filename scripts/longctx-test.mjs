/**
 * 离线台架：长对话/长上下文检测的合成背景与比对判据。
 * 全部夹具可复算，不联网、不调用模型。
 */
import assert from 'node:assert/strict'
import {
  buildSyntheticBackground,
  withBackground,
  summarizeBatch,
  compareBatches,
  calibrateNull,
  hellingerDistance,
  lastDigitDistribution,
  DRIFT_THRESHOLDS,
  LONG_CONTEXT_PRESETS,
} from '../lib/longctx.js'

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
import { analyze } from '../lib/detector.js'
import { loadData } from '../lib/data.js'

// 同分布校准基线：两批都从同一均匀分布抽样，Hellinger 应远低于校准 p95。
function makeCalibration() {
  return {
    pairs: 100,
    hellinger: Array.from({ length: 100 }, () => 0.45),
    lastDigitTv: Array.from({ length: 100 }, () => 0.08),
  }
}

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

// 确定性“像语言模型”的生成器：遵循与模型哨兵相同的 LCG 序列。
function modelLikeNumbers(seed, length = 300) {
  let state = seed >>> 0
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
  const output = []
  while (output.length < length) {
    let value = 1 + Math.floor(random() * 355)
    const previous = output[output.length - 1]
    for (let attempt = 0; attempt < 24 && previous !== undefined && Math.abs(value - previous) <= 20; attempt++) {
      if (random() < 0.1) break
      value = 1 + Math.floor(random() * 355)
    }
    output.push(value)
  }
  return output
}
const makeBatch = (numbers, count = 3, chars = 0, tokens = 120) => Array.from({ length: count }, () => ({
  state: 'complete',
  text: numbers.join(', '),
  outputTokens: tokens,
  requestElapsedMs: 1000,
  expectedCount: numbers.length,
}))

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

test('summarizeBatch：恒定序列被标记为 modelLike=false', () => {
  const constant = { state: 'complete', text: Array(300).fill(7).join(', '), expectedCount: 300 }
  const batch = summarizeBatch([constant, constant, constant], 0)
  assert.equal(batch.samples, 3)
  assert.equal(batch.modelLike, false)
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

const lowNumbers = Array.from({ length: 300 }, (_, i) => (i % 120) + 1)
const highNumbers = Array.from({ length: 300 }, (_, i) => (i % 100) + 250)

const fakeAnalysis = (top) => ({
  results: [{ model: top }, { model: 'other-a' }, { model: 'other-b' }],
})

test('相同回复 → stable（results 字段契约）', () => {
  const batch = summarizeBatch(makeBatch(modelLikeNumbers(7), 2), 0)
  const result = compareBatches({
    shortBatch: batch,
    longBatch: batch,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-a'),
    calibration: makeCalibration(),
  })
  assert.equal(result.verdict, 'stable')
  assert.equal(result.top1Same, true)
  assert.equal(result.top1Short, 'model-a')
  assert.equal(result.calibrationStatus, 'reference-null')
  assert.equal(result.flags.length, 0)
})

test('首选候选不同 → length-drift', () => {
  const batch = summarizeBatch(makeBatch(modelLikeNumbers(7), 2), 0)
  const result = compareBatches({
    shortBatch: batch,
    longBatch: batch,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-b'),
    calibration: makeCalibration(),
  })
  assert.equal(result.verdict, 'length-drift')
  assert.equal(result.top1Same, false)
  assert.ok(result.flags.includes('首选候选不同'))
})

test('分布越过同长度校准 p95 → length-drift', () => {
  const shortBatch = summarizeBatch(makeBatch(modelLikeNumbers(11), 2), 0)
  const longBatch = summarizeBatch(makeBatch(modelLikeNumbers(9999), 2), 2000)
  const result = compareBatches({
    shortBatch,
    longBatch,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-a'),
    calibration: makeCalibration(),
  })
  assert.ok(result.hellinger > 0.45, `实际 H=${result.hellinger}`)
  assert.equal(result.hellingerAboveNull, true)
  assert.equal(result.verdict, 'length-drift')
})

test('没有校准基线 → 只展示距离，不判漂移（stable 不可达）', () => {
  const batch = summarizeBatch(makeBatch(modelLikeNumbers(7), 2), 0)
  const result = compareBatches({
    shortBatch: batch,
    longBatch: batch,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-a'),
  })
  assert.equal(result.hellinger, 0)
  assert.equal(result.calibrationStatus, 'unavailable')
  assert.equal(result.verdict, 'undetermined')
})

test('任一批样本不足 → undetermined', () => {
  const shortBatch = summarizeBatch(makeBatch(modelLikeNumbers(7), 2), 0)
  const longBatch = summarizeBatch([makeBatch(modelLikeNumbers(8), 1)[0]], 2000)
  const result = compareBatches({
    shortBatch,
    longBatch,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-b'),
    calibration: makeCalibration(),
  })
  assert.equal(result.verdict, 'undetermined')
  assert.equal(result.hellinger, null)
})

test('退化序列（恒定值）→ undetermined，即使首选候选不同', () => {
  const constant = { state: 'complete', text: Array(300).fill(7).join(', '), expectedCount: 300 }
  const shortBatch = summarizeBatch([constant, constant, constant], 0)
  const longBatch = summarizeBatch(makeBatch(modelLikeNumbers(9)), 2000)
  const result = compareBatches({
    shortBatch,
    longBatch,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-b'),
    calibration: makeCalibration(),
  })
  assert.equal(shortBatch.modelLike, false)
  assert.equal(result.verdict, 'undetermined')
  assert.equal(result.flags.length, 0)
})

test('缺少候选排名但分布接近 → undetermined（不冒充 stable）', () => {
  const batch = summarizeBatch(makeBatch(modelLikeNumbers(7), 2), 0)
  const result = compareBatches({ shortBatch: batch, longBatch: batch, calibration: makeCalibration() })
  assert.equal(result.verdict, 'undetermined')
  assert.equal(result.top1Same, null)
})

test('从 analyze() 的真实 results 字段取候选，不读不存在的 ranking/candidates', () => {
  const batch = summarizeBatch(makeBatch(modelLikeNumbers(7), 2), 0)
  const result = compareBatches({
    shortBatch: batch,
    longBatch: batch,
    shortAnalysis: { prediction: 'gpt-4o', results: [{ model: 'gpt-4o' }] },
    longAnalysis: { prediction: 'gpt-4o', results: [{ model: 'gpt-4o' }] },
    calibration: makeCalibration(),
  })
  assert.equal(result.top1Short, 'gpt-4o')
  assert.equal(result.top1Long, 'gpt-4o')
  assert.equal(result.top1Same, true)
  assert.equal(result.verdict, 'stable')
})

test('calibrateNull：对真实参考库（84 组）产出同长度基线', async () => {
  const { loadData } = await import('../lib/data.js')
  const data = await loadData()
  const calibration = calibrateNull(data.detector, 2)
  assert.ok(calibration.hellinger.length >= DRIFT_THRESHOLDS.minCalibrationPairs)
  assert.ok(calibration.lastDigitTv.length === calibration.hellinger.length)
  const sorted = [...calibration.hellinger].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length * 0.5)]
  // 参考库实测中位数约 0.42–0.49（见文件头注释），只做量级断言。
  assert.ok(median > 0.3 && median < 0.7, `校准中位数异常：${median}`)
})

test('比较结果不含任何概率/准确率字段（避免被读成身份认证）', () => {
  const batch = summarizeBatch(makeBatch(modelLikeNumbers(7), 2), 0)
  const result = compareBatches({
    shortBatch: batch,
    longBatch: batch,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-a'),
    calibration: makeCalibration(),
  })
  const keys = Object.keys(result).join(',')
  assert.equal(/probab|accuracy|confidence/i.test(keys), false, keys)
})

test('真实分析器契约：相同回复 → 两侧 analyze() 结果 prediction 相同 → compareBatches 判 stable', async () => {
  const { loadData } = await import('../lib/data.js')
  const data = await loadData()
  const numbers = modelLikeNumbers(7)
  const samples = makeBatch(numbers, 3)
  const outputs = samples.map(s => ({ text: s.text, expected_count: 300 }))
  const analysis = analyze(outputs, data.detector, data.models, { allowPartial: true })
  const shortBatch = summarizeBatch(samples, 0)
  const longBatch = summarizeBatch(samples, 2000)
  const result = compareBatches({
    shortBatch,
    longBatch,
    shortAnalysis: analysis,
    longAnalysis: analysis,
    calibration: calibrateNull(data.detector, 3),
  })
  assert.equal(result.top1Short, analysis.prediction)
  assert.equal(result.top1Long, analysis.prediction)
  assert.equal(result.top1Same, true)
  assert.equal(result.verdict, 'stable')
})

test('审查反例：同生成器双批 Hellinger 中位数约 0.33（旧阈值 0.12 必误报），经校准后不判漂移', async () => {
  const { loadData } = await import('../lib/data.js')
  const data = await loadData()
  const calibration = calibrateNull(data.detector, 3)
  const sorted = [...calibration.hellinger].sort((a, b) => a - b)
  const p95 = sorted[Math.floor(sorted.length * 0.95)]
  let drift = 0
  let seen = 0
  for (let pair = 0; pair < 100; pair++) {
    // 每侧 3 条样本用不同种子（与审查反例一致：每侧 3×300 个数字来自独立生成）。
    const shortSamples = Array.from({ length: 3 }, (_, i) => ({ state: 'complete', text: modelLikeNumbers(pair * 6 + 1 + i).join(', '), expectedCount: 300 }))
    const longSamples = Array.from({ length: 3 }, (_, i) => ({ state: 'complete', text: modelLikeNumbers(pair * 6 + 4 + i).join(', '), expectedCount: 300 }))
    const shortBatch = summarizeBatch(shortSamples, 0)
    const longBatch = summarizeBatch(longSamples, 2000)
    const result = compareBatches({
      shortBatch, longBatch,
      shortAnalysis: { results: [{ model: 'm1' }] },
      longAnalysis: { results: [{ model: 'm1' }] },
      calibration,
    })
    seen += 1
    if (result.verdict === 'length-drift') drift += 1
    assert.ok(result.hellinger < p95, `同生成器 H=${result.hellinger} 不应高于参考库 p95=${p95}`)
  }
  assert.ok(drift < 10, `同生成器 100 对中误判漂移 ${drift} 对（应 < 10%）`)
  assert.ok(seen === 100)
})

await runTests()

console.log(`\nLONGCTX TEST PASS (${passed} cases)`)
