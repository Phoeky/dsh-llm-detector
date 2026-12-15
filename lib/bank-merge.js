/**
 * 保留身份（上游已移除、本插件继续保留的模型身份）的存档与合并。
 *
 * `scripts/build-data.mjs`（构建期）与 `lib/bank-sync.js`（运行时从上游同步）
 * 共用这里的逻辑，保证两条路径生成的参考库一致。
 */
import { Buffer } from 'node:buffer'

export const RETAINED_SCHEMA = 'dsh-llm-detector-retained-v1'

export const emptyRetained = () => ({ schema: RETAINED_SCHEMA, identities: [], updated_at: null })

export function normalizeRetained(doc) {
  if (!doc || doc.schema !== RETAINED_SCHEMA || !Array.isArray(doc.identities)) {
    throw new Error(`未知的保留存档格式：${doc?.schema ?? '缺失'}`)
  }
  return doc
}

export function fromBase64(text) {
  const buffer = Buffer.from(text, 'base64')
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  const values = new Float32Array(buffer.byteLength / 4)
  for (let i = 0; i < values.length; i++) values[i] = view.getFloat32(i * 4, true)
  return Array.from(values)
}

export function toBase64(values) {
  return Buffer.from(new Float32Array(values).buffer).toString('base64')
}

/**
 * 把上游已移除的身份追加回冻结检测器（按模型索引的数组全部同步扩展）。
 * @param {any} artifact @param {any[]} identities
 */
export function mergeRetained(artifact, identities) {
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

/**
 * 找出旧检测器中上游已移除、且尚未存档的身份，写入保留存档。
 * 已存在于存档的身份不会重复写入；不会修改传入的存档对象。
 *
 * @param {any} doc 保留存档
 * @param {any} oldArtifact 旧冻结检测器
 * @param {any[]} oldModels 旧模型清单（含 display_name/family/family_name）
 * @param {Iterable<string>} presentIds 新检测器中仍存在的模型 ID
 */
export function archiveIdentities(doc, oldArtifact, oldModels, presentIds) {
  const kept = new Map(doc.identities.map(item => [item.id, item]))
  const present = new Set(presentIds)
  const metaById = new Map(oldModels.map(m => [m.id, m]))
  const blocks = oldArtifact.ranker.bank.ordered_blocks
  const archived = []

  for (let i = 0; i < oldArtifact.model_ids.length; i++) {
    const id = oldArtifact.model_ids[i]
    if (present.has(id) || kept.has(id)) continue
    const meta = metaById.get(id)
    if (!meta) throw new Error(`模型清单缺少 ${id}`)
    const environmentCentroids = blocks.environment_centroids.map(rows => toBase64(rows[i]))
    kept.set(id, {
      id,
      display_name: meta.display_name,
      family: meta.family,
      family_name: meta.family_name,
      response_count: oldArtifact.response_counts[i],
      lda_weight: toBase64(oldArtifact.ranker.lda_weights[i]),
      lda_bias: oldArtifact.ranker.lda_bias[i],
      hellinger_centroid: toBase64(oldArtifact.ranker.bank.hellinger.centroids[i]),
      ordered_centroid: toBase64(blocks.centroids[i]),
      environment_centroids: environmentCentroids,
      positional_weight: toBase64(oldArtifact.ranker.positional.weights[i]),
      positional_bias: oldArtifact.ranker.positional.bias[i],
      references: toBase64(oldArtifact.ranker.references[i].flat()),
    })
    archived.push(id)
  }

  if (!archived.length) return { doc, archived }
  return {
    doc: {
      ...doc,
      identities: [...kept.values()],
      updated_at: new Date().toISOString(),
      source: { bank_built_at: oldArtifact.bank_built_at, detector_models: oldArtifact.model_ids.length },
    },
    archived,
  }
}
