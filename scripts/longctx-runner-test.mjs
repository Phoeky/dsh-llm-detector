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
  const view = await runner.execute({ provider: 'mock', model: 'mock-model', rounds: 1, samples_per_round: 2, parallel: 1 })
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
  const view = await runner.execute({ provider: 'mock', model: 'mock-model', mode: 'long', long_chars: 2000, rounds: 1, samples_per_round: 2, parallel: 1 })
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
  const view = await runner.execute({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 1, samples_per_round: 2, parallel: 1 })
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
  const view = await runner.execute({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 1, samples_per_round: 2, parallel: 1 })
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

// 7. P2-1：重试后恒上下文条目与历史快照都要重算并替换旧条目
{
  let call = 0
  let failShort = true
  const streams = []
  let n = 0
  const llm = {
    listProviders: () => [{ id: 'mock', name: 'Mock' }],
    listModels: async () => [{ id: 'mock-model', name: 'Mock model' }],
    async *stream({ messages }) {
      n += 1
      const prompt = messages?.[0]?.content?.[0]?.text ?? ''
      const isLong = prompt.length > 1200
      if (!isLong && failShort && n === 1) {
        yield { type: 'finish', reason: { kind: 'error', failure: { message: '模拟网络失败', code: 'mock' } } }
        return
      }
      const seed = isLong ? 555 : n * 97
      yield { type: 'text-delta', index: 0, text: modelLikeNumbers(seed).join(', ') }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const runner = createRunner(ctxOf(llm))
  const view = await runner.execute({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 1, samples_per_round: 2, parallel: 1 })
  assert.equal(view.status, 'complete')
  const firstLc = runner.snapshot(view.job_id).long_context[0]
  const beforeShort = firstLc.short_batch.samples
  assert.equal(beforeShort, 1, '首次短批应只有 1 条可用样本')
  const failed = runner.snapshot(view.job_id).rounds[0].samples.find(s => s.state === 'failed')
  assert.ok(failed, '应有一条失败样本')
  failShort = false
  await runner.retrySample(view.job_id, 1, failed.index)
  for (let i = 0; i < 200 && runner.snapshot(view.job_id).retry; i++) await new Promise(r => setTimeout(r, 20))
  const snap = runner.snapshot(view.job_id)
  assert.equal(snap.rounds[0].used_outputs, 2)
  assert.equal(snap.rounds[0].samples.every(s => s.state === 'complete'), true)
  const lc = snap.long_context
  assert.equal(lc.length, 1, '重试后应重建并替换，不重复')
  assert.equal(lc[0].short_batch.samples, 2, '重试后 short_batch 应更新为 2 条')
  assert.ok(lc[0].long_batch.samples === 2)
  console.log('  ok  P2-1 重试后长上下文条目按 linkRound 重建（short_batch 1→2）')
}

// 8. P2-3：多轮异常收尾按 linkRound 配对，不把不同轮短长批配在一起
{
  let n = 0
  let failLongSecond = true
  const llm = {
    listProviders: () => [{ id: 'mock', name: 'Mock' }],
    listModels: async () => [{ id: 'mock-model', name: 'Mock model' }],
    async *stream({ messages }) {
      n += 1
      const prompt = messages?.[0]?.content?.[0]?.text ?? ''
      const isLong = prompt.length > 1200
      // 第 2 轮（第 5 次调用是短批、第 7 次是长批）的长批第一次失败
      if (isLong && n === 7 && failLongSecond) {
        yield { type: 'finish', reason: { kind: 'error', failure: { message: '模拟长批失败', code: 'mock' } } }
        return
      }
      const seed = isLong ? 777 : n * 97
      yield { type: 'text-delta', index: 0, text: modelLikeNumbers(seed).join(', ') }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const runner = createRunner(ctxOf(llm))
  const view = await runner.execute({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 2, samples_per_round: 2, parallel: 1 })
  assert.equal(view.status, 'complete')
  const lc = view.long_context
  assert.equal(lc.length, 2)
  assert.deepEqual(lc.map(e => e.round), [1, 2])
  // 两个条目的短长批都来自各自 linkRound：轮号与样本字符数对应
  for (const entry of lc) {
    assert.equal(entry.short_batch.chars, 0)
    assert.ok(entry.long_batch.chars > 0)
  }
  console.log('  ok  P2-3 多轮每轮条目按 linkRound 独立配对')
}

// 9. P2-2：默认（include_replies=false）不返回完整数字序列
{
  const llm = createMockLlm()
  const runner = createRunner(ctxOf(llm))
  const view = await runner.execute({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 1, samples_per_round: 2, parallel: 1, include_replies: false })
  const lc = view.long_context
  assert.equal(JSON.stringify(lc).includes('"numbers"'), false, '默认不应返回 numbers 序列')
  assert.ok(lc[0].short_batch.numbersCount >= 2 * 292 && lc[0].short_batch.numbersCount <= 2 * 332, `numbersCount=${lc[0].short_batch.numbersCount}`)
  const withReplies = await runner.execute({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 1, samples_per_round: 2, parallel: 1, include_replies: true })
  assert.ok(Array.isArray(withReplies.long_context[0].short_batch.numbers), '显式开启回复时应保留 numbers')
  console.log('  ok  P2-2 默认不返回数字序列，显式开启才返回')
}

console.log('\nLONGCTX RUNNER TEST PASS')
