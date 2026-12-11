/**
 * 运行时数据：冻结检测器 + 参考库模型清单。
 *
 * 两个文件都随插件分发（`data/`）。每次读取前先检查文件元信息（mtime/ctime/size），
 * 未变化时复用已解码对象，磁盘文件更新后自动热重载，且读取失败不污染缓存。
 */
import { readFile, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeDetector } from './codec.js'
import { supportsDetector } from './detector.js'

const defaultDataDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'data')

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
  const dir = options.dir || defaultDataDir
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
  const dir = options.dir || defaultDataDir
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
