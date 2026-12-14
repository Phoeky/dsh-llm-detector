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

const [oldDetectorPath, oldModelsPath, currentDetectorPath, outPath = 'data/retained.json'] = process.argv.slice(2)
if (!oldDetectorPath || !oldModelsPath || !currentDetectorPath) {
  throw new Error('用法：node scripts/retain.mjs <旧 detector.bin> <旧 models.json> <新 detector.bin> [输出路径]')
}

const toBase64 = (values) => Buffer.from(new Float32Array(values).buffer).toString('base64')

const old = decodeDetector(new Uint8Array(await readFile(oldDetectorPath)))
const current = decodeDetector(new Uint8Array(await readFile(currentDetectorPath)))
const oldModels = JSON.parse(await readFile(oldModelsPath, 'utf8')).models
const metaById = new Map(oldModels.map(m => [m.id, m]))

let doc = { schema: 'dsh-llm-detector-retained-v1', identities: [] }
try {
  doc = JSON.parse(await readFile(outPath, 'utf8'))
  if (doc.schema !== 'dsh-llm-detector-retained-v1') throw new Error(`未知的保留存档格式：${doc.schema}`)
} catch (error) {
  if (error.code !== 'ENOENT') throw error
}

const kept = new Map(doc.identities.map(item => [item.id, item]))
const present = new Set(current.model_ids)
const blocks = current.ranker.bank.ordered_blocks
const hellinger = current.ranker.bank.hellinger

for (let i = 0; i < old.model_ids.length; i++) {
  const id = old.model_ids[i]
  if (present.has(id) || kept.has(id)) continue
  const meta = metaById.get(id)
  if (!meta) throw new Error(`模型清单缺少 ${id}`)
  kept.set(id, {
    id,
    display_name: meta.display_name,
    family: meta.family,
    family_name: meta.family_name,
    response_count: old.response_counts[i],
    lda_weight: toBase64(old.ranker.lda_weights[i]),
    lda_bias: old.ranker.lda_bias[i],
    hellinger_centroid: toBase64(old.ranker.bank.hellinger.centroids[i]),
    ordered_centroid: toBase64(blocks.centroids[i]),
    environment_centroids: blocks.environment_centroids.map(rows => toBase64(rows[i])),
    positional_weight: toBase64(old.ranker.positional.weights[i]),
    positional_bias: old.ranker.positional.bias[i],
    references: toBase64(old.ranker.references[i].flat()),
  })
}

doc.identities = [...kept.values()]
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
