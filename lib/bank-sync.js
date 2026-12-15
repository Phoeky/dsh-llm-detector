/**
 * 从上游 lm-detector 参考库同步指纹库到本地。
 *
 * 上游把冻结检测器发布为分块的 zstd 压缩文件：`bundle.json` 列出模型清单、
 * 分块文件名、压缩后字节数与解压后的 SHA-256。同步时下载清单与分块，校验大小、
 * SHA-256 与“清单 ↔ 检测器”绑定后才原子替换本地文件；任何一步失败都保留旧参考库。
 *
 * 本地参考库写在用户配置目录（`syncedDataDir()`），`lib/data.js` 会优先加载它，
 * 因此无需重启插件，下一次检测立即使用新库。旧检测器里上游已移除的身份会先
 * 归档进 `retained.json`，再合并回新检测器，保证此前能识别的模型继续参与排名。
 */
import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { zstdDecompress } from 'node:zlib'
import { decodeDetector, encodeDetector } from './codec.js'
import { supportsDetector } from './detector.js'
import { clearDataCache, defaultDataDir, loadData, syncedDataDir } from './data.js'
import { archiveIdentities, emptyRetained, mergeRetained, normalizeRetained } from './bank-merge.js'
import { fetchThrough, outboundProxyUrl } from './proxy.js'

const decompress = promisify(zstdDecompress)

/** 上游参考库地址：主站优先，失败时尝试国内镜像（镜像可能滞后）。 */
export const UPSTREAM_SOURCES = [
  { id: 'lm-detector', label: 'lm.ikale.io', base: 'https://lm.ikale.io/data/' },
  { id: 'jsdmirror', label: 'jsdmirror', base: 'https://cdn.jsdmirror.com/npm/lmfpd-data@latest/' },
]

const BUNDLE_LIMIT = 1024 * 1024
const DETECTOR_LIMIT = 64 * 1024 * 1024
const MAX_PARTS = 64
const BUNDLE_TIMEOUT_MS = 30_000
const CHUNK_TIMEOUT_MS = 60_000
const USER_AGENT = 'dsh-llm-detector-bank-sync'

const errorText = (error) => error instanceof Error ? error.message : String(error)

/** @type {Promise<any> | null} */
let inflight = null

const sameMoment = (a, b) => {
  if (a === b) return true
  const x = Date.parse(a ?? '')
  const y = Date.parse(b ?? '')
  return Number.isFinite(x) && Number.isFinite(y) && x === y
}

const isOlder = (candidate, current) => {
  const x = Date.parse(candidate ?? '')
  const y = Date.parse(current ?? '')
  return Number.isFinite(x) && Number.isFinite(y) && x < y
}

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

function safePart(name) {
  return typeof name === 'string'
    && name.length > 0 && name.length <= 200
    && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)
    && !name.includes('..')
}

function parseBundle(value) {
  if (!isPlainObject(value)) throw new Error('上游清单不是 JSON 对象')
  if (value.schema !== 'lmfpd-data-v1') throw new Error(`不支持的上游清单格式：${String(value.schema ?? '未知')}`)
  if (value.detector_schema !== undefined && value.detector_schema !== 'shared-detector-v2') {
    throw new Error(`不支持的检测器格式：${String(value.detector_schema)}`)
  }
  if (!Array.isArray(value.models) || !value.models.length) throw new Error('上游清单缺少模型列表')
  if (value.models.length > 10_000) throw new Error('上游清单的模型数量异常')
  const seen = new Set()
  const models = value.models.map((raw, index) => {
    if (!isPlainObject(raw) || typeof raw.id !== 'string' || !raw.id.trim()) {
      throw new Error(`上游清单第 ${index + 1} 个模型缺少 id`)
    }
    const id = raw.id
    if (seen.has(id)) throw new Error(`上游清单包含重复模型：${id}`)
    seen.add(id)
    const count = Number(raw.response_count)
    if (!Number.isSafeInteger(count) || count <= 0) throw new Error(`上游清单的响应数无效：${id}`)
    return {
      id,
      display_name: typeof raw.display_name === 'string' && raw.display_name ? raw.display_name : id,
      family: typeof raw.family === 'string' && raw.family ? raw.family : 'other',
      family_name: typeof raw.family_name === 'string' && raw.family_name ? raw.family_name : '其他',
      response_count: count,
    }
  })
  const file = isPlainObject(value.files) ? value.files['shared_detector.bin'] : undefined
  if (!isPlainObject(file)) throw new Error('上游清单缺少 shared_detector.bin')
  const { parts, bytes, sha256 } = file
  if (!Array.isArray(parts) || parts.length === 0 || parts.length > MAX_PARTS || !parts.every(safePart)) {
    throw new Error('上游清单的分块列表无效')
  }
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > DETECTOR_LIMIT) throw new Error('上游清单的检测器大小无效')
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(sha256)) throw new Error('上游清单缺少有效的 SHA-256')
  const builtAt = typeof value.built_at === 'string' ? value.built_at : ''
  return { builtAt, models, file: { parts, bytes, sha256: sha256.toLowerCase() } }
}

async function readLimited(response, limit, label) {
  if (!response.ok) {
    await response.body?.cancel?.().catch(() => {})
    throw new Error(`${label}返回 HTTP ${response.status}`)
  }
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > limit) {
    await response.body?.cancel?.().catch(() => {})
    throw new Error(`${label}超过大小上限（${declared} 字节）`)
  }
  if (!response.body) {
    const buffer = Buffer.from(await response.arrayBuffer())
    if (buffer.length > limit) throw new Error(`${label}超过大小上限`)
    return buffer
  }
  const reader = response.body.getReader()
  const pieces = []
  let total = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > limit) {
        await reader.cancel().catch(() => {})
        throw new Error(`${label}超过大小上限`)
      }
      pieces.push(Buffer.from(value))
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(pieces, total)
}

function timeoutSignal(signal, ms) {
  const timeout = AbortSignal.timeout(ms)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

/** 只按清单与保留存档推算目标模型列表，用于判断本地是否已是最新（无需下载分块）。 */
function targetModels(upstreamModels, retainedDoc) {
  const upstreamIds = new Set(upstreamModels.map(model => model.id))
  const extras = retainedDoc.identities
    .filter(item => !upstreamIds.has(item.id))
    .map(item => ({
      id: item.id,
      display_name: item.display_name ?? item.id,
      family: item.family ?? 'other',
      family_name: item.family_name ?? '其他',
      response_count: item.response_count,
    }))
  return { models: [...upstreamModels, ...extras], added: extras.map(item => item.id) }
}

const sameModels = (local, target) => local.length === target.length && local.every((item, index) => {
  const other = target[index]
  return item.id === other.id
    && item.response_count === other.response_count
    && item.display_name === other.display_name
    && item.family === other.family
    && item.family_name === other.family_name
})

async function readRetained(path) {
  try {
    return normalizeRetained(JSON.parse(await readFile(path, 'utf8')))
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw new Error(`保留身份存档无法读取（${path}）：${errorText(error)}`)
  }
}

function describe(bundle, source) {
  return `${source.label}（${bundle.builtAt || '未知构建时间'}，${bundle.models.length} 个模型）`
}

/**
 * 执行一次同步。默认使用主站并在失败时回退镜像，出站默认经系统代理（如有）。
 * 并发调用会复用同一次进行中的同步。
 *
 * @param {{
 *   dataDir?: string,
 *   bundledDir?: string,
 *   sources?: {id:string, label:string, base:string}[],
 *   fetchImpl?: (input:string, init?:object) => Promise<Response>,
 *   proxyUrl?: string,
 *   signal?: AbortSignal,
 * }} [options]
 */
export async function syncBank(options = {}) {
  if (options.dataDir || options.fetchImpl || options.sources || options.proxyUrl !== undefined) {
    return runSync(options)
  }
  if (inflight) return inflight
  inflight = runSync(options).finally(() => { inflight = null })
  return inflight
}

async function runSync(options) {
  const targetDir = options.dataDir || syncedDataDir()
  const bundledDir = options.bundledDir || defaultDataDir
  const sources = Array.isArray(options.sources) && options.sources.length ? options.sources : UPSTREAM_SOURCES

  let proxyUrl = options.proxyUrl
  if (proxyUrl === undefined) proxyUrl = options.fetchImpl ? '' : await outboundProxyUrl()
  proxyUrl = String(proxyUrl ?? '').trim()
  const request = options.fetchImpl
    ? (url, init = {}) => options.fetchImpl(url, init)
    : (url, init = {}) => fetchThrough(proxyUrl, url, init)

  // 旧参考库：优先读取同步目录本身；默认模式下若同步目录尚不存在，则用当前生效的内置库。
  let local = null
  try { local = await loadData({ dir: targetDir }) } catch { /* 目录尚不存在或已损坏 */ }
  if (!local && !options.dataDir) {
    try { local = await loadData() } catch { /* 内置库也不可用时按全新安装处理 */ }
  }

  let retainedDoc = await readRetained(join(targetDir, 'retained.json'))
  if (!retainedDoc && bundledDir !== targetDir) retainedDoc = await readRetained(join(bundledDir, 'retained.json'))
  retainedDoc ||= emptyRetained()

  const errors = []
  let olderCandidate = null

  for (const source of sources) {
    if (!source || typeof source.base !== 'string') continue
    const base = source.base.endsWith('/') ? source.base : `${source.base}/`
    try {
      const bundleResponse = await request(new URL('bundle.json', base).href, {
        method: 'GET',
        headers: { accept: 'application/json', 'user-agent': USER_AGENT },
        signal: timeoutSignal(options.signal, BUNDLE_TIMEOUT_MS),
      })
      const bundleBytes = await readLimited(bundleResponse, BUNDLE_LIMIT, '上游清单')
      let bundle
      try { bundle = parseBundle(JSON.parse(bundleBytes.toString('utf8'))) } catch (error) {
        throw new Error(errorText(error))
      }

      const preview = targetModels(bundle.models, retainedDoc)
      if (local && sameMoment(local.builtAt, bundle.builtAt) && sameModels(local.models, preview.models)) {
        return resultOf({
          updated: false,
          upToDate: true,
          builtAt: local.builtAt,
          models: local.models.length,
          upstreamModels: bundle.models.length,
          retained: preview.added,
          archived: [],
          source,
          syncedAt: '',
          proxyUrl,
          notes: [],
        })
      }
      if (local && isOlder(bundle.builtAt, local.builtAt)) {
        olderCandidate = { source, bundle }
        continue
      }

      // 下载检测器分块并校验。
      const chunks = []
      let total = 0
      for (const part of bundle.file.parts) {
        const response = await request(new URL(`chunks/${part}`, base).href, {
          method: 'GET',
          headers: { 'user-agent': USER_AGENT },
          signal: timeoutSignal(options.signal, CHUNK_TIMEOUT_MS),
        })
        const chunk = await readLimited(response, Math.min(DETECTOR_LIMIT, bundle.file.bytes), `检测器分块 ${part} `)
        total += chunk.length
        if (total > bundle.file.bytes) throw new Error('检测器分块总大小超过上游声明')
        chunks.push(chunk)
      }
      if (total !== bundle.file.bytes) {
        throw new Error(`检测器分块大小不符：期望 ${bundle.file.bytes} 字节，实际 ${total} 字节`)
      }
      let detectorBytes
      try {
        detectorBytes = await decompress(Buffer.concat(chunks, total))
      } catch (error) {
        throw new Error(`检测器解压失败：${errorText(error)}`)
      }
      if (detectorBytes.byteLength > DETECTOR_LIMIT) throw new Error('解压后的检测器超过大小上限')
      const digest = createHash('sha256').update(detectorBytes).digest('hex')
      if (digest !== bundle.file.sha256) {
        throw new Error('检测器校验失败：SHA-256 与上游清单不一致')
      }
      let artifact
      try {
        artifact = decodeDetector(new Uint8Array(detectorBytes))
      } catch (error) {
        throw new Error(`检测器解码失败：${errorText(error)}`)
      }
      if (!supportsDetector(bundle.models, artifact)) {
        throw new Error('上游参考库与检测器不匹配，已取消更新')
      }

      const notes = []
      let archived = []
      if (local) {
        try {
          const result = archiveIdentities(retainedDoc, local.detector, local.models, artifact.model_ids)
          retainedDoc = result.doc
          archived = result.archived
        } catch (error) {
          notes.push(`旧参考库的已退役身份未能归档：${errorText(error)}`)
        }
      }
      const { artifact: merged, added } = mergeRetained(artifact, retainedDoc.identities)
      const upstreamById = new Map(bundle.models.map(model => [model.id, model]))
      const retainedById = new Map(retainedDoc.identities.map(item => [item.id, item]))
      const models = merged.model_ids.map(id => {
        const meta = upstreamById.get(id) ?? retainedById.get(id)
        if (!meta) throw new Error(`缺少模型元数据：${id}`)
        return {
          id,
          display_name: meta.display_name ?? id,
          family: meta.family ?? 'other',
          family_name: meta.family_name ?? '其他',
          response_count: meta.response_count,
        }
      })
      if (!supportsDetector(models, merged)) throw new Error('合并保留身份后的参考库与检测器不匹配')

      const manifest = {
        schema: 'dsh-llm-detector-models-v1',
        bank_built_at: bundle.builtAt,
        bank_schema: 'robust-number-fingerprint-bank',
        models,
      }
      if (added.length) {
        manifest.retained_models = added
        manifest.retained_at = retainedDoc.updated_at ?? null
      }
      const outputBytes = added.length ? encodeDetector(merged) : new Uint8Array(detectorBytes)
      const syncedAt = new Date().toISOString()
      const meta = {
        schema: 'dsh-llm-detector-sync-v1',
        upstream_built_at: bundle.builtAt,
        upstream_sha256: bundle.file.sha256,
        source: source.id ?? '',
        source_label: source.label ?? '',
        source_base: base,
        synced_at: syncedAt,
        models: models.length,
        upstream_models: bundle.models.length,
        retained: added,
        archived,
        via_proxy: proxyUrl,
        previous_built_at: local?.builtAt ?? '',
      }

      // 先写入临时目录，再逐个 rename 替换，避免半写入的文件被读取。
      await mkdir(targetDir, { recursive: true })
      const temp = join(targetDir, `.sync-${process.pid}-${randomBytes(4).toString('hex')}`)
      await mkdir(temp, { recursive: true })
      try {
        await writeFile(join(temp, 'detector.bin'), outputBytes)
        await writeFile(join(temp, 'models.json'), JSON.stringify(manifest, null, 2) + '\n')
        await writeFile(join(temp, 'retained.json'), JSON.stringify(retainedDoc, null, 2) + '\n')
        await writeFile(join(temp, 'meta.json'), JSON.stringify(meta, null, 2) + '\n')
        for (const name of ['detector.bin', 'models.json', 'retained.json', 'meta.json']) {
          await rename(join(temp, name), join(targetDir, name))
        }
      } finally {
        await rm(temp, { recursive: true, force: true })
      }
      clearDataCache()
      return resultOf({
        updated: true,
        upToDate: false,
        builtAt: bundle.builtAt,
        models: models.length,
        upstreamModels: bundle.models.length,
        retained: added,
        archived,
        source,
        syncedAt,
        proxyUrl,
        notes,
      })
    } catch (error) {
      errors.push(`${source.label ?? source.id ?? base}：${errorText(error)}`)
    }
  }

  if (olderCandidate) {
    const { source, bundle } = olderCandidate
    const preview = targetModels(bundle.models, retainedDoc)
    return resultOf({
      updated: false,
      upToDate: true,
      builtAt: local?.builtAt ?? '',
      models: local?.models.length ?? 0,
      upstreamModels: bundle.models.length,
      retained: preview.added,
      archived: [],
      source,
      syncedAt: '',
      proxyUrl,
      notes: [`${describe(bundle, source)}不高于本地参考库，未降级。`],
    })
  }
  throw new Error(`无法从上游更新指纹库：${errors.length ? errors.join('；') : '没有可用的上游地址'}`)
}

function resultOf(value) {
  return {
    updated: value.updated,
    up_to_date: value.upToDate,
    built_at: value.builtAt,
    models: value.models,
    upstream_models: value.upstreamModels,
    retained: value.retained,
    archived: value.archived,
    source: value.source?.id ?? '',
    source_label: value.source?.label ?? '',
    source_url: value.source?.base ?? '',
    synced_at: value.syncedAt,
    via: value.proxyUrl || '',
    notes: value.notes,
  }
}
