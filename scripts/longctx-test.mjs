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
  hellingerDistance,
  lastDigitDistribution,
  DRIFT_THRESHOLDS,
  LONG_CONTEXT_PRESETS,
} from '../lib/longctx.js'

let passed = 0
const test = (name, fn) => {
  try {
    fn()
    passed += 1
    console.log(`  ok  ${name}`)
  } catch (error) {
    console.error(`FAIL  ${name}`)
    throw error
  }
}

const PROMPT = '请凭第一反应写出 300 个 1 到 355 之间的随机整数，用逗号分隔。'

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

const makeBatch = (numbers, count = 3, chars = 0, tokens = 120) => Array.from({ length: count }, () => ({
  state: 'complete',
  text: numbers.join(', '),
  outputTokens: tokens,
  requestElapsedMs: 1000,
}))

test('summarizeBatch 只取每条样本的最长数字段并累加用量', () => {
  const batch = summarizeBatch([
    { state: 'complete', text: 'a 1 2 3 b 9, 8, 7, 6, 5, 4', outputTokens: 10, requestElapsedMs: 100 },
    { state: 'failed', text: '', outputTokens: null, requestElapsedMs: null },
  ], 2000)
  assert.equal(batch.samples, 1)
  assert.deepEqual(batch.numbers, [9, 8, 7, 6, 5, 4])
  assert.equal(batch.tokens, 10)
  assert.equal(batch.chars, 2000)
  assert.equal(batch.notes.length, 1)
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

// 造两批「行为不同」的合成回答：短批偏爱小数、长批偏爱大数。
const lowNumbers = Array.from({ length: 300 }, (_, i) => (i % 120) + 1)
const highNumbers = Array.from({ length: 300 }, (_, i) => (i % 100) + 250)

const fakeAnalysis = (top) => ({
  ranking: [{ model: top }, { model: 'other-a' }, { model: 'other-b' }],
})

test('相同批次 → stable', () => {
  const batch = summarizeBatch(makeBatch(lowNumbers), 0)
  const result = compareBatches({
    shortBatch: batch,
    longBatch: batch,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-a'),
  })
  assert.equal(result.verdict, 'stable')
  assert.equal(result.top1Same, true)
  assert.equal(result.flags.length, 0)
})

test('分布漂移 + 首选候选不同 → length-drift 并给出线索标记', () => {
  const shortBatch = summarizeBatch(makeBatch(lowNumbers), 0)
  const longBatch = summarizeBatch(makeBatch(highNumbers), 2000)
  const result = compareBatches({
    shortBatch,
    longBatch,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-b'),
  })
  assert.equal(result.verdict, 'length-drift')
  assert.equal(result.top1Same, false)
  assert.equal(result.flags.includes('分布漂移'), true)
  assert.equal(result.flags.includes('首选候选不同'), true)
  assert.equal(result.hellinger > DRIFT_THRESHOLDS.hellinger, true)
})

test('首选候选相同但分布漂移 → 仍判 length-drift（不能只信排名）', () => {
  const shortBatch = summarizeBatch(makeBatch(lowNumbers), 0)
  const longBatch = summarizeBatch(makeBatch(highNumbers), 2000)
  const result = compareBatches({
    shortBatch,
    longBatch,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-a'),
  })
  assert.equal(result.verdict, 'length-drift')
  assert.equal(result.top1Same, true)
})

test('任一批样本不足 → undetermined', () => {
  const shortBatch = summarizeBatch(makeBatch(lowNumbers, 1), 0)
  const longBatch = summarizeBatch(makeBatch(highNumbers, 3), 2000)
  const result = compareBatches({
    shortBatch,
    longBatch,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-b'),
  })
  assert.equal(result.verdict, 'undetermined')
  assert.equal(result.hellinger, null)
})

test('缺少候选排名但分布接近 → undetermined（不冒充 stable）', () => {
  const batch = summarizeBatch(makeBatch(lowNumbers), 0)
  const result = compareBatches({ shortBatch: batch, longBatch: batch })
  assert.equal(result.verdict, 'undetermined')
})

test('比较结果不含任何概率/准确率字段（避免被读成身份认证）', () => {
  const batch = summarizeBatch(makeBatch(lowNumbers), 0)
  const result = compareBatches({
    shortBatch: batch,
    longBatch: batch,
    shortAnalysis: fakeAnalysis('model-a'),
    longAnalysis: fakeAnalysis('model-a'),
  })
  const keys = Object.keys(result).join(',')
  assert.equal(/probab|accuracy|confidence/i.test(keys), false, keys)
})

console.log(`\nLONGCTX TEST PASS (${passed} cases)`)
