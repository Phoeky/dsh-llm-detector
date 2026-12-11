/**
 * 通过 DSH 的 `ctx.llm` 服务采集一条回答，并按数字指纹评分。
 *
 * 与 lm-detector 的在线检测保持同一取样语义：流式接收，收到要求数量的完整
 * 整数即停止（宽松截断）；有效数字不足、拒答或未正常结束的样本被拒绝。
 */
import { performance } from 'node:perf_hooks'
import { parseNumbers } from './fingerprint.js'
import { analyze } from './detector.js'

/** 单条请求的总时限。 */
const SAMPLE_TIMEOUT_MS = 240_000
/**
 * 收满要求的整数后，为接住紧随其后的 usage/finish 报告再等待的时间。
 * 直接 abort 会把 usage 一起丢掉，速率就永远拿不到；等太久又拖慢整轮。
 */
const USAGE_GRACE_MS = 1000
/** 每条回答的输出上限。推理模型的思考 token 也计入这里，留足余量。 */
export const SAMPLE_MAX_TOKENS = 8192

const minimumNumbers = (expected) => Math.max(80, Math.ceil(expected * 0.55))

/**
 * 把一次 `llm.stream` 调用收成纯文本。
 *
 * @param {object} params
 * @param {any} params.llm DSH 的 llm 服务
 * @param {string} params.provider
 * @param {string} params.model
 * @param {string} params.prompt
 * @param {number} params.expectedCount 挑战要求的整数个数
 * @param {AbortSignal} [params.signal]
 * @param {string} [params.reasoningEffort]
 * @param {number} [params.maxTokens]
 * @param {(text:string)=>void} [params.onText]
 * @returns {Promise<{text:string, capped:boolean, state:'complete'|'truncated', finish:any, usage:any, note?:string}>}
 */
export async function sampleOnce({ llm, provider, model, prompt, expectedCount, signal, reasoningEffort, maxTokens = SAMPLE_MAX_TOKENS, onText, usageGraceMs = USAGE_GRACE_MS }) {
  const controller = new AbortController()
  const timeout = AbortSignal.timeout(SAMPLE_TIMEOUT_MS)
  const combined = signal
    ? AbortSignal.any([signal, timeout, controller.signal])
    : AbortSignal.any([timeout, controller.signal])

  let text = ''
  let finish
  let usage
  let capped = false
  const requestStartedAt = performance.now()
  let cappedAt = 0
  let cappedElapsedMs = 0
  let usageElapsedMs = 0
  let graceTimer = null
  let error
  const stop = () => {
    if (graceTimer) { clearTimeout(graceTimer); graceTimer = null }
    if (!controller.signal.aborted) controller.abort()
  }

  try {
    for await (const chunk of llm.stream({
      provider,
      model,
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
      ...(reasoningEffort ? { reasoningEffort } : {}),
      maxTokens,
      signal: combined,
    })) {
      if (chunk.type === 'text-delta') {
        text += chunk.text
        onText?.(text)
        if (!capped) {
          // 末尾的数字可能还没写完（例如 3 会变成 355），只统计完整整数。
          const numbers = parseNumbers(text.replace(/\d+$/, ''))
          if (numbers.length >= expectedCount) {
            capped = true
            cappedAt = numbers.length
            cappedElapsedMs = Math.max(0, performance.now() - requestStartedAt)
            // 立刻 abort 会把紧随其后的 usage 报告一起丢掉，速率就永远拿不到：
            // 留一个很短的窗口接住 usage/finish，超时再取消。
            if (usageGraceMs > 0) graceTimer = setTimeout(stop, usageGraceMs)
            else stop()
            graceTimer.unref?.()
          }
        }
      } else if (chunk.type === 'usage') {
        usage = chunk.usage
        usageElapsedMs = Math.max(0, performance.now() - requestStartedAt)
        // 截断后已经拿到 usage：需要的都齐了，不必再等。
        if (capped) stop()
      } else if (chunk.type === 'finish') {
        finish = chunk.reason
      }
    }
  } catch (cause) {
    if (capped) {
      // 截断后的取消是预期行为；宽限窗口内没等到 usage 也照常采用这条样本。
    } else if (signal?.aborted) {
      error = '检测已取消'
    } else if (timeout.aborted) {
      error = `请求超时（${SAMPLE_TIMEOUT_MS / 1000} 秒）`
    } else if (cause?.name === 'AbortError') {
      error = '请求被中断'
    } else {
      error = cause instanceof Error ? cause.message : String(cause)
    }
  }

  if (graceTimer) { clearTimeout(graceTimer); graceTimer = null }

  // This measures the complete llm.stream call from just before invocation through
  // completion/early stop, including provider and network wait—not token decode speed.
  // 截断样本以“收满要求整数”的时刻为准：之后的宽限等待不是生成耗时。
  const requestElapsedMs = capped
    // 宽限窗口内收到的 usage 包含截断后继续生成的 token，分母也要算到 usage 到达的时刻，
    // 否则分子大、分母小，速率偏高。没拿到 usage 时速率本就不可用。
    ? (usage ? Math.max(cappedElapsedMs, usageElapsedMs) : cappedElapsedMs)
    : Math.max(0, performance.now() - requestStartedAt)
  const outputTokens = Number.isFinite(usage?.outputTokens) && usage.outputTokens > 0
    ? usage.outputTokens
    : null
  const metrics = {
    requestElapsedMs,
    outputTokens,
    tokensPerSecond: outputTokens !== null && requestElapsedMs > 0
      ? outputTokens / (requestElapsedMs / 1000)
      : null,
  }

  if (capped) {
    const numbers = parseNumbers(text)
    return {
      ...metrics,
      text: numbers.slice(0, expectedCount).join(', '),
      capped: true,
      state: 'complete',
      completion: 'capped',
      finish,
      usage,
      note: `收到 ${cappedAt} 个有效整数后停止（要求 ${expectedCount}）`,
    }
  }
  const throwWithMetrics = (message) => {
    const cause = new Error(message)
    Object.assign(cause, metrics)
    throw cause
  }
  if (error) throwWithMetrics(error)
  if (finish?.kind === 'error') throwWithMetrics(finish.failure?.message || '上游返回错误')
  if (finish?.kind === 'aborted') throwWithMetrics('上游中止了请求')
  if (finish?.kind !== 'stop') {
    return {
      ...metrics,
      text,
      capped: false,
      state: 'truncated',
      completion: 'abnormal',
      finish,
      usage,
      note: `输出未正常结束：${finish?.kind ?? '未知'}；该样本只参与排名，不用于校准置信度`,
    }
  }
  const count = parseNumbers(text).length
  if (count < minimumNumbers(expectedCount)) {
    throwWithMetrics(`有效数字不足：${count}，至少需要 ${minimumNumbers(expectedCount)}`)
  }
  return { ...metrics, text, capped: false, state: 'complete', completion: 'complete', finish, usage }
}

/**
 * 跑一轮：并发/串行采样 `challenges`，再评分。
 *
 * @param {object} params
 * @param {any} params.llm
 * @param {string} params.provider
 * @param {string} params.model
 * @param {{id:string,expected_count:number,prompt:string}[]} params.challenges
 * @param {AbortSignal} [params.signal]
 * @param {string} [params.reasoningEffort]
 * @param {number} [params.parallel]
 * @param {boolean} [params.includeReplies]
 * @param {(round:any)=>void} [params.onStart] 采样开始前拿到这一轮的样本对象
 * @param {(sample:any, index:number)=>void} [params.onSample]
 * @param {()=>Promise<void>} [params.beforeScore] 评分前等待（例如进行中的单样本重试）
 * @param {(round:any)=>void} [params.onRound]
 * @returns {Promise<any>}
 */
export async function runRound({ llm, provider, model, challenges, signal, reasoningEffort, parallel = 1, includeReplies = false, onStart, onSample, beforeScore, onRound, detector, models }) {
  const startedAt = Date.now()
  const samples = challenges.map(challenge => ({
    challenge,
    state: 'queued',
    text: '',
    count: 0,
    expectedCount: challenge.expected_count,
  }))
  const round = { index: null, samples, analysis: null, startedAt, finishedAt: null }
  // 采样前就把轮次交出去：失败的样本不必等整轮结束就能单独重试。
  onStart?.(round)
  const emit = (sample, index) => {
    if (!onSample) return
    onSample({ ...sample, ...(includeReplies ? {} : { text: undefined }) }, index)
  }
  const run = async (index) => {
    const sample = samples[index]
    if (signal?.aborted) {
      sample.state = 'cancelled'
      sample.error = '已取消'
      emit(sample, index)
      return
    }
    sample.state = 'requesting'
    sample.startedAt = Date.now()
    emit(sample, index)
    let lastEmit = 0
    try {
      const result = await sampleOnce({
        llm,
        provider,
        model,
        prompt: challenges[index].prompt,
        expectedCount: challenges[index].expected_count,
        reasoningEffort,
        signal,
        onText: (text) => {
          sample.state = 'streaming'
          sample.text = text
          sample.count = parseNumbers(text.replace(/\d+$/, '')).length
          const now = Date.now()
          if (now - lastEmit > 150) {
            lastEmit = now
            emit(sample, index)
          }
        },
      })
      sample.text = result.text
      sample.count = parseNumbers(result.text).length
      sample.state = result.state
      sample.completion = result.completion ?? (result.state === 'complete' ? 'complete' : 'abnormal')
      sample.finish = result.finish
      sample.usage = result.usage
      sample.outputTokens = result.outputTokens
      sample.requestElapsedMs = result.requestElapsedMs
      sample.tokensPerSecond = result.tokensPerSecond
      if (result.note) sample.note = result.note
    } catch (cause) {
      sample.state = 'failed'
      sample.error = cause instanceof Error ? cause.message : String(cause)
      sample.outputTokens = Number.isFinite(cause?.outputTokens) ? cause.outputTokens : null
      sample.requestElapsedMs = Number.isFinite(cause?.requestElapsedMs) ? cause.requestElapsedMs : null
      sample.tokensPerSecond = Number.isFinite(cause?.tokensPerSecond) ? cause.tokensPerSecond : null
    }
    sample.finishedAt = Date.now()
    emit(sample, index)
  }

  let next = 0
  const worker = async () => {
    while (!signal?.aborted && next < samples.length) {
      const index = next++
      await run(index)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(parallel, samples.length)) }, worker))

  // 进行中的单样本重试可能还没落地：等它完成再评分，否则会漏掉刚补到的证据。
  if (beforeScore) await beforeScore()

  const outputs = samples.map(sample =>
    (sample.state === 'complete' || sample.state === 'truncated')
      ? { text: sample.text, expected_count: sample.expectedCount }
      : { text: '', expected_count: sample.expectedCount })
  const analysis = analyze(outputs, detector, models, { allowPartial: true })
  round.analysis = analysis
  round.finishedAt = Date.now()
  onRound?.(round)
  return round
}