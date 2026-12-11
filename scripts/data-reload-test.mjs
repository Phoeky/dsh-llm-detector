/**
 * 离线热重载测试：验证 `loadData()` 基于磁盘文件元信息自动失效缓存，
 * 文件未变时命中内存缓存、文件更新后实时重载、半更新/异常时不污染缓存。
 *
 * 用法：node scripts/data-reload-test.mjs
 */
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { encodeDetector } from '../lib/codec.js'
import { clearDataCache, loadData, loadModels } from '../lib/data.js'

const tempDir = await mkdtemp(join(tmpdir(), 'dsh-llm-detector-data-reload-'))

const makePair = (builtAt, models) => ({
  modelsJson: JSON.stringify({
    schema: 'dsh-llm-detector-models-v1',
    bank_built_at: builtAt,
    bank_schema: 'robust-number-fingerprint-bank',
    models,
  }),
  detectorBin: encodeDetector({
    schema: 'shared-detector-v2',
    bank_built_at: builtAt,
    model_ids: models.map(m => m.id),
    response_counts: models.map(m => m.response_count),
    calibration: { tau: 4.5 + models.length * 0.1 },
    ranker: { lda_bias: models.map((_, i) => i + 0.5) },
  }),
})

try {
  const v1 = makePair('2026-11-29T06:23:30.000Z', [
    { id: 'model-a', display_name: 'Model A', family: 'a', family_name: 'A', response_count: 36 },
  ])
  await writeFile(join(tempDir, 'models.json'), v1.modelsJson, 'utf8')
  await writeFile(join(tempDir, 'detector.bin'), v1.detectorBin)

  // 1. 首次读取加载 v1，再次读取命中缓存（返回同一对象引用）
  const first = await loadData({ dir: tempDir })
  assert.equal(first.models.length, 1)
  assert.equal(first.builtAt, '2026-11-29T06:23:30.000Z')
  const second = await loadData({ dir: tempDir })
  assert.strictEqual(second, first, '文件未变化时应复用内存缓存')

  // 2. 模拟只更新了 models.json（半同步不匹配）：应报错且不能锁死后续恢复
  const v2 = makePair('2026-12-03T19:16:16.149Z', [
    { id: 'model-a', display_name: 'Model A', family: 'a', family_name: 'A', response_count: 36 },
    { id: 'model-b', display_name: 'Model B', family: 'b', family_name: 'B', response_count: 72 },
  ])
  await writeFile(join(tempDir, 'models.json'), v2.modelsJson, 'utf8')
  await assert.rejects(
    () => loadData({ dir: tempDir }),
    /不匹配/,
    '半同步不匹配时应抛出明确错误',
  )

  // 3. 写入对应的 detector.bin 后，无需重启或手动清缓存即可实时加载 v2
  await writeFile(join(tempDir, 'detector.bin'), v2.detectorBin)
  const third = await loadData({ dir: tempDir })
  assert.notStrictEqual(third, first, '磁盘文件更新后应重新加载新对象')
  assert.equal(third.models.length, 2)
  assert.equal(third.builtAt, '2026-12-03T19:16:16.149Z')
  assert.deepEqual(third.detector.model_ids, ['model-a', 'model-b'])

  // 4. 再次读取 v2 仍命中新缓存
  const fourth = await loadData({ dir: tempDir })
  assert.strictEqual(fourth, third, '更新后的文件未再变化时应复用新缓存')

  // 5. 指纹库只读模型清单：没有 detector.bin 时依然可用，且按元信息缓存
  const modelsOnlyDir = join(tempDir, 'models-only')
  await mkdir(modelsOnlyDir, { recursive: true })
  await writeFile(join(modelsOnlyDir, 'models.json'), v2.modelsJson, 'utf8')
  const bank = await loadModels({ dir: modelsOnlyDir })
  assert.equal(bank.models.length, 2)
  assert.equal(bank.builtAt, '2026-12-03T19:16:16.149Z')
  assert.strictEqual(await loadModels({ dir: modelsOnlyDir }), bank, '文件未变化时应复用内存缓存')
  await assert.rejects(() => loadData({ dir: modelsOnlyDir }), /ENOENT|no such file|找不到/, '缺少检测器时完整加载应失败')
  clearDataCache(modelsOnlyDir)

  console.log('DATA RELOAD TEST PASS')
} finally {
  clearDataCache(tempDir)
  await rm(tempDir, { recursive: true, force: true })
}
