/**
 * 经 DSH `connection.fetch` 注册的认证 HTTP 路由，供左侧边的检测页面使用。
 *
 * 鉴权：全部路由通过 `ctx.connection.fetch.register` 挂载在 DSH 的 `/api` 认证通道下，
 * 自动受 Host / Origin / Sec-Fetch-Site 与浏览器会话 Cookie 校验保护；
 * 同时每次启动生成随机令牌，通过 `/bootstrap` 下发给页面，写操作必须回传。
 * 模型地址与密钥不会出现在任何响应里。
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { applyProxyMode, save, status as proxyStatus, systemStatus, testProxy } from './proxy.js'
import { dataInfo, loadModels } from './data.js'
import { syncBank } from './bank-sync.js'

const BASE = '/api/llm-detector'
const ADMIN_HEADER = 'x-llm-detector-token'
const MAX_BODY_BYTES = 64_000

const json = (status, value) => new Response(JSON.stringify(value), {
  status,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  },
})

const readBody = async (request) => {
  const declared = request.headers.get('content-length')
  if (declared !== null && Number(declared) > MAX_BODY_BYTES) {
    throw new Error('请求体过大')
  }
  const text = await request.text()
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
    throw new Error('请求体过大')
  }
  if (!text.trim()) return {}
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('请求体不是有效 JSON')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('请求体必须是 JSON 对象')
  }
  return parsed
}

export function registerRoutes(ctx, runner, qualityRunner) {
  const token = randomBytes(24).toString('hex')
  const tokenBuf = Buffer.from(token, 'utf8')

  const hasValidToken = (request) => {
    const actual = request.headers.get(ADMIN_HEADER)
    if (typeof actual !== 'string') return false
    const actualBuf = Buffer.from(actual, 'utf8')
    return actualBuf.length === tokenBuf.length && timingSafeEqual(actualBuf, tokenBuf)
  }

  const register = (path, methods, handler) => {
    ctx.effect(() => ctx.connection.fetch.register({
      path: BASE + path,
      methods,
      requestBody: 'buffered',
      fetch: handler,
    }), `dsh-llm-detector: ${path}`)
  }

  register('/bootstrap', ['GET'], async () => {
    try {
      const providers = await runner.listProviders()
      let reference = null
      let referenceError = ''
      try { reference = await runner.reference() } catch (error) {
        referenceError = error instanceof Error ? error.message : String(error)
      }
      let proxy = null
      try { proxy = { ...proxyStatus(), system: await systemStatus() } } catch { proxy = null }
      let history = { items: [], total: 0, allTotal: 0 }
      try { history = await runner.listHistory({ limit: 100 }) } catch { history = { items: [], total: 0, allTotal: 0 } }
      return json(200, {
        token,
        providers: providers.providers,
        default: runner.defaultSelection(),
        reference,
        referenceError,
        proxy,
        history,
        running: runner.running ? runner.snapshot()?.id : null,
        qualityRunning: qualityRunner?.running ? qualityRunner.snapshot()?.id : null,
      })
    } catch (error) {
      return json(500, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  register('/reference', ['GET'], async () => {
    try {
      const reference = await runner.reference()
      return json(200, { reference, referenceError: '' })
    } catch (error) {
      return json(200, {
        reference: null,
        referenceError: error instanceof Error ? error.message : String(error),
      })
    }
  })

  register('/bank', ['GET'], async () => {
    try {
      const { builtAt, models } = await loadModels()
      const info = await dataInfo()
      return json(200, {
        built_at: builtAt,
        models: models.map(({ id, display_name, family, family_name, response_count }) => ({
          id, display_name, family, family_name, response_count,
        })),
        source: info.source,
        synced_at: info.syncedAt,
        upstream_built_at: info.upstreamBuiltAt,
      })
    } catch (error) {
      return json(500, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  register('/bank/update', ['POST'], async (request) => {
    if (!hasValidToken(request)) return json(403, { error: '缺少或错误的操作令牌' })
    try {
      const result = await syncBank()
      return json(200, result)
    } catch (error) {
      return json(502, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  register('/models', ['GET'], async (request) => {
    const provider = new URL(request.url).searchParams.get('provider') ?? ''
    try {
      const listed = await runner.listProviders(provider)
      return json(200, listed)
    } catch (error) {
      return json(400, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  register('/model', ['GET'], async (request) => {
    try {
      const url = new URL(request.url)
      const info = await runner.modelInfo(
        url.searchParams.get('provider') ?? '',
        url.searchParams.get('model') ?? '',
      )
      return json(200, info)
    } catch (error) {
      return json(400, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  register('/start', ['POST'], async (request) => {
    if (!hasValidToken(request)) return json(403, { error: '缺少或错误的操作令牌' })
    try {
      const body = await readBody(request)
      const { id } = await runner.start({ ...body, source: 'panel' })
      return json(200, { id, snapshot: runner.snapshot(id) })
    } catch (error) {
      return json(400, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  register('/job', ['GET'], async (request) => {
    try {
      const id = new URL(request.url).searchParams.get('id') ?? undefined
      const snapshot = runner.snapshot(id)
      if (!snapshot) return json(404, { error: '没有这个检测作业' })
      return json(200, snapshot)
    } catch (error) {
      return json(500, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  register('/cancel', ['POST'], async (request) => {
    if (!hasValidToken(request)) return json(403, { error: '缺少或错误的操作令牌' })
    try {
      const body = await readBody(request)
      const ok = runner.cancel(body.id)
      return json(ok ? 200 : 404, { ok, snapshot: runner.snapshot(body.id) })
    } catch (error) {
      return json(400, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  register('/proxy', ['GET'], async () => {
    try {
      return json(200, { ...proxyStatus(), system: await systemStatus() })
    } catch (error) {
      return json(500, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  register('/proxy/apply', ['POST'], async (request) => {
    if (!hasValidToken(request)) return json(403, { error: '缺少或错误的操作令牌' })
    try {
      const body = await readBody(request)
      const next = await applyProxyMode(body.mode, body.url)
      if (!next.error) await save()
      return json(next.error ? 400 : 200, { ...next, system: await systemStatus() })
    } catch (error) {
      return json(400, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  register('/proxy/test', ['POST'], async (request) => {
    if (!hasValidToken(request)) return json(403, { error: '缺少或错误的操作令牌' })
    try {
      const body = await readBody(request).catch(() => ({}))
      return json(200, await testProxy(body.url))
    } catch (error) {
      return json(400, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  register('/retry', ['POST'], async (request) => {
    if (!hasValidToken(request)) return json(403, { error: '缺少或错误的操作令牌' })
    try {
      const body = await readBody(request)
      const result = await runner.retrySample(body.id, Number(body.round), Number(body.index))
      return json(200, { ...result, snapshot: runner.snapshot(body.id) })
    } catch (error) {
      return json(400, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  register('/history', ['GET'], async (request) => {
    try {
      const url = new URL(request.url)
      const kind = url.searchParams.get('kind') ?? ''
      const provider = url.searchParams.get('provider') ?? ''
      const q = url.searchParams.get('q') ?? ''
      const limit = url.searchParams.get('limit') ?? ''
      const result = await runner.listHistory({ kind, provider, q, limit })
      return json(200, result)
    } catch (error) {
      return json(500, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  register('/history/item', ['GET'], async (request) => {
    try {
      const id = (new URL(request.url).searchParams.get('id') ?? '').trim()
      if (!id) return json(400, { error: '缺少历史记录 id' })
      const entry = await runner.getHistory(id)
      if (!entry) return json(404, { error: '没有找到该历史记录' })
      return json(200, entry)
    } catch (error) {
      return json(500, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  register('/history/delete', ['POST'], async (request) => {
    if (!hasValidToken(request)) return json(403, { error: '缺少或错误的操作令牌' })
    try {
      const body = await readBody(request)
      const id = String(body.id ?? '').trim()
      if (!id) return json(400, { error: '缺少历史记录 id' })
      const deleted = await runner.deleteHistory(id)
      if (!deleted) return json(404, { error: '没有找到该历史记录' })
      return json(200, { ok: true, id })
    } catch (error) {
      return json(400, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  register('/history/clear', ['POST'], async (request) => {
    if (!hasValidToken(request)) return json(403, { error: '缺少或错误的操作令牌' })
    try {
      const result = await runner.clearHistory()
      return json(200, { ok: true, ...result })
    } catch (error) {
      return json(400, { error: error instanceof Error ? error.message : String(error) })
    }
  })

  if (qualityRunner) {
    register('/quality/start', ['POST'], async (request) => {
      if (!hasValidToken(request)) return json(403, { error: '缺少或错误的操作令牌' })
      try {
        const body = await readBody(request)
        const { id } = await qualityRunner.start({ ...body, source: 'panel' })
        return json(200, { id, snapshot: qualityRunner.snapshot(id) })
      } catch (error) {
        return json(400, { error: error instanceof Error ? error.message : String(error) })
      }
    })

    register('/quality/job', ['GET'], async (request) => {
      try {
        const id = new URL(request.url).searchParams.get('id') ?? undefined
        const snapshot = qualityRunner.snapshot(id)
        if (!snapshot) return json(404, { error: '没有这个体检作业' })
        return json(200, snapshot)
      } catch (error) {
        return json(500, { error: error instanceof Error ? error.message : String(error) })
      }
    })

    register('/quality/cancel', ['POST'], async (request) => {
      if (!hasValidToken(request)) return json(403, { error: '缺少或错误的操作令牌' })
      try {
        const body = await readBody(request)
        const ok = qualityRunner.cancel(body.id)
        return json(ok ? 200 : 404, { ok, snapshot: qualityRunner.snapshot(body.id) })
      } catch (error) {
        return json(400, { error: error instanceof Error ? error.message : String(error) })
      }
    })

    register('/quality/retry', ['POST'], async (request) => {
      if (!hasValidToken(request)) return json(403, { error: '缺少或错误的操作令牌' })
      try {
        const body = await readBody(request)
        const result = await qualityRunner.retryItem(body.id, String(body.item_id ?? '').trim())
        return json(200, { ...result, snapshot: qualityRunner.snapshot(body.id) })
      } catch (error) {
        return json(400, { error: error instanceof Error ? error.message : String(error) })
      }
    })
  }
}
