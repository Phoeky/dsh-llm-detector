/**
 * 从上游 lm-detector 的发布文件生成 dsh-llm-detector 的运行时数据。
 *
 * 输入（不提交到仓库，位于 data/upstream/）：
 *   bundle.json             上游清单（models、built_at、shared_detector.bin 的大小/分块/SHA-256）
 *   shared_detector.bin     由全部分块拼接解压后的冻结检测器（与上游文件逐字节一致）
 * 输出：
 *   data/detector.bin       原样复制上游冻结检测器（不改写、不追加任何本地身份）
 *   data/models.json        上游清单中的模型列表与构建时间
 *
 * 本地参考库与上游发布包保持完全一致：不做保留身份合并，也不在本地增删模型。
 * 运行时「从上游更新指纹库」由 `lib/bank-sync.js` 走同一套校验并写入同步目录。
 *
 * 用法：node scripts/build-data.mjs
 */
import { createHash } from 'node:crypto'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decodeDetector } from '../lib/codec.js'
import { supportsDetector } from '../lib/detector.js'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const out = join(root, 'data')
const upstream = join(out, 'upstream')

const bundle = JSON.parse(await readFile(join(upstream, 'bundle.json'), 'utf8'))
if (bundle.schema !== 'lmfpd-data-v1') throw new Error(`unexpected bundle schema: ${bundle.schema}`)
const file = bundle.files?.['shared_detector.bin']
if (!file || !/^[0-9a-f]{64}$/i.test(file.sha256 ?? '')) throw new Error('上游清单缺少有效的 shared_detector.bin 校验信息')

const bytes = await readFile(join(upstream, 'shared_detector.bin'))
const digest = createHash('sha256').update(bytes).digest('hex')
if (digest !== file.sha256.toLowerCase()) {
  throw new Error(`shared_detector.bin 与上游清单 SHA-256 不一致：${digest}`)
}

const detector = decodeDetector(new Uint8Array(bytes))
if (detector.schema !== 'shared-detector-v2') throw new Error(`unexpected detector schema: ${detector.schema}`)
if (!supportsDetector(bundle.models, detector)) throw new Error('上游模型清单与冻结检测器不匹配')

const models = bundle.models.map(model => ({
  id: model.id,
  display_name: model.display_name ?? model.id,
  family: model.family ?? 'other',
  family_name: model.family_name ?? '其他',
  response_count: model.response_count,
}))

const manifest = {
  schema: 'dsh-llm-detector-models-v1',
  bank_built_at: bundle.built_at,
  bank_schema: 'robust-number-fingerprint-bank',
  models,
}
await writeFile(join(out, 'models.json'), JSON.stringify(manifest, null, 2) + '\n')
await copyFile(join(upstream, 'shared_detector.bin'), join(out, 'detector.bin'))

console.log(JSON.stringify({
  built_at: bundle.built_at,
  models: models.length,
  responses: models.reduce((sum, model) => sum + model.response_count, 0),
  detector_sha256: digest,
  detector_bytes: bytes.length,
}, null, 2))
