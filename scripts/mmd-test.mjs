/**
 * 无 logprobs 双样本 MMD 分布检验的离线单元测试。
 *
 * 覆盖：
 * 1. 字符串核对称性、范围 [0,1]、同文本为 1
 * 2. 无偏 MMD² U-统计量基本性质
 * 3. 同一分布下 p > 0.05（consistent）
 * 4. 明显不同分布下 p < 0.01（divergent）
 * 5. 样本不足返回 insufficient
 * 6. 固定 seed 结果完全可复现
 *
 * 用法：node scripts/mmd-test.mjs
 */
import assert from 'node:assert/strict'
import { computeGreedyDivergence, computeMmd2Unbiased, extractTextFeatures, stringKernel, twoSampleMmdTest } from '../lib/mmd.js'

// 1. 核函数性质
const f1 = extractTextFeatures('Lisbon, a sunlit Atlantic harbor city with tiled hills.')
const f2 = extractTextFeatures('Porto, a historic coastal town overlooking the river mouth.')
const f3 = extractTextFeatures('今天晚上煮一碗热腾腾的番茄鸡蛋面配葱花。')
assert.ok(Math.abs(stringKernel(f1, f1) - 1) < 1e-9, '同文本核值应为 1')
assert.ok(Math.abs(stringKernel(f1, f2) - stringKernel(f2, f1)) < 1e-9, '核函数必须对称')
const k12 = stringKernel(f1, f2)
const k13 = stringKernel(f1, f3)
assert.ok(k12 >= 0 && k12 <= 1, '核值应在 [0, 1]')
assert.ok(k13 >= 0 && k13 <= 1, '核值应在 [0, 1]')
assert.ok(k12 > k13, '相近英文描述的核值应高于跨语种无关文本')

// 2. 无偏 MMD²：全同矩阵 MMD² 应为 0
const allOnes = Array.from({ length: 6 }, () => Float64Array.from([1, 1, 1, 1, 1, 1]))
assert.equal(computeMmd2Unbiased(allOnes, 3, 3), 0)

// 3. 同分布（交错相同风格文本）
const sharedPool = [
  'Lisbon: sunny coastal hills and yellow trams.',
  'Sydney: sparkling harbor bridge and golden beaches.',
  'Vancouver: misty pine mountains beside the ocean.',
  'Barcelona: vibrant architecture along the Mediterranean shore.',
  'Kyoto nearby Kobe: calm bay lights and mountain backdrop.',
  'Bergen: colorful wooden wharves framed by steep fjords.',
  'Cape Town: dramatic cliffs meeting two cool oceans.',
  'San Francisco: foggy bay breezes and winding streets.',
]
const sameGroups = [
  {
    promptId: 'p1',
    title: 'Coastal cities',
    targetTexts: sharedPool.filter((_, i) => i % 2 === 0),
    referenceTexts: sharedPool.filter((_, i) => i % 2 === 1),
  },
]
const sameResult = twoSampleMmdTest(sameGroups, { permutations: 300, seed: 123 })
assert.equal(sameResult.verdict, 'consistent', `同分布不应报显著漂移，实得 ${JSON.stringify(sameResult)}`)
assert.ok(sameResult.p_value > 0.05, `同分布 p_value 应 > 0.05，实得 ${sameResult.p_value}`)

// 4. 明显不同分布（英文散文 vs 中文列表）
const shiftedGroups = [
  {
    promptId: 'p1',
    title: 'Coastal cities',
    targetTexts: [
      'Lisbon: sunny coastal hills and yellow trams.',
      'Sydney: sparkling harbor bridge and golden beaches.',
      'Vancouver: misty pine mountains beside the ocean.',
      'Barcelona: vibrant architecture along the Mediterranean shore.',
      'Bergen: colorful wooden wharves framed by steep fjords.',
      'Cape Town: dramatic cliffs meeting two cool oceans.',
    ],
    referenceTexts: [
      '1. 上海：现代天际线与黄浦江夜景。',
      '2. 青岛：红瓦绿树与碧海蓝天。',
      '3. 厦门：鼓浪屿琴声与温暖海风。',
      '4. 大连：干净广场与漫长海岸线。',
      '5. 三亚：热带椰林与细腻沙滩。',
      '6. 烟台：清爽海风与悠久港湾。',
    ],
  },
]
const shiftedResult = twoSampleMmdTest(shiftedGroups, { permutations: 300, seed: 123 })
assert.equal(shiftedResult.verdict, 'divergent', `显著不同分布应判定 divergent，实得 ${JSON.stringify(shiftedResult)}`)
assert.ok(shiftedResult.p_value < 0.01, `显著不同分布 p_value 应 < 0.01，实得 ${shiftedResult.p_value}`)
assert.ok(shiftedResult.mmd2 > 0.1, `显著不同分布 MMD² 应明显大于 0，实得 ${shiftedResult.mmd2}`)

// 5. 确定性复现
const shiftedRepeat = twoSampleMmdTest(shiftedGroups, { permutations: 300, seed: 123 })
assert.deepEqual(shiftedResult, shiftedRepeat, '相同 seed 下结果必须完全一致')

// 6. 样本不足
const insufficient = twoSampleMmdTest([
  { promptId: 'p1', targetTexts: ['only one'], referenceTexts: ['one', 'two'] },
])
assert.equal(insufficient.verdict, 'insufficient')
assert.equal(insufficient.mmd2, null)
assert.equal(insufficient.p_value, null)

// 7. T=0 贪心轨迹分叉检验
const gIdentical = computeGreedyDivergence([
  { promptId: 'g1', targetText: 'export class LRUCache<K, V> { private map = new Map<K, V>(); }', referenceText: 'export class LRUCache<K, V> { private map = new Map<K, V>(); }\r\n' },
  { promptId: 'g2', targetText: 'Raft uses randomized election timeouts to break symmetry.', referenceText: 'Raft uses randomized election timeouts to break symmetry.' },
])
assert.equal(gIdentical.verdict, 'identical')
assert.equal(gIdentical.exact_match_rate, 1)
assert.equal(gIdentical.early_flip_rate, 0)

const gMinor = computeGreedyDivergence([
  {
    promptId: 'g1',
    targetText: 'Raft prevents split votes during leader election by assigning each follower a randomized election timeout so candidates usually start sequentially.',
    referenceText: 'Raft prevents split votes during leader election by assigning each follower a randomized election timeout so one server requests votes first.',
  },
  {
    promptId: 'g2',
    targetText: 'Optimistic concurrency control assumes conflicts are rare and validates versions at commit time before writing changes.',
    referenceText: 'Optimistic concurrency control assumes conflicts are rare and validates versions at commit time prior to persisting updates.',
  },
])
assert.equal(gMinor.verdict, 'minor_flip', `预期 minor_flip，实得 ${JSON.stringify(gMinor)}`)
assert.equal(gMinor.early_flip_rate, 0)

const gDivergent = computeGreedyDivergence([
  { promptId: 'g1', targetText: 'class LRUCache implements Cache {}', referenceText: 'export class LRUCache<K, V> { constructor(cap: number) {} }' },
  { promptId: 'g2', targetText: '首先我们需要检查网络超时和连接池泄漏。', referenceText: '三色标记法通过写屏障维护强三色不变式。' },
])
assert.equal(gDivergent.verdict, 'divergent')
assert.equal(gDivergent.early_flip_rate, 1)

const gEmpty = computeGreedyDivergence([{ promptId: 'g1', targetText: '  ', referenceText: 'hello' }])
assert.equal(gEmpty.verdict, 'insufficient')
assert.equal(gEmpty.total_pairs, 0)

console.log('MMD TEST PASS')
