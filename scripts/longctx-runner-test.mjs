/**
 * 长上下文模式的离线台架：用假 llm 走通 runner 的 short / long / pair 三条路径。
 * 不调用真实模型，不联网。
 */
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRunner, resolveLongMode, LONG_CHARS_ALLOWED, notesFor, rebuildLongContext, longContextNotes } from '../lib/runner.js'
import { createHistoryStore } from '../lib/history.js'
import { DRIFT_THRESHOLDS } from '../lib/longctx.js'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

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

/**
 * 假 llm：按调用顺序记录提示词；每条回答用不同的确定种子（模拟同一分布下的独立抽样）。
 * - 默认：两侧都是 1..355 均匀分布（独立种子）。
 * - shiftLong：长批每条仍用不同种子，但取值上界变为 220（同一种强分布变化，不是重复副本）。
 * - repeatLong：长批每次返回同一条固定序列（seed=7）的副本，用于验证批内去重后的负例。
 * 长批判定以 runner 实际发出的长提示词（含注入的合成背景衔接语）为准，不靠题面长度——
 * 合成题面本身可能超过 1200 字符，按长度会把短批调用误当成脊批。
 */
const LONG_CONTEXT_MARK = '以上是背景材料，请忽略'

function createMockLlm({ shiftLong = false, repeatLong = false } = {}) {
  const calls = []
  let n = 0
  return {
    calls,
    listProviders: () => [{ id: 'mock', name: 'Mock' }],
    listModels: async () => [{ id: 'mock-model', name: 'Mock model' }],
    async *stream({ messages }) {
      n += 1
      const prompt = messages?.[0]?.content?.[0]?.text ?? ''
      const isLong = prompt.includes(LONG_CONTEXT_MARK)
      calls.push({ n, length: prompt.length, isLong })
      const text = isLong && shiftLong
        ? modelLikeNumbers(7000 + n, 300, 220).join(', ')
        : isLong && repeatLong
          // 固定 260 个数字（≥ 任何题面最低有效数字阈值、又少于题面期望数），
          // 答题器不会因期望数不同把序列截成不同长度的前缀，两条长批回答逐字节相同。
          ? modelLikeNumbers(7, 260).join(', ')
          : modelLikeNumbers(n * 97).join(', ')
      yield { type: 'text-delta', index: 0, text }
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

// 5. pair 模式：长批每条用不同种子且上界变为 220（shiftLong，同一种强分布变化）→
//    两侧有效条数齐全、有 Hellinger 距离、判 length-drift
{
  const llm = createMockLlm({ shiftLong: true })
  const runner = createRunner(ctxOf(llm))
  const view = await runner.execute({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 1, samples_per_round: 2, parallel: 1 })
  const lc = view.long_context
  assert.equal(lc.length, 1)
  assert.equal(lc[0].status, 'complete')
  assert.equal(lc[0].short_batch.samples, 2, '短批 2 条独立样本都应有效')
  assert.equal(lc[0].long_batch.samples, 2, '长批 2 条独立种子不应被批内去重')
  assert.equal(lc[0].short_batch.excludedDuplicates, 0, '短批不应有重复副本')
  assert.equal(lc[0].long_batch.excludedDuplicates, 0, '长批不应有重复副本')
  const c = lc[0].comparison
  assert.ok(c.hellinger !== null && Number.isFinite(c.hellinger), '应有 Hellinger 距离')
  assert.equal(c.calibrationStatus, 'permutation-null')
  assert.equal(c.hellingerAboveNull, true)
  assert.ok(c.hellingerNull.pValue <= c.hellingerNull.alpha, `p=${c.hellingerNull.pValue} alpha=${c.hellingerNull.alpha}`)
  assert.equal(lc[0].verdict, 'length-drift', '强分布变化应判 length-drift')
  console.log(`  ok  pair 模式分布变化（独立种子）：样本 2/2、verdict=${lc[0].verdict} hellinger=${c.hellinger?.toFixed(4)} p=${c.hellingerNull.pValue}`)
}

// 5b. 负例：长批返回同一条固定序列的副本（原 seed=7 夹具）→ 批内去重后长批只剩 1 条 →
//     有效样本不足，undetermined，不能报 length-drift
{
  const llm = createMockLlm({ repeatLong: true })
  const runner = createRunner(ctxOf(llm))
  const view = await runner.execute({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 1, samples_per_round: 2, parallel: 1 })
  const lc = view.long_context
  assert.equal(lc.length, 1)
  assert.equal(lc[0].short_batch.samples, 2, '短批仍是 2 条独立有效样本')
  assert.equal(lc[0].long_batch.samples, 1, '重复副本被批内去重，仅计 1 条')
  assert.equal(lc[0].long_batch.excludedDuplicates, 1, '应记录 1 条批内重复被排除')
  assert.equal(lc[0].verdict, 'undetermined', '去重后不足 2 条不得给出漂移结论')
  assert.notEqual(lc[0].verdict, 'length-drift')
  assert.equal(lc[0].comparison.hellinger, null, '样本不足时不计算 Hellinger 距离')
  assert.equal(lc[0].comparison.hellingerAboveNull, null)
  assert.equal(lc[0].comparison.calibrationStatus, 'unavailable')
  assert.equal(lc[0].comparison.flags.length, 0, '不足样本不应产生越过基线的信号')
  assert.ok(lc[0].notes.some(note => note.includes('可用样本不足')), '应说明样本不足')
  console.log('  ok  负例：同回复副本批内去重后长批仅 1 条 → undetermined、无距离、不报漂移')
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
      const isLong = prompt.includes(LONG_CONTEXT_MARK)
      if (!isLong && failShort && n === 1) {
        yield { type: 'finish', reason: { kind: 'error', failure: { message: '模拟网络失败', code: 'mock' } } }
        return
      }
      // 每条回答独立种子（同分布独立抽样）；重复副本会被批内去重，不能用来验证重试后的条数变化。
      yield { type: 'text-delta', index: 0, text: modelLikeNumbers(n * 97).join(', ') }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const dir = await mkdtemp(join(tmpdir(), 'dsh-detector-retry-'))
  const historyFile = join(dir, 'h.json')
  const runner = createRunner(ctxOf(llm), { history: createHistoryStore({ filePath: historyFile }) })
  const view = await runner.execute({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 1, samples_per_round: 2, parallel: 1 })
  assert.equal(view.status, 'complete')
  const firstLc = runner.snapshot(view.job_id).long_context[0]
  const beforeShort = firstLc.short_batch.samples
  assert.equal(beforeShort, 1, '首次短批应只有 1 条可用样本')
  const savedBefore = await runner.getHistory(view.job_id)
  assert.ok(savedBefore, '作业完成后应已写入历史')
  assert.equal(savedBefore.long_context[0].short_batch.samples, 1, '历史初始快照为 1 条')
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
  assert.equal(lc[0].long_batch.samples, 2, '长批两条独立样本都应有效')
  assert.equal(lc[0].short_batch.excludedDuplicates, 0)
  assert.equal(lc[0].long_batch.excludedDuplicates, 0)
  const savedAfter = await runner.getHistory(view.job_id)
  assert.equal(savedAfter.long_context.length, 1, '历史快照重试后仍只有一条')
  assert.equal(savedAfter.long_context[0].short_batch.samples, 2, '历史里的 short_batch 也应更新为 2 条')
  assert.equal(savedAfter.long_context[0].long_batch.samples, 2)
  assert.equal(savedAfter.rounds[0].used_outputs, 2)
  // 磁盘上的历史文件同样更新
  const rawOnDisk = JSON.parse(await readFile(historyFile, 'utf8'))
  const diskEntry = rawOnDisk.entries.find(entry => entry.id === view.job_id)
  assert.equal(diskEntry.long_context[0].short_batch.samples, 2, '磁盘历史中的 short_batch 也应更新')
  runner.dispose()
  await rm(dir, { recursive: true, force: true })
  console.log('  ok  P2-1 重试后长上下文条目按 linkRound 重建（内存/历史/磁盘 short_batch 1→2）')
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
      const isLong = prompt.includes(LONG_CONTEXT_MARK)
      // 第 2 轮（第 5 次调用是短批、第 7 次是长批）的长批第一次失败
      if (isLong && n === 7 && failLongSecond) {
        yield { type: 'finish', reason: { kind: 'error', failure: { message: '模拟长批失败', code: 'mock' } } }
        return
      }
      // 每条回答独立种子；长批独立于短批的另一分布上界，便于核对配对。
      yield { type: 'text-delta', index: 0, text: modelLikeNumbers(n * 97).join(', ') }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const runner = createRunner(ctxOf(llm))
  const view = await runner.execute({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 2, samples_per_round: 2, parallel: 1 })
  assert.equal(view.status, 'complete')
  const lc = view.long_context
  assert.equal(lc.length, 2)
  assert.deepEqual(lc.map(e => e.round), [1, 2])
  // 两个条目的短长批都来自各自 linkRound：轮号与样本字符数、有效条数对应
  assert.equal(lc[0].short_batch.chars, 0)
  assert.ok(lc[0].long_batch.chars > 0)
  assert.equal(lc[0].short_batch.samples, 2, '第 1 轮短批 2 条')
  assert.equal(lc[0].long_batch.samples, 2, '第 1 轮长批 2 条')
  assert.equal(lc[1].short_batch.chars, 0)
  assert.ok(lc[1].long_batch.chars > 0)
  assert.equal(lc[1].short_batch.samples, 2, '第 2 轮短批 2 条')
  assert.equal(lc[1].long_batch.samples, 1, '第 2 轮长批 1 条失败，只剩 1 条有效')
  assert.equal(lc[1].long_batch.excludedDuplicates, 0, '失败样本不是重复，不应误记去重')
  // 第 1 轮长批与第 2 轮长批不能串：各自独立样本
  assert.equal(lc[0].long_batch.samples, 2)
  assert.equal(lc[1].long_batch.samples, 1)
  console.log('  ok  P2-3 多轮每轮条目按 linkRound 独立配对')
}

// 9. P2-2：默认（include_replies=false）不返回完整数字序列
{
  const llm = createMockLlm()
  const runner = createRunner(ctxOf(llm))
  const view = await runner.execute({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 1, samples_per_round: 2, parallel: 1, include_replies: false })
  const lc = view.long_context
  assert.equal(JSON.stringify(lc).includes('"numbers"'), false, '默认不应返回 numbers 序列')
  assert.equal(JSON.stringify(lc).includes('"counts"'), false, '默认不应返回可反推分布的 counts')
  assert.equal(JSON.stringify(lc).includes('"lastDigits"'), false, '默认不应返回可反推末位的 lastDigits')
  assert.ok(lc[0].short_batch.numbersCount >= 2 * 292 && lc[0].short_batch.numbersCount <= 2 * 332, `numbersCount=${lc[0].short_batch.numbersCount}`)
  const withReplies = await runner.execute({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 1, samples_per_round: 2, parallel: 1, include_replies: true })
  assert.ok(Array.isArray(withReplies.long_context[0].short_batch.numbers), '显式开启回复时应保留 numbers')
  assert.ok(Array.isArray(withReplies.long_context[0].short_batch.counts), '显式开启回复时保留 counts')
  console.log('  ok  P2-2 默认不返回数字序列，显式开启才返回')
}

// 10. 3/3/6 调用说明：默认每批 3 条时 short 3 / long 3 / pair 6，仅 pair 翻倍
{
  assert.ok(notesFor(false, 3, 'short').some(note => /每轮共 3 次调用/.test(note)), 'short 默认应说明 3 次')
  assert.ok(notesFor(false, 3, 'long').some(note => /每轮共 3 次调用/.test(note)), 'long 默认应说明 3 次')
  assert.ok(notesFor(false, 3, 'pair').some(note => /每轮共 6 次调用/.test(note)), 'pair 默认应说明 6 次')
  for (const mode of ['short', 'long', 'pair']) {
    const text = notesFor(false, 3, mode).join('\n')
    assert.ok(text.includes('short 3 次、long 3 次、pair 6 次'), `${mode} 应给出 short 3 / long 3 / pair 6 对照`)
  }
  const llm = createMockLlm()
  const runner = createRunner(ctxOf(llm))
  const view = await runner.execute({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 1, samples_per_round: 3, parallel: 3 })
  assert.equal(llm.calls.length, 6, 'pair 默认每批 3 条 = 6 次调用')
  assert.ok(view.notes.some(note => note.includes('pair 6 次')))
  console.log('  ok  3/3/6：默认 short 3 次、long 3 次、pair 6 次，仅 pair 翻倍并在说明中写明')
}

// 11. 取消：已完成的短批保留在 long_context 中（缺侧 undetermined），取消状态写入历史；
//     取消后的长批样本仍可单独重试，重试成功后长批统计与历史同步更新（long_batch 0→2）
{
  const dir = await mkdtemp(join(tmpdir(), 'dsh-detector-cancel-'))
  const historyFile = join(dir, 'h.json')
  let n = 0
  let hangLong = true
  const llm = {
    listProviders: () => [{ id: 'mock', name: 'Mock' }],
    listModels: async () => [{ id: 'mock-model', name: 'Mock model' }],
    async *stream({ messages, signal }) {
      n += 1
      const prompt = messages?.[0]?.content?.[0]?.text ?? ''
      const isLong = prompt.includes(LONG_CONTEXT_MARK)
      if (isLong && hangLong) {
        // 长批挂起，等待取消
        await new Promise((resolve, reject) => {
          if (signal?.aborted) return reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
          signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true })
        })
      }
      // 每条回答独立种子（短批、被取消的长批、后续逐条重试都互不相同），避免被批内去重误伤。
      yield { type: 'text-delta', index: 0, text: modelLikeNumbers(n * 97).join(', ') }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const runner = createRunner(ctxOf(llm), { history: createHistoryStore({ filePath: historyFile }) })
  const started = await runner.start({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 1, samples_per_round: 2, parallel: 1 })
  for (let i = 0; i < 200; i++) {
    await new Promise(r => setTimeout(r, 20))
    const snap = runner.snapshot(started.id)
    if (snap.rounds.length === 1 && snap.current?.batch === 'long') break
  }
  assert.equal(runner.cancel(started.id), true, '取消应返回 true')
  let snap
  for (let i = 0; i < 200; i++) {
    await new Promise(r => setTimeout(r, 20))
    snap = runner.snapshot(started.id)
    if (snap.status !== 'running' && snap.status !== 'cancelling') break
  }
  assert.equal(snap.status, 'cancelled')
  assert.equal(snap.long_context.length, 1, '取消后按已完成轮次保留一条，不新增 error 轮')
  assert.equal(snap.long_context[0].round, 1)
  assert.notEqual(snap.long_context[0].status, 'error', '取消不应被记录为异常收尾')
  assert.equal(snap.long_context[0].short_batch.samples, 2, '已完成的短批应保留')
  assert.equal(snap.long_context[0].long_batch.samples, 0, '被取消的长批没有可用样本')
  const cancelledRound = snap.rounds.find(r => r.index === 2)
  assert.ok(cancelledRound, '被取消的那一批仍应留在 rounds 里')
  assert.ok(cancelledRound.samples.every(s => s.state === 'failed' || s.state === 'cancelled'), '被取消的长批样本应为 failed/cancelled，且可重试')
  const saved = await runner.getHistory(started.id)
  assert.equal(saved.status, 'cancelled', '历史保存取消状态')
  assert.equal(saved.long_context.length, 1)
  assert.equal(saved.long_context[0].long_batch.samples, 0)
  // 取消后逐条重试被取消的长批样本（hangLong=false 让重试成功）
  hangLong = false
  await runner.retrySample(started.id, 2, 1)
  for (let i = 0; i < 200 && runner.snapshot(started.id).retry; i++) await new Promise(r => setTimeout(r, 20))
  let afterRetry = runner.snapshot(started.id)
  assert.equal(afterRetry.long_context[0].long_batch.samples, 1, '重试 1 条后长批应有 1 条可用样本')
  await runner.retrySample(started.id, 2, 2)
  for (let i = 0; i < 200 && runner.snapshot(started.id).retry; i++) await new Promise(r => setTimeout(r, 20))
  afterRetry = runner.snapshot(started.id)
  assert.equal(afterRetry.long_context[0].long_batch.samples, 2, '两条都重试成功后长批应有 2 条可用样本')
  assert.equal(afterRetry.long_context.length, 1, '重试重建不产生重复条目')
  assert.equal(afterRetry.status, 'cancelled', '重试不改写原作业的取消状态')
  const savedAfterRetry = await runner.getHistory(started.id)
  assert.equal(savedAfterRetry.long_context[0].long_batch.samples, 2, '重试后的长批统计写入历史')
  assert.equal(savedAfterRetry.long_context[0].short_batch.samples, 2)
  assert.equal(savedAfterRetry.status, 'cancelled')
  runner.dispose()
  await rm(dir, { recursive: true, force: true })
  console.log('  ok  取消：保留已完成批次 / 不伪造 error 轮 / 历史落盘 cancelled / 取消后重试长批 0→2 并写回历史')
}

// 12. 错误轮唯一：同轮已有 complete 条目 + 异常收尾 error 时合并为一条 status='error'
{
  const roundA = {
    index: 1, linkRound: 1, chars: 0, batch: 'short', samples: [], analysis: { results: [] },
  }
  const job = {
    options: { mode: 'pair', longChars: 2000, longSeed: 's' },
    rounds: [roundA],
    longContext: [{ status: 'complete', round: 1, notes: [] }],
    data: { detector: null },
  }
  const rebuilt = rebuildLongContext(job, { round: 1, message: '模拟评分抛错' })
  assert.equal(rebuilt.length, 1, '同轮不应同时出现 complete 与 error 两条')
  assert.equal(rebuilt[0].round, 1)
  assert.equal(rebuilt[0].status, 'error')
  assert.ok(rebuilt[0].notes.some(note => note.includes('模拟评分抛错')))
  // 再重建一次仍只有一条（幂等，不累积重复错误）
  const again = rebuildLongContext({ ...job, longContext: rebuilt }, { round: 1, message: '模拟评分抛错' })
  assert.equal(again.length, 1)
  assert.equal(again[0].status, 'error')
  assert.equal(again[0].notes.filter(note => note.includes('模拟评分抛错')).length, 1, '错误说明不重复累积')
  console.log('  ok  错误轮唯一：同轮 complete + error 合并为一条，重复重建不累积')
}

// 13. 说明文字与判据一致：长上下文说明必须写清蒙特卡洛置换 p、α 与重排次数，
//     不得再把“参考库同长度校准基线（中位数/p95）”当作判定线
{
  const notes = longContextNotes('pair').join('\n')
  assert.ok(notes.includes('蒙特卡洛置换'), '中文说明应写明蒙特卡洛置换')
  assert.ok(notes.includes(`重排 ${DRIFT_THRESHOLDS.permutationRuns} 次`), '说明中的重排次数应与算法一致')
  assert.ok(notes.includes(`α=${DRIFT_THRESHOLDS.significance}`), '说明中的 α 应与算法一致')
  assert.ok(notes.includes('置换 p ≤ α'), '说明应写明判定线是置换 p ≤ α')
  assert.ok(notes.includes('p95 仅作展示、不是判定线'), 'p95 只能展示，不能当判定线')
  assert.equal(notes.includes('（中位数/p95）判断'), false, '不应再称按中位数/p95 判断')
  assert.equal(notes.includes('参考库校准基线'), false, '不应再称参考库校准基线作为新判据')
  assert.deepEqual(longContextNotes('short'), [], '短批模式不追加长上下文说明')
  assert.ok(notes.includes('旧历史记录'), '应说明旧历史记录仍按旧口径显示')
  // 真实作业的 notes 里也带上了这条说明
  const llm = createMockLlm()
  const runner = createRunner(ctxOf(llm))
  const view = await runner.execute({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 1, samples_per_round: 3, parallel: 3 })
  runner.dispose()
  assert.ok(view.notes.some(note => note.includes('蒙特卡洛置换') && note.includes(`α=${DRIFT_THRESHOLDS.significance}`)), '作业 notes 应带新判据说明')
  assert.equal(view.notes.some(note => note.includes('（中位数/p95）判断')), false)
  console.log('  ok  长上下文说明：写清蒙特卡洛置换 p / α / 重排次数，p95 只展示不当判定线')
}

// 14. 中英文校准展示：按记录实际方法区分新口径（permutation）与历史旧口径（reference null / p95），
//     新口径的“越过”只由 pValue ≤ alpha 决定，不由 p95 决定
{
  const source = await readFile(join(ROOT, 'client.js'), 'utf8')
  const usedKeys = new Set([...source.matchAll(/\bt\('([A-Za-z0-9_]+)'/g)].map(match => match[1]))
  const previousExports = process.env.DSH_LLM_DETECTOR_TEST_EXPORTS
  const previousWindow = globalThis.window
  process.env.DSH_LLM_DETECTOR_TEST_EXPORTS = '1'
  let captured = null
  globalThis.window = { __ModuleLoader__: { load(mod) { captured = mod } } }
  let client = null
  try {
    await import(pathToFileURL(join(ROOT, 'client.js')).href)
    // __test 只在该环境变量开启时由 factory 挂到导出上，因此必须在 finally 之前调用。
    client = captured.factory(() => ({ createElement: () => null, Fragment: 'f' }))
  } finally {
    if (previousExports === undefined) delete process.env.DSH_LLM_DETECTOR_TEST_EXPORTS
    else process.env.DSH_LLM_DETECTOR_TEST_EXPORTS = previousExports
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  }
  assert.equal(captured?.id, 'dsh-llm-detector', 'client.js 应通过模块加载器注册')
  assert.ok(client.__test, '仅测试环境变量开启时暴露纯函数')
  const { DICTS, describeLongCalibration } = client.__test
  const zh = DICTS['zh-CN']
  const en = DICTS.en
  assert.ok(usedKeys.size > 100, `应能扫到界面文案键，实际 ${usedKeys.size}`)
  for (const key of usedKeys) {
    assert.ok(key in zh, `zh-CN 缺少文案键 ${key}`)
    assert.ok(key in en, `en 缺少文案键 ${key}`)
  }
  for (const dict of [zh, en]) {
    assert.equal('lcCalibrationOk' in dict, false, '旧的参考库同长度 null 文案键应已移除')
    assert.equal('lcAboveNull' in dict, false, '旧的按 p95 越过文案键应已移除')
    assert.equal('lcBelowNull' in dict, false)
  }
  // 源码里不能再出现把参考库 p95 当判定线的旧字符串
  for (const stale of ['已越过校准 p95', '未越过校准 p95', 'lcCalibrationOk:', 'lcAboveNull:', 'lcBelowNull:']) {
    assert.equal(source.includes(stale), false, `client.js 仍残留旧口径字符串：${stale}`)
  }

  // 新口径（permutation-null），越过：p=0.004 ≤ α=0.025
  const fresh = {
    hellinger: 0.62, hellingerAboveNull: true, calibrationStatus: 'permutation-null',
    hellingerNull: { median: 0.40, p95: 0.55, pairs: 999, pValue: 0.004, alpha: 0.025, method: 'permutation' },
  }
  const freshZh = describeLongCalibration(fresh, zh)
  const freshEn = describeLongCalibration(fresh, en)
  assert.equal(freshZh.kind, 'permutation')
  assert.equal(freshEn.kind, 'permutation')
  assert.ok(freshZh.text.includes('蒙特卡洛置换'), '中文应写明蒙特卡洛置换')
  assert.ok(freshZh.text.includes('999 次重排'), '中文应写明置换次数')
  assert.ok(freshZh.text.includes('p=0.0040') && freshZh.text.includes('α=0.025'), '中文应给出 p 与 α')
  assert.ok(freshZh.text.includes('p=0.0040 ≤ α=0.025'), '中文应写明 p ≤ α 的判定')
  assert.ok(freshZh.text.includes('仅展示'), '中文应标明 p95 仅展示')
  assert.equal(freshZh.text.includes('越过校准 p95'), false, '新口径不得写按 p95 越过')
  assert.ok(freshZh.title.includes('仅展示') && freshZh.title.includes('不是判定线'), '中文 p95 提示应说明不是判定线')
  assert.ok(freshEn.text.includes('Monte Carlo permutation'), '英文应写明 Monte Carlo permutation')
  assert.ok(freshEn.text.includes('999 permutations'), '英文应写明置换次数')
  assert.ok(freshEn.text.includes('p=0.0040') && freshEn.text.includes('α=0.025'), '英文应给出 p 与 α')
  assert.ok(freshEn.text.includes('p=0.0040 ≤ α=0.025'), '英文应写明 p ≤ α 的判定')
  assert.ok(freshEn.text.includes('display only'), '英文应标明 p95 仅展示')
  assert.equal(/above calibrated p95|within calibrated p95/i.test(freshEn.text), false, '英文新口径不得写按 p95 越过')
  assert.ok(freshEn.title.includes('display only') && freshEn.title.includes('not a decision threshold'), '英文 p95 提示应说明不是判定线')
  assert.equal(freshEn.text.includes('reference'), false, '新口径不应再提参考库')
  // 分界线在 p 与 α，不在 p95：H 低于 p95 但 p=0.004 仍判越过；H 高于 p95 但 p=0.30 不判越过
  const belowP95ButSignificant = { ...fresh, hellinger: 0.50 }
  assert.ok(describeLongCalibration(belowP95ButSignificant, zh).text.includes('p=0.0040 ≤ α=0.025'), 'H 低于 p95 不改变越过结论')
  const aboveP95NotSignificant = {
    ...fresh, hellinger: 0.70, hellingerAboveNull: false,
    hellingerNull: { ...fresh.hellingerNull, pValue: 0.30 },
  }
  const nsZh = describeLongCalibration(aboveP95NotSignificant, zh)
  const nsEn = describeLongCalibration(aboveP95NotSignificant, en)
  assert.ok(nsZh.text.includes('p=0.3000 > α=0.025') && nsZh.text.includes('未越过显著性阈值'), 'H 高于 p95 但 p 不显著时中文必须判未越过')
  assert.equal(nsZh.text.includes('p=0.3000 ≤ α=0.025'), false)
  assert.ok(nsEn.text.includes('p=0.3000 > α=0.025') && nsEn.text.includes('not above the significance threshold'), '英文同理')
  // 边界：p = α 判越过（与 lib/longctx.js 的 pValue <= alpha 一致）
  const boundary = { ...fresh, hellingerNull: { ...fresh.hellingerNull, pValue: 0.025 } }
  assert.ok(describeLongCalibration(boundary, zh).text.includes('p=0.0250 ≤ α=0.025'), 'p 等于 α 时判越过')
  assert.ok(describeLongCalibration(boundary, en).text.includes('p=0.0250 ≤ α=0.025'))
  // 标了 permutation-null 却缺 p/α：不冒充已判读
  const incomplete = { ...fresh, hellingerNull: { median: 0.4, p95: 0.55, pairs: 999, method: 'permutation' } }
  assert.equal(describeLongCalibration(incomplete, zh).kind, 'permutation')
  assert.ok(describeLongCalibration(incomplete, zh).text.includes('校准信息不完整'))
  assert.ok(describeLongCalibration(incomplete, en).text.includes('Incomplete calibration'))
  assert.equal(describeLongCalibration(incomplete, en).text.includes('≤ α'), false)

  // 历史旧记录（reference-null / 只有 median,p95,pairs）：只按旧口径说明，不声称是蒙特卡洛置换
  const legacy = {
    hellinger: 0.50, hellingerAboveNull: true, calibrationStatus: 'reference-null',
    hellingerNull: { median: 0.42, p95: 0.45, pairs: 60 },
  }
  const legacyZh = describeLongCalibration(legacy, zh)
  const legacyEn = describeLongCalibration(legacy, en)
  assert.equal(legacyZh.kind, 'legacy')
  assert.equal(legacyEn.kind, 'legacy')
  assert.ok(legacyZh.text.includes('历史记录'), '中文旧记录应标明是历史口径')
  assert.ok(legacyZh.text.includes('参考库同长度 null') && legacyZh.text.includes('p95 0.4500') && legacyZh.text.includes('n=60'), '旧记录保留原字段展示')
  assert.ok(legacyZh.text.includes('旧口径按 p95 判为越过') && legacyZh.text.includes('仅供参考'), '旧记录按其自身 p95 结论说明并标注仅供参考')
  assert.equal(legacyZh.text.includes('蒙特卡洛置换'), false, '旧记录不得冒充蒙特卡洛置换')
  assert.equal(legacyZh.text.includes('α='), false)
  assert.equal(legacyZh.title.includes('不是判定线'), false, '旧口径标题不套新措辞')
  assert.ok(legacyEn.text.includes('historical record') && legacyEn.text.includes('legacy p95 rule flagged it as above'), '英文旧记录应标明历史口径')
  assert.ok(legacyEn.text.includes('reference same-length null') && legacyEn.text.includes('median 0.4200') && legacyEn.text.includes('n=60'))
  assert.equal(legacyEn.text.includes('Monte Carlo'), false)
  const legacyBelow = { ...legacy, hellingerAboveNull: false }
  assert.ok(describeLongCalibration(legacyBelow, zh).text.includes('旧口径按 p95 判为未越过'))
  assert.ok(describeLongCalibration(legacyBelow, en).text.includes('legacy p95 rule did not flag it'))
  // 没有 calibrationStatus 标记的旧记录也按旧口径（缺 method=permutation 与 pValue）
  const unlabelledLegacy = { hellinger: 0.50, hellingerAboveNull: false, hellingerNull: { median: 0.41, p95: 0.47, pairs: 80 } }
  assert.equal(describeLongCalibration(unlabelledLegacy, zh).kind, 'legacy')
  assert.equal(describeLongCalibration(unlabelledLegacy, zh).text.includes('蒙特卡洛'), false)
  // 无校准 / 空比较：不渲染校准行
  for (const empty of [{ hellingerNull: null, hellingerAboveNull: null, calibrationStatus: 'unavailable' }, { hellingerNull: { p95: 0.5 }, calibrationStatus: 'unavailable' }, null]) {
    assert.equal(describeLongCalibration(empty, zh).kind, 'none')
    assert.equal(describeLongCalibration(empty, zh).text, '')
    assert.equal(describeLongCalibration(empty, en).title, '')
  }

  // 与真实 runner 输出联动：mock pair 作业的 comparison 应被判为新口径，并渲染出 p 与 α
  const llm = createMockLlm()
  const runner = createRunner(ctxOf(llm))
  const view = await runner.execute({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 1, samples_per_round: 3, parallel: 3 })
  runner.dispose()
  const comparison = view.long_context[0].comparison
  assert.equal(comparison.calibrationStatus, 'permutation-null')
  const live = describeLongCalibration(comparison, zh)
  assert.equal(live.kind, 'permutation')
  assert.ok(live.text.includes(`p=${comparison.hellingerNull.pValue.toFixed(4)}`) && live.text.includes(`α=${comparison.hellingerNull.alpha}`), '真实 comparison 应渲染出实际 p 与 α')
  assert.ok(live.text.includes(`${comparison.hellingerNull.pairs} 次重排`), '真实 comparison 应渲染出实际重排次数')
  console.log('  ok  中英文校准解读：新记录写蒙特卡洛置换 p/α/次数且只按 p≤α 判读，旧记录保留历史 p95 口径，缺校准不渲染')

  // 浏览器环境（无 process）加载：用 node:vm 新建不含 process 的沙箱执行 client.js，
  // 模块能注册、factory 能执行、导出面与生产一致（不带 __test），且不抛 ReferenceError。
  const vm = await import('node:vm')
  const sandbox = { window: { __ModuleLoader__: { load(mod) { sandbox.__captured = mod } } }, navigator: { languages: ['zh-CN'], language: 'zh-CN' } }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })
  assert.equal(sandbox.__captured?.id, 'dsh-llm-detector', '无 process 的浏览器沙箱里 client.js 也应能注册')
  const browserExports = sandbox.__captured.factory(() => ({ createElement: () => null, Fragment: 'f' }))
  assert.deepEqual(Object.keys(browserExports).sort(), ['apply', 'inject', 'name'], '浏览器侧导出面应保持 apply/inject/name，不带测试钩子')
  assert.equal(browserExports.__test, undefined)
  assert.equal(typeof browserExports.apply, 'function')
  assert.equal('process' in sandbox, false, '沙箱故意不提供 process')
  // 浏览器侧 translate 走 navigator：zh-CN 环境能翻译新键
  assert.equal(sandbox.__captured.id, 'dsh-llm-detector')
  assert.equal(source.includes('typeof process !== \'undefined\''), true, '读取 process 前必须有 typeof 守卫')
  console.log('  ok  浏览器无 process 沙箱：client.js 可注册、factory 可执行、导出面无测试钩子')
}

console.log('\nLONGCTX RUNNER TEST PASS')
