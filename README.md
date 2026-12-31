<div align="center">

<img src="icon.svg" alt="dsh-llm-detector icon" width="68" height="68" />

# dsh-llm-detector

**让 DeepSeek Harness 里注册的模型写一串“随机”整数，判断渠道背后最像参考库中的哪个模型。**

[![npm version](https://img.shields.io/npm/v/dsh-llm-detector?style=flat-square&logo=npm&color=4176e6)](https://www.npmjs.com/package/dsh-llm-detector)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-plugin-1f2937?style=flat-square)](#安装)
[![Reference Bank](https://img.shields.io/badge/reference%20bank-84%20models%20%C2%B7%204%2C069%20replies-16a34a?style=flat-square)](#数据与参考库)
[![Node](https://img.shields.io/badge/node-%5E22.19%20%7C%7C%20%3E%3D24-339933?style=flat-square&logo=node.js&logoColor=white)](#运行要求)
[![License: MIT](https://img.shields.io/badge/license-MIT-64748b?style=flat-square)](LICENSE)

**简体中文** · [English](README.en.md)

[界面预览](#界面预览) · [特性](#特性) · [安装](#安装) · [使用指南](#使用指南) · [检测原理](#检测原理) · [数据与参考库](#数据与参考库) · [开发](#开发)

</div>

---

语言模型写出的“随机数”并不均匀：每个模型偏好的数值、区间、末位数字与跳变模式都相对稳定。本插件让模型凭第一反应生成约 300 个 `1–355` 的整数，与冻结参考库比对，输出候选排名、校准置信度、序列检查与输出速率；遇到限流时可对失败样本单独重试，无需整轮重跑。

所有检测请求都经由 DeepSeek Harness 自身的 `llm` 服务发出，直接复用你当前 profile 已配置的 provider、认证与适配层——测的是**你实际在用的这条渠道**，不另存密钥或接口地址。

> [!NOTE]
> 核心数字指纹算法与参考库移植自 [Ikaleio/lm-detector](https://github.com/Ikaleio/lm-detector)（MIT），详情见 [鸣谢](#鸣谢) 与 [NOTICE](NOTICE)。

## 界面预览

> 截图支持跟随 GitHub 浅色 / 深色主题自动切换。

### 检测面板与结果

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/detect-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/detect-light.png" />
  <img src="docs/screenshots/detect-light.png" alt="模型指纹检测面板：表单、结果卡、轮次样本与候选排名" width="100%" />
</picture>

<details>
<summary><strong>展开查看更多页签：检测历史 &amp; 模型指纹库</strong></summary>

<br />

#### 检测历史

独立页签自动留存每次检测，支持关键词筛选、点击展开只读快照、一键回填参数重测与单条删除/清空：

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/history-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/history-light.png" />
  <img src="docs/screenshots/history-light.png" alt="检测历史页签：筛选、状态徽标、预测结果与删除" width="100%" />
</picture>

#### 模型指纹库

按模型系列自适应网格浏览全部参考模型与参考回答数，支持搜索及一键从上游在线同步：

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/bank-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/bank-light.png" />
  <img src="docs/screenshots/bank-light.png" alt="模型指纹库页签：按系列浏览、搜索与上游同步" width="100%" />
</picture>

</details>

## 特性

| 能力 | 说明 |
| --- | --- |
| 🧭 **四段式侧边栏面板** | **检测 / 检测历史 / 模型指纹库 / 比对体检** 分离，支持实时进度条、随时取消与失败样本单卡重试 |
| 🩺 **双渠道比对体检** | 仅保留 A/B 渠道对比（高亮基准渠道对照），含动态随机探针（状态追踪、严格 JSON/词法约束、Tool Calling、长文 NIAH、长输出复读机）、`T=0` 贪心轨迹分叉、无 `logprobs` 的 MMD 分布检验及由基准模型生成的中文 AI 解读（失败自动回退规则解读），配合 `llm_quality_check` 工具使用 |
| 🎯 **清晰的视觉层级** | 结果卡突出展示被测对象、最像模型、置信度条与三格核心指标（候选命中 / 可评分轮次 / 输出速率） |
| ⚡ **真实输出速率（tok/s）** | 单样本、单轮、整次检测均按渠道报告的 `outputTokens ÷ 总耗时` 计算，缺失用量时标为“不可用” |
| 🔄 **在线同步最新指纹库** | 一键从上游 `lm-detector`（失败自动回退国内镜像）下载并校验冻结检测器，热重载生效，无需发版 |
| 💬 **原生对话工具** | 在任意对话中直接说“检测当前模型的指纹”，助手会自动调用 `llm_fingerprint` 完成检测或查询历史 |
| 🎚️ **思考强度可选** | 自动读取模型支持的推理档位（如 `low` / `medium` / `high` / `max`），也可沿用模型默认 |
| 🕘 **本地持久化历史** | 自动落盘至 `<DSH_HOME>/llm-detector/history.json`（默认保留 100 条），支持回看、复用参数与清理 |
| 🔒 **零凭据留存** | 全程走 DSH `llm` 服务与认证路由，面板接口不返回 API Key 或 Base URL |
| 🧵 **长上下文检测** | 检测模式支持 `short` / `long` / `pair`，同一套题面套上 2000 / 8000 / 32000 字符合成中性背景做同渠道长短比对，结论三态（`stable` / `length-drift` / `undetermined`），只作长度相关线索 |

## 安装

### 方式一：在 DSH 插件页安装（推荐）

插件已发布至 npm，包名为 `dsh-llm-detector`：

1. 打开 DSH 的 **Plugins** 页面，点击 **Add plugin**；
2. 输入 `dsh-llm-detector`（如需固定版本可填 `dsh-llm-detector@1.5.1`）并确认；
3. 安装完成后，左侧边栏会出现 **模型指纹** 图标（若未立即显示，刷新页面或新建会话即可）。

也可以直接在对话里让助手代装：

```text
帮我安装 dsh-llm-detector 这个插件
```

<details>
<summary>其他安装方式（npm 检查 / 源码目录开发安装 / 版本升级）</summary>

#### 方式二：通过 npm 检查包内容

```bash
npm view dsh-llm-detector version   # 查看最新版本号
npm pack dsh-llm-detector           # 下载 tarball 并在本地检查内容
```

> [!IMPORTANT]
> DSH 插件以 profile 为单位安装。单纯执行 `npm install dsh-llm-detector` 只会将包下载到当前目录的 `node_modules`，不会注册到 DSH；请使用 **Plugins** 页面或让助手执行 `plugin_manager install_bundle`。

#### 方式三：从源码目录安装（开发用）

```bash
git clone https://github.com/Phoeky/dsh-llm-detector.git
cd dsh-llm-detector
```

随后在 DSH 的 **Plugins → Add plugin** 中选择该目录，或在对话里让助手调用 `plugin_manager` 的 `install_bundle` 并传入目录绝对路径。

#### 升级与重载

- **npm 安装**：在 **Plugins** 页面升级/重装，或再次安装指定版本（如 `dsh-llm-detector@1.5.1`）。
- **源码目录**：修改代码后，在 **Plugins** 页面将该插件**禁用再启用**，或重启 DSH 使改动生效。

</details>

### 运行要求

- Node.js `^22.19.0 || >=24.0.0`（Bun 亦可）
- DSH 至少已注册一个带模型的 provider（`ctx.llm.listProviders()` 非空）

## 使用指南

### 左侧边栏面板

点击左侧边栏的 **模型指纹** 图标打开插件面板：

1. **选择目标**：挑选已注册且包含模型的 **渠道** 与 **模型**，按需调整 **轮数**（1–3）、**并发**（默认 3）与 **思考强度**。
2. **开始检测**：点击 **开始检测**，顶部实时展示总进度条，下方 3 张样本卡实时更新状态（排队 / 请求中 / 生成中 / 完成 / 截断采用 / 失败）、整数数量与输出速率。
3. **单样本重试**：某条样本因限流或网络波动失败/取消时，**无需等待整轮结束**，直接点击该样本卡上的 **重试** 即可沿用原提示词补采并自动重算排名。
4. **查看结果**：结束后展示最像模型、校准置信度、前 5 候选排名、展开式 **序列检查**（`lag-1`、`|Δ|≤20`、`near` 与 Token 用量）。
5. **历史与指纹库**：顶部切换至 **检测历史** 可筛选、回看快照或一键 **填入表单** 重测；切换至 **模型指纹库** 可按系列检索参考模型或在线更新指纹库。

> [!TIP]
> 面板页签、表单、结果卡均支持深色模式与窄屏响应式布局，且会在页面底部提供可折叠的「两种使用方式」与「如何解读结果」速查卡片。

### 在对话中使用

在任意对话中直接向助手提问即可：

```text
用 llm_fingerprint 检测当前模型
```

或显式指定渠道、模型与轮数：

```text
检测 codearts 的 deepseek-v4.1-flash-1017 的指纹，跑两轮
```

### 模型工具 `llm_fingerprint`

工具提供三个动作：`list`、`detect`、`history`。

| 动作 | 参数 | 说明 |
| --- | --- | --- |
| `list` | `provider?` | 列出 DSH 已注册且带模型的渠道；传入 `provider` 时返回其模型列表 |
| `detect` | `provider?`, `model?`, `rounds?` (1–3), `samples_per_round?` (1–3), `parallel?` (1–3), `reasoning_effort?`, `include_replies?`, `mode?` (`short`/`long`/`pair`), `long_chars?` (2000/8000/32000), `long_seed?` | 执行指纹检测；省略 `provider`/`model` 时默认检测当前会话模型；`mode=pair` 时同一套题短批 + 长批各跑一遍并给出同渠道比对结论 |
| `history` | `provider?`, `limit?` (1–50, 默认 10) | 读取本地持久化的最近检测历史摘要 |

## 检测原理

```mermaid
flowchart LR
    A["5 语种挑战<br/>每轮 3 × ~300 整数"] --> B["多维特征提取<br/>频率 + 位置 + 序列"]
    B --> C["序列检查<br/>过滤规则化/非模型输出"]
    C --> D["闭集融合排名<br/>0.5·z(频率) + 0.5·z(位置)"]
    D --> E["温度 Softmax<br/>输出 Top-5 与校准置信度"]
```

1. **随机整数挑战**：让模型凭第一反应写出 292–332 个 `1–355` 的整数，禁止调用工具、写代码或采用等差/递增等规律模式；每轮 3 道题在中/英/日/韩/法 5 种语言与等价模板间独立随机抽取。
2. **多维特征**：提取 355 维数值分布（Hellinger 嵌入）、74 维位置/末位特征、102 维位置核特征与 220 维序列统计特征。
3. **序列检查**：综合 `lag-1` 自相关、相邻小步占比（`|Δ|≤20`）与近邻数对占比；仅当三项中位数同时越界时判定为“不像语言模型回答”并跳过排名。
4. **候选排名**：按 `s = 0.5·z(频率分数) + 0.5·z(位置/顺序判别)` 计算，频率分数融合前 128 整数的 LDA、最近 7 条参考样本平方距离及投影掉提示环境偏移后的类中心余弦相似度。
5. **校准置信度**：在参考库内经温度 Softmax 给出相对置信度；校准参数经离线 78 折环境留出验证后写入冻结检测器，未满足 3 条完整样本或出现异常截断时仅提供排名。

### 长上下文检测（`lib/longctx.js`）

同一套指纹题放到不同长度的上下文中再问一遍，看短批与长批是不是同一个分布：

- **模式**：`short`（默认，上游原版无背景）、`long`（仅长批）、`pair`（同一组题面短批 + 长批各跑一批）。
- **合成背景**：2000 / 8000 / 32000 字符三档，固定种子可复现；背景与衔接语**不含任何阿拉伯数字**（否则会被 `parseNumbers` 当成本次回答的指纹输入）；`chars=0` 时提示词与上游逐字节一致。
- **判据与三态结论**：Hellinger 距离、末位数字全变差、一阶自相关变化、首选候选是否相同；`stable`（未越过显著性阈值且首选候选一致）/ `length-drift`（长度相关漂移）/ `undetermined`（无法判定，样本不足、序列退化、首选缺失或没有可用校准）。**不套固定绝对值，也不再用参考库排名特征做同长度基线**：在同一 355 桶**原始计数空间**里，把短批与长批**实际有效**（批内去重后）的数字合并重排，共做 `B=999` 次蒙特卡洛置换，单侧 `p=(1+#{H*≥H_obs})/(B+1)`，只有 `p ≤ α=0.025` 才判越过显著性阈值（`calibrationStatus='permutation-null'`）；零分布的中位数与 p95 只用于展示，**不是判定线**。首选候选变化只作提示，不参与漂移判定。`summarizeBatch` 按有效数字数（≥80 或 55%）过滤截断样本，逐条排除恒定/短周期（含近周期）与低多样性（不同取值 < 20）输出，并按解析后的有序数字序列做批内去重（含被题面长度截成不同长度的同一条回答的完整前缀副本，只留最长一条）；任一侧去重/门控后不足 2 条则不判。没有可用校准时只展示距离、不判漂移。
- **蒙特卡洛近似与限制**：置换零分布只对「同分布下的独立抽样、交换统计量等价于合并样本上无放回重排」成立。同一回答内部以及批内复用并非独立（复用副本已在 `summarizeBatch` 按有序数字去重剔除，不计入数字总量），不同回答之间即便同源也可能存在序列相关、近重复或受题面影响，并非严格可交换；相同/前缀门控不是一般的近重复检测。有限次重排 `B=999` 给出的 p 值是蒙特卡洛近似（标准误差量级约 `sqrt(p(1-p)/B)`），**不是精确检验，也不代表线上误报率**。`p95` 是零分布的分位数描述，不用于判定。历史记录仍保留旧版参考库同长度 null（按 p95 判定）的字段，界面会与当前口径分开显示并注明仅供参考。
- **边界**：参考库的 4,069 条参考回答全部是无背景短题采集的，所以长上下文模式**只做同一渠道自比对**，不给出跨模型的长上下文候选排名；长批排名仅作参考，结论只是长度相关线索，**不构成身份认证，也不能单独作为换模证据**。长背景随每道题重复发送，输入 token 成倍增加，默认关闭。

完整数学公式与实现细节见 [docs/principle-and-implementation.md](docs/principle-and-implementation.md)。

## 数据与参考库

当前内置参考库对齐上游 `lm-detector` **2026-12-18** 构建版，包含 **84 个模型、4,069 条参考样本**，覆盖 Claude、Gemini、GPT、DeepSeek、Qwen、GLM、Kimi、Grok、MiniMax、Seed、Hunyuan 等 16 个系列。

- **与上游逐字节一致**：内置 `data/detector.bin`（约 11.9 MB，SHA-256 `fcb574e1…646fd2`）与 `data/models.json` 直接来自上游发布包，不做本地增删或改写。
- **在线热更新**：在检测页点击 **更新指纹库** 或在指纹库页签点击 **从上游更新指纹库**，会从 `https://lm.ikale.io/data/`（失败时自动回退 `https://cdn.jsdmirror.com/npm/lmfpd-data@latest/`）下载分块并校验 SHA-256，原子写入 `<DSH_HOME>/llm-detector/bank/` 并自动热重载，无需重启或升级插件；同步请求默认遵循系统代理（未设置则直连），且永不降级本地较新版本。

| 文件 | 用途 |
| --- | --- |
| `data/detector.bin` | 冻结的排名器与校准参数（二进制，SHA-256 绑定参考数据） |
| `data/models.json` | 参考库模型清单（ID、展示名、系列、参考回答数） |
| `data/LM-DETECTOR-LICENSE` | 上游项目 MIT 许可证文本 |

## 限制与注意事项

> [!WARNING]
> **置信度不是身份证明**：排名属于参考库内的**闭集比较**，库外模型同样会得到一个“最像”的候选。请将结果作为渠道核验的参考信号，而非绝对结论。

- **系统提示词偏移**：参考库基于裸 API 文本提示采集；若 DSH 适配层注入系统提示或改写参数，分布可能出现偏移。
- **同源模型相近**：同家族、蒸馏版或共享分词器的模型指纹天然接近，可能互相混淆。
- **速率口径说明**：输出速率依赖渠道返回的 `usage` 字段，计算方式为 `输出 token 数 ÷ 本地请求总耗时（含等待与流式传输）`，并非纯解码速度；缺失用量时显示“不可用”。
- **功能边界**：当前版本不包含分词器探测与图片模式；黑盒降智体检无法识别服务端具体量化格式（如 `AWQ-4bit` / `Q4_K_M`），仅提供能力退化信号与分布偏移参考。

## 鸣谢

- **[Ikaleio/lm-detector](https://github.com/Ikaleio/lm-detector)**（MIT，Copyright (c) 2026 xqy2006）——数字指纹算法、冻结检测器与参考库的直接来源，详见 `data/LM-DETECTOR-LICENSE` 与 [NOTICE](NOTICE)。
- **[xqy2006/ModelTrace](https://github.com/xqy2006/ModelTrace)**——为上游项目提供算法思路参考与部分原始数据。
- **DeepSeek Harness**——提供 `llm`、`tools`、slot 与 `connection.fetch` 扩展能力。

## 开发

<details>
<summary><strong>测试命令与项目结构</strong></summary>

### 本地验证

```bash
node --version                       # ^22.19 或 >=24
node --check index.js client.js      # 语法检查

node scripts/smoke.mjs               # 离线：编解码往返、合成排名、序列检查
node scripts/routes-test.mjs         # 离线：HTTP 路由注册、鉴权与请求校验
node scripts/history-test.mjs        # 离线：历史持久化存储、重试同步与工具 history 动作
node scripts/retry-test.mjs          # 离线：轮次结束后的单样本重试
node scripts/retry-live-test.mjs     # 离线：采样期间的单样本重试
node scripts/throughput-test.mjs     # 离线：输出速率采样与汇总
node scripts/data-reload-test.mjs    # 离线：参考库热重载与只读清单
node scripts/bank-sync-test.mjs      # 离线：上游指纹库同步与校验
node scripts/longctx-test.mjs         # 离线：长上下文置换校准、退化/去重门控、三态判据（45 例）
node scripts/longctx-runner-test.mjs  # 离线：假模型流走 runner 的 short/long/pair、重试、取消、历史与校准文案
node scripts/longctx-e2e.mjs <tgz>   # 离线：解包发布的 tgz，在隔离临时目录走 HTTP 路由端到端冒烟

# 真实联调（需要已认证的 DSH_COOKIE 或 DSH_CONNECT_TOKEN）
node scripts/ui-flow.mjs codearts deepseek-v4.1-flash-1017
```

### 目录结构

| 路径 | 职责 |
| --- | --- |
| `index.js` | Host 插件入口：注册 `llm_fingerprint` 工具与 `/api/llm-detector/*` 路由 |
| `client.js` | 浏览器端：左侧边栏入口与三页签检测面板 |
| `lib/runner.js` | 检测任务编排（面板与对话工具共用，含取消、重试与实时快照） |
| `lib/routes.js` | 经 `ctx.connection.fetch.register` 注册的认证 HTTP 路由 |
| `lib/bank-sync.js` | 上游指纹库分块下载、SHA-256 校验与原子写入 |
| `lib/history.js` | 本地检测历史持久化（原子落盘、容量裁剪、筛选与容错恢复） |
| `lib/detect.js` | 经 `ctx.llm.stream` 采样与截断判定 |
| `lib/detector.js` | 候选排名、置信度校准与结论生成 |
| `lib/challenge.js` | 五语种随机整数挑战生成 |
| `lib/longctx.js` | 长上下文身份对齐：Hellinger/末位/自相关、置换零分布校准与批内去重/退化门控 |
| `lib/data.js`、`lib/codec.js` | 参考库加载（同步目录优先、热重载）与二进制检测器解码 |
| `lib/proxy.js` | 出站代理支持（直连 / 系统 / 手动，可通过 `/api/llm-detector/proxy/*` 配置） |

</details>

## 许可证

[MIT](LICENSE) © 2026 Phoky · 移植与数据来源说明见 [NOTICE](NOTICE)。

---

<div align="center">
如果这个插件对你有帮助，欢迎点一颗 ⭐ <a href="https://github.com/Phoeky/dsh-llm-detector">Star on GitHub</a>！
</div>
