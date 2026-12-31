/**
 * dsh-llm-detector —— 检测 DeepSeek Harness 中注册的模型指纹。
 *
 * 原理：让模型凭第一反应写约 300 个 1–355 的整数，把数值分布、位置分段与
 * 序列形态与参考库比对，给出“最像哪个模型”的闭集排名。算法与参考库来自
 * Ikaleio/lm-detector（MIT）；本插件的差别是：请求经 DSH 的 `ctx.llm` 发出，
 * 因此检测的是本机实际配置的路由、认证与适配层。
 *
 * 提供三个动作：
 * - `list`：列出已注册的 provider/model；
 * - `detect`：对指定（或默认）模型采样并评分；
 * - `history`：查询最近的检测历史记录。
 */
import { createHistoryStore } from './lib/history.js'
import { createQualityRunner } from './lib/quality-runner.js'
import { createRunner, MAX_ROUNDS, MAX_SAMPLES } from './lib/runner.js'
import { registerRoutes } from './lib/routes.js'
import { applyProxyMode, disposeProxy, loadSaved } from './lib/proxy.js'

export const name = 'dsh-llm-detector'
export const inject = ['tools', 'llm']

export function apply(ctx) {
  const history = createHistoryStore()
  let qualityRunner
  const runner = createRunner(ctx, { history, isOtherRunning: () => Boolean(qualityRunner?.running) })
  qualityRunner = createQualityRunner(ctx, { history, isOtherRunning: () => runner.running })
  ctx.provide('llmDetector', runner)
  ctx.provide('llmQualityDetector', qualityRunner)
  ctx.effect(() => () => runner.dispose(), 'dsh-llm-detector: runner')
  ctx.effect(() => () => qualityRunner.dispose(), 'dsh-llm-detector: quality-runner')

  // 恢复上次选择的出站代理；卸载插件时还原进程原始 fetch。
  ctx.effect(() => {
    loadSaved()
      .then(saved => applyProxyMode(saved.mode, saved.url))
      .catch(() => {})
    return () => disposeProxy()
  }, 'dsh-llm-detector: proxy')
  const tool = {
    name: 'llm_fingerprint',
    description: 'Detect which model a DeepSeek Harness provider route is actually served by, using a number-fingerprint challenge: the model writes about 300 integers from 1 to 355, and its distribution is compared with a closed reference bank. Use action=list to list registered provider routes that advertise at least one model, or pass provider to list that route\'s models. Use action=history to read recent persisted detection results. Use action=detect to sample and rank; every detect makes real model calls per round: with the default samples_per_round=3, short mode makes 3 calls (one short batch), long mode makes 3 calls (one long batch with synthetic background), and pair mode makes 6 calls (the same challenges run twice, short + long batch; only pair doubles the calls). Returns a calibrated ranking, not an identity proof. For quantization or degradation screening and A/B distribution comparison, use llm_quality_check.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['detect', 'list', 'history'],
          description: 'detect (default): sample the model and rank candidates. list: list registered providers, or models of the given provider. history: list recent detection history entries.',
        },
        provider: {
          type: 'string',
          description: 'Provider route, such as deepseek. Omit to use the DSH default model selection.',
        },
        model: {
          type: 'string',
          description: 'Exact model id as the provider knows it. Omit with provider to use the DSH default model selection.',
        },
        rounds: {
          type: 'integer',
          description: `Sequential detection rounds, 1–${MAX_ROUNDS}; default 1. Each round samples samples_per_round replies per batch. Calls per round = samples_per_round × 1 for short, × 1 for long (long batch only), and × 2 for pair (short + long batch). With the default samples_per_round=3 that is short 3, long 3, pair 6 calls per round.`,
        },
        samples_per_round: {
          type: 'integer',
          description: `Replies per batch, 1–${MAX_SAMPLES}; default 3. Total calls per round = samples_per_round × batches: short 1 batch (default 3), long 1 long batch (default 3), pair 2 batches (default 6). Only pair doubles the calls relative to short. Fewer than 3 replies per batch rank without calibrated confidence.`,
        },
        reasoning_effort: {
          type: 'string',
          description: 'Optional reasoning effort passed to the provider for each sample; omit to use the provider default.',
        },
        include_replies: {
          type: 'boolean',
          description: 'Include prompts and raw replies in the structured result (each reply is bounded); default false. The sidebar panel shows them by default.',
        },
        limit: {
          type: 'integer',
          description: 'Maximum number of history entries to return when action=history (1–50, default 10).',
        },
        mode: {
          type: 'string',
          enum: ['short', 'long', 'pair'],
          description: 'Detection mode. short (default): the upstream number-fingerprint test with no background. long: one batch wrapped in synthetic neutral background. pair: run the same challenges twice (short + long) on the same provider/model and report a same-route comparison verdict (stable / length-drift / undetermined).',
        },
        long_chars: {
          type: 'integer',
          description: 'Synthetic background length in characters for long/pair mode: 2000 (default), 8000 or 32000. Ignored in short mode.',
        },
        long_seed: {
          type: 'string',
          description: 'Seed for the synthetic background (deterministic); optional.',
        },
      },
      required: ['action'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string' },
          provider: { type: 'string' },
          model: { type: 'string' },
          used_default: { type: 'boolean' },
          mode: { type: 'string' },
          long_chars: { type: 'integer' },
          long_context: { type: 'string' },
          providers: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                name: { type: 'string' },
              },
            },
          },
          models: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                provider: { type: 'string' },
                id: { type: 'string' },
                name: { type: 'string' },
              },
            },
          },
          reference: {
            type: 'object',
            additionalProperties: false,
            properties: {
              models: { type: 'integer' },
              built_at: { type: 'string' },
              detector_bytes: { type: 'integer' },
              calibration_tau: { type: 'string' },
            },
          },
          rounds: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                index: { type: 'integer' },
                link_round: { type: 'integer' },
                batch: { type: 'string' },
                chars: { type: 'integer' },
                prediction: { type: 'string' },
                prediction_name: { type: 'string' },
                family_name: { type: 'string' },
                probability: { type: 'string' },
                decision: { type: 'string' },
                evidence_label: { type: 'string' },
                evidence_reason: { type: 'string' },
                confidence_status: { type: 'string' },
                abnormal_samples: { type: 'integer' },
                sample_total: { type: 'integer' },
                complete_samples: { type: 'integer' },
                started_at: { type: 'integer' },
                finished_at: { type: 'integer' },
                model_like: { type: 'string' },
                drift: {
                  oneOf: [
                    {
                      type: 'object',
                      additionalProperties: false,
                      properties: {
                        sample_distance: { type: 'number' },
                        baseline_median: { type: 'number' },
                        baseline_p95: { type: 'number' },
                        shift_ratio: { type: 'number' },
                        within_p95: { type: 'boolean' },
                        level: { type: 'string' },
                      },
                    },
                    { type: 'null' },
                  ],
                },
                sequence: { type: 'string' },
                used_outputs: { type: 'integer' },
                tokens_per_second: { oneOf: [{ type: 'number' }, { type: 'null' }] },
                throughput_samples: { type: 'integer' },
                top: {
                  type: 'array',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      model: { type: 'string' },
                      display_name: { type: 'string' },
                      family_name: { type: 'string' },
                      score: { type: 'string' },
                      probability: { type: 'string' },
                    },
                  },
                },
                diagnostics: {
                  type: 'array',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      index: { type: 'integer' },
                      parsed_numbers: { type: 'integer' },
                      minimum_numbers: { type: 'integer' },
                      accepted: { type: 'boolean' },
                    },
                  },
                },
                samples: {
                  type: 'array',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                      id: { type: 'string' },
                      index: { type: 'integer' },
                      round: { type: 'integer' },
                      expected_count: { type: 'integer' },
                      state: { type: 'string' },
                      count: { type: 'integer' },
                      completion: { type: 'string' },
                      error: { type: 'string' },
                      note: { type: 'string' },
                      started_at: { type: 'integer' },
                      finished_at: { type: 'integer' },
                      prompt: { type: 'string' },
                      text: { type: 'string' },
                      output_tokens: { oneOf: [{ type: 'integer' }, { type: 'null' }] },
                      request_elapsed_ms: { oneOf: [{ type: 'number' }, { type: 'null' }] },
                      tokens_per_second: { oneOf: [{ type: 'number' }, { type: 'null' }] },
                    },
                  },
                },
                usage: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    inputTokens: { type: 'integer' },
                    outputTokens: { type: 'integer' },
                  },
                },
                replies: { type: 'array', items: { type: 'string' } },
              },
            },
          },
          summary: {
            type: 'object',
            additionalProperties: false,
            properties: {
              rounds: { type: 'integer' },
              valid_rounds: { type: 'integer' },
              top_candidate: { type: 'string' },
              top_candidate_name: { type: 'string' },
              top_candidate_rounds: { type: 'integer' },
              mean_probability: { type: 'string' },
              tied: { type: 'boolean' },
              probability_rounds: { type: 'integer' },
              uncalibrated_rounds: { type: 'integer' },
              tokens_per_second: { oneOf: [{ type: 'number' }, { type: 'null' }] },
              throughput_samples: { type: 'integer' },
            },
          },
          notes: { type: 'array', items: { type: 'string' } },
          history: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                source: { type: 'string' },
                status: { type: 'string' },
                provider: { type: 'string' },
                model: { type: 'string' },
                used_default: { type: 'boolean' },
                created_at: { type: 'integer' },
                started_at: { type: 'integer' },
                finished_at: { type: 'integer' },
                error: { type: 'string' },
                reasoning_effort: { type: 'string' },
                rounds: { type: 'integer' },
                valid_rounds: { type: 'integer' },
                top_candidate: { type: 'string' },
                top_candidate_name: { type: 'string' },
                top_candidate_rounds: { type: 'integer' },
                mean_probability: { type: 'string' },
                tied: { type: 'boolean' },
                tokens_per_second: { oneOf: [{ type: 'number' }, { type: 'null' }] },
                throughput_samples: { type: 'integer' },
              },
            },
          },
          history_total: { type: 'integer' },
          job_id: { type: 'string' },
          status: { type: 'string' },
        },
      },
      render(_args, value) {
        const rate = value => Number.isFinite(value) ? `${value.toFixed(2)} tok/s` : '不可用'
        if (value.action === 'list') {
          const lines = value.providers.map(provider => `- ${provider.id} (${provider.name})`)
          if (value.models.length) {
            lines.push('', `Models of ${value.provider}:`, ...value.models.map(model => `- ${model.id} — ${model.name}`))
          }
          return [{ type: 'text', text: `Registered providers:\n${lines.join('\n')}` }]
        }
        if (value.action === 'history') {
          const items = value.history ?? []
          if (!items.length) {
            return [{ type: 'text', text: '暂无模型指纹检测历史记录。' }]
          }
          const lines = items.map((item, idx) => {
            const ts = item.finished_at || item.created_at
            const timeText = ts ? new Date(ts).toLocaleString() : ''
            const prob = item.mean_probability ? ` ${(Number(item.mean_probability) * 100).toFixed(1)}%` : ''
            const result = item.top_candidate_name
              ? `${item.top_candidate_name}${prob} (${item.valid_rounds}/${item.rounds} 轮)`
              : (item.error || item.status)
            const src = item.source === 'tool' ? '对话' : '面板'
            return `${idx + 1}. [${timeText}] ${item.provider}/${item.model} → ${result}（${src}）`
          })
          return [{ type: 'text', text: `最近 ${items.length} 条检测历史（共 ${value.history_total ?? items.length} 条）：\n${lines.join('\n')}` }]
        }
        const lines = value.rounds.map(round => {
          const probability = round.probability === ''
            ? '无置信度'
            : `置信度 ${(Number(round.probability) * 100).toFixed(1)}%`
          const head = `第 ${round.index} 轮：${round.prediction_name || round.evidence_label}（${probability}，有效样本 ${round.used_outputs}/${round.sample_total ?? round.samples.length}，本轮输出速率 ${rate(round.tokens_per_second)}）`
          const top = round.top.length
            ? `  候选：${round.top.map(item => `${item.display_name}${item.probability ? ` ${(Number(item.probability) * 100).toFixed(1)}%` : ''}`).join(' · ')}`
            : ''
          const samples = round.samples.map((sample, index) => {
            const detail = sample.error
              ? `失败：${sample.error}`
              : `${sample.state} ${sample.count}/${sample.expected_count}`
            return `  样本${index + 1}：${detail} · 输出速率 ${rate(sample.tokens_per_second)}`
          })
          return [head, top, ...samples].filter(Boolean).join('\n')
        })
        const summary = value.summary.valid_rounds
          ? `最常见候选：${value.summary.top_candidate_name}（${value.summary.top_candidate_rounds}/${value.summary.rounds} 轮）`
          : '没有可评分的轮次。'
        const notes = value.notes.map(note => `注意：${note}`)
        const modeText = value.mode && value.mode !== 'short'
          ? `检测模式：${value.mode}（背景 ${value.long_chars ?? 0} 字符）`
          : ''
        const longContextText = (() => {
          if (!value.long_context) return []
          let parsed = null
          try { parsed = JSON.parse(value.long_context) } catch { parsed = null }
          if (!Array.isArray(parsed) || !parsed.length) return []
          const lines = ['长上下文比对：']
          for (const item of parsed) {
            const verdictText = { stable: '分布接近（线索）', 'length-drift': '长度相关漂移（线索）', undetermined: '无法判定' }[item.verdict] ?? item.verdict
            lines.push(`  第 ${item.round ?? '?'} 轮：${verdictText} · 短批 ${item.short_batch?.samples ?? 0} 条 / 长批 ${item.long_batch?.samples ?? 0} 条` +
              (item.comparison?.hellinger !== null && item.comparison?.hellinger !== undefined ? ` · Hellinger=${item.comparison.hellinger.toFixed(4)}` : ''))
          }
          return lines
        })()
        return [{
          type: 'text',
          text: [`${value.provider}/${value.model} 的数字指纹检测：`, ...(modeText ? [modeText] : []), ...lines, summary, `本次输出速率：${rate(value.summary.tokens_per_second)}`, ...longContextText, ...notes].join('\n'),
        }]
      },
    },
    timeoutMs: 900_000,
    async execute(args, exec) {
      const runner = ctx.llmDetector
      const action = args.action ?? 'detect'
      if (action === 'list') {
        const listed = await runner.listProviders(args.provider)
        return {
          action: 'list',
          provider: args.provider ?? '',
          model: '',
          used_default: false,
          ...listed,
          models: listed.models,
          notes: [],
          job_id: '',
          status: 'complete',
        }
      }
      if (action === 'history') {
        const limit = Math.max(1, Math.min(50, Math.floor(Number(args.limit) || 10)))
        const listed = await runner.listHistory({ kind: 'fingerprint', provider: args.provider ?? '', limit })
        return {
          action: 'history',
          provider: args.provider ?? '',
          model: '',
          used_default: false,
          history: listed.items.map(item => ({
            id: item.id,
            source: item.source,
            status: item.status,
            provider: item.provider,
            model: item.model,
            used_default: item.used_default,
            created_at: item.created_at,
            started_at: item.started_at ?? 0,
            finished_at: item.finished_at ?? 0,
            error: item.error,
            reasoning_effort: item.reasoning_effort,
            rounds: item.rounds,
            valid_rounds: item.valid_rounds,
            top_candidate: item.top_candidate,
            top_candidate_name: item.top_candidate_name,
            top_candidate_rounds: item.top_candidate_rounds,
            mean_probability: item.mean_probability,
            tied: item.tied,
            tokens_per_second: item.tokens_per_second,
            throughput_samples: item.throughput_samples,
          })),
          history_total: listed.total,
          notes: [],
          job_id: '',
          status: 'complete',
        }
      }
      // 长上下文比对结果在工具输出里用 JSON 字符串承载，避免深层对象 schema 爆炸。
      const view = await runner.execute({ ...args, source: 'tool', include_replies: args.include_replies ?? false, signal: exec.signal })
      return {
        ...view,
        long_context: view.long_context ? JSON.stringify(view.long_context) : '',
      }
    },
  }

  ctx.tools.register(tool)

  const qualityTool = {
    name: 'llm_quality_check',
    description: 'Run a black-box A/B degradation and quantization comparison between a target DeepSeek Harness provider route and a trusted reference route. Use action=compare to run identical dynamic probes (reasoning trace, strict JSON/lexical formatting, tool calling, long-context NIAH, repetition stability, isomorphic consistency, prompt caching) and/or logprobs-free distribution checks (T=0 greedy trajectory divergence + T=1.0 MMD). Use action=history to read recent persisted comparison records. Cannot identify exact quantization formats (e.g. AWQ-4bit vs Q4_K_M); reports degradation signals and distribution drift only.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['compare', 'history'],
          description: 'compare (default): A/B target vs reference capability and T=0 greedy / MMD comparison. history: list recent quality comparison records.',
        },
        provider: {
          type: 'string',
          description: 'Target provider route. Omit to use DSH default model selection.',
        },
        model: {
          type: 'string',
          description: 'Target model id. Omit with provider to use DSH default model selection.',
        },
        reasoning_effort: {
          type: 'string',
          description: 'Optional reasoning effort for the target model.',
        },
        reference_provider: {
          type: 'string',
          description: 'Reference provider route (required for action=compare).',
        },
        reference_model: {
          type: 'string',
          description: 'Reference model id (required for action=compare).',
        },
        reference_reasoning_effort: {
          type: 'string',
          description: 'Optional reasoning effort for the reference model.',
        },
        preset: {
          type: 'string',
          enum: ['quick', 'standard', 'deep'],
          description: 'Probe intensity preset: quick, standard (default), or deep.',
        },
        compare_scope: {
          type: 'string',
          enum: ['both', 'capability', 'distribution'],
          description: 'For action=compare: run both capability probes and MMD distribution test (default), capability only, or distribution only.',
        },
        niah_chars: {
          type: 'integer',
          description: 'Optional override for long-context NIAH haystack length in characters (0 disables).',
        },
        parallel: {
          type: 'integer',
          description: 'Concurrent probe calls, 1–3; default 2.',
        },
        include_replies: {
          type: 'boolean',
          description: 'Include prompts and raw replies in the result; default false.',
        },
        limit: {
          type: 'integer',
          description: 'Maximum number of history entries for action=history (1–50, default 10).',
        },
      },
      required: ['action'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string' },
          job_id: { type: 'string' },
          mode: { type: 'string' },
          status: { type: 'string' },
          provider: { type: 'string' },
          model: { type: 'string' },
          reference_provider: { type: 'string' },
          reference_model: { type: 'string' },
          preset: { type: 'string' },
          compare_scope: { type: 'string' },
          overall_score: { oneOf: [{ type: 'number' }, { type: 'null' }] },
          risk_level: { type: 'string' },
          passed_probes: { type: 'integer' },
          total_scorable: { type: 'integer' },
          unsupported_probes: { type: 'integer' },
          failed_probes: { type: 'integer' },
          repetition_loop_detected: { type: 'boolean' },
          niah_recall: { oneOf: [{ type: 'number' }, { type: 'null' }] },
          tokens_per_second: { oneOf: [{ type: 'number' }, { type: 'null' }] },
          score_delta: { oneOf: [{ type: 'number' }, { type: 'null' }] },
          regression_level: { type: 'string' },
          reference_score: { oneOf: [{ type: 'number' }, { type: 'null' }] },
          paired_target_score: { oneOf: [{ type: 'number' }, { type: 'null' }] },
          paired_reference_score: { oneOf: [{ type: 'number' }, { type: 'null' }] },
          paired_probes: { type: 'integer' },
          unpaired_probes: { type: 'integer' },
          temperature_fallback: { type: 'boolean' },
          temperature_fallback_scopes: { type: 'array', items: { type: 'string' } },
          mmd_verdict: { type: 'string' },
          mmd_p_value: { oneOf: [{ type: 'number' }, { type: 'null' }] },
          mmd2: { oneOf: [{ type: 'number' }, { type: 'null' }] },
          greedy_verdict: { type: 'string' },
          greedy_early_flip_rate: { oneOf: [{ type: 'number' }, { type: 'null' }] },
          greedy_prefix_match: { oneOf: [{ type: 'number' }, { type: 'null' }] },
          baseline_score_delta: { oneOf: [{ type: 'number' }, { type: 'null' }] },
          interpretation_source: { type: 'string' },
          interpretation_model: { type: 'string' },
          interpretation_headline: { type: 'string' },
          interpretation_summary: { type: 'string' },
          interpretation_advice: { type: 'string' },
          dimensions: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                category: { type: 'string' },
                label: { type: 'string' },
                score: { oneOf: [{ type: 'number' }, { type: 'null' }] },
                reference_score: { oneOf: [{ type: 'number' }, { type: 'null' }] },
                paired_target_score: { oneOf: [{ type: 'number' }, { type: 'null' }] },
                paired_count: { type: 'integer' },
                delta: { oneOf: [{ type: 'number' }, { type: 'null' }] },
                passed: { type: 'integer' },
                total: { type: 'integer' },
                unsupported: { type: 'integer' },
                failed: { type: 'integer' },
              },
            },
          },
          notes: { type: 'array', items: { type: 'string' } },
          history: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string' },
                source: { type: 'string' },
                mode: { type: 'string' },
                preset: { type: 'string' },
                status: { type: 'string' },
                provider: { type: 'string' },
                model: { type: 'string' },
                reference_provider: { type: 'string' },
                reference_model: { type: 'string' },
                created_at: { type: 'integer' },
                finished_at: { type: 'integer' },
                overall_score: { oneOf: [{ type: 'number' }, { type: 'null' }] },
                risk_level: { type: 'string' },
                score_delta: { oneOf: [{ type: 'number' }, { type: 'null' }] },
                mmd_verdict: { type: 'string' },
                mmd_p_value: { oneOf: [{ type: 'number' }, { type: 'null' }] },
                greedy_verdict: { type: 'string' },
                greedy_early_flip_rate: { oneOf: [{ type: 'number' }, { type: 'null' }] },
                tokens_per_second: { oneOf: [{ type: 'number' }, { type: 'null' }] },
              },
            },
          },
          history_total: { type: 'integer' },
        },
      },
      render(_args, value) {
        if (value.action === 'history') {
          const items = value.history ?? []
          if (!items.length) return [{ type: 'text', text: '暂无降智体检历史记录。' }]
          const lines = items.map((item, i) => {
            const ts = item.finished_at || item.created_at
            const t = ts ? new Date(ts).toLocaleString() : ''
            const score = Number.isFinite(item.overall_score) ? `${item.overall_score} 分` : '—'
            const mmd = item.mmd_verdict ? ` · MMD=${item.mmd_verdict}${Number.isFinite(item.mmd_p_value) ? `(p=${item.mmd_p_value})` : ''}` : ''
            const target = item.reference_model ? `${item.provider}/${item.model} vs ${item.reference_provider}/${item.reference_model}` : `${item.provider}/${item.model}`
            return `${i + 1}. [${t}] ${target} → ${score} (${item.risk_level || item.status})${mmd}`
          })
          return [{ type: 'text', text: `最近 ${items.length} 条降智体检历史（共 ${value.history_total ?? items.length} 条）：\n${lines.join('\n')}` }]
        }
        const target = `${value.provider}/${value.model}`
        const lines = [
          value.mode === 'compare'
            ? `A/B 降智/分布对比：${target} vs ${value.reference_provider}/${value.reference_model}（${value.preset} / ${value.compare_scope}）`
            : `单渠道降智体检：${target}（${value.preset}）`,
        ]
        if (Number.isFinite(value.overall_score)) {
          lines.push(`综合健康分：${value.overall_score} / 100（风险等级：${value.risk_level}，通过 ${value.passed_probes}/${value.total_scorable}）`)
        } else {
          lines.push(`风险等级：${value.risk_level}`)
        }
        if (Number.isFinite(value.baseline_score_delta)) {
          const sign = value.baseline_score_delta >= 0 ? '+' : ''
          lines.push(`较上次同模型体检：${sign}${value.baseline_score_delta} 分`)
        }
        if (value.mode === 'compare' && Number.isFinite(value.score_delta)) {
          const sign = value.score_delta >= 0 ? '+' : ''
          const pairInfo = value.paired_probes > 0 || value.unpaired_probes > 0
            ? `，配对 ${value.paired_probes}${value.unpaired_probes > 0 ? `，未配对 ${value.unpaired_probes}` : ''}`
            : ''
          lines.push(`A/B 配对分差（待测 - 基准）：${sign}${value.score_delta} 分（配对待测 ${value.paired_target_score ?? '—'} vs 配对基准 ${value.paired_reference_score ?? '—'}，退化分级：${value.regression_level}${pairInfo}）`)
        } else if (value.mode === 'compare' && value.unpaired_probes > 0) {
          lines.push(`A/B 配对探针不足（配对 ${value.paired_probes}，未配对 ${value.unpaired_probes}），已跳过分差计算。`)
        }
        if (value.temperature_fallback) {
          const scopeLabel = (s) => (s === 'capability' ? '能力探针' : s === 'greedy' ? 'T=0 贪心' : s === 'mmd' ? 'T=1 MMD' : s)
          const scopes = (value.temperature_fallback_scopes ?? []).map(scopeLabel)
          const scopeText = scopes.length ? `（影响：${scopes.join('、')}）` : ''
          lines.push(`注意：上游渠道拒绝了 temperature 参数，相关采样已回退至上游默认温度${scopeText}。`)
        }
        if (value.mmd_verdict) {
          lines.push(`MMD 分布检验：${value.mmd_verdict}（p=${value.mmd_p_value ?? '—'}，MMD²=${value.mmd2 ?? '—'}）`)
        }
        if (value.greedy_verdict) {
          const flipPct = Number.isFinite(value.greedy_early_flip_rate) ? `${(value.greedy_early_flip_rate * 100).toFixed(1)}%` : '—'
          const prefixPct = Number.isFinite(value.greedy_prefix_match) ? `${(value.greedy_prefix_match * 100).toFixed(1)}%` : '—'
          lines.push(`T=0 贪心轨迹对比：${value.greedy_verdict}（早期翻转率 ${flipPct}，前缀一致率 ${prefixPct}）`)
        }
        if (Number.isFinite(value.tokens_per_second)) {
          lines.push(`平均输出速率：${value.tokens_per_second.toFixed(2)} tok/s`)
        }
        if (value.interpretation_headline) {
          const srcLabel = value.interpretation_source === 'ai'
            ? `AI 解读 · ${value.interpretation_model}`
            : '规则解读'
          lines.push(`综合评价（${srcLabel}）：${value.interpretation_headline}`)
        }
        if (value.interpretation_summary) {
          lines.push(`详细解读：${value.interpretation_summary}`)
        }
        if (value.interpretation_advice) {
          lines.push(`建议：${value.interpretation_advice}`)
        }
        for (const dim of value.dimensions ?? []) {
          const sc = Number.isFinite(dim.score) ? `${dim.score}` : '—'
          const delta = Number.isFinite(dim.delta) ? ` (Δ${dim.delta >= 0 ? '+' : ''}${dim.delta})` : ''
          const unsup = dim.unsupported ? ` [不支持 ${dim.unsupported}]` : ''
          lines.push(`  - ${dim.label}: ${sc}${delta} (${dim.passed}/${dim.total})${unsup}`)
        }
        for (const note of value.notes ?? []) lines.push(`注意：${note}`)
        return [{ type: 'text', text: lines.join('\n') }]
      },
    },
    timeoutMs: 900_000,
    async execute(args, exec) {
      const qRunner = ctx.llmQualityDetector
      const action = args.action ?? 'compare'
      if (action === 'history') {
        const limit = Math.max(1, Math.min(50, Math.floor(Number(args.limit) || 10)))
        const listed = await ctx.llmDetector.listHistory({ kind: 'quality', provider: args.provider ?? '', limit })
        return {
          action: 'history',
          job_id: '',
          mode: '',
          status: 'complete',
          provider: args.provider ?? '',
          model: '',
          reference_provider: '',
          reference_model: '',
          preset: '',
          compare_scope: '',
          overall_score: null,
          risk_level: '',
          passed_probes: 0,
          total_scorable: 0,
          unsupported_probes: 0,
          failed_probes: 0,
          repetition_loop_detected: false,
          niah_recall: null,
          tokens_per_second: null,
          score_delta: null,
          regression_level: '',
          reference_score: null,
          paired_target_score: null,
          paired_reference_score: null,
          paired_probes: 0,
          unpaired_probes: 0,
          temperature_fallback: false,
          temperature_fallback_scopes: [],
          mmd_verdict: '',
          mmd_p_value: null,
          mmd2: null,
          greedy_verdict: '',
          greedy_early_flip_rate: null,
          greedy_prefix_match: null,
          baseline_score_delta: null,
          interpretation_source: '',
          interpretation_model: '',
          interpretation_headline: '',
          interpretation_summary: '',
          interpretation_advice: '',
          dimensions: [],
          notes: [],
          history: listed.items.map(item => ({
            id: item.id,
            source: item.source,
            mode: item.mode,
            preset: item.preset,
            status: item.status,
            provider: item.provider,
            model: item.model,
            reference_provider: item.reference_provider,
            reference_model: item.reference_model,
            created_at: item.created_at,
            finished_at: item.finished_at ?? 0,
            overall_score: item.overall_score,
            risk_level: item.risk_level,
            score_delta: item.score_delta,
            mmd_verdict: item.mmd_verdict,
            mmd_p_value: item.mmd_p_value,
            greedy_verdict: item.greedy_verdict,
            greedy_early_flip_rate: item.greedy_early_flip_rate,
            tokens_per_second: item.tokens_per_second,
          })),
          history_total: listed.total,
        }
      }
      const snap = await qRunner.execute({
        ...args,
        mode: 'compare',
        source: 'tool',
        include_replies: args.include_replies ?? false,
        signal: exec.signal,
      })
      const compMap = new Map((snap.comparison?.dimensions ?? []).map(d => [d.category, d]))
      const dims = (snap.target_summary?.dimensions ?? []).map(d => {
        const c = compMap.get(d.category)
        return {
          category: d.category,
          label: d.label,
          score: d.score,
          reference_score: c?.reference_score ?? null,
          paired_target_score: c?.target_score ?? null,
          paired_count: c?.paired_count ?? 0,
          delta: c?.delta ?? null,
          passed: d.passed,
          total: d.total,
          unsupported: d.unsupported,
          failed: d.failed,
        }
      })
      const tempStatus = snap.temperature_status
      const fallbackScopes = []
      if (tempStatus?.capability_fallback) fallbackScopes.push('capability')
      if (tempStatus ? tempStatus.greedy_fallback : snap.greedy?.temperature_fallback) fallbackScopes.push('greedy')
      if (tempStatus ? tempStatus.mmd_fallback : snap.mmd?.temperature_fallback) fallbackScopes.push('mmd')
      return {
        action,
        job_id: snap.id,
        mode: snap.mode,
        status: snap.status,
        provider: snap.provider,
        model: snap.model,
        reference_provider: snap.reference_provider,
        reference_model: snap.reference_model,
        preset: snap.options.preset,
        compare_scope: snap.options.compareScope,
        overall_score: snap.summary.overall_score,
        risk_level: snap.summary.risk_level,
        passed_probes: snap.summary.passed_probes,
        total_scorable: snap.summary.total_scorable,
        unsupported_probes: snap.target_summary?.unsupported_probes ?? 0,
        failed_probes: snap.target_summary?.failed_probes ?? 0,
        repetition_loop_detected: Boolean(snap.target_summary?.repetition_loop_detected),
        niah_recall: snap.target_summary?.niah_recall ?? null,
        tokens_per_second: snap.summary.tokens_per_second,
        score_delta: snap.summary.score_delta,
        regression_level: snap.summary.regression_level,
        reference_score: snap.reference_summary?.overall_score ?? null,
        paired_target_score: snap.comparison?.paired_target_score ?? null,
        paired_reference_score: snap.comparison?.paired_reference_score ?? null,
        paired_probes: snap.comparison?.paired_probes ?? 0,
        unpaired_probes: snap.comparison?.unpaired_probes ?? 0,
        temperature_fallback: Boolean(tempStatus?.any_fallback || fallbackScopes.length > 0),
        temperature_fallback_scopes: fallbackScopes,
        mmd_verdict: snap.summary.mmd_verdict,
        mmd_p_value: snap.summary.mmd_p_value,
        mmd2: snap.mmd?.mmd2 ?? null,
        greedy_verdict: snap.summary.greedy_verdict,
        greedy_early_flip_rate: snap.summary.greedy_early_flip_rate,
        greedy_prefix_match: snap.summary.greedy_prefix_match,
        baseline_score_delta: snap.baseline_diff?.score_delta ?? null,
        interpretation_source: snap.interpretation?.source ?? '',
        interpretation_model: snap.interpretation?.model ?? '',
        interpretation_headline: snap.interpretation?.headline ?? '',
        interpretation_summary: snap.interpretation?.summary ?? '',
        interpretation_advice: snap.interpretation?.advice ?? '',
        dimensions: dims,
        notes: snap.notes,
        history: [],
        history_total: 0,
      }
    },
  }
  ctx.tools.register(qualityTool)

  // 左侧边页面通过 DSH 的 connection.fetch 认证路由调用同一个 runner；
  // 没有 connection 的 profile（例如纯 headless）仍可使用模型工具。
  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection'], (connCtx) => {
      if (typeof connCtx.connection?.fetch?.register === 'function') {
        registerRoutes(connCtx, runner, qualityRunner)
      }
    })
  }
}
