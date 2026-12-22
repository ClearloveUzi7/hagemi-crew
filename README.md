<p align="center">
  <img src="./assets/logo.png" width="88" alt="HaGemi Crew Logo" />
</p>

<h1 align="center">HaGemi Crew</h1>

<p align="center">
  <b>All-in-One Multi-Model Orchestration, Quota-Saving &amp; Multi-Persona Chatroom Workbench for Google Antigravity</b>
</p>

<p align="center">
  <a href="./README.zh-CN.md">简体中文</a> | <b>English</b>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Platform-Google%20Antigravity-6366f1?style=flat-square" alt="Google Antigravity Plugin" />
  <img src="https://img.shields.io/badge/MCP_Tools-26-8b5cf6?style=flat-square" alt="26 MCP Tools" />
  <img src="https://img.shields.io/badge/Language-中文%20%2F%20English-10b981?style=flat-square" alt="Bilingual" />
  <img src="https://img.shields.io/badge/Theme-Dark%20%26%20Light-f59e0b?style=flat-square" alt="Dark & Light Theme" />
  <a href="https://glama.ai/mcp/servers/ClearloveUzi7/hagemi-crew"><img src="https://glama.ai/mcp/servers/ClearloveUzi7/hagemi-crew/badges/score.svg" alt="hagemi-crew on Glama" /></a>
</p>

<p align="center">
  <img src="./assets/theme-hero.jpg" width="760" alt="HaGemi Crew Banner" style="border-radius:12px" />
</p>

---

## What Is This, in Plain English?

Using Google Antigravity every day usually runs into three annoyances: **your main model quota burns too fast**, **long tasks stall or die halfway**, and **a single AI tends to just agree with you**.

**HaGemi Crew** gives Antigravity a friendly sidekick team that saves money, gets real work done, and hangs out when you just want to chat:

- **Smart models think; cheaper models do the heavy lifting**: Send repetitive file reading, repo scanning, scoped edits, test runs, and log digging to your own affordable external models (DeepSeek, OpenRouter, or local Ollama). Your main model focuses on planning and reviewing. Typical quota savings: **50%–80%** (depends on your external model and chosen tier).
- **Serious for coding, fun after hours**: Includes **442 specialized AI roles across 7 squads** plus the **HaGemi Chatroom** — a group chat where different models debate without echoing each other, or unwind in the **Midnight Lounge** with **🐱 Gemini Catgirl**. Memories stay intact even if you switch models.
- **Built to stay safe and predictable**: Budget caps stop runaway spending, interrupted runs can resume, parallel edits can run in isolated Git worktrees, and everything packs into a single backup file when you switch computers.

---

## Seven Modules at a Glance

| Module | What It Does |
| :--- | :--- |
| **💬 HaGemi Chatroom** | A group chat for multiple AI models: 6 starter templates (including **🛋️ Midnight Lounge**), **13 built-in bilingual personas** (like 🐱 Gemini Catgirl and friendly critics), custom long personas, `@` mentions, blind Round-1 debates to stop echo chambers, long-term memory, and one-click send-to-Cockpit when you reach a decision |
| **🚀 Execution Cockpit** | Your task hub: pick an expert, draft a plan, and dispatch the work. Failed tasks can auto-retry on another model, two different models can review each other's fixes, and lessons learned can be saved as reusable rules |
| **⚡ Models & Collaboration** | Manage your external model providers, speed-test and prune dead endpoints, pick a **0–3 collaboration tier**, inspect your **live token-saving ledger** (comparing host models and external models side by side), and set hourly budget caps |
| **🎓 HaGemi & Rules** | **442 role specialists × 7 squads** (coding, debugging, design, writing, review, and more) ready to summon in one click, plus your project's guardrail rules library |
| **🛒 Skills Market** | Browse community skills, MCP tools, and workflows from multiple sources: quality ratings, README and update history, one-click copy repo URL, optional on-demand translation using your chosen model, and one-click local install/uninstall |
| **✨ Prompt Optimization** | Rewrite rough prompts into clearer instructions, test two versions side by side in an A/B sandbox, and send the winner straight to the Cockpit |
| **🛡️ Safeguards & Replay** | Safety net and history: resume interrupted runs, catch fake-passing tests, replay step-by-step traces, and access **26 MCP tools** directly |

---

## 🐣 5-Minute Quickstart for Beginners

No need to learn every button on day one — just follow these **4 steps**:

### Step 1: Install and open
Follow the Installation section below, restart Antigravity, and open **HaGemi Crew** from the sidebar.
- On your first run (with no external provider added yet), a **30-second setup wizard** opens automatically.
- Press **`Ctrl+K` (`⌘K` on macOS)** anytime to jump to any tab, switch themes/languages, or reopen the setup wizard.

### Step 2: Add one affordable external model (key step)
1. Open **Models & Collaboration** and add any OpenAI-compatible provider (DeepSeek, OpenRouter, or local Ollama work great).
2. Click **Test / Speed Test** to confirm it responds and remove any unreachable models.
3. *Good to know*: You can still use the **specialist library, Prompt Optimizer, and Skills Market** without an external API key — you only need one to unlock quota-saving offloading.

### Step 3: Pick a collaboration tier
Switch anytime at the top of **Models & Collaboration**:

| Tier | Name | Best for |
| :---: | :--- | :--- |
| `0` | **Off** | Stay completely silent — Antigravity's main model handles everything |
| `1` | **Smart (default for beginners)** | Ignores casual chat; suggests offloading only on multi-file edits, debugging, or bigger tasks |
| `2` | **Strong Collab** | Main model plans & reviews; coding, scanning, and cross-checks go to external models with short summaries |
| `3` | **Zero-Burn** | Maximum savings: main model only plans, dispatches, and verifies while external workers do the rest |

### Step 4: Pick something fun to try
- **Save quota while coding**: Chat in Antigravity normally or dispatch from **Execution Cockpit**; track progress, steps, and token usage live on the board.
- **Stress-test an idea**: Open **HaGemi Chatroom** with a debate template and blind Round 1 so models give independent opinions instead of flattering each other.
- **Just unwind**: Hop into **Midnight Lounge** with 🐱 Gemini Catgirl or a witty critic.
- **Share a recap**: Export a **Weekly PNG Poster** from the Cockpit (rendered locally on Canvas — nothing is uploaded).

### FAQ
- **Q: How do I move everything to a new computer?**  
  Open **Guide** or **⚙ Settings** to export a single backup file (choose whether to include API keys or sanitize them), then import it on the new machine — providers, rules, chatrooms, and memories all come along.
- **Q: Why do TTFT and average latency show `—` for host models?**  
  Antigravity's own `transcript.jsonl` logs don't record TTFT or request duration fields. We only show real recorded tokens rather than guessing; external workers show full measured timing.
- **Q: How do I prevent runaway token bills?**  
  Set an hourly token hard cap and consecutive-failure limit in **Models & Collaboration** — it automatically stops when hit.
- **Q: Will it spam extra prompts into every message?**  
  Reminders are deduplicated per session and skipped for short confirmations. Switch to tier `0` (Off) anytime for zero prompts.

---

<details>
<summary><b>🔧 Technical Details for Power Users (click to expand)</b></summary>

- **Adversarial Cross-Audit (Hakimi Hiss Duel)**: Multiple heterogeneous models audit against a shared findings board (±5-line fingerprint dedup + file soft-locks), cross-fix, and undergo independent challenger verification (`PASS` / `REJECT_WITH_HISS`).
- **Isolated Worktrees & Dependency Chains**: External edits support `useWorktree` (isolated Git worktree from HEAD, patch applied back) and `dependsOn` guards; backend responses hard-truncate (tier 2 ≤25 lines / tier 3 ≤20 lines) with full logs saved under `run-logs/`.
- **Why external-model sessions prefer `so_worker_execute` over native `invoke_subagent`**: When multiple hook plugins are installed, native subagent routing markers can be pushed out of the initial user message — causing HTTP 409 or silent fallback to the host default model. `so_worker_execute` calls your configured external provider directly and logs accurately to the savings ledger.
- **Provider Health Scoring & Gray Degradation**: 20-sample sliding-window score (0–100) across **healthy / degraded (25% gray probation) / quarantined (90s cooldown)** states with inline SVG latency sparklines and a reset button.
- **Persistent Hourly Ledger**: `analytics-ledger.json` keeps hourly trends and totals even after the 200-entry run index rotates; debate/warroom chatrooms count toward offload savings while casual lounges track external spend only.
- **Model-Independent Memory**: L2 episode recaps, L3 shared room facts, private notebooks, and cross-room persona memory (`persona-memory.json`) survive model switches.
- **Main-Session MCP Linkage**: 5 `so_room_*` tools (`list / create / discuss / summary / say`) enforce a ≤1,500-char compact summary contract.
- **Safeguards**: Auto-resume, post-`/compact` resume, Fake-green guard, self-healing CDP auto-confirm (re-injects within 2s after reload), and 26 canonical MCP tools.

</details>

> 📋 Version history lives in [CHANGELOG.md](./CHANGELOG.md). Release notes are published on GitHub Releases.

---

## 📦 Installation & One-Click Updates

- **Requirements**: Google Antigravity Desktop / IDE + Node.js `>= 22.5` (Node.js 24+ recommended; built-in `node:sqlite` for long-term memory index, zero external npm runtime dependencies)
- **Install**: Install from **AGY Market** (`hagemi-crew`), or download `hagemi-crew.tar.gz` from [**Releases**](https://github.com/ClearloveUzi7/hagemi-crew/releases/latest) and extract into `%USERPROFILE%\.gemini\config\plugins\hagemi-crew` (Windows) or `~/.gemini/config/plugins/hagemi-crew` (macOS/Linux), then restart Antigravity.
- **Updates**: Open **⚙ Settings** or **Guide** to auto-check versions and run **⬇ Update Now**.

---

## 💬 Feedback & License

- **GitHub Issues**: [ClearloveUzi7/hagemi-crew/issues](https://github.com/ClearloveUzi7/hagemi-crew/issues)
- **Email**: `adversity_e@proton.me`
- **License**: [**MIT License**](./LICENSE)
