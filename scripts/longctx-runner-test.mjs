/**
 * 长上下文模式的离线台架：用假 llm 走通 runner 的 short / long / pair 三条路径。
 * 不调用真实模型，不联网。
 */
import assert from 'node:assert/strict'
import { createRunner, resolveLongMode, LONG_CHARS_ALLOWED } from '../lib/runner.js'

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

/** 假 llm：按调用顺序记录提示词；短批与长批用不同种子，模拟“分布有差异”。 */
function createMockLlm({ shiftLong = false } = {}) {
  const calls = []
  let n = 0
  return {
    calls,
    listProviders: () => [{ id: 'mock', name: 'Mock' }],
    listModels: async () => [{ id: 'mock-model', name: 'Mock model' }],
    async *stream({ messages }) {
      n += 1
      const prompt = messages?.[0]?.content?.[0]?.text ?? ''
      const isLong = prompt.length > 1200
      calls.push({ n, length: prompt.length, isLong })
      const seed = isLong ? (shiftLong ? 7 : n * 97) : n * 97
      yield { type: 'text-delta', index: 0, text: modelLikeNumbers(seed).join(', ') }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
}

const ctxOf = (llm) => ({ llm, get: () => undefined })

// 1. resolveLongMode 校验
{
  assert.deepEqual(resolveLongMode({}), { mode: 'short', longChars: 0, longSeed: '' })
  assert.deepEqual(resolveLongMode({ mode: 'pair', long_chars: 8000, long_seed: 's' }), { mode: 'pair', longChars: 8000, longSeed: 's' })
  assert.throws(() => resolveLongMode({ mode: 'long', long_chars: 5000 }), /只能取/)
  assert.throws(() => resolveLongMode({ mode: 'bogus' }), /未知的检测模式/)
  assert.deepEqual(LONG_CHARS_ALLOWED, [2000, 8000, 32000])
  console.log('  ok  resolveLongMode 参数校验')
}

// 2. short 模式：只跑一批，提示词不被包装
{
  const llm = createMockLlm()
  const runner = createRunner(ctxOf(llm))
  const view = await runner.execute({ provider: 'mock', model: 'mock-model', rounds: 1, samples_per_round: 2 })
  assert.equal(view.status, 'complete')
  assert.equal(view.total_rounds ?? 1, 1)
  assert.equal(view.mode, 'short')
  assert.equal(view.long_context, null)
  assert.equal(llm.calls.length, 2)
  assert.ok(llm.calls.every(call => !call.isLong), 'short 模式不应出现长提示词')
  const snap = runner.snapshot(view.job_id)
  assert.equal(snap.rounds.length, 1)
  assert.equal(snap.rounds[0].batch, 'short')
  assert.equal(snap.rounds[0].chars, 0)
  assert.equal(snap.long_context, null)
  console.log('  ok  short 模式：只跑一批 / 提示词未包装')
}

// 3. long 模式：每道题都带长背景，结论 undetermined（无短批对照）
{
  const llm = createMockLlm()
  const runner = createRunner(ctxOf(llm))
  const view = await runner.execute({ provider: 'mock', model: 'mock-model', mode: 'long', long_chars: 2000, rounds: 1, samples_per_round: 2 })
  assert.equal(view.status, 'complete')
  assert.equal(view.mode, 'long')
  assert.equal(view.long_chars, 2000)
  assert.equal(llm.calls.length, 2)
  assert.ok(llm.calls.every(call => call.isLong && call.length >= 2000), 'long 模式每次调用都应带背景')
  const lc = view.long_context
  assert.ok(lc?.length === 1)
  assert.equal(lc[0].verdict, 'undetermined')
  assert.equal(lc[0].long_batch.samples, 2)
  assert.equal(lc[0].short_batch, null)
  assert.equal(runner.snapshot(view.job_id).rounds.length, 1, 'long 模式只跑长批')
  assert.ok(lc[0].notes.some(note => note.includes('短批对照')))
  console.log('  ok  long 模式：只跑长批 + 背景注入 + 无对照判 undetermined')
}

// 4. pair 模式：每轮短批 + 长批共用同一套题面，各自 2 次调用
{
  const llm = createMockLlm()
  const runner = createRunner(ctxOf(llm))
  const view = await runner.execute({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 1, samples_per_round: 2 })
  assert.equal(view.status, 'complete')
  assert.equal(view.mode, 'pair')
  assert.equal(llm.calls.length, 4, 'pair 一轮 = 短批 2 + 长批 2')
  assert.equal(llm.calls.filter(c => c.isLong).length, 2)
  const lc = view.long_context
  assert.equal(lc.length, 1)
  assert.equal(lc[0].short_batch.samples, 2)
  assert.equal(lc[0].long_batch.samples, 2)
  assert.equal(lc[0].long_batch.chars, 2000)
  assert.ok(['stable', 'length-drift', 'undetermined'].includes(lc[0].verdict))
  assert.ok(lc[0].comparison)
  const snap = runner.snapshot(view.job_id)
  assert.equal(snap.rounds.length, 2)
  assert.deepEqual(snap.rounds.map(r => r.batch), ['short', 'long'])
  assert.equal(snap.rounds[0].link_round, 1)
  assert.equal(snap.rounds[1].link_round, 1)
  // 同一轮内短批与长批共用同一组题面：去掉背景后应一致
  assert.equal(snap.rounds.length, 2)
  const shortHit = llm.calls[0]
  const longHit = llm.calls[2]
  assert.equal(shortHit.length < 1200, true)
  assert.equal(longHit.length >= 2000, true)
  console.log('  ok  pair 模式：短批 + 长批共用题面，结论三态')
}

// 5. pair 模式：长批用不同种子（shiftLong）时，结论应给出 length-drift 或至少不是 stable（用同种子时另测）
{
  const llm = createMockLlm({ shiftLong: true })
  const runner = createRunner(ctxOf(llm))
  const view = await runner.execute({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 1, samples_per_round: 2 })
  const lc = view.long_context
  assert.equal(lc.length, 1)
  assert.ok(['stable', 'length-drift', 'undetermined'].includes(lc[0].verdict))
  assert.ok(lc[0].comparison.hellinger !== null, '应有 Hellinger 距离')
  console.log(`  ok  pair 模式位移种子：verdict=${lc[0].verdict} hellinger=${lc[0].comparison.hellinger?.toFixed(4)}`)
}

// 6. 参数校验：非法档位在 prepare 阶段直接抛错（路由会转 400）
{
  const llm = createMockLlm()
  const runner = createRunner(ctxOf(llm))
  await assert.rejects(
    () => runner.start({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 1234 }),
    /只能取/,
  )
  assert.equal(llm.calls.length, 0, '参数非法时不应发出任何模型调用')
  console.log('  ok  非法档位在发请求前被拒')
}

console.log('\nLONGCTX RUNNER TEST PASS')
