/**
 * Offline tok/s backend regression test. Uses a fake LLM only; no provider calls.
 * Run with: node scripts/throughput-test.mjs
 */
import assert from 'node:assert/strict'
import { sampleOnce } from '../lib/detect.js'
import { createHistoryStore } from '../lib/history.js'
import { createRunner, roundSummary } from '../lib/runner.js'

const response = Array.from({ length: 300 }, (_, i) => 1 + (i * 71 % 355)).join(', ')
const makeLlm = ({ usage, failure } = {}) => ({
  listProviders: () => [{ id: 'mock', name: 'Mock' }],
  listModels: async () => [{ id: 'mock-model', name: 'Mock model' }],
  async *stream() {
    await new Promise(resolve => setTimeout(resolve, 30))
    yield { type: 'text-delta', text: response }
    if (usage) yield { type: 'usage', usage }
    if (failure) throw new Error(failure)
    yield { type: 'finish', reason: { kind: 'stop' } }
  },
})

// The normal path: the sample caps as soon as the required integers arrive, so
// usage/finish only follow after the cap. Aborting at the cap would drop them.
const abortable = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms)
  signal?.addEventListener('abort', () => {
    clearTimeout(timer)
    reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
  }, { once: true })
})
// A trailing separator keeps the last integer complete, so the cap triggers.
const cappedText = `${response}, `
const lateUsage = {
  async *stream({ signal }) {
    await abortable(30, signal)
    yield { type: 'text-delta', text: cappedText }
    await abortable(60, signal)
    yield { type: 'usage', usage: { inputTokens: 7, outputTokens: 240 } }
    await abortable(30, signal)
    yield { type: 'finish', reason: { kind: 'stop' } }
  },
}
const capped = await sampleOnce({
  llm: lateUsage, provider: 'mock', model: 'mock-model', prompt: 'offline test', expectedCount: 300,
})
assert.equal(capped.state, 'complete')
assert.equal(capped.completion, 'capped')
assert.equal(capped.outputTokens, 240, 'usage arriving after the cap must still be kept')
// usage arriving in the grace window counts tokens generated after the cap, so the
// denominator must run until usage arrives (~90ms), not stop at the cap (~30ms).
assert.ok(capped.requestElapsedMs >= 80, `elapsed should run until usage arrives, got ${capped.requestElapsedMs}`)
assert.equal(capped.tokensPerSecond, 240 / (capped.requestElapsedMs / 1000))

// A provider that never reports usage must not stall the round past the grace window.
const noUsage = {
  async *stream({ signal }) {
    yield { type: 'text-delta', text: cappedText }
    await abortable(5000, signal)
  },
}
const noUsageStartedAt = Date.now()
const cappedNoUsage = await sampleOnce({
  llm: noUsage, provider: 'mock', model: 'mock-model', prompt: 'offline test', expectedCount: 300,
})
assert.ok(Date.now() - noUsageStartedAt < 3000, 'the grace window must end the request')
assert.equal(cappedNoUsage.outputTokens, null)
assert.equal(cappedNoUsage.tokensPerSecond, null)

// usageGraceMs: 0 aborts at the cap, so no extra output is generated or billed.
const noGraceStartedAt = Date.now()
const noGrace = await sampleOnce({
  llm: lateUsage, provider: 'mock', model: 'mock-model', prompt: 'offline test', expectedCount: 300, usageGraceMs: 0,
})
assert.equal(noGrace.state, 'complete')
assert.equal(noGrace.outputTokens, null)
assert.ok(Date.now() - noGraceStartedAt < 80, 'no grace window should abort at the cap')

// A zero-token usage report is not a real rate.
const zeroUsage = await sampleOnce({
  llm: makeLlm({ usage: { inputTokens: 5, outputTokens: 0 } }),
  provider: 'mock', model: 'mock-model', prompt: 'offline test', expectedCount: 300,
})
assert.equal(zeroUsage.outputTokens, null)
assert.equal(zeroUsage.tokensPerSecond, null)

const sample = await sampleOnce({
  llm: makeLlm({ usage: { inputTokens: 5, outputTokens: 120 } }),
  provider: 'mock', model: 'mock-model', prompt: 'offline test', expectedCount: 300,
})
assert.equal(sample.outputTokens, 120)
assert.ok(sample.requestElapsedMs >= 20, 'elapsed should include provider wait')
assert.equal(sample.tokensPerSecond, 120 / (sample.requestElapsedMs / 1000))

const unavailable = await sampleOnce({
  llm: makeLlm(), provider: 'mock', model: 'mock-model', prompt: 'offline test', expectedCount: 300,
})
assert.equal(unavailable.outputTokens, null)
assert.equal(unavailable.tokensPerSecond, null)

const earlyFailure = await sampleOnce({
  llm: makeLlm({ usage: { outputTokens: 9 }, failure: 'stream broke' }),
  provider: 'mock', model: 'mock-model', prompt: 'offline test', expectedCount: 300,
}).then(() => null, error => error)
assert.equal(earlyFailure.message, 'stream broke')
assert.equal(earlyFailure.outputTokens, 9, 'usage received before an early stop should be retained')
assert.ok(earlyFailure.requestElapsedMs >= 20)
assert.equal(earlyFailure.tokensPerSecond, 9 / (earlyFailure.requestElapsedMs / 1000))

const failedEarly = await sampleOnce({
  llm: makeLlm({ failure: 'no usage arrived' }),
  provider: 'mock', model: 'mock-model', prompt: 'offline test', expectedCount: 300,
}).then(() => null, error => error)
assert.equal(failedEarly.outputTokens, null)
assert.equal(failedEarly.tokensPerSecond, null)

let call = 0
const llm = {
  ...makeLlm(),
  async *stream() {
    call++
    await new Promise(resolve => setTimeout(resolve, 20))
    yield { type: 'text-delta', text: response }
    if (call !== 2) yield { type: 'usage', usage: { inputTokens: 2, outputTokens: call * 100 } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  },
}
const historyStore = createHistoryStore({ persist: false })
const runner = createRunner({ llm, get: () => undefined }, { history: historyStore })
const completed = await runner.execute({ provider: 'mock', model: 'mock-model', rounds: 1, samples_per_round: 3, parallel: 1 })
const round = runner.snapshot(completed.job_id).rounds[0]
assert.equal(round.samples[0].output_tokens, 100)
assert.equal(round.samples[0].tokens_per_second, 100 / (round.samples[0].request_elapsed_ms / 1000))
assert.equal(round.samples[1].output_tokens, null)
assert.equal(round.samples[1].tokens_per_second, null)
assert.equal(round.tokens_per_second, (100 + 300) / ((round.samples[0].request_elapsed_ms + round.samples[2].request_elapsed_ms) / 1000))
assert.equal(round.throughput_samples, 2)
const summary = runner.snapshot(completed.job_id).summary
assert.equal(summary.tokens_per_second, round.tokens_per_second)
assert.equal(summary.throughput_samples, 2)

// Full persisted snapshots retain metrics; legacy records with no samples are safe.
const saved = await historyStore.get(completed.job_id)
assert.equal(saved.rounds[0].samples[0].output_tokens, 100)
assert.equal(saved.rounds[0].samples[1].output_tokens, null)
assert.equal(saved.summary.throughput_samples, 2)
const legacyRound = roundSummary({ index: 1, samples: [{ challenge: { id: 'legacy' }, state: 'complete', expectedCount: 300 }], analysis: { used_outputs: 0, diagnostics: [], results: [] } })
assert.equal(legacyRound.samples[0].tokens_per_second, null)
assert.equal(legacyRound.tokens_per_second, null)
assert.equal(legacyRound.throughput_samples, 0)
runner.dispose()
console.log('THROUGHPUT TEST PASS')

// Failed samples carrying usage must not skew aggregates.
const failed = roundSummary({
  index: 1,
  analysis: { prediction: '', used_outputs: 1, results: [], diagnostics: [], sequence: null },
  samples: [
    { state: 'complete', outputTokens: 100, requestElapsedMs: 1000, challenge: {} },
    { state: 'failed', outputTokens: 900, requestElapsedMs: 1000, challenge: {} },
  ],
})
assert.equal(failed.tokens_per_second, 100)
assert.equal(failed.throughput_samples, 1)
console.log('THROUGHPUT FIX TEST PASS')
