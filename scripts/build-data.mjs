/**
 * 从 lm-detector 的冻结数据生成 dsh-llm-detector 的运行时数据。
 *
 * 输入（不提交到仓库）：
 *   ../data-bank.json        lm-detector 的 data/unified_bank.json（约 19 MB）
 *   ../data/upstream/shared_detector.bin
 *   ../data/retained.json    （可选）上游已移除但本插件保留的身份存档
 * 输出：
 *   data/models.json         参考库模型元数据（id/display_name/family/response_count）
 *   data/detector.bin        冻结的排名器与校准参数（有保留身份时合并后重新编码）
 *
 * 上游会移除下架模型的参考批次；本插件不跟随移除，而是用 `scripts/retain.mjs`
 * 把旧身份存档下来，构建时追加回检测器，保证此前能识别的模型继续参与排名。
 *
 * 用法：node scripts/build-data.mjs
 */
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeDetector, encodeDetector } from '../lib/codec.js'
import { mergeRetained } from '../lib/bank-merge.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const out = join(root, 'data')

await mkdir(out, { recursive: true })

const bank = JSON.parse(await readFile(join(root, 'data-bank.json'), 'utf8'))
if (bank.schema !== 'robust-number-fingerprint-bank') throw new Error(`unexpected bank schema: ${bank.schema}`)

async function readRetained() {
  try {
    const doc = JSON.parse(await readFile(join(out, 'retained.json'), 'utf8'))
    if (doc.schema !== 'dsh-llm-detector-retained-v1') throw new Error(`未知的保留存档格式：${doc.schema}`)
    return doc
  } catch (error) {
    if (error.code === 'ENOENT') return { identities: [], updated_at: null }
    throw error
  }
}

const retained = await readRetained()
const upstream = decodeDetector(new Uint8Array(await readFile(join(out, 'upstream', 'shared_detector.bin'))))
const { artifact, added } = mergeRetained(upstream, retained.identities)

const bankById = new Map(bank.models.map(model => [model.id, model]))
const retainedById = new Map(retained.identities.map(item => [item.id, item]))
const models = artifact.model_ids.map((id, i) => {
  const meta = bankById.get(id) ?? retainedById.get(id)
  if (!meta) throw new Error(`缺少模型元数据：${id}`)
  return {
    id,
    display_name: meta.display_name ?? id,
    family: meta.family ?? 'other',
    family_name: meta.family_name ?? '其他',
    response_count: artifact.response_counts[i],
  }
})

const manifest = {
  schema: 'dsh-llm-detector-models-v1',
  bank_built_at: bank.built_at,
  bank_schema: bank.schema,
  models,
}
if (added.length) {
  manifest.retained_models = added
  manifest.retained_at = retained.updated_at
}
await writeFile(join(out, 'models.json'), JSON.stringify(manifest, null, 2) + '\n')

if (added.length) await writeFile(join(out, 'detector.bin'), encodeDetector(artifact))
else await copyFile(join(out, 'upstream', 'shared_detector.bin'), join(out, 'detector.bin'))

const detector = added.length ? artifact : decodeDetector(new Uint8Array(await readFile(join(out, 'detector.bin'))))
console.log(JSON.stringify({
  models: models.length,
  retained: added,
  detector_schema: detector.schema,
  detector_models: detector.model_ids.length,
  calibration_tau: detector.calibration?.tau ?? null,
  lda_dim: detector.ranker.lda_weights[0].length,
  positional_dim: detector.ranker.positional.weights[0].length,
  references: detector.ranker.references.map(r => r.length).reduce((a, b) => a + b, 0),
  environment_sets: detector.ranker.bank.ordered_blocks.environment_centroids.length,
  bank_built_at: detector.bank_built_at,
  models_json_built_at: bank.built_at,
}, null, 2))
