/**
 * 从历史冻结检测器中提取上游已移除的身份，存档到 `data/retained.json`。
 *
 * 上游 lm-detector 会移除下架模型的参考批次；本插件保留历史身份，
 * 让此前能识别的模型继续参与闭集排名。构建时由 `scripts/build-data.mjs` 合并。
 *
 * 用法：node scripts/retain.mjs <旧 detector.bin> <旧 models.json> <新 detector.bin> [输出路径]
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { decodeDetector } from '../lib/codec.js'
import { archiveIdentities, emptyRetained, normalizeRetained } from '../lib/bank-merge.js'

const [oldDetectorPath, oldModelsPath, currentDetectorPath, outPath = 'data/retained.json'] = process.argv.slice(2)
if (!oldDetectorPath || !oldModelsPath || !currentDetectorPath) {
  throw new Error('用法：node scripts/retain.mjs <旧 detector.bin> <旧 models.json> <新 detector.bin> [输出路径]')
}

const old = decodeDetector(new Uint8Array(await readFile(oldDetectorPath)))
const current = decodeDetector(new Uint8Array(await readFile(currentDetectorPath)))
const oldModels = JSON.parse(await readFile(oldModelsPath, 'utf8')).models

let doc = emptyRetained()
try {
  doc = normalizeRetained(JSON.parse(await readFile(outPath, 'utf8')))
} catch (error) {
  if (error.code !== 'ENOENT') throw error
}

const archived = archiveIdentities(doc, old, oldModels, current.model_ids)
doc = archived.doc
const blocks = current.ranker.bank.ordered_blocks
const hellinger = current.ranker.bank.hellinger

doc.updated_at = new Date().toISOString()
doc.source = { bank_built_at: old.bank_built_at, detector_models: old.model_ids.length }
await mkdir(dirname(outPath), { recursive: true })
await writeFile(outPath, JSON.stringify(doc, null, 2) + '\n')
console.log(JSON.stringify({
  retained: doc.identities.map(item => item.id),
  upstream_models: current.model_ids.length,
  hellinger_dims: hellinger.centroids[0].length,
  ordered_dims: blocks.centroids[0].length,
  environments: blocks.environment_centroids.length,
}, null, 2))
