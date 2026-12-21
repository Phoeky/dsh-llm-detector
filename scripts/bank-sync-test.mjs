/**
 * 离线同步测试：用本地 HTTP 服务模拟上游 lm-detector 的分块数据包，验证
 * 从上游更新指纹库的下载校验、与上游逐字节/逐模型一致、热加载、已是最新判断、
 * 校验失败不落盘与旧版本不降级。
 *
 * 用法：node scripts/bank-sync-test.mjs
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { constants, zstdCompressSync } from 'node:zlib'
import { encodeDetector } from '../lib/codec.js'
import { supportsDetector } from '../lib/detector.js'
import { clearDataCache, loadData } from '../lib/data.js'
import { syncBank } from '../lib/bank-sync.js'

const tempRoot = await mkdtemp(join(tmpdir(), 'dsh-llm-detector-bank-sync-'))
const dataDir = join(tempRoot, 'synced')
await mkdir(dataDir, { recursive: true })

const metaFor = (id, count = 2) => ({
  id,
  display_name: id.toUpperCase(),
  family: id.split('-')[0],
  family_name: id.split('-')[0],
  response_count: count,
})

function makeArtifact(models, builtAt, tau = 5.5) {
  const ids = models.map(model => model.id)
  const counts = models.map(model => model.response_count)
  return {
    schema: 'shared-detector-v2',
    bank_built_at: builtAt,
    model_ids: ids,
    response_counts: counts,
    ranker: {
      references: ids.map((_, i) => Array.from({ length: counts[i] }, () => [0.1 * i + 0.2, 0.3 + 0.1 * i])),
      lda_weights: ids.map((_, i) => [1 + i * 0.1, 0.5]),
      lda_bias: ids.map((_, i) => i * 0.1),
      positional: {
        weights: ids.map(() => [0.25, 0.75]),
        bias: ids.map(() => 0.05),
      },
      bank: {
        model_order: [...ids],
        hellinger: { centroids: ids.map((_, i) => [0.4 + i * 0.01, 0.6]) },
        ordered_blocks: {
          centroids: ids.map((_, i) => [0.2 + i * 0.02, 0.8]),
          environment_centroids: [ids.map((_, i) => [0.3 + i * 0.01, 0.7])],
        },
      },
    },
    calibration: { tau, binding: { model_ids: [...ids], base_sha256: 'base', reference_sha256: 'ref' } },
  }
}

const versions = {}
const published = {}
function publish(version, artifact, { corruptSha = false } = {}) {
  const bytes = Buffer.from(encodeDetector(artifact))
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  published[version] = { bytes, sha256, artifact }
  const compressed = zstdCompressSync(bytes, { params: { [constants.ZSTD_c_compressionLevel]: 3 } })
  const chunkSize = 128
  const parts = []
  const files = {}
  for (let offset = 0, i = 0; offset < compressed.length; offset += chunkSize, i++) {
    const name = `${version}.${i}.zst`
    parts.push(name)
    files[`chunks/${name}`] = compressed.subarray(offset, offset + chunkSize)
  }
  const bundle = {
    schema: 'lmfpd-data-v1',
    detector_schema: 'shared-detector-v2',
    built_at: artifact.bank_built_at,
    models: artifact.model_ids.map((id, i) => metaFor(id, artifact.response_counts[i])),
    files: {
      'shared_detector.bin': {
        parts,
        bytes: compressed.length,
        sha256: corruptSha ? '0'.repeat(64) : sha256,
      },
    },
  }
  versions[version] = { 'bundle.json': Buffer.from(JSON.stringify(bundle)), ...files }
}

const server = createServer((request, response) => {
  const path = decodeURIComponent(new URL(request.url, 'http://local').pathname)
  const [, version, ...rest] = path.split('/')
  const table = versions[version]
  const key = rest.join('/')
  if (table && Object.hasOwn(table, key)) {
    response.writeHead(200, { 'content-type': key.endsWith('.json') ? 'application/json' : 'application/octet-stream' })
    response.end(table[key])
    return
  }
  response.writeHead(404)
  response.end('not found')
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${server.address().port}`

const callSync = (version, extra = {}) => syncBank({
  dataDir,
  sources: [{ id: version, label: version, base: `${origin}/${version}/` }],
  fetchImpl: fetch,
  proxyUrl: '',
  ...extra,
})

try {
  // 旧的本地参考库：up-a 与之后会被上游移除的 removed-x；另有一个旧版遗留的 retained.json。
  const oldModels = [metaFor('up-a'), metaFor('removed-x')]
  const oldArtifact = makeArtifact(oldModels, '2026-12-01T00:00:00.000Z')
  await writeFile(join(dataDir, 'detector.bin'), encodeDetector(oldArtifact))
  await writeFile(join(dataDir, 'models.json'), JSON.stringify({
    schema: 'dsh-llm-detector-models-v1',
    bank_built_at: oldArtifact.bank_built_at,
    bank_schema: 'robust-number-fingerprint-bank',
    models: oldModels,
  }, null, 2) + '\n')
  await writeFile(join(dataDir, 'retained.json'), '{"legacy":true}\n')

  // v1：上游为 up-a、up-b；本地多出来的 removed-x 不再保留，应与上游完全一致。
  const v1Models = [metaFor('up-a'), metaFor('up-b')]
  publish('v1', makeArtifact(v1Models, '2026-12-10T00:00:00.000Z'))
  const first = await callSync('v1')
  assert.equal(first.updated, true)
  assert.equal(first.up_to_date, false)
  assert.equal(first.source, 'v1')
  assert.equal(first.models, 2)
  assert.equal(first.upstream_models, 2)
  assert.equal('retained' in first, false)
  assert.equal('archived' in first, false)

  const detectorV1 = await readFile(join(dataDir, 'detector.bin'))
  assert.deepEqual(detectorV1, published.v1.bytes, '写入的检测器必须与上游发布字节完全一致')
  const loaded = await loadData({ dir: dataDir })
  assert.deepEqual(loaded.models, v1Models, '模型清单必须与上游清单一致（顺序、名称、回答数）')
  assert.deepEqual(loaded.detector.model_ids, ['up-a', 'up-b'])
  assert.equal(supportsDetector(loaded.models, loaded.detector), true)
  assert.equal(loaded.builtAt, '2026-12-10T00:00:00.000Z')
  const modelsDoc = JSON.parse(await readFile(join(dataDir, 'models.json'), 'utf8'))
  assert.deepEqual(modelsDoc, {
    schema: 'dsh-llm-detector-models-v1',
    bank_built_at: '2026-12-10T00:00:00.000Z',
    bank_schema: 'robust-number-fingerprint-bank',
    models: v1Models,
  })
  const meta = JSON.parse(await readFile(join(dataDir, 'meta.json'), 'utf8'))
  assert.equal(meta.source, 'v1')
  assert.equal(meta.upstream_built_at, '2026-12-10T00:00:00.000Z')
  assert.equal(meta.upstream_sha256, published.v1.sha256)
  assert.equal(meta.models, 2)
  assert.equal(meta.upstream_models, 2)
  assert.equal('retained' in meta, false)
  await assert.rejects(stat(join(dataDir, 'retained.json')), { code: 'ENOENT' }, '旧版保留身份存档应被清理')

  // 再同步同一版本：按清单判断已是最新，不重写文件。
  const before = await readFile(join(dataDir, 'meta.json'), 'utf8')
  const second = await callSync('v1')
  assert.equal(second.updated, false)
  assert.equal(second.up_to_date, true)
  assert.equal(second.models, 2)
  assert.equal(await readFile(join(dataDir, 'meta.json'), 'utf8'), before, '已是最新时不应改写本地文件')

  // v2 新增 up-c：本地直接变为上游的三个模型。
  const v2Models = [metaFor('up-a'), metaFor('up-b'), metaFor('up-c')]
  publish('v2', makeArtifact(v2Models, '2026-12-15T00:00:00.000Z'))
  const third = await callSync('v2')
  assert.equal(third.updated, true)
  assert.equal(third.models, 3)
  assert.equal(third.upstream_models, 3)
  clearDataCache()
  const loadedV2 = await loadData({ dir: dataDir })
  assert.deepEqual(loadedV2.models, v2Models)
  assert.equal(loadedV2.builtAt, '2026-12-15T00:00:00.000Z')
  assert.deepEqual(await readFile(join(dataDir, 'detector.bin')), published.v2.bytes)

  // 校验失败：拒绝落盘，本地仍是 v2 的原始数据。
  publish('corrupt', makeArtifact([metaFor('up-a')], '2026-12-16T00:00:00.000Z'), { corruptSha: true })
  await assert.rejects(() => callSync('corrupt'), /SHA-256|校验/)
  clearDataCache()
  const afterCorrupt = await loadData({ dir: dataDir })
  assert.equal(afterCorrupt.builtAt, '2026-12-15T00:00:00.000Z')
  assert.equal(afterCorrupt.models.length, 3)
  assert.deepEqual(await readFile(join(dataDir, 'detector.bin')), published.v2.bytes)

  // 上游镜像落后于本地：不降级，返回已是最新并说明。
  const older = await callSync('v1')
  assert.equal(older.updated, false)
  assert.equal(older.up_to_date, true)
  assert.equal(older.built_at, '2026-12-15T00:00:00.000Z')
  assert.ok(older.notes.some(note => note.includes('未降级')))
  clearDataCache()
  const afterOlder = await loadData({ dir: dataDir })
  assert.equal(afterOlder.builtAt, '2026-12-15T00:00:00.000Z')
  assert.deepEqual(afterOlder.models, v2Models)
  assert.deepEqual(await readFile(join(dataDir, 'detector.bin')), published.v2.bytes)

  console.log('BANK SYNC TEST PASS')
} finally {
  clearDataCache()
  await new Promise(resolve => server.close(resolve))
  await rm(tempRoot, { recursive: true, force: true })
}
