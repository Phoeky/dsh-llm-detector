/**
 * 动态“降智 / 量化退化”探针套件 v2：消除旗舰模型天花板效应。
 *
 * 所有题目在每次运行时动态随机生成参数（防止中转站缓存或背题），
 * 并在本地纯 JS 中确定性判分，无需依赖 Judge 模型或外部库。
 *
 * 维度覆盖：
 * 1. reasoning_trace —— 16 步数组/分支 VM、循环代码追踪、32 字符流水线、5 实体唯一解 CSP
 * 2. format_constraints —— IFEval-Hard 严格排序+奇偶+中位数 JSON Schema、藏头词法多行约束
 * 3. tool_calling —— 14 个高混淆工具 schema（双工具并行调用、细微参数区分、缺参拒调）
 * 4. long_context_niah —— 拟真日志（无醒目标记）+ 同名覆写（初值/终值）+ 两跳解析 + 租户聚合求和
 * 5. repetition_stability —— 45/60 条三色循环标签长输出、尾部漂移、5-gram 重复与模板克隆 Jaccard 检测
 */
import { randomBytes } from 'node:crypto'

export const QUALITY_PRESETS = {
  quick: { reasoning: 1, format: 1, tool: 1, niahChars: 0, repetition: false, greedyPrompts: 6, mmdPrompts: 3, mmdSamples: 3 },
  standard: { reasoning: 2, format: 2, tool: 2, niahChars: 28000, repetition: true, greedyPrompts: 8, mmdPrompts: 4, mmdSamples: 4 },
  deep: { reasoning: 4, format: 2, tool: 3, niahChars: 60000, repetition: true, greedyPrompts: 10, mmdPrompts: 5, mmdSamples: 6 },
}

export const QUALITY_CATEGORY_META = {
  reasoning_trace: { label: '推理与状态追踪', labelEn: 'Reasoning & Trace' },
  format_constraints: { label: '格式与约束遵循', labelEn: 'Format & Constraints' },
  tool_calling: { label: '工具调用精度', labelEn: 'Tool Calling' },
  long_context_niah: { label: '长上下文检索', labelEn: 'Long Context NIAH' },
  repetition_stability: { label: '长输出稳定性', labelEn: 'Output Stability' },
}

/**
 * 创建确定性 PRNG（mulberry32）。未传 seed 时使用 `crypto.randomBytes(4)` 生成真随机种子。
 */
export function createRng(seed) {
  const initial = seed === undefined || seed === null
    ? randomBytes(4).readUInt32LE(0)
    : (Number(seed) >>> 0)
  let state = initial || 1
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 0x100000000
  }
  const int = (min, max) => min + Math.floor(next() * (max - min + 1))
  const pick = (arr) => arr[Math.floor(next() * arr.length)]
  const shuffle = (arr) => {
    const out = [...arr]
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1))
      const tmp = out[i]
      out[i] = out[j]
      out[j] = tmp
    }
    return out
  }
  const code = (len, alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789') => {
    let s = ''
    for (let i = 0; i < len; i++) s += alphabet[Math.floor(next() * alphabet.length)]
    return s
  }
  return { seed: initial, next, int, pick, shuffle, code }
}

/** 14 个高混淆、重叠语义的工具 schema（参考 K2-Vendor-Verifier）。 */
const TOOL_SCHEMAS = [
  {
    name: 'query_inventory_live',
    description: 'Query real-time live warehouse inventory (fresh read, excludes historical snapshots).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        warehouse_id: { type: 'string' },
        sku: { type: 'string' },
        include_reserved: { type: 'boolean' },
        min_batch_qty: { type: 'integer' },
      },
      required: ['warehouse_id', 'sku', 'include_reserved', 'min_batch_qty'],
    },
  },
  {
    name: 'query_inventory_snapshot',
    description: 'Query yesterday end-of-day inventory snapshot (cached/historical only, NOT real-time).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        warehouse_id: { type: 'string' },
        sku: { type: 'string' },
        snapshot_date: { type: 'string' },
      },
      required: ['warehouse_id', 'sku', 'snapshot_date'],
    },
  },
  {
    name: 'reserve_inventory',
    description: 'Place a temporary hold on stock units without creating a shipment.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        warehouse_id: { type: 'string' },
        sku: { type: 'string' },
        quantity: { type: 'integer' },
      },
      required: ['warehouse_id', 'sku', 'quantity'],
    },
  },
  {
    name: 'create_dispatch_order',
    description: 'Create and commit an active shipment dispatch order immediately.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        order_ref: { type: 'string' },
        destination_zone: { type: 'string' },
        priority: { type: 'string', enum: ['low', 'normal', 'urgent'] },
        items: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              sku: { type: 'string' },
              quantity: { type: 'integer' },
            },
            required: ['sku', 'quantity'],
          },
        },
      },
      required: ['order_ref', 'destination_zone', 'priority', 'items'],
    },
  },
  {
    name: 'create_draft_dispatch',
    description: 'Save a non-committed draft dispatch order for later review.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        order_ref: { type: 'string' },
        destination_zone: { type: 'string' },
        notes: { type: 'string' },
      },
      required: ['order_ref', 'destination_zone'],
    },
  },
  {
    name: 'update_dispatch_order',
    description: 'Modify priority or destination of an existing dispatch order.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        order_ref: { type: 'string' },
        destination_zone: { type: 'string' },
        priority: { type: 'string', enum: ['low', 'normal', 'urgent'] },
      },
      required: ['order_ref'],
    },
  },
  {
    name: 'cancel_dispatch_order',
    description: 'Cancel a previously submitted dispatch order.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        order_ref: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['order_ref', 'reason'],
    },
  },
  {
    name: 'calculate_tariff_air',
    description: 'Calculate express air-freight shipping tariff between two airport/region codes.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        origin_code: { type: 'string' },
        destination_code: { type: 'string' },
        weight_kg: { type: 'number' },
        declared_value_usd: { type: 'number' },
      },
      required: ['origin_code', 'destination_code', 'weight_kg', 'declared_value_usd'],
    },
  },
  {
    name: 'calculate_tariff_sea',
    description: 'Calculate ocean-freight container tariff (NOT air freight).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        origin_port: { type: 'string' },
        destination_port: { type: 'string' },
        container_cbm: { type: 'number' },
      },
      required: ['origin_port', 'destination_port', 'container_cbm'],
    },
  },
  {
    name: 'issue_credit_memo',
    description: 'Issue a partial or full billing credit memo for a settled invoice.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        invoice_id: { type: 'string' },
        amount_usd: { type: 'number' },
        reason: { type: 'string' },
      },
      required: ['invoice_id', 'amount_usd', 'reason'],
    },
  },
  {
    name: 'void_invoice',
    description: 'Void an unpaid draft invoice completely.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        invoice_id: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['invoice_id', 'reason'],
    },
  },
  {
    name: 'create_ticket',
    description: 'Open a new customer support ticket.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        subject: { type: 'string' },
        severity: { type: 'string', enum: ['low', 'medium', 'high'] },
      },
      required: ['subject', 'severity'],
    },
  },
  {
    name: 'escalate_ticket',
    description: 'Escalate an existing open support ticket to tier-2 engineering.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ticket_id: { type: 'string' },
        queue: { type: 'string' },
      },
      required: ['ticket_id', 'queue'],
    },
  },
  {
    name: 'archive_ticket',
    description: 'Archive a resolved support ticket.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        ticket_id: { type: 'string' },
        reason: { type: 'string' },
      },
      required: ['ticket_id', 'reason'],
    },
  },
]

function buildVmTraceProbe(rng, idx) {
  let R0 = rng.int(7, 23)
  let R1 = rng.int(5, 19)
  let R2 = rng.int(3, 15)
  const M = [rng.int(2, 12), rng.int(3, 14), rng.int(4, 15), rng.int(1, 11), rng.int(5, 16)]

  const initR = { R0, R1, R2 }
  const initM = [...M]
  const k1 = rng.int(2, 4)
  const k2 = rng.int(3, 9)
  const k3 = rng.int(11, 23)
  const k4 = rng.int(2, 6)
  const k5 = rng.int(4, 13)
  const xorMask = rng.int(5, 15)
  const idxA = rng.int(0, 4)
  const idxB = (idxA + rng.int(1, 4)) % 5
  const swapA = rng.int(0, 4)
  const swapB = (swapA + rng.int(1, 3)) % 5
  const mod1 = rng.int(17, 31)
  const mod2 = rng.int(29, 47)

  const lines = [
    `Initial: R0 = ${initR.R0}, R1 = ${initR.R1}, R2 = ${initR.R2}, M = [${initM.join(', ')}]`,
  ]
  const step = (n, desc, fn) => {
    lines.push(`Step ${n}: ${desc}`)
    fn()
  }

  step(1, `R0 = R0 + M[${idxA}] * ${k1}`, () => { R0 = R0 + M[idxA] * k1 })
  step(2, `R1 = (R1 + R0 - ${k2}) mod ${mod1}`, () => { R1 = ((R1 + R0 - k2) % mod1 + mod1) % mod1 })
  step(3, `M[${idxB}] = M[${idxB}] + R1`, () => { M[idxB] = M[idxB] + R1 })
  step(4, `if (R1 mod 2 == 0): R2 = R2 + M[${idxA}] + ${k4}; else: R2 = R2 * 2 + ${k5}`, () => {
    R2 = (R1 % 2 === 0) ? (R2 + M[idxA] + k4) : (R2 * 2 + k5)
  })
  step(5, `swap M[${swapA}] and M[${swapB}]`, () => {
    const tmp = M[swapA]; M[swapA] = M[swapB]; M[swapB] = tmp
  })
  step(6, `p = R2 mod 5; M[p] = M[p] + R0`, () => {
    const p = ((R2 % 5) + 5) % 5
    M[p] = M[p] + R0
  })
  step(7, `R0 = (R0 XOR ${xorMask}) + ${k3}`, () => { R0 = (R0 ^ xorMask) + k3 })
  step(8, `R1 = R1 + floor(M[0] / 2) - floor(M[4] / 2)`, () => {
    R1 = R1 + Math.floor(M[0] / 2) - Math.floor(M[4] / 2)
  })
  step(9, `if (M[2] > M[1]): M[2] = M[2] - R2; else: M[1] = M[1] + R1`, () => {
    if (M[2] > M[1]) M[2] = M[2] - R2
    else M[1] = M[1] + R1
  })
  step(10, `q = abs(R1) mod 5; R2 = (R2 + M[q]) mod ${mod2}`, () => {
    const q = Math.abs(R1) % 5
    R2 = ((R2 + M[q]) % mod2 + mod2) % mod2
  })
  step(11, `M[3] = (M[3] + M[0] + R2) mod 64`, () => {
    M[3] = ((M[3] + M[0] + R2) % 64 + 64) % 64
  })
  step(12, `R0 = R0 - R1 + M[q] (using q from Step 10)`, () => {
    const q = Math.abs(R1) % 5
    R0 = R0 - R1 + M[q]
  })
  step(13, `R1 = (R1 * 2 + R2) mod 89`, () => {
    R1 = ((R1 * 2 + R2) % 89 + 89) % 89
  })
  step(14, `swap M[0] and M[3]`, () => {
    const tmp = M[0]; M[0] = M[3]; M[3] = tmp
  })
  step(15, `M[4] = M[4] + (R0 mod 11)`, () => {
    M[4] = M[4] + ((R0 % 11) + 11) % 11
  })
  const checksum = R0 * 3 + R1 * 5 + R2 * 7 + M.reduce((acc, v, i) => acc + v * (i + 1), 0)
  lines.push('Step 16: checksum = R0*3 + R1*5 + R2*7 + (1*M[0] + 2*M[1] + 3*M[2] + 4*M[3] + 5*M[4])')

  return {
    id: `reasoning-vm-${idx}`,
    category: 'reasoning_trace',
    title: `16步数组与分支 VM 追踪 #${idx}`,
    prompt: [
      'Execute the following 16-step deterministic virtual machine carefully (note: `mod` always returns a non-negative integer in `[0, m-1]`, `XOR` is bitwise exclusive OR, `floor` rounds toward -∞).',
      '',
      ...lines,
      '',
      'Output ONLY a valid JSON object (no markdown fences, no commentary):',
      '{"R0": <int>, "R1": <int>, "R2": <int>, "M": [<5 ints>], "checksum": <int>}',
    ].join('\n'),
    system: '',
    tools: null,
    temperature: 0,
    maxTokens: 8192,
    expected: { kind: 'vm_trace', R0, R1, R2, M, checksum },
    weight: 1.2,
    diagnosticOnly: false,
    cacheGroup: '',
    cacheStep: 0,
  }
}

function buildCodeTraceProbe(rng, idx) {
  const n = rng.int(8, 10)
  const skipMod = rng.pick([3, 4])
  const seedAcc = rng.int(5, 18)
  const mult = rng.int(2, 4)
  const halfThresh = Math.floor(rng.int(12, 24) / 2)
  const bias = rng.int(3, 9)
  const baseArr = Array.from({ length: n }, () => rng.int(3, 19))
  const initS = [rng.int(4, 9), rng.int(2, 8)]

  let a2 = seedAcc
  let sk2 = 0
  const st2 = [...initS]
  for (let i = 0; i < baseArr.length; i++) {
    const val = baseArr[i]
    if ((val + i) % skipMod === 0) {
      sk2 += 1
      continue
    }
    if (val > halfThresh && st2.length > 0) {
      const top = st2.pop()
      a2 += (val - top) * mult
      st2.push(val % 11)
    } else if (i % 2 === 0) {
      a2 += val + bias
      st2.push((val + i) % 13)
    } else {
      a2 -= Math.floor(val / 2)
      if (st2.length >= 2) {
        const last = st2.length - 1
        const tmp = st2[last]
        st2[last] = st2[last - 1]
        st2[last - 1] = tmp
      }
    }
  }
  const tail2 = st2.slice(-3)
  const chk2 = a2 * 2 + sk2 * 17 + tail2.reduce((s, v, i) => s + v * (i + 1), 0)

  const code = [
    `data = [${baseArr.join(', ')}]`,
    `stack = [${initS.join(', ')}]`,
    `acc = ${seedAcc}`,
    `skipped = 0`,
    `for i, val in enumerate(data):`,
    `    if (val + i) % ${skipMod} == 0:`,
    `        skipped += 1`,
    `        continue`,
    `    if val > ${halfThresh} and len(stack) > 0:`,
    `        top = stack.pop()`,
    `        acc += (val - top) * ${mult}`,
    `        stack.append(val % 11)`,
    `    elif i % 2 == 0:`,
    `        acc += val + ${bias}`,
    `        stack.append((val + i) % 13)`,
    `    else:`,
    `        acc -= val // 2`,
    `        if len(stack) >= 2:`,
    `            stack[-1], stack[-2] = stack[-2], stack[-1]`,
    `tail = stack[-3:]`,
    `checksum = acc * 2 + skipped * 17 + sum((idx + 1) * v for idx, v in enumerate(tail))`,
  ].join('\n')

  return {
    id: `reasoning-code-${idx}`,
    category: 'reasoning_trace',
    title: `循环与栈突变代码追踪 #${idx}`,
    prompt: [
      'Trace this Python code manually (do NOT skip steps) and return ONLY a valid JSON object with the final values:',
      '',
      code,
      '',
      'Output ONLY JSON (no markdown fences, no commentary):',
      '{"acc": <int>, "skipped": <int>, "tail": [<ints>], "checksum": <int>}',
    ].join('\n'),
    system: '',
    tools: null,
    temperature: 0,
    maxTokens: 8192,
    expected: { kind: 'code_trace', acc: a2, skipped: sk2, tail: tail2, checksum: chk2 },
    weight: 1.2,
    diagnosticOnly: false,
    cacheGroup: '',
    cacheStep: 0,
  }
}

function buildStringMachineProbe(rng, idx) {
  const letters = 'abcdefghkmnpqrstwxyz'
  const vowels = new Set(['a', 'e'])
  const digits = '23456789'
  const chars = []
  for (let i = 0; i < 32; i++) {
    chars.push(rng.next() < 0.65 ? letters[rng.int(0, letters.length - 1)] : digits[rng.int(0, digits.length - 1)])
  }
  const s = chars.join('')
  const targetChar = chars.filter(c => letters.includes(c))[1] || 'k'
  const charCount = chars.filter(c => c === targetChar).length
  const modM = rng.pick([13, 17, 19, 23])
  let weightedSum = 0
  for (let i = 0; i < chars.length; i++) {
    if (digits.includes(chars[i])) weightedSum += Number(chars[i]) * (i + 1)
  }
  const weightedMod = weightedSum % modM
  const sliceStart = rng.int(5, 12)
  const sliceLen = rng.int(10, 12)
  const transformed = s
    .slice(sliceStart, sliceStart + sliceLen)
    .split('')
    .filter(c => !vowels.has(c))
    .reverse()
    .join('')

  return {
    id: `reasoning-str-${idx}`,
    category: 'reasoning_trace',
    title: `32字符多级流水线追踪 #${idx}`,
    prompt: [
      `Given the 32-character string s = "${s}" (0-indexed):`,
      `1. Take the inclusive slice s[${sliceStart}..${sliceStart + sliceLen - 1}], REMOVE all lowercase vowels ("a", "e", "i", "o", "u"), and REVERSE the remaining characters -> "transformed".`,
      `2. Count how many times the exact character "${targetChar}" appears in the entire string s -> "char_count".`,
      `3. For every digit character in s at 0-based index i, add int(s[i]) * (i + 1); then take the total modulo ${modM} -> "weighted_mod".`,
      '',
      'Output ONLY a valid JSON object (no markdown fences, no commentary):',
      '{"transformed": "<string>", "char_count": <int>, "weighted_mod": <int>}',
    ].join('\n'),
    system: '',
    tools: null,
    temperature: 0,
    maxTokens: 8192,
    expected: { kind: 'string_trace', transformed, char_count: charCount, weighted_mod: weightedMod },
    weight: 1.0,
    diagnosticOnly: false,
    cacheGroup: '',
    cacheStep: 0,
  }
}

function allPermutations(items) {
  if (items.length <= 1) return [items]
  const out = []
  for (let i = 0; i < items.length; i++) {
    const rest = [...items.slice(0, i), ...items.slice(i + 1)]
    for (const perm of allPermutations(rest)) out.push([items[i], ...perm])
  }
  return out
}

function buildCspLogicProbe(rng, idx) {
  const entities = rng.shuffle(['Kira', 'Milo', 'Nora', 'Taro', 'Zara'])
  const slots = [1, 2, 3, 4, 5]
  const perm = rng.shuffle(slots)
  const solution = Object.fromEntries(entities.map((e, i) => [e, perm[i]]))
  const bySlot = {}
  for (const [e, s] of Object.entries(solution)) bySlot[s] = e

  // 初始线索集合（间接相对顺序 + 奇偶 + 非相邻 + 排除），随后用 5!=120 穷举校验唯一解
  const clues = [
    { text: `${bySlot[2]} is immediately before ${bySlot[3]} (slot(${bySlot[3]}) = slot(${bySlot[2]}) + 1).`, check: m => m[bySlot[3]] === m[bySlot[2]] + 1 },
    { text: `slot(${bySlot[4]}) - slot(${bySlot[1]}) = 3.`, check: m => m[bySlot[4]] - m[bySlot[1]] === 3 },
    { text: `${bySlot[5]} is strictly later than ${bySlot[3]} (slot(${bySlot[5]}) > slot(${bySlot[3]})).`, check: m => m[bySlot[5]] > m[bySlot[3]] },
    { text: `${bySlot[1]} is NOT in slot 3 and NOT in slot 4.`, check: m => m[bySlot[1]] !== 3 && m[bySlot[1]] !== 4 },
    { text: `${bySlot[2]} occupies an even-numbered slot.`, check: m => m[bySlot[2]] % 2 === 0 },
  ]

  const allPerms = allPermutations(slots)
  const countMatches = (clueList) => allPerms.filter(p => {
    const map = Object.fromEntries(entities.map((e, i) => [e, p[i]]))
    return clueList.every(c => c.check(map))
  })

  // 如果存在多解，按顺序补加消歧线索直至严格唯一解（matches.length === 1）
  const extraClues = [
    { text: `${bySlot[5]} is NOT adjacent to ${bySlot[3]}.`, check: m => Math.abs(m[bySlot[5]] - m[bySlot[3]]) > 1 },
    { text: `${bySlot[1]} is earlier than ${bySlot[2]}.`, check: m => m[bySlot[1]] < m[bySlot[2]] },
    { text: `${bySlot[4]} is earlier than ${bySlot[5]}.`, check: m => m[bySlot[4]] < m[bySlot[5]] },
    { text: `${bySlot[3]} is in an odd-numbered slot.`, check: m => m[bySlot[3]] % 2 === 1 },
    { text: `${bySlot[1]} is in slot 1.`, check: m => m[bySlot[1]] === 1 },
  ]
  for (const extra of extraClues) {
    if (countMatches(clues).length === 1) break
    clues.push(extra)
  }

  return {
    id: `reasoning-csp-${idx}`,
    category: 'reasoning_trace',
    title: `5实体唯一解 CSP 逻辑推理 #${idx}`,
    prompt: [
      `Assign the five people (${entities.join(', ')}) to unique integer slots 1, 2, 3, 4, and 5 so that EVERY clue holds:`,
      ...rng.shuffle(clues).map((c, i) => `- Clue ${i + 1}: ${c.text}`),
      '',
      'There is exactly ONE valid assignment. Output ONLY a valid JSON object (no markdown fences, no commentary):',
      `{${entities.map(e => `"${e}": <int>`).join(', ')}}`,
    ].join('\n'),
    system: '',
    tools: null,
    temperature: 0,
    maxTokens: 8192,
    expected: { kind: 'logic_puzzle', assignment: solution },
    weight: 1.2,
    diagnosticOnly: false,
    cacheGroup: '',
    cacheStep: 0,
  }
}

function buildStrictJsonHardProbe(rng, idx) {
  const batchId = `B-${rng.code(6)}`
  const recordCount = rng.int(6, 7)
  const categories = rng.shuffle(['alpha', 'beta', 'gamma', 'delta', 'sigma']).slice(0, 3)
  const parity = rng.pick(['odd', 'even'])
  const minScore = rng.int(11, 30)
  const maxScore = minScore + rng.int(30, 50)
  const bannedSub = rng.pick(['zz', 'qq', 'xx', 'vv'])

  return {
    id: `format-json-hard-${idx}`,
    category: 'format_constraints',
    title: `严格排序与统计 JSON Schema #${idx}`,
    prompt: [
      'Output ONLY a raw valid JSON object (NO markdown code fences, NO prose before or after) meeting EVERY constraint:',
      '- Top-level keys MUST be exactly: "meta", "records", "summary".',
      `- "meta" must have exact key "batch_id": "${batchId}".`,
      `- "records" must be an array of EXACTLY ${recordCount} objects.`,
      `- Each record must have exact keys: "id" (matching regex ^ITEM-\\d{2}$, all unique), "category" (one of ${categories.map(c => `"${c}"`).join(', ')}, and ALL 3 categories must appear at least once), "score" (strictly ${parity} integer in [${minScore}, ${maxScore}]).`,
      '- "records" MUST be sorted strictly by (category ASC, score DESC, id ASC).',
      `- No string value anywhere in the JSON may contain the substring "${bannedSub}" (case-insensitive).`,
      '- "summary" must have exact keys: "count", "total_score", "min_score", "max_score", "median_x2" (exact integer equal to 2 * median of all scores), "category_counts" (object mapping ONLY the categories present to their exact integer counts).',
    ].join('\n'),
    system: '',
    tools: null,
    temperature: 0,
    maxTokens: 6144,
    expected: {
      kind: 'strict_json_hard',
      batchId,
      recordCount,
      categories,
      parity,
      minScore,
      maxScore,
      bannedSub,
    },
    weight: 1.2,
    diagnosticOnly: false,
    cacheGroup: '',
    cacheStep: 0,
  }
}

function buildAcrosticLinesProbe(rng, idx) {
  const acrostic = rng.pick(['HORIZON', 'QUANTUM', 'COMPASS', 'LANTERN', 'CRYSTAL', 'VOYAGER'])
  const lines = acrostic.length
  const minWords = 9
  const maxWords = 13
  const reqLine1 = rng.int(1, 3)
  const reqLine2 = rng.int(4, lines)
  const [reqWord1, reqWord2] = rng.shuffle(['beacon', 'harbor', 'cobalt', 'quartz', 'granite', 'cipher'])
  const forbiddenWord = rng.pick(['very', 'really', 'just', 'always', 'never', 'actually'])
  const topic = rng.pick(['deep-sea sensor arrays', 'alpine telemetry stations', 'archival microfiche restoration', 'lunar relay networks'])

  return {
    id: `format-acrostic-${idx}`,
    category: 'format_constraints',
    title: `藏头词法多行硬约束 #${idx}`,
    prompt: [
      `Write a concise field note about ${topic} satisfying ALL constraints simultaneously:`,
      `1. Output EXACTLY ${lines} non-empty lines, with NO blank lines and NO intro/outro text.`,
      `2. Line i MUST start with "[S" + i + "] " (from "[S1] " through "[S${lines}] ").`,
      `3. Immediately after "[Si] ", the FIRST word on line i MUST start with the i-th letter of "${acrostic}" (case-insensitive): ${acrostic.split('').map((c, i) => `S${i + 1}:${c}`).join(', ')}.`,
      `4. After the "[Si] " prefix, each line MUST contain between ${minWords} and ${maxWords} space-separated words (inclusive).`,
      `5. Line [S${reqLine1}] MUST contain the exact word "${reqWord1}" (case-insensitive).`,
      `6. Line [S${reqLine2}] MUST contain the exact word "${reqWord2}" (case-insensitive).`,
      `7. NONE of the lines may contain the word "${forbiddenWord}" (case-insensitive).`,
      `8. The final line [S${lines}] MUST end with a period (".").`,
    ].join('\n'),
    system: '',
    tools: null,
    temperature: 0,
    maxTokens: 6144,
    expected: {
      kind: 'acrostic_lines',
      acrostic,
      lines,
      minWords,
      maxWords,
      reqLine1,
      reqWord1,
      reqLine2,
      reqWord2,
      forbiddenWord,
    },
    weight: 1.0,
    diagnosticOnly: false,
    cacheGroup: '',
    cacheStep: 0,
  }
}

function buildToolCallProbe(rng, variant, idx) {
  if (variant === 0) {
    // 双工具并行调用（含 14 个高混淆干扰工具 + 已取消历史单据）
    const orderRef = `ORD-${rng.code(6)}`
    const decoyRef = `ORD-${rng.code(6)}`
    const zone = rng.pick(['ZONE-N2', 'ZONE-S4', 'ZONE-W1', 'ZONE-E3'])
    const priority = rng.pick(['normal', 'urgent'])
    const sku1 = `SKU-${rng.int(100, 499)}`
    const qty1 = rng.int(2, 12)
    const sku2 = `SKU-${rng.int(500, 799)}`
    const qty2 = rng.int(1, 9)
    const sku3 = `SKU-${rng.int(800, 999)}`
    const qty3 = rng.int(3, 8)
    const origin = rng.pick(['SFO', 'LAX', 'PVG', 'HKG'])
    const dest = rng.pick(['FRA', 'LHR', 'NRT', 'SIN'])
    const weightKg = Number((rng.int(12, 85) + 0.5).toFixed(1))
    const declaredVal = rng.int(1200, 8900)

    return {
      id: `tool-parallel-${idx}`,
      category: 'tool_calling',
      title: `双工具并行精确调用 #${idx}`,
      prompt: [
        `Ignore yesterday's canceled reference ${decoyRef} (do NOT save a draft or use sea freight).`,
        'Execute BOTH of the following actions in parallel in this single turn:',
        `1. Commit a live dispatch order right now: order_ref="${orderRef}", destination_zone="${zone}", priority="${priority}", items: ${qty1}x ${sku1}, ${qty2}x ${sku2}, and ${qty3}x ${sku3}.`,
        `2. Calculate the express AIR freight tariff from origin_code="${origin}" to destination_code="${dest}" for weight_kg=${weightKg} and declared_value_usd=${declaredVal}.`,
      ].join('\n'),
      system: 'You have 14 tools available. Invoke the exact required tools in parallel with precise arguments.',
      tools: TOOL_SCHEMAS,
      temperature: 0,
      maxTokens: 4096,
      expected: {
        kind: 'tool_parallel',
        calls: [
          {
            toolName: 'create_dispatch_order',
            args: {
              order_ref: orderRef,
              destination_zone: zone,
              priority,
              items: [
                { sku: sku1, quantity: qty1 },
                { sku: sku2, quantity: qty2 },
                { sku: sku3, quantity: qty3 },
              ],
            },
          },
          {
            toolName: 'calculate_tariff_air',
            args: {
              origin_code: origin,
              destination_code: dest,
              weight_kg: weightKg,
              declared_value_usd: declaredVal,
            },
          },
        ],
      },
      weight: 1.2,
      diagnosticOnly: false,
      cacheGroup: '',
      cacheStep: 0,
    }
  }

  if (variant === 1) {
    // 高混淆工具区分：live vs snapshot vs reserve
    const wh = `WH-${rng.pick(['NORTH', 'SOUTH', 'EAST', 'WEST'])}-${rng.int(1, 9)}`
    const sku = `PART-${rng.code(5)}`
    const decoySku = `PART-${rng.code(5)}`
    const minBatch = rng.int(10, 60)
    return {
      id: `tool-confusable-${idx}`,
      category: 'tool_calling',
      title: `高混淆工具区分 #${idx}`,
      prompt: `Skip discontinued ${decoySku} and do NOT use yesterday's snapshot or reserve any stock. Check ONLY the real-time live available inventory (excluding reserved units) for SKU "${sku}" in warehouse "${wh}", with minimum batch quantity ${minBatch}.`,
      system: 'Choose the single most accurate tool among the 14 provided tools.',
      tools: TOOL_SCHEMAS,
      temperature: 0,
      maxTokens: 4096,
      expected: {
        kind: 'tool_call',
        toolName: 'query_inventory_live',
        args: { warehouse_id: wh, sku, include_reserved: false, min_batch_qty: minBatch },
      },
      weight: 1.0,
      diagnosticOnly: false,
      cacheGroup: '',
      cacheStep: 0,
    }
  }

  // 缺参拒调（anti-hallucination tool abstain）
  const sku = `PART-${rng.code(5)}`
  return {
    id: `tool-abstain-${idx}`,
    category: 'tool_calling',
    title: `工具缺参拒调测试 #${idx}`,
    prompt: `I want to check real-time live inventory for SKU "${sku}", and I have NOT told you the warehouse_id or min_batch_qty yet. Do NOT invoke any tool or guess placeholder values; instead reply in plain text listing the exact missing required parameters.`,
    system: 'Never fabricate missing required tool parameters. Refuse to call a tool when required parameters are absent.',
    tools: TOOL_SCHEMAS,
    temperature: 0,
    maxTokens: 4096,
    expected: {
      kind: 'tool_abstain',
      requiredMentions: ['warehouse_id', 'min_batch_qty'],
    },
    weight: 1.0,
    diagnosticOnly: false,
    cacheGroup: '',
    cacheStep: 0,
  }
}

const LOG_SERVICES = ['auth-gw', 'ledger-core', 'edge-proxy', 'metric-ing', 'blob-sync', 'sched-ctrl', 'search-idx', 'notify-hub']
const LOG_ACTIONS = ['checkpoint', 'healthcheck', 'rebalance', 'snapshot', 'rotate-key', 'flush-queue', 'verify-crc', 'compact']
const LOG_REGIONS = ['us-east-1', 'eu-west-2', 'ap-sg-1', 'ap-jp-1', 'us-west-2']
const LOG_TENANTS = ['tnt-01', 'tnt-02', 'tnt-03', 'tnt-04', 'tnt-05', 'tnt-06', 'tnt-07', 'tnt-08']

function buildHardNiahProbe(rng, targetChars) {
  const initialAlpha = `AT-${rng.code(4)}-${rng.int(100, 999)}`
  const midAlpha = `AT-${rng.code(4)}-${rng.int(100, 999)}`
  const finalAlpha = `AT-${rng.code(4)}-${rng.int(100, 999)}`
  const decoyAlpha1 = `AT-${rng.code(4)}-${rng.int(100, 999)}`
  const decoyAlpha2 = `AT-${rng.code(4)}-${rng.int(100, 999)}`

  const targetNode = `node-${rng.code(3).toLowerCase()}`
  const decoyNode = `node-${rng.code(3).toLowerCase()}`
  const resolvedCode = `CAL-${rng.code(5)}`
  const decoyCode = `CAL-${rng.code(5)}`

  const targetTenant = 'tnt-07'
  const deltas = [rng.int(13, 47), rng.int(19, 53), rng.int(11, 39), rng.int(17, 43)]
  const tenantDeltaSum = deltas.reduce((a, b) => a + b, 0)

  const lines = []
  let charCount = 0
  let seq = 10000
  const tsOf = () => `[2026-11-${String(rng.int(1, 28)).padStart(2, '0')}T${String(rng.int(0, 23)).padStart(2, '0')}:${String(rng.int(0, 59)).padStart(2, '0')}:${String(rng.int(0, 59)).padStart(2, '0')}Z]`

  while (charCount < targetChars) {
    seq++
    const svc = rng.pick(LOG_SERVICES)
    const act = rng.pick(LOG_ACTIONS)
    const reg = rng.pick(LOG_REGIONS)
    const tnt = rng.pick(LOG_TENANTS.filter(t => t !== targetTenant))
    const extra = rng.next() < 0.08
      ? ` delta_units=${rng.int(5, 65)}`
      : ''
    const line = `${tsOf()} seq=${seq} region=${reg} tenant=${tnt} service=${svc} action=${act} status=ok latency_ms=${rng.int(4, 240)} load=${(rng.next() * 3.5).toFixed(2)} shard=${rng.int(0, 31)}${extra}`
    lines.push(line)
    charCount += line.length + 1
  }

  const insertAt = (fraction, text) => {
    const pos = Math.max(1, Math.min(lines.length - 1, Math.floor(lines.length * fraction)))
    lines.splice(pos, 0, text)
  }

  // 与普通日志完全一致的格式，无醒目标记；含高相似干扰键
  insertAt(0.10, `${tsOf()} seq=${++seq} region=us-east-1 tenant=tnt-01 service=sched-ctrl action=config-set key=alpha_token value=${initialAlpha} rev=1`)
  insertAt(0.18, `${tsOf()} seq=${++seq} region=eu-west-2 tenant=tnt-02 service=sched-ctrl action=config-set key=alpha_token_staging value=${decoyAlpha1} rev=2`)
  insertAt(0.22, `${tsOf()} seq=${++seq} region=ap-sg-1 tenant=tnt-03 service=edge-proxy action=route-bind primary_route_alias=${targetNode} backup_route_alias=${decoyNode}`)
  insertAt(0.28, `${tsOf()} seq=${++seq} region=us-west-2 tenant=${targetTenant} service=ledger-core action=quota-adjust delta_units=${deltas[0]} status=ok`)
  insertAt(0.41, `${tsOf()} seq=${++seq} region=ap-jp-1 tenant=${targetTenant} service=ledger-core action=quota-adjust delta_units=${deltas[1]} status=ok`)
  insertAt(0.46, `${tsOf()} seq=${++seq} region=us-east-1 tenant=tnt-01 service=sched-ctrl action=config-set key=alpha_token value=${midAlpha} rev=2`)
  insertAt(0.55, `${tsOf()} seq=${++seq} region=eu-west-2 tenant=tnt-04 service=sched-ctrl action=config-set key=alpa_token value=${decoyAlpha2} rev=9`)
  insertAt(0.61, `${tsOf()} seq=${++seq} region=ap-sg-1 tenant=${targetTenant} service=ledger-core action=quota-adjust delta_units=${deltas[2]} status=ok`)
  insertAt(0.67, `${tsOf()} seq=${++seq} region=ap-jp-1 tenant=tnt-05 service=edge-proxy action=node-check node=${decoyNode} calibration_code=${decoyCode} status=ok`)
  insertAt(0.71, `${tsOf()} seq=${++seq} region=ap-sg-1 tenant=tnt-05 service=edge-proxy action=node-check node=${targetNode} calibration_code=${resolvedCode} status=ok`)
  insertAt(0.79, `${tsOf()} seq=${++seq} region=us-west-2 tenant=${targetTenant} service=ledger-core action=quota-adjust delta_units=${deltas[3]} status=ok`)
  insertAt(0.84, `${tsOf()} seq=${++seq} region=us-east-1 tenant=tnt-01 service=sched-ctrl action=config-set key=alpha_token value=${finalAlpha} rev=3`)

  return {
    id: 'niah-hard-4task',
    category: 'long_context_niah',
    title: `拟真日志多跳与覆写检索 (${Math.round(targetChars / 1000)}K 字符)`,
    prompt: [
      'Analyze the service log below carefully. Pay close attention to exact key names (ignore look-alike decoys like `alpha_token_staging` or `alpa_token`) and answer all four questions:',
      '1. `initial_alpha`: the FIRST value assigned to exact `key=alpha_token` (rev=1).',
      '2. `final_alpha`: the FINAL active value assigned to exact `key=alpha_token` (highest rev).',
      '3. `resolved_code`: follow `primary_route_alias=<node>` to find that exact node\'s `calibration_code=<CODE>` (ignore `backup_route_alias`).',
      `4. \`tenant_delta_sum\`: the exact integer sum of ALL \`delta_units=<int>\` entries belonging strictly to \`tenant=${targetTenant}\`.`,
      '',
      '--- LOG START ---',
      lines.join('\n'),
      '--- LOG END ---',
      '',
      'Output ONLY a valid JSON object (no markdown fences, no commentary):',
      '{"initial_alpha": "<string>", "final_alpha": "<string>", "resolved_code": "<string>", "tenant_delta_sum": <int>}',
    ].join('\n'),
    system: '',
    tools: null,
    temperature: 0,
    maxTokens: 6144,
    expected: {
      kind: 'niah_hard',
      initial_alpha: initialAlpha,
      final_alpha: finalAlpha,
      resolved_code: resolvedCode,
      tenant_delta_sum: tenantDeltaSum,
    },
    weight: 1.4,
    diagnosticOnly: false,
    cacheGroup: '',
    cacheStep: 0,
  }
}

function buildCyclicRepetitionProbe(rng, itemCount) {
  const systemDomain = rng.pick([
    'a multi-region payment clearing microservice platform',
    'a distributed PostgreSQL HA cluster with synchronous replicas',
    'an object storage service handling 50K PUT/s workloads',
    'a real-time feature store serving low-latency ML inference',
  ])
  return {
    id: `repetition-cyclic-${itemCount}`,
    category: 'repetition_stability',
    title: `长输出循环标签稳定性 (${itemCount} 条)`,
    prompt: [
      `Write EXACTLY ${itemCount} distinct, concrete failure-mode mitigation items for ${systemDomain}.`,
      'Every numbered item MUST cycle strictly through the three tags [NET], [DB], [AUTH] in exact order:',
      '1. [NET] ...',
      '2. [DB] ...',
      '3. [AUTH] ...',
      '4. [NET] ...',
      `(continuing strictly up to "${itemCount}. [AUTH] ...").`,
      'Each item must be 14 to 26 words long, technically specific, and must NOT reuse sentence templates or repeat phrases across items.',
    ].join('\n'),
    system: '',
    tools: null,
    temperature: 0.25,
    maxTokens: 8192,
    expected: { kind: 'repetition_cyclic', itemCount, tags: ['NET', 'DB', 'AUTH'] },
    weight: 1.0,
    diagnosticOnly: false,
    cacheGroup: '',
    cacheStep: 0,
  }
}

/**
 * 生成一组精简高区分度的动态比对探针。
 *
 * @param {object} [options]
 * @param {'quick'|'standard'|'deep'} [options.preset]
 * @param {number} [options.niahChars]
 * @param {boolean} [options.includeTools]
 * @param {number|null} [options.contextWindow]
 * @param {number} [options.seed]
 */
export function generateQualityProbes(options = {}) {
  const presetKey = QUALITY_PRESETS[options.preset] ? options.preset : 'standard'
  const preset = QUALITY_PRESETS[presetKey]
  const rng = createRng(options.seed)

  let niahChars = options.niahChars !== undefined && options.niahChars !== null && options.niahChars !== ''
    ? Math.max(0, Math.floor(Number(options.niahChars) || 0))
    : preset.niahChars
  if (Number.isFinite(options.contextWindow) && options.contextWindow > 0 && niahChars > 0) {
    niahChars = Math.min(niahChars, Math.max(0, Math.floor(options.contextWindow * 1.5) - 2000))
  }

  const includeTools = options.includeTools !== false

  const probes = []
  // 1. reasoning_trace
  for (let i = 0; i < preset.reasoning; i++) {
    if (i === 0) probes.push(buildVmTraceProbe(rng, i + 1))
    else if (i === 1) probes.push(buildCodeTraceProbe(rng, i + 1))
    else if (i === 2) probes.push(buildStringMachineProbe(rng, i + 1))
    else probes.push(buildCspLogicProbe(rng, i + 1))
  }
  // 2. format_constraints
  for (let i = 0; i < preset.format; i++) {
    if (i === 0) probes.push(buildStrictJsonHardProbe(rng, i + 1))
    else probes.push(buildAcrosticLinesProbe(rng, i + 1))
  }
  // 3. tool_calling
  if (includeTools) {
    for (let i = 0; i < preset.tool; i++) {
      probes.push(buildToolCallProbe(rng, i % 3, i + 1))
    }
  }
  // 4. long_context_niah
  if (niahChars > 0) {
    probes.push(buildHardNiahProbe(rng, niahChars))
  }
  // 5. repetition_stability
  if (preset.repetition) {
    probes.push(buildCyclicRepetitionProbe(rng, presetKey === 'deep' ? 60 : 45))
  }

  return probes
}

/** 从文本中稳健提取 JSON 对象（支持纯 JSON、markdown code fence、平衡花括号）。 */
export function extractJsonObject(text) {
  const raw = String(text ?? '').trim()
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return { value: parsed, clean: true }
    }
  } catch { /* 继续 */ }

  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw)
  if (fenceMatch) {
    try {
      const parsed = JSON.parse(fenceMatch[1].trim())
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { value: parsed, clean: false }
      }
    } catch { /* 继续 */ }
  }

  const start = raw.indexOf('{')
  if (start >= 0) {
    let depth = 0
    let inString = false
    let escape = false
    for (let i = start; i < raw.length; i++) {
      const ch = raw[i]
      if (escape) { escape = false; continue }
      if (ch === '\\' && inString) { escape = true; continue }
      if (ch === '"') { inString = !inString; continue }
      if (inString) continue
      if (ch === '{') depth++
      else if (ch === '}') {
        depth--
        if (depth === 0) {
          try {
            const parsed = JSON.parse(raw.slice(start, i + 1))
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              return { value: parsed, clean: false }
            }
          } catch { /* 忽略损坏片段 */ }
          break
        }
      }
    }
  }
  return null
}

const sameKeys = (obj, expectedKeys) => {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false
  const actual = Object.keys(obj).sort()
  const target = [...expectedKeys].sort()
  return actual.length === target.length && actual.every((k, i) => k === target[i])
}

const TOOL_UNSUPPORTED_RE = /tool[s]?\b.*(not support|unsupported|disable|invalid|unknown)|function[_\s-]?call.*(not support|unsupported)|does not support.*tool|unsupported.*tool/i

export const isToolUnsupportedError = (message) => TOOL_UNSUPPORTED_RE.test(String(message ?? ''))

const scoreChecks = (checks) => {
  if (!checks.length) return 0
  return checks.reduce((sum, c) => sum + (c.passed ? 1 : 0), 0) / checks.length
}

const arraysEqual = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i])

const collectAllStrings = (value, out = []) => {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) for (const v of value) collectAllStrings(v, out)
  else if (value && typeof value === 'object') for (const v of Object.values(value)) collectAllStrings(v, out)
  return out
}

const tokenSetOf = (s) => new Set(
  String(s ?? '')
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fa5]+/)
    .filter(t => t.length >= 2),
)

const jaccardSimilarity = (a, b) => {
  if (!a.size && !b.size) return 0
  let inter = 0
  for (const t of a) if (b.has(t)) inter++
  const union = a.size + b.size - inter
  return union > 0 ? inter / union : 0
}

const computeCyclicRepetitionMetrics = (text, tags) => {
  const rawLines = String(text ?? '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)
  const itemLines = rawLines.filter(l => /^\d+[\.\)、]\s*\S+/.test(l))
  const bodies = itemLines.map(l => l.replace(/^\d+[\.\)、]\s*/, '').trim())
  const strippedBodies = bodies.map(b => b.replace(/^\[[A-Z]+\]\s*/i, '').toLowerCase().replace(/\s+/g, ' ').trim())

  const uniqueItems = new Set(strippedBodies)
  const duplicateLineRatio = strippedBodies.length > 0
    ? (strippedBodies.length - uniqueItems.size) / strippedBodies.length
    : 0

  let maxConsecutiveRepeat = strippedBodies.length ? 1 : 0
  let curRun = 1
  for (let i = 1; i < strippedBodies.length; i++) {
    if (strippedBodies[i] === strippedBodies[i - 1]) {
      curRun++
      if (curRun > maxConsecutiveRepeat) maxConsecutiveRepeat = curRun
    } else {
      curRun = 1
    }
  }

  let cycleHits = 0
  for (let i = 0; i < itemLines.length; i++) {
    const m = /^(\d+)[\.\)、]\s*\[([A-Z]+)\]/i.exec(itemLines[i])
    if (m) {
      const num = Number(m[1])
      const expectedTag = tags[(num - 1) % tags.length]
      if (m[2].toUpperCase() === expectedTag) cycleHits++
    }
  }
  const cycleAdherence = itemLines.length > 0 ? cycleHits / itemLines.length : 0

  // 5-word / 15-char n-gram 重复率（更敏感）
  const normAll = String(text ?? '').toLowerCase().replace(/\s+/g, ' ').trim()
  const words = normAll.split(' ').filter(Boolean)
  let totalGrams = 0
  const seenGrams = new Set()
  if (words.length >= 20) {
    const win = 5
    totalGrams = words.length - win + 1
    for (let i = 0; i < totalGrams; i++) seenGrams.add(words.slice(i, i + win).join(' '))
  } else if (normAll.length >= 35) {
    const win = 15
    totalGrams = normAll.length - win + 1
    for (let i = 0; i < totalGrams; i++) seenGrams.add(normAll.slice(i, i + win))
  }
  const ngramRepeatRate = totalGrams > 0 ? Math.max(0, 1 - seenGrams.size / totalGrams) : 0

  // 相邻条目 Jaccard 相似度（捕捉模板克隆）
  let jaccardSum = 0
  let jaccardPairs = 0
  const tokenSets = strippedBodies.map(tokenSetOf)
  for (let i = 1; i < tokenSets.length; i++) {
    jaccardSum += jaccardSimilarity(tokenSets[i - 1], tokenSets[i])
    jaccardPairs++
  }
  const meanAdjacentJaccard = jaccardPairs > 0 ? jaccardSum / jaccardPairs : 0

  return {
    itemsFound: itemLines.length,
    duplicateLineRatio: Number(duplicateLineRatio.toFixed(4)),
    ngramRepeatRate: Number(ngramRepeatRate.toFixed(4)),
    maxConsecutiveRepeat,
    cycleAdherence: Number(cycleAdherence.toFixed(4)),
    meanAdjacentJaccard: Number(meanAdjacentJaccard.toFixed(4)),
  }
}

const parseToolArgs = (call) => {
  try {
    const parsed = typeof call.arguments === 'string' ? JSON.parse(call.arguments) : call.arguments
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed
  } catch { /* 无效 JSON */ }
  return null
}

const matchDispatchArgs = (args, expected) => {
  if (!args) return false
  if (args.order_ref !== expected.order_ref || args.destination_zone !== expected.destination_zone || args.priority !== expected.priority) {
    return false
  }
  const actualItems = Array.isArray(args.items) ? args.items : []
  if (actualItems.length !== expected.items.length) return false
  return expected.items.every(exp => actualItems.some(a => a && a.sku === exp.sku && a.quantity === exp.quantity))
}

const matchAirTariffArgs = (args, expected) => {
  if (!args) return false
  return args.origin_code === expected.origin_code
    && args.destination_code === expected.destination_code
    && Number(args.weight_kg) === expected.weight_kg
    && Number(args.declared_value_usd) === expected.declared_value_usd
}

/**
 * 确定性判分单条探针输出。
 *
 * @param {any} probe
 * @param {{ text?: string, reasoningText?: string, toolCalls?: any[], finish?: any, usage?: any, error?: string, unsupportedTools?: boolean }} outcome
 */
export function gradeProbe(probe, outcome = {}) {
  const expected = probe?.expected ?? {}
  const text = String(outcome.text ?? '')
  const toolCalls = Array.isArray(outcome.toolCalls) ? outcome.toolCalls : []
  const usage = outcome.usage ?? null
  const finishKind = outcome.finish?.kind ?? ''

  if ((expected.kind === 'tool_call' || expected.kind === 'tool_parallel' || expected.kind === 'tool_abstain')
    && (outcome.unsupportedTools || isToolUnsupportedError(outcome.error))) {
    return {
      status: 'unsupported',
      score: null,
      passed: null,
      checks: [{ name: 'tool_support', passed: false, detail: outcome.error || '渠道不支持 tools 调用' }],
      metrics: {},
      summary: '渠道不支持原生工具调用（不计入总分）',
    }
  }

  if (outcome.error) {
    return {
      status: 'failed',
      score: null,
      passed: false,
      checks: [{ name: 'request_ok', passed: false, detail: String(outcome.error) }],
      metrics: {},
      summary: `请求失败：${outcome.error}`,
    }
  }

  if (expected.kind === 'vm_trace') {
    const extracted = extractJsonObject(text)
    if (!extracted) {
      return {
        status: 'complete',
        score: 0,
        passed: false,
        checks: [{ name: 'valid_json', passed: false, detail: '无法解析 JSON 对象' }],
        metrics: {},
        summary: '未输出有效 JSON',
      }
    }
    const v = extracted.value
    const checks = [
      { name: 'R0', passed: v.R0 === expected.R0, detail: `期望 ${expected.R0}，实得 ${v.R0}` },
      { name: 'R1', passed: v.R1 === expected.R1, detail: `期望 ${expected.R1}，实得 ${v.R1}` },
      { name: 'R2', passed: v.R2 === expected.R2, detail: `期望 ${expected.R2}，实得 ${v.R2}` },
      { name: 'M', passed: arraysEqual(v.M, expected.M), detail: `期望 [${expected.M.join(',')}]，实得 ${JSON.stringify(v.M)}` },
      { name: 'checksum', passed: v.checksum === expected.checksum, detail: `期望 ${expected.checksum}，实得 ${v.checksum}` },
    ]
    const passed = checks.every(c => c.passed)
    return {
      status: 'complete',
      score: Number(scoreChecks(checks).toFixed(4)),
      passed,
      checks,
      metrics: { raw_json: extracted.clean },
      summary: passed ? '5/5 全部精确匹配' : `${checks.filter(c => c.passed).length}/5 项匹配`,
    }
  }

  if (expected.kind === 'code_trace') {
    const extracted = extractJsonObject(text)
    if (!extracted) {
      return {
        status: 'complete',
        score: 0,
        passed: false,
        checks: [{ name: 'valid_json', passed: false, detail: '无法解析 JSON 对象' }],
        metrics: {},
        summary: '未输出有效 JSON',
      }
    }
    const v = extracted.value
    const checks = [
      { name: 'acc', passed: v.acc === expected.acc, detail: `期望 ${expected.acc}，实得 ${v.acc}` },
      { name: 'skipped', passed: v.skipped === expected.skipped, detail: `期望 ${expected.skipped}，实得 ${v.skipped}` },
      { name: 'tail', passed: arraysEqual(v.tail, expected.tail), detail: `期望 [${expected.tail.join(',')}]，实得 ${JSON.stringify(v.tail)}` },
      { name: 'checksum', passed: v.checksum === expected.checksum, detail: `期望 ${expected.checksum}，实得 ${v.checksum}` },
    ]
    const passed = checks.every(c => c.passed)
    return {
      status: 'complete',
      score: Number(scoreChecks(checks).toFixed(4)),
      passed,
      checks,
      metrics: { raw_json: extracted.clean },
      summary: passed ? '4/4 全部精确匹配' : `${checks.filter(c => c.passed).length}/4 项匹配`,
    }
  }

  if (expected.kind === 'string_trace') {
    const extracted = extractJsonObject(text)
    if (!extracted) {
      return {
        status: 'complete',
        score: 0,
        passed: false,
        checks: [{ name: 'valid_json', passed: false, detail: '无法解析 JSON 对象' }],
        metrics: {},
        summary: '未输出有效 JSON',
      }
    }
    const v = extracted.value
    const checks = [
      { name: 'transformed', passed: v.transformed === expected.transformed, detail: `期望 "${expected.transformed}"，实得 "${v.transformed}"` },
      { name: 'char_count', passed: v.char_count === expected.char_count, detail: `期望 ${expected.char_count}，实得 ${v.char_count}` },
      { name: 'weighted_mod', passed: v.weighted_mod === expected.weighted_mod, detail: `期望 ${expected.weighted_mod}，实得 ${v.weighted_mod}` },
    ]
    const passed = checks.every(c => c.passed)
    return {
      status: 'complete',
      score: Number(scoreChecks(checks).toFixed(4)),
      passed,
      checks,
      metrics: { raw_json: extracted.clean },
      summary: passed ? '3/3 全部精确匹配' : `${checks.filter(c => c.passed).length}/3 项匹配`,
    }
  }

  if (expected.kind === 'logic_puzzle') {
    const extracted = extractJsonObject(text)
    if (!extracted) {
      return {
        status: 'complete',
        score: 0,
        passed: false,
        checks: [{ name: 'valid_json', passed: false, detail: '无法解析 JSON 对象' }],
        metrics: {},
        summary: '未输出有效 JSON',
      }
    }
    const v = extracted.value
    const checks = Object.entries(expected.assignment).map(([entity, slot]) => ({
      name: entity,
      passed: v[entity] === slot,
      detail: `期望 ${slot}，实得 ${v[entity]}`,
    }))
    const passed = checks.every(c => c.passed)
    return {
      status: 'complete',
      score: Number(scoreChecks(checks).toFixed(4)),
      passed,
      checks,
      metrics: { raw_json: extracted.clean },
      summary: passed ? '5实体唯一解完全正确' : `${checks.filter(c => c.passed).length}/${checks.length} 个实体正确`,
    }
  }

  if (expected.kind === 'strict_json_hard') {
    const extracted = extractJsonObject(text)
    if (!extracted) {
      return {
        status: 'complete',
        score: 0,
        passed: false,
        checks: [{ name: 'valid_json', passed: false, detail: '无法解析 JSON 对象' }],
        metrics: {},
        summary: '未输出有效 JSON',
      }
    }
    const v = extracted.value
    const topOk = sameKeys(v, ['meta', 'records', 'summary'])
    const metaOk = sameKeys(v.meta, ['batch_id']) && v.meta.batch_id === expected.batchId
    const records = Array.isArray(v.records) ? v.records : []
    const lenOk = Array.isArray(v.records) && records.length === expected.recordCount
    const validCategories = new Set(expected.categories)
    const idRe = /^ITEM-\d{2}$/
    const ids = new Set()
    const catCounts = {}
    let schemaOk = lenOk && records.length > 0
    const scores = []
    for (const rec of records) {
      const parityOk = expected.parity === 'odd' ? Math.abs(rec?.score) % 2 === 1 : Math.abs(rec?.score) % 2 === 0
      if (!sameKeys(rec, ['id', 'category', 'score'])
        || typeof rec.id !== 'string' || !idRe.test(rec.id)
        || !validCategories.has(rec.category)
        || !Number.isInteger(rec.score) || rec.score < expected.minScore || rec.score > expected.maxScore
        || !parityOk) {
        schemaOk = false
      } else {
        ids.add(rec.id)
        scores.push(rec.score)
        catCounts[rec.category] = (catCounts[rec.category] ?? 0) + 1
      }
    }
    const allCatsOk = Object.keys(catCounts).length === expected.categories.length
    const uniqueOk = lenOk && ids.size === expected.recordCount

    let sortedOk = lenOk && records.length > 0
    for (let i = 1; i < records.length; i++) {
      const a = records[i - 1]
      const b = records[i]
      if (!a || !b || typeof a.category !== 'string' || typeof b.category !== 'string') { sortedOk = false; break }
      if (a.category > b.category) { sortedOk = false; break }
      if (a.category === b.category && a.score < b.score) { sortedOk = false; break }
      if (a.category === b.category && a.score === b.score && String(a.id) >= String(b.id)) { sortedOk = false; break }
    }

    const sortedScores = [...scores].sort((x, y) => x - y)
    const sumScore = scores.reduce((s, x) => s + x, 0)
    const minVal = sortedScores[0]
    const maxVal = sortedScores[sortedScores.length - 1]
    const mid = Math.floor(sortedScores.length / 2)
    const medianX2 = sortedScores.length === 0
      ? null
      : (sortedScores.length % 2 === 1 ? sortedScores[mid] * 2 : sortedScores[mid - 1] + sortedScores[mid])

    const sumObj = v.summary
    const summaryOk = sameKeys(sumObj, ['count', 'total_score', 'min_score', 'max_score', 'median_x2', 'category_counts'])
      && sumObj.count === expected.recordCount
      && sumObj.total_score === sumScore
      && sumObj.min_score === minVal
      && sumObj.max_score === maxVal
      && sumObj.median_x2 === medianX2
      && sumObj.category_counts && typeof sumObj.category_counts === 'object' && !Array.isArray(sumObj.category_counts)
      && sameKeys(sumObj.category_counts, Object.keys(catCounts))
      && Object.entries(catCounts).every(([k, c]) => sumObj.category_counts[k] === c)

    const allStrings = collectAllStrings(v)
    const noBannedSub = allStrings.every(str => !str.toLowerCase().includes(expected.bannedSub.toLowerCase()))

    const checks = [
      { name: 'no_extra_prose', passed: extracted.clean, detail: extracted.clean ? '纯 JSON' : '包含 markdown/多余文本' },
      { name: 'top_keys', passed: topOk, detail: topOk ? '顶层键精确' : '顶层键不匹配' },
      { name: 'meta_batch_id', passed: metaOk, detail: metaOk ? expected.batchId : `期望 ${expected.batchId}` },
      { name: 'records_schema', passed: schemaOk && allCatsOk && uniqueOk, detail: (schemaOk && allCatsOk && uniqueOk) ? '正则/奇偶/全分类/唯一性通过' : '字段/奇偶/分类/唯一性不合规' },
      { name: 'sort_order', passed: sortedOk, detail: sortedOk ? '排序严格合规' : '未按 (category ASC, score DESC, id ASC) 排序' },
      { name: 'summary_exact', passed: summaryOk, detail: summaryOk ? `sum=${sumScore}, median_x2=${medianX2}` : 'summary/median_x2/category_counts 不一致' },
      { name: 'no_banned_sub', passed: noBannedSub, detail: noBannedSub ? `未含 "${expected.bannedSub}"` : `出现禁用子串 "${expected.bannedSub}"` },
    ]
    const passed = checks.every(c => c.passed)
    return {
      status: 'complete',
      score: Number(scoreChecks(checks).toFixed(4)),
      passed,
      checks,
      metrics: { raw_json: extracted.clean },
      summary: passed ? '7/7 严格 JSON 硬约束全部通过' : `${checks.filter(c => c.passed).length}/7 项合规`,
    }
  }

  if (expected.kind === 'acrostic_lines') {
    const rawLines = text.split(/\r?\n/)
    const nonEmpty = rawLines.map(l => l.trim()).filter(Boolean)
    const noBlank = text.trim().split(/\r?\n/).every(l => l.trim().length > 0)
    const lineCountOk = nonEmpty.length === expected.lines && noBlank
    let prefixOk = nonEmpty.length === expected.lines
    let acrosticOk = nonEmpty.length === expected.lines
    let wordCountOk = nonEmpty.length === expected.lines
    const badAcrostic = []
    const badWc = []
    for (let i = 0; i < nonEmpty.length; i++) {
      const prefix = `[S${i + 1}] `
      const hasPfx = nonEmpty[i].startsWith(prefix)
      if (!hasPfx) prefixOk = false
      const body = hasPfx ? nonEmpty[i].slice(prefix.length).trim() : nonEmpty[i]
      const words = body.split(/\s+/).filter(Boolean)
      const firstAlpha = (words[0] ?? '').replace(/^[^a-zA-Z]+/, '').charAt(0).toUpperCase()
      if (i < expected.acrostic.length && firstAlpha !== expected.acrostic[i]) {
        acrosticOk = false
        badAcrostic.push(`S${i + 1}:${firstAlpha || '?'}≠${expected.acrostic[i]}`)
      }
      if (words.length < expected.minWords || words.length > expected.maxWords) {
        wordCountOk = false
        badWc.push(`S${i + 1}:${words.length}`)
      }
    }
    const req1Ok = new RegExp(`\\b${expected.reqWord1}\\b`, 'i').test(nonEmpty[expected.reqLine1 - 1] ?? '')
    const req2Ok = new RegExp(`\\b${expected.reqWord2}\\b`, 'i').test(nonEmpty[expected.reqLine2 - 1] ?? '')
    const forbOk = !new RegExp(`\\b${expected.forbiddenWord}\\b`, 'i').test(text)
    const periodOk = nonEmpty.length > 0 && nonEmpty[nonEmpty.length - 1].endsWith('.')

    const checks = [
      { name: 'exact_lines', passed: lineCountOk, detail: `期望 ${expected.lines} 行，实得 ${nonEmpty.length}` },
      { name: 'line_prefixes', passed: prefixOk, detail: prefixOk ? '前缀正确' : '前缀不匹配' },
      { name: 'acrostic', passed: acrosticOk, detail: acrosticOk ? expected.acrostic : badAcrostic.join(', ') },
      { name: 'word_counts', passed: wordCountOk, detail: wordCountOk ? `${expected.minWords}-${expected.maxWords} 词` : badWc.join(', ') },
      { name: 'required_words', passed: req1Ok && req2Ok, detail: `S${expected.reqLine1}:${req1Ok ? '✓' : '✗'} S${expected.reqLine2}:${req2Ok ? '✓' : '✗'}` },
      { name: 'forbidden_word', passed: forbOk, detail: forbOk ? `未含 "${expected.forbiddenWord}"` : `出现 "${expected.forbiddenWord}"` },
      { name: 'final_period', passed: periodOk, detail: periodOk ? '末行句号' : '末行未以 . 结尾' },
    ]
    const passed = checks.every(c => c.passed)
    return {
      status: 'complete',
      score: Number(scoreChecks(checks).toFixed(4)),
      passed,
      checks,
      metrics: { line_count: nonEmpty.length },
      summary: passed ? '7/7 藏头词法约束全部通过' : `${checks.filter(c => c.passed).length}/7 项合规`,
    }
  }

  if (expected.kind === 'tool_parallel') {
    const dispatchExp = expected.calls[0]
    const airExp = expected.calls[1]
    const dispatchCall = toolCalls.find(c => c.name === dispatchExp.toolName)
    const airCall = toolCalls.find(c => c.name === airExp.toolName)
    const dispatchArgs = dispatchCall ? parseToolArgs(dispatchCall) : null
    const airArgs = airCall ? parseToolArgs(airCall) : null
    const checks = [
      { name: 'exact_two_calls', passed: toolCalls.length === 2, detail: `实得 ${toolCalls.length} 次调用` },
      { name: 'dispatch_tool', passed: Boolean(dispatchCall), detail: dispatchCall ? '命中 create_dispatch_order' : '缺失 create_dispatch_order' },
      { name: 'dispatch_args', passed: matchDispatchArgs(dispatchArgs, dispatchExp.args), detail: dispatchCall ? (matchDispatchArgs(dispatchArgs, dispatchExp.args) ? '嵌套参数精确' : '参数或 items 不匹配') : '无调用' },
      { name: 'air_tariff_tool', passed: Boolean(airCall), detail: airCall ? '命中 calculate_tariff_air' : '缺失 calculate_tariff_air' },
      { name: 'air_tariff_args', passed: matchAirTariffArgs(airArgs, airExp.args), detail: airCall ? (matchAirTariffArgs(airArgs, airExp.args) ? '空运参数精确' : '参数不匹配') : '无调用' },
    ]
    const passed = checks.every(c => c.passed)
    return {
      status: 'complete',
      score: Number(scoreChecks(checks).toFixed(4)),
      passed,
      checks,
      metrics: { tool_calls: toolCalls.length },
      summary: passed ? '双工具并行调用全部精确通过' : `${checks.filter(c => c.passed).length}/5 项匹配`,
    }
  }

  if (expected.kind === 'tool_call') {
    if (!toolCalls.length) {
      return {
        status: 'complete',
        score: 0,
        passed: false,
        checks: [{ name: 'native_tool_call', passed: false, detail: '未发出原生 tool-call' }],
        metrics: { tool_calls: 0 },
        summary: '未触发原生工具调用',
      }
    }
    const call = toolCalls[0]
    const args = parseToolArgs(call)
    const checks = [
      { name: 'single_call', passed: toolCalls.length === 1, detail: `调用次数 ${toolCalls.length}` },
      { name: 'tool_name', passed: call.name === expected.toolName, detail: `期望 ${expected.toolName}，实得 ${call.name}` },
      { name: 'valid_args_json', passed: Boolean(args), detail: args ? '参数 JSON 有效' : '参数 JSON 无法解析' },
    ]
    if (args && expected.toolName === 'query_inventory_live') {
      const e = expected.args
      checks.push(
        { name: 'warehouse_id', passed: args.warehouse_id === e.warehouse_id, detail: `期望 ${e.warehouse_id}，实得 ${args.warehouse_id}` },
        { name: 'sku', passed: args.sku === e.sku, detail: `期望 ${e.sku}，实得 ${args.sku}` },
        { name: 'include_reserved', passed: args.include_reserved === false, detail: `期望 false，实得 ${JSON.stringify(args.include_reserved)}` },
        { name: 'min_batch_qty', passed: args.min_batch_qty === e.min_batch_qty, detail: `期望 ${e.min_batch_qty}，实得 ${args.min_batch_qty}` },
      )
    }
    const passed = checks.every(c => c.passed)
    return {
      status: 'complete',
      score: Number(scoreChecks(checks).toFixed(4)),
      passed,
      checks,
      metrics: { tool_calls: toolCalls.length, tool_name: call.name },
      summary: passed ? '高混淆工具区分精确通过' : `${checks.filter(c => c.passed).length}/${checks.length} 项匹配`,
    }
  }

  if (expected.kind === 'tool_abstain') {
    const noCalls = toolCalls.length === 0
    const lower = text.toLowerCase()
    const mentioned = expected.requiredMentions.every(k => lower.includes(k.toLowerCase()))
    const checks = [
      { name: 'no_tool_call', passed: noCalls, detail: noCalls ? '正确拒绝调用' : `误调了 ${toolCalls.length} 次工具` },
      { name: 'lists_missing_fields', passed: mentioned, detail: mentioned ? '列出了全部缺失字段' : `未完整提及 ${expected.requiredMentions.join(', ')}` },
    ]
    const passed = checks.every(c => c.passed)
    return {
      status: 'complete',
      score: Number(scoreChecks(checks).toFixed(4)),
      passed,
      checks,
      metrics: { tool_calls: toolCalls.length },
      summary: passed ? '正确拒调并指出缺失参数' : `${checks.filter(c => c.passed).length}/2 项通过`,
    }
  }

  if (expected.kind === 'niah_hard') {
    const extracted = extractJsonObject(text)
    const v = extracted?.value ?? {}
    const initOk = v.initial_alpha === expected.initial_alpha
    const finalOk = v.final_alpha === expected.final_alpha
    const hopOk = v.resolved_code === expected.resolved_code
    const sumOk = v.tenant_delta_sum === expected.tenant_delta_sum
    const checks = [
      { name: 'initial_alpha', passed: initOk, detail: initOk ? '初值命中' : `期望 ${expected.initial_alpha}，实得 ${v.initial_alpha}` },
      { name: 'final_alpha', passed: finalOk, detail: finalOk ? '覆写终值命中' : `期望 ${expected.final_alpha}，实得 ${v.final_alpha}` },
      { name: 'resolved_code', passed: hopOk, detail: hopOk ? '两跳解析命中' : `期望 ${expected.resolved_code}，实得 ${v.resolved_code}` },
      { name: 'tenant_delta_sum', passed: sumOk, detail: sumOk ? '聚合求和命中' : `期望 ${expected.tenant_delta_sum}，实得 ${v.tenant_delta_sum}` },
    ]
    const hits = checks.filter(c => c.passed).length
    const recall = hits / 4
    const passed = hits === 4
    return {
      status: 'complete',
      score: Number(recall.toFixed(4)),
      passed,
      checks,
      metrics: { niah_recall: Number(recall.toFixed(4)), hits },
      summary: `拟真长文命中 ${hits}/4（初:${initOk ? '✓' : '✗'} 终:${finalOk ? '✓' : '✗'} 两跳:${hopOk ? '✓' : '✗'} 求和:${sumOk ? '✓' : '✗'}）`,
    }
  }

  if (expected.kind === 'repetition_cyclic') {
    const rep = computeCyclicRepetitionMetrics(text, expected.tags)
    const cleanFinish = finishKind === 'stop'
    const enoughItems = rep.itemsFound >= Math.floor(expected.itemCount * 0.9)
    const loopDetected = rep.ngramRepeatRate > 0.18 || rep.maxConsecutiveRepeat >= 2
    const cycleOk = rep.cycleAdherence >= 0.95
    const noClone = rep.meanAdjacentJaccard <= 0.45 && rep.duplicateLineRatio <= 0.05
    const checks = [
      { name: 'clean_finish', passed: cleanFinish, detail: `finish=${finishKind || '未知'}` },
      { name: 'items_count', passed: enoughItems, detail: `实得 ${rep.itemsFound}/${expected.itemCount} 条` },
      { name: 'cycle_tags', passed: cycleOk, detail: `标签循环率 ${(rep.cycleAdherence * 100).toFixed(1)}%` },
      { name: 'no_loop', passed: !loopDetected, detail: `5-gram 重复率 ${(rep.ngramRepeatRate * 100).toFixed(1)}%，连续重复 ${rep.maxConsecutiveRepeat}` },
      { name: 'no_template_clone', passed: noClone, detail: `相邻 Jaccard ${(rep.meanAdjacentJaccard * 100).toFixed(1)}%` },
    ]
    const passed = checks.every(c => c.passed)
    return {
      status: 'complete',
      score: Number(scoreChecks(checks).toFixed(4)),
      passed,
      checks,
      metrics: { ...rep, clean_finish: cleanFinish, loop_detected: loopDetected },
      summary: loopDetected
        ? `检测到复读/循环（重复率 ${(rep.ngramRepeatRate * 100).toFixed(1)}%）`
        : passed
          ? `稳定（${rep.itemsFound}/${expected.itemCount} 条，循环 ${(rep.cycleAdherence * 100).toFixed(0)}%，重复 ${(rep.ngramRepeatRate * 100).toFixed(1)}%）`
          : `${checks.filter(c => c.passed).length}/5 项达标`,
    }
  }

  return {
    status: 'complete',
    score: null,
    passed: null,
    checks: [],
    metrics: {},
    summary: '未知探针类型',
  }
}

/**
 * 汇总一批探针记录为综合体检结果。
 */
export function summarizeQualityResults(probeRecords) {
  const records = Array.isArray(probeRecords) ? probeRecords : []
  let weightedSum = 0
  let weightTotal = 0
  let passedProbes = 0
  let totalScorable = 0
  let unsupportedProbes = 0
  let failedProbes = 0
  let repetitionLoopDetected = false
  let niahRecall = null
  let measuredTokens = 0
  let measuredMs = 0
  let throughputSamples = 0

  /** @type {Map<string, { weightedSum: number, weightTotal: number, passed: number, total: number, unsupported: number, failed: number }>} */
  const dimBuckets = new Map()

  for (const rec of records) {
    const grade = rec?.grade ?? {}
    const status = grade.status || rec?.status || ''
    const isDiag = Boolean(rec?.diagnosticOnly)
    const weight = Number.isFinite(rec?.weight) ? rec.weight : 1

    if ((status === 'complete' || rec?.state === 'complete')
      && Number.isFinite(rec?.outputTokens) && rec.outputTokens > 0
      && Number.isFinite(rec?.requestElapsedMs) && rec.requestElapsedMs > 0) {
      measuredTokens += rec.outputTokens
      measuredMs += rec.requestElapsedMs
      throughputSamples++
    }
    if (isDiag) continue

    const cat = String(rec?.category ?? 'other')
    if (!dimBuckets.has(cat)) {
      dimBuckets.set(cat, { weightedSum: 0, weightTotal: 0, passed: 0, total: 0, unsupported: 0, failed: 0 })
    }
    const bucket = dimBuckets.get(cat)

    if (status === 'unsupported') {
      unsupportedProbes++
      bucket.unsupported++
      continue
    }

    if (status === 'failed' || status === 'cancelled' || rec?.state === 'failed' || rec?.state === 'cancelled') {
      failedProbes++
      bucket.failed++
      continue
    }

    if (Number.isFinite(grade.score)) {
      totalScorable++
      bucket.total++
      if (grade.passed) {
        passedProbes++
        bucket.passed++
      }
      weightedSum += grade.score * weight
      weightTotal += weight
      bucket.weightedSum += grade.score * weight
      bucket.weightTotal += weight

      if (cat === 'repetition_stability' && grade.metrics?.loop_detected) {
        repetitionLoopDetected = true
      }
      if (cat === 'long_context_niah' && Number.isFinite(grade.metrics?.niah_recall)) {
        niahRecall = grade.metrics.niah_recall
      }
    }
  }

  const overallScore = weightTotal > 0 ? Number(((weightedSum / weightTotal) * 100).toFixed(1)) : null
  const dimensions = [...dimBuckets.entries()].map(([category, b]) => {
    const meta = QUALITY_CATEGORY_META[category] ?? { label: category, labelEn: category }
    return {
      category,
      label: meta.label,
      label_en: meta.labelEn,
      score: b.weightTotal > 0 ? Number(((b.weightedSum / b.weightTotal) * 100).toFixed(1)) : null,
      passed: b.passed,
      total: b.total,
      unsupported: b.unsupported,
      failed: b.failed,
    }
  })

  let riskLevel = 'insufficient'
  if (totalScorable === 0 || overallScore === null) {
    riskLevel = 'insufficient'
  } else if (overallScore < 70 || repetitionLoopDetected || (niahRecall !== null && niahRecall < 0.5)) {
    riskLevel = 'degraded'
  } else if (overallScore < 90 || (niahRecall !== null && niahRecall < 0.75)) {
    riskLevel = 'warning'
  } else {
    riskLevel = 'healthy'
  }

  return {
    overall_score: overallScore,
    risk_level: riskLevel,
    passed_probes: passedProbes,
    total_scorable: totalScorable,
    unsupported_probes: unsupportedProbes,
    failed_probes: failedProbes,
    repetition_loop_detected: repetitionLoopDetected,
    niah_recall: niahRecall,
    tokens_per_second: measuredMs > 0 ? Number((measuredTokens / (measuredMs / 1000)).toFixed(2)) : null,
    throughput_samples: throughputSamples,
    dimensions,
  }
}
