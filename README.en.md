<div align="center">

<img src="icon.svg" alt="dsh-llm-detector icon" width="68" height="68" />

# dsh-llm-detector

**Ask models registered in DeepSeek Harness to write a sequence of “random” integers, and identify which reference model a provider route most closely resembles.**

[![npm version](https://img.shields.io/npm/v/dsh-llm-detector?style=flat-square&logo=npm&color=4176e6)](https://www.npmjs.com/package/dsh-llm-detector)
[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-plugin-1f2937?style=flat-square)](#installation)
[![Reference Bank](https://img.shields.io/badge/reference%20bank-84%20models%20%C2%B7%204%2C069%20replies-16a34a?style=flat-square)](#data--reference-bank)
[![Node](https://img.shields.io/badge/node-%5E22.19%20%7C%7C%20%3E%3D24-339933?style=flat-square&logo=node.js&logoColor=white)](#requirements)
[![License: MIT](https://img.shields.io/badge/license-MIT-64748b?style=flat-square)](LICENSE)

[简体中文](README.md) · **English**

[Preview](#preview) · [Features](#features) · [Installation](#installation) · [Usage](#usage) · [How It Works](#how-it-works) · [Data & Reference Bank](#data--reference-bank) · [Development](#development)

</div>

---

Language models do not generate uniform “random” numbers: each model exhibits stable preferences across values, ranges, trailing digits, and step patterns. This plugin prompts a model to output ~300 integers in `1–355` by first instinct, compares the response against a frozen reference bank, and produces a candidate ranking, calibrated confidence, sequence check, and output rate. Individual failed samples can be retried on their own when hitting provider rate limits.

Every request runs through DeepSeek Harness's own `llm` service, reusing the provider, credentials, and adapter already configured in your active profile—measuring **the exact route you use**, without storing keys or endpoint URLs.

> [!NOTE]
> The core number-fingerprint algorithm and reference bank are ported from [Ikaleio/lm-detector](https://github.com/Ikaleio/lm-detector) (MIT). See [Acknowledgements](#acknowledgements) and [NOTICE](NOTICE).

## Preview

> Screenshots automatically adapt to your GitHub light or dark theme.

### Detection Panel & Results

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/detect-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/detect-light.png" />
  <img src="docs/screenshots/detect-light.png" alt="Model fingerprint panel: form, hero result card, round samples and candidate ranking" width="100%" />
</picture>

<details>
<summary><strong>Expand more tabs: History &amp; Model Fingerprint Bank</strong></summary>

<br />

#### History Tab

Finished runs are saved locally in a dedicated tab with keyword filtering, read-only snapshot inspection, one-click parameter reuse, and deletion/clearing:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/history-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/history-light.png" />
  <img src="docs/screenshots/history-light.png" alt="History tab: filter, status tags, predictions and delete action" width="100%" />
</picture>

#### Model Fingerprint Bank Tab

Browse all reference models grouped by family in a responsive grid, search by name/ID/family, and sync the latest upstream bank online:

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/bank-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/bank-light.png" />
  <img src="docs/screenshots/bank-light.png" alt="Model fingerprint bank tab: family grid, search and upstream sync" width="100%" />
</picture>

</details>

## Features

| Feature | Description |
| --- | --- |
| 🧭 **4-Tab Sidebar Panel** | Dedicated **Detection / History / Model fingerprint bank / A/B check** tabs with live progress bars, cancellation, and per-sample retry |
| 🩺 **A/B Degradation & Quantization Check** | Compare-only mode with a prominently framed reference baseline card, dynamic randomized probes (reasoning trace, strict JSON/lexical format, tool calling, long-context NIAH, repetition stability), `T=0` greedy trajectory divergence, logprobs-free MMD testing, and reference-model AI summary (with rule-based fallback) via `llm_quality_check` |
| 🎯 **Clear Visual Hierarchy** | Hero result card highlights the tested target, closest model, confidence bar, and 3 key metric tiles (hits, scored rounds, avg output rate) |
| ⚡ **Output Rate (tok/s)** | Per-sample, per-round, and overall rates computed from `outputTokens ÷ full request time`; shows “Unavailable” when usage is omitted |
| 🔄 **Online Bank Sync** | One-click sync from upstream `lm-detector` (with automatic mirror fallback), SHA-256 verification, and hot reload without a plugin release |
| 💬 **Native Chat Tool** | Ask the assistant in any conversation to “detect the current model's fingerprint” via the `llm_fingerprint` tool |
| 🎚️ **Reasoning Effort** | Reads the exact reasoning levels supported by the selected model (e.g., `low` / `medium` / `high` / `max`) or keeps the model default |
| 🕘 **Persistent History** | Automatically stored at `<DSH_HOME>/llm-detector/history.json` (retaining 100 runs by default) across restarts |
| 🔒 **Zero Stored Credentials** | Routes all calls through DSH's `llm` service; panel APIs never expose API keys or base URLs |

## Installation

### Option 1: Install from the DSH Plugins Page (Recommended)

The plugin is published on npm as `dsh-llm-detector`:

1. Open DSH's **Plugins** page and click **Add plugin**;
2. Enter `dsh-llm-detector` (or pin a version such as `dsh-llm-detector@1.5.1`) and confirm;
3. The **Model fingerprint** icon appears in the left sidebar (refresh the page or open a new session if it does not show up immediately).

You can also ask the assistant in chat:

```text
Install the dsh-llm-detector plugin for me
```

<details>
<summary>Other installation methods (npm inspect / source checkout / updating)</summary>

#### Option 2: Inspect via npm

```bash
npm view dsh-llm-detector version   # check latest version
npm pack dsh-llm-detector           # download tarball and inspect contents
```

> [!IMPORTANT]
> DSH installs plugins per profile. A plain `npm install dsh-llm-detector` only places the package in your current project's `node_modules` and does not register it with DSH. Use the **Plugins** page or `plugin_manager install_bundle`.

#### Option 3: Install from Source Checkout (Development)

```bash
git clone https://github.com/Phoeky/dsh-llm-detector.git
cd dsh-llm-detector
```

Then select that directory under **Plugins → Add plugin**, or ask the assistant to run `plugin_manager`'s `install_bundle` with the absolute directory path.

#### Updating & Reloading

- **npm install**: upgrade/reinstall from **Plugins**, or run `plugin_manager install_bundle` with the target version (e.g., `dsh-llm-detector@1.5.1`).
- **Source checkout**: after editing files, toggle the plugin **off and on** in **Plugins**, or restart DSH to reload modules.

</details>

### Requirements

- Node.js `^22.19.0 || >=24.0.0` (Bun also works)
- At least one provider with models registered in DSH (`ctx.llm.listProviders()` non-empty)

## Usage

### Sidebar Panel

Click the **Model fingerprint** icon in the left sidebar:

1. **Configure target**: pick a registered **Provider** and **Model**, then optionally adjust **Rounds** (1–3), **Parallel** (default 3), and **Reasoning effort**.
2. **Run detection**: click **Start detection**. Watch the overall progress bar and 3 live sample cards (queued / requesting / streaming / complete / truncated / failed) with integer counts and throughput.
3. **Retry individual samples**: if any sample fails or is cancelled (e.g., HTTP 429), click **Retry** right on its card—even **while the round is still running**—to re-sample with the original prompt and recompute the ranking.
4. **Inspect results**: review the closest candidate, calibrated confidence, Top-5 ranking, and expandable **Sequence check** (`lag-1`, `|Δ|≤20`, `near`, and token usage).
5. **History & Bank**: switch to **History** to filter, inspect archived snapshots, or click **Fill form** to re-run; switch to **Model fingerprint bank** to browse reference models or sync from upstream.

> [!TIP]
> All tabs support light/dark themes and narrow viewports. Collapsible “Two ways to use it” and “How to read the result” guides live right below the result area.

### From Chat

Ask the assistant in any conversation:

```text
Detect the current model with llm_fingerprint
```

Or specify a provider, model, and round count explicitly:

```text
Detect the fingerprint of codearts/deepseek-v4.1-flash-1017, two rounds
```

### Model Tool `llm_fingerprint`

The tool exposes three actions: `list`, `detect`, and `history`.

| Action | Parameters | Description |
| --- | --- | --- |
| `list` | `provider?` | Lists registered providers that advertise models; pass `provider` to list its models |
| `detect` | `provider?`, `model?`, `rounds?` (1–3), `samples_per_round?` (1–3), `parallel?` (1–3), `reasoning_effort?`, `include_replies?`, `mode?` (`short`/`long`/`pair`), `long_chars?` (2000/8000/32000), `long_seed?` | Runs fingerprint detection; omits `provider`/`model` to test DSH's current default model; `mode=pair` runs the same challenges twice (short + long batch) and reports a same-route comparison verdict |
| `history` | `provider?`, `limit?` (1–50, default 10) | Returns summaries of recently persisted detection runs |

## How It Works

```mermaid
flowchart LR
    A["5-Language Challenge<br/>3 × ~300 integers / round"] --> B["Feature Extraction<br/>Frequency + Position + Sequence"]
    B --> C["Sequence Check<br/>Filter patterned / non-LM replies"]
    C --> D["Closed-Set Ranking<br/>0.5·z(freq) + 0.5·z(pos)"]
    D --> E["Temperature Softmax<br/>Top-5 & Calibrated Confidence"]
```

1. **Random-integer challenge**: asks the model for 292–332 integers in `1–355` by first instinct while forbidding tools, code, counting, and arithmetic progressions. Each round draws 3 distinct lengths independently across Chinese, English, Japanese, Korean, and French templates.
2. **Feature extraction**: computes a 355-dim value distribution (Hellinger embedding), 74 position/last-digit dims, 102 position-kernel dims, and 220 sequence statistics.
3. **Sequence check**: evaluates lag-1 autocorrelation, small adjacent step share (`|Δ|≤20`), and nearby pair share; if all three medians fall out of bounds, the output is flagged as non-LM and skipped.
4. **Candidate ranking**: combines `s = 0.5·z(frequency) + 0.5·z(position/order)`, blending first-128 LDA, squared distance to the 7 nearest reference replies, and cosine similarity to prompt-debiased model centroids.
5. **Calibrated confidence**: applies temperature softmax fitted offline via 78-fold environment hold-out validation; partial or abnormally truncated rounds return rankings without calibrated confidence.

For full mathematical details, see [docs/principle-and-implementation.md](docs/principle-and-implementation.md).

## Data & Reference Bank

The bundled bank matches the upstream `lm-detector` **2026-12-18** build: **84 models and 4,069 reference replies** across 16 families (Claude, Gemini, GPT, DeepSeek, Qwen, GLM, Kimi, Grok, MiniMax, Seed, Hunyuan, etc.).

- **Exact upstream parity**: `data/detector.bin` (~11.9 MB, SHA-256 `fcb574e1…646fd2`) and `data/models.json` are copied verbatim from the upstream release with no local edits or retained retired models.
- **Online hot-reload sync**: click **Update bank** on the Detection tab or **Update bank from upstream** on the Bank tab to download chunked binaries from `https://lm.ikale.io/data/` (falling back to `https://cdn.jsdmirror.com/npm/lmfpd-data@latest/`), verify SHA-256 checksums, write atomically to `<DSH_HOME>/llm-detector/bank/`, and hot-reload without restarting. Sync uses the system proxy when configured (otherwise direct) and never downgrades a newer local bank.

| File | Contents |
| --- | --- |
| `data/detector.bin` | Frozen ranker and calibration parameters (binary, SHA-256 bound to reference data) |
| `data/models.json` | Reference model manifest (id, display name, family, reply count) |
| `data/LM-DETECTOR-LICENSE` | Upstream MIT license text |

## Limitations

> [!WARNING]
> **Confidence is not proof of identity**: rankings are strictly a **closed-set comparison** within the reference bank. Unlisted models will still match a closest candidate.

- **System prompt drift**: the bank was collected with plain-API prompts; DSH adapters that inject system prompts or rewrite parameters may shift distributions.
- **Closely related models**: models sharing lineage, distillation, or tokenizers naturally have similar fingerprints.
- **Throughput definition**: output rate is `provider-reported output tokens ÷ full local request time (including waiting and streaming)`, not pure decode speed, and displays “Unavailable” if the provider omits usage.
- **Scope**: tokenizer probing and image mode are not included in this version; black-box quality checks cannot identify exact server-side quantization formats (e.g., `AWQ-4bit` / `Q4_K_M`) and report degradation signals and distribution drift only.
- **Long-context mode** (`mode=long` / `pair`): the reference bank was collected with no background, so long-batch closed-set rankings are for reference only. `pair` compares the short and long batches of the same route: Hellinger distance, last-digit TV, lag-1 autocorrelation delta and top-1 agreement produce a three-state verdict (`stable` / `length-drift` / `undetermined`); it is a length-related lead, not proof of identity or of a model swap. Background is re-sent with every challenge, so input tokens grow significantly.
- **Long-context calibration (Monte Carlo permutation, approximate)**: no fixed absolute distance threshold is used, and the reference ranker is not used as a same-length baseline. In the raw 355-bin **count space**, the actually valid (within-batch deduplicated) numbers of the short and long batches are pooled and permuted `B=999` times, then split back at each side's real total number count; the one-sided `p = (1 + #{H* ≥ H_obs}) / (B + 1)` is compared with `α = 0.025` (`p ≤ α` flags a length-related lead, `calibrationStatus='permutation-null'`). The permutation null's median and p95 are **display only, not a decision line**; a changed top-1 candidate is a hint only and never triggers drift. `summarizeBatch` drops truncated/too-short replies, constant or near-constant and short-period replies, low-diversity replies (<20 distinct values), and within-batch copies keyed by the parsed ordered number sequence (including complete-prefix copies of one reply truncated to different lengths, keeping only the longest); fewer than 2 valid samples on either side after dedup/gating gives `undetermined`. **Limits**: the permutation null assumes independent, exchangeable draws under the same distribution; numbers inside one reply and reused replies are not independent (copies are removed from the totals), different replies may still be correlated or near-duplicates, and identical/prefix gating is not general near-duplicate detection. With finite `B=999` the p-value is a Monte Carlo approximation (standard-error scale about `sqrt(p(1-p)/B)`), **not an exact test and not an online false-positive rate**. Historical records keep their legacy reference same-length null (p95 decision) fields and are shown separately as historical only.

## Acknowledgements

- **[Ikaleio/lm-detector](https://github.com/Ikaleio/lm-detector)** (MIT, Copyright (c) 2026 xqy2006) — direct source of the fingerprint algorithm, frozen detector, and reference bank. See `data/LM-DETECTOR-LICENSE` and [NOTICE](NOTICE).
- **[xqy2006/ModelTrace](https://github.com/xqy2006/ModelTrace)** — algorithm inspiration and part of the original upstream dataset.
- **DeepSeek Harness** — for the `llm`, `tools`, slot, and `connection.fetch` extension points.

## Development

<details>
<summary><strong>Test commands &amp; repository layout</strong></summary>

### Local Checks

```bash
node --version                       # ^22.19 or >=24
node --check index.js client.js      # syntax check

node scripts/smoke.mjs               # offline: codec roundtrip, synthetic ranking, sequence check
node scripts/routes-test.mjs         # offline: HTTP route registration, auth and request checks
node scripts/history-test.mjs        # offline: persistent history store, retry sync and tool action
node scripts/retry-test.mjs          # offline: post-round single-sample retry
node scripts/retry-live-test.mjs     # offline: in-flight single-sample retry
node scripts/throughput-test.mjs     # offline: output-rate sampling and aggregates
node scripts/data-reload-test.mjs    # offline: reference bank hot reload and manifest
node scripts/bank-sync-test.mjs      # offline: upstream sync, verification and no-downgrade
node scripts/longctx-test.mjs         # offline: long-context permutation calibration, dedup/degenerate gating, verdicts (45 cases)
node scripts/longctx-runner-test.mjs  # offline: fake model streams through runner short/long/pair, retry, cancellation, history and calibration wording
node scripts/longctx-e2e.mjs <tgz>   # offline: unpack the released tgz and smoke-test HTTP routes end-to-end in an isolated temp dir

# Live check against DSH (requires DSH_COOKIE or DSH_CONNECT_TOKEN)
node scripts/ui-flow.mjs codearts deepseek-v4.1-flash-1017
```

### Layout

| Path | Responsibility |
| --- | --- |
| `index.js` | Host plugin entry: registers `llm_fingerprint` tool and `/api/llm-detector/*` routes |
| `client.js` | Browser client: sidebar entry and 3-tab detection panel |
| `lib/runner.js` | Shared detection job orchestrator (cancel, retry, live snapshots) |
| `lib/routes.js` | Authenticated HTTP routes via `ctx.connection.fetch.register` |
| `lib/bank-sync.js` | Upstream chunked download, SHA-256 verification and atomic writes |
| `lib/history.js` | Persistent detection history (atomic writes, retention cap, filtering) |
| `lib/detect.js` | Streaming sampling via `ctx.llm.stream` and truncation checks |
| `lib/detector.js` | Candidate ranking, calibration and decision logic |
| `lib/challenge.js` | Five-language random-integer challenge generator |
| `lib/longctx.js` | Long-context self-comparison: Hellinger/last-digit/autocorrelation, permutation null calibration, within-batch dedup and degenerate-reply gating |
| `lib/data.js`, `lib/codec.js` | Reference bank loader (synced dir preferred, hot reload) and binary codec |
| `lib/proxy.js` | Outbound proxy support (direct / system / manual via `/api/llm-detector/proxy/*`) |

</details>

## License

[MIT](LICENSE) © 2026 Phoky · Porting and data provenance are detailed in [NOTICE](NOTICE).

---

<div align="center">
If you find this plugin useful, consider giving it a ⭐ <a href="https://github.com/Phoeky/dsh-llm-detector">Star on GitHub</a>!
</div>
