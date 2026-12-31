/**
 * P4 隔离端到端冒烟：解包新 tgz，在临时目录里跑插件（不装 live、不调用真实模型）。
 * 用例：解包文件清单 → 语法检查 → 以假 llm 走 HTTP 路由做 pair 检测 → 校验长上下文结果与历史。
 *
 * 用法：node scripts/longctx-e2e.mjs <tgz路径>
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const rootDir = resolve(fileURLToPath(new URL('..', import.meta.url)))
const rootPkg = JSON.parse(await readFile(join(rootDir, 'package.json'), 'utf8'))
const tgz = resolve(process.argv[2] || `dsh-llm-detector-${rootPkg.version}.tgz`)
const work = await mkdtemp(join(tmpdir(), 'dsh-llm-detector-e2e-'))
console.log('workdir:', work)

const unpackDir = join(work, 'package')
await mkdir(unpackDir, { recursive: true })
execFileSync('tar', ['-xzf', tgz, '-C', work], { stdio: 'inherit' })
const files = execFileSync('tar', ['-tzf', tgz], { encoding: 'utf8' }).trim().split(/\r?\n/).map(s => s.replace(/^package\//, ''))
console.log('tar entries:', files.length)
for (const needed of ['index.js', 'client.js', 'package.json', 'lib/longctx.js', 'lib/runner.js', 'lib/routes.js', 'data/detector.bin', 'data/models.json']) {
  assert.ok(files.includes(needed), `tgz 缺少 ${needed}`)
}
assert.equal(files.some(f => f.includes('longctx-test') || f.includes('scripts/')), false, 'tgz 不应包含测试脚本')
console.log('  ok  tgz 含 lib/longctx.js 且不含测试脚本')

const pkg = JSON.parse(await readFile(join(unpackDir, 'package.json'), 'utf8'))
assert.equal(pkg.version, rootPkg.version, 'tgz 版本应与仓库 package.json 一致')
assert.equal(pkg.name, 'dsh-llm-detector')
console.log('  ok  package.json name/version 正确')

// 解包后的入口跑语法检查
for (const rel of ['index.js', 'client.js', 'lib/longctx.js', 'lib/runner.js', 'lib/routes.js', 'lib/history.js']) {
  execFileSync(process.execPath, ['--check', join(unpackDir, rel)], { stdio: 'inherit' })
}
console.log('  ok  解包后入口 node --check 通过')

// 以解包目录为准导入插件（隔离 profile 数据目录）
process.env.DSH_LLM_DETECTOR_HISTORY_FILE = join(work, 'history.json')
const mod = await import(pathToFileURL(join(unpackDir, 'index.js')).href)

function modelLikeNumbers(seed, length = 300) {
  let state = seed >>> 0
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x100000000
  }
  const output = []
  while (output.length < length) {
    let value = 1 + Math.floor(random() * 355)
    const previous = output[output.length - 1]
    for (let attempt = 0; attempt < 24 && previous !== undefined && Math.abs(value - previous) <= 20; attempt++) {
      if (random() < 0.1) break
      value = 1 + Math.floor(random() * 355)
    }
    output.push(value)
  }
  return output
}

const routes = new Map()
const tools = []
const provided = new Map()
let callCount = 0
const longPromptSeen = []
let failNextShort = false
let hangLong = false
const llm = {
  listProviders: () => [{ id: 'mock', name: 'Mock' }],
  listModels: async () => [{ id: 'mock-model', name: 'Mock model' }],
  resolveModelInfo: async () => ({ reasoning: { defaultEffort: 'low', efforts: [{ id: 'low', name: 'Low' }] } }),
  async *stream({ messages, signal }) {
    callCount += 1
    const prompt = messages?.[0]?.content?.[0]?.text ?? ''
    const isLong = prompt.length > 1500
    if (failNextShort && !isLong) {
      failNextShort = false
      yield { type: 'finish', reason: { kind: 'error', failure: { message: '模拟网络失败', code: 'mock' } } }
      return
    }
    if (hangLong && isLong) {
      await new Promise((_, reject) => {
        const onAbort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
        if (signal?.aborted) return onAbort()
        signal?.addEventListener('abort', onAbort, { once: true })
      })
    }
    if (isLong) longPromptSeen.push(prompt.length)
    yield { type: 'text-delta', index: 0, text: modelLikeNumbers(callCount * 97 + (prompt.length > 1500 ? 5 : 0)).join(', ') }
    yield { type: 'finish', reason: { kind: 'stop' } }
  },
}
const ctx = {
  llm,
  tools: { register: (tool) => tools.push(tool) },
  provide(key, value) { provided.set(key, value); ctx[key] = value },
  get(key) { return provided.get(key) },
  effect(fn) { const dispose = fn(); return () => { if (typeof dispose === 'function') dispose() } },
  inject(deps, callback) {
    if (!deps.includes('connection')) return
    callback({
      ...ctx,
      connection: {
        fetch: {
          register(route) {
            routes.set(route.path, route)
            return () => routes.delete(route.path)
          },
        },
      },
    })
  },
}
mod.apply(ctx)
assert.equal(tools.length, 2)
assert.ok(routes.has('/api/llm-detector/start'))
const callRoute = async (path, init = {}) => {
  const url = new URL(path, 'http://dsh.internal')
  const route = routes.get(url.pathname)
  assert.ok(route, `未找到路由 ${url.pathname}`)
  return route.fetch(new Request(url, { ...init, method: (init.method || 'GET').toUpperCase() }))
}

const boot = await (await callRoute('/api/llm-detector/bootstrap')).json()
assert.ok(boot.token)
// 错误档位应 400
{
  const bad = await callRoute('/api/llm-detector/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-llm-detector-token': boot.token },
    body: JSON.stringify({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 1234 }),
  })
  assert.equal(bad.status, 400)
  console.log('  ok  非法档位经路由返回 400')
}

const body = { provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 1, samples_per_round: 2, parallel: 1, includeReplies: true }
const started = await callRoute('/api/llm-detector/start', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-llm-detector-token': boot.token },
  body: JSON.stringify(body),
})
assert.equal(started.status, 200)
const { id } = await started.json()
assert.ok(id)
let snap
for (let i = 0; i < 200; i++) {
  await new Promise(r => setTimeout(r, 50))
  snap = await (await callRoute(`/api/llm-detector/job?id=${encodeURIComponent(id)}`)).json()
  if (snap.status !== 'running' && snap.status !== 'cancelling') break
}
assert.equal(snap.status, 'complete', `检测未完成：${snap.status} ${snap.error}`)
assert.equal(snap.options.mode, 'pair')
assert.equal(snap.options.longChars, 2000)
assert.equal(snap.rounds.length, 2, 'pair 一轮应有两批')
assert.deepEqual(snap.rounds.map(r => r.batch), ['short', 'long'])
assert.equal(callCount, 4, 'pair 一轮 2 样本 = 4 次调用')
assert.equal(longPromptSeen.length, 2, '应发出 2 次长提示词')
assert.ok(longPromptSeen.every(len => len >= 2000))
const lc = snap.long_context
assert.ok(Array.isArray(lc) && lc.length === 1)
assert.equal(lc[0].mode, 'pair')
assert.equal(lc[0].chars, 2000)
assert.equal(lc[0].short_batch.samples, 2)
assert.equal(lc[0].long_batch.samples, 2)
assert.ok(['stable', 'length-drift', 'undetermined'].includes(lc[0].verdict))
assert.ok(lc[0].comparison && typeof lc[0].comparison.hellinger === 'number')
// 同一轮短批与长批题面一致（去掉背景后）
const shortPrompts = snap.rounds[0].samples.map(s => s.prompt)
const longPrompts = snap.rounds[1].samples.map(s => s.prompt)
shortPrompts.forEach((prompt, index) => {
  assert.ok(longPrompts[index].endsWith(prompt), '长批提示词应以短批原题结尾')
  assert.ok(longPrompts[index].length >= prompt.length + 2000)
  assert.equal(/\d/.test(longPrompts[index].slice(0, longPrompts[index].length - prompt.length)), false, '背景部分不应含阿拉伯数字')
})
console.log('  ok  HTTP 路由 pair 检测全链路：2 批 / 4 次调用 / 长提示词 2 次 / 结论三态')

// 历史记录应带 detect_mode 与 long_chars
const hist = await (await callRoute('/api/llm-detector/history?kind=fingerprint&limit=5')).json()
assert.ok(hist.items.length >= 1)
const item = hist.items.find(it => it.id === id)
assert.ok(item, '历史里应有本次检测')
assert.equal(item.detect_mode, 'pair')
assert.equal(item.long_chars, 2000)
await new Promise(r => setTimeout(r, 100))
const rawHistory = JSON.parse(await readFile(process.env.DSH_LLM_DETECTOR_HISTORY_FILE, 'utf8'))
assert.ok(rawHistory.entries.some(e => e.id === id && e.long_context))
console.log('  ok  历史记录含 detect_mode / long_chars 与 long_context 快照')

// 默认 includeReplies=false 时，经 HTTP 路由返回的快照与历史里都不带 numbers/counts/lastDigits
{
  const startedClosed = await callRoute('/api/llm-detector/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-llm-detector-token': boot.token },
    body: JSON.stringify({ provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 1, samples_per_round: 2, parallel: 1, includeReplies: false }),
  })
  assert.equal(startedClosed.status, 200)
  const closedId = (await startedClosed.json()).id
  let closedSnap
  for (let i = 0; i < 200; i++) {
    await new Promise(r => setTimeout(r, 50))
    closedSnap = await (await callRoute(`/api/llm-detector/job?id=${encodeURIComponent(closedId)}`)).json()
    if (closedSnap.status !== 'running' && closedSnap.status !== 'cancelling') break
  }
  assert.equal(closedSnap.status, 'complete')
  const lcText = JSON.stringify(closedSnap.long_context)
  assert.equal(lcText.includes('"numbers"'), false, '关闭回复时不应返回 numbers')
  assert.equal(lcText.includes('"counts"'), false, '关闭回复时不应返回 counts')
  assert.equal(lcText.includes('"lastDigits"'), false, '关闭回复时不应返回 lastDigits')
  assert.ok(closedSnap.long_context[0].short_batch.numbersCount > 0, '保留 numbersCount 计数')
  const closedHistItem = await (await callRoute(`/api/llm-detector/history/item?id=${encodeURIComponent(closedId)}`)).json()
  assert.equal(JSON.stringify(closedHistItem.long_context).includes('"numbers"'), false, '历史读取同样裁剪')
  console.log('  ok  HTTP 默认关闭回复：快照与历史均不含 numbers/counts/lastDigits')
}


// 工具 schema 子集校验（与 routes-test 同口径）
for (const tool of tools) {
  const queue = [{ node: tool.output.schema, path: `${tool.name}.output.schema` }]
  while (queue.length) {
    const { node, path } = queue.pop()
    assert.ok(node && typeof node === 'object' && !Array.isArray(node), `${path} 必须是 schema 对象`)
    if (node.type !== undefined) assert.equal(typeof node.type, 'string', `${path}.type 必须是单一字符串`)
    for (const key of ['properties']) {
      if (node[key]) for (const [name, child] of Object.entries(node[key])) queue.push({ node: child, path: `${path}.${key}.${name}` })
    }
    if (node.items) queue.push({ node: node.items, path: `${path}.items` })
    for (const [i, branch] of (node.oneOf ?? []).entries()) queue.push({ node: branch, path: `${path}.oneOf[${i}]` })
  }
}
console.log('  ok  两个工具的输出 schema 符合 DSH 子集约束')

// 工具级：llm_fingerprint.execute 的 pair 模式必须只返回 schema 声明的键，long_context 为 JSON 字符串
{
  const fingerprintTool = tools.find(t => t.name === 'llm_fingerprint')
  const declared = new Set(Object.keys(fingerprintTool.output.schema.properties))
  const out = await fingerprintTool.execute(
    { action: 'detect', provider: 'mock', model: 'mock-model', mode: 'pair', long_chars: 2000, rounds: 1, samples_per_round: 2, parallel: 1, include_replies: false },
    { signal: undefined },
  )
  for (const key of Object.keys(out)) {
    assert.ok(declared.has(key), `工具输出包含未声明键: ${key}`)
  }
  assert.equal(out.action, 'detect')
  assert.equal(out.mode, 'pair')
  assert.equal(out.long_chars, 2000)
  assert.equal(typeof out.long_context, 'string')
  const parsed = JSON.parse(out.long_context)
  assert.equal(parsed.length, 1)
  assert.ok(['stable', 'length-drift', 'undetermined'].includes(parsed[0].verdict))
  const rendered = fingerprintTool.output.render({}, out)
  const text = rendered[0].text
  assert.ok(text.includes('pair'), '渲染文本应包含检测模式')
  assert.ok(text.includes('长上下文比对'), '渲染文本应包含长上下文比对段')
  console.log('  ok  工具 llm_fingerprint.execute pair 模式：输出键 ⊆ schema / long_context 为字符串 / render 正常')
}

await rm(work, { recursive: true, force: true })
console.log('\nLONGCTX E2E PASS')
