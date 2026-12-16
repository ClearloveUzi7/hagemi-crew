<p align="center">
  <img src="./assets/logo.png" width="88" alt="HaGemi Crew Logo" />
</p>

<h1 align="center">HaGemi Crew</h1>

<p align="center">
  <b>All-in-One Multi-Model Orchestration &amp; Quota-Saving Workbench for Google Antigravity Desktop / IDE</b>
</p>

<p align="center">
  <a href="./README.md">简体中文</a> | <b>English</b>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Platform-Google%20Antigravity-6366f1?style=flat-square" alt="Google Antigravity Plugin" />
  <img src="https://img.shields.io/badge/Language-中文%20%2F%20English-10b981?style=flat-square" alt="Bilingual" />
  <img src="https://img.shields.io/badge/Theme-Dark%20%26%20Light-f59e0b?style=flat-square" alt="Dark & Light Theme" />
</p>

<p align="center">
  <img src="./assets/theme-hero.jpg" width="760" alt="HaGemi Crew Banner" style="border-radius:12px" />
</p>

---

## 🎯 What It Is

**HaGemi Crew** is a unified multi-model collaboration and quota-saving workbench that spans planning, dispatch, auditing, and knowledge capture. It bundles **5-tier collaboration intensity scheduling**, **442 HaGemi specialists across 7 cross-functional squads**, a **4-ecosystem Skills Market**, **Prompt Optimization**, an **Execution Cockpit (with `/swarm` orchestration)**, and **auto-resume / auto-confirm / causal replay** into a single plugin.

Offload heavy file reads and writes, multi-file refactors, long log diagnostics, and repetitive trial-and-error to your own cost-effective external models — while the primary session stays focused on decomposition and verification. **Save 50%–80% of your primary model quota.**

---

## 🧩 Six Core Modules

| Module | Highlights |
| :--- | :--- |
| **Execution Cockpit** | 3-step workflow (HaGemi intent matching → read-only consultation → sandbox dispatch), `autoHeal` automatic model failover retries, `🐝 Generate Swarm Plan`, and `📌 Distill Guardrail Rule` |
| **Models & Collaboration** | External channel management, one-click speed test with unreachable pruning, grouped mounting into the IDE menu by model family/prefix, 13 built-in routing roles with cross-channel failover, `⚡ Auto-Assign Models`, 6-tier collaboration intensity, and the Smart Token-Saving Ledger |
| **HaGemi & Rules** | **442 domain HaGemi specialists** (with A/B/C/F behavioral-discipline scores) × **7 cross-functional HaGemi squads**; one-click summon, standalone multi-turn chat, mount into the current session, and a `.agy/rules/rules.json` guardrail rule library |
| **Skills Market** | Aggregates 4 ecosystems (Skills / MCP Servers / Workflows / Tools), `S/A/B` quality grading, on-demand translation with a chosen model, local favorites, custom GitHub repository import, and one-click local global/project scan, install, and uninstall |
| **Prompt Optimization** | Built-in Prompt Optimizer (matching dark/light themes and ZH/EN), Gemini / Antigravity presets, and a side-by-side A/B test sandbox — send results straight to the Cockpit or save them as rules |
| **Safeguards & Replay** | Auto-resume, post-`/compact` resume, safe-tool auto-confirm, full-chain Trace causal replay, and a low-level capability console |

---

## 📸 Live UI Preview

| 1. Execution Cockpit | 2. Models & Collaboration (Smart Ledger) |
| :---: | :---: |
| <img src="./assets/screenshots/en/01-cockpit.png" width="420" alt="Execution Cockpit" /> | <img src="./assets/screenshots/en/02-models.png" width="420" alt="Models & Collaboration" /> |
| **3. HaGemi & Rules (442 Specialists)** | **4. Skills Market (4 Ecosystems)** |
| <img src="./assets/screenshots/en/03-experts.png" width="420" alt="HaGemi & Rules" /> | <img src="./assets/screenshots/en/04-skills.png" width="420" alt="Skills Market" /> |
| **5. Prompt Optimization (A/B Sandbox)** | **6. Safeguards & Replay (Auto-Resume & Trace)** |
| <img src="./assets/screenshots/en/05-prompt.png" width="420" alt="Prompt Optimization" /> | <img src="./assets/screenshots/en/06-guard.png" width="420" alt="Safeguards & Replay" /> |

---

## 🔥 Highlight Features

### 1. Six-Tier Collaboration Intensity

Switch anytime from the dropdown at the top of **Models & Collaboration**; it drives the `PreInvocation` auto-dispatch policy in real time:

| Tier | Name | Trigger Logic & Best Fit |
| :---: | :--- | :--- |
| `0` | **Collaboration Off** | Fully silent — no collaboration hints injected; the primary session decides everything |
| `1` | **Smart / On-Demand (default)** | Skips small talk and short acknowledgements; prompts a dispatch only on complex intent such as multi-file edits, refactors, debugging, or audits |
| `2` | **Every Turn** | Injects on every non-slash-command turn and requires at least one step to be delegated to external execution |
| `3` | **Dual-Track** | After an external dispatch, forces a second, independent audit by a heterogeneous model or a HaGemi specialist |
| `4` | **Invincible Constraint** | Strict rule: the primary model may not do heavy lifting itself — HaGemi plans → all work is dispatched → the primary session only schedules and verifies |
| `5` | **Zero-Burn** | Maximum savings: zero direct file edits or multi-file reads by the primary model; external workers execute and cross-review first, while the primary session coordinates and makes final decisions |

> **Quota-saving effect**: With tier 1 and tier 4 used thoughtfully, heavy reads/writes and long-form generation can be offloaded to external channels, saving **50%–80%** of primary-model quota.

### 2. Smart Token-Saving Ledger

- **Time-range filters**: `24h` (hourly) / `Last 7 days` / `Last 30 days` / `All`, plus custom start and end dates.
- **Dual-layer SVG chart**: a gradient bar chart showing tokens saved per bucket, plus a cumulative trend line, with hover details.
- **Weekly quota reference estimate**: converts real 7-day offloaded tokens against an adjustable `Weekly reference baseline (M tok)` into an `≈ X%` weekly quota saving.
- **Multi-dimensional drill-down**: **by project summary** (with share progress bars) and **by session detail**, plus one-click **CSV export**.

### 3. Native Orchestrator (`/swarm`) Integration

- Click **`🐝 Generate Swarm Plan`** in the Execution Cockpit to generate a 3-stage orchestration directive: **read-only exploration → external coding for quota savings → HaGemi cross-audit and rule distillation**;
- Multi-worker collaboration produced by orchestration is automatically **aggregated** into a `🐝 Swarm Collaboration` session in the Token-Saving Ledger for consolidated cost accounting;
- At the end of a run, **`📌 Distill Guardrail Rule`** writes the lessons learned into the project rule library so the same pitfall is not hit twice.

---

## 📦 Installation & One-Click Updates

### Requirements

- **Google Antigravity** Desktop / IDE
- **Node.js `>= 18`**

### Option A: Download a Release (Recommended)

1. Grab the latest package from [**Releases**](https://github.com/ClearloveUzi7/stitu-workbench/releases);
2. Extract it into your Antigravity plugins directory:
   - **Windows**: `%USERPROFILE%\.gemini\config\plugins\stitu-o-workbench`
   - **macOS / Linux**: `~/.gemini/config/plugins/stitu-o-workbench`
3. Restart Antigravity and open **HaGemi Crew** from the plugins panel or sidebar.

### Option B: Build from Source

```bash
git clone https://github.com/ClearloveUzi7/stitu-workbench.git
cd stitu-workbench
node core/assemble.mjs   # Assemble the ./plugin directory
```

Copy the generated `plugin/` directory into the plugins directory above.

### Four Steps to Get Going

1. **Configure external channels**: open **Models & Collaboration → Model Channels**, add your local gateway or aggregator API, and run **`⚡ Speed Test All Models`** to pick a low-latency model.
2. **Auto-assign routing**: switch to **Routing & Failover** and click **`⚡ Auto-Assign Models`** to populate primary/fallback failover chains and reasoning effort for all 13 built-in roles.
3. **Pick a collaboration tier**: choose **`1 · Smart`** or **`4 · Invincible`** from the top dropdown and start saving quota.
4. **One-click update**: in **Guide → Version Check & One-Click Update**, or under **`⚙ Settings`** in the top-right corner, click **`Check for Updates` / `One-Click Update`** to sync the latest code and rules.

---

## 💬 Feedback

- **GitHub Issues**: report bugs or request features via [Issues](https://github.com/ClearloveUzi7/stitu-workbench/issues) (the in-plugin guide can attach sanitized environment info to the issue in one click).
- **Email**: `adversity_e@proton.me`

---

## 📄 License

Released under the [**MIT License**](./LICENSE). Free to use, modify, and redistribute (please retain the original copyright and license notice).
