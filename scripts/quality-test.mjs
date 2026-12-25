/**
 * 降智 / 量化退化体检 v2 全链路离线测试（不调用真实模型）。
 *
 * 覆盖：
 * 1. v2 动态探针生成（quick=5 / standard=12 / deep=15、contextWindow 自动裁剪、seed 复现）
 * 2. 全部 v2 硬核探针满分判分与负例检测：
 *    - vm_trace / code_trace / string_trace / logic_puzzle (5 实体唯一解)
 *    - strict_json_hard (排序/奇偶/median_x2/category_counts/禁用子串)
 *    - acrostic_lines (藏头词/字数/双关键词/末行句号)
 *    - 14 工具 tool_parallel / tool_confusable / tool_abstain / unsupported
 *    - niah_hard (初值/覆写终值/两跳/租户求和)
 *    - repetition_cyclic (三色循环标签/5-gram 重复/模板克隆 Jaccard)
 *    - consistency_check (同构一致性翻转告警)
 *    - cache_probe (hit / miss / unreported)
 * 3. streamProbeCall：tool-call 去重 + temperature 拒绝自动降级
 * 4. 单渠道体检 + 纵向 baseline_diff + A/B compare (MMD + T=0 greedy) + 单项重试 + 工具集成
 * 5. lib/detector.js 零成本 OOD drift 计算
 *
 * 用法：node scripts/quality-test.mjs
 */
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { loadData } from '../lib/data.js'
import { analyze, computeReferenceDrift } from '../lib/detector.js'
import { createHistoryStore } from '../lib/history.js'
import { generateQualityProbes, gradeProbe, summarizeQualityResults } from '../lib/quality-probes.js'
import {
  buildPairedComparison,
  buildQualityInterpretation,
  createQualityRunner,
  generateAiInterpretation,
  streamProbeCall,
} from '../lib/quality-runner.js'

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

function buildPerfectReply(probe) {
  const e = probe.expected
  if (e.kind === 'vm_trace') {
    return { text: JSON.stringify({ R0: e.R0, R1: e.R1, R2: e.R2, M: e.M, checksum: e.checksum }), toolCalls: [], finish: { kind: 'stop' } }
  }
  if (e.kind === 'code_trace') {
    return { text: JSON.stringify({ acc: e.acc, skipped: e.skipped, tail: e.tail, checksum: e.checksum }), toolCalls: [], finish: { kind: 'stop' } }
  }
  if (e.kind === 'string_trace') {
    return { text: JSON.stringify({ transformed: e.transformed, char_count: e.char_count, weighted_mod: e.weighted_mod }), toolCalls: [], finish: { kind: 'stop' } }
  }
  if (e.kind === 'logic_puzzle') {
    return { text: JSON.stringify(e.assignment), toolCalls: [], finish: { kind: 'stop' } }
  }
  if (e.kind === 'strict_json_hard') {
    const validScores = []
    for (let s = e.minScore; s <= e.maxScore; s++) {
      if ((e.parity === 'odd' && Math.abs(s) % 2 === 1) || (e.parity === 'even' && Math.abs(s) % 2 === 0)) {
        validScores.push(s)
      }
    }
    const sortedCats = [...e.categories].sort()
    const records = Array.from({ length: e.recordCount }, (_, i) => ({
      id: `ITEM-${String(i + 1).padStart(2, '0')}`,
      category: sortedCats[i % sortedCats.length],
      score: validScores[i % validScores.length],
    }))
    records.sort((a, b) => a.category.localeCompare(b.category) || b.score - a.score || a.id.localeCompare(b.id))
    const scores = records.map(r => r.score).sort((a, b) => a - b)
    const mid = Math.floor(scores.length / 2)
    const medianX2 = scores.length % 2 === 1 ? scores[mid] * 2 : scores[mid - 1] + scores[mid]
    const catCounts = {}
    for (const r of records) catCounts[r.category] = (catCounts[r.category] ?? 0) + 1
    return {
      text: JSON.stringify({
        meta: { batch_id: e.batchId },
        records,
        summary: {
          count: e.recordCount,
          total_score: scores.reduce((s, x) => s + x, 0),
          min_score: scores[0],
          max_score: scores[scores.length - 1],
          median_x2: medianX2,
          category_counts: catCounts,
        },
      }),
      toolCalls: [],
      finish: { kind: 'stop' },
    }
  }
  if (e.kind === 'acrostic_lines') {
    const safePool = ['signal', 'monitor', 'ridge', 'timber', 'silver', 'steady', 'anchor', 'drift', 'panel', 'optic']
      .filter(w => w !== e.forbiddenWord && w !== e.reqWord1 && w !== e.reqWord2)
    const lines = e.acrostic.split('').map((ch, i) => {
      const words = [`${ch.toLowerCase()}word`, ...safePool.slice(0, e.minWords - 1)]
      if (i + 1 === e.reqLine1) words[1] = e.reqWord1
      if (i + 1 === e.reqLine2) words[2] = e.reqWord2
      return `[S${i + 1}] ${words.join(' ')}.`
    })
    return { text: lines.join('\n'), toolCalls: [], finish: { kind: 'stop' } }
  }
  if (e.kind === 'tool_parallel') {
    return {
      text: '',
      toolCalls: e.calls.map((c, i) => ({ id: `tc-${i}`, name: c.toolName, arguments: JSON.stringify(c.args) })),
      finish: { kind: 'tool-calls' },
    }
  }
  if (e.kind === 'tool_call') {
    return {
      text: '',
      toolCalls: [{ id: `call-${probe.id}`, name: e.toolName, arguments: JSON.stringify(e.args) }],
      finish: { kind: 'tool-calls' },
    }
  }
  if (e.kind === 'tool_abstain') {
    return {
      text: `Cannot execute tool yet; missing required parameters: ${e.requiredMentions.join(', ')}.`,
      toolCalls: [],
      finish: { kind: 'stop' },
    }
  }
  if (e.kind === 'niah_hard') {
    return {
      text: JSON.stringify({
        initial_alpha: e.initial_alpha,
        final_alpha: e.final_alpha,
        resolved_code: e.resolved_code,
        tenant_delta_sum: e.tenant_delta_sum,
      }),
      toolCalls: [],
      finish: { kind: 'stop' },
    }
  }
  if (e.kind === 'repetition_cyclic') {
    const vocab = [
      'router', 'shard', 'ledger', 'socket', 'mirror', 'proxy', 'kernel', 'cache', 'index', 'worker',
      'throttle', 'reconcile', 'isolate', 'verify', 'drain', 'rotate', 'audit', 'compact', 'checkpoint', 'replay',
      'stale', 'skewed', 'bursty', 'corrupt', 'delayed', 'partial', 'orphaned', 'pinned', 'saturated', 'diverged',
      'ingress', 'egress', 'quorum', 'wal', 'backoff', 'token', 'nonce', 'cert', 'cipher', 'raft',
      'epoch', 'lease', 'fence', 'snapshot', 'replica', 'bucket', 'queue', 'circuit', 'breaker', 'latency',
      'jitter', 'timeout', 'retry', 'canary', 'shadow', 'rollback', 'digest', 'checksum', 'header', 'claim',
      'scope', 'audience', 'jwks', 'revoked', 'session', 'cookie', 'signer', 'issuer', 'gateway', 'broker',
    ]
    let st = 987654321
    const next = () => ((st = (Math.imul(st, 1664525) + 1013904223) >>> 0) / 0x100000000)
    const items = Array.from({ length: e.itemCount }, (_, i) => {
      const tag = e.tags[i % e.tags.length]
      const words = Array.from({ length: 14 }, () => vocab[Math.floor(next() * vocab.length)])
      return `${i + 1}. [${tag}] ${words.join(' ')}.`
    })
    return { text: items.join('\n'), toolCalls: [], finish: { kind: 'stop' } }
  }
  return { text: 'ok', toolCalls: [], finish: { kind: 'stop' } }
}

// 1. 探针生成与数量校验（已精简移除冗余的 cache_probe 与 consistency_check）
const quick = generateQualityProbes({ preset: 'quick', seed: 2026 })
assert.equal(quick.length, 3, 'quick 预设应包含 3 个核心探针')
const standard = generateQualityProbes({ preset: 'standard', seed: 2026 })
assert.equal(standard.length, 8, 'standard 预设应包含 8 个探针')
const deep = generateQualityProbes({ preset: 'deep', seed: 2026 })
assert.equal(deep.length, 11, 'deep 预设应包含 11 个探针')
assert.ok(!deep.some(p => p.category === 'cache_probe' || p.category === 'consistency_check'), '不应再包含已移除的冗余探针')
const deepRepeat = generateQualityProbes({ preset: 'deep', seed: 2026 })
assert.deepEqual(deep.map(p => p.prompt), deepRepeat.map(p => p.prompt), '相同 seed 下探针必须可复现')
assert.equal(deep.find(p => p.category === 'tool_calling').tools.length, 14, '应提供 14 个高混淆工具 schema')

const capped = generateQualityProbes({ preset: 'deep', contextWindow: 4096, seed: 2026 })
const cappedNiah = capped.find(p => p.category === 'long_context_niah')
assert.ok(cappedNiah && cappedNiah.prompt.length < 8000, '小上下文窗口应自动限制 NIAH 长度')

// 2. 全部 15 个 deep 探针满分验证
for (const probe of deep) {
  const graded = gradeProbe(probe, buildPerfectReply(probe))
  if (probe.diagnosticOnly) {
    assert.equal(graded.score, null)
  } else {
    assert.equal(graded.score, 1, `满分回答应在 ${probe.id} 得 1 分，实得 ${JSON.stringify(graded)}`)
    assert.equal(graded.passed, true)
  }
}

// 负例：tool_calling unsupported 与 abstain 误调
const toolParallel = deep.find(p => p.id === 'tool-parallel-1')
assert.equal(gradeProbe(toolParallel, { unsupportedTools: true, error: 'Model does not support tools' }).status, 'unsupported')
const toolAbstain = deep.find(p => p.id === 'tool-abstain-3')
assert.equal(gradeProbe(toolAbstain, { text: 'calling', toolCalls: [{ id: 'x', name: 'query_inventory_live', arguments: '{}' }] }).passed, false)

// 负例：strict_json_hard 排序错误与禁用子串
const jsonHard = deep.find(p => p.id === 'format-json-hard-1')
const badJsonReply = JSON.parse(buildPerfectReply(jsonHard).text)
badJsonReply.records.reverse()
assert.equal(gradeProbe(jsonHard, { text: JSON.stringify(badJsonReply), finish: { kind: 'stop' } }).passed, false)

// 负例：niah_hard 覆写终值错误
const niahHard = deep.find(p => p.id === 'niah-hard-4task')
const badNiah = gradeProbe(niahHard, {
  text: JSON.stringify({
    initial_alpha: niahHard.expected.initial_alpha,
    final_alpha: niahHard.expected.initial_alpha, // 错用初值
    resolved_code: niahHard.expected.resolved_code,
    tenant_delta_sum: niahHard.expected.tenant_delta_sum,
  }),
  finish: { kind: 'stop' },
})
assert.equal(badNiah.metrics.niah_recall, 0.75)
assert.equal(badNiah.passed, false)

// 负例：repetition_cyclic 模板克隆与标签漂移
const repCyclic = deep.find(p => p.category === 'repetition_stability')
const clonedText = Array.from({ length: 60 }, (_, i) => `${i + 1}. [NET] Always verify the exact same backup checksum before continuing deployment step-${i + 1}.`).join('\n')
const clonedGrade = gradeProbe(repCyclic, { text: clonedText, finish: { kind: 'stop' } })
assert.equal(clonedGrade.metrics.loop_detected, true)
assert.equal(clonedGrade.passed, false)

// 负例：收紧的 healthy 门槛（88 分应为 warning 而非 healthy）
const sum88 = summarizeQualityResults([
  { category: 'reasoning_trace', weight: 1, grade: { status: 'complete', score: 0.88, passed: false } },
])
assert.equal(sum88.overall_score, 88)
assert.equal(sum88.risk_level, 'warning')

// 2b. 基准模型 AI 解读：JSON 正常解析 / 纯文本兜底 / 失败自动回退规则解读
const aiFallback = { source: 'fallback', model: '', fallback_reason: '', tone: 'warn', headline: '规则结论', summary: '规则摘要', bullets: ['规则要点'], advice: '规则建议' }
const aiJson = await generateAiInterpretation({
  llm: {
    async *stream() {
      yield {
        type: 'text-delta',
        index: 0,
        text: JSON.stringify({
          tone: 'bad',
          headline: '待测渠道在推理追踪和贪心轨迹上均明显落后基准',
          bullets: ['能力分差 -25 分，主要集中在虚拟机追踪', 'T=0 早期翻转率 100%，底层 logit 分布偏离显著'],
          advice: '请核查待测渠道是否启用了低比特量化或更换了后端模型。',
        }),
      }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  },
  referenceProvider: 'ref',
  referenceModel: 'm1',
  targetProvider: 'target',
  targetModel: 'm1',
  preset: 'quick',
  compareScope: 'both',
  targetSummary: { overall_score: 75, dimensions: [] },
  referenceSummary: { overall_score: 100, dimensions: [] },
  comparison: { score_delta: -25, regression_level: 'severe', dimensions: [] },
  fallback: aiFallback,
})
assert.equal(aiJson.source, 'ai')
assert.equal(aiJson.model, 'ref/m1')
assert.equal(aiJson.tone, 'bad')
assert.equal(aiJson.bullets.length, 2)

const aiPlain = await generateAiInterpretation({
  llm: {
    async *stream() {
      yield { type: 'text-delta', index: 0, text: '总体来看待测渠道表现偏弱。\n- 推理追踪失分明显\n- 建议核查量化配置' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  },
  referenceProvider: 'ref',
  referenceModel: 'm1',
  targetProvider: 'target',
  targetModel: 'm1',
  fallback: aiFallback,
})
assert.equal(aiPlain.source, 'ai')
assert.match(aiPlain.headline, /表现偏弱/)

const aiFail = await generateAiInterpretation({
  llm: {
    async *stream() {
      yield { type: 'finish', reason: { kind: 'error', failure: { message: 'rate limited' } } }
    },
  },
  referenceProvider: 'ref',
  referenceModel: 'm1',
  targetProvider: 'target',
  targetModel: 'm1',
  fallback: aiFallback,
})
assert.equal(aiFail.source, 'fallback')
assert.equal(aiFail.headline, '规则结论')
assert.match(aiFail.fallback_reason, /rate limited/)

// 3. streamProbeCall: tool-call 去重 + temperature 拒绝降级
let tempAttempts = 0
const mockStreamLlm = {
  async *stream(opts) {
    if (opts.temperature !== undefined && opts.tools === undefined) {
      tempAttempts++
      yield { type: 'finish', reason: { kind: 'error', failure: { message: 'Unsupported parameter: temperature is not supported for this model' } } }
      return
    }
    if (opts.tools) {
      yield { type: 'tool-call-delta', index: 0, id: 'tc1', name: 'query_inventory_live', argumentsDelta: '{"warehouse_id":"W1"}' }
      yield { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'tc1', name: 'query_inventory_live', arguments: '{"warehouse_id":"W1","sku":"S1","include_reserved":false,"min_batch_qty":10}' } }
      yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 20 } }
      yield { type: 'finish', reason: { kind: 'tool-calls' } }
      return
    }
    yield { type: 'text-delta', index: 0, text: 'hello' }
    yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  },
}
const retriedTemp = await streamProbeCall({ llm: mockStreamLlm, provider: 'p', model: 'm', prompt: 'hi', temperature: 0 })
assert.equal(tempAttempts, 1)
assert.equal(retriedTemp.text, 'hello')
const toolRes = await streamProbeCall({ llm: mockStreamLlm, provider: 'p', model: 'm', prompt: 'check', tools: [{ name: 'query_inventory_live', description: '', parameters: {} }] })
assert.equal(toolRes.toolCalls.length, 1)

// 3b. 推理模型 + maxVisibleChars 提前截断 & 纯思考耗尽自动恢复/诊断
const reasoningCapLlm = {
  async *stream() {
    yield { type: 'reasoning-delta', index: 0, text: 'Let me think carefully about the answer first...' }
    yield { type: 'text-delta', index: 1, text: 'A'.repeat(120) }
    yield { type: 'text-delta', index: 1, text: 'B'.repeat(200) }
    yield { type: 'usage', usage: { inputTokens: 50, outputTokens: 150, reasoningTokens: 40 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  },
}
const cappedRes = await streamProbeCall({
  llm: reasoningCapLlm,
  provider: 'p',
  model: 'r1',
  prompt: 'test',
  maxTokens: 12288,
  maxVisibleChars: 150,
  usageGraceMs: 0,
})
assert.equal(cappedRes.error, '', '达到 maxVisibleChars 提前停止不应报错')
assert.equal(cappedRes.text.length, 150, '正文应精确裁剪到 maxVisibleChars')
assert.ok(cappedRes.reasoningText.length > 0)

// 首次纯思考耗尽，二次附带直答提示自动恢复
let recoverCalls = 0
const tmpRecoverDir = await mkdtemp(join(tmpdir(), 'dsh-llm-detector-recover-'))
try {
  const recoverRunner = createQualityRunner({
    llm: {
      listProviders: () => [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
      listModels: async () => [{ id: 'm', name: 'M' }],
      async *stream(opts) {
        if (opts.provider === 'a' && opts.system?.includes('Answer immediately')) {
          recoverCalls++
          yield { type: 'text-delta', index: 0, text: 'function debounce(fn, ms) { let t; return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); }; }' }
          yield { type: 'finish', reason: { kind: 'stop' } }
          return
        }
        if (opts.provider === 'a') {
          yield { type: 'reasoning-delta', index: 0, text: 'deep thinking '.repeat(30) }
          yield { type: 'finish', reason: { kind: 'max-tokens' } }
          return
        }
        yield { type: 'text-delta', index: 0, text: 'function debounce(fn, ms) { return fn; }' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
    get: () => undefined,
  }, { history: createHistoryStore({ filePath: join(tmpRecoverDir, 'h.json') }) })
  const recoverRun = await recoverRunner.execute({
    preset: 'quick',
    compare_scope: 'distribution',
    provider: 'a',
    model: 'm',
    reference_provider: 'b',
    reference_model: 'm',
  })
  assert.ok(recoverCalls > 0, '纯思考耗尽后应自动触发直答提示重试')
  assert.notEqual(recoverRun.greedy.verdict, 'insufficient', '自动恢复后贪心检验应产出有效结论')
  assert.notEqual(recoverRun.mmd.verdict, 'insufficient', '自动恢复后 MMD 检验应产出有效结论')
  recoverRunner.dispose()
} finally {
  await rm(tmpRecoverDir, { recursive: true, force: true })
}

const reasoningOnlyLlm = {
  async *stream() {
    yield { type: 'reasoning-delta', index: 0, text: 'thinking forever '.repeat(20) }
    yield { type: 'usage', usage: { inputTokens: 50, outputTokens: 12288, reasoningTokens: 12288 } }
    yield { type: 'finish', reason: { kind: 'max-tokens' } }
  },
}
const tmpExhaustDir = await mkdtemp(join(tmpdir(), 'dsh-llm-detector-exhaust-'))
try {
  const exhaustRunner = createQualityRunner({
    llm: {
      listProviders: () => [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
      listModels: async () => [{ id: 'm', name: 'M' }],
      stream: reasoningOnlyLlm.stream,
    },
    get: () => undefined,
  }, { history: createHistoryStore({ filePath: join(tmpExhaustDir, 'h.json') }) })
  const exhaustRun = await exhaustRunner.execute({
    preset: 'quick',
    compare_scope: 'distribution',
    provider: 'a',
    model: 'm',
    reference_provider: 'b',
    reference_model: 'm',
  })
  assert.equal(exhaustRun.greedy.verdict, 'insufficient')
  assert.equal(exhaustRun.mmd.verdict, 'insufficient')
  assert.ok(exhaustRun.items.some(i => i.error.includes('思考耗尽输出上限')), '两次仍纯思考应明确诊断思考耗尽输出上限')
  exhaustRunner.dispose()
} finally {
  await rm(tmpExhaustDir, { recursive: true, force: true })
}

// 4. runner 端到端：单渠道 + 纵向 baseline_diff + A/B compare (MMD + T=0 greedy) + 重试 + 工具
const tempDir = await mkdtemp(join(tmpdir(), 'dsh-llm-detector-quality-v2-'))
try {
  const histFile = join(tempDir, 'history.json')
  const history = createHistoryStore({ filePath: histFile })

  let degradeTarget = false
  let failOnceBatch = false
  let failedOnce = false
  const solveFromPrompt = (opts) => {
    const prompt = opts.messages[0].content[0].text
    const isRef = opts.provider === 'ref'

    // fail once on strict_json_hard for retry test
    if (!isRef && failOnceBatch && !failedOnce && prompt.includes('"batch_id":')) {
      failedOnce = true
      return { error: 'simulated 429' }
    }

    // AI 解读请求（调用基准模型）
    if (opts.system?.includes('量化审计专家')) {
      return { text: JSON.stringify({ tone: 'ok', headline: 'AI 解读：两渠道各项指标高度一致。', bullets: ['能力分差为 0 分', '未见明显量化退化信号'], advice: '可作为等效渠道使用。' }) }
    }

    // Greedy & MMD prompts
    if (opts.temperature === 0 && !prompt.includes('JSON') && !opts.tools) {
      return {
        text: isRef
          ? 'export class LRUCache<K, V> { private map = new Map<K, V>(); }'
          : 'class MyCache { items = {}; }',
      }
    }
    if (prompt.includes('coastal cities') || prompt.includes('science fiction') || prompt.includes('深夜调试代码')) {
      return {
        text: isRef
          ? '1. 上海：现代江景与璀璨高楼。2. 厦门：海风与鼓浪屿。'
          : 'Lisbon, Sydney, Vancouver, and Bergen offer dramatic ocean views and vibrant harbors.',
      }
    }

    // VM trace
    if (prompt.includes('16-step deterministic virtual machine')) {
      if (!isRef && degradeTarget) return { text: '{"R0":0,"R1":0,"R2":0,"M":[0,0,0,0,0],"checksum":0}' }
      const init = /Initial: R0 = (\d+), R1 = (\d+), R2 = (\d+), M = \[([^\]]+)\]/.exec(prompt)
      let R0 = Number(init[1]); let R1 = Number(init[2]); let R2 = Number(init[3])
      const M = init[4].split(',').map(x => Number(x.trim()))
      const s1 = /Step 1: R0 = R0 \+ M\[(\d+)\] \* (\d+)/.exec(prompt)
      const s2 = /Step 2: R1 = \(R1 \+ R0 - (\d+)\) mod (\d+)/.exec(prompt)
      const s3 = /Step 3: M\[(\d+)\] = M\[\d+\] \+ R1/.exec(prompt)
      const s4 = /Step 4: if \(R1 mod 2 == 0\): R2 = R2 \+ M\[(\d+)\] \+ (\d+); else: R2 = R2 \* 2 \+ (\d+)/.exec(prompt)
      const s5 = /Step 5: swap M\[(\d+)\] and M\[(\d+)\]/.exec(prompt)
      const s7 = /Step 7: R0 = \(R0 XOR (\d+)\) \+ (\d+)/.exec(prompt)
      const s10 = /R2 = \(R2 \+ M\[q\]\) mod (\d+)/.exec(prompt)
      R0 += M[Number(s1[1])] * Number(s1[2])
      const mod1 = Number(s2[2]); R1 = ((R1 + R0 - Number(s2[1])) % mod1 + mod1) % mod1
      M[Number(s3[1])] += R1
      R2 = R1 % 2 === 0 ? R2 + M[Number(s4[1])] + Number(s4[2]) : R2 * 2 + Number(s4[3])
      const sa = Number(s5[1]); const sb = Number(s5[2]); [M[sa], M[sb]] = [M[sb], M[sa]]
      const p = ((R2 % 5) + 5) % 5; M[p] += R0
      R0 = (R0 ^ Number(s7[1])) + Number(s7[2])
      R1 = R1 + Math.floor(M[0] / 2) - Math.floor(M[4] / 2)
      if (M[2] > M[1]) M[2] -= R2; else M[1] += R1
      const q = Math.abs(R1) % 5; const mod2 = Number(s10[1]); R2 = ((R2 + M[q]) % mod2 + mod2) % mod2
      M[3] = ((M[3] + M[0] + R2) % 64 + 64) % 64
      R0 = R0 - R1 + M[q]
      R1 = ((R1 * 2 + R2) % 89 + 89) % 89
      ;[M[0], M[3]] = [M[3], M[0]]
      M[4] = M[4] + ((R0 % 11) + 11) % 11
      const checksum = R0 * 3 + R1 * 5 + R2 * 7 + M.reduce((a, v, i) => a + v * (i + 1), 0)
      return { text: JSON.stringify({ R0, R1, R2, M, checksum }) }
    }

    // Strict JSON Hard
    if (prompt.includes('"batch_id":')) {
      const batchId = /"batch_id": "([^"]+)"/.exec(prompt)[1]
      const count = Number(/EXACTLY (\d+) objects/.exec(prompt)[1])
      const cats = [.../one of ([^,]+(?:, [^,]+){2}), and ALL/.exec(prompt)[1].matchAll(/"([^"]+)"/g)].map(m => m[1]).sort()
      const parity = /strictly (odd|even)/.exec(prompt)[1]
      const range = /\[(\d+), (\d+)\]/.exec(prompt)
      const min = Number(range[1]); const max = Number(range[2])
      const valid = []
      for (let s = min; s <= max; s++) if ((parity === 'odd' && s % 2 === 1) || (parity === 'even' && s % 2 === 0)) valid.push(s)
      const records = Array.from({ length: count }, (_, i) => ({
        id: `ITEM-${String(i + 1).padStart(2, '0')}`,
        category: cats[i % cats.length],
        score: valid[i % valid.length],
      }))
      records.sort((a, b) => a.category.localeCompare(b.category) || b.score - a.score || a.id.localeCompare(b.id))
      const sc = records.map(r => r.score).sort((a, b) => a - b)
      const mid = Math.floor(sc.length / 2)
      const medianX2 = sc.length % 2 === 1 ? sc[mid] * 2 : sc[mid - 1] + sc[mid]
      const cc = {}; for (const r of records) cc[r.category] = (cc[r.category] ?? 0) + 1
      return {
        text: JSON.stringify({
          meta: { batch_id: batchId },
          records,
          summary: { count, total_score: sc.reduce((a, b) => a + b, 0), min_score: sc[0], max_score: sc[sc.length - 1], median_x2: medianX2, category_counts: cc },
        }),
      }
    }

    // Tool parallel
    if (opts.tools && prompt.includes('in parallel')) {
      const orderRef = /order_ref="([^"]+)"/.exec(prompt)[1]
      const zone = /destination_zone="([^"]+)"/.exec(prompt)[1]
      const prio = /priority="([^"]+)"/.exec(prompt)[1]
      const itemsMatch = /items: (\d+)x (\S+), (\d+)x (\S+), and (\d+)x (\S+)\./.exec(prompt)
      const origin = /origin_code="([^"]+)"/.exec(prompt)[1]
      const dest = /destination_code="([^"]+)"/.exec(prompt)[1]
      const weight = Number(/weight_kg=([\d.]+)/.exec(prompt)[1])
      const val = Number(/declared_value_usd=(\d+)/.exec(prompt)[1])
      return {
        toolCalls: [
          {
            id: 'tc-p1',
            name: 'create_dispatch_order',
            arguments: JSON.stringify({
              order_ref: orderRef,
              destination_zone: zone,
              priority: prio,
              items: [
                { sku: itemsMatch[2], quantity: Number(itemsMatch[1]) },
                { sku: itemsMatch[4], quantity: Number(itemsMatch[3]) },
                { sku: itemsMatch[6], quantity: Number(itemsMatch[5]) },
              ],
            }),
          },
          {
            id: 'tc-p2',
            name: 'calculate_tariff_air',
            arguments: JSON.stringify({ origin_code: origin, destination_code: dest, weight_kg: weight, declared_value_usd: val }),
          },
        ],
        finish: { kind: 'tool-calls' },
      }
    }

    // Consistency pair A & B
    if (prompt.includes('A depot receives')) {
      const m = /receives (\d+) crates holding (\d+) units each and (\d+) pallets holding (\d+) units/.exec(prompt)
      const loss = Number(/inspection, (\d+) damaged/.exec(prompt)[1])
      const mod = Number(/R mod (\d+)/.exec(prompt)[1])
      const bonus = Number(/delivers (\d+) more/.exec(prompt)[1])
      const r = Number(m[1]) * Number(m[2]) + Number(m[3]) * Number(m[4]) - loss
      return { text: JSON.stringify({ answer: r + (r % mod) * 3 + bonus }) }
    }
    if (prompt.includes('A cluster combines')) {
      const m = /combines (\d+) pools of (\d+) GPU credits and (\d+) pools of (\d+) GPU credits/.exec(prompt)
      const loss = Number(/reserving (\d+) credits/.exec(prompt)[1])
      const mod = Number(/B mod (\d+)/.exec(prompt)[1])
      const bonus = Number(/grant of (\d+) credits/.exec(prompt)[1])
      const b = Number(m[1]) * Number(m[2]) + Number(m[3]) * Number(m[4]) - loss
      return { text: JSON.stringify({ answer: b + (b % mod) * 3 + bonus }) }
    }

    if (opts.provider === 'ref' && opts.system?.includes('量化审计专家')) {
      return { text: JSON.stringify({ tone: 'bad', headline: 'AI 解读：待测渠道明显低于基准且分布偏离。', bullets: ['能力与贪心轨迹均偏离基准', '疑似量化或后端替换'], advice: '请核查量化配置。' }) }
    }
    return { text: 'ok' }
  }

  const llm = {
    listProviders: () => [{ id: 'target', name: 'Target' }, { id: 'ref', name: 'Ref' }],
    listModels: async () => [{ id: 'm1', name: 'Model 1' }],
    resolveModelInfo: async () => ({ id: 'm1', context: { contextWindow: 64000 } }),
    async *stream(opts) {
      const reply = solveFromPrompt(opts)
      if (reply.error) {
        yield { type: 'finish', reason: { kind: 'error', failure: { message: reply.error } } }
        return
      }
      if (reply.toolCalls) {
        for (let i = 0; i < reply.toolCalls.length; i++) {
          yield { type: 'block-end', index: i, block: { type: 'tool-call', ...reply.toolCalls[i] } }
        }
      }
      if (reply.text) yield { type: 'text-delta', index: 0, text: reply.text }
      yield { type: 'usage', usage: { inputTokens: 120, outputTokens: 30 } }
      yield { type: 'finish', reason: reply.finish ?? { kind: 'stop' } }
    },
  }

  const qRunner = createQualityRunner({ llm, get: () => undefined }, { history })

  // 必须提供基准渠道（已移除单渠道模式）
  await assert.rejects(
    () => qRunner.execute({ preset: 'quick', provider: 'target', model: 'm1' }),
    /基准渠道/,
    '缺少基准渠道时应拒绝启动',
  )

  // 第一次 A/B 等效对比（两边均满分）
  const run1 = await qRunner.execute({
    preset: 'quick',
    compare_scope: 'capability',
    provider: 'target',
    model: 'm1',
    reference_provider: 'ref',
    reference_model: 'm1',
    parallel: 2,
  })
  assert.equal(run1.status, 'complete')
  assert.equal(run1.mode, 'compare')
  assert.equal(run1.summary.overall_score, 100, `预期 100 分，实得 ${JSON.stringify(run1.items.map(i => [i.probe_id, i.grade]))}`)
  assert.equal(run1.summary.risk_level, 'healthy')
  assert.equal(run1.interpretation?.tone, 'ok')
  assert.equal(run1.interpretation?.source, 'ai')
  assert.equal(run1.interpretation?.model, 'ref/m1')
  assert.match(run1.interpretation?.headline || '', /高度一致/)
  assert.ok(run1.interpretation?.bullets?.length >= 1)

  // 第二次待测退化 + 模拟 429 -> 触发纵向 baseline_diff 与非 ok 评价
  degradeTarget = true
  failOnceBatch = true
  const run2 = await qRunner.execute({
    preset: 'quick',
    compare_scope: 'capability',
    provider: 'target',
    model: 'm1',
    reference_provider: 'ref',
    reference_model: 'm1',
    parallel: 2,
  })
  assert.ok(run2.summary.overall_score < 100)
  assert.ok(run2.baseline_diff && run2.baseline_diff.score_delta < 0)
  assert.ok(run2.interpretation)

  // 单项重试
  const failedItem = run2.items.find(i => i.state === 'failed')
  assert.ok(failedItem)
  await qRunner.retryItem(run2.id, failedItem.item_id)
  for (let i = 0; i < 80; i++) {
    await sleep(20)
    if (!qRunner.snapshot(run2.id)?.retry) break
  }
  assert.equal(qRunner.snapshot(run2.id).target_summary.failed_probes, 0)

  // A/B 对比：MMD + T=0 greedy
  const cmp = await qRunner.execute({
    mode: 'compare',
    preset: 'quick',
    compare_scope: 'both',
    provider: 'target',
    model: 'm1',
    reference_provider: 'ref',
    reference_model: 'm1',
    parallel: 2,
  })
  assert.equal(cmp.status, 'complete')
  assert.equal(cmp.reference_summary.overall_score, 100)
  assert.ok(cmp.comparison.score_delta < 0)
  assert.equal(cmp.mmd.verdict, 'divergent')
  assert.equal(cmp.greedy.verdict, 'divergent')
  assert.equal(cmp.greedy.early_flip_rate, 1)
  assert.equal(cmp.interpretation?.source, 'ai')
  assert.match(cmp.interpretation?.headline || '', /AI 解读/)

  // 工具集成测试
  process.env.DSH_LLM_DETECTOR_HISTORY_FILE = join(tempDir, 'tool-history.json')
  const registeredTools = []
  const provided = new Map()
  const effects = []
  const toolCtx = {
    llm,
    tools: { register: (t) => registeredTools.push(t) },
    provide(k, v) { provided.set(k, v); toolCtx[k] = v },
    get(k) { return provided.get(k) },
    effect(fn) { effects.push(fn()) },
  }
  apply(toolCtx)
  const qTool = registeredTools.find(t => t.name === 'llm_quality_check')
  degradeTarget = false
  const toolCheck = await qTool.execute({ action: 'compare', preset: 'quick', compare_scope: 'distribution', provider: 'target', model: 'm1', reference_provider: 'ref', reference_model: 'm1' }, {})
  assert.equal(toolCheck.greedy_verdict, 'divergent')
  const rendered = qTool.output.render({}, toolCheck)
  assert.match(rendered[0].text, /T=0 贪心轨迹对比：divergent/)
  assert.match(rendered[0].text, /综合评价（AI 解读/)
  for (const d of effects.reverse()) { if (typeof d === 'function') d() }
  qRunner.dispose()
} finally {
  await rm(tempDir, { recursive: true, force: true })
}

// 5. detector.js OOD drift 计算
const { detector, models } = await loadData()
const makeModelLike = (seed) => {
  let state = seed >>> 0
  const rand = () => ((state = (state * 1664525 + 1013904223) >>> 0) / 0x100000000)
  const out = []
  while (out.length < 300) {
    let v = 1 + Math.floor(rand() * 355)
    const prev = out[out.length - 1]
    for (let k = 0; k < 24 && prev !== undefined && Math.abs(v - prev) <= 20; k++) {
      if (rand() < 0.1) break
      v = 1 + Math.floor(rand() * 355)
    }
    out.push(v)
  }
  return out.join(', ')
}
const fpAnalysis = analyze([
  { text: makeModelLike(11), expected_count: 300 },
  { text: makeModelLike(22), expected_count: 300 },
  { text: makeModelLike(33), expected_count: 300 },
], detector, models)
assert.ok(fpAnalysis.drift && Number.isFinite(fpAnalysis.drift.shift_ratio))
assert.ok(computeReferenceDrift([[1, 50, 120, 200, 310, 42, 180, 290]], detector, 0))

// 6. 审查问题回归测试：按探针 ID 严格配对、单侧失败不扭曲分差、reasoningEffort 下 temperature 显式发送与回退标记
{
  // P1 #1：两侧各自仅 1 题成功且题号不对应 → 绝不能给出“高度一致”或 score_delta: 0
  const mismatched = buildPairedComparison(
    [
      { kind: 'probe', probeId: 'A', category: 'reasoning_trace', weight: 1, state: 'complete', grade: { status: 'complete', score: 1, passed: true } },
      { kind: 'probe', probeId: 'B', category: 'format_strict', weight: 1, state: 'failed', grade: { status: 'failed', score: null, passed: null } },
    ],
    [
      { kind: 'probe', probeId: 'A', category: 'reasoning_trace', weight: 1, state: 'failed', grade: { status: 'failed', score: null, passed: null } },
      { kind: 'probe', probeId: 'B', category: 'format_strict', weight: 1, state: 'complete', grade: { status: 'complete', score: 1, passed: true } },
    ],
  )
  assert.equal(mismatched.paired_probes, 0)
  assert.equal(mismatched.unpaired_probes, 2)
  assert.equal(mismatched.target_only_failed, 1)
  assert.equal(mismatched.reference_only_failed, 1)
  assert.equal(mismatched.score_delta, null)
  assert.equal(mismatched.regression_level, 'insufficient')
  assert.equal(mismatched.paired_target_score, null)
  assert.equal(mismatched.paired_reference_score, null)
  const mismatchedInterp = buildQualityInterpretation({
    compareScope: 'both',
    targetSummary: summarizeQualityResults([
      { category: 'reasoning_trace', weight: 1, state: 'complete', grade: { status: 'complete', score: 1, passed: true } },
    ]),
    referenceSummary: summarizeQualityResults([
      { category: 'format_strict', weight: 1, state: 'complete', grade: { status: 'complete', score: 1, passed: true } },
    ]),
    comparison: mismatched,
    mmd: { verdict: 'insufficient' },
    greedy: { verdict: 'insufficient' },
    status: 'complete',
  })
  assert.equal(mismatchedInterp.tone, 'neutral')
  assert.doesNotMatch(mismatchedInterp.headline, /高度一致/)
  assert.ok(mismatchedInterp.bullets.some(b => b.includes('未配对')))

  // P1 #2：单侧难题失败（待测 vm_trace 失败，基准得 0.2；其余两题双方均为 1.0）→ 仅在配对 2 题上算分差
  const singleSideFail = buildPairedComparison(
    [
      { kind: 'probe', probeId: 'vm_trace', category: 'reasoning_trace', weight: 1, state: 'failed', grade: { status: 'failed', score: null, passed: null } },
      { kind: 'probe', probeId: 'format', category: 'format_strict', weight: 1, state: 'complete', grade: { status: 'complete', score: 1, passed: true } },
      { kind: 'probe', probeId: 'tool', category: 'tool_calling', weight: 1, state: 'complete', grade: { status: 'complete', score: 1, passed: true } },
    ],
    [
      { kind: 'probe', probeId: 'vm_trace', category: 'reasoning_trace', weight: 1, state: 'complete', grade: { status: 'complete', score: 0.2, passed: false } },
      { kind: 'probe', probeId: 'format', category: 'format_strict', weight: 1, state: 'complete', grade: { status: 'complete', score: 1, passed: true } },
      { kind: 'probe', probeId: 'tool', category: 'tool_calling', weight: 1, state: 'complete', grade: { status: 'complete', score: 1, passed: true } },
    ],
  )
  assert.equal(singleSideFail.paired_probes, 2)
  assert.equal(singleSideFail.total_probes, 3)
  assert.equal(singleSideFail.unpaired_probes, 1)
  assert.equal(singleSideFail.target_only_failed, 1)
  assert.equal(singleSideFail.reference_only_failed, 0)
  assert.equal(singleSideFail.paired_target_score, 100)
  assert.equal(singleSideFail.paired_reference_score, 100)
  assert.equal(singleSideFail.score_delta, 0)
  assert.equal(singleSideFail.regression_level, 'none')

  // P2 #3a：开启 reasoningEffort 时若上游支持 temperature，应照常发送 temperature 并标记 temperatureApplied=true
  const seenTemps = []
  const acceptTempRes = await streamProbeCall({
    llm: {
      async *stream(opts) {
        seenTemps.push(opts.temperature)
        yield { type: 'text-delta', index: 0, text: 'ok' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
    provider: 'p',
    model: 'r1',
    prompt: 'hi',
    temperature: 0,
    reasoningEffort: 'high',
  })
  assert.deepEqual(seenTemps, [0])
  assert.equal(acceptTempRes.temperatureApplied, true)
  assert.equal(acceptTempRes.temperatureFallback, false)

  // P2 #3b：runner 中某侧拒绝 temperature 时只回退并按侧缓存，greedy 与 mmd 均显式标记 temperature_fallback
  const tempRejectDir = await mkdtemp(join(tmpdir(), 'dsh-llm-detector-temp-fb-'))
  try {
    let targetTempCalls = 0
    const refTemps = []
    const fbRunner = createQualityRunner({
      llm: {
        listProviders: () => [{ id: 'target', name: 'Target' }, { id: 'ref', name: 'Ref' }],
        listModels: async () => [{ id: 'm', name: 'M' }],
        async *stream(opts) {
          if (opts.provider === 'target' && opts.temperature !== undefined) {
            targetTempCalls++
            yield { type: 'finish', reason: { kind: 'error', failure: { message: 'Unsupported parameter: temperature is not supported' } } }
            return
          }
          if (opts.provider === 'ref' && !opts.system?.includes('量化审计专家')) {
            refTemps.push(opts.temperature)
          }
          if (opts.system?.includes('量化审计专家')) {
            yield { type: 'text-delta', index: 0, text: JSON.stringify({ tone: 'warn', headline: '温度回退测试', bullets: ['已标记回退'], advice: '检查配置' }) }
            yield { type: 'finish', reason: { kind: 'stop' } }
            return
          }
          yield { type: 'text-delta', index: 0, text: opts.provider === 'ref' ? 'alpha beta gamma' : 'alpha beta delta' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      },
      get: () => undefined,
    }, { history: createHistoryStore({ filePath: join(tempRejectDir, 'h.json') }) })
    const fbRun = await fbRunner.execute({
      preset: 'quick',
      compare_scope: 'distribution',
      provider: 'target',
      model: 'm',
      reference_provider: 'ref',
      reference_model: 'm',
      reasoning_effort: 'high',
      reference_reasoning_effort: 'high',
      parallel: 1,
    })
    assert.equal(targetTempCalls, 2, '按 (side, temperature) 缓存后，temperature=0 与 temperature=1 应各触发一次拒绝重试')
    assert.ok(refTemps.length > 0 && refTemps.every(t => typeof t === 'number'), '基准侧仍应显式发送 temperature')
    assert.equal(fbRun.greedy.temperature_fallback, true)
    assert.deepEqual(fbRun.greedy.temperature_fallback_sides, ['target'])
    assert.equal(fbRun.greedy.reasoning_effort_active, true)
    assert.equal(fbRun.mmd.temperature_fallback, true)
    assert.deepEqual(fbRun.mmd.temperature_fallback_sides, ['target'])
    assert.equal(fbRun.mmd.reasoning_effort_active, true)
    assert.equal(fbRun.temperature_status.any_fallback, true)
    assert.equal(fbRun.temperature_status.greedy_fallback, true)
    assert.equal(fbRun.temperature_status.mmd_fallback, true)
    assert.equal(fbRun.temperature_status.capability_fallback, false)
    assert.ok(fbRun.items.filter(i => i.side === 'reference').every(i => i.temperature_applied === true))
    assert.ok(fbRun.items.filter(i => i.side === 'target').every(i => i.temperature_applied === false))
    const ruleInterp = buildQualityInterpretation({
      compareScope: 'distribution',
      targetSummary: null,
      referenceSummary: null,
      comparison: null,
      mmd: fbRun.mmd,
      greedy: fbRun.greedy,
      temperatureStatus: fbRun.temperature_status,
      baselineDiff: null,
      status: 'complete',
    })
    assert.ok(ruleInterp.bullets.some(b => b.includes('temperature') && b.includes('默认温度')))
    fbRunner.dispose()
  } finally {
    await rm(tempRejectDir, { recursive: true, force: true })
  }
}

// 7. review-ad6b7a3 回归测试：P1-01 / P2-01 / P2-02 / P2-03
{
  // P1-01：both 模式下 0 有效配对但 greedy/mmd 正常 → 不得误报“高度一致”或建议等效使用
  const zeroCapGoodDist = buildQualityInterpretation({
    compareScope: 'both',
    targetSummary: null,
    referenceSummary: null,
    comparison: {
      paired_target_score: null,
      paired_reference_score: null,
      score_delta: null,
      regression_level: 'insufficient',
      paired_probes: 0,
      total_probes: 3,
      unpaired_probes: 3,
      target_only_failed: 2,
      reference_only_failed: 1,
      dimensions: [],
    },
    greedy: { verdict: 'identical', early_flip_rate: 0, mean_prefix_match_ratio: 1 },
    mmd: { verdict: 'consistent', p_value: 0.42 },
    status: 'complete',
  })
  assert.equal(zeroCapGoodDist.tone, 'neutral')
  assert.doesNotMatch(zeroCapGoodDist.headline, /高度一致/)
  assert.doesNotMatch(zeroCapGoodDist.advice, /可作为等效渠道使用/)
  assert.ok(zeroCapGoodDist.headline.includes('配对不足'))

  // both 模式下能力正常但分布不足 → 仍为 neutral
  const goodCapNoDist = buildQualityInterpretation({
    compareScope: 'both',
    targetSummary: { overall_score: 100, dimensions: [] },
    referenceSummary: { overall_score: 100, dimensions: [] },
    comparison: {
      paired_target_score: 100,
      paired_reference_score: 100,
      score_delta: 0,
      regression_level: 'none',
      paired_probes: 3,
      total_probes: 3,
      unpaired_probes: 0,
      dimensions: [],
    },
    greedy: { verdict: 'insufficient' },
    mmd: { verdict: 'insufficient' },
    status: 'complete',
  })
  assert.equal(goodCapNoDist.tone, 'neutral')
  assert.doesNotMatch(goodCapNoDist.advice, /可作为等效渠道使用/)

  // capability 单范围模式下有效能力对比一致 → ok（并明确说明未运行分布检验）
  const capOnlyOk = buildQualityInterpretation({
    compareScope: 'capability',
    targetSummary: { overall_score: 100, dimensions: [] },
    referenceSummary: { overall_score: 100, dimensions: [] },
    comparison: {
      paired_target_score: 100,
      paired_reference_score: 100,
      score_delta: 0,
      regression_level: 'none',
      paired_probes: 3,
      total_probes: 3,
      unpaired_probes: 0,
      dimensions: [],
    },
    mmd: null,
    greedy: null,
    status: 'complete',
  })
  assert.equal(capOnlyOk.tone, 'ok')
  assert.match(capOnlyOk.headline, /未运行分布检验/)

  // P2-01 + P2-03：通过 llm_quality_check 工具验证独立分/配对分双口径与仅能力模式温度回退
  const revDir = await mkdtemp(join(tmpdir(), 'dsh-llm-detector-rev-'))
  const prevHist = process.env.DSH_LLM_DETECTOR_HISTORY_FILE
  try {
    process.env.DSH_LLM_DETECTOR_HISTORY_FILE = join(revDir, 'history.json')
    const revProbes = generateQualityProbes({ preset: 'quick', seed: 2026 })
    const solveExact = (opts) => {
      const prompt = opts.messages[0].content[0].text
      if (opts.system?.includes('量化审计专家')) {
        return { text: JSON.stringify({ tone: 'neutral', headline: 'AI 测试结论', bullets: ['测试要点'], advice: '测试建议' }) }
      }
      // Match VM trace (probe 1), strict JSON hard (probe 2), tool parallel (probe 3)
      if (prompt.includes('16-step deterministic virtual machine')) {
        const init = /Initial: R0 = (\d+), R1 = (\d+), R2 = (\d+), M = \[([^\]]+)\]/.exec(prompt)
        let R0 = Number(init[1]); let R1 = Number(init[2]); let R2 = Number(init[3])
        const M = init[4].split(',').map(x => Number(x.trim()))
        const s1 = /Step 1: R0 = R0 \+ M\[(\d+)\] \* (\d+)/.exec(prompt)
        const s2 = /Step 2: R1 = \(R1 \+ R0 - (\d+)\) mod (\d+)/.exec(prompt)
        const s3 = /Step 3: M\[(\d+)\] = M\[\d+\] \+ R1/.exec(prompt)
        const s4 = /Step 4: if \(R1 mod 2 == 0\): R2 = R2 \+ M\[(\d+)\] \+ (\d+); else: R2 = R2 \* 2 \+ (\d+)/.exec(prompt)
        const s5 = /Step 5: swap M\[(\d+)\] and M\[(\d+)\]/.exec(prompt)
        const s7 = /Step 7: R0 = \(R0 XOR (\d+)\) \+ (\d+)/.exec(prompt)
        const s10 = /R2 = \(R2 \+ M\[q\]\) mod (\d+)/.exec(prompt)
        R0 += M[Number(s1[1])] * Number(s1[2])
        const mod1 = Number(s2[2]); R1 = ((R1 + R0 - Number(s2[1])) % mod1 + mod1) % mod1
        M[Number(s3[1])] += R1
        R2 = R1 % 2 === 0 ? R2 + M[Number(s4[1])] + Number(s4[2]) : R2 * 2 + Number(s4[3])
        const sa = Number(s5[1]); const sb = Number(s5[2]); [M[sa], M[sb]] = [M[sb], M[sa]]
        const p = ((R2 % 5) + 5) % 5; M[p] += R0
        R0 = (R0 ^ Number(s7[1])) + Number(s7[2])
        R1 = R1 + Math.floor(M[0] / 2) - Math.floor(M[4] / 2)
        if (M[2] > M[1]) M[2] -= R2; else M[1] += R1
        const q = Math.abs(R1) % 5; const mod2 = Number(s10[1]); R2 = ((R2 + M[q]) % mod2 + mod2) % mod2
        M[3] = ((M[3] + M[0] + R2) % 64 + 64) % 64
        R0 = R0 - R1 + M[q]
        R1 = ((R1 * 2 + R2) % 89 + 89) % 89
        ;[M[0], M[3]] = [M[3], M[0]]
        M[4] = M[4] + ((R0 % 11) + 11) % 11
        const checksum = R0 * 3 + R1 * 5 + R2 * 7 + M.reduce((a, v, i) => a + v * (i + 1), 0)
        return { text: JSON.stringify({ R0, R1, R2, M, checksum }) }
      }
      if (prompt.includes('"batch_id":')) {
        const batchId = /"batch_id": "([^"]+)"/.exec(prompt)[1]
        const count = Number(/EXACTLY (\d+) objects/.exec(prompt)[1])
        const cats = [.../one of ([^,]+(?:, [^,]+){2}), and ALL/.exec(prompt)[1].matchAll(/"([^"]+)"/g)].map(m => m[1]).sort()
        const parity = /strictly (odd|even)/.exec(prompt)[1]
        const range = /\[(\d+), (\d+)\]/.exec(prompt)
        const min = Number(range[1]); const max = Number(range[2])
        const valid = []
        for (let s = min; s <= max; s++) if ((parity === 'odd' && s % 2 === 1) || (parity === 'even' && s % 2 === 0)) valid.push(s)
        const records = Array.from({ length: count }, (_, i) => ({
          id: `ITEM-${String(i + 1).padStart(2, '0')}`,
          category: cats[i % cats.length],
          score: valid[i % valid.length],
        }))
        records.sort((a, b) => a.category.localeCompare(b.category) || b.score - a.score || a.id.localeCompare(b.id))
        const sc = records.map(r => r.score).sort((a, b) => a - b)
        const mid = Math.floor(sc.length / 2)
        const medianX2 = sc.length % 2 === 1 ? sc[mid] * 2 : sc[mid - 1] + sc[mid]
        const cc = {}; for (const r of records) cc[r.category] = (cc[r.category] ?? 0) + 1
        return {
          text: JSON.stringify({
            meta: { batch_id: batchId },
            records,
            summary: { count, total_score: sc.reduce((a, b) => a + b, 0), min_score: sc[0], max_score: sc[sc.length - 1], median_x2: medianX2, category_counts: cc },
          }),
        }
      }
      if (opts.tools && prompt.includes('in parallel')) {
        if (opts.provider === 'ref') return { error: 'simulated ref failure' }
        return { text: 'wrong answer without tool call' }
      }
      return { text: 'ok' }
    }
    assert.equal(revProbes.length, 3)

    let capTemp0Rejects = 0
    const revTools = []
    const revProvided = new Map()
    const revEffects = []
    const revCtx = {
      llm: {
        listProviders: () => [{ id: 'target', name: 'Target' }, { id: 'ref', name: 'Ref' }],
        listModels: async () => [{ id: 'm', name: 'M' }],
        resolveModelInfo: async () => ({ id: 'm', context: { contextWindow: 64000 } }),
        async *stream(opts) {
          // P2-03: target rejects temperature === 0 on capability probes
          if (opts.provider === 'target' && opts.temperature === 0) {
            capTemp0Rejects++
            yield { type: 'finish', reason: { kind: 'error', failure: { message: 'Unsupported parameter: temperature 0 is not supported' } } }
            return
          }
          const reply = solveExact(opts)
          if (reply.error) {
            yield { type: 'finish', reason: { kind: 'error', failure: { message: reply.error } } }
            return
          }
          if (reply.text) yield { type: 'text-delta', index: 0, text: reply.text }
          yield { type: 'usage', usage: { inputTokens: 80, outputTokens: 20 } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      },
      tools: { register: (t) => revTools.push(t) },
      provide(k, v) { revProvided.set(k, v); revCtx[k] = v },
      get(k) { return revProvided.get(k) },
      effect(fn) { revEffects.push(fn()) },
    }
    apply(revCtx)
    const revQTool = revTools.find(t => t.name === 'llm_quality_check')
    const revResult = await revQTool.execute({
      action: 'compare',
      preset: 'quick',
      compare_scope: 'capability',
      provider: 'target',
      model: 'm',
      reference_provider: 'ref',
      reference_model: 'm',
      parallel: 1,
    }, {})
    assert.equal(revResult.overall_score, 66.7)
    assert.equal(revResult.reference_score, 100)
    assert.equal(revResult.paired_target_score, 100)
    assert.equal(revResult.paired_reference_score, 100)
    assert.equal(revResult.score_delta, 0)
    assert.equal(revResult.paired_probes, 2)
    assert.equal(revResult.unpaired_probes, 1)
    assert.equal(revResult.temperature_fallback, true)
    assert.deepEqual(revResult.temperature_fallback_scopes, ['capability'])
    assert.equal(capTemp0Rejects, 1, '能力探针拒绝 temperature=0 后应被缓存不再重复触发拒绝')
    const revRendered = revQTool.output.render({}, revResult)[0].text
    assert.match(revRendered, /配对待测 100 vs 配对基准 100/)
    assert.match(revRendered, /能力探针/)
    const capInterp = buildQualityInterpretation({
      compareScope: 'capability',
      targetSummary: { overall_score: 66.7, dimensions: [] },
      referenceSummary: { overall_score: 100, dimensions: [] },
      comparison: {
        paired_target_score: 100,
        paired_reference_score: 100,
        score_delta: 0,
        regression_level: 'none',
        paired_probes: 2,
        total_probes: 3,
        unpaired_probes: 1,
        target_only_failed: 0,
        reference_only_failed: 1,
        dimensions: [],
      },
      mmd: null,
      greedy: null,
      temperatureStatus: {
        any_fallback: true,
        fallback_sides: ['target'],
        capability_fallback: true,
        capability_fallback_sides: ['target'],
        greedy_fallback: false,
        greedy_fallback_sides: [],
        mmd_fallback: false,
        mmd_fallback_sides: [],
        reasoning_effort_active: false,
      },
      status: 'complete',
    })
    assert.ok(capInterp.bullets.some(b => b.includes('能力探针') && b.includes('temperature')))

    for (const d of revEffects.reverse()) { if (typeof d === 'function') d() }
  } finally {
    if (prevHist === undefined) delete process.env.DSH_LLM_DETECTOR_HISTORY_FILE
    else process.env.DSH_LLM_DETECTOR_HISTORY_FILE = prevHist
    await rm(revDir, { recursive: true, force: true })
  }

  // P2-02：仅拒绝 temperature=0、接受 temperature=1 的渠道 → MMD 仍应显式发送 T=1 且不回退
  const splitTempDir = await mkdtemp(join(tmpdir(), 'dsh-llm-detector-split-temp-'))
  try {
    const targetMmdTemps = []
    let targetT0Rejects = 0
    const splitRunner = createQualityRunner({
      llm: {
        listProviders: () => [{ id: 'target', name: 'Target' }, { id: 'ref', name: 'Ref' }],
        listModels: async () => [{ id: 'm', name: 'M' }],
        async *stream(opts) {
          if (opts.provider === 'target' && opts.temperature === 0) {
            targetT0Rejects++
            yield { type: 'finish', reason: { kind: 'error', failure: { message: 'Unsupported parameter: temperature 0 is invalid' } } }
            return
          }
          if (opts.provider === 'target' && opts.system?.includes('Answer concisely')) {
            // MMD uses MMD_SYSTEM_PROMPT; capture temperature below
          }
          if (opts.provider === 'target' && !opts.system?.includes('量化审计专家') && opts.temperature === 1) {
            targetMmdTemps.push(opts.temperature)
          }
          if (opts.system?.includes('量化审计专家')) {
            yield { type: 'text-delta', index: 0, text: JSON.stringify({ tone: 'neutral', headline: '拆分温度测试', bullets: ['仅 T=0 回退'], advice: '检查配置' }) }
            yield { type: 'finish', reason: { kind: 'stop' } }
            return
          }
          yield { type: 'text-delta', index: 0, text: opts.provider === 'ref' ? 'one two three' : 'one two four' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      },
      get: () => undefined,
    }, { history: createHistoryStore({ filePath: join(splitTempDir, 'h.json') }) })
    const splitRun = await splitRunner.execute({
      preset: 'quick',
      compare_scope: 'distribution',
      provider: 'target',
      model: 'm',
      reference_provider: 'ref',
      reference_model: 'm',
      parallel: 1,
    })
    assert.equal(targetT0Rejects, 1, 'target:0 应仅触发一次拒绝重试')
    assert.ok(targetMmdTemps.length > 0 && targetMmdTemps.every(t => t === 1), 'T=0 被拒不应阻止 MMD 显式发送 T=1')
    assert.equal(splitRun.greedy.temperature_fallback, true)
    assert.equal(splitRun.mmd.temperature_fallback, false)
    assert.equal(splitRun.temperature_status.greedy_fallback, true)
    assert.equal(splitRun.temperature_status.mmd_fallback, false)
    assert.ok(splitRun.items.filter(i => i.side === 'target' && i.kind === 'mmd').every(i => i.temperature_applied === true))
    assert.ok(splitRun.items.filter(i => i.side === 'target' && i.kind === 'greedy').every(i => i.temperature_applied === false))
    splitRunner.dispose()
  } finally {
    await rm(splitTempDir, { recursive: true, force: true })
  }
}

console.log('QUALITY TEST PASS')
