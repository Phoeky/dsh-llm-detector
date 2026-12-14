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

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const out = join(root, 'data')

await mkdir(out, { recursive: true })

const bank = JSON.parse(await readFile(join(root, 'data-bank.json'), 'utf8'))
if (bank.schema !== 'robust-number-fingerprint-bank') throw new Error(`unexpected bank schema: ${bank.schema}`)

const fromBase64 = (text) => {
  const buffer = Buffer.from(text, 'base64')
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  const values = new Float32Array(buffer.byteLength / 4)
  for (let i = 0; i < values.length; i++) values[i] = view.getFloat32(i * 4, true)
  return Array.from(values)
}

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

/** 把上游已移除的身份追加回冻结检测器（按模型索引的数组全部同步扩展）。 */
function mergeRetained(artifact, identities) {
  const present = new Set(artifact.model_ids)
  const pending = identities.filter(item => !present.has(item.id))
  if (!pending.length) return { artifact, added: [] }

  const source = artifact.ranker.bank.ordered_blocks
  const modelIds = [...artifact.model_ids]
  const responseCounts = [...artifact.response_counts]
  const ranker = {
    ...artifact.ranker,
    references: [...artifact.ranker.references],
    lda_weights: [...artifact.ranker.lda_weights],
    lda_bias: [...artifact.ranker.lda_bias],
    positional: {
      ...artifact.ranker.positional,
      weights: [...artifact.ranker.positional.weights],
      bias: [...artifact.ranker.positional.bias],
    },
    bank: {
      ...artifact.ranker.bank,
      model_order: [...artifact.ranker.bank.model_order],
      hellinger: {
        ...artifact.ranker.bank.hellinger,
        centroids: [...artifact.ranker.bank.hellinger.centroids],
      },
      ordered_blocks: {
        ...source,
        centroids: [...source.centroids],
        environment_centroids: source.environment_centroids.map(rows => [...rows]),
      },
    },
  }
  const calibration = {
    ...artifact.calibration,
    binding: { ...artifact.calibration.binding, model_ids: [...artifact.calibration.binding.model_ids] },
  }

  for (const item of pending) {
    const weight = fromBase64(item.lda_weight)
    const flat = fromBase64(item.references)
    if (item.environment_centroids.length !== ranker.bank.ordered_blocks.environment_centroids.length) {
      throw new Error(`保留身份的环境向量数量不符：${item.id}`)
    }
    if (flat.length !== item.response_count * weight.length) {
      throw new Error(`保留身份的参考向量数量不符：${item.id}`)
    }
    const references = []
    for (let i = 0; i < item.response_count; i++) {
      references.push(flat.slice(i * weight.length, (i + 1) * weight.length))
    }
    modelIds.push(item.id)
    responseCounts.push(item.response_count)
    ranker.references.push(references)
    ranker.lda_weights.push(weight)
    ranker.lda_bias.push(item.lda_bias)
    ranker.bank.model_order.push(item.id)
    ranker.bank.hellinger.centroids.push(fromBase64(item.hellinger_centroid))
    ranker.bank.ordered_blocks.centroids.push(fromBase64(item.ordered_centroid))
    ranker.positional.weights.push(fromBase64(item.positional_weight))
    ranker.positional.bias.push(item.positional_bias)
    item.environment_centroids.forEach((text, index) => {
      ranker.bank.ordered_blocks.environment_centroids[index].push(fromBase64(text))
    })
    calibration.binding.model_ids.push(item.id)
  }

  const merged = {
    ...artifact,
    model_ids: modelIds,
    response_counts: responseCounts,
    ranker,
    calibration,
    retained_identities: [...(artifact.retained_identities ?? []), ...pending.map(item => item.id)],
  }
  return { artifact: merged, added: pending.map(item => item.id) }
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
