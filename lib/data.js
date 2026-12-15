/**
 * 运行时数据：冻结检测器 + 参考库模型清单。
 *
 * 两个文件默认随插件分发（`data/`）；用户在面板里从上游同步后，优先读取
 * `<DSH_HOME>/llm-detector/bank/` 下的同步副本。每次读取前先检查文件元信息
 * （mtime/ctime/size），未变化时复用已解码对象，磁盘文件更新后自动热重载，
 * 且读取失败不污染缓存。
 */
import { access, readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeDetector } from './codec.js'
import { supportsDetector } from './detector.js'

export const defaultDataDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'data')

/**
 * 从上游同步得到的指纹库目录。放在用户配置目录而不是插件包内，
 * 避免改写 npm 安装的只读文件，也保证插件升级后本地同步结果仍在。
 */
export function syncedDataDir() {
  if (process.env.DSH_LLM_DETECTOR_BANK_DIR) return process.env.DSH_LLM_DETECTOR_BANK_DIR
  const base = process.env.DSH_HOME || process.env.DSH_PROFILE_DIR || process.cwd()
  return join(base, 'llm-detector', 'bank')
}

async function exists(path) {
  try { await access(path); return true } catch { return false }
}

/** 同步目录里有完整的一对数据文件时优先使用它，否则回退到随插件内置的数据。 */
async function activeDataDir() {
  const synced = syncedDataDir()
  if (await exists(join(synced, 'detector.bin')) && await exists(join(synced, 'models.json'))) return synced
  return defaultDataDir
}

/** 当前生效的参考库来源（供界面展示）。 */
export async function dataInfo() {
  const dir = await activeDataDir()
  const source = dir === syncedDataDir() ? 'synced' : 'bundled'
  let syncedAt = ''
  let upstreamBuiltAt = ''
  if (source === 'synced') {
    try {
      const meta = JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8'))
      syncedAt = String(meta.synced_at ?? '')
      upstreamBuiltAt = String(meta.upstream_built_at ?? '')
    } catch { /* 没有同步元信息时仍可使用 */ }
  }
  return { dir, source, syncedAt, upstreamBuiltAt }
}

/** @type {Map<string, {signature:string, value:{detector:any, models:any[], builtAt:string, detectorBytes:number}}>} */
const cacheByDir = new Map()
/** @type {Map<string, {signature:string, promise:Promise<{detector:any, models:any[], builtAt:string, detectorBytes:number}>}>} */
const inflightByDir = new Map()

const fileSignature = (detStat, modStat) =>
  `${detStat.mtimeMs}:${detStat.ctimeMs}:${detStat.size}|${modStat.mtimeMs}:${modStat.ctimeMs}:${modStat.size}`

/**
 * 读取并解码 `data/detector.bin` 与 `data/models.json`。
 * 按文件元信息自动失效缓存，保证磁盘参考库更新后无需重启进程即可生效。
 *
 * @param {{dir?:string, force?:boolean}} [options]
 */
export async function loadData(options = {}) {
  const dir = options.dir || await activeDataDir()
  const detectorPath = join(dir, 'detector.bin')
  const modelsPath = join(dir, 'models.json')

  const [detStat, modStat] = await Promise.all([stat(detectorPath), stat(modelsPath)])
  const signature = fileSignature(detStat, modStat)

  if (!options.force) {
    const cached = cacheByDir.get(dir)
    if (cached && cached.signature === signature) return cached.value
    const inflight = inflightByDir.get(dir)
    if (inflight && inflight.signature === signature) return inflight.promise
  }

  const promise = (async () => {
    const [detectorBytes, modelsRaw] = await Promise.all([
      readFile(detectorPath),
      readFile(modelsPath, 'utf8'),
    ])
    const doc = JSON.parse(modelsRaw)
    if (doc.schema !== 'dsh-llm-detector-models-v1') throw new Error(`未知的模型清单格式：${doc.schema}`)
    if (!Array.isArray(doc.models)) throw new Error('模型清单缺少 models 数组')
    const detector = decodeDetector(new Uint8Array(detectorBytes))
    if (!supportsDetector(doc.models, detector)) {
      throw new Error('参考库模型清单与冻结检测器不匹配（可能文件尚未同步完成）')
    }
    const value = {
      detector,
      models: doc.models,
      builtAt: doc.bank_built_at,
      detectorBytes: detectorBytes.byteLength,
    }
    cacheByDir.set(dir, { signature, value })
    return value
  })()

  inflightByDir.set(dir, { signature, promise })
  try {
    return await promise
  } finally {
    if (inflightByDir.get(dir)?.promise === promise) inflightByDir.delete(dir)
  }
}

/** @type {Map<string, {signature:string, value:{models:any[], builtAt:string}}>} */
const modelsCacheByDir = new Map()

/**
 * 只读取 `data/models.json`，不解码冻结检测器。
 * 指纹库页面只需要公开的模型清单：检测器缺失或与之不匹配时，这个接口仍然可用。
 *
 * @param {{dir?:string, force?:boolean}} [options]
 */
export async function loadModels(options = {}) {
  const dir = options.dir || await activeDataDir()
  const modelsPath = join(dir, 'models.json')
  const modStat = await stat(modelsPath)
  const signature = `${modStat.mtimeMs}:${modStat.ctimeMs}:${modStat.size}`
  const cached = modelsCacheByDir.get(dir)
  if (!options.force && cached && cached.signature === signature) return cached.value
  const doc = JSON.parse(await readFile(modelsPath, 'utf8'))
  if (doc.schema !== 'dsh-llm-detector-models-v1') throw new Error(`未知的模型清单格式：${doc.schema}`)
  if (!Array.isArray(doc.models)) throw new Error('模型清单缺少 models 数组')
  const value = { models: doc.models, builtAt: doc.bank_built_at }
  modelsCacheByDir.set(dir, { signature, value })
  return value
}

/** 清空内存中的参考库缓存（默认清空全部目录）。 */
export function clearDataCache(dir) {
  if (dir) {
    cacheByDir.delete(dir)
    inflightByDir.delete(dir)
    modelsCacheByDir.delete(dir)
  } else {
    cacheByDir.clear()
    inflightByDir.clear()
    modelsCacheByDir.clear()
  }
}
