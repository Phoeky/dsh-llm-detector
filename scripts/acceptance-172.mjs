// Independent 1.7.2 QA: synthetic replies, production ranker + pipeline, no real providers.
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { defaultDataDir, loadData } from '../lib/data.js'
import { analyze } from '../lib/detector.js'
import { calibrateNull, compareBatches, evaluateLongContext } from '../lib/longctx.js'
import { createRunner, rebuildLongContext } from '../lib/runner.js'
import { createHistoryStore } from '../lib/history.js'

const { detector, models } = await loadData({ dir: defaultDataDir })
const EXPECTED = 300
const B = 999
const ALPHA = 0.025
const synthetic = (seed) => {
  let state = seed >>> 0
  const draw = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 2 ** 32
  }
  return (cap = 355, length = EXPECTED) => {
    const result = []
    const next = () => 1 + Math.floor(draw() * cap)
    while (result.length < length) {
      let value = next()
      for (let attempt = 0; attempt < 24 && result.length > 0 && Math.abs(value - result.at(-1)) <= 20; attempt++) {
        if (draw() < 0.1) break
        value = next()
      }
      result.push(value)
    }
    return result
  }
}
const sample = (a, state = 'complete') => ({ text: a.join(', '), state, expected_count: EXPECTED })
const score = (samples) => analyze(samples.filter(s => s.state === 'complete' || s.state === 'truncated'), detector, models, { allowPartial: true })
const evaluate = (short, long) => evaluateLongContext({ shortSamples: short, longSamples: long, shortAnalysis: score(short), longAnalysis: score(long) })

// Orthogonal observed statistic: Bhattacharyya form of Hellinger, from independently counted tokens.
function observed(short, long) {
  const histogram = a => a.reduce((h, v) => { h[v - 1]++; return h }, Array(355).fill(0))
  const x = histogram(short)
  const y = histogram(long)
  return Math.sqrt(Math.max(0, 1 - x.reduce((sum, n, i) => sum + Math.sqrt(n * y[i] / (short.length * long.length)), 0)))
}

function experiment({ seed, n, name, cap = 355, shortLength = 300, longLength = 300, duplicate = false, sameReply = false, missing = 0, warmup = false }) {
  const next = synthetic(seed)
  if (warmup) for (let i = 0; i < 3; i++) next(355, 300)
  const counts = { stable: 0, 'length-drift': 0, undetermined: 0, candidateChanged: 0, changedStable: 0, p95NotSignificant: 0 }
  for (let i = 0; i < n; i++) {
    const s = duplicate ? Array(3).fill(sample(next(355, shortLength))) : Array.from({ length: 3 }, () => sample(next(355, shortLength)))
    let l = sameReply ? s : duplicate ? Array(3).fill(sample(next(cap, longLength))) : Array.from({ length: 3 }, () => sample(next(cap, longLength)))
    if (missing) l = l.map((x, j) => j < missing ? sample([], 'truncated') : x)
    const result = evaluate(s, l)
    const c = result.comparison
    assert.ok(result.verdict in counts)
    counts[result.verdict]++
    if (c.candidateChanged) {
      counts.candidateChanged++
      assert.ok(c.hints.length > 0)
      if (result.verdict === 'stable') counts.changedStable++
    }
    if (c.hellingerNull) {
      assert.equal(c.calibrationStatus, 'permutation-null')
      assert.equal(c.hellingerNull.pairs, B)
      assert.equal(c.hellingerNull.alpha, ALPHA)
      assert.equal(c.hellingerAboveNull, c.hellingerNull.pValue <= ALPHA)
      assert.equal(result.verdict === 'length-drift', c.hellingerAboveNull)
      if (c.hellinger > c.hellingerNull.p95 && !c.hellingerAboveNull) counts.p95NotSignificant++
    } else assert.equal(result.verdict, 'undetermined')
  }
  return { name, seed, n, ...counts }
}

async function chain(dir) {
  let next = synthetic(60641)
  const options = { provider: 'qa-stub', model: 'qa-model', mode: 'pair', long_chars: 2000, rounds: 1, parallel: 1, include_replies: true }
  const history = createHistoryStore({ filePath: join(dir, 'history.json') })
  const calls = []
  let plan = []
  let sideIndex = {}
  const llm = {
    listProviders: () => [{ id: 'qa-stub', name: 'QA stub' }],
    listModels: async () => [{ id: 'qa-model', name: 'QA mock' }],
    async *stream({ messages }) {
      const prompt = messages[0].content[0].text
      const side = prompt.includes('\n\n以上是背景材料，请忽略。下面是需要你完成的任务。\n\n') ? 'long' : 'short'
      const index = sideIndex[side]++
      const item = plan[side][index]
      assert.ok(item, `${side}:${index} called without fixture`)
      calls.push(side)
      if (item.finish === 'error') {
        yield { type: 'finish', reason: { kind: 'error', failure: { message: 'intentional fake failure' } } }
        return
      }
      yield { type: 'text-delta', index: 0, text: (item.numbers || []).join(', ') + ', ' }
      yield { type: 'finish', reason: { kind: item.finish ?? 'stop' } }
    },
  }
  const runner = createRunner({ llm, get: () => undefined }, { history })
  const original = webcrypto.getRandomValues
  // Under test only: ensure expected_count 292–294 so 170 is valid; use 310–312 when wanted.
  let challengeOffset = 0
  webcrypto.getRandomValues = array => { array[0] = challengeOffset; return array }
  const spec = (length, cap = 355, finish) => ({ numbers: next(cap, length), finish })
  const run = async (name, short, long, samples, expected, expectedVerdict, offset = 18) => {
    plan = { short, long }
    sideIndex = { short: 0, long: 0 }
    calls.length = 0
    challengeOffset = offset
    const view = await runner.execute({ ...options, samples_per_round: samples })
    assert.equal(view.status, 'complete', name)
    assert.deepEqual(calls, [...short.map(() => 'short'), ...long.map(() => 'long')], name)
    const snapshot = runner.snapshot(view.job_id)
    assert.deepEqual(snapshot.rounds.map(r => r.link_round), [1, 1])
    const [s, l] = snapshot.rounds.map(r => r.samples)
    const [entry] = snapshot.long_context
    assert.equal(snapshot.long_context.length, 1)
    const actual = [entry.short_batch, entry.long_batch].map(b => [b.samples, b.numbers.length])
    if (expected) assert.deepEqual(actual, expected)
    else expected = actual
    if (expectedVerdict) assert.equal(entry.verdict, expectedVerdict, name)
    const direct = evaluateLongContext({ shortSamples: s, longSamples: l.map(x => ({ ...x, chars: 2000 })), shortAnalysis: score(s), longAnalysis: score(l) })
    assert.deepEqual(entry.comparison, direct.comparison, name)
    if (entry.comparison.hellingerNull) {
      const pooled = calibrateNull(entry.short_batch, entry.long_batch)
      assert.deepEqual(pooled.pooled, { short: expected[0][1], long: expected[1][1] })
      assert.equal(entry.comparison.hellingerNull.pValue, pooled.pValue)
      assert.ok(Math.abs(entry.comparison.hellinger - observed(entry.short_batch.numbers, entry.long_batch.numbers)) < 1e-12)
      if (expected[0][0] === 2 && expected[1][0] === 3) {
        const trimmed = evaluateLongContext({ shortSamples: s, longSamples: l.slice(0, 2), shortAnalysis: score(s), longAnalysis: score(l.slice(0, 2)) })
        assert.notEqual(entry.comparison.hellinger, trimmed.comparison.hellinger, 'third long reply discarded')
        assert.notEqual(entry.comparison.hellingerNull.p95, trimmed.comparison.hellingerNull.p95, 'third reply did not affect calibration null')
      } else if (expected[0][0] === expected[1][0] && expected[0][1] !== expected[1][1]) {
        const trimmed = evaluateLongContext({ shortSamples: s, longSamples: l.map(x => ({ ...x, text: x.text.split(',').slice(0, 170).join(',') })), shortAnalysis: score(s), longAnalysis: score(l) })
        assert.notEqual(entry.comparison.hellingerNull.p95, trimmed.comparison.hellingerNull.p95, 'equal-count clipping did not affect null')
      }
    }
    console.log(JSON.stringify({ name, actual, sampleLengths: [entry.short_batch.sampleLengths, entry.long_batch.sampleLengths], verdict: entry.verdict, H: entry.comparison.hellinger, null: entry.comparison.hellingerNull }))
    return { entry, rounds: snapshot.rounds }
  }
  try {
    {
      // Same source each side, one distinct response per side, cloned over three different prompt lengths.
      const short = spec(320)
      const long = spec(320)
      const { entry, rounds } = await run('runner: 320-number identical raw reply per batch, prompt lengths 310/311/312', Array(3).fill(short), Array(3).fill(long), 3, [[1, 312], [1, 312]], 'undetermined')
      assert.deepEqual(rounds.map(r => r.samples.map(s => s.completion)), Array.from({ length: 2 }, () => Array(3).fill('capped')))
      assert.deepEqual(rounds.map(r => r.samples.map(s => s.expected_count)), [[310, 311, 312], [310, 311, 312]])
      assert.deepEqual([entry.short_batch.excludedDuplicates, entry.long_batch.excludedDuplicates], [2, 2])
      assert.equal(entry.comparison.hellingerNull, null)
      console.log('runner capped duplicates: two excluded per side; longest retained')
      if (process.argv.includes('--capped-duplicates')) return
    }
    const nextAfterCap = synthetic(60641)
    // Keep the other fixed-seed runner observations identical to the pre-fix baseline.
    next = nextAfterCap
    await run('runner 2 vs 3, short failed', [spec(300), spec(300), spec(0, 355, 'error')], [spec(300), spec(300), spec(300)], 3, [[2, 600], [3, 900]], 'stable')
    await run('runner 3×170 vs 3×300', [spec(170), spec(170), spec(170)], [spec(300), spec(300), spec(300)], 3, [[3, 510], [3, 879]], 'stable', 0)
    // Exact 300 on the long side: challenge lengths 307–309 remain <= 309, so 170 meets ceil(0.55 × expected).
    await run('runner exact 3×170 vs 3×300', [spec(170), spec(170), spec(170)], [spec(300), spec(300), spec(300)], 3, [[3, 510], [3, 900]], 'stable', 15)
    const noNumbers = () => spec(0, 355, 'length')
    await run('runner empty truncation → missing samples', [spec(300), noNumbers(), noNumbers()], [spec(300), spec(300), spec(300)], 3, [[1, 300], [3, 900]], 'undetermined')
    await run('runner retained long truncation → strong drift', [spec(300), spec(300), spec(300)], [spec(220, 220, 'length'), spec(220, 220, 'length'), noNumbers()], 3, [[3, 900], [2, 440]], 'length-drift')
    await run('runner periodic 1/355 excluded', [spec(300), spec(300), spec(300)], Array.from({ length: 3 }, () => ({ numbers: Array.from({ length: 300 }, (_, i) => i % 2 ? 355 : 1) })), 3, [[3, 900], [0, 0]], 'undetermined')
    for (const [mode, count] of [['short', 3], ['long', 3], ['pair', 6]]) {
      calls.length = 0
      sideIndex = { short: 0, long: 0 }
      plan = { short: Array.from({ length: 3 }, () => spec(300)), long: Array.from({ length: 3 }, () => spec(300)) }
      const v = await runner.execute({ ...options, mode })
      assert.equal(v.status, 'complete')
      assert.equal(calls.length, count)
      assert.ok(v.notes.some(note => note.includes(`每轮共 ${count} 次调用`)))
    }
    console.log('runner default short/long/pair: 3/3/6')
  } finally {
    webcrypto.getRandomValues = original
    runner.dispose()
  }
}

function edgeCases() {
  const next = synthetic(1618033)
  const s = Array.from({ length: 3 }, () => sample(next()))
  const l = Array.from({ length: 3 }, () => sample(next(120)))
  const evaluated = evaluate(s, l)
  const noCal = compareBatches({ shortBatch: evaluated.short_batch, longBatch: evaluated.long_batch, shortAnalysis: score(s), longAnalysis: score(l) })
  assert.ok(noCal.hellinger > 0.4)
  assert.equal(noCal.candidateChanged, true)
  assert.equal(noCal.verdict, 'undetermined')
  assert.equal(noCal.calibrationStatus, 'unavailable')
  assert.deepEqual(noCal.flags, [])
  const repeated = Array.from({ length: 300 }, () => 7)
  const constant = evaluate(s, Array.from({ length: 3 }, () => sample(repeated)))
  assert.equal(constant.verdict, 'undetermined')
  const peers = [sample(next()), sample(next())]
  const mixed = evaluate(s, [sample(repeated), ...peers])
  const ablated = evaluate(s, peers)
  assert.equal(mixed.long_batch.excludedDegenerate, 1)
  assert.deepEqual(mixed.long_batch.numbers, ablated.long_batch.numbers)
  assert.deepEqual(mixed.comparison.hellingerNull, ablated.comparison.hellingerNull)
  assert.equal(mixed.comparison.hellinger, ablated.comparison.hellinger)
  assert.equal(mixed.verdict, 'stable')
  assert.equal(mixed.verdict, ablated.verdict)
  // Shared prefix is not sufficient to merge two genuinely diverging answers.
  const stem = next(355, 170)
  const left = sample([...stem, ...next(355, 130)])
  const right = sample([...stem, ...next(355, 150)])
  const branched = evaluate(s, [left, sample(stem), right])
  assert.equal(branched.long_batch.samples, 2)
  assert.equal(branched.long_batch.excludedDuplicates, 1)
  assert.deepEqual(branched.long_batch.sampleLengths, [300, 320])
  const first = { index: 1, linkRound: 1, chars: 0, samples: s, analysis: score(s) }
  const second = { index: 2, linkRound: 1, chars: 2000, samples: l, analysis: score(l) }
  const third = { index: 3, linkRound: 2, chars: 0, samples: s, analysis: score(s) }
  const job = { options: { mode: 'pair', longChars: 2000 }, rounds: [first, second, third], longContext: [{ status: 'error', round: 2, notes: ['same failure'] }] }
  const rows = rebuildLongContext(job, { round: 2, message: 'same failure' })
  assert.deepEqual(rows.map(r => [r.round, r.status]), [[1, 'complete'], [2, 'error']])
  assert.equal(rows[1].long_batch, null)
  assert.deepEqual(rows[1].notes, ['same failure'])
  assert.deepEqual(rebuildLongContext({ ...job, longContext: rows }), rows)
  const signature = x => ({ verdict: x.verdict, samples: x.long_batch.samples, modelLike: x.long_batch.modelLike, p: x.comparison.hellingerNull?.pValue, H: x.comparison.hellinger })
  console.log(JSON.stringify({ name: 'edge: null/pure-constant/error-round gates, plus mixed-constant ablation', mixedConstant: signature(mixed), noConstant: signature(ablated) }))
}

if (!isMainThread) {
  for (const spec of workerData) parentPort.postMessage(experiment(spec))
} else {
  const groups = [
    [{ name: 'baseline same source', seed: 97, n: 1000, warmup: true }],
    [{ name: 'holdout same source', seed: 739391, n: 1000 }],
    [300, 220, 120].map(cap => ({ name: `holdout max value ${cap}`, seed: 318269, n: 100, cap })),
    [
      { name: 'holdout unequal 170 vs 300, same source', seed: 613167, n: 100, shortLength: 170 },
      { name: 'holdout 3 vs 2, same source, empty truncation', seed: 277891, n: 100, missing: 1 },
      { name: 'holdout 3 vs 1, same source, empty truncation', seed: 277891, n: 100, missing: 2 },
    ],
    [
      { name: 'same reply copied ×3 on both sides', seed: 937003, n: 40, duplicate: true, sameReply: true },
      { name: 'independent replies from same source, each copied ×3', seed: 937003, n: 100, duplicate: true },
    ],
  ]
  const dir = await mkdtemp(join(tmpdir(), 'llm-detector-qa172-'))
  // Override only this process; do not access or mutate a live bank/profile.
  process.env.DSH_LLM_DETECTOR_BANK_DIR = join(dir, 'no-synced-bank')
  const checks = []
  const onlyCapped = process.argv.includes('--capped-duplicates')
  if (!onlyCapped && !process.argv.includes('--chain-only')) {
    for (const group of groups) checks.push(new Promise((resolve, reject) => {
      const results = []
      const w = new Worker(new URL(import.meta.url), { workerData: group })
      w.on('message', result => { console.log(JSON.stringify(result)); results.push(result) })
      w.once('error', reject)
      w.once('exit', code => code === 0 ? resolve(results) : reject(new Error(`worker exit ${code}`)))
    }))
  }
  const local = Promise.resolve().then(async () => { if (!onlyCapped) edgeCases(); await chain(dir) })
  const outcomes = await Promise.allSettled([local, ...checks])
  await rm(dir, { recursive: true, force: true })
  for (const item of outcomes) if (item.status === 'rejected') { console.error(item.reason); process.exitCode = 1 }
  for (const { value: rows, status } of outcomes.slice(1)) {
    if (status !== 'fulfilled') continue
    for (const row of rows) {
      const drift = row['length-drift'] / row.n
      const decidable = 1 - row.undetermined / row.n
      if (row.name.endsWith('same source') || row.name.includes('3 vs 2,')) {
        assert.ok(drift < 0.05 && decidable >= 0.9, `${row.name}: drift=${drift}, decidable=${decidable}`)
      } else if (row.name.endsWith('220') || row.name.endsWith('120')) {
        assert.ok(drift >= 0.9, `${row.name}: detection=${drift}`)
      } else if (row.name.includes('3 vs 1,')) {
        assert.equal(row.undetermined, row.n)
      }
    }
  }
  const replicated = outcomes.slice(1).flatMap(x => x.status === 'fulfilled' ? x.value : []).filter(row => row.name.includes('copied ×3'))
  for (const row of replicated) {
    if (row.undetermined !== row.n) {
      console.error(`PSEUDOREPLICATION GATE FAILED: ${row.name} undetermined=${row.undetermined}/${row.n}, drift=${row['length-drift']}/${row.n}`)
      process.exitCode = 1
    }
  }
  if (!process.exitCode) console.log('ACCEPTANCE 172 PASS')
}
