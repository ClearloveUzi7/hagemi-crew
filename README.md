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

## 🎯 What It Is

**HaGemi Crew** is an all-in-one multi-model collaboration, quota-saving orchestration, and multi-persona chatroom workbench built natively for **Google Antigravity** — engineered both for serious software delivery and relaxed late-night conversations.

- **Save 50%–80% Primary-Model Quota**: Offload heavy file reads/writes, multi-file refactors, log diagnostics, and iterative trial-and-error to your own cost-effective external models while the primary session stays focused on planning and verification.
- **Not Just a Tool — A Living Crew**: Bundles **442 domain HaGemi specialists across 7 cross-functional squads** + the new **💬 HaGemi Chatroom** (blind Round-1 anti-sycophancy, heterogeneous cross-model debate, 13 built-in bilingual personas including **🐱 Gemini Catgirl**, L2/L3 room memory & cross-room persona memory).
- **Production Safeguards Built In**: Heterogeneous adversarial code audit (Hakimi Hiss Duel), Fake-green guard, hard budget circuit breaker, auto-resume, self-healing CDP auto-confirm, and one-click full backup/migration.

### 📦 v2.4.2 AGY Market Packaging & Marketplace Metadata

- The release bundle (`plugin/` and `hagemi-crew.tar.gz`) now ships `README.md` / `README.zh-CN.md`, `agy-market.json`, `mcp_config.json`, `sidecars/`, and `hooks.json` so AGY Market can fetch bilingual docs plus Sidebar / MCP capability badges.
- `agy-market.json` now declares 10 categories, 21 tags (8 shown in the catalog), and 6 screenshots; the logo remains `assets/logo.png`.
- Local installs now use the canonical `hagemi-crew` plugin directory with `.agy-market-receipt.json`; the legacy `stitu-o-workbench` v1.9.0 wrapper has been backed up and moved out.

### 🛡️ v2.4.1 Cross-Audit Hardening

- Cross-audited all 69 changed files from v2.3.8 to v2.4.0 across 8 modules with two independent review rounds; every module reached 2 `APPROVED` verdicts in its final state.
- **Key fixes**: stale same-slot cleanup and symlink-safe rollback in the Skill Pool; POSIX-safe path normalization in the worktree sandbox (leading `/` preserved, `./` and `/` handled); strict `maxBytes` enforcement in the JSON crusher (`badLines` suffix and array wrapper bytes included); `#!/usr/bin/env node` shebang and `plugin.json` version fallback in `mcp-server`; plus boundary fixes and regression tests for host quota, hooks, evidence / dependency / progress UI, and audit scripts.
- **Release gate**: `npm run verify:release` → 376/376 unit tests, headless E2E, and `agy plugin validate --strict` all pass.

### 🆕 New in v2.4.0

- **Host 5-hour / weekly quota card** (Models & Collaboration): read-only local snapshot by default; **↻ Refresh host quota** runs `agy usage --json` on demand and fills buckets such as `gemini-5h / 3p-5h / gemini-weekly / 3p-weekly`.
- **Skills Market → Project Skill Pool**: preview and convert Cursor `.mdc`, rule directories, Claude `SKILL.md`, Codex `AGENTS.md`, and Antigravity skill directories into unified skills, import them into the pool, then mount / unmount / remove per target project (into `.agy/skills`).
- **Dispatch-layer upgrades**: `so_worker_execute` accepts `useWorktree` (runs in an isolated Git worktree created from HEAD, then applies the patch back) and `dependsOn` (blocked dispatch returns `blockedBy`); run cards gain dependency and evidence rows; command executions keep sanitized evidence logs verified by sha256 / size / path boundaries.
- **Automatic compact return**: large JSON array / JSONL tool results are crushed under 8,800 B with anomalies preserved first, and metadata includes `fullLogPath` pointing to the complete persisted log.
- **Hardened background hooks**: `cache-guard` now rewrites `NotificationTimeoutSeconds` by default (long steps capped at 210s, `>=1800s` auto-sets `IsDaemon:true`); `read-dedup-guard` matches `read_file|view_file`; `idle-wakeup-guard` detects and logs idle wakeups with zero injection (`{}`) by default (only emits `block` when `HAGEMI_IDLE_BLOCK_VERIFIED=1`).
- **Offline quota audit**: `node scripts/audit-quota.mjs [transcript.jsonl]` reports cache hit rate and long-gap counts read-only.

---

## 🧩 Seven Core Modules

| Module | Highlights |
| :--- | :--- |
| **💬 HaGemi Chatroom** *(NEW)* | Heterogeneous multi-model group chat & casual lounge: 6 one-click templates (incl. **🛋️ Midnight Lounge**), **13 built-in bilingual personas (incl. 🐱 Gemini Catgirl)**, **8,000-char** custom persona editor, orthogonal **442 HaGemi × Persona** pairing, blind Round-1 + auto cross-debate + **mutual `@` relay** + **🔥 Auto-Chat ×3**, 3-tier reply length, privacy-sanitized file attachments, live member online probes, room pinning & unread dots, **L2/L3 room memory + cross-room persona memory**, 3-layer eval & **🎯 5-Slot Smart Seating**, **🌿 parallel-universe fork**, **🗳️ structured all-member voting**, lightweight lorebook, **🎧 Listen-to-Roundtable podcast**, workspace file/`git diff` slices, room token budget bar & hard stop, speaker trigger-reason tags, one-click consensus → Execution Cockpit / red-team opinion → guardrail library, and `so_room_*` MCP linkage |
| **🚀 Execution Cockpit** | 3-step workflow (HaGemi intent matching → read-only consultation → sandbox dispatch), `autoHeal` failover retries, adversarial cross-audit findings board, `🐝 Generate Swarm Plan`, and `📌 Distill Guardrail Rule` |
| **⚡ Models & Collaboration** | External provider management, one-click model speed testing & unreachable pruning, grouped mounting into the IDE model menu, 13 routing roles with cross-channel failover, `⚡ Auto-Assign Models`, **4-tier collaboration intensity (0–3 with bilingual hover tooltips)**, and a live-refreshing Smart Token-Saving Ledger |
| **🎓 HaGemi & Rules** | **442 domain HaGemi specialists** (with A/B/C/F behavioral discipline scores) × **7 cross-functional squads**; one-click summon, standalone chat, session mounting, and `.agy/rules/rules.json` guardrail library |
| **🛒 Skills Market** | Aggregates 3 sources (skills.sh / SkillForge / custom GitHub) × 4 ecosystems (Skills / MCP Servers / Workflows / Tools), `S/A/B` quality grading, layered card layout with **one-click copy repo URL**, detail modal with **homepage README and Releases/commit updates** (no built-in auto-translation; on-demand model translation button), model-selectable translation, local favorites, custom GitHub repo import, and one-click local install/uninstall |
| **✨ Prompt Optimization** | Built-in Prompt Optimizer (dark/light + ZH/EN), Gemini/Antigravity presets, and a side-by-side A/B sandbox — send directly to Cockpit or save as a rule |
| **🛡️ Safeguards & Replay** | Auto-resume, post-`/compact` resume, safe-tool auto-confirm (auto-reinstalls within 2s after CDP reload), Fake-green guard, budget circuit breaker, Trace causal replay, and 26 MCP tools |

---

## 🔥 Five Signature Strengths

### 1. 💬 HaGemi Chatroom: Heterogeneous Multi-Model Debate & Casual Lounge
- **Anti-Sycophancy Engine**: `debate` & `warroom` run **Blind Round 1 → Reveal → Auto Cross-Discussion**, preventing echo-chamber agreement; supports `[PASS]` convergence and per-member failover.
- **True IM Feel**: Left/right bubbles with reserved `avatarUrl` slots, `Enter` instant optimistic send (incoming replies never interrupt typing), `@All` & `@` autocomplete popup, **mutual `@` follow-up relay**, **🔥 Auto-Chat ×3**, 3-tier reply length (`Short / Medium / Detailed`), **📎 file attachments**, room pinning, and unread red dots.
- **Model-Independent Long-Term Memory**: L3 shared room facts, per-member private notebooks, cross-room persona memory (`persona-memory.json`), and L2 past episodes — **switching a member's underlying model never loses their memory**.
- **Main-Session MCP Linkage**: 5 `so_room_*` tools — `so_room_list`, `so_room_create`, `so_room_discuss`, `so_room_summary`, and `so_room_say` — strictly enforce a **≤ 1,500-char compact summary** return contract so raw transcripts never bloat the primary context.

### 2. 🎛️ Four-Tier Collaboration Intensity (0–3)
- `0 · Off` → `1 · Smart (default)` → `2 · Strong Collab` → `3 · Zero-Burn` — typically saving **50%–80%** of primary-model quota. (Legacy 6-tier configs auto-migrate: `always/dual → collab`, `invincible/zero-burn → supreme`.) The hook fixes two silent failures (missing injection and inverted external-model check) and hard-truncates worker returns in the backend (tier 2 ≤25 lines / tier 3 ≤20 lines, full logs saved under `run-logs/`).

### 3. 📊 Live Smart Token-Saving Ledger & Budget Hard Breaker
- Lightweight live refresh about every 3.5s (ledger & main-session summary) with a full refresh about every 14s; supports `24h / 7d / 30d / all` and custom date ranges;
- Persistent hourly analytics ledger (`analytics-ledger.json`): old hourly trends and cumulative totals survive run-index rotation past the 200-entry cap;
- The "record main-session external models" toggle now probes the desktop runtime patch and tells you to re-run the patch script if `main-session-usage.jsonl` recording is not installed;
- Smart chatroom accounting: **debate/warroom** counts as primary offload savings, while **casual lounge** records external usage only;
- Built-in **hourly token hard caps + consecutive-failure breaker** stop spending automatically.

### 4. ⚔️ Adversarial Cross-Audit (Hakimi Hiss Duel)
- Multiple heterogeneous models audit against a shared findings board (±5-line fingerprint dedup + file soft-locks), cross-fix, and undergo independent challenger verification (`PASS` / `REJECT_WITH_HISS`).

### 5. 💾 One-Click Full Backup & Cross-PC Migration
- Export `stitu-full-config-*.json` (with or without API keys) to migrate **model providers, guardrail rules, preferences, all chatrooms, custom long personas, user identity, and L2/L3/cross-room memories** in one click.

### 6. 🩺 Provider Health Scoring & 3-Tier Gray Degradation
- Each external provider keeps a 20-sample sliding-window health score (0–100; success rate, latency, consecutive failures) across **healthy / degraded (25% gray probation) / quarantined (90s cooldown)** states;
- Model routing and candidate selection prefer healthy providers and promote degraded ones via 25% gray probing so unstable channels stop getting hit; provider cards show an inline **SVG latency sparkline** and a reset button (`GET /api/orch/health`, `POST /api/orch/health/reset`).

### 7. ⌘K Command Palette, 30s Onboarding, Swimlane & Weekly PNG Poster
- **Global `Ctrl+K` / `⌘K` command palette**: bilingual fuzzy search with recent-commands pinning, jump to any of the 7 views, switch collaboration tiers 0–3, theme, language, or reopen the wizard;
- **30s first-run onboarding wizard**: auto-opens only when onboarding is incomplete and no external provider exists (DeepSeek / OpenRouter / Ollama presets → collaboration tier → quick starts), reopenable anytime from the palette;
- **Multi-role task swimlane** in the Execution Cockpit: SVG timeline lanes per role/provider over recent and historical runs (click a bar to select that run);
- **One-click weekly PNG poster**: generated locally via Canvas (zero cloud upload), themes aware, summarizing dispatched runs, offloaded compute, estimated savings, and provider health ranking.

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
