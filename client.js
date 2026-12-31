window.__ModuleLoader__.load({
  id: 'dsh-llm-detector',
  factory(require) {
    const module = { exports: {} }
    const React = require('react')

    const PANEL_ID = 'llm-detector'
    const API = '/api/llm-detector'

    const DICTS = {
      'zh-CN': {
        tabLabel: '模型指纹',
        title: '模型指纹检测',
        subtitle: '让模型写一串“随机”整数，比较数值与序列分布，判断这个渠道背后最像参考库中的哪个模型。',
        provider: '渠道',
        model: '模型',
        detectTab: '检测',
        qualityTab: '比对体检',
        historyTab: '检测历史',
        bankTab: '模型指纹库',
        bankLoading: '正在加载模型指纹库…',
        bankEmpty: '指纹库没有模型。',
        bankNoMatch: '没有匹配的模型。',
        bankSearch: '按模型名称、ID 或系列搜索',
        bankCount: '显示 {n} / {total} 个模型',
        bankBuiltAt: '构建时间：{date}',
        bankResponses: '{n} 条参考回答',
        bankError: '模型指纹库加载失败：{error}',
        bankRetry: '重试',
        bankFamily: '系列：{family}',
        bankModelResponses: '{n} 条回答',
        bankRefreshing: '正在刷新…',
        bankUpdate: '从上游更新指纹库',
        updateBankShort: '更新指纹库',
        bankUpdating: '正在从上游更新…',
        bankUpdateHint: '从上游 lm-detector 参考库同步指纹库到本地；默认经系统代理（如已设置），否则直连。',
        bankUpdateDone: '已从上游更新指纹库：{n} 个模型，构建于 {date}。',
        bankUpdateCurrent: '指纹库已是最新（构建于 {date}）。',
        bankUpdateFailed: '更新指纹库失败：{error}',
        bankSourceBundled: '来源：随插件内置',
        bankSourceSynced: '来源：{date} 从上游同步',
        referenceSummary: '参考库：{n} 个模型 · {date}',
        sampleOutputRate: '输出速率：{rate}',
        roundOutputRate: '本轮平均：{rate}',
        runOutputRate: '本次检测平均：{rate}',
        testedTarget: '被测对象：{provider} / {model}',
        throughputMissing: '不可用',
        ratePending: '—',
        throughputHint: '渠道报告的输出 token 数 ÷ 请求总耗时（含等待和流式传输），不是纯生成速度。汇总只计入成功完成且有速率数据的样本。',
        rounds: '轮数',
        parallel: '并发',
        showReplies: '显示提示词与原始回答',
        start: '开始检测',
        running: '检测中…',
        cancel: '取消',
        rerun: '重新检测',
        loading: '正在读取 DSH 已注册的渠道…',
        noProvider: '当前没有带模型的可用渠道（无模型的渠道不会列出）。',
        cost: '按每批 3 条计（默认）：short 每轮 3 次调用、long 每轮 3 次调用（只跑长批）、pair 每轮 6 次调用（短批+长批，各一批），每次约 300 个整数，默认并发 3，按渠道计费。遇到限流可在失败样本上单独重试。',
        closedSet: '排名只在参考库内比较：库外模型也会得到“最像”的候选，置信度不是身份证明。',
        usageTitle: '两种使用方式',
        usagePanel: '在本页选择渠道与模型，实时查看采样进度和候选排名。',
        usageChat: '也可以在对话里直接说“检测当前模型的指纹”，助手会调用 llm_fingerprint 工具完成同样的检测。',
        chatExample: '用 llm_fingerprint 检测当前模型',
        copy: '复制指令',
        copied: '已复制',
        howTitle: '如何解读结果',
        how1: '三条完整回答才提供校准置信度；部分有效样本只给排名。',
        how2: '异常截断的样本只参与排名；失败样本可单独重试补齐，无需整轮重跑。',
        how3: '置信度是参考库内的相对值，不覆盖库外模型，也不是渠道可信度的最终结论。',
        samples: '样本',
        candidates: '候选排名',
        confidence: '置信度',
        noConfidence: '未校准',
        round: '第 {n} 轮',
        used: '有效样本 {n}/{total}',
        truncatedNote: '有样本被截断采用：分布可能不完整，建议重测。',
        roundInProgress: '正在采样…',
        topCandidate: '最常见候选',
        validRounds: '可评分轮次',
        stateQueued: '排队',
        stateRequesting: '请求中',
        stateStreaming: '生成中',
        stateComplete: '完成',
        stateTruncated: '截断采用',
        stateFailed: '失败',
        stateCancelled: '已取消',
        sequence: '序列检查',
        modelLike: '像语言模型回答',
        notModelLike: '不像语言模型回答',
        usage: 'Token 用量',
        prompt: '提示词',
        reply: '回答',
        empty: '先选择渠道与模型，再点“开始检测”；也可以在对话里让助手检测。',
        refresh: '刷新',
        back: '返回对话',
        reference: '参考库',
        error: '出错了',
        partial: '只有部分有效样本，置信度不可用。',
        unscorable: '没有可评分的结果。',
        relativeConfidence: '参考库内相对置信度，非身份证明',
        scoreOnly: '排名分数（非概率）',
        noSequence: '没有有效样本，无法执行序列检查',
        tied: '多轮结果并列，没有多数候选',
        incomplete: '检测未完整结束，以下结果不完整',
        cancelled: '已取消',
        cancelling: '正在取消…',
        statusError: '检测失败',
        noModels: '该渠道没有可用模型',
        retry: '重试',
        retrying: '重试中…',
        retryHint: '沿用该样本的原提示词重新采样，成功后重算本轮排名。',
        effort: '思考强度',
        effortDefault: '模型默认',
        effortUnsupported: '该模型不区分思考强度，将使用渠道默认设置。',
        referenceUnavailable: '参考库不可用，无法开始检测',
        phasePreparing: '准备中',
        phaseScoring: '评分中',
        roundOf: '第 {n}/{total} 轮',
        starRepo: 'GitHub 点个 Star',
        network: '出站网络',
        networkDirect: '直连（默认）',
        networkSystem: '系统代理',
        networkManual: '手动代理',
        proxyMode: '代理方式',
        proxyUrl: '代理地址',
        proxyUrlHint: '例如 http://127.0.0.1:7897 或 socks5://127.0.0.1:1080',
        proxyApply: '应用',
        proxyTest: '测试连接',
        proxyTesting: '测试中…',
        proxyActive: '当前：{value}',
        proxyTestOk: '连接正常（HTTP {status}，{ms} ms）',
        proxyTestFail: '连接失败：{error}',
        proxyNote: '代理作用于 DSH 进程内所有出站模型请求，切换后立即生效；选择会保存，下次启动沿用。',
        history: '检测历史',
        historyEmpty: '暂无检测历史记录。完成一次检测后会自动保存在本机。',
        historySearch: '按渠道、模型或预测结果筛选…',
        historyNoMatch: '没有匹配的历史记录。',
        historyRefresh: '刷新',
        historyClear: '清空',
        historyClearConfirm: '确认清空？',
        historyDelete: '删除',
        historyLoading: '正在加载历史详情…',
        historyViewing: '正在查看历史记录',
        historyReuse: '填入表单',
        historyBackLive: '返回当前检测',
        historyClose: '退出历史视图',
        historySourcePanel: '面板',
        historySourceTool: '对话',
        historyStatusComplete: '完成',
        historyStatusCancelled: '已取消',
        historyStatusError: '失败',
        historyRounds: '{valid}/{total} 轮',
        historyReadonlyNote: '历史记录为归档快照；点击“填入表单”可用相同参数重新检测。',
        targetLabel: '被测对象',
        resultLabel: '最像的模型',
        statTop: '候选命中',
        statRate: '平均输出速率',
        statRounds: '{n}/{total} 轮',
        progressLabel: '总进度',
        helpTitle: '使用说明',
        bankFamilyCount: '{n} 个',
        driftLabel: '参考簇偏离度',
        driftNormal: '正常（P95 内）',
        driftElevated: '轻度偏移',
        driftHigh: '显著偏离',
        historyFilterAll: '全部',
        historyFilterFingerprint: '指纹检测',
        historyFilterQuality: '比对体检',
        historyModeCompare: 'A/B 对比',
        qModeCompare: 'A/B 渠道对比',
        qPreset: '体检档位',
        qPresetQuick: '快速',
        qPresetStandard: '标准',
        qPresetDeep: '深度',
        qScope: '对比范围',
        qScopeBoth: '能力 + 分布（推荐）',
        qScopeCap: '仅能力探针',
        qScopeDist: '仅分布与贪心',
        qRefProvider: '基准渠道',
        qRefModel: '基准模型',
        qRefEffort: '基准思考强度',
        qTargetSection: '待测渠道',
        qTargetBadge: 'TARGET',
        qTargetDesc: '疑似量化或待验证的渠道',
        qRefSection: '基准渠道',
        qRefBadge: 'BASELINE',
        qRefDesc: '请选择官方满血或可信对照渠道',
        qSwapRoutes: '互换待测与基准',
        qSameRouteHint: '当前基准与待测相同，建议切换为官方满血渠道以检测量化或替换偏移。',
        qEstimateCalls: '预计请求：{n} 次（{detail} + 1 次基准模型 AI 解读）',
        qEstimateBoth: '能力探针 {cap} + 分布/贪心 {dist}',
        qEstimateCap: '能力探针 {cap}',
        qEstimateDist: '分布/贪心 {dist}',
        qStart: '开始比对',
        qRunning: '比对中…',
        qRerun: '重新比对',
        qInterpreting: '正在由基准模型生成 AI 解读…',
        qVerdictAiBadge: 'AI 解读 · {model}',
        qVerdictRuleBadge: '规则解读',
        qEmpty: '在左侧选择待测渠道、在右侧高亮框内选择官方满血/可信基准渠道，点击“开始体检”即可执行 A/B 能力对比、T=0 贪心轨迹分叉与 MMD 分布检验。',
        qScoreLabel: '综合健康分',
        qRiskHealthy: '健康',
        qRiskWarning: '轻度预警',
        qRiskDegraded: '疑似退化',
        qRiskInsufficient: '样本不足',
        qRegNone: '无明显退化',
        qRegMild: '轻度掉点',
        qRegSevere: '严重退化',
        qMmdTitle: 'MMD 分布一致性检验（无 logprobs）',
        qMmdConsistent: '分布一致',
        qMmdMildDrift: '轻度漂移',
        qMmdDivergent: '分布显著偏离',
        qMmdInsufficient: '样本不足',
        qMmdHint: '基于纯文本字符串核与 500 次分层置换检验。p < 0.01 为显著偏离，p < 0.05 为轻度漂移。',
        qGreedyTitle: 'T=0 贪心轨迹分叉检验',
        qGreedyHint: '相同模型在 T=0 下输出应高度一致；轻/中度量化引起的微小 logit 扰动会触发早期 top-1 token 翻转与后续分叉。',
        qGreedyIdentical: '轨迹一致',
        qGreedyMinorFlip: '轻度分叉',
        qGreedyDivergent: '显著分叉',
        qGreedyInsufficient: '样本不足',
        qDistSampling: '采样中… {done}/{total}',
        qDistCounts: '待测 {tDone}/{tTotal} · 基准 {rDone}/{rTotal} · 失败 {failed}',
        qDistRetryFailed: '重试失败样本',
        qGreedyFlipRate: '早期翻转率',
        qGreedyPrefix: '前缀一致率',
        qGreedyExact: '完全一致',
        qGreedyDiffAt: '首差异 @{pos}',
        qGreedyExplainIdentical: '解读：确定性解码路径高度一致，未见明显量化引起的 top-1 翻转。',
        qGreedyExplainMinor: '解读：存在少量 token 翻转，但主体轨迹接近（常见于不同推理框架或轻度量化）。',
        qGreedyExplainDivergent: '解读：早期即出现高频 top-1 翻转，两渠道底层 logit 排序差异显著。',
        qMmdExplainConsistent: '解读：统计学上未检出显著分布差异（p ≥ 0.05）。',
        qMmdExplainMild: '解读：存在轻度统计分布漂移（0.01 ≤ p < 0.05），建议结合贪心翻转率判断。',
        qMmdExplainDivergent: '解读：统计学上拒绝「两渠道同分布」假设（p < 0.01），疑似存在量化或后端差异。',
        qVerdictTitle: '综合评价',
        qVerdictAdvice: '建议',
        qBaselineDiff: '较上次同模型',
        qCompareDelta: 'A/B 分差（待测 - 基准）',
        qPairedPair: '配对 {target} vs {ref}',
        qUnpairedTag: '配对 {paired}/{total} 题，{unpaired} 题未配对',
        qTempFallbackWarn: '温度回退：{sides} 渠道拒绝了 temperature 参数，本次采样使用上游默认温度。',
        qCapTempFallbackWarn: '温度回退：{sides} 渠道在能力探针阶段拒绝了 temperature 参数，本次能力探针使用上游默认温度。',
        qTempReasoningNote: '已显式携带目标 temperature 参数（开启 reasoningEffort 的渠道仍可能按上游策略忽略温度）。',
        qDimensions: '分维度评分',
        qProbesTarget: '待测探针明细',
        qProbesRef: '基准探针明细',
        qStateUnsupported: '不支持',
        qToolCalls: '工具调用',
        qLoopFlag: '检测到复读/循环',
        qNiahRecall: '长文召回',
        qPassCount: '探针通过',
        qHelpTitle: '降智体检说明与黑盒边界',
        qHelp1: '所有题目在每次运行时动态随机生成参数，避免中转站缓存或背题；全程本地 JS 确定性判分。',
        qHelp2: '黑盒检测无法报出服务端具体量化格式（如 AWQ-4bit / Q4_K_M / FP8），仅反映能力退化信号与分布偏移。',
        qHelp3: '不同推理框架（vLLM / SGLang）、硬件架构或系统提示词本就可能带来轻微分布差异，建议结合分差与 MMD p-value 综合判断。',
        qSideTarget: '待测',
        qSideRef: '基准',
        modeLabel: '检测模式',
        modeShort: '短上下文（上游原版）',
        modeLong: '仅长上下文',
        modePair: '长短双批对照',
        longCharsLabel: '长上下文档位',
        charUnit: '{n} 字符',
        longModeNote: '长上下文会给同一套题追加合成中性背景，只做同一渠道的自身比对；参考库是无背景短题采集的，长批排名仅供参考。',
        longCostHint: '长上下文：背景随每道题重复发送，输入 token 会随调用成倍增加。',
        lcTitle: '长上下文比对',
        lcVerdictStable: '分布接近（线索）',
        lcVerdictDrift: '长度相关漂移（线索）',
        lcVerdictUndetermined: '无法判定',
        lcShort: '短批',
        lcLong: '长批',
        lcSamples: '{n} 条样本',
        lcHellinger: 'Hellinger 距离',
        lcLastDigit: '末位数字全变差',
        lcLagOne: '一阶自相关变化',
        lcTopSame: '首选候选一致',
        lcTopShort: '短批首选',
        lcTopLong: '长批首选',
        lcRound: '第 {n} 轮',
        lcNoComparison: '仅长批模式没有短批对照；如需比对请用长短双批。',
        lcDisclaimer: '结论是长度相关线索，不是身份认证，也不能单独作为换模证据。',
        lcFlags: '信号',
        lcCalibration: '校准',
        lcCalibrationMissing: '未校准：距离只展示、不判漂移',
        lcPermCalibration: '同长度同空间蒙特卡洛置换零分布（{n} 次重排；中位 {median}，零分布 p95 {p95} 仅展示）',
        lcPermSignificant: '蒙特卡洛置换 p={p} ≤ α={alpha} → 越过显著性阈值',
        lcPermNotSignificant: '蒙特卡洛置换 p={p} > α={alpha} → 未越过显著性阈值',
        lcPermIncomplete: '校准信息不完整（缺少置换 p 值或 α）：距离只展示、不判读显著性',
        lcLegacyCalibration: '历史记录·旧口径（参考库同长度 null；中位 {median}，p95 {p95}，n={n}）',
        lcLegacyAbove: '旧口径按 p95 判为越过（与当前置换检验口径不同，仅供参考）',
        lcLegacyBelow: '旧口径按 p95 判为未越过（与当前置换检验口径不同，仅供参考）',
        lcP95TitlePerm: '零分布 p95（仅展示，不是判定线）',
        lcP95TitleLegacy: '旧口径 p95（历史记录；当前判定用置换 p ≤ α）',
      },
      en: {
        tabLabel: 'Model fingerprint',
        title: 'Model fingerprint detector',
        subtitle: 'Ask the model for “random” integers and compare the distribution with a closed reference bank.',
        provider: 'Provider',
        model: 'Model',
        detectTab: 'Detection',
        qualityTab: 'A/B check',
        historyTab: 'History',
        bankTab: 'Model fingerprint bank',
        bankLoading: 'Loading the model fingerprint bank…',
        bankEmpty: 'The fingerprint bank contains no models.',
        bankNoMatch: 'No matching models.',
        bankSearch: 'Search by model name, ID, or family',
        bankCount: 'Showing {n} of {total} models',
        bankBuiltAt: 'Built: {date}',
        bankResponses: '{n} reference replies',
        bankError: 'Could not load fingerprint bank: {error}',
        bankRetry: 'Retry',
        bankFamily: 'Family: {family}',
        bankModelResponses: '{n} replies',
        bankRefreshing: 'Refreshing…',
        bankUpdate: 'Update bank from upstream',
        updateBankShort: 'Update bank',
        bankUpdating: 'Updating from upstream…',
        bankUpdateHint: 'Sync the fingerprint bank from the upstream lm-detector reference bank. Uses the system proxy when one is configured, otherwise connects directly.',
        bankUpdateDone: 'Fingerprint bank updated from upstream: {n} models, built {date}.',
        bankUpdateCurrent: 'Fingerprint bank is up to date (built {date}).',
        bankUpdateFailed: 'Could not update the fingerprint bank: {error}',
        bankSourceBundled: 'Source: bundled with the plugin',
        bankSourceSynced: 'Source: synced from upstream on {date}',
        referenceSummary: 'Reference bank: {n} models · {date}',
        sampleOutputRate: 'Output rate: {rate}',
        roundOutputRate: 'Round average: {rate}',
        runOutputRate: 'Run average: {rate}',
        testedTarget: 'Tested: {provider} / {model}',
        throughputMissing: 'Unavailable',
        ratePending: '—',
        throughputHint: 'Provider-reported output tokens ÷ full request time (including waiting and streaming), not decode speed. Aggregates only include successful samples with measured rates.',
        rounds: 'Rounds',
        parallel: 'Parallel',
        showReplies: 'Show prompts and raw replies',
        start: 'Start detection',
        running: 'Detecting…',
        cancel: 'Cancel',
        rerun: 'Run again',
        loading: 'Loading registered DSH providers…',
        noProvider: 'No channel with models is available (channels without models are hidden).',
        cost: 'With the default 3 replies per batch: short makes 3 real calls per round, long makes 3 per round (long batch only), and pair makes 6 per round (short + long batch); each call returns about 300 integers, in parallel by default and billed by your provider. Retry a rate-limited sample on its own card.',
        closedSet: 'Ranking only compares models inside the reference bank: unlisted models still get a closest candidate, and confidence is not proof of identity.',
        usageTitle: 'Two ways to use it',
        usagePanel: 'Pick a provider and a model here to watch sampling and ranking live.',
        usageChat: 'Or tell the assistant in any conversation: “detect the current model’s fingerprint”. It calls the llm_fingerprint tool for the same check.',
        chatExample: 'Detect the current model with llm_fingerprint',
        copy: 'Copy prompt',
        copied: 'Copied',
        howTitle: 'How to read the result',
        how1: 'Calibrated confidence needs three complete replies; partial samples only produce a ranking.',
        how2: 'Abnormally truncated samples rank without calibrated confidence. Retry failed samples individually instead of re-running the whole round.',
        how3: 'Confidence is relative within the reference bank and does not cover unlisted models or prove a channel trustworthy.',
        samples: 'Samples',
        candidates: 'Candidates',
        confidence: 'Confidence',
        noConfidence: 'Uncalibrated',
        round: 'Round {n}',
        used: 'Valid samples {n}/{total}',
        truncatedNote: 'Some samples were accepted after truncation; the distribution may be incomplete. Consider re-running.',
        roundInProgress: 'Sampling…',
        topCandidate: 'Most frequent candidate',
        validRounds: 'Scored rounds',
        stateQueued: 'Queued',
        stateRequesting: 'Requesting',
        stateStreaming: 'Streaming',
        stateComplete: 'Complete',
        stateTruncated: 'Truncated',
        stateFailed: 'Failed',
        stateCancelled: 'Cancelled',
        sequence: 'Sequence check',
        modelLike: 'Looks like a language model',
        notModelLike: 'Does not look like a language model',
        usage: 'Token usage',
        prompt: 'Prompt',
        reply: 'Reply',
        empty: 'Pick a provider and a model to start, or ask the assistant in a conversation.',
        refresh: 'Refresh',
        back: 'Back to conversation',
        reference: 'Reference bank',
        error: 'Something went wrong',
        partial: 'Only some samples were valid; confidence is unavailable.',
        unscorable: 'No scorable result.',
        relativeConfidence: 'Relative confidence inside the reference bank, not proof of identity',
        scoreOnly: 'Ranking score (not a probability)',
        noSequence: 'No valid samples; sequence check unavailable',
        tied: 'Rounds are tied; no majority candidate',
        incomplete: 'The run did not finish; results below are incomplete',
        cancelled: 'Cancelled',
        cancelling: 'Cancelling…',
        statusError: 'Detection failed',
        noModels: 'This provider has no available models',
        retry: 'Retry',
        retrying: 'Retrying…',
        retryHint: 'Re-samples with the same prompt and recomputes this round.',
        effort: 'Reasoning effort',
        effortDefault: 'Model default',
        effortUnsupported: 'This model does not expose reasoning efforts; the provider default is used.',
        referenceUnavailable: 'Reference bank unavailable; detection is disabled',
        phasePreparing: 'Preparing',
        phaseScoring: 'Scoring',
        roundOf: 'Round {n}/{total}',
        starRepo: 'Star on GitHub',
        network: 'Outbound network',
        networkDirect: 'Direct (default)',
        networkSystem: 'System proxy',
        networkManual: 'Manual proxy',
        proxyMode: 'Proxy mode',
        proxyUrl: 'Proxy address',
        proxyUrlHint: 'For example http://127.0.0.1:7897 or socks5://127.0.0.1:1080',
        proxyApply: 'Apply',
        proxyTest: 'Test connection',
        proxyTesting: 'Testing…',
        proxyActive: 'Active: {value}',
        proxyTestOk: 'Reachable (HTTP {status}, {ms} ms)',
        proxyTestFail: 'Failed: {error}',
        proxyNote: 'Applies to every outbound model request in the DSH process and takes effect immediately; the choice is saved for next start.',
        history: 'History',
        historyEmpty: 'No detection history yet. Completed runs are saved locally.',
        historySearch: 'Filter by provider, model, or candidate…',
        historyNoMatch: 'No matching history entries.',
        historyRefresh: 'Refresh',
        historyClear: 'Clear',
        historyClearConfirm: 'Confirm clear?',
        historyDelete: 'Delete',
        historyLoading: 'Loading history record…',
        historyViewing: 'Viewing history record',
        historyReuse: 'Fill form',
        historyBackLive: 'Back to current run',
        historyClose: 'Close history view',
        historySourcePanel: 'Panel',
        historySourceTool: 'Chat',
        historyStatusComplete: 'Complete',
        historyStatusCancelled: 'Cancelled',
        historyStatusError: 'Failed',
        historyRounds: '{valid}/{total} rd',
        historyReadonlyNote: 'Archived snapshot. Click “Fill form” to re-run with the same settings.',
        targetLabel: 'Tested target',
        resultLabel: 'Closest model',
        statTop: 'Candidate hits',
        statRate: 'Avg output rate',
        statRounds: '{n}/{total} rounds',
        progressLabel: 'Overall progress',
        helpTitle: 'Help',
        bankFamilyCount: '{n}',
        driftLabel: 'Reference cluster drift',
        driftNormal: 'Normal (within P95)',
        driftElevated: 'Mild shift',
        driftHigh: 'High shift',
        historyFilterAll: 'All',
        historyFilterFingerprint: 'Fingerprint',
        historyFilterQuality: 'A/B check',
        historyModeCompare: 'A/B',
        qModeCompare: 'A/B compare',
        qPreset: 'Preset',
        qPresetQuick: 'Quick',
        qPresetStandard: 'Standard',
        qPresetDeep: 'Deep',
        qScope: 'Compare scope',
        qScopeBoth: 'Capability + distribution',
        qScopeCap: 'Capability only',
        qScopeDist: 'Distribution & greedy',
        qRefProvider: 'Reference provider',
        qRefModel: 'Reference model',
        qRefEffort: 'Reference effort',
        qTargetSection: 'Target channel',
        qTargetBadge: 'TARGET',
        qTargetDesc: 'Route under test or suspected of quantization',
        qRefSection: 'Reference baseline',
        qRefBadge: 'BASELINE',
        qRefDesc: 'Pick an official full-precision or trusted route',
        qSwapRoutes: 'Swap target and reference',
        qSameRouteHint: 'Reference matches target right now; pick an official baseline to detect quantization drift.',
        qEstimateCalls: 'Estimated calls: {n} ({detail} + 1 AI summary)',
        qEstimateBoth: 'probes {cap} + dist/greedy {dist}',
        qEstimateCap: 'probes {cap}',
        qEstimateDist: 'dist/greedy {dist}',
        qStart: 'Start comparison',
        qRunning: 'Comparing…',
        qRerun: 'Compare again',
        qInterpreting: 'Generating AI evaluation via reference model…',
        qVerdictAiBadge: 'AI · {model}',
        qVerdictRuleBadge: 'Rule-based',
        qEmpty: 'Pick a target route on the left and a trusted reference baseline inside the highlighted card on the right, then run A/B capability, T=0 greedy, and MMD checks.',
        qScoreLabel: 'Health score',
        qRiskHealthy: 'Healthy',
        qRiskWarning: 'Warning',
        qRiskDegraded: 'Degraded',
        qRiskInsufficient: 'Insufficient',
        qRegNone: 'No regression',
        qRegMild: 'Mild drop',
        qRegSevere: 'Severe drop',
        qMmdTitle: 'MMD distribution test (logprobs-free)',
        qMmdConsistent: 'Consistent',
        qMmdMildDrift: 'Mild drift',
        qMmdDivergent: 'Divergent',
        qMmdInsufficient: 'Insufficient',
        qMmdHint: 'Uses a positive-definite string kernel and 500 stratified permutations. p < 0.01 divergent, p < 0.05 mild drift.',
        qGreedyTitle: 'T=0 greedy trajectory divergence',
        qGreedyHint: 'Identical full-precision weights stay closely aligned at T=0; mild/moderate quantization perturbs logits and causes early top-1 flips.',
        qGreedyIdentical: 'Identical',
        qGreedyMinorFlip: 'Minor flip',
        qGreedyDivergent: 'Divergent',
        qGreedyInsufficient: 'Insufficient',
        qDistSampling: 'Sampling… {done}/{total}',
        qDistCounts: 'Target {tDone}/{tTotal} · Ref {rDone}/{rTotal} · Failed {failed}',
        qDistRetryFailed: 'Retry failed',
        qGreedyFlipRate: 'Early flip rate',
        qGreedyPrefix: 'Prefix match',
        qGreedyExact: 'Exact match',
        qGreedyDiffAt: 'diff @{pos}',
        qGreedyExplainIdentical: 'Interpretation: deterministic decoding aligns closely with no notable top-1 flip.',
        qGreedyExplainMinor: 'Interpretation: minor token flips observed, likely mild quantization or serving-engine variance.',
        qGreedyExplainDivergent: 'Interpretation: frequent early top-1 flips indicate substantial logit divergence between routes.',
        qMmdExplainConsistent: 'Interpretation: no statistically significant distribution shift detected (p >= 0.05).',
        qMmdExplainMild: 'Interpretation: mild distribution drift (0.01 <= p < 0.05); read alongside greedy flip rate.',
        qMmdExplainDivergent: 'Interpretation: rejects same-distribution null hypothesis (p < 0.01), suggesting quantization or backend change.',
        qVerdictTitle: 'Evaluation',
        qVerdictAdvice: 'Advice',
        qBaselineDiff: 'vs previous run',
        qCompareDelta: 'A/B delta (target - ref)',
        qPairedPair: 'paired {target} vs {ref}',
        qUnpairedTag: 'Paired {paired}/{total}, {unpaired} unpaired',
        qTempFallbackWarn: 'Temperature fallback: {sides} rejected temperature; using provider default.',
        qCapTempFallbackWarn: 'Temperature fallback: {sides} rejected temperature during capability probes; using provider default.',
        qTempReasoningNote: 'Explicit temperature was sent (providers with reasoningEffort may still ignore it upstream).',
        qDimensions: 'Dimension scores',
        qProbesTarget: 'Target probes',
        qProbesRef: 'Reference probes',
        qStateUnsupported: 'Unsupported',
        qToolCalls: 'Tool calls',
        qLoopFlag: 'Repetition loop detected',
        qNiahRecall: 'NIAH recall',
        qPassCount: 'Probes passed',
        qHelpTitle: 'How quality checks work & black-box limits',
        qHelp1: 'Every probe randomizes its parameters per run to resist caching/memorization, graded locally in deterministic JS.',
        qHelp2: 'Black-box probes cannot identify exact quantization formats (e.g. AWQ-4bit vs Q4_K_M); they report degradation signals and distribution drift only.',
        qHelp3: 'Different serving engines (vLLM / SGLang), hardware, or system prompts can cause mild drift; read score deltas and MMD p-value together.',
        qSideTarget: 'Target',
        qSideRef: 'Reference',
        modeLabel: 'Detection mode',
        modeShort: 'Short context (upstream)',
        modeLong: 'Long context only',
        modePair: 'Long vs short pair',
        longCharsLabel: 'Long context size',
        charUnit: '{n} chars',
        longModeNote: 'Long context adds synthetic neutral background to the same challenges. It only compares the same route against itself; the reference bank was collected with no background, so long-context rankings are for reference only.',
        longCostHint: 'Long context: every challenge carries the background again, so input tokens grow with each call.',
        lcTitle: 'Long-context comparison',
        lcVerdictStable: 'Stable (lead only)',
        lcVerdictDrift: 'Length-related drift (lead only)',
        lcVerdictUndetermined: 'Undetermined',
        lcShort: 'Short batch',
        lcLong: 'Long batch',
        lcSamples: '{n} samples',
        lcHellinger: 'Hellinger distance',
        lcLastDigit: 'Last-digit TV',
        lcLagOne: 'Lag-1 autocorr delta',
        lcTopSame: 'Same top candidate',
        lcTopShort: 'Short top-1',
        lcTopLong: 'Long top-1',
        lcRound: 'Round {n}',
        lcNoComparison: 'No short-batch contrast in long-only mode; use pair mode to compare.',
        lcDisclaimer: 'Verdicts are length-related leads, not identity proof or evidence of a model swap.',
        lcFlags: 'Signals',
        lcCalibration: 'Calibration',
        lcCalibrationMissing: 'Uncalibrated: distances are shown only, no drift verdict',
        lcPermCalibration: 'same-length, same-space Monte Carlo permutation null ({n} permutations; median {median}, null p95 {p95} shown for display only)',
        lcPermSignificant: 'Monte Carlo permutation p={p} ≤ α={alpha} → above the significance threshold',
        lcPermNotSignificant: 'Monte Carlo permutation p={p} > α={alpha} → not above the significance threshold',
        lcPermIncomplete: 'Incomplete calibration (permutation p or α missing): distances are shown only, significance is not read',
        lcLegacyCalibration: 'historical record · legacy rule (reference same-length null; median {median}, p95 {p95}, n={n})',
        lcLegacyAbove: 'legacy p95 rule flagged it as above; not comparable with the current permutation test (lead only)',
        lcLegacyBelow: 'legacy p95 rule did not flag it; not comparable with the current permutation test',
        lcP95TitlePerm: 'null p95 (display only, not a decision threshold)',
        lcP95TitleLegacy: 'legacy p95 (historical record; current rule uses permutation p ≤ α)',
      },
    }

    const pickDict = () => {
      const raw = (navigator.languages?.[0] || navigator.language || 'en').toLowerCase()
      return raw.startsWith('zh') ? DICTS['zh-CN'] : DICTS.en
    }

    const dictFor = (locale) => {
      try {
        const current = locale?.getLocale?.()?.id || locale?.getSnapshot?.()?.id
        if (current && String(current).toLowerCase().startsWith('zh')) return DICTS['zh-CN']
        if (!current) return pickDict()
      } catch { return pickDict() }
      return DICTS.en
    }

    function translateWith(dict, key, params) {
      let text = dict?.[key] ?? DICTS.en[key] ?? key
      for (const [name, value] of Object.entries(params ?? {})) text = text.split(`{${name}}`).join(String(value))
      return text
    }

    function translate(locale, key, params) {
      return translateWith(dictFor(locale), key, params)
    }

    /**
     * 描述长上下文校准结果，按记录实际使用的方法区分（兼容历史记录）：
     * - permutation：同长度同空间蒙特卡洛置换零分布，判定线是置换 p ≤ α；中位数 / p95 只展示。
     * - legacy：历史记录里的参考库同长度 null 口径（按 p95 判定），只作历史说明，不与新口径混用。
     * - none：没有可用的校准信息。
     */
    function longCalibrationKind(c) {
      const h = c?.hellingerNull
      if (!h || typeof h !== 'object') return 'none'
      if (c.calibrationStatus === 'unavailable') return 'none'
      if (c.calibrationStatus === 'reference-null') return 'legacy'
      if (c.calibrationStatus === 'permutation-null') return 'permutation'
      // 没有标注 status 的旧记录：只有带置换标记与 p 值的才是新口径，其余按历史 p95 口径展示。
      return (h.method === 'permutation' && Number.isFinite(h.pValue)) ? 'permutation' : 'legacy'
    }

    function describeLongCalibration(c, dict) {
      const kind = longCalibrationKind(c)
      if (kind === 'none') return { kind, text: '', title: '' }
      const h = c.hellingerNull
      const fmt = (value, digits = 4) => (typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '—')
      const head = translateWith(dict, 'lcCalibration')
      if (kind === 'permutation') {
        const text = `${head}: ${translateWith(dict, 'lcPermCalibration', {
          n: Number.isFinite(h.pairs) ? h.pairs : '—',
          median: fmt(h.median),
          p95: fmt(h.p95),
        })}`
        const p = Number.isFinite(h.pValue) ? h.pValue : null
        const alpha = Number.isFinite(h.alpha) ? h.alpha : null
        const verdict = p === null || alpha === null
          ? translateWith(dict, 'lcPermIncomplete')
          : translateWith(dict, p <= alpha ? 'lcPermSignificant' : 'lcPermNotSignificant', { p: fmt(p), alpha: String(alpha) })
        return { kind, text: `${text} · ${verdict}`, title: translateWith(dict, 'lcP95TitlePerm') }
      }
      // 历史记录：旧口径按参考库同长度 null 的 p95 判定，只按旧记录自己的字段说明。
      const text = `${head}: ${translateWith(dict, 'lcLegacyCalibration', {
        median: fmt(h.median),
        p95: fmt(h.p95),
        n: Number.isFinite(h.pairs) ? h.pairs : '—',
      })}`
      const verdict = c.hellingerAboveNull === true
        ? translateWith(dict, 'lcLegacyAbove')
        : c.hellingerAboveNull === false ? translateWith(dict, 'lcLegacyBelow') : ''
      return { kind, text: verdict ? `${text} · ${verdict}` : text, title: translateWith(dict, 'lcP95TitleLegacy') }
    }

    const css = `
.dfp-root{height:100%;overflow:auto;background-color:var(--dsw-alias-bg-base);background-image:radial-gradient(1100px 360px at 50% -140px,color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent),transparent 70%);color:var(--dsw-alias-label-primary);padding:24px 28px 48px;box-sizing:border-box}
.dfp-inner{max-width:900px;margin:0 auto;display:flex;flex-direction:column;gap:18px}
.dfp-head{position:relative;overflow:hidden;display:flex;align-items:center;justify-content:space-between;gap:18px;padding:22px 24px;border-radius:18px;background-color:var(--dsw-alias-bg-layer-1);background-image:linear-gradient(135deg,var(--dsw-alias-bg-layer-1) 0%,var(--dsw-alias-bg-layer-2) 100%);border:1px solid var(--dsw-alias-border-l1);box-shadow:0 1px 2px rgba(0,0,0,.04),0 18px 36px -30px rgba(0,0,0,.45)}
.dfp-head::after{content:"";position:absolute;right:-70px;top:-110px;width:280px;height:280px;border-radius:50%;background:radial-gradient(circle,color-mix(in srgb,var(--dsw-alias-brand-primary) 24%,transparent) 0%,transparent 68%);pointer-events:none}
.dfp-head>*{position:relative;z-index:1}
.dfp-brand{display:flex;align-items:center;gap:14px;min-width:0}
.dfp-logo{flex-shrink:0;width:44px;height:44px;border-radius:13px;display:grid;place-items:center;background-color:var(--dsw-alias-brand-primary);background-image:linear-gradient(135deg,rgba(255,255,255,.24),rgba(255,255,255,0) 60%);color:var(--dsw-alias-bg-base);box-shadow:0 8px 18px -10px color-mix(in srgb,var(--dsw-alias-brand-primary) 90%,transparent)}
.dfp-title-group{min-width:0}
.dfp-title{margin:0;font-size:21px;font-weight:700;letter-spacing:-.02em;line-height:1.25}
.dfp-sub{margin:6px 0 0;font-size:13px;line-height:1.65;color:var(--dsw-alias-label-secondary);max-width:640px;text-wrap:pretty}
.dfp-head-actions{display:flex;align-items:center;gap:10px;flex-shrink:0}
.dfp-card{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:16px;padding:20px;box-shadow:0 1px 2px rgba(0,0,0,.03)}
.dfp-form{display:grid;grid-template-columns:1.2fr 1.4fr 88px 88px 1fr;gap:14px}
.dfp-field{display:flex;flex-direction:column;gap:7px;min-width:0}
.dfp-field label{font-size:12px;font-weight:600;letter-spacing:.02em;color:var(--dsw-alias-label-secondary)}
.dfp-field select,.dfp-field input{width:100%;box-sizing:border-box;height:38px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:0 12px;font-size:13px;font-family:inherit;outline:none;transition:border-color .15s ease,box-shadow .15s ease}
.dfp-field select{appearance:none;-webkit-appearance:none;padding-right:30px;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 4.5L6 7.5L9 4.5' stroke='%2381858c' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 10px center;cursor:pointer}
.dfp-field select:hover:not(:disabled),.dfp-field input:hover:not(:disabled){border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 45%,var(--dsw-alias-border-l1))}
.dfp-field select:focus,.dfp-field input:focus{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent)}
.dfp-field select:disabled{opacity:.55;cursor:not-allowed}
.dfp-actions{display:flex;align-items:center;gap:10px;margin-top:18px;flex-wrap:wrap}
.dfp-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:36px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border-radius:10px;padding:8px 16px;font-size:13px;font-weight:500;font-family:inherit;line-height:1.2;cursor:pointer;text-decoration:none;white-space:nowrap;transition:border-color .15s ease,background .15s ease,color .15s ease,transform .15s ease,box-shadow .15s ease}
.dfp-btn:hover:not(:disabled){border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-brand-primary) 6%,var(--dsw-alias-bg-layer-2))}
.dfp-btn:active:not(:disabled){transform:translateY(1px)}
.dfp-btn:focus-visible,.dfp-field select:focus-visible,.dfp-details summary:focus-visible,.dfp-tab:focus-visible,.dfp-history-item:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dfp-btn:disabled{opacity:.5;cursor:default}
.dfp-primary{background-color:var(--dsw-alias-brand-primary);background-image:linear-gradient(135deg,rgba(255,255,255,.2),rgba(255,255,255,0) 55%);border-color:transparent;color:var(--dsw-alias-bg-base);font-weight:650;padding:9px 22px;min-height:40px;box-shadow:0 10px 20px -12px color-mix(in srgb,var(--dsw-alias-brand-primary) 90%,transparent)}
.dfp-primary:hover:not(:disabled){background-color:var(--dsw-alias-brand-primary);border-color:transparent;filter:brightness(1.06);box-shadow:0 12px 24px -12px color-mix(in srgb,var(--dsw-alias-brand-primary) 95%,transparent);transform:translateY(-1px)}
.dfp-primary:active:not(:disabled){transform:translateY(0)}
.dfp-btn.dfp-star{border-radius:999px;padding:7px 14px;color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 70%,transparent);backdrop-filter:blur(6px)}
.dfp-btn.dfp-star svg{color:#e3a008}
.dfp-btn.dfp-star:hover{transform:translateY(-1px)}
.dfp-btn-ghost{border-color:transparent;background:transparent}
.dfp-check{display:flex;align-items:center;gap:7px;font-size:12px;color:var(--dsw-alias-label-secondary);cursor:pointer;user-select:none}
.dfp-check input{accent-color:var(--dsw-alias-brand-primary);cursor:pointer}
.dfp-note{font-size:12px;line-height:1.65;color:var(--dsw-alias-label-secondary);margin:0}
.dfp-usage-list{margin:0;padding-left:18px;font-size:13px;line-height:1.85;color:var(--dsw-alias-label-secondary)}
.dfp-chat-example{display:flex;align-items:center;gap:10px;margin-top:12px;flex-wrap:wrap}
.dfp-chat-example code{flex:1;min-width:220px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:8px 12px;font-size:12px;color:var(--dsw-alias-label-primary);white-space:normal}
.dfp-how{margin-top:0;font-size:13px;color:var(--dsw-alias-label-secondary)}
.dfp-how>summary{cursor:pointer;font-weight:600;color:var(--dsw-alias-label-primary)}
.dfp-how[open]>summary{margin-bottom:10px}
.dfp-how summary:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dfp-error{color:var(--dsw-alias-state-error-primary);font-size:13px;white-space:pre-wrap}
.dfp-card.dfp-error,.dfp-card.dfp-warn{display:flex;align-items:flex-start;gap:10px;padding:14px 16px;font-size:13px;line-height:1.6;border-color:color-mix(in srgb,currentColor 30%,var(--dsw-alias-border-l1));background:color-mix(in srgb,currentColor 6%,var(--dsw-alias-bg-layer-1));box-shadow:inset 3px 0 0 currentColor}
.dfp-form-foot{display:flex;flex-direction:column;gap:6px;margin-top:16px;padding-top:14px;border-top:1px dashed var(--dsw-alias-border-l1)}
.dfp-ref{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--dsw-alias-label-secondary)}
.dfp-dot{flex-shrink:0;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-success-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-success-primary) 18%,transparent)}
.dfp-dot.warn{background:var(--dsw-alias-state-warn-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-warn-primary) 18%,transparent)}
.dfp-dot.live{background:var(--dsw-alias-brand-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 20%,transparent);animation:dfp-pulse 1.4s ease-in-out infinite}
@keyframes dfp-pulse{50%{opacity:.35}}
.dfp-link{border:none;background:none;padding:0;margin:0;font:inherit;font-size:12px;font-weight:600;color:var(--dsw-alias-brand-primary);cursor:pointer;text-underline-offset:3px}
.dfp-link:hover:not(:disabled){text-decoration:underline}
.dfp-link:disabled{opacity:.5;cursor:default}
.dfp-link:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;border-radius:4px}
.dfp-hero{position:relative;overflow:hidden;border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 28%,var(--dsw-alias-border-l1));background-image:radial-gradient(520px 180px at 100% 0%,color-mix(in srgb,var(--dsw-alias-brand-primary) 9%,transparent),transparent 70%)}
.dfp-eyebrow{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--dsw-alias-label-secondary);display:flex;align-items:center;gap:8px}
.dfp-target{margin-top:4px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px;font-weight:600;overflow-wrap:anywhere}
.dfp-hero-result{margin-top:18px;padding-top:16px;border-top:1px solid var(--dsw-alias-border-l1)}
.dfp-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-top:16px}
.dfp-stat{padding:10px 12px;border-radius:12px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);min-width:0}
.dfp-stat-label{font-size:11px;color:var(--dsw-alias-label-secondary);display:flex;align-items:center;gap:5px}
.dfp-stat-value{margin-top:4px;font-size:15px;font-weight:650;font-variant-numeric:tabular-nums;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dfp-info{display:inline-grid;place-items:center;width:13px;height:13px;border-radius:50%;border:1px solid currentColor;font-size:9px;font-weight:700;font-style:normal;line-height:1;cursor:help;opacity:.75}
.dfp-progress-row{display:flex;justify-content:space-between;gap:12px;margin-top:16px;font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.dfp-progress-row+.dfp-bar{margin-top:8px;height:8px}
.dfp-help{padding:4px 20px}
.dfp-help .dfp-how{padding:14px 0}
.dfp-help .dfp-how+.dfp-how{border-top:1px solid var(--dsw-alias-border-l1)}
.dfp-help .dfp-how>summary{list-style:none;display:flex;align-items:center;justify-content:space-between;gap:8px}
.dfp-help .dfp-how>summary::-webkit-details-marker{display:none}
.dfp-help .dfp-how>summary::after{content:"";width:7px;height:7px;border-right:1.5px solid var(--dsw-alias-label-secondary);border-bottom:1.5px solid var(--dsw-alias-label-secondary);transform:rotate(45deg) translateY(-2px);transition:transform .15s ease}
.dfp-help .dfp-how[open]>summary::after{transform:rotate(-135deg) translateY(-2px)}
.dfp-result-area{display:flex;flex-direction:column;gap:16px}
.dfp-result-top{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-top:10px}
.dfp-prediction{font-size:26px;font-weight:750;letter-spacing:-.02em;line-height:1.25;overflow-wrap:anywhere}
.dfp-prob{display:inline-flex;align-items:center;padding:3px 10px;border-radius:999px;font-size:16px;font-weight:650;line-height:1.4;color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,transparent);font-variant-numeric:tabular-nums}
.dfp-meta{font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.6}
.dfp-bar{height:6px;background:color-mix(in srgb,var(--dsw-alias-border-l1) 55%,var(--dsw-alias-bg-layer-2));border-radius:999px;overflow:hidden;margin-top:10px}
.dfp-bar>span{display:block;height:100%;border-radius:inherit;background-color:var(--dsw-alias-brand-primary);background-image:linear-gradient(90deg,rgba(255,255,255,.05),rgba(255,255,255,.28));transition:width .3s ease}
.dfp-round{border:1px solid var(--dsw-alias-border-l1);border-radius:16px;overflow:hidden;background:var(--dsw-alias-bg-layer-1);box-shadow:0 1px 2px rgba(0,0,0,.03)}
.dfp-round-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 18px;border-bottom:1px solid var(--dsw-alias-border-l1);flex-wrap:wrap;background:linear-gradient(180deg,color-mix(in srgb,var(--dsw-alias-bg-layer-2) 60%,transparent),transparent)}
.dfp-round-title{font-size:14px;font-weight:650}
.dfp-samples{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;padding:16px 18px}
.dfp-sample{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:12px;background:var(--dsw-alias-bg-layer-2);min-width:0;transition:border-color .15s ease}
.dfp-sample:hover{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 35%,var(--dsw-alias-border-l1))}
.dfp-sample-state{font-size:12px;font-weight:650;display:flex;justify-content:space-between;align-items:center;gap:8px}
.dfp-sample-idx{font-size:12px;font-weight:650;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.dfp-sample .dfp-tag{gap:5px}
.dfp-sample .dfp-tag .dfp-spinner{width:9px;height:9px;border-width:1.5px;margin:0}
.dfp-sample .dfp-bar{height:4px;margin-top:10px}
.dfp-sample-meta{display:flex;justify-content:space-between;gap:8px;margin-top:8px;font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums}
.dfp-sample details>summary{font-size:12px;color:var(--dsw-alias-label-secondary);cursor:pointer;margin-top:8px}
.dfp-sample details>summary:hover{color:var(--dsw-alias-label-primary)}
.dfp-sample.is-failed{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,var(--dsw-alias-border-l1))}
.dfp-sample.is-active{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 40%,var(--dsw-alias-border-l1))}
.dfp-bar.ok>span{background-color:var(--dsw-alias-state-success-primary)}
.dfp-bar.bad>span{background-color:var(--dsw-alias-state-error-primary)}
.dfp-bar.warn>span{background-color:var(--dsw-alias-state-warn-primary)}
.dfp-tag-brand{color:var(--dsw-alias-brand-primary);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent)}
.dfp-sample-count{font-size:12px;color:var(--dsw-alias-label-secondary);margin-top:6px}
.dfp-sample-error{font-size:12px;color:var(--dsw-alias-state-error-primary);margin-top:6px;white-space:pre-wrap;word-break:break-word}
.dfp-sample-text{font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary);white-space:pre-wrap;word-break:break-word;max-height:150px;overflow:auto;margin-top:8px}
.dfp-ok{color:var(--dsw-alias-state-success-primary)}
.dfp-warn{color:var(--dsw-alias-state-warn-primary)}
.dfp-bad{color:var(--dsw-alias-state-error-primary)}
.dfp-candidates{padding:0 18px 18px;display:flex;flex-direction:column;gap:10px}
.dfp-candidate{display:grid;grid-template-columns:22px 1fr auto;gap:6px 10px;align-items:center;font-size:13px}
.dfp-rank{width:22px;height:22px;border-radius:7px;display:grid;place-items:center;font-size:11px;font-weight:700;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);box-sizing:border-box;font-variant-numeric:tabular-nums}
.dfp-candidate.top .dfp-rank{background:var(--dsw-alias-brand-primary);border-color:transparent;color:var(--dsw-alias-bg-base)}
.dfp-candidate.top .dfp-candidate-name{font-weight:650}
.dfp-candidate.top .dfp-candidate-prob{color:var(--dsw-alias-brand-primary);font-weight:650}
.dfp-candidate:not(.top) .dfp-bar>span{background-color:color-mix(in srgb,var(--dsw-alias-label-secondary) 45%,transparent);background-image:none}
.dfp-candidate-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dfp-candidate-prob{font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary)}
.dfp-candidate .dfp-bar{grid-column:2/-1;margin-top:0;height:4px}
.dfp-section-title{font-size:11px;font-weight:700;color:var(--dsw-alias-label-secondary);text-transform:uppercase;letter-spacing:.08em;margin:0 0 10px}
.dfp-details{border-top:1px solid var(--dsw-alias-border-l1);padding:12px 18px;font-size:12px;color:var(--dsw-alias-label-secondary)}
.dfp-details summary{cursor:pointer;font-weight:600;color:var(--dsw-alias-label-primary);list-style:none;display:flex;align-items:center;justify-content:space-between;gap:8px}
.dfp-details summary::-webkit-details-marker{display:none}
.dfp-details summary::after{content:"";width:6px;height:6px;border-right:1.5px solid var(--dsw-alias-label-secondary);border-bottom:1.5px solid var(--dsw-alias-label-secondary);transform:rotate(45deg) translateY(-2px);transition:transform .15s ease}
.dfp-details[open]>summary::after{transform:rotate(-135deg) translateY(-2px)}
.dfp-details-grid{display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:10px;font-variant-numeric:tabular-nums}
.dfp-empty{padding:36px 16px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.6}
.dfp-card.dfp-empty-card{border-style:dashed;background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 55%,transparent);box-shadow:none}
.dfp-empty-icon{width:44px;height:44px;margin:0 auto 12px;border-radius:14px;display:grid;place-items:center;color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,transparent)}
.dfp-spinner{display:inline-block;width:12px;height:12px;border:2px solid var(--dsw-alias-border-l2);border-top-color:var(--dsw-alias-brand-primary);border-radius:50%;animation:dfp-spin .8s linear infinite;vertical-align:-2px;margin-right:6px}
@keyframes dfp-spin{to{transform:rotate(360deg)}}
.dfp-tabs{display:inline-flex;flex-wrap:wrap;gap:4px;padding:5px;border-radius:14px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);width:fit-content;max-width:100%;box-sizing:border-box;box-shadow:inset 0 1px 2px rgba(0,0,0,.04)}
.dfp-tab{position:relative;display:inline-flex;align-items:center;justify-content:center;gap:7px;border:none;background:transparent;color:var(--dsw-alias-label-secondary);padding:8px 16px;border-radius:10px;font-size:13px;font-weight:500;font-family:inherit;line-height:1.2;cursor:pointer;white-space:nowrap;transition:background .15s ease,color .15s ease,box-shadow .15s ease}
.dfp-tab-new-dot{position:absolute;top:6px;right:6px;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-error-primary,#ef4444);box-shadow:0 0 0 2px var(--dsw-alias-bg-layer-1);pointer-events:none}
.dfp-tab:hover:not(.active){color:var(--dsw-alias-label-primary);background:color-mix(in srgb,var(--dsw-alias-bg-layer-2) 65%,transparent)}
.dfp-tab.active,.dfp-tab[aria-pressed="true"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 12%,var(--dsw-alias-bg-layer-1));color:var(--dsw-alias-brand-primary);font-weight:650;box-shadow:0 0 0 1px color-mix(in srgb,var(--dsw-alias-brand-primary) 24%,transparent)}
.dfp-tab-count{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:18px;padding:0 6px;border-radius:999px;font-size:11px;font-weight:650;line-height:1;font-variant-numeric:tabular-nums;background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent);color:var(--dsw-alias-brand-primary);box-sizing:border-box}
.dfp-tab.active .dfp-tab-count,.dfp-tab[aria-pressed="true"] .dfp-tab-count{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base)}
.dfp-history-card{}
.dfp-history-banner{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 45%,var(--dsw-alias-border-l1));background-color:var(--dsw-alias-bg-layer-1);background-image:linear-gradient(135deg,var(--dsw-alias-bg-layer-1),color-mix(in srgb,var(--dsw-alias-brand-primary) 8%,var(--dsw-alias-bg-layer-1)))}
.dfp-history-banner-info{display:flex;flex-direction:column;gap:4px;min-width:0}
.dfp-history-banner-title{font-size:13px;font-weight:650;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dfp-history-banner-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dfp-history-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px}
.dfp-history-title{margin:0;font-size:16px;font-weight:650;letter-spacing:-.01em;display:flex;align-items:center;gap:8px}
.dfp-history-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dfp-history-search{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:8px 12px;font-size:12.5px;font-family:inherit;width:230px;max-width:100%;outline:none;box-sizing:border-box;transition:border-color .15s ease,box-shadow .15s ease}
.dfp-history-search:focus{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 18%,transparent)}
.dfp-history-list{display:flex;flex-direction:column;gap:10px;max-height:520px;overflow:auto;padding:2px}
.dfp-history-item{position:relative;display:flex;align-items:center;justify-content:space-between;gap:14px;padding:13px 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-2);cursor:pointer;text-align:left;width:100%;box-sizing:border-box;color:inherit;transition:border-color .15s ease,transform .15s ease,box-shadow .15s ease,background .15s ease}
.dfp-history-item:hover{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 55%,var(--dsw-alias-border-l1));transform:translateY(-1px);box-shadow:0 8px 18px -14px rgba(0,0,0,.45)}
.dfp-history-item.active{border-color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 7%,var(--dsw-alias-bg-layer-2));box-shadow:inset 3px 0 0 var(--dsw-alias-brand-primary)}
.dfp-history-main{display:flex;flex-direction:column;gap:5px;min-width:0;flex:1}
.dfp-history-row{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0}
.dfp-history-target{font-size:13px;font-weight:650;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.dfp-history-meta{font-size:12px;color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dfp-history-right{display:flex;align-items:center;gap:10px;flex-shrink:0}
.dfp-history-result{text-align:right;display:flex;flex-direction:column;gap:2px;min-width:0}
.dfp-history-pred{font-size:13px;font-weight:650;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dfp-history-prob{font-size:12px;color:var(--dsw-alias-brand-primary);font-variant-numeric:tabular-nums;font-weight:650}
.dfp-tag{display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:500;line-height:1.5;border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-1);white-space:nowrap}
.dfp-tag-ok{color:var(--dsw-alias-state-success-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 10%,transparent)}
.dfp-tag-warn{color:var(--dsw-alias-state-warn-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 10%,transparent)}
.dfp-tag-bad{color:var(--dsw-alias-state-error-primary);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,transparent);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}
.dfp-btn-sm{min-height:30px;padding:5px 12px;font-size:12px;border-radius:8px}
.dfp-btn-danger:hover:not(:disabled){border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,var(--dsw-alias-bg-layer-2))}
.dfp-bank-group{margin-top:20px}
.dfp-bank-group .dfp-section-title{text-transform:none;letter-spacing:0;font-size:12px;margin-bottom:8px}
.dfp-bank-group .dfp-section-title{display:flex;align-items:center;gap:8px}
.dfp-bank-list{padding:0;margin:0;list-style:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px}
.dfp-bank-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2);font-size:13px;min-width:0;transition:border-color .15s ease}
.dfp-bank-row:hover{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 40%,var(--dsw-alias-border-l1))}
.dfp-bank-row>div{min-width:0}
.dfp-bank-row strong{font-weight:600;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dfp-bank-row .dfp-meta{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dfp-bank-row>.dfp-meta{flex-shrink:0;font-variant-numeric:tabular-nums}
.dfp-bank-search{flex:1 1 260px;width:auto;max-width:380px}
@media (hover:hover){.dfp-history-del{opacity:.42;transition:opacity .15s ease}.dfp-history-item:hover .dfp-history-del,.dfp-history-item:focus-within .dfp-history-del,.dfp-history-del:focus-visible{opacity:1}}
.dfp-tested-target{font-size:15px;font-weight:650;overflow-wrap:anywhere}
.dfp-q-opts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:16px;padding-top:14px;border-top:1px dashed var(--dsw-alias-border-l1)}
.dfp-compare-arena{display:grid;grid-template-columns:minmax(0,1fr) 52px minmax(0,1fr);gap:12px;align-items:stretch}
.dfp-arena-box{position:relative;overflow:hidden;border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:12px;min-width:0;box-sizing:border-box;transition:border-color .15s ease,box-shadow .15s ease}
.dfp-arena-box.is-target{background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1)}
.dfp-arena-box.is-ref{background-color:var(--dsw-alias-bg-layer-2);background-image:linear-gradient(155deg,color-mix(in srgb,var(--dsw-alias-brand-primary) 11%,transparent) 0%,transparent 62%);border:2px solid var(--dsw-alias-brand-primary);box-shadow:0 0 0 4px color-mix(in srgb,var(--dsw-alias-brand-primary) 13%,transparent),0 14px 28px -20px color-mix(in srgb,var(--dsw-alias-brand-primary) 65%,transparent)}
.dfp-arena-box.is-ref::before{content:"";position:absolute;left:0;right:0;top:0;height:3px;background:linear-gradient(90deg,var(--dsw-alias-brand-primary),color-mix(in srgb,var(--dsw-alias-brand-primary) 50%,#38bdf8));pointer-events:none}
.dfp-arena-head{display:flex;flex-direction:column;gap:4px}
.dfp-arena-badge-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.dfp-arena-pill{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-size:11.5px;font-weight:700;letter-spacing:.03em;line-height:1.4;white-space:nowrap}
.dfp-arena-pill.target{background:color-mix(in srgb,var(--dsw-alias-label-secondary) 14%,transparent);color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l1)}
.dfp-arena-pill.ref{background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);box-shadow:0 4px 12px -6px color-mix(in srgb,var(--dsw-alias-brand-primary) 80%,transparent)}
.dfp-arena-desc{font-size:12px;color:var(--dsw-alias-label-secondary);line-height:1.45}
.dfp-arena-fields{display:flex;flex-direction:column;gap:10px}
.dfp-arena-box.is-ref .dfp-field label{color:var(--dsw-alias-brand-primary)}
.dfp-arena-box.is-ref .dfp-field select{border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 35%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-bg-layer-1) 85%,transparent)}
.dfp-arena-box.is-ref .dfp-field select:focus{border-color:var(--dsw-alias-brand-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-brand-primary) 22%,transparent)}
.dfp-arena-mid{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px}
.dfp-vs-badge{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;font-size:11px;font-weight:800;letter-spacing:.06em;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);box-shadow:0 4px 12px -8px rgba(0,0,0,.4)}
.dfp-swap-btn{width:32px;height:32px;padding:0;border-radius:9px;display:grid;place-items:center;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);cursor:pointer;transition:border-color .15s ease,color .15s ease,background .15s ease,transform .15s ease}
.dfp-swap-btn:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,var(--dsw-alias-brand-primary) 10%,var(--dsw-alias-bg-layer-2));transform:scale(1.06)}
.dfp-swap-btn:disabled{opacity:.45;cursor:default}
.dfp-ref-same-warn{font-size:11.5px;line-height:1.5;padding:7px 10px;border-radius:8px;color:var(--dsw-alias-state-warn-primary);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 10%,transparent);border:1px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary) 30%,transparent)}
@media (max-width:760px){.dfp-compare-arena{grid-template-columns:1fr}.dfp-arena-mid{flex-direction:row;padding:2px 0}.dfp-swap-btn svg{transform:rotate(90deg)}}
.dfp-dim-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px;padding:16px 18px}
.dfp-dim-card{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:12px;background:var(--dsw-alias-bg-layer-2);display:flex;flex-direction:column;gap:6px}
.dfp-dim-top{display:flex;justify-content:space-between;align-items:baseline;gap:8px}
.dfp-dim-name{font-size:12.5px;font-weight:600}
.dfp-dim-score{font-size:16px;font-weight:700;font-variant-numeric:tabular-nums}
.dfp-dim-card .dfp-bar{margin-top:2px;height:5px}
.dfp-probe-list{display:flex;flex-direction:column;gap:10px;padding:16px 18px}
.dfp-probe{border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:12px 14px;background:var(--dsw-alias-bg-layer-2);display:flex;flex-direction:column;gap:8px}
.dfp-probe.is-failed{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 35%,var(--dsw-alias-border-l1))}
.dfp-probe-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.dfp-probe-title{font-size:13px;font-weight:650;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dfp-probe-checks{display:flex;flex-wrap:wrap;gap:6px}
.dfp-verdict{margin-top:16px;padding:14px 16px;border-radius:12px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);display:flex;flex-direction:column;gap:8px;box-shadow:inset 3px 0 0 var(--dsw-alias-label-secondary)}
.dfp-verdict.ok{border-color:color-mix(in srgb,var(--dsw-alias-state-success-primary) 32%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 7%,var(--dsw-alias-bg-layer-2));box-shadow:inset 3px 0 0 var(--dsw-alias-state-success-primary)}
.dfp-verdict.warn{border-color:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 36%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 8%,var(--dsw-alias-bg-layer-2));box-shadow:inset 3px 0 0 var(--dsw-alias-state-warn-primary)}
.dfp-verdict.bad{border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary) 36%,var(--dsw-alias-border-l1));background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 8%,var(--dsw-alias-bg-layer-2));box-shadow:inset 3px 0 0 var(--dsw-alias-state-error-primary)}
.dfp-verdict-head{font-size:13.5px;font-weight:700;line-height:1.45;color:var(--dsw-alias-label-primary)}
.dfp-verdict-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.dfp-verdict-list{margin:0;padding-left:18px;font-size:12.5px;line-height:1.65;color:var(--dsw-alias-label-secondary);display:flex;flex-direction:column;gap:2px}
.dfp-verdict-advice{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-primary);padding-top:6px;border-top:1px dashed var(--dsw-alias-border-l1)}
.dfp-mmd-rows{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px;padding:16px 18px}
.dfp-mmd-item{border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:10px 12px;background:var(--dsw-alias-bg-layer-2);font-size:12px;display:flex;flex-direction:column;gap:4px}
.dfp-filter-chips{display:inline-flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}
.dfp-chip{border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);border-radius:999px;padding:5px 12px;font-size:12px;font-weight:500;font-family:inherit;cursor:pointer;transition:background .15s ease,color .15s ease,border-color .15s ease}
.dfp-chip.active{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent);border-color:color-mix(in srgb,var(--dsw-alias-brand-primary) 40%,transparent);color:var(--dsw-alias-brand-primary);font-weight:650}
@media (max-width:760px){.dfp-q-opts{grid-template-columns:1fr 1fr}}
.dfp-root::-webkit-scrollbar,.dfp-history-list::-webkit-scrollbar,.dfp-sample-text::-webkit-scrollbar{width:8px;height:8px}
.dfp-root::-webkit-scrollbar-thumb,.dfp-history-list::-webkit-scrollbar-thumb,.dfp-sample-text::-webkit-scrollbar-thumb{background:color-mix(in srgb,var(--dsw-alias-label-secondary) 30%,transparent);border-radius:999px}
.dfp-root::-webkit-scrollbar-thumb:hover,.dfp-history-list::-webkit-scrollbar-thumb:hover,.dfp-sample-text::-webkit-scrollbar-thumb:hover{background:color-mix(in srgb,var(--dsw-alias-label-secondary) 48%,transparent)}
@media (max-width:760px){.dfp-root{padding:16px}.dfp-inner{gap:14px}.dfp-head{flex-wrap:wrap;padding:18px}.dfp-form{grid-template-columns:1fr 1fr}.dfp-field-effort{grid-column:1/-1}.dfp-bank-search{max-width:none}.dfp-samples{grid-template-columns:1fr}.dfp-history-item{flex-direction:column;align-items:stretch}.dfp-history-right{justify-content:space-between}.dfp-history-result{text-align:left}.dfp-history-search{width:100%}}
@media (max-width:520px){.dfp-field-wide{grid-column:1/-1}.dfp-card{padding:16px}.dfp-prediction{font-size:22px}.dfp-head{flex-direction:column;align-items:stretch}.dfp-head-actions{justify-content:space-between}.dfp-tabs{width:100%}.dfp-tab{flex:1;padding:8px 10px}}
@media (prefers-reduced-motion:reduce){.dfp-spinner,.dfp-dot.live{animation:none}.dfp-btn,.dfp-tab,.dfp-star,.dfp-history-item,.dfp-bar>span{transition:none}.dfp-btn.dfp-star:hover,.dfp-history-item:hover,.dfp-primary:hover:not(:disabled){transform:none}}
`

    const pct = (value) => {
      const number = Number(value)
      return Number.isFinite(number) && number > 0 ? `${(number * 100).toFixed(1)}%` : ''
    }

    const pad2 = (n) => String(n).padStart(2, '0')
    const formatTime = (ts) => {
      const value = Number(ts)
      if (!Number.isFinite(value) || value <= 0) return ''
      const d = new Date(value)
      if (Number.isNaN(d.getTime())) return ''
      return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
    }

    const formatDate = (value) => {
      const parsed = typeof value === 'number' ? value : Date.parse(String(value ?? ''))
      return formatTime(parsed) || String(value ?? '—')
    }

    function createApp(React, host, locale, layout) {
      const h = React.createElement
      const t = (key, params) => translate(locale, key, params)
      let token = ''

      const api = async (path, options = {}) => {
        const { write, ...fetchOptions } = options
        const response = await fetch(API + path, {
          credentials: 'same-origin',
          ...fetchOptions,
          headers: {
            Accept: 'application/json',
            ...(fetchOptions.body ? { 'Content-Type': 'application/json' } : {}),
            ...(write ? { 'x-llm-detector-token': token } : {}),
          },
        })
        const data = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`)
        return data
      }

      const bankUpdateSummary = (result) => {
        if (!result) return ''
        const date = formatDate(result.built_at)
        if (!result.updated) {
          const parts = [t('bankUpdateCurrent', { date })]
          if (result.notes?.length) parts.push(...result.notes)
          return parts.join(' ')
        }
        const parts = [t('bankUpdateDone', { n: result.models, date })]
        if (result.notes?.length) parts.push(...result.notes)
        return parts.join(' ')
      }

      function Icon({ size }) {
        const px = typeof size === 'number' && size > 0 ? size : 16
        return h('svg', { width: px, height: px, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
          h('path', { d: 'M3 11c0-3 2.2-5.5 5-5.5s5 2.5 5 5.5', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }),
          h('path', { d: 'M5.4 11.6c0-1.8 1.2-3.1 2.6-3.1s2.6 1.3 2.6 3.1', stroke: 'currentColor', strokeWidth: 1.1, strokeLinecap: 'round' }),
          h('circle', { cx: 8, cy: 11.8, r: 1, fill: 'currentColor' }),
          h('path', { d: 'M2.5 13.6h11', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }))
      }

      const rateText = rate => Number.isFinite(rate) ? `${rate.toFixed(2)} tok/s` : t('throughputMissing')

      const formatModelLabel = (item) => {
        const id = typeof item?.id === 'string' ? item.id : ''
        const name = typeof item?.name === 'string' ? item.name.trim() : ''
        if (!name || name === id) return id
        return `${name} (${id})`
      }

      function SampleCard({ sample, onRetry, retryDisabled }) {
        const stateKey = {
          queued: 'stateQueued',
          requesting: 'stateRequesting',
          streaming: 'stateStreaming',
          complete: 'stateComplete',
          truncated: 'stateTruncated',
          failed: 'stateFailed',
          cancelled: 'stateCancelled',
        }[sample.state] ?? 'stateQueued'
        const busy = sample.state === 'requesting' || sample.state === 'streaming'
        const pendingRate = sample.state === 'queued' || busy
        const tone = sample.state === 'failed' ? 'bad' : sample.state === 'complete' ? 'ok' : sample.state === 'truncated' || sample.state === 'cancelled' ? 'warn' : ''
        const tagTone = tone ? `dfp-tag-${tone}` : busy ? 'dfp-tag-brand' : ''
        const retryable = sample.state === 'failed' || sample.state === 'cancelled'
        const expected = Number(sample.expected_count) || 0
        const ratio = expected > 0 ? Math.max(0, Math.min(1, (Number(sample.count) || 0) / expected)) : 0
        return h('div', { className: `dfp-sample${sample.state === 'failed' ? ' is-failed' : busy ? ' is-active' : ''}` },
          h('div', { className: 'dfp-sample-state' },
            h('span', { className: 'dfp-sample-idx' }, `#${sample.index}`),
            h('span', { className: `dfp-tag ${tagTone}` },
              busy ? h('span', { className: 'dfp-spinner', 'aria-hidden': 'true' }) : null,
              t(stateKey))),
          h('div', { className: `dfp-bar ${tone}` }, h('span', { style: { width: `${(ratio * 100).toFixed(1)}%` } })),
          h('div', { className: 'dfp-sample-meta' },
            h('span', null, `${sample.count} / ${sample.expected_count || '—'}`),
            h('span', { title: t('throughputHint') }, pendingRate ? t('ratePending') : rateText(sample.tokens_per_second))),
          sample.error ? h('div', { className: 'dfp-sample-error' }, sample.error) : null,
          sample.note ? h('div', { className: 'dfp-sample-count' }, sample.note) : null,
          retryable && onRetry ? h('button', {
            className: 'dfp-btn dfp-btn-sm',
            style: { marginTop: '10px' },
            disabled: retryDisabled,
            title: t('retryHint'),
            onClick: () => onRetry(sample),
          }, t('retry')) : null,
          sample.prompt ? h('details', null,
            h('summary', null, t('prompt')),
            h('div', { className: 'dfp-sample-text' }, sample.prompt)) : null,
          sample.text ? h('details', null,
            h('summary', null, t('reply')),
            h('div', { className: 'dfp-sample-text' }, sample.text)) : null)
      }

      function RoundView({ round, onRetry, busy }) {
        const probability = pct(round.probability)
        const total = round.sample_total ?? round.samples.length
        const truncated = round.samples.filter(sample => sample.state === 'truncated').length
        // 标题用逻辑轮号（link_round）与批次名，不用批次序号 index：一轮 pair 的两张卡应显示
        // 「第 1 轮 · 短批 / 第 1 轮 · 长批」，而不是「第 1 轮 / 第 2 轮」。
        const logicalRound = round.link_round ?? round.index
        const batchLabel = round.batch === 'long' ? t('lcLong') : round.batch === 'short' ? t('lcShort') : ''
        return h('section', { className: 'dfp-round' },
          h('div', { className: 'dfp-round-head' },
            h('div', null,
              h('div', { className: 'dfp-round-title' }, `${t('round', { n: logicalRound })}${batchLabel ? ` · ${batchLabel}` : ''} · ${round.prediction_name || round.evidence_label}`),
              h('div', { className: 'dfp-meta', title: t('throughputHint') }, `${t('used', { n: round.used_outputs, total })} · ${t('roundOutputRate', { rate: rateText(round.tokens_per_second) })}`)),
            h('div', { style: { textAlign: 'right' } },
              h('div', { className: 'dfp-prob' }, probability || t('noConfidence')),
              h('div', { className: 'dfp-meta' }, probability ? t('relativeConfidence') : t('scoreOnly')))),
          truncated ? h('p', { className: 'dfp-note dfp-warn', style: { padding: '10px 16px 0' } }, t('truncatedNote')) : null,
          h('div', { className: 'dfp-samples' }, round.samples.map(sample => h(SampleCard, {
            key: sample.id,
            sample,
            onRetry: onRetry ? (target) => onRetry(round.index, target) : null,
            retryDisabled: busy,
          }))),
          round.top.length ? h('div', { className: 'dfp-candidates' },
            h('p', { className: 'dfp-section-title' }, t('candidates')),
            round.top.map((item, rank) => h('div', { className: `dfp-candidate${rank === 0 ? ' top' : ''}`, key: item.model },
              h('span', { className: 'dfp-rank' }, String(rank + 1)),
              h('span', { className: 'dfp-candidate-name', title: item.display_name }, item.display_name),
              h('span', { className: 'dfp-candidate-prob' }, pct(item.probability) || item.score),
              pct(item.probability) ? h('div', { className: 'dfp-bar' }, h('span', { style: { width: pct(item.probability) } })) : null))) : null,
          h('details', { className: 'dfp-details' },
            h('summary', null, t('sequence')),
            h('div', { className: 'dfp-details-grid' },
              round.sequence
                ? h(React.Fragment, null,
                    h('span', { className: `dfp-tag ${round.model_like ? 'dfp-tag-ok' : 'dfp-tag-warn'}` }, round.model_like ? t('modelLike') : t('notModelLike')),
                    h('span', null, `lag-1 ${round.sequence.autocorrelation}`),
                    h('span', null, `|Δ|≤20 ${round.sequence.small_step_share}`),
                    h('span', null, `near ${round.sequence.nearby_pair_share}`))
                : h('span', null, t('noSequence')),
              round.drift
                ? h('span', {
                    className: `dfp-tag ${round.drift.level === 'normal' ? 'dfp-tag-ok' : round.drift.level === 'elevated' ? 'dfp-tag-warn' : 'dfp-tag-bad'}`,
                    title: `dist=${round.drift.sample_distance} / med=${round.drift.baseline_median} / p95=${round.drift.baseline_p95}`,
                  }, `${t('driftLabel')}: ${t(round.drift.level === 'normal' ? 'driftNormal' : round.drift.level === 'elevated' ? 'driftElevated' : 'driftHigh')} (${round.drift.shift_ratio}×)`)
                : null,
              h('span', null, `${t('usage')}: in ${round.usage.inputTokens} / out ${round.usage.outputTokens}`)),
            round.evidence_reason ? h('div', { style: { marginTop: '6px' } }, round.evidence_reason) : null))
      }

      const QUALITY_ESTIMATES = {
        quick: { cap: 3, dist: 15 },
        standard: { cap: 8, dist: 24 },
        deep: { cap: 11, dist: 40 },
      }
      const QUALITY_TAB_SEEN_KEY = 'dsh-llm-detector:seen-quality-tab-v1'

      const riskTagClass = (level) => level === 'healthy' || level === 'none' || level === 'consistent' || level === 'identical'
        ? 'dfp-tag-ok'
        : level === 'warning' || level === 'mild' || level === 'mild_drift' || level === 'minor_flip'
          ? 'dfp-tag-warn'
          : level === 'degraded' || level === 'severe' || level === 'divergent'
            ? 'dfp-tag-bad'
            : ''

      const riskLabelKey = (level) => ({
        healthy: 'qRiskHealthy',
        warning: 'qRiskWarning',
        degraded: 'qRiskDegraded',
        insufficient: 'qRiskInsufficient',
      }[level] ?? 'qRiskInsufficient')

      const regLabelKey = (level) => ({
        none: 'qRegNone',
        mild: 'qRegMild',
        severe: 'qRegSevere',
      }[level] ?? '')

      const mmdLabelKey = (verdict) => ({
        consistent: 'qMmdConsistent',
        mild_drift: 'qMmdMildDrift',
        divergent: 'qMmdDivergent',
        insufficient: 'qMmdInsufficient',
      }[verdict] ?? 'qMmdInsufficient')

      const greedyLabelKey = (verdict) => ({
        identical: 'qGreedyIdentical',
        minor_flip: 'qGreedyMinorFlip',
        divergent: 'qGreedyDivergent',
        insufficient: 'qGreedyInsufficient',
      }[verdict] ?? 'qGreedyInsufficient')

      const cacheLabelKey = (status) => ({
        hit: 'qCacheHit',
        miss: 'qCacheMiss',
        unreported: 'qCacheUnreported',
        skipped: 'qCacheSkipped',
      }[status] ?? 'qCacheSkipped')

      /**
       * 长上下文比对结果卡片：短批 / 长批各自的首选候选、分布距离与判定三态。
       * 结论只作长度相关线索，不构成身份认证。
       */
      function LongContextView({ longContext }) {
        if (!Array.isArray(longContext) || !longContext.length) return null
        const verdictText = (verdict) => {
          if (verdict === 'stable') return t('lcVerdictStable')
          if (verdict === 'length-drift') return t('lcVerdictDrift')
          return t('lcVerdictUndetermined')
        }
        const fmt = (value, digits = 4) => (typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '—')
        return h('div', { className: 'dfp-card', 'data-lc-view': '1' },
          h('div', { className: 'dfp-eyebrow' }, t('lcTitle')),
          longContext.map((item, index) => {
            const c = item.comparison
            const cal = c ? describeLongCalibration(c, dictFor(locale)) : null
            return h('div', { key: item.round ?? index, style: { padding: '12px 0', borderTop: index ? '1px solid var(--dsw-alias-border-l1)' : 'none' } },
              h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' } },
                h('strong', null, t('lcRound', { n: item.round ?? '—' })),
                h('span', { className: `dfp-tag ${item.verdict === 'stable' ? 'dfp-tag-ok' : item.verdict === 'length-drift' ? 'dfp-tag-warn' : ''}` }, verdictText(item.verdict)),
                h('span', { className: 'dfp-meta' }, t('charUnit', { n: item.chars ?? 0 }))),
              c ? h('div', { className: 'dfp-stats' },
                h('div', { className: 'dfp-stat' },
                  h('div', { className: 'dfp-stat-label' }, t('lcShort')),
                  h('div', { className: 'dfp-stat-value' }, t('lcSamples', { n: item.short_batch?.samples ?? 0 }))),
                h('div', { className: 'dfp-stat' },
                  h('div', { className: 'dfp-stat-label' }, t('lcLong')),
                  h('div', { className: 'dfp-stat-value' }, t('lcSamples', { n: item.long_batch?.samples ?? 0 }))),
                h('div', { className: 'dfp-stat' },
                  h('div', { className: 'dfp-stat-label' }, t('lcHellinger')),
                  h('div', { className: 'dfp-stat-value', title: cal?.title || '' }, fmt(c.hellinger))),
                h('div', { className: 'dfp-stat' },
                  h('div', { className: 'dfp-stat-label' }, t('lcLastDigit')),
                  h('div', { className: 'dfp-stat-value' }, fmt(c.lastDigitTv))),
                h('div', { className: 'dfp-stat' },
                  h('div', { className: 'dfp-stat-label' }, t('lcLagOne')),
                  h('div', { className: 'dfp-stat-value' }, fmt(c.lagOneDelta))),
                h('div', { className: 'dfp-stat' },
                  h('div', { className: 'dfp-stat-label' }, t('lcTopSame')),
                  h('div', { className: 'dfp-stat-value' }, c.top1Same === null ? '—' : c.top1Same ? '✓' : '✗'))) : null,
              c ? h('div', { className: 'dfp-meta', style: { marginTop: '8px' } },
                `${t('lcTopShort')}: ${c.top1Short || '—'} · ${t('lcTopLong')}: ${c.top1Long || '—'}`) : null,
              cal?.text ? h('div', { className: 'dfp-meta', style: { marginTop: '6px' } }, cal.text) : null,
              c && c.calibrationStatus === 'unavailable' ? h('div', { className: 'dfp-meta', style: { marginTop: '6px' } }, t('lcCalibrationMissing')) : null,
              (c?.flags?.length || item.notes?.length) ? h('div', { className: 'dfp-meta', style: { marginTop: '6px' } },
                c?.flags?.length ? `${t('lcFlags')}: ${c.flags.join(' / ')}` : '',
                c?.flags?.length && item.notes?.length ? ' · ' : '',
                item.notes?.join(' ')) : null,
              !c && item.notes?.length ? h('div', { className: 'dfp-meta', style: { marginTop: '6px' } }, item.notes.join(' ')) : null)
          }),
          h('div', { className: 'dfp-note', style: { marginTop: '4px' } }, t('lcDisclaimer')))
      }

      function QualityProbeCard({ item, onRetry, retryDisabled }) {
        const grade = item.grade ?? {}
        const busy = item.state === 'requesting' || item.state === 'streaming'
        const stateKey = {
          queued: 'stateQueued',
          requesting: 'stateRequesting',
          streaming: 'stateStreaming',
          complete: 'stateComplete',
          unsupported: 'qStateUnsupported',
          failed: 'stateFailed',
          cancelled: 'stateCancelled',
        }[item.state] ?? 'stateQueued'
        const scoreText = Number.isFinite(grade.score) ? `${(grade.score * 100).toFixed(0)}` : ''
        const tagTone = item.state === 'failed'
          ? 'dfp-tag-bad'
          : item.state === 'unsupported' || item.state === 'cancelled'
            ? 'dfp-tag-warn'
            : item.state === 'complete'
              ? (grade.passed === false ? 'dfp-tag-bad' : 'dfp-tag-ok')
              : busy ? 'dfp-tag-brand' : ''
        const retryable = item.state === 'failed' || item.state === 'cancelled'
        return h('div', { className: `dfp-probe${item.state === 'failed' ? ' is-failed' : ''}` },
          h('div', { className: 'dfp-probe-head' },
            h('div', { className: 'dfp-probe-title' },
              h('span', { className: 'dfp-tag' }, item.side === 'reference' ? t('qSideRef') : t('qSideTarget')),
              h('span', null, item.title || item.probe_id),
              h('span', { className: `dfp-tag ${tagTone}` },
                busy ? h('span', { className: 'dfp-spinner', 'aria-hidden': 'true' }) : null,
                t(stateKey))),
            h('div', { className: 'dfp-history-tools' },
              scoreText ? h('span', { className: 'dfp-dim-score' }, `${scoreText}`) : null,
              Number.isFinite(item.tokens_per_second) ? h('span', { className: 'dfp-meta' }, `${item.tokens_per_second.toFixed(1)} tok/s`) : null,
              retryable && onRetry ? h('button', {
                type: 'button',
                className: 'dfp-btn dfp-btn-sm',
                disabled: retryDisabled,
                onClick: () => onRetry(item.item_id),
              }, t('retry')) : null)),
          grade.summary ? h('div', { className: 'dfp-meta' }, grade.summary) : null,
          item.error ? h('div', { className: 'dfp-sample-error' }, item.error) : null,
          grade.checks?.length ? h('div', { className: 'dfp-probe-checks' },
            grade.checks.map((chk, idx) => h('span', {
              key: `${chk.name}-${idx}`,
              className: `dfp-tag ${chk.passed ? 'dfp-tag-ok' : 'dfp-tag-bad'}`,
              title: chk.detail || '',
            }, `${chk.passed ? '✓' : '✗'} ${chk.name}`))) : null,
          item.prompt ? h('details', null,
            h('summary', { className: 'dfp-meta', style: { cursor: 'pointer' } }, t('prompt')),
            h('div', { className: 'dfp-sample-text' }, item.prompt)) : null,
          item.text ? h('details', null,
            h('summary', { className: 'dfp-meta', style: { cursor: 'pointer' } }, t('reply')),
            h('div', { className: 'dfp-sample-text' }, item.text)) : null,
          item.tool_calls?.length ? h('details', null,
            h('summary', { className: 'dfp-meta', style: { cursor: 'pointer' } }, `${t('qToolCalls')} (${item.tool_calls.length})`),
            h('div', { className: 'dfp-sample-text' }, JSON.stringify(item.tool_calls, null, 2))) : null)
      }

      const summarizeDistItems = (items, kind) => {
        const subset = (items ?? []).filter(i => i.kind === kind)
        const target = subset.filter(i => i.side === 'target')
        const ref = subset.filter(i => i.side === 'reference')
        const failed = subset.filter(i => i.state === 'failed' || i.state === 'cancelled')
        const pending = subset.filter(i => i.state === 'queued' || i.state === 'requesting' || i.state === 'streaming')
        const errors = [...new Set(failed.map(i => String(i.error || '').trim()).filter(Boolean))].slice(0, 2)
        return {
          total: subset.length,
          done: subset.filter(i => i.state === 'complete').length,
          pending: pending.length,
          tDone: target.filter(i => i.state === 'complete').length,
          tTotal: target.length,
          rDone: ref.filter(i => i.state === 'complete').length,
          rTotal: ref.length,
          failed: failed.length,
          firstFailed: failed[0] ?? null,
          errors,
        }
      }

      function GreedyView({ greedy, items, running, onRetry, busy }) {
        if (!greedy) return null
        const fmtPct = (v) => Number.isFinite(v) ? `${(v * 100).toFixed(1)}%` : '—'
        const stats = summarizeDistItems(items, 'greedy')
        const samplingNow = greedy.verdict === 'insufficient' && running && stats.pending > 0
        const explainKey = greedy.verdict === 'identical'
          ? 'qGreedyExplainIdentical'
          : greedy.verdict === 'minor_flip'
            ? 'qGreedyExplainMinor'
            : greedy.verdict === 'divergent'
              ? 'qGreedyExplainDivergent'
              : ''
        return h('section', { className: 'dfp-round' },
          h('div', { className: 'dfp-round-head' },
            h('div', null,
              h('div', { className: 'dfp-round-title' }, t('qGreedyTitle')),
              h('div', { className: 'dfp-meta' }, t('qGreedyHint'))),
            h('span', { className: `dfp-tag ${samplingNow ? 'dfp-tag-brand' : riskTagClass(greedy.verdict)}` },
              samplingNow
                ? h(React.Fragment, null, h('span', { className: 'dfp-spinner', 'aria-hidden': 'true' }), t('qDistSampling', { done: stats.done, total: stats.total }))
                : `${t(greedyLabelKey(greedy.verdict))}${Number.isFinite(greedy.early_flip_rate) ? ` · ${t('qGreedyFlipRate')} ${fmtPct(greedy.early_flip_rate)}` : ''}`)),
          explainKey ? h('p', { className: 'dfp-note', style: { padding: '10px 18px 0' } }, t(explainKey)) : null,
          greedy.temperature_fallback
            ? h('p', { className: 'dfp-note', style: { padding: '8px 18px 0', color: 'var(--dsw-alias-state-warn-primary)' } },
                t('qTempFallbackWarn', {
                  sides: (greedy.temperature_fallback_sides || []).map(s => s === 'reference' ? t('qSideRef') : t('qSideTarget')).join(' / ') || '—',
                }))
            : (greedy.reasoning_effort_active
                ? h('p', { className: 'dfp-note', style: { padding: '8px 18px 0' } }, t('qTempReasoningNote'))
                : null),
          (greedy.verdict === 'insufficient' || stats.failed > 0) && stats.total > 0
            ? h('div', { className: 'dfp-details', style: { borderTop: 'none', paddingTop: '10px', paddingBottom: '12px' } },
                h('div', { className: 'dfp-details-grid', style: { marginTop: 0, alignItems: 'center' } },
                  h('span', null, t('qDistCounts', { tDone: stats.tDone, tTotal: stats.tTotal, rDone: stats.rDone, rTotal: stats.rTotal, failed: stats.failed })),
                  stats.firstFailed && onRetry
                    ? h('button', {
                        type: 'button',
                        className: 'dfp-btn dfp-btn-sm',
                        disabled: busy,
                        onClick: () => onRetry(stats.firstFailed.item_id),
                      }, t('qDistRetryFailed'))
                    : null),
                stats.errors.length
                  ? h('div', { className: 'dfp-sample-error', style: { marginTop: '6px' } }, stats.errors.join(' · '))
                  : null)
            : null,
          greedy.per_prompt?.length ? h('div', { className: 'dfp-mmd-rows' },
            greedy.per_prompt.map(item => h('div', { key: item.prompt_id, className: 'dfp-mmd-item' },
              h('strong', null, item.title || item.prompt_id),
              h('span', { className: 'dfp-meta' },
                item.exact_match
                  ? t('qGreedyExact')
                  : `${t('qGreedyDiffAt', { pos: item.first_diff_char })} · ${t('qGreedyPrefix')} ${fmtPct(item.prefix_match_ratio)}`)))) : null)
      }

      function MmdView({ mmd, items, running, onRetry, busy }) {
        if (!mmd) return null
        const stats = summarizeDistItems(items, 'mmd')
        const samplingNow = mmd.verdict === 'insufficient' && running && stats.pending > 0
        const explainKey = mmd.verdict === 'consistent'
          ? 'qMmdExplainConsistent'
          : mmd.verdict === 'mild_drift'
            ? 'qMmdExplainMild'
            : mmd.verdict === 'divergent'
              ? 'qMmdExplainDivergent'
              : ''
        return h('section', { className: 'dfp-round' },
          h('div', { className: 'dfp-round-head' },
            h('div', null,
              h('div', { className: 'dfp-round-title' }, t('qMmdTitle')),
              h('div', { className: 'dfp-meta' }, t('qMmdHint'))),
            h('span', { className: `dfp-tag ${samplingNow ? 'dfp-tag-brand' : riskTagClass(mmd.verdict)}` },
              samplingNow
                ? h(React.Fragment, null, h('span', { className: 'dfp-spinner', 'aria-hidden': 'true' }), t('qDistSampling', { done: stats.done, total: stats.total }))
                : `${t(mmdLabelKey(mmd.verdict))}${Number.isFinite(mmd.p_value) ? ` · p=${mmd.p_value}` : ''}`)),
          explainKey ? h('p', { className: 'dfp-note', style: { padding: '10px 18px 0' } }, t(explainKey)) : null,
          mmd.temperature_fallback
            ? h('p', { className: 'dfp-note', style: { padding: '8px 18px 0', color: 'var(--dsw-alias-state-warn-primary)' } },
                t('qTempFallbackWarn', {
                  sides: (mmd.temperature_fallback_sides || []).map(s => s === 'reference' ? t('qSideRef') : t('qSideTarget')).join(' / ') || '—',
                }))
            : (mmd.reasoning_effort_active
                ? h('p', { className: 'dfp-note', style: { padding: '8px 18px 0' } }, t('qTempReasoningNote'))
                : null),
          (mmd.verdict === 'insufficient' || stats.failed > 0) && stats.total > 0
            ? h('div', { className: 'dfp-details', style: { borderTop: 'none', paddingTop: '10px', paddingBottom: '12px' } },
                h('div', { className: 'dfp-details-grid', style: { marginTop: 0, alignItems: 'center' } },
                  h('span', null, t('qDistCounts', { tDone: stats.tDone, tTotal: stats.tTotal, rDone: stats.rDone, rTotal: stats.rTotal, failed: stats.failed })),
                  stats.firstFailed && onRetry
                    ? h('button', {
                        type: 'button',
                        className: 'dfp-btn dfp-btn-sm',
                        disabled: busy,
                        onClick: () => onRetry(stats.firstFailed.item_id),
                      }, t('qDistRetryFailed'))
                    : null),
                stats.errors.length
                  ? h('div', { className: 'dfp-sample-error', style: { marginTop: '6px' } }, stats.errors.join(' · '))
                  : null)
            : null,
          mmd.per_prompt?.length ? h('div', { className: 'dfp-mmd-rows' },
            mmd.per_prompt.map(item => h('div', { key: item.prompt_id, className: 'dfp-mmd-item' },
              h('strong', null, item.title || item.prompt_id),
              h('span', { className: 'dfp-meta' }, `MMD²=${item.mmd2} · p=${item.p_value} · n=${item.target_count}/${item.reference_count}`)))) : null)
      }

      function QualityResultView({ qJob, running, onRetry, busy }) {
        if (!qJob) return null
        const summary = qJob.summary ?? {}
        const targetSum = qJob.target_summary
        const refSum = qJob.reference_summary
        const comp = qJob.comparison
        const progress = qJob.progress ?? { completed: 0, total: 0 }
        const pctProg = progress.total > 0 ? Math.min(100, Math.round((progress.completed / progress.total) * 100)) : 0
        const targetProbes = (qJob.items ?? []).filter(i => i.kind === 'probe' && i.side === 'target')
        const refProbes = (qJob.items ?? []).filter(i => i.kind === 'probe' && i.side === 'reference')
        const compMap = new Map((comp?.dimensions ?? []).map(d => [d.category, d]))
        const fmtSigned = (v, unit = '') => `${v >= 0 ? '+' : ''}${v}${unit}`

        const stat = (label, value, toneClass = '') => h('div', { className: 'dfp-stat' },
          h('div', { className: 'dfp-stat-label' }, label),
          h('div', { className: `dfp-stat-value ${toneClass}` }, value))

        return h('div', { className: 'dfp-result-area' },
          qJob.status !== 'running' && qJob.status !== 'cancelling' && qJob.status !== 'complete'
            ? h('div', { className: 'dfp-card dfp-warn', role: 'status' },
                h('span', null, `${qJob.status === 'cancelled' ? t('cancelled') : t('statusError')}${qJob.error ? ` · ${qJob.error}` : ''}`))
            : null,
          h('div', { className: 'dfp-card dfp-hero' },
            h('div', { className: 'dfp-eyebrow' },
              running ? h('span', { className: 'dfp-dot live', 'aria-hidden': 'true' }) : null,
              t('qModeCompare')),
            h('div', { className: 'dfp-target' },
              qJob.reference_model
                ? `${qJob.provider}/${qJob.model}  vs  ${qJob.reference_provider}/${qJob.reference_model}`
                : `${qJob.provider} / ${qJob.model}`),
            running ? h(React.Fragment, null,
              h('div', { className: 'dfp-progress-row' },
                h('span', null,
                  qJob.status === 'cancelling'
                    ? t('cancelling')
                    : qJob.phase === 'interpreting'
                      ? t('qInterpreting')
                      : `${t('qRunning')} · ${progress.completed}/${progress.total}`),
                h('span', null, `${pctProg}%`)),
              h('div', { className: 'dfp-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pctProg },
                h('span', { style: { width: `${pctProg}%` } }))) : null,
            !running ? h('div', { className: 'dfp-hero-result' },
              h('div', { className: 'dfp-result-top' },
                Number.isFinite(summary.overall_score)
                  ? h('span', { className: 'dfp-prediction' }, `${summary.overall_score} / 100`)
                  : h('span', { className: 'dfp-prediction' }, t(summary.mmd_verdict ? mmdLabelKey(summary.mmd_verdict) : riskLabelKey(summary.risk_level))),
                h('span', { className: `dfp-tag ${riskTagClass(summary.risk_level)}` }, t(riskLabelKey(summary.risk_level))),
                targetSum?.repetition_loop_detected ? h('span', { className: 'dfp-tag dfp-tag-bad' }, t('qLoopFlag')) : null,
                comp?.regression_level && regLabelKey(comp.regression_level)
                  ? h('span', { className: `dfp-tag ${riskTagClass(comp.regression_level)}` }, t(regLabelKey(comp.regression_level)))
                  : null,
                comp?.unpaired_probes > 0
                  ? h('span', { className: 'dfp-tag dfp-tag-warn' }, t('qUnpairedTag', { paired: comp.paired_probes, total: comp.total_probes, unpaired: comp.unpaired_probes }))
                  : null),
              h('div', { className: 'dfp-stats' },
                targetSum ? stat(t('qPassCount'), `${summary.passed_probes}/${summary.total_scorable}`) : null,
                qJob.baseline_diff && Number.isFinite(qJob.baseline_diff.score_delta)
                  ? stat(t('qBaselineDiff'), fmtSigned(qJob.baseline_diff.score_delta), qJob.baseline_diff.score_delta < -5 ? 'dfp-bad' : 'dfp-ok')
                  : null,
                Number.isFinite(comp?.score_delta)
                  ? stat(
                      t('qCompareDelta'),
                      comp.unpaired_probes > 0 && Number.isFinite(comp.paired_target_score)
                        ? `${fmtSigned(comp.score_delta)} (${t('qPairedPair', { target: comp.paired_target_score, ref: comp.paired_reference_score })})`
                        : `${fmtSigned(comp.score_delta)} (ref ${comp.paired_reference_score ?? refSum?.overall_score ?? '—'})`,
                      comp.score_delta <= -15 ? 'dfp-bad' : comp.score_delta <= -5 ? 'dfp-warn' : 'dfp-ok',
                    )
                  : null,
                qJob.greedy && Number.isFinite(qJob.greedy.early_flip_rate)
                  ? stat(t('qGreedyFlipRate'), `${(qJob.greedy.early_flip_rate * 100).toFixed(1)}% (${t(greedyLabelKey(qJob.greedy.verdict))})`, qJob.greedy.verdict === 'divergent' ? 'dfp-bad' : qJob.greedy.verdict === 'minor_flip' ? 'dfp-warn' : 'dfp-ok')
                  : null,
                qJob.mmd && Number.isFinite(qJob.mmd.p_value)
                  ? stat('MMD p-value', `${qJob.mmd.p_value} (${t(mmdLabelKey(qJob.mmd.verdict))})`, qJob.mmd.verdict === 'divergent' ? 'dfp-bad' : qJob.mmd.verdict === 'mild_drift' ? 'dfp-warn' : 'dfp-ok')
                  : null,
                targetSum && Number.isFinite(targetSum.niah_recall)
                  ? stat(t('qNiahRecall'), `${Math.round(targetSum.niah_recall * 100)}%`)
                  : null,
                stat(t('statRate'), rateText(summary.tokens_per_second))),
              qJob.interpretation && qJob.interpretation.headline
                ? h('div', { className: `dfp-verdict ${qJob.interpretation.tone || 'neutral'}` },
                    h('div', { className: 'dfp-verdict-row' },
                      h('div', { className: 'dfp-eyebrow' }, t('qVerdictTitle')),
                      h('span', {
                        className: `dfp-tag ${qJob.interpretation.source === 'ai' ? 'dfp-tag-brand' : ''}`,
                        title: qJob.interpretation.fallback_reason || '',
                      }, qJob.interpretation.source === 'ai'
                        ? t('qVerdictAiBadge', { model: qJob.interpretation.model || qJob.reference_model || 'AI' })
                        : t('qVerdictRuleBadge'))),
                    h('div', { className: 'dfp-verdict-head' }, qJob.interpretation.headline),
                    qJob.interpretation.bullets?.length
                      ? h('ul', { className: 'dfp-verdict-list' },
                          qJob.interpretation.bullets.map((b, i) => h('li', { key: i }, b)))
                      : null,
                    qJob.interpretation.advice
                      ? h('div', { className: 'dfp-verdict-advice' }, `${t('qVerdictAdvice')}：${qJob.interpretation.advice}`)
                      : null)
                : null) : null),
          targetSum?.dimensions?.length ? h('section', { className: 'dfp-round' },
            h('div', { className: 'dfp-round-head' },
              h('div', { className: 'dfp-round-title' }, t('qDimensions'))),
            qJob.temperature_status?.capability_fallback
              ? h('p', { className: 'dfp-note', style: { padding: '8px 18px 0', color: 'var(--dsw-alias-state-warn-primary)' } },
                  t('qCapTempFallbackWarn', {
                    sides: (qJob.temperature_status.capability_fallback_sides || []).map(s => s === 'reference' ? t('qSideRef') : t('qSideTarget')).join(' / ') || '—',
                  }))
              : null,
            h('div', { className: 'dfp-dim-grid' },
              targetSum.dimensions.map(dim => {
                const c = compMap.get(dim.category)
                const tone = dim.score === null ? '' : dim.score >= 85 ? 'ok' : dim.score >= 65 ? 'warn' : 'bad'
                const deltaLabel = Number.isFinite(c?.delta)
                  ? (Number.isFinite(c.target_score) && c.target_score !== dim.score
                      ? `${t('qPairedPair', { target: c.target_score, ref: c.reference_score })} · Δ${fmtSigned(c.delta)}`
                      : `Δ${fmtSigned(c.delta)}`)
                  : ''
                return h('div', { key: dim.category, className: 'dfp-dim-card' },
                  h('div', { className: 'dfp-dim-top' },
                    h('span', { className: 'dfp-dim-name' }, dim.label),
                    h('span', { className: 'dfp-dim-score' }, dim.score !== null ? `${dim.score}` : '—')),
                  dim.score !== null ? h('div', { className: `dfp-bar ${tone}` }, h('span', { style: { width: `${dim.score}%` } })) : null,
                  h('div', { className: 'dfp-meta' }, [
                    `${dim.passed}/${dim.total}`,
                    dim.unsupported ? `${t('qStateUnsupported')} ${dim.unsupported}` : '',
                    deltaLabel,
                  ].filter(Boolean).join(' · ')))
              }))) : null,
          qJob.greedy ? h(GreedyView, { greedy: qJob.greedy, items: qJob.items, running, onRetry, busy }) : null,
          qJob.mmd ? h(MmdView, { mmd: qJob.mmd, items: qJob.items, running, onRetry, busy }) : null,
          targetProbes.length ? h('section', { className: 'dfp-round' },
            h('div', { className: 'dfp-round-head' },
              h('div', { className: 'dfp-round-title' }, `${t('qProbesTarget')} (${targetProbes.length})`)),
            h('div', { className: 'dfp-probe-list' },
              targetProbes.map(item => h(QualityProbeCard, {
                key: item.item_id,
                item,
                onRetry,
                retryDisabled: busy,
              })))) : null,
          refProbes.length ? h('section', { className: 'dfp-round' },
            h('div', { className: 'dfp-round-head' },
              h('div', { className: 'dfp-round-title' }, `${t('qProbesRef')} (${refProbes.length})`)),
            h('div', { className: 'dfp-probe-list' },
              refProbes.map(item => h(QualityProbeCard, {
                key: item.item_id,
                item,
                onRetry,
                retryDisabled: busy,
              })))) : null)
      }

      function BankView({ bank, bankLoading, bankError, bankQuery, setBankQuery, loadBank, updateBank, bankUpdating, bankUpdate }) {
        const models = bank?.models ?? []
        const query = bankQuery.trim().toLowerCase()
        const matches = models.filter(item => [item.id, item.display_name, item.family, item.family_name]
          .join(' ').toLowerCase().includes(query))
        const families = new Map()
        for (const item of matches) {
          const family = item.family_name || item.family || '—'
          if (!families.has(family)) families.set(family, [])
          families.get(family).push(item)
        }
        return h('section', { className: 'dfp-card', 'aria-label': t('bankTab') },
          h('div', { className: 'dfp-history-head' },
            bank ? h('input', {
              type: 'search', className: 'dfp-history-search dfp-bank-search', value: bankQuery,
              placeholder: t('bankSearch'), 'aria-label': t('bankSearch'),
              onChange: event => setBankQuery(event.target.value),
            }) : null,
            bank || bankError ? h('div', { className: 'dfp-history-tools' },
              h('button', {
                type: 'button', className: 'dfp-btn dfp-btn-sm', onClick: updateBank,
                disabled: bankUpdating || bankLoading, title: t('bankUpdateHint'),
              }, bankUpdating ? t('bankUpdating') : t('bankUpdate')),
              h('button', {
                type: 'button', className: 'dfp-btn dfp-btn-sm', onClick: loadBank, disabled: bankLoading,
              }, t(bankError ? 'bankRetry' : 'refresh'))) : null),
          bankLoading && !bank ? h('div', { className: 'dfp-empty', role: 'status' }, t('bankLoading')) : null,
          bankLoading && bank ? h('p', { className: 'dfp-note', role: 'status' }, t('bankRefreshing')) : null,
          bankError ? h('div', { className: 'dfp-error', role: 'alert' }, t('bankError', { error: bankError })) : null,
          bankUpdate?.ok ? h('p', { className: 'dfp-note', role: 'status' }, bankUpdateSummary(bankUpdate.result)) : null,
          bankUpdate && !bankUpdate.ok ? h('div', { className: 'dfp-error', role: 'alert' }, t('bankUpdateFailed', { error: bankUpdate.error })) : null,
          bank ? h(React.Fragment, null,
            h('p', { className: 'dfp-note' }, [
              t('bankCount', { n: matches.length, total: models.length }),
              t('bankResponses', { n: matches.reduce((sum, item) => sum + (item.response_count ?? 0), 0) }),
              t('bankBuiltAt', { date: formatDate(bank.built_at) }),
              bank.source === 'synced' ? t('bankSourceSynced', { date: formatDate(bank.synced_at) }) : t('bankSourceBundled'),
            ].join(' · ')),
            !matches.length ? h('div', { className: 'dfp-empty' }, t(models.length ? 'bankNoMatch' : 'bankEmpty')) : null,
            Array.from(families, ([family, entries]) => h('section', { key: family, className: 'dfp-bank-group' },
              h('h2', { className: 'dfp-section-title' }, t('bankFamily', { family }), h('span', { className: 'dfp-tag' }, t('bankFamilyCount', { n: entries.length }))),
              h('ul', { className: 'dfp-bank-list' }, entries.map(item => h('li', { key: item.id, className: 'dfp-bank-row' },
                h('div', null,
                  h('strong', { title: item.display_name || item.id }, item.display_name || item.id),
                  item.display_name && item.display_name !== item.id ? h('div', { className: 'dfp-meta', title: item.id }, item.id) : null),
                Number.isFinite(item.response_count) ? h('span', { className: 'dfp-meta' }, t('bankModelResponses', { n: item.response_count })) : null)))))
          ) : null)
      }

      function Panel() {
        const [loading, setLoading] = React.useState(true)
        const [providers, setProviders] = React.useState([])
        const [provider, setProvider] = React.useState('')
        const [models, setModels] = React.useState([])
        const [model, setModel] = React.useState('')
        const [modelsLoading, setModelsLoading] = React.useState(false)
        const [rounds, setRounds] = React.useState(1)
        const [parallel, setParallel] = React.useState(3)
        const [includeReplies, setIncludeReplies] = React.useState(true)
        const [detectMode, setDetectMode] = React.useState('short')
        const [longChars, setLongChars] = React.useState(2000)
        const [effort, setEffort] = React.useState('')
        const [efforts, setEfforts] = React.useState([])
        const [defaultEffort, setDefaultEffort] = React.useState('')
        const [effortLoading, setEffortLoading] = React.useState(false)
        const [job, setJob] = React.useState(null)
        const [historyItems, setHistoryItems] = React.useState([])
        const [historyTotal, setHistoryTotal] = React.useState(0)
        const [historyLoading, setHistoryLoading] = React.useState(false)
        const [historyLoadingId, setHistoryLoadingId] = React.useState('')
        const [historyQuery, setHistoryQuery] = React.useState('')
        const [historyKindFilter, setHistoryKindFilter] = React.useState('all')
        const [viewedHistory, setViewedHistory] = React.useState(null)
        const [confirmClear, setConfirmClear] = React.useState(false)
        const [error, setError] = React.useState('')
        const [reference, setReference] = React.useState(null)
        const [referenceError, setReferenceError] = React.useState('')
        const [activeTab, setActiveTab] = React.useState('detect')
        // 比对体检状态（仅保留双渠道 A/B 对比）
        const [qualityTabSeen, setQualityTabSeen] = React.useState(() => {
          try { return localStorage.getItem(QUALITY_TAB_SEEN_KEY) === '1' } catch { return false }
        })
        const [qPreset, setQPreset] = React.useState('standard')
        const [qScope, setQScope] = React.useState('both')
        const [qParallel, setQParallel] = React.useState(2)
        const [qIncludeReplies, setQIncludeReplies] = React.useState(true)
        const [refProvider, setRefProvider] = React.useState('')
        const [refModels, setRefModels] = React.useState([])
        const [refModel, setRefModel] = React.useState('')
        const [refModelsLoading, setRefModelsLoading] = React.useState(false)
        const [refEffort, setRefEffort] = React.useState('')
        const [refEfforts, setRefEfforts] = React.useState([])
        const [refDefaultEffort, setRefDefaultEffort] = React.useState('')
        const [qJob, setQJob] = React.useState(null)
        const pendingRefSelect = React.useRef(null)
        const [bank, setBank] = React.useState(null)
        const [bankLoading, setBankLoading] = React.useState(false)
        const [bankError, setBankError] = React.useState('')
        const [bankQuery, setBankQuery] = React.useState('')
        const [bankUpdating, setBankUpdating] = React.useState(false)
        const [bankUpdate, setBankUpdate] = React.useState(null)
        const loadBank = async () => {
          setBankLoading(true); setBankError('')
          try { setBank(await api('/bank')) } catch (cause) { setBankError(cause.message) }
          finally { setBankLoading(false) }
        }
        const [localeTick, setLocaleTick] = React.useState(0)
        const [copied, setCopied] = React.useState(false)
        const copyTimer = React.useRef(null)
        const clearTimer = React.useRef(null)
        const pendingSelect = React.useRef(null)
        const resultSectionRef = React.useRef(null)
        const pendingHistoryScroll = React.useRef(false)
        const lastRefCheck = React.useRef(0)
        React.useEffect(() => () => {
          clearTimeout(copyTimer.current)
          clearTimeout(clearTimer.current)
        }, [])

        const refreshReference = React.useCallback(async (force = false) => {
          const now = Date.now()
          if (!force && now - lastRefCheck.current < 1500) return
          lastRefCheck.current = now
          try {
            const res = await api('/reference')
            setReference(res.reference ?? null)
            setReferenceError(res.referenceError || '')
          } catch {
            // 静默跳过偶发网络波动，避免打断当前操作
          }
        }, [])

        const updateBank = async () => {
          if (bankUpdating) return
          setBankUpdating(true)
          setBankUpdate(null)
          try {
            const result = await api('/bank/update', { method: 'POST', write: true, body: '{}' })
            setBank(await api('/bank'))
            await refreshReference(true)
            setBankUpdate({ ok: true, result })
          } catch (cause) {
            setBankUpdate({ ok: false, error: cause.message })
          } finally {
            setBankUpdating(false)
          }
        }

        React.useEffect(() => {
          const onFocus = () => {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
            refreshReference()
          }
          window.addEventListener('focus', onFocus)
          document.addEventListener('visibilitychange', onFocus)
          return () => {
            window.removeEventListener('focus', onFocus)
            document.removeEventListener('visibilitychange', onFocus)
          }
        }, [refreshReference])

        const refreshHistory = React.useCallback(async () => {
          setHistoryLoading(true)
          try {
            const listed = await api('/history?limit=100')
            setHistoryItems(listed.items ?? [])
            setHistoryTotal(listed.allTotal ?? listed.total ?? (listed.items?.length ?? 0))
          } catch (cause) {
            setError(cause.message)
          } finally {
            setHistoryLoading(false)
          }
        }, [])
        const copyChatPrompt = async () => {
          try {
            await navigator.clipboard.writeText(t('chatExample'))
            setCopied(true)
            clearTimeout(copyTimer.current)
            copyTimer.current = setTimeout(() => setCopied(false), 1600)
          } catch { /* 剪贴板不可用时保持原样，用户可手动选择文本 */ }
        }

        React.useEffect(() => {
          if (!locale?.subscribe) return undefined
          return locale.subscribe(() => setLocaleTick(value => value + 1))
        }, [])

        React.useEffect(() => {
          let alive = true
          ;(async () => {
            try {
              const boot = await api('/bootstrap')
              if (!alive) return
              token = boot.token
              lastRefCheck.current = Date.now()
              setProviders(boot.providers)
              setReference(boot.reference)
              setReferenceError(boot.referenceError || '')
              if (boot.history) {
                setHistoryItems(boot.history.items ?? [])
                setHistoryTotal(boot.history.allTotal ?? boot.history.total ?? (boot.history.items?.length ?? 0))
              }
              const preferred = boot.default?.provider && boot.providers.some(p => p.id === boot.default.provider)
                ? boot.default.provider
                : boot.providers[0]?.id ?? ''
              if (preferred && boot.default?.provider === preferred && boot.default?.model) {
                pendingSelect.current = { provider: preferred, model: boot.default.model, effort: '' }
              }
              setProvider(preferred)
              if (boot.running) {
                const snap = await api(`/job?id=${encodeURIComponent(boot.running)}`)
                if (alive) setJob(snap)
              }
              if (boot.qualityRunning) {
                const qSnap = await api(`/quality/job?id=${encodeURIComponent(boot.qualityRunning)}`)
                if (alive) setQJob(qSnap)
              }
              if (boot.providers.length && !refProvider) {
                setRefProvider(preferred)
              }
            } catch (cause) {
              if (alive) setError(cause.message)
            } finally {
              if (alive) setLoading(false)
            }
          })()
          return () => { alive = false }
        }, [])

        React.useEffect(() => {
          if (!provider) {
            setModels([])
            setModel('')
            return
          }
          let alive = true
          setModelsLoading(true)
          // 切换 provider 立刻清空旧模型，禁止用“新 provider + 旧 model”开始。
          setModels([])
          setModel('')
          ;(async () => {
            try {
              const listed = await api(`/models?provider=${encodeURIComponent(provider)}`)
              if (!alive) return
              setModels(listed.models)
              const wanted = pendingSelect.current && pendingSelect.current.provider === provider
                ? pendingSelect.current.model
                : ''
              const matched = wanted && listed.models.some(item => item.id === wanted)
              setModel(matched ? wanted : (listed.models[0]?.id ?? ''))
              if (!matched && pendingSelect.current?.provider === provider) {
                pendingSelect.current = null
              }
              setError('')
            } catch (cause) {
              if (alive) {
                setModels([])
                setModel('')
                setError(cause.message)
              }
            } finally {
              if (alive) setModelsLoading(false)
            }
          })()
          return () => { alive = false }
        }, [provider])

        React.useEffect(() => {
          if (!provider || !model) {
            setEfforts([])
            setDefaultEffort('')
            setEffort('')
            return
          }
          let alive = true
          setEffortLoading(true)
          ;(async () => {
            try {
              const info = await api(`/model?provider=${encodeURIComponent(provider)}&model=${encodeURIComponent(model)}`)
              if (!alive) return
              const list = info.reasoning?.efforts ?? []
              setEfforts(list)
              setDefaultEffort(info.reasoning?.defaultEffort ?? '')
              const pendingEffort = pendingSelect.current
                && pendingSelect.current.provider === provider
                && pendingSelect.current.model === model
                ? pendingSelect.current.effort
                : null
              if (pendingEffort !== null) {
                pendingSelect.current = null
                setEffort(pendingEffort && list.some(item => item.id === pendingEffort) ? pendingEffort : '')
              } else {
                setEffort(current => list.some(item => item.id === current) ? current : '')
              }
            } catch {
              if (!alive) return
              // 取不到能力信息时退回“不指定”，检测本身仍按渠道默认执行。
              setEfforts([])
              setDefaultEffort('')
              setEffort('')
            } finally {
              if (alive) setEffortLoading(false)
            }
          })()
          return () => { alive = false }
        }, [provider, model])

        React.useEffect(() => { if (activeTab === 'bank' && !bank && !bankLoading) loadBank() }, [activeTab])
        React.useEffect(() => {
          if (activeTab === 'history') refreshHistory()
        }, [activeTab, refreshHistory])
        React.useEffect(() => {
          if (activeTab !== 'history' || !viewedHistory || !pendingHistoryScroll.current) return
          pendingHistoryScroll.current = false
          resultSectionRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
        }, [viewedHistory, activeTab])
        const running = job?.status === 'running' || job?.status === 'cancelling'
        const retrying = Boolean(job?.retry)
        const busy = running || retrying
        React.useEffect(() => {
          if (!busy || !job?.id) return undefined
          let alive = true
          let timer
          // 串行轮询：上一次响应落地后再排下一次，避免旧快照覆盖新状态。
          const tick = async () => {
            try {
              const snap = await api(`/job?id=${encodeURIComponent(job.id)}`)
              if (!alive) return
              setJob(snap)
              if (snap.reference) {
                setReference(snap.reference)
                setReferenceError('')
              }
              if (snap.status === 'running' || snap.status === 'cancelling' || snap.retry) timer = setTimeout(tick, 1000)
            } catch (cause) {
              if (!alive) return
              setError(cause.message)
              timer = setTimeout(tick, 2500)
            }
          }
          tick()
          return () => { alive = false; clearTimeout(timer) }
        }, [busy, job?.id, job?.retry])

        const prevBusy = React.useRef(false)
        React.useEffect(() => {
          if (prevBusy.current && !busy && job?.id) {
            refreshHistory()
            setViewedHistory(current => (current && current.id === job.id ? job : current))
          }
          prevBusy.current = busy
        }, [busy, job, refreshHistory])

        const [pendingAction, setPendingAction] = React.useState(false)
        const start = async () => {
          if (pendingAction || busy || modelsLoading || !provider || !model) return
          if (!models.some(item => item.id === model)) {
            setError(t('model') + ': ' + model)
            return
          }
          setPendingAction(true)
          setViewedHistory(null)
          setError('')
          try {
            const result = await api('/start', {
              method: 'POST',
              write: true,
              body: JSON.stringify({ provider, model, rounds, parallel, includeReplies, reasoning_effort: effort, mode: detectMode, long_chars: detectMode === 'short' ? undefined : longChars }),
            })
            const nextSnap = result.snapshot ?? (result.id ? await api(`/job?id=${encodeURIComponent(result.id)}`) : null)
            if (nextSnap) {
              setJob(nextSnap)
              if (nextSnap.reference) {
                setReference(nextSnap.reference)
                setReferenceError('')
              }
            }
          } catch (cause) { setError(cause.message) }
          finally { setPendingAction(false) }
        }

        const openHistoryEntry = async (id) => {
          if (!id || historyLoadingId) return
          setHistoryLoadingId(id)
          setError('')
          try {
            const entry = await api(`/history/item?id=${encodeURIComponent(id)}`)
            pendingHistoryScroll.current = true
            setViewedHistory(entry)
          } catch (cause) {
            setError(cause.message)
          } finally {
            setHistoryLoadingId('')
          }
        }

        const deleteHistoryEntry = async (id, event) => {
          event?.stopPropagation?.()
          if (!id || pendingAction) return
          setPendingAction(true)
          setError('')
          try {
            await api('/history/delete', {
              method: 'POST',
              write: true,
              body: JSON.stringify({ id }),
            })
            setHistoryItems(prev => prev.filter(item => item.id !== id))
            setHistoryTotal(prev => Math.max(0, prev - 1))
            setViewedHistory(current => (current && current.id === id ? null : current))
          } catch (cause) {
            setError(cause.message)
          } finally {
            setPendingAction(false)
          }
        }

        const clearAllHistory = async () => {
          if (pendingAction || !historyItems.length) return
          if (!confirmClear) {
            setConfirmClear(true)
            clearTimeout(clearTimer.current)
            clearTimer.current = setTimeout(() => setConfirmClear(false), 3000)
            return
          }
          clearTimeout(clearTimer.current)
          setConfirmClear(false)
          setPendingAction(true)
          setError('')
          try {
            await api('/history/clear', { method: 'POST', write: true, body: '{}' })
            setHistoryItems([])
            setHistoryTotal(0)
            setViewedHistory(null)
          } catch (cause) {
            setError(cause.message)
          } finally {
            setPendingAction(false)
          }
        }

        const reuseHistoryConfig = (entry) => {
          if (!entry || running || pendingAction) return
          const opts = entry.options ?? {}
          if (opts.rounds) setRounds(Math.max(1, Math.min(3, Number(opts.rounds) || 1)))
          if (opts.parallel) setParallel(Math.max(1, Math.min(3, Number(opts.parallel) || 3)))
          if (typeof opts.includeReplies === 'boolean') setIncludeReplies(opts.includeReplies)
          if (opts.mode === 'short' || opts.mode === 'long' || opts.mode === 'pair') setDetectMode(opts.mode)
          if (Number(opts.longChars) > 0) setLongChars(Number(opts.longChars))
          const targetProvider = entry.provider
          const targetModel = entry.model
          const targetEffort = opts.reasoningEffort ?? ''
          if (targetProvider && providers.some(p => p.id === targetProvider)) {
            pendingSelect.current = { provider: targetProvider, model: targetModel, effort: targetEffort }
            if (targetProvider === provider) {
              if (targetModel && models.some(item => item.id === targetModel)) {
                setModel(targetModel)
                if (targetModel === model) {
                  pendingSelect.current = null
                  setEffort(targetEffort && efforts.some(item => item.id === targetEffort) ? targetEffort : '')
                }
              } else {
                pendingSelect.current = null
              }
            } else {
              setProvider(targetProvider)
            }
          }
        }
        const cancel = async () => {
          if (pendingAction) return
          setPendingAction(true)
          try {
            const result = await api('/cancel', { method: 'POST', write: true, body: JSON.stringify({ id: job?.id }) })
            if (result.snapshot) setJob(result.snapshot)
          } catch (cause) { setError(cause.message) }
          finally { setPendingAction(false) }
        }

        const retrySample = async (roundIndex, sample) => {
          if (pendingAction || busy || !job?.id) return
          setPendingAction(true)
          setViewedHistory(current => (current && current.id === job.id ? null : current))
          setError('')
          try {
            const result = await api('/retry', {
              method: 'POST',
              write: true,
              body: JSON.stringify({ id: job.id, round: roundIndex, index: sample.index }),
            })
            if (result.snapshot) setJob(result.snapshot)
          } catch (cause) { setError(cause.message) }
          finally { setPendingAction(false) }
        }

        const isViewingHistory = Boolean(viewedHistory)
        const displayJob = viewedHistory ?? job
        const displayRunning = !isViewingHistory && running
        const canRetryDisplay = Boolean(displayJob && job && displayJob.id === job.id)
        const activeRound = displayJob?.current?.index ?? (displayJob?.rounds?.length ?? 0) + 1
        const currentSamples = (displayJob?.samples ?? []).filter(sample => sample.round === activeRound)
        const unfinished = displayRunning || (displayJob && displayJob.current && displayJob.current.phase !== 'scored' && currentSamples.length > 0)
        const placeholderCount = displayJob?.current?.challenges?.length ?? displayJob?.options?.samplesPerRound ?? 3
        const displaySamples = currentSamples.length
          ? currentSamples
          : Array.from({ length: placeholderCount }, (_, index) => ({
              id: `pending-${index}`,
              index: index + 1,
              state: 'queued',
              count: 0,
              expected_count: displayJob?.current?.challenges?.[index]?.expected_count ?? 0,
            }))
        React.useEffect(() => {
          if (!refProvider) {
            setRefModels([]); setRefModel('')
            return
          }
          let alive = true
          setRefModelsLoading(true)
          setRefModels([])
          setRefModel('')
          ;(async () => {
            try {
              const listed = await api(`/models?provider=${encodeURIComponent(refProvider)}`)
              if (!alive) return
              setRefModels(listed.models)
              const wanted = pendingRefSelect.current && pendingRefSelect.current.provider === refProvider
                ? pendingRefSelect.current.model
                : ''
              const matched = wanted && listed.models.some(item => item.id === wanted)
              setRefModel(matched ? wanted : (listed.models[0]?.id ?? ''))
              if (!matched && pendingRefSelect.current?.provider === refProvider) pendingRefSelect.current = null
            } catch (cause) {
              if (alive) { setRefModels([]); setRefModel(''); setError(cause.message) }
            } finally {
              if (alive) setRefModelsLoading(false)
            }
          })()
          return () => { alive = false }
        }, [refProvider])

        React.useEffect(() => {
          if (!refProvider || !refModel) {
            setRefEfforts([]); setRefDefaultEffort(''); setRefEffort('')
            return
          }
          let alive = true
          ;(async () => {
            try {
              const info = await api(`/model?provider=${encodeURIComponent(refProvider)}&model=${encodeURIComponent(refModel)}`)
              if (!alive) return
              const list = info.reasoning?.efforts ?? []
              setRefEfforts(list)
              setRefDefaultEffort(info.reasoning?.defaultEffort ?? '')
              const pendingEff = pendingRefSelect.current
                && pendingRefSelect.current.provider === refProvider
                && pendingRefSelect.current.model === refModel
                ? pendingRefSelect.current.effort
                : null
              if (pendingEff !== null) {
                pendingRefSelect.current = null
                setRefEffort(pendingEff && list.some(item => item.id === pendingEff) ? pendingEff : '')
              } else {
                setRefEffort(cur => list.some(item => item.id === cur) ? cur : '')
              }
            } catch {
              if (alive) { setRefEfforts([]); setRefDefaultEffort(''); setRefEffort('') }
            }
          })()
          return () => { alive = false }
        }, [refProvider, refModel])

        const qRunning = qJob?.status === 'running' || qJob?.status === 'cancelling'
        const qRetrying = Boolean(qJob?.retry)
        const qBusy = qRunning || qRetrying
        React.useEffect(() => {
          if (!qBusy || !qJob?.id) return undefined
          let alive = true
          let timer
          const tick = async () => {
            try {
              const snap = await api(`/quality/job?id=${encodeURIComponent(qJob.id)}`)
              if (!alive) return
              setQJob(snap)
              if (snap.status === 'running' || snap.status === 'cancelling' || snap.retry) timer = setTimeout(tick, 1000)
            } catch (cause) {
              if (!alive) return
              setError(cause.message)
              timer = setTimeout(tick, 2500)
            }
          }
          tick()
          return () => { alive = false; clearTimeout(timer) }
        }, [qBusy, qJob?.id, qJob?.retry])

        const prevQBusy = React.useRef(false)
        React.useEffect(() => {
          if (prevQBusy.current && !qBusy && qJob?.id) {
            refreshHistory()
            setViewedHistory(cur => (cur && cur.id === qJob.id ? qJob : cur))
          }
          prevQBusy.current = qBusy
        }, [qBusy, qJob, refreshHistory])

        const startQuality = async () => {
          if (pendingAction || qBusy || busy || modelsLoading || refModelsLoading || !provider || !model || !refProvider || !refModel) return
          setPendingAction(true)
          setViewedHistory(null)
          setError('')
          try {
            const payload = {
              mode: 'compare',
              preset: qPreset,
              compare_scope: qScope,
              provider,
              model,
              reasoning_effort: effort,
              reference_provider: refProvider,
              reference_model: refModel,
              reference_reasoning_effort: refEffort,
              parallel: qParallel,
              include_replies: qIncludeReplies,
            }
            const result = await api('/quality/start', { method: 'POST', write: true, body: JSON.stringify(payload) })
            if (result.snapshot) setQJob(result.snapshot)
          } catch (cause) { setError(cause.message) }
          finally { setPendingAction(false) }
        }

        const swapQualityRoutes = () => {
          if (qRunning || pendingAction || modelsLoading || refModelsLoading) return
          const tP = provider; const tM = model; const tE = effort
          const rP = refProvider; const rM = refModel; const rE = refEffort
          pendingSelect.current = { provider: rP, model: rM, effort: rE }
          pendingRefSelect.current = { provider: tP, model: tM, effort: tE }
          if (rP === tP) {
            setModel(rM); setEffort(rE)
            setRefModel(tM); setRefEffort(tE)
            pendingSelect.current = null
            pendingRefSelect.current = null
          } else {
            setProvider(rP)
            setRefProvider(tP)
          }
        }

        const cancelQuality = async () => {
          if (pendingAction || !qJob?.id) return
          setPendingAction(true)
          try {
            const result = await api('/quality/cancel', { method: 'POST', write: true, body: JSON.stringify({ id: qJob.id }) })
            if (result.snapshot) setQJob(result.snapshot)
          } catch (cause) { setError(cause.message) }
          finally { setPendingAction(false) }
        }

        const retryQualityItem = async (itemId) => {
          if (pendingAction || qBusy || !qJob?.id) return
          setPendingAction(true)
          setError('')
          try {
            const result = await api('/quality/retry', {
              method: 'POST',
              write: true,
              body: JSON.stringify({ id: qJob.id, item_id: itemId }),
            })
            if (result.snapshot) setQJob(result.snapshot)
          } catch (cause) { setError(cause.message) }
          finally { setPendingAction(false) }
        }

        const reuseQualityConfig = (entry) => {
          if (!entry || qRunning || pendingAction) return
          const opts = entry.options ?? {}
          if (opts.preset) setQPreset(opts.preset)
          if (opts.compareScope) setQScope(opts.compareScope)
          if (opts.parallel) setQParallel(Math.max(1, Math.min(3, Number(opts.parallel) || 2)))
          if (typeof opts.includeReplies === 'boolean') setQIncludeReplies(opts.includeReplies)
          if (entry.provider && providers.some(p => p.id === entry.provider)) {
            pendingSelect.current = { provider: entry.provider, model: entry.model, effort: opts.reasoningEffort ?? '' }
            if (entry.provider === provider) setModel(entry.model)
            else setProvider(entry.provider)
          }
          if (entry.reference_provider && providers.some(p => p.id === entry.reference_provider)) {
            pendingRefSelect.current = {
              provider: entry.reference_provider,
              model: entry.reference_model,
              effort: opts.referenceReasoningEffort ?? '',
            }
            if (entry.reference_provider === refProvider) setRefModel(entry.reference_model)
            else setRefProvider(entry.reference_provider)
          }
        }

        const normalizedQuery = historyQuery.trim().toLowerCase()
        const filteredHistory = historyItems.filter(item => {
          const itemKind = item.kind === 'quality' ? 'quality' : 'fingerprint'
          if (historyKindFilter !== 'all' && itemKind !== historyKindFilter) return false
          if (!normalizedQuery) return true
          return [
            itemKind,
            item.mode,
            item.provider,
            item.model,
            item.reference_provider,
            item.reference_model,
            item.top_candidate_name,
            item.top_candidate,
            item.risk_level,
            item.mmd_verdict,
            item.status,
            item.source,
          ].join(' ').toLowerCase().includes(normalizedQuery)
        })

        const totalRounds = (() => {
          const base = Math.max(1, Number(displayJob?.options?.rounds) || 1)
          const mode = displayJob?.options?.mode ?? 'short'
          const perRound = mode === 'pair' ? 2 : 1
          return base * perRound
        })()
        const doneRounds = displayJob?.rounds?.length ?? 0
        const expectedSum = currentSamples.reduce((sum, sample) => sum + (Number(sample.expected_count) || 0), 0)
        const countSum = currentSamples.reduce((sum, sample) => sum + Math.min(Number(sample.count) || 0, Number(sample.expected_count) || 0), 0)
        const roundFraction = expectedSum > 0 ? countSum / expectedSum : 0
        const overallProgress = Math.max(0, Math.min(1, (doneRounds + (unfinished ? roundFraction : 0)) / totalRounds))
        const summary = displayJob?.summary ?? {}
        const info = (title) => h('i', { className: 'dfp-info', title, 'aria-label': title }, 'i')
        const stat = (label, value, title) => h('div', { className: 'dfp-stat' },
          h('div', { className: 'dfp-stat-label' }, label, title ? info(title) : null),
          h('div', { className: 'dfp-stat-value', title: typeof value === 'string' ? value : undefined }, value))

        const renderRun = (withEmptyHint) => h(React.Fragment, null,
          isViewingHistory ? h('div', { className: 'dfp-card dfp-history-banner', role: 'status' },
            h('div', { className: 'dfp-history-banner-info' },
              h('div', { className: 'dfp-history-banner-title' },
                h('span', null, t('historyViewing')),
                h('span', { className: 'dfp-tag' }, viewedHistory.source === 'tool' ? t('historySourceTool') : t('historySourcePanel')),
                formatTime(viewedHistory.finished_at || viewedHistory.created_at)
                  ? h('span', { className: 'dfp-meta' }, formatTime(viewedHistory.finished_at || viewedHistory.created_at))
                  : null),
              h('div', { className: 'dfp-meta' }, t('historyReadonlyNote'))),
            h('div', { className: 'dfp-history-banner-actions' },
              h('button', {
                className: 'dfp-btn dfp-btn-sm',
                disabled: running || pendingAction,
                onClick: () => {
                  reuseHistoryConfig(viewedHistory)
                  setActiveTab('detect')
                },
              }, t('historyReuse')),
              h('button', {
                className: 'dfp-btn dfp-btn-sm',
                onClick: () => setViewedHistory(null),
              }, job ? t('historyBackLive') : t('historyClose')))) : null,
          displayJob && displayJob.status !== 'running' && displayJob.status !== 'cancelling' && displayJob.status !== 'complete'
            ? h('div', { className: 'dfp-card dfp-warn', role: 'status' },
                h('span', null, `${displayJob.status === 'cancelled' ? t('cancelled') : t('statusError')} · ${t('incomplete')}${displayJob.error ? ` · ${displayJob.error}` : ''}`))
            : null,
          displayJob ? h('div', {
            className: 'dfp-card dfp-hero',
            ...(displayRunning ? { role: 'status', 'aria-live': 'polite', 'aria-busy': 'true' } : {}),
          },
            h('div', { className: 'dfp-eyebrow' },
              displayRunning ? h('span', { className: 'dfp-dot live', 'aria-hidden': 'true' }) : null,
              t('targetLabel')),
            h('div', { className: 'dfp-target' }, `${displayJob.provider || '—'} / ${displayJob.model || '—'}`),
            displayRunning ? h(React.Fragment, null,
              h('div', { className: 'dfp-progress-row' },
                h('span', null, `${displayJob.status === 'cancelling' ? t('cancelling') : t('running')} · ${t('roundOf', { n: Math.min(activeRound, totalRounds), total: totalRounds })}`),
                h('span', null, `${t('progressLabel')} ${Math.round(overallProgress * 100)}%`)),
              h('div', { className: 'dfp-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(overallProgress * 100) },
                h('span', { style: { width: `${(overallProgress * 100).toFixed(1)}%` } }))) : null,
            !displayRunning && summary.valid_rounds ? h('div', { className: 'dfp-hero-result' },
              h('div', { className: 'dfp-eyebrow' }, t('resultLabel')),
              h('div', { className: 'dfp-result-top' },
                h('span', { className: 'dfp-prediction' }, summary.top_candidate_name),
                summary.mean_probability ? h('span', { className: 'dfp-prob' }, pct(summary.mean_probability)) : null),
              summary.mean_probability ? h('div', { className: 'dfp-bar' }, h('span', { style: { width: pct(summary.mean_probability) } })) : null,
              h('div', { className: 'dfp-meta', style: { marginTop: '8px' } }, summary.mean_probability ? t('relativeConfidence') : t('scoreOnly')),
              summary.tied ? h('div', { className: 'dfp-meta dfp-warn' }, t('tied')) : null,
              summary.uncalibrated_rounds ? h('div', { className: 'dfp-meta' }, `${t('noConfidence')}: ${summary.uncalibrated_rounds}`) : null) : null,
            !displayRunning ? h('div', { className: 'dfp-stats' },
              summary.valid_rounds ? stat(t('statTop'), t('statRounds', { n: summary.top_candidate_rounds, total: summary.rounds })) : null,
              stat(t('validRounds'), t('statRounds', { n: summary.valid_rounds ?? 0, total: summary.rounds ?? totalRounds })),
              stat(t('statRate'), displayJob.retry ? t('ratePending') : rateText(summary.tokens_per_second), t('throughputHint'))) : null) : null,
          unfinished ? h('section', { className: 'dfp-round', 'aria-busy': displayRunning ? 'true' : 'false' },
            h('div', { className: 'dfp-round-head' },
              h('div', { className: 'dfp-round-title' },
                `${t('roundOf', { n: activeRound, total: displayJob?.options?.rounds ?? 1 })} · ${displayJob?.current?.phase === 'scoring' ? t('phaseScoring') : displayRunning ? t('roundInProgress') : t('incomplete')}`),
              displayRunning ? h('span', { className: 'dfp-spinner', 'aria-hidden': 'true' }) : null),
            h('div', { className: 'dfp-samples' }, displaySamples.map(sample => h(SampleCard, {
              key: sample.id,
              sample,
              onRetry: canRetryDisplay ? (target) => retrySample(activeRound, target) : null,
              retryDisabled: busy || pendingAction,
            })))) : null,
          (displayJob?.rounds ?? []).map(round => h(RoundView, {
            key: round.index,
            round,
            onRetry: canRetryDisplay ? retrySample : null,
            busy: busy || pendingAction,
          })),
          h(LongContextView, { longContext: displayJob?.long_context }),
          displayJob && !displayRunning && !displayJob.summary?.valid_rounds ? h('div', { className: 'dfp-card dfp-empty dfp-empty-card' }, displayJob.error || t('unscorable')) : null,
          !displayJob && withEmptyHint && !loading ? h('div', { className: 'dfp-card dfp-empty dfp-empty-card' },
            h('div', { className: 'dfp-empty-icon', 'aria-hidden': 'true' }, h(Icon, { size: 22 })),
            t('empty')) : null
        )

        return h('div', { className: 'dfp-root', 'data-locale-tick': localeTick },
          h('style', null, css),
          h('div', { className: 'dfp-inner' },
            h('header', { className: 'dfp-head' },
              h('div', { className: 'dfp-brand' },
                h('div', { className: 'dfp-logo', 'aria-hidden': 'true' }, h(Icon, { size: 24 })),
                h('div', { className: 'dfp-title-group' },
                  h('h1', { className: 'dfp-title' }, t('title')),
                  h('p', { className: 'dfp-sub' }, t('subtitle')))),
              h('div', { className: 'dfp-head-actions' },
                h('a', {
                  className: 'dfp-btn dfp-star',
                  href: 'https://github.com/Phoeky/dsh-llm-detector',
                  target: '_blank',
                  rel: 'noreferrer noopener',
                  title: t('starRepo'),
                }, h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', 'aria-hidden': 'true' },
                  h('path', { d: 'M8 1.5l1.9 4 4.4.5-3.3 3 .9 4.3L8 11.1l-3.9 2.2.9-4.3-3.3-3 4.4-.5z', fill: 'currentColor' })),
                t('starRepo')),
                h('button', { className: 'dfp-btn', onClick: () => layout?.selectPanel?.(null) }, t('back')))),
            h('nav', { className: 'dfp-tabs', 'aria-label': t('title') },
              ['detect', 'history', 'bank', 'quality'].map(tab => h('button', {
                key: tab, type: 'button', className: `dfp-tab${activeTab === tab ? ' active' : ''}`,
                'aria-pressed': activeTab === tab,
                onClick: () => {
                  setActiveTab(tab)
                  if (tab === 'quality' && !qualityTabSeen) {
                    setQualityTabSeen(true)
                    try { localStorage.setItem(QUALITY_TAB_SEEN_KEY, '1') } catch { /* 忽略存储禁用 */ }
                  }
                },
              },
                t(`${tab}Tab`),
                tab === 'history' && historyTotal > 0
                  ? h('span', { className: 'dfp-tab-count' }, String(historyTotal))
                  : null,
                tab === 'quality' && !qualityTabSeen && activeTab !== 'quality'
                  ? h('span', { className: 'dfp-tab-new-dot', 'aria-hidden': 'true' })
                  : null))),
            activeTab === 'bank'
              ? h(BankView, { bank, bankLoading, bankError, bankQuery, setBankQuery, loadBank, updateBank, bankUpdating, bankUpdate })
              : activeTab === 'quality'
                ? (() => {
                    const est = QUALITY_ESTIMATES[qPreset] ?? QUALITY_ESTIMATES.standard
                    const capCalls = (qScope === 'both' || qScope === 'capability') ? est.cap * 2 : 0
                    const distCalls = (qScope === 'both' || qScope === 'distribution') ? est.dist * 2 : 0
                    const totalCalls = capCalls + distCalls
                    const estDetail = capCalls && distCalls
                      ? t('qEstimateBoth', { cap: capCalls, dist: distCalls })
                      : capCalls
                        ? t('qEstimateCap', { cap: capCalls })
                        : t('qEstimateDist', { dist: distCalls })
                    const sameRoute = Boolean(provider && model && provider === refProvider && model === refModel && effort === refEffort)
                    return h(React.Fragment, null,
                      h('div', { className: 'dfp-card' },
                        loading ? h('div', { className: 'dfp-empty' }, t('loading')) : h(React.Fragment, null,
                          h('div', { className: 'dfp-compare-arena' },
                            h('section', { className: 'dfp-arena-box is-target', 'aria-label': t('qTargetSection') },
                              h('div', { className: 'dfp-arena-head' },
                                h('div', { className: 'dfp-arena-badge-row' },
                                  h('span', { className: 'dfp-arena-pill target' }, `${t('qTargetSection')} · ${t('qTargetBadge')}`)),
                                h('div', { className: 'dfp-arena-desc' }, t('qTargetDesc'))),
                              h('div', { className: 'dfp-arena-fields' },
                                h('div', { className: 'dfp-field' },
                                  h('label', null, t('provider')),
                                  h('select', {
                                    value: provider,
                                    disabled: qRunning || pendingAction,
                                    onChange: e => setProvider(e.target.value),
                                  }, providers.map(item => h('option', { key: item.id, value: item.id }, `${item.name} (${item.id})`)))),
                                h('div', { className: 'dfp-field' },
                                  h('label', null, t('model')),
                                  h('select', {
                                    value: model,
                                    disabled: qRunning || pendingAction || modelsLoading || !models.length,
                                    onChange: e => setModel(e.target.value),
                                  }, models.map(item => h('option', { key: item.id, value: item.id }, formatModelLabel(item))))),
                                h('div', { className: 'dfp-field' },
                                  h('label', null, t('effort')),
                                  h('select', {
                                    value: effort,
                                    disabled: qRunning || pendingAction || effortLoading || !efforts.length,
                                    onChange: e => setEffort(e.target.value),
                                  }, [
                                    h('option', { key: '', value: '' }, defaultEffort ? `${t('effortDefault')} (${defaultEffort})` : t('effortDefault')),
                                    ...efforts.filter(item => item.id !== defaultEffort).map(item => h('option', { key: item.id, value: item.id }, item.name || item.id)),
                                  ])))),
                            h('div', { className: 'dfp-arena-mid' },
                              h('div', { className: 'dfp-vs-badge', 'aria-hidden': 'true' }, 'VS'),
                              h('button', {
                                type: 'button',
                                className: 'dfp-swap-btn',
                                disabled: qRunning || pendingAction || modelsLoading || refModelsLoading || !provider || !refProvider,
                                title: t('qSwapRoutes'),
                                'aria-label': t('qSwapRoutes'),
                                onClick: swapQualityRoutes,
                              }, h('svg', { width: 15, height: 15, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
                                h('path', { d: 'M3 5.5h10M10.5 3L13 5.5 10.5 8M13 10.5H3M5.5 8L3 10.5 5.5 13', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' })))),
                            h('section', { className: 'dfp-arena-box is-ref', 'aria-label': t('qRefSection') },
                              h('div', { className: 'dfp-arena-head' },
                                h('div', { className: 'dfp-arena-badge-row' },
                                  h('span', { className: 'dfp-arena-pill ref' },
                                    h('svg', { width: 12, height: 12, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
                                      h('path', { d: 'M8 1.5l5 2v4c0 3.3-2.1 6-5 7-2.9-1-5-3.7-5-7v-4l5-2z', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round' }),
                                      h('path', { d: 'M5.7 8.1l1.5 1.5 3.1-3.2', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' })),
                                    `${t('qRefSection')} · ${t('qRefBadge')}`)),
                                h('div', { className: 'dfp-arena-desc' }, t('qRefDesc'))),
                              h('div', { className: 'dfp-arena-fields' },
                                h('div', { className: 'dfp-field' },
                                  h('label', null, t('qRefProvider')),
                                  h('select', {
                                    value: refProvider,
                                    disabled: qRunning || pendingAction,
                                    onChange: e => setRefProvider(e.target.value),
                                  }, providers.map(item => h('option', { key: item.id, value: item.id }, `${item.name} (${item.id})`)))),
                                h('div', { className: 'dfp-field' },
                                  h('label', null, t('qRefModel')),
                                  h('select', {
                                    value: refModel,
                                    disabled: qRunning || pendingAction || refModelsLoading || !refModels.length,
                                    onChange: e => setRefModel(e.target.value),
                                  }, refModels.map(item => h('option', { key: item.id, value: item.id }, formatModelLabel(item))))),
                                h('div', { className: 'dfp-field' },
                                  h('label', null, t('qRefEffort')),
                                  h('select', {
                                    value: refEffort,
                                    disabled: qRunning || pendingAction || !refEfforts.length,
                                    onChange: e => setRefEffort(e.target.value),
                                  }, [
                                    h('option', { key: '', value: '' }, refDefaultEffort ? `${t('effortDefault')} (${refDefaultEffort})` : t('effortDefault')),
                                    ...refEfforts.filter(item => item.id !== refDefaultEffort).map(item => h('option', { key: item.id, value: item.id }, item.name || item.id)),
                                  ]))),
                              sameRoute ? h('div', { className: 'dfp-ref-same-warn', role: 'status' }, t('qSameRouteHint')) : null)),
                          h('div', { className: 'dfp-q-opts' },
                            h('div', { className: 'dfp-field' },
                              h('label', null, t('qPreset')),
                              h('select', { value: qPreset, disabled: qRunning || pendingAction, onChange: e => setQPreset(e.target.value) },
                                h('option', { value: 'quick' }, t('qPresetQuick')),
                                h('option', { value: 'standard' }, t('qPresetStandard')),
                                h('option', { value: 'deep' }, t('qPresetDeep')))),
                            h('div', { className: 'dfp-field' },
                              h('label', null, t('qScope')),
                              h('select', { value: qScope, disabled: qRunning || pendingAction, onChange: e => setQScope(e.target.value) },
                                h('option', { value: 'both' }, t('qScopeBoth')),
                                h('option', { value: 'capability' }, t('qScopeCap')),
                                h('option', { value: 'distribution' }, t('qScopeDist')))),
                            h('div', { className: 'dfp-field' },
                              h('label', null, t('parallel')),
                              h('select', { value: qParallel, disabled: qRunning || pendingAction, onChange: e => setQParallel(Number(e.target.value)) },
                                [1, 2, 3].map(n => h('option', { key: n, value: n }, n))))),
                          h('div', { className: 'dfp-actions' },
                            h('button', {
                              type: 'button',
                              className: 'dfp-btn dfp-primary',
                              disabled: qRunning || busy || pendingAction || modelsLoading || refModelsLoading || !provider || !model || !refProvider || !refModel || qRetrying,
                              onClick: startQuality,
                            }, qRunning ? t('qRunning') : qJob ? t('qRerun') : t('qStart')),
                            qRunning ? h('button', { type: 'button', className: 'dfp-btn', disabled: pendingAction || qJob?.status === 'cancelling', onClick: cancelQuality },
                              qJob?.status === 'cancelling' ? t('cancelling') : t('cancel')) : null,
                            h('label', { className: 'dfp-check' },
                              h('input', { type: 'checkbox', checked: qIncludeReplies, disabled: qRunning || pendingAction, onChange: e => setQIncludeReplies(e.target.checked) }),
                              t('showReplies'))),
                          h('div', { className: 'dfp-form-foot' },
                            h('p', { className: 'dfp-note' }, t('qEstimateCalls', { n: totalCalls, detail: estDetail }))))),
                      error ? h('div', { className: 'dfp-card dfp-error', role: 'alert' }, h('span', null, `${t('error')}: ${error}`)) : null,
                      qJob
                        ? h(QualityResultView, { qJob, running: qRunning, onRetry: retryQualityItem, busy: qBusy || pendingAction })
                        : !loading ? h('div', { className: 'dfp-card dfp-empty dfp-empty-card' }, t('qEmpty')) : null,
                      h('div', { className: 'dfp-card dfp-help' },
                        h('details', { className: 'dfp-how' },
                          h('summary', null, t('qHelpTitle')),
                          h('ul', { className: 'dfp-usage-list' },
                            h('li', null, t('qHelp1')),
                            h('li', null, t('qHelp2')),
                            h('li', null, t('qHelp3'))))))
                  })()
                : h(React.Fragment, null,
            activeTab === 'detect' ? h('div', { className: 'dfp-card' },
              loading ? h('div', { className: 'dfp-empty' }, t('loading')) : h(React.Fragment, null,
                h('div', { className: 'dfp-form' },
                  h('div', { className: 'dfp-field dfp-field-wide' },
                    h('label', { htmlFor: 'dfp-provider' }, t('provider')),
                    h('select', {
                      id: 'dfp-provider',
                      value: provider,
                      disabled: running || pendingAction,
                      onChange: event => setProvider(event.target.value),
                    }, providers.map(item => h('option', { key: item.id, value: item.id }, `${item.name} (${item.id})`)))),
                  h('div', { className: 'dfp-field dfp-field-wide' },
                    h('label', { htmlFor: 'dfp-model' }, t('model')),
                    h('select', {
                      id: 'dfp-model',
                      value: model,
                      disabled: running || pendingAction || modelsLoading || !models.length,
                      title: (() => {
                        const selected = models.find(item => item.id === model)
                        return selected ? formatModelLabel(selected) : ''
                      })(),
                      onChange: event => setModel(event.target.value),
                    }, models.map(item => h('option', { key: item.id, value: item.id }, formatModelLabel(item))))),
                  h('div', { className: 'dfp-field' },
                    h('label', { htmlFor: 'dfp-mode' }, t('modeLabel')),
                    h('select', {
                      id: 'dfp-mode',
                      value: detectMode,
                      disabled: running || pendingAction,
                      onChange: event => setDetectMode(event.target.value),
                    }, [
                      h('option', { key: 'short', value: 'short' }, t('modeShort')),
                      h('option', { key: 'long', value: 'long' }, t('modeLong')),
                      h('option', { key: 'pair', value: 'pair' }, t('modePair')),
                    ])),
                  detectMode === 'short' ? null : h('div', { className: 'dfp-field' },
                    h('label', { htmlFor: 'dfp-long-chars' }, t('longCharsLabel')),
                    h('select', {
                      id: 'dfp-long-chars',
                      value: longChars,
                      disabled: running || pendingAction,
                      onChange: event => setLongChars(Number(event.target.value)),
                    }, [2000, 8000, 32000].map(n => h('option', { key: n, value: n }, t('charUnit', { n }))))),
                  h('div', { className: 'dfp-field' },
                    h('label', { htmlFor: 'dfp-rounds' }, t('rounds')),
                    h('select', { id: 'dfp-rounds', value: rounds, disabled: running || pendingAction, onChange: event => setRounds(Number(event.target.value)) },
                      [1, 2, 3].map(n => h('option', { key: n, value: n }, n)))),
                  h('div', { className: 'dfp-field' },
                    h('label', { htmlFor: 'dfp-parallel' }, t('parallel')),
                    h('select', { id: 'dfp-parallel', value: parallel, disabled: running || pendingAction, onChange: event => setParallel(Number(event.target.value)) },
                      [1, 2, 3].map(n => h('option', { key: n, value: n }, n)))),
                  h('div', { className: 'dfp-field dfp-field-wide dfp-field-effort' },
                    h('label', { htmlFor: 'dfp-effort' }, t('effort')),
                    h('select', {
                      id: 'dfp-effort',
                      value: effort,
                      disabled: running || pendingAction || effortLoading || !efforts.length,
                      title: efforts.length ? '' : t('effortUnsupported'),
                      onChange: event => setEffort(event.target.value),
                    }, [
                      h('option', { key: '', value: '' }, defaultEffort ? `${t('effortDefault')} (${defaultEffort})` : t('effortDefault')),
                      ...efforts.filter(item => item.id !== defaultEffort).map(item =>
                        h('option', { key: item.id, value: item.id }, item.name || item.id)),
                    ]))),
                h('div', { className: 'dfp-actions' },
                  h('button', {
                    className: 'dfp-btn dfp-primary',
                    disabled: running || pendingAction || modelsLoading || !provider || !model || !models.some(item => item.id === model) || !reference || retrying,
                    onClick: start,
                  }, running ? t('running') : job ? t('rerun') : t('start')),
                  running ? h('button', { className: 'dfp-btn', disabled: pendingAction || job?.status === 'cancelling', onClick: cancel },
                    job?.status === 'cancelling' ? t('cancelling') : t('cancel')) : null,
                  h('label', { className: 'dfp-check' },
                    h('input', {
                      type: 'checkbox',
                      checked: includeReplies,
                      disabled: running || pendingAction,
                      onChange: event => setIncludeReplies(event.target.checked),
                    }),
                    t('showReplies'))),
                bankUpdate?.ok ? h('p', { className: 'dfp-note', role: 'status', style: { marginTop: '12px' } }, bankUpdateSummary(bankUpdate.result)) : null,
                bankUpdate && !bankUpdate.ok ? h('div', { className: 'dfp-error', role: 'alert', style: { marginTop: '12px' } }, t('bankUpdateFailed', { error: bankUpdate.error })) : null,
                !loading && !providers.length ? h('p', { className: 'dfp-note dfp-warn', style: { marginTop: '12px' } }, t('noProvider')) : null,
                !loading && provider && !modelsLoading && !models.length ? h('p', { className: 'dfp-note', style: { marginTop: '12px' } }, t('noModels')) : null,
                h('div', { className: 'dfp-form-foot' },
                  h('div', { className: 'dfp-ref' },
                    h('span', { className: `dfp-dot${reference ? '' : ' warn'}`, 'aria-hidden': 'true' }),
                    reference
                      ? h('span', null, t('referenceSummary', { n: reference.models, date: formatDate(reference.built_at) }))
                      : h('span', { className: 'dfp-warn' }, `${t('referenceUnavailable')}${referenceError ? ` · ${referenceError}` : ''}`),
                    h('button', {
                      type: 'button',
                      className: 'dfp-link',
                      disabled: running || pendingAction || bankUpdating,
                      title: t('bankUpdateHint'),
                      onClick: updateBank,
                    }, bankUpdating ? t('bankUpdating') : t('updateBankShort'))),
                  h('p', { className: 'dfp-note' }, t('cost')),
                  detectMode === 'short' ? null : h('p', { className: 'dfp-note dfp-warn' }, `${t('longModeNote')} ${t('longCostHint')}`)))) : null,
            error ? h('div', { className: 'dfp-card dfp-error', role: 'alert' }, h('span', null, `${t('error')}: ${error}`)) : null,
            activeTab === 'history' ? h('section', { className: 'dfp-card dfp-history-card', 'aria-label': t('history') },
              h('div', { className: 'dfp-history-head' },
                h('h2', { className: 'dfp-history-title' },
                  h('span', null, t('history')),
                  h('span', { className: 'dfp-tag' }, String(historyTotal))),
                h('div', { className: 'dfp-history-tools' },
                  h('input', {
                    type: 'search',
                    className: 'dfp-history-search',
                    value: historyQuery,
                    placeholder: t('historySearch'),
                    'aria-label': t('historySearch'),
                    onChange: event => setHistoryQuery(event.target.value),
                  }),
                  h('button', {
                    className: 'dfp-btn dfp-btn-sm',
                    disabled: historyLoading,
                    onClick: refreshHistory,
                  }, t('historyRefresh')),
                  historyItems.length ? h('button', {
                    className: 'dfp-btn dfp-btn-sm dfp-btn-danger',
                    disabled: pendingAction,
                    onClick: clearAllHistory,
                  }, confirmClear ? t('historyClearConfirm') : t('historyClear')) : null)),
              h('div', { className: 'dfp-filter-chips', role: 'group' },
                ['all', 'fingerprint', 'quality'].map(kind => h('button', {
                  key: kind,
                  type: 'button',
                  className: `dfp-chip${historyKindFilter === kind ? ' active' : ''}`,
                  onClick: () => setHistoryKindFilter(kind),
                }, t(kind === 'all' ? 'historyFilterAll' : kind === 'fingerprint' ? 'historyFilterFingerprint' : 'historyFilterQuality')))),
              !historyItems.length
                ? h('div', { className: 'dfp-empty', style: { padding: '20px 12px' } }, t('historyEmpty'))
                : !filteredHistory.length
                  ? h('div', { className: 'dfp-empty', style: { padding: '20px 12px' } }, t('historyNoMatch'))
                  : h('div', { className: 'dfp-history-list' }, filteredHistory.map(item => {
                      const active = viewedHistory?.id === item.id
                      const isQuality = item.kind === 'quality'
                      const statusKey = item.status === 'complete'
                        ? 'historyStatusComplete'
                        : item.status === 'cancelled'
                          ? 'historyStatusCancelled'
                          : 'historyStatusError'
                      const statusCls = item.status === 'complete'
                        ? 'dfp-tag-ok'
                        : item.status === 'cancelled'
                          ? 'dfp-tag-warn'
                          : 'dfp-tag-bad'
                      const prob = pct(item.mean_probability)
                      const ts = formatTime(item.finished_at || item.created_at)
                      const targetText = isQuality && item.reference_model
                        ? `${item.provider}/${item.model} vs ${item.reference_provider}/${item.reference_model}`
                        : `${item.provider}/${item.model}`
                      return h('div', {
                        key: item.id,
                        role: 'button',
                        tabIndex: 0,
                        className: `dfp-history-item${active ? ' active' : ''}`,
                        onClick: () => openHistoryEntry(item.id),
                        onKeyDown: (event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            openHistoryEntry(item.id)
                          }
                        },
                      },
                        h('div', { className: 'dfp-history-main' },
                          h('div', { className: 'dfp-history-row' },
                            h('span', { className: 'dfp-history-target', title: targetText }, targetText),
                            h('span', { className: `dfp-tag ${isQuality ? 'dfp-tag-brand' : ''}` }, isQuality ? t('historyFilterQuality') : t('historyFilterFingerprint')),
                            h('span', { className: `dfp-tag ${statusCls}` }, t(statusKey)),
                            h('span', { className: 'dfp-tag' }, item.source === 'tool' ? t('historySourceTool') : t('historySourcePanel'))),
                          h('div', { className: 'dfp-history-meta' },
                            ts ? h('span', null, ts) : null,
                            isQuality
                              ? h(React.Fragment, null,
                                  item.preset ? h('span', null, item.preset) : null,
                                  item.mmd_verdict ? h('span', null, `MMD: ${t(mmdLabelKey(item.mmd_verdict))}`) : null)
                              : h('span', null, t('historyRounds', { valid: item.valid_rounds, total: item.rounds })),
                            Number.isFinite(item.tokens_per_second) ? h('span', { title: t('throughputHint') }, rateText(item.tokens_per_second)) : null,
                            item.reasoning_effort ? h('span', null, `${t('effort')}: ${item.reasoning_effort}`) : null,
                            item.detect_mode && item.detect_mode !== 'short'
                              ? h('span', null, `${t('modeLabel')}: ${{ long: t('modeLong'), pair: t('modePair') }[item.detect_mode] || item.detect_mode}${item.long_chars ? ` · ${t('charUnit', { n: item.long_chars })}` : ''}`)
                              : null)),
                        h('div', { className: 'dfp-history-right' },
                          h('div', { className: 'dfp-history-result' },
                            historyLoadingId === item.id
                              ? h('span', { className: 'dfp-meta' }, t('historyLoading'))
                              : isQuality
                                ? h(React.Fragment, null,
                                    h('span', { className: 'dfp-history-pred' },
                                      Number.isFinite(item.overall_score)
                                        ? `${item.overall_score} / 100`
                                        : (item.mmd_verdict ? t(mmdLabelKey(item.mmd_verdict)) : (item.error || t(statusKey)))),
                                    item.risk_level
                                      ? h('span', { className: `dfp-tag ${riskTagClass(item.risk_level)}` }, t(riskLabelKey(item.risk_level)))
                                      : null)
                                : h(React.Fragment, null,
                                    h('span', {
                                      className: 'dfp-history-pred',
                                      title: item.top_candidate_name || item.error || t('unscorable'),
                                    }, item.top_candidate_name || (item.status === 'complete' ? t('unscorable') : (item.error || t(statusKey)))),
                                    item.top_candidate_name
                                      ? h('span', { className: prob ? 'dfp-history-prob' : 'dfp-meta' }, prob || t('noConfidence'))
                                      : null)),
                          h('button', {
                            type: 'button',
                            className: 'dfp-btn dfp-btn-sm dfp-btn-danger dfp-history-del',
                            disabled: pendingAction,
                            onClick: (event) => deleteHistoryEntry(item.id, event),
                          }, t('historyDelete'))))
                    }))) : null,
            activeTab === 'detect'
              ? h('div', { ref: resultSectionRef, className: 'dfp-result-area' }, renderRun(true))
              : isViewingHistory
                ? h('div', { ref: resultSectionRef, className: 'dfp-result-area' },
                    viewedHistory.kind === 'quality'
                      ? h(React.Fragment, null,
                          h('div', { className: 'dfp-card dfp-history-banner', role: 'status' },
                            h('div', { className: 'dfp-history-banner-info' },
                              h('div', { className: 'dfp-history-banner-title' },
                                h('span', null, t('historyViewing')),
                                h('span', { className: 'dfp-tag dfp-tag-brand' }, t('historyFilterQuality')),
                                h('span', { className: 'dfp-tag' }, viewedHistory.source === 'tool' ? t('historySourceTool') : t('historySourcePanel'))),
                              h('div', { className: 'dfp-meta' }, t('historyReadonlyNote'))),
                            h('div', { className: 'dfp-history-banner-actions' },
                              h('button', {
                                className: 'dfp-btn dfp-btn-sm',
                                disabled: qRunning || pendingAction,
                                onClick: () => { reuseQualityConfig(viewedHistory); setActiveTab('quality') },
                              }, t('historyReuse')),
                              h('button', { className: 'dfp-btn dfp-btn-sm', onClick: () => setViewedHistory(null) }, t('historyClose')))),
                          h(QualityResultView, { qJob: viewedHistory, running: false, onRetry: null, busy: true }))
                      : renderRun(false))
                : null,
            activeTab === 'detect' ? h(React.Fragment, null,
              h('div', { className: 'dfp-card dfp-help' },
                h('details', { className: 'dfp-how' },
                  h('summary', null, t('usageTitle')),
                  h('ul', { className: 'dfp-usage-list' },
                    h('li', null, t('usagePanel')),
                    h('li', null, t('usageChat'))),
                  h('div', { className: 'dfp-chat-example' },
                    h('code', null, t('chatExample')),
                    h('button', { className: 'dfp-btn dfp-btn-sm', onClick: copyChatPrompt }, copied ? t('copied') : t('copy')))),
                h('details', { className: 'dfp-how' },
                  h('summary', null, t('howTitle')),
                  h('ul', { className: 'dfp-usage-list' },
                    h('li', null, t('how1')),
                    h('li', null, t('how2')),
                    h('li', null, t('how3'))))),
              h('p', { className: 'dfp-note' }, t('closedSet')),
              // 前两条 notes（闭集、成本）已在页面上方说明，这里只保留本次检测特有的提示。
              (displayJob?.notes ?? []).slice(2).map((note, index) => h('p', { className: 'dfp-note', key: index }, note))) : null)))
      }

      return { Icon, Panel }
    }

    function apply(ctx) {
      const locale = ctx.get('locale')
      const layout = ctx.get('layout')
      const { Icon, Panel } = createApp(React, null, locale, layout)

      ctx.effect(() => {
        const disposers = []
        try {
          disposers.push(ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
            name: 'sidebar.panellist',
            id: PANEL_ID,
            order: 40,
            label: () => translate(locale, 'tabLabel'),
          }, Icon)))
        } catch (error) { console.error('[dsh-llm-detector] sidebar entry failed', error) }
        try {
          disposers.push(ctx.slots.inject('main', () => ctx.slots.register({
            name: 'main',
            key: PANEL_ID,
          }, Panel)))
        } catch (error) { console.error('[dsh-llm-detector] main panel failed', error) }
        return () => { for (const dispose of disposers.splice(0)) dispose() }
      }, 'dsh-llm-detector: panel')
    }

    module.exports = { apply, inject: ['slots'], name: 'dsh-llm-detector' }
    // 仅在 Node 离线测试显式设置该环境变量时暴露纯函数，浏览器侧导出面不变。
    if (typeof process !== 'undefined' && process.env?.DSH_LLM_DETECTOR_TEST_EXPORTS === '1') {
      module.exports.__test = { DICTS, translateWith, longCalibrationKind, describeLongCalibration }
    }
    return module.exports
  },
})
