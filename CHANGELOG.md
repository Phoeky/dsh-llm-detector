# Changelog

本项目的所有重要变更记录在此。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [1.7.2] - 2026-12-31

### 修复（7330657 六项 + 复审返修）

- **P1 校准输入不是原始频率**：`lib/longctx.js` 的 `calibrateNull(shortBatch, longBatch, { permutations, seed })` 改为在**原始 355 桶计数空间**做同长度同空间蒙特卡洛置换检验：把两侧**批内去重后**的有效数字合并重排，再按两侧实际有效数字总数切开；`B=999`（不是精确枚举），单侧 `p = (1 + #{H* ≥ H_obs}) / (B + 1)`，判定线 `p ≤ α = 0.025`。参考库的排名特征不再参与校准，也删除了把它平方当频率的做法；零分布的 `median` / `p95` 只用于展示，不是判定线。CLI 合成实测（仅假流，不是真实模型）：`p` 的蒙特卡洛标准误差量级约 `sqrt(p(1-p)/B)`。
- **P1 首选变化绕过校准**：首选候选不同只写 `candidateChanged` / `hints` / `notes` 作提示，不进入 `flags`、不触发 `length-drift`，也不阻止 `stable`；没有可用校准、任一侧有效数字缺失或候选缺失时一律 `undetermined`（`hellinger=null`、无 flags），不再拿固定绝对值判漂移。
- **P1 有效样本量失配**：`lib/runner.js` 把两侧原始 `samples`（长批带 `chars`）传给 `evaluateLongContext`，校准只用 `summarizeBatch` 过滤后得到的有效样本与真实数字总量（例如请求 2 对 3、短侧一条失败时 pooled 为 600/900，而不是 k×每条期望数）；`k` 与请求条数不参与校准。
- **P2 周期/低多样性/恒定样本污染**：`summarizeBatch` 逐条剔除 `shortPeriod=1`（含 ≥90% 位置相同的近恒定）、短周期 `period ≥ 2`、低多样性（不同取值 < 20）的输出，并把数量记入 `excludedDegenerate`；恒定混入不再被批中位数掩盖。批内按解析后的有序数字序列去重（含「完整短序列是另一条长回答的完整前缀」的截断副本，只保留最长的一条；共享前缀后分叉的两条都保留），`excludedDuplicates` 计数与数字、计数、用量同步；**不跨批去重**。去重与门控后任一侧不足 2 条 → `undetermined`。
- **P2 错误轮重建重复**：`rebuildLongContext(job, failure)` 按 `linkRound` 建槽位，同轮已有 `complete`/`error` 时合并为唯一一条 `status='error'`，错误说明去重且幂等；取消保留已完成批次、不伪造 error 轮，被取消批次的样本标为 `cancelled` 并可单独重试。
- **P2 仅长批费用说明错误**：`notesFor`、工具 `llm_fingerprint` 的 descriptions、客户端中英文费用说明统一为默认每批 3 条时 **short 3 次 / long 3 次 / pair 6 次**，写明只有 `pair` 翻倍。
- **P2 关闭回复裁剪加固**：`redactLongContext(…, includeReplies=false)` 同时裁掉 `numbers`、`counts`、`lastDigits`（保留 `numbersCount`），显式开启才返回完整序列。
- **P3 中英文校准解读与判据一致**：`client.js` 新增 `longCalibrationKind` / `describeLongCalibration`。新记录（`calibrationStatus='permutation-null'`）明确写「同长度同空间蒙特卡洛置换零分布、999 次重排、p=… ≤/> α=0.025 → 越过/未越过显著性阈值」，零分布 p95 标为「仅展示，不是判定线」；`p=α` 判越过，与 `lib/longctx.js` 的 `pValue <= alpha` 一致；缺 p/α 时只展示不判读。历史记录（`reference-null` 或未标方法）保留旧的参考库同长度 null / p95 口径并注明仅供参考，不与新口径混称。`lib/runner.js` 的 `longContextNotes` 同步改写为置换检验说明并引用 `DRIFT_THRESHOLDS`（999 次、α=0.025）而不是硬编码。

### 变更

- `lib/longctx.js` 文档与注释明确：同分布置换零分布对「独立抽样、可交换」的假设敏感；同一回答内部或不同回答之间可能存在序列相关、近重复、受题面长度影响，批内复制已在 `summarizeBatch` 去重但不代表所有近重复都被识别；有限次 B 次重排给出的是蒙特卡洛近似 p 值，不是精确检验，不能当作线上误报率。
- `scripts/longctx-test.mjs` 扩展到 45 例：同空间置换契约、无校准/旧形状不判、候选变化仅提示、短周期/低多样性/恒定逐条排除、批内完全相同与完整前缀截断副本去重、不同分隔符/前缀的同一序列判重、不跨批去重、去重后不足 2 条不判、强/轻漂移检出、真实 `analyze()` + 冻结 `detector.bin` 的 `results` 契约、种子 97 与留出种子的同源误报率与检出率（合成数据）。
- `scripts/longctx-runner-test.mjs` 扩到 16 项：两侧原始样本与真实数字量、重试后内存/历史/磁盘同步（`short_batch 1→2`）、取消后历史与取消后长批重试 `0→1→2`、多轮按 `linkRound` 独立配对、错误轮唯一、默认裁剪、3/3/6 说明、旧/新校准中英文解读、浏览器无 `process` 沙箱加载；mock 流改为每条回答用独立确定种子（`shiftLong` 长批每条独立种子且取值上界 220 的强漂移正例），并新增「长批返回同一条固定序列副本 → 去重后只剩 1 条 → `undetermined`」负例。
- `scripts/longctx-e2e.mjs` 默认版本改为从仓库 `package.json` 读取，新增默认关闭回复时快照与历史均不含 `numbers`/`counts`/`lastDigits` 的断言。

## [1.7.1] - 2026-12-31

### 修复（评审整改）

- **P1 候选字段错配**：`compareBatches` 的 `candidateNames()` 改读 `analyze()` 真实返回的 `results` 字段（此前读 `ranking`/`candidates`，稳定分支不可达）；补真实分析器契约测试。
- **P1 固定阈值把抽样波动当漂移**：`hellinger`/`lastDigit`/`lagOne` 不再套固定绝对值；新增 `calibrateNull(artifact, k)` 用参考库同模型同长度参考回答随机拆分出「同分布」基线（中位数 / p95），实测参考库 k=3 的 Hellinger 中位约 0.42、p95 约 0.51、合成同分布约 0.33，说明 0.12 阈值必误报。没有可用校准基线时只展示距离、不判漂移（`calibrationStatus='unavailable'`）。
- **P1 退化序列仍判漂移**：`summarizeBatch` 先按有效数字数（≥80 或 55%）过滤截断/无数字样本，再用与 `analyze()` 同一套序列检查（`sequenceModelLike`）标记 `modelLike`；恒定值或程序生成的退化序列直接判 `undetermined`，不再进入漂移判定。
- **P2-1 重试后对照与历史保留旧数值**：`runner.js` 抽出 `rebuildLongContext(job)`，重试样本重算单批后按 `linkRound` 重建并替换对应条目，再保存快照，`short_batch.samples` 等不再停留在重试前数值。
- **P2-2 `include_replies=false` 仍返回完整数字序列**：`long_context` 在默认（关闭回复）下经 `redactLongContext` 去掉 `numbers`（保留 `numbersCount`），显式开启才返回序列。
- **P2-3 异常收尾把不同轮短长批配在一起**：异常路径改用按 `linkRound` 分组重建，失败轮次条目写 `status='error'` 而不是逆序查找配错。
- **P2-4 工具说明低报调用次数**：`llm_fingerprint` 的 `rounds` / `samples_per_round` / 总说明改为按模式给出（`pair` 每轮 2 倍调用），并更新 `notesFor` 的调用次数提示。
- **P3 结果卡把批次序号当轮号**：`RoundView` 标题改用 `link_round` + 批次名（第 1 轮 · 短批 / 第 1 轮 · 长批）。

### 测试

- `scripts/longctx-test.mjs` 扩到 24 例：真实 `results` 字段契约、无校准只展示不判漂移、同长度校准 p95 越线、退化序列、截断/无数字样本排除、真实参考库 84 组校准基线量级、真实 `analyze()` 契约（相同回复 → stable）。
- `scripts/longctx-runner-test.mjs` 扩到 9 例：重试后条目重建（short_batch 1→2）、多轮每轮独立配对、默认不返回数字序列、显式开启才返回。

## [1.7.0] - 2026-12-31

### 新增

- **长对话 / 长上下文检测（`lib/longctx.js`、`lib/runner.js`、`lib/history.js`、`client.js`、`index.js`）**：
  - 同一套指纹题在 `short`（上游原版，无背景）之外，新增 `long`（仅长批）与 `pair`（短批 + 长批对照）两种模式；短批与长批共用同一组题面，只有背景长度一个变量。
  - 合成中性背景档位 **2000 / 8000 / 32000 字符**，固定种子可复现；背景文本不含任何阿拉伯数字（避免污染数字指纹解析），衔接语也不含数字；`chars=0` 时提示词与上游逐字节一致。
  - 比对判据：Hellinger 距离、末位数字全变差、一阶自相关变化、首选候选是否相同；结论严格三态 `stable`（分布接近）/ `length-drift`（长度相关漂移）/ `undetermined`（无法判定）。结果对象刻意不含 probability / accuracy / confidence 任何字段。
  - 参考库是无背景短题采集的：长上下文模式只做**同一渠道自比对**，不输出跨模型的长上下文候选排名；长批排名仅作参考，结论只作长度相关线索、不构成换模证据。
  - 工具 `llm_fingerprint` 的 `detect` 新增参数 `mode`（`short` / `long` / `pair`）、`long_chars`、`long_seed`；输出新增 `mode`、`long_chars`、`long_context`（JSON 字符串承载）与逐轮 `batch` / `chars` / `link_round`。
  - 侧边栏检测页新增「检测模式」与「长上下文档位」选择器，结果区新增长上下文比对卡（短批/长批样本数、Hellinger 距离、末位全变差、自相关变化、首选一致、判定标签与免责提示）；检测历史记录档位并在列表展示。

### 测试

- 新增 `scripts/longctx-test.mjs`（17 例：背景长度精确、无数字、种子可复现、chars=0 逐字节不变、批次汇总、Hellinger、末位分布、三态判定、结果不含概率字段）。
- 新增 `scripts/longctx-runner-test.mjs`（6 例：参数校验、short 不包装、long 只跑长批、pair 共用题面、位移种子判 length-drift、非法档位发请求前被拒）。
- 全部离线回归（routes / history / retry / throughput / data-reload / bank-sync / mmd / longctx × 2）通过；`node --check` 全过。

## [1.6.0] - 2026-12-25

### 新增

- **「比对体检」页签与 `llm_quality_check` 工具（`lib/quality-probes.js`、`lib/quality-runner.js`、`lib/mmd.js`、`lib/routes.js`、`index.js`、`client.js`）**：
  - 侧边栏改为四段式页签（检测 / 检测历史 / 模型指纹库 / 比对体检），新页签默认带红点角标，首次点击后消除并持久化。
  - 纯双渠道 A/B 对比模式：高亮框出基准渠道栏并支持一键互换待测/基准渠道。
  - 动态随机参数硬核探针集（`quick` 3 / `standard` 8 / `deep` 11），覆盖状态追踪（VM / 代码 / 字符串 / 逻辑约束）、严格 JSON 与词法约束、14 工具并行与拒调、拟真长文多跳/覆写 NIAH、循环复读检测。
  - 无 `logprobs` 分布检验：新增 `T=0` 贪心轨迹分叉与 `T=1.0` MMD 500 次分层置换检验；支持 `maxVisibleChars` 提前截断、双侧交错调度与纯思考耗尽输出上限时自动直答提示重试。
  - 综合评价改为调用基准模型生成中文 AI 解读，失败或不可用时自动回退至规则解读。
  - 严格按探针 ID 配对计分与最低配对覆盖率门控，杜绝单侧失败扭曲 A/B 分差或证据不足误判“高度一致”；工具输出与面板明确区分独立评分与配对评分（新增 `paired_target_score`、`paired_reference_score`、`paired_probes`、`unpaired_probes`）。
  - 温度参数处理透明化：开启 `reasoningEffort` 时仍显式发送 `temperature`；按 `(side, temperature)` 细粒度缓存拒绝状态，避免 `T=0` 被拒跳过可用的 `T=1` 采样；从全部请求统一聚合能力、Greedy、MMD 三类温度回退状态并透出至解读、面板与工具输出（新增 `temperature_fallback`、`temperature_fallback_scopes`）。
- **数字指纹零成本 OOD 漂移信号（`lib/detector.js`、`lib/runner.js`、`index.js`、`client.js`）**：在指纹检测轮次结果中输出相对参考中心距离的 `shift_ratio` 与 `p95` 漂移等级，辅助发现分布异常偏移。

### 变更

- `lib/history.js` 与检测历史页签支持区分并筛选「指纹检测」与「比对体检」记录，支持展开回看体检快照。
- 同步更新 `README.md`、`README.en.md`、`docs/DETAIL.md` 与 `locale/*.json`，补充比对体检使用说明与黑盒边界说明。

### 测试

- 新增 `scripts/mmd-test.mjs` 与 `scripts/quality-test.mjs`（覆盖配对计分门控、双口径展示对称、结论证据分级、按 `(side, temperature)` 细粒度缓存及仅能力模式温度回退汇总）；全部 11 项离线回归与 DSH 工具 Schema 子集校验通过。

## [1.5.1] - 2026-12-21

### 变更

- **面板 UI 优化（`client.js`）**：
  - 检测页结果紧跟表单，“两种使用方式 / 如何解读结果”合并为一张可折叠说明卡并移到结果下方。
  - 结果卡重做：被测对象 + 最像模型 + 置信度条 + 指标格（候选命中、可评分轮次、平均输出速率，速率口径改为 ⓘ 悬浮提示）；检测中显示总进度条与实时指示点。
  - 样本卡改为状态徽标 + 采样进度条 + 数量/速率一行；失败样本红框、进行中样本品牌色边框。
  - 候选排名加名次徽标，第一名高亮，其余进度条弱化。
  - 表单底部合并参考库状态（状态点）与“更新指纹库”链接按钮，主操作区只保留开始/取消。
  - 窄屏下轮数与并发并排；下拉框统一自定义箭头；三段式页签激活态改为品牌浅底高亮。
  - 模型指纹库改为自适应网格并显示各系列数量；历史记录去掉顶部色条，删除按钮常态弱化、悬停/聚焦高亮（触屏设备始终清晰可见）。
  - 轮次头部信息合并为单行，“序列检查”折叠区采用统一箭头与标签化指标展示。
  - GitHub 入口改为低调描边胶囊，避免与“开始检测”主按钮抢视觉焦点。

## [1.5.0] - 2026-12-21

### 新增

- **指纹库与上游完全一致（`lib/bank-sync.js`、`scripts/build-data.mjs`、`data/`）**：内置参考库更新到上游 [lm-detector](https://github.com/Ikaleio/lm-detector) 2026-12-18 构建版，共 **84 个模型、4069 条参考样本**：新增 Gemini Helium（144 条），GPT-6 系列合并/更新参考批次（`gpt-6-astra/6.1-sol`、`gpt-6.2-sol`、`gpt-6.2-astra`、`gpt-6.3-astra`）。内置 `data/detector.bin` 原样复制上游冻结检测器（SHA-256 `fcb574e118f6ed1a5d60594284125d9fa9c69ff1dc286b7b94fd7bf162646fd2`），`data/models.json` 与上游 `bundle.json` 模型清单逐项一致。移除本地保留身份机制：在线同步同样只写入校验通过的上游原始字节与清单，并清理旧版遗留的 `retained.json`；上游移除的 openPangu 2.0 Pro / Flash 不再保留。`scripts/build-data.mjs` 改为校验并复制上游发布文件。
- **检测历史独立页签（`client.js`）**：顶部改为 **检测 / 检测历史 / 模型指纹库** 三段式页签，历史页签带记录数徽标；切换到历史页签时自动刷新；点击条目在列表下方展开只读快照并滚动到位；“填入表单”回填参数后自动切回检测页。检测页只保留检测表单、说明与结果。

### 变更

- **GitHub 入口文案与样式**：中文改为“**去 GitHub 点 ⭐**”，英文改为 “Star on GitHub ⭐”，呈现为品牌色胶囊按钮。
- **界面美化（`client.js`）**：渐变头部与指纹徽标、分段式页签与计数徽标、统一高度的表单控件与焦点光环、主按钮/次按钮的悬停与按压反馈、圆角卡片与轻阴影、候选进度条与置信度胶囊、历史列表项悬停/选中态与彩色状态标签、指纹库分组卡片、自定义滚动条、窄屏适配与 `prefers-reduced-motion` 支持；全部沿用 DSH 主题变量，明暗主题通用。
- 移除不再使用的 `lib/bank-merge.js`、`scripts/retain.mjs` 与 `data/retained.json`；`package.json` 发布文件列表同步去掉 `data/retained.json`。

### 测试

- 更新 `scripts/bank-sync-test.mjs`：断言同步写入的检测器与上游发布字节完全一致、模型清单逐项一致、旧版 `retained.json` 被清理、校验失败不落盘、旧版本不降级。
- 使用本地 Chromium 验证页 + 模拟接口验证中/英文、明/暗主题与窄屏下的三页签切换、历史详情展开、填入表单回跳与指纹库渲染，无控制台错误；离线回归脚本全部通过。

## [1.4.1] - 2026-12-15

### 变更与修复

- **模型下拉框优先显示自定义名称（`client.js`、`lib/runner.js`）**：模型选择器在 DSH 配置了自定义模型名称 `name` 且与原始模型 ID 不同时，优先显示为 `自定义名称 (原始 ID)`（与渠道选择器风格一致），并在悬停提示中显示完整标签；未配置自定义名称或名称与 ID 相同时仍显示原始 ID。后端模型列表对缺省或空白的 `name` 自动回退为模型 ID。（[#1](https://github.com/Phoeky/dsh-llm-detector/issues/1)）

### 测试

- `scripts/routes-test.mjs` 增加模型列表自定义名称保留与空白/缺省回退断言；全部离线回归重跑通过。

## [1.4.0] - 2026-12-15

### 新增

- **从上游更新指纹库（`lib/bank-sync.js`、`lib/routes.js`、`client.js`）**：检测页“开始检测”按钮右侧新增“更新指纹库”按钮，模型指纹库页签也有“从上游更新指纹库”按钮，调用新增的认证路由 `POST /api/llm-detector/bank/update` 在线同步上游 [lm-detector](https://github.com/Ikaleio/lm-detector) 参考库。先请求 `https://lm.ikale.io/data/` 的 `bundle.json`，失败时回退国内镜像 `https://cdn.jsdmirror.com/npm/lmfpd-data@latest/`；按清单下载 zstd 分块的冻结检测器，校验分块大小、解压后的 SHA-256 与“模型清单 ↔ 检测器”绑定后才写入。上游版本不高于本地时不降级，任何下载或校验失败都保留原参考库。
- **无需发版即可换库（`lib/data.js`）**：同步结果写入 `<DSH_HOME>/llm-detector/bank/`（`detector.bin`、`models.json`、`retained.json`、`meta.json`），加载时优先使用同步目录并沿用文件元信息热重载，无需重启 DSH；指纹库页显示来源（内置 / 同步时间）。
- **保留身份随同步延续（`lib/bank-merge.js`）**：把旧检测器中上游已移除的身份先归档进 `retained.json`，再合并回新检测器，此前能识别的模型继续参与排名；`scripts/build-data.mjs` 与 `scripts/retain.mjs` 改为共用同一份合并/归档实现。
- **同步出站代理（`lib/proxy.js`）**：同步等插件自身的请求默认走系统代理（如已设置），没有系统代理或处于手动代理模式时按配置处理；不改变模型请求所用的全局代理状态。

### 测试

- 新增 `scripts/bank-sync-test.mjs`：用本地 HTTP 服务模拟上游分块数据包，覆盖下载校验、保留身份归档与合并、热加载、已是最新判断、SHA-256 失败不落盘与旧版本不降级。
- `scripts/routes-test.mjs` 增加 `/bank/update` 路由注册与鉴权断言；全部离线回归（`smoke`、`retry-test`、`retry-live-test`、`history-test`、`routes-test`、`data-reload-test`、`throughput-test`、`bank-sync-test`）重跑通过。

## [1.3.5] - 2026-12-14

### 数据

- **保留上游已退役的身份**：上游 2026-12-14 库移除了 **openPangu 2.0 Pro / Flash**（各 36 条参考样本）。本插件不跟随移除，两条身份继续作为闭集候选，参考库为 **85 个模型、3,637 条样本**。
- 新增 `scripts/retain.mjs` 与 `data/retained.json`：把上游移除的身份（参考向量、模型中心、Hellinger 质心、环境质心与元数据）存档；`scripts/build-data.mjs` 构建时按模型索引追加回冻结检测器，同步扩展 `model_ids`、`response_counts`、`model_order`、`hellinger.centroids`、`ordered_blocks.centroids`、`environment_centroids` 与置信度绑定。
- 同时同步上游 2026-12-14 新增的 **DeepSeek V4.1 Flash 1214**，检测器与校准参数（τ ≈ 5.202）保持上游最新。

### 说明

- 保留身份来自 2026-12-11 的冻结检测器，与新版参数存在约 0.4% 的数值漂移，属近似回填。
- 保留盘古会让部分千问样本的首选偏向盘古（上游实测：移除前 `qwen3.8-omni-flash` 第 2 组、`qwen3.8-flash` 第 2 组的首选为盘古）。需要完全跟随上游判定时，可临时使用不含保留身份的上游原库。

### 测试

- 参考库换版后重跑全部离线回归（`smoke`、`retry-test`、`retry-live-test`、`history-test`、`routes-test`、`data-reload-test`）。

## [1.3.4] - 2026-12-14

### 数据

- 同步上游 [lm-detector](https://github.com/Ikaleio/lm-detector) 2026-12-14 参考库：新增 **DeepSeek V4.1 Flash 1214**（`deepseek-v4.1-flash-1214`）的 36 条参考样本；上游同时**退役 openPangu 2.0 Pro / Flash** 两条身份，移除其 72 条样本与模型页例外。
- 参考库现含 **83 个模型、3,565 条样本**（上一版 84 个模型、3,601 条样本），冻结检测器与校准参数（τ ≈ 5.202）一并更新。退役的 openPangu 两个身份不再作为闭集候选出现，相关渠道会落到最相近的其余模型。

### 测试

- 参考库换版后重跑全部离线回归（`smoke`、`retry-test`、`retry-live-test`、`history-test`、`routes-test`、`data-reload-test`）。

## [1.3.3] - 2026-12-12

### 变更与修复

- **渠道选择器隐藏无模型渠道（`lib/runner.js`、`client.js`）**：左侧边栏检测页的渠道下拉框只列出**带模型的渠道**。打开面板时并行读取每个 provider 的模型目录，目录为空或读取失败的渠道不再出现，避免选进去才发现「该渠道没有可用模型」。单个渠道的目录探测带 3 秒超时并按「无模型」处理，一个卡住的适配器不会拖慢整个面板；显式点名这类渠道（对话工具、历史回看）时仍照原样返回，便于排查。
- 渠道列表为空时的提示改写为「当前没有带模型的可用渠道（无模型的渠道不会列出）」。
- 工具 `llm_fingerprint` 的说明与 README、插件详情文档同步这一行为。

### 测试

- `scripts/routes-test.mjs` 增加用例：模型目录为空、读取失败的渠道不出现在 `/bootstrap` 的渠道列表里，显式点名时仍按原样回答。

## [1.3.2] - 2026-12-12

### 数据

- 同步上游 [lm-detector](https://github.com/Ikaleio/lm-detector) 2026-12-11 参考库，新增 **gpt-6.3-astra** 的 36 条参考样本。参考库现含 **84 个模型、3,601 条样本**，冻结检测器与校准参数（τ ≈ 5.168）同步更新。

## [1.3.1] - 2026-12-11

### 修复

- **截断样本速率偏高（`lib/detect.js`）**：宽限窗口内收到的 usage 包含截断后继续生成的 token，原先耗时却停在收满时刻，导致速率偏高。现在拿到 usage 时耗时算到 usage 到达的时刻。
- **失败样本不再计入汇总速率（`lib/runner.js`）**：轮次与整次检测的加权速率只统计成功完成或截断的样本。
- **可关闭宽限窗口**：`sampleOnce` 新增 `usageGraceMs` 参数（默认 1000），设为 0 时收满即取消，不额外生成与计费，但这条样本拿不到速率。
- 结果卡片代码缩进整理（`client.js`）。

### 测试

- `scripts/throughput-test.mjs` 增加截断耗时口径、`usageGraceMs: 0` 与失败样本不计入汇总的用例。

## [1.3.0] - 2026-12-11

### 新增

- **被测对象（`client.js`）**：结果卡片顶部固定显示本次检测的「被测对象：渠道 / 模型」，运行中、完成、取消与历史回看都显示；历史列表每行同样标明渠道与模型。
- **输出速率 tok/s（`lib/detect.js`、`lib/runner.js`、`client.js`）**：每条样本、每一轮与整次检测都显示输出速率，并在界面上说明口径——渠道报告的输出 token 数 ÷ 本地 `llm.stream` 请求总耗时（含等待与流式传输），不是纯生成速度。轮次与整次检测按「输出 token 之和 ÷ 耗时之和」加权汇总，只计入有速率数据的样本；缺用量显示「不可用」、采样中显示「—」，不做估算。历史记录与对话工具的返回结构同步带上速率字段。
- **模型指纹库页签（`client.js`、`lib/routes.js`）**：新增「检测 / 模型指纹库」切换。指纹库页按系列分组列出参考库的全部模型与各自的参考回答数，支持按名称、ID、系列搜索，顶部显示当前显示数 / 总数、参考回答总数与构建时间（本地时间），并提供加载、刷新、出错重试与空结果提示。新增只读接口 `GET /api/llm-detector/bank`，只返回公开清单字段（id、display_name、family、family_name、response_count），不解码冻结检测器。

### 修复

- **截断样本丢失用量报告（`lib/detect.js`）**：样本收满要求的整数后原先立刻 abort，紧随其后的 usage 报告会被一起丢掉，速率就永远拿不到。现在收满后留 1 秒宽限窗口接住 usage / finish，耗时以收满时刻为准；渠道始终不上报用量时照常采用该样本并显示「不可用」。
- **零输出用量不再显示为 0.00 tok/s**：汇总与单条样本都要求 `outputTokens > 0` 才计算速率。
- **工具输出 schema 兼容性（`index.js`）**：可空字段原先写成 `type` 数组，DSH 的 JSON Schema 子集不接受，会导致插件在 Host 端加载失败、面板接口返回 404；已改为 `oneOf`，并在 `scripts/routes-test.mjs` 中加入同类断言防止回归。
- **单样本重试期间汇总速率不再跳变（`client.js`）**：重试进行中整次检测的速率显示为待定，重试落地后再更新。

### 测试

- 新增离线吞吐量回归 `scripts/throughput-test.mjs`（截断后接住 usage、无用量时不阻塞、零输出用量、旧记录兼容与加权汇总）。
- `scripts/data-reload-test.mjs` 增加指纹库只读清单的加载与缓存用例；`scripts/routes-test.mjs` 增加 `/bank` 路由、返回字段与工具 schema 子集断言。

## [1.2.4] - 2026-12-10

### 变更

- 同步 [Dubias 2026-12-08 参考库](https://github.com/Ikaleio/dubias/pull/61)，新增 **Muse Ember 1.1**（`muse-ember-1.1`）的 36 条参考样本。参考库现含 **83 个模型、3,565 条样本**，冻结检测器与校准参数（τ ≈ 5.070）同步更新。

## [1.2.3] - 2026-12-07

### 变更与修复

- 同步 [Dubias 2026-12-05 参考库](https://github.com/Ikaleio/dubias/pull/58)，新增 **Qwen4 35B A3B**（`qwen4-35b-a3b`）的 36 条参考样本。参考库现含 **82 个模型、3,529 条样本**，冻结检测器与校准参数（τ ≈ 5.056）同步更新。
- 参考库文件更新后自动重新加载，检测面板重新打开时刷新参考库信息。

## [1.2.2] - 2026-12-04

### 变更与修复

- **同步上游评分口径修复（`lib/fingerprint.js`、`lib/detector.js`）**：新增 `requestedNumbers`，序列检查与排名评分统一只取每条回答的前 `expected_count` 个有效整数（诊断仍保留模型实际写出的总数），与上游新参考库的截断入库口径对齐，消除超长回答导致的位置/顺序特征错位。
- **参考库同步至上游 `2026-12-03` 构建**：新增 **Step 5**（`step-5`）、**Amazon Ergo 1.0**（`ergo-1.0`）、**MiniMax M4**（`minimax-m4`），并为 **Claude Opus 5 / Sonnet 5** 与 **Gemini 4** 四款模型大幅扩充多路由参考样本；模型数 78 → **81**，参考样本 2,884 → **3,493**，检测器与校准参数（τ ≈ 5.049）一并更新。
- 扩展离线冒烟测试 `scripts/smoke.mjs`，覆盖超长回答截断评分一致性校验。

## [1.2.1] - 2026-11-30

### 变更

- 参考库同步至上游 `2026-11-29` 构建：新增 **Qwen4-Max**、**SWE-2.1**，模型数 76 → **78**，
  参考样本 2812 → **2884**，检测器与校准参数一并更新。
- 未改动算法、解码格式、路由与界面代码；离线回归（评分、序列检查、两种重试）全部通过。

## [1.2.0] - 2026-11-26

### 新增

- **检测历史持久化存储（`lib/history.js`）**：每次检测结束（完成 / 取消 / 失败）自动保存完整快照至本地 `<DSH_HOME>/llm-detector/history.json`（默认保留最近 100 条），支持跨重启留存、串行原子落盘与损坏文件自动降级。
- **侧边栏历史记录面板（`client.js`）**：顶部操作栏新增“历史”快捷入口，底部新增检测历史卡片，支持关键词筛选、手动刷新、单条删除、带二次确认的清空历史、点击回看完整轮次/序列检查/原始问答（不影响后台正在运行的实时检测），以及一键“填入表单”复用历史参数重测。
- **对话工具历史查询（`index.js`、`lib/runner.js`）**：`llm_fingerprint` 新增 `action: "history"`（支持可选 `provider` 与 `limit`），并区分记录来源（面板 / 对话）；单样本重试完成后同步更新对应历史记录中的重算结果。
- **认证历史 HTTP 路由（`lib/routes.js`）**：在 `ctx.connection.fetch.register` 认证通道下新增 `GET /api/llm-detector/history`、`GET /api/llm-detector/history/item`、`POST /api/llm-detector/history/delete` 与 `POST /api/llm-detector/history/clear`，并在 `/api/llm-detector/bootstrap` 附带初始历史摘要。

### 测试与文档

- 新增离线历史记录测试 `scripts/history-test.mjs`，并扩展 `scripts/routes-test.mjs` 覆盖全部 14 条认证路由与写操作鉴权。
- 同步更新中英文 README 中的特性、使用说明、`llm_fingerprint` 工具文档、限制说明与目录结构。

## [1.1.2] - 2026-11-25

### 安全与修复

- 将全部 `/api/llm-detector/*` HTTP 路由从 `ctx.webServer.register` 迁移至 DSH 的 `ctx.connection.fetch.register` 认证通道，在 0.2.2 及以下与 0.2.3+ 宿主中均自动受 Host / Origin / `Sec-Fetch-Site` 与浏览器会话 Cookie 校验保护，并明确限定 GET / POST 方法。
- `index.js` 改为按需注入 `connection` 服务（纯 headless 场景仍正常提供 `llm_fingerprint` 工具）。
- `client.js` 发起同源请求时显式携带 `credentials: 'same-origin'`；写操作令牌比对改用 `timingSafeEqual`。

### 测试与文档

- 新增离线路由与鉴权测试 `scripts/routes-test.mjs`。
- 更新 `scripts/ui-flow.mjs` 以支持通过 `DSH_COOKIE` 或 `DSH_CONNECT_TOKEN` 携带已认证会话。
- 同步更新中英文 README 中的扩展点说明与开发命令。

## [1.1.1] - 2026-11-24

### 修复

- **本轮采样期间即可重试失败样本**：不再要求整轮结束；重试会在本轮评分前完成，避免漏掉新证据。
- 修复重试样本在评分时文本为空、被误判为无效的问题（评分等待重试落地）。

### 变更

- 界面移除“出站网络”折叠卡（`lib/proxy.js` 与 `/api/llm-detector/proxy/*` 能力保留）。
- 新增英文 README（`README.en.md`），中英文档互链。

## [1.1.0] - 2026-11-23

### 新增

- **出站代理**：默认直连，可选“系统代理”或“手动代理”（http/https/socks5），并提供“测试连接”。
  代理作用于 DSH 进程内所有出站模型请求，切换后立即生效，选择会保存供下次启动沿用。
- 面板顶部新增 **在 GitHub 上点个 ⭐** 跳转链接。

### 实现说明

- 通过 Host 进程内替换 `globalThis.fetch` 并附加同主版本 undici 的 `ProxyAgent` 实现代理，
  切回直连时恢复原始 `fetch`；不改动任何 provider 配置或凭据。

## [1.0.0] - 2026-11-23

首个稳定版，发布到 npm（[`dsh-llm-detector`](https://www.npmjs.com/package/dsh-llm-detector)）
并创建 GitHub Release。

### 新增

- 可通过插件页输入包名 `dsh-llm-detector` 安装，无需先克隆仓库。
- README 重写为 GitHub 风格：徽章、界面预览、安装/使用说明、原理摘要、鸣谢与许可证。
- 界面示意图（中性深色主题）与 `CHANGELOG.md`。

### 包含此前全部能力

- 左侧边栏检测面板：渠道/模型/轮数/并发/思考强度、实时进度、取消、失败样本单独重试。
- 对话里的 `llm_fingerprint` 工具（`list` / `detect`）。
- 76 模型冻结参考库，闭集排名与校准置信度。

## [0.2.3] - 2026-11-23

### 新增

- 面板可选**思考强度**：通过 `llm.resolveModelInfo` 读取模型支持的档位（low/high/max 等），
  新增 `/api/llm-detector/model` 路由；不支持的模型保持渠道默认。

### 变更

- “两种使用方式”与“如何解读结果”默认收起，点开查看。
- 表单调整为 5 列（渠道、模型、轮数、并发、思考强度）。

## [0.2.2] - 2026-11-23

### 变更

- 面板文案优化：副标题、成本与闭集提示更明确。
- 新增“两种使用方式”卡片（含可复制的对话指令）与“如何解读结果”说明。
- 去掉结果区与页面上方重复的提示。

## [0.2.1] - 2026-11-23

### 新增

- 失败或被取消的样本可**单独重试**：沿用原提示词重新采样，成功后重算该轮排名与置信度。
- 新增 `/api/llm-detector/retry` 路由与 `scripts/retry-test.mjs` 离线测试。

### 变更

- 默认并发改为 3，面板默认展示提示词与原始回答（工具仍默认不附带）。
- 修复已评分轮次中样本编号恒为 0 的问题。

## [0.2.0] - 2026-11-23

### 新增

- 左侧边栏入口与检测面板（React 客户端，注册 `sidebar.panellist` 与 `main`）。
- 同源 `/api/llm-detector/*` 路由，UI 与模型工具共用 `lib/runner.js`。
- 实时样本状态、取消、串行轮询、双语界面、主题 token 样式与无障碍标签。

### 变更

- 异常截断（如 `max-tokens`）只给排名，不按完整样本展示校准置信度。
- 无有效样本时不再伪造序列检查结果。

## [0.1.0] - 2026-11-23

### 新增

- 首个版本：`llm_fingerprint` 工具，移植 lm-detector 的数字指纹算法与 76 模型参考库。
- 经 `ctx.llm.stream` 采样，支持宽松截断、多轮检测与离线评分脚本。
