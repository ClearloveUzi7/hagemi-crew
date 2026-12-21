# 哈基米工程队（HaGemi Crew）跨生态深度融合落地报告与预写代码 · v2.1

> **版本**：v2.1（2026-12-21 复核微修；基于 v1 草稿 936 行）。
> **v2.1 微修（2026-12-21 复核）**：修复 5 处边界（P2-2 异常值判定、P1-1 Windows 入口判断与 MCP 握手顺序、P1-2 `prev` 空值保护、P0-5 `spawn` 异步 `error` 监听和 Windows 11 勿扰提示）；品牌名按用户裁决统一为“哈基米工程队”（本地 `AGENTS.md` 已同步）。
> **基线**：仓库 `E:\AGY-Office\AGY-Tools`，HEAD `e38f9ee`，`hagemi-crew@2.3.8`（`private: true`），本机 Node `v24.21.0`。
> **v1 备份**：`hagemi_crew_fusion_roadmap.md.bak-20261221-1258`（SHA256 `735468A11490AD160F3574E8F4769B56900C329DEBFCB37640679026373ABD42`，被 `.gitignore` 的 `*.bak*` 忽略）。
> **状态声明**：本文档仍是**规划稿**；除标注 **Observed** 的仓库事实外，所有预写代码**均未运行、未接入测试、未经宿主实测**。标 **Assumed** 的宿主字段/机制必须先实测；所有新增测试必须同时登记到 `package.json` 的 `test` 与 `scripts/verify-all.mjs` 的硬编码清单（当前各 38 个文件），否则 `verify:release` 不会执行它们。

---

## 0. v2 修订摘要（相对 v1 的 14 项修正）

| # | v1 问题 | v2 处理 |
|---|---|---|
| 1 | 新 hook 写根 `hooks/`，不会进 `plugin/` | 改放 `vendor/auto-continue/hooks/` 或 `vendor/external-orchestrator/hooks/`（被 `assemble.mjs` 的 `vendor/` 复制覆盖） |
| 2 | 输出契约写成 `{"decision":"allow"}` / `{systemMessage:""}` | 统一改为现有 Observed 契约：放行 `{}`、PreToolUse 拒绝 `{decision:"deny",reason}`、PreInvocation 注入 `{injectSteps:[...]}`、Stop 由 `stop.mjs` 输出 `res.output`；新字段须先探针实测 |
| 3 | P0-1 的 `overwrite` 机制未验证 | 标 [Assumed]，先写最小探针验证宿主是否接受 PreToolUse 参数改写，再启用 |
| 4 | P0-2 假设 PreInvocation 支持 `decision:"block"` | 标 [Assumed]，默认只做零注入 + 记录；仅实测通过后用环境变量打开拦截 |
| 5 | P0-3 的 `sliceUtf8Safe` / `allocateDynamicBudget` 有 bug | 替换为修正实现（见 §2 P0-3），补单测与测试注册；8,800 B 标 [Assumed] |
| 6 | P0-4 规则用 `grep`、`&&`、`2>/dev/null` | 改写为 Windows PowerShell 5.1 规则；落点改为 `vendor/external-orchestrator/rules/AGENTS.md`（已有 tracked 文件） |
| 7 | P0-5 新增第二个 Stop hook 输出 `decision:allow`、缺 `System.Drawing` | 改为挂在现有 `stop.mjs` 内的纯旁路函数（不改其输出）；PowerShell 通知用环境变量传参 + `Add-Type` + 延时 Dispose |
| 8 | P1-1 门禁 `check-prefix-budget.mjs` 是空壳 | 改为真实探测 `tools/list`、校验 canonical 排序与字节/token 预算；Lazy 延后到宿主能力实测后；工具数统一 26 |
| 9 | P1-2 未覆盖 `ByteOffset`、compact 重置、Windows `ino` | 补齐 key 字段、PostToolUse 挂载、compact 重置、连续 deny 上限与指纹回退 |
| 10 | P1-3 worktree 落 `os.tmpdir()`（C 盘）、无合并/清理/依赖方案 | 默认根移到仓库同级 `scratch/worktrees`；补依赖 junction、patch 合并、清理、并发上限与集成前置 |
| 11 | P1-4 未定位 0.75 系数、transcript 字段未实测 | 记录 0.75 实证位置（`store.mjs` L332/2127/2245）；transcript 路径/字段标 [Assumed]，补采样步骤 |
| 12 | P2-1 新建 `memory-fts.mjs` 与现有重复 | 取消新文件，改为扩展现有 `core/memory-index.mjs`（已有 CJK 双字 FTS5、硬保护、supersede、intimate、潮汐衰减） |
| 13 | P2-2 正则错、无 JSONL、假“可逆” | 修正异常检测、补 `crushJsonl`、明确 `reversible:false` + 原文 hash/路径、加字节上限 |
| 14 | §六上线清单已过时、无测试注册/回滚说明 | 更新渠道现状（Glama/ModelScope/awesome-mcp 已完成），补验证/测试注册/回滚清单 |

---

## 一、总体目标与兼容性原则

本报告综合两轮调研结果——6 个省额度核心仓库（`INK-Q/agy-fast`、`taxueseek/agy-tune`、`Domush/antigravity-plugin-context-mode`、`wangbingnan136/agy-max`、`zou172866/Antigravity-agy-dart`、`oil-oil/agy-fast-io`）与 AGY Market / `biTQ-m/awesome-antigravity-plugins` 生态中的互补项目（`Antigravity Codex Monitor`、`Ajia Harness`、`Skill Dock`、`Forge`、`AGY Projects Plugin Manager`、`Agent Dock`、`A16Nights/antigravity-lanxi-memory`、`Harness Kit`、`AgentGraph`、`AGYTaskChime`、`Antigravity Usage Quota`、`stablyai/orca#65208`）——按 **P0 / P1 / P2** 组织可落地的增量改造。

### 1.1 与 `hagemi-crew` 现有能力边界（不重复造轮子）

| 能力域 | `hagemi-crew` 已有（Observed，直接复用） | 本方案真正新增的增量 |
| :--- | :--- | :--- |
| 回传压缩 | `vendor/external-orchestrator/lib/compact-return.mjs`（按档位行/字数截断 + 落盘 `run-logs/`，当前按 JS `.length` 无字节帽） | UTF-8 **8,800 B 字节硬帽**（`[Assumed]` 对齐宿主 ~10 KB 落盘阈值）+ 通过项富余额度动态腾挪 |
| 执行手折叠 | `vendor/external-orchestrator/lib/session-cache.mjs` 的 `compactOldToolResults`（L192，`keepRecentToolMsgs=6`）+ `worker-tools.mjs` 的 `truncateHeadTail` | 三维原生 `read_file` 去重（40 步 / 12 轮 / 50k delta tok）+ 失败编辑自动解锁 + 重复读图去重 |
| 缓存与唤醒 | `resumeAfterCompact` 压缩后续跑 + 上下文圆环 HUD | 长命令 `NotificationTimeoutSeconds: 210` 保鲜、后台空转唤醒拦截、热态 Hook 零前缀污染 |
| MCP 固定税 | `core/router.mjs` 静态路由 **21** 条 + `core/chatroom-mcp.mjs` `ROOM_MCP_TOOLS` **5** 条 = **26** 个工具（README 徽章已写 26；`mcp-server.mjs` L140–142 启动日志已改为动态统计 `readyTools`） | Eager/Lazy 分层（待宿主能力验证）、Canonical 键序 `tools/list`、Turn-0 预算门禁（先按 26 工具全量统计基线） |
| 并发与质量 | `allowedPaths` 白名单、`verifyCommand`、`fake-green` 守卫、`review` 判词 | `useWorktree: true` 独立 Git worktree 并发隔离（已接入 executor + MCP schema，默认 `false`）+ 并发/合并/清理测试 |
| 观测与提醒 | 外派账本 `vendor/external-orchestrator/lib/store.mjs` 固定 `0.75` 系数（L332/2127/2245：`Math.round(tTok * 0.75)`） | 离线 `transcript.jsonl` 实测审计（前缀对齐率、`thinking_burn`、`4×` 子代理告警）+ 零上下文提醒 |
| 记忆与市场 | `core/memory-index.mjs` 已有 CJK 双字切词 + FTS5、五层模型、`importance>=0.7` & anchor 硬保护、双时态 supersede、intimate 分区、潮汐衰减（L6–10、L67、L111、L237、L255–260），并有 `core/memory-index.test.mjs` | **不再新建 `memory-fts.mjs`**；只做现状审计与差异补缺（如确有需求）；其余为 `json-crusher`、零 Token 跨生态导入与项目级插件池 |

### 1.2 全局兼容性护栏（所有模块必须遵守）

1. **Hook 输出契约（Observed，先对齐再扩展）**：
   - `PreToolUse`：放行输出 `{}`（现有 `pre-tool-use.mjs` 的 `emit({})`）；拒绝 `{decision:"deny", reason}`；
   - `PreInvocation`：放行 `{}`（现有 `pre-invocation.mjs` 在无注入时输出 `{}`）；注入 `{injectSteps:[{systemMessage:{systemMessage:"..."}}]}`；
   - `Stop`：现有 `vendor/auto-continue/hooks/stop.mjs` 输出 `res.output`（放行 `{}`，假绿拦截 `{decision:"block", reason}`）；
   - v1 使用的 `{"decision":"allow"}`、`{systemMessage:""}`、PreInvocation `decision:"block"`、PreToolUse `overwrite` **均不是现有实现**，属 **Assumed**；必须先写探针 hook 实测宿主是否接受，失败则 fail-open 输出 `{}`。
2. **文件落点与打包（Observed）**：
   - 根 `hooks/`、`rules/` **不存在**；`core/assemble.mjs` 的 `copyList` 不复制它们。新增 hook 必须放在 `vendor/auto-continue/hooks/` 或 `vendor/external-orchestrator/hooks/`（这些目录会随 `vendor/` 进入 `plugin/`），或同步扩展 `copyList` 与 `scripts/check-plugin-sync.mjs`；
   - `hooks.json` 使用相对路径（现有全部为 `node ./vendor/...`），不要写 `${PLUGIN_ROOT}`；`PreToolUse` 带 matcher 时按现有结构：`{ "matcher": "...", "hooks": [ { "type": "command", "command": "...", "timeout": 5 } ] }`；
   - 规则文件写入已有 `vendor/external-orchestrator/rules/AGENTS.md`（或 `vendor/azure-orbit/rules/AGENTS.md`）；根 `AGENTS.md`、`docs/` 被 `.gitignore` 忽略（第 34 / 29 行），不入库也不进 `plugin/`。
3. **`agy plugin validate --strict` 避坑 4 条（保持）**：
   - `plugin.json` 中**不要**写虚构的 `permissions` 字段；
   - Rule 文件的 `globs` 不要写成 YAML 数组；
   - `hooks.json` 中脚本路径用相对路径；
   - 每个 `SKILL.md` 的 frontmatter `name` 必须与其父目录名一致。
4. **Hook 协同顺序**：现有 `SessionStart`(1) → `PreInvocation`(2 个) → `PreToolUse`(1 组) → `PostInvocation`(1) → `Stop`(1)。新增 hook 必须写明挂载位置、timeout 与相互顺序；不得新增第二个 `Stop` hook 去竞争输出（通知改为 `stop.mjs` 内部旁路调用）。
5. **Windows 安全边界（本机 PowerShell 5.1）**：规则/脚本不使用 `&&`、`||`、`grep`、`2>/dev/null` 等 POSIX 写法；不在 `PreToolUse` 中做复杂 shell 字符串拼接或改写 `cd`/`Set-Location`；外部命令值用环境变量/参数传递，避免 PowerShell 字符串注入。
6. **测试与门禁**：任何新测试文件必须同时加入 `package.json` 的 `test` 与 `scripts/verify-all.mjs` 的测试清单；每次改动后必须跑 `node core/assemble.mjs` → `node scripts/check-plugin-sync.mjs` → `npm run verify:release`（Observed：`check-plugin-sync` 要求 root 与 `plugin/` 逐字节一致）。
7. **路径与 C 盘偏好**：临时目录/worktree 默认放到仓库同级 `scratch/`（如 `E:\AGY-Office\scratch\worktrees`），不要默认 `os.tmpdir()`；数据目录支持 `STITUO_DATA_DIR` / `EXTERNAL_ORCHESTRATOR_DATA_DIR` 覆盖（默认 `~/.gemini/...` 在 C 盘）。
8. **品牌名已裁决（2026-12-21 用户决定）**：统一使用“哈基米工程队”（英文 HaGemi Crew）。仓库 tracked 文件与 README 已是“哈基米工程队”（Observed：`git grep` 无“哈基米工作队”）；本地 gitignored `AGENTS.md` §1 原写“哈基米工作队”，已同步改正并备份。

---

## 二、P0：立刻见效、零副作用、零 CDP（建议最先落地）

> 落地顺序建议：**P0-3 → P0-4 → P0-1/P0-2（先探针实测）→ P0-5（先手动跑通知脚本）**。

### P0-1：长命令缓存保鲜 Hook（借 `agy-max` + `agy-dart`）

- **目标文件**：`vendor/auto-continue/hooks/cache-guard.mjs`（不是根 `hooks/`）。
- **挂载**：`hooks.json` 的 `PreToolUse` 新增一组 `matcher: "run_command"`，`command: "node ./vendor/auto-continue/hooks/cache-guard.mjs"`，`timeout: 5`。
- **机制**（全部为 **Assumed**，需探针验证）：
  - 宿主是否向 `PreToolUse` 传入 `toolCall:{name,args}` 或 `tool_name/tool_input`（现有 `pre-tool-use.mjs` 同时兼容两者）；
  - 宿主是否接受 PreToolUse 返回的 args 改写（v1 写的 `overwrite` 字段名未验证；先写一个只打印 payload 并原样放行的探针，再试 `overwrite` / `toolInput` 等字段）；
  - 会话 `>= 150,000` Token 或 `stepIdx >= 60` 且非 daemon 长命令时，将 `NotificationTimeoutSeconds` 覆写为 `210`；调用方已传 `>= 1800` 时提升 `IsDaemon: true`。
- **预写代码（v2 修订）**：

```js
#!/usr/bin/env node
// vendor/auto-continue/hooks/cache-guard.mjs
// [Assumed] 宿主对 PreToolUse args 的改写字段名尚未实测；先验证再启用。
// 任何异常 fail-open：输出 {}（现有 pre-tool-use.mjs 的放行契约）。

const CACHE_MIN_TOKENS = Number(process.env.HAGEMI_CACHE_MIN_TOKENS || 150_000);
const CACHE_MIN_STEPS = Number(process.env.HAGEMI_CACHE_MIN_STEPS || 60);
const WAKEUP_SEC = Number(process.env.HAGEMI_CACHE_WAKEUP_SEC || 210);
const DAEMON_PROMOTE_SEC = 1800;

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", () => resolve(""));
  });
}

function allow(extra = {}) {
  // 现有 hook 放行输出 {}；只有实测确认支持字段改写后才返回 extra
  process.stdout.write(JSON.stringify(extra));
}

async function main() {
  const raw = (await readStdin()).trim();
  if (!raw) return allow();

  let payload;
  try { payload = JSON.parse(raw); } catch { return allow(); }

  // 兼容现有 pre-tool-use.mjs 的读取方式
  const tc = payload.toolCall ?? payload.tool_call;
  const toolName = String(tc?.name ?? payload.toolName ?? payload.tool_name ?? payload.name ?? "");
  if (toolName !== "run_command") return allow();

  const args = (tc && tc.args && typeof tc.args === "object" ? tc.args : null)
    || payload.toolInput || payload.tool_input || payload.args || {};
  if (!args || typeof args !== "object") return allow();

  const contextTokens = Number(payload.contextTokens ?? payload.estimatedContextTokens ?? 0);
  const stepIdx = Number(payload.stepIdx ?? payload.step ?? 0);
  const isDaemon = Boolean(args.IsDaemon);
  const currentTimeout = Number(args.NotificationTimeoutSeconds);
  const hasTimeout = Number.isFinite(currentTimeout) && currentTimeout > 0;

  const patch = {};
  if (!isDaemon && hasTimeout && currentTimeout >= DAEMON_PROMOTE_SEC) {
    patch.IsDaemon = true;
  } else if (!isDaemon && (contextTokens >= CACHE_MIN_TOKENS || stepIdx >= CACHE_MIN_STEPS)) {
    if (!hasTimeout || currentTimeout > WAKEUP_SEC) patch.NotificationTimeoutSeconds = WAKEUP_SEC;
  }
  if (Object.keys(patch).length === 0) return allow();

  // [Assumed] 仅在探针实测通过后打开：HAGEMI_HOOK_ARG_OVERWRITE=1
  if (process.env.HAGEMI_HOOK_ARG_OVERWRITE === "1") {
    return allow({ overwrite: { ...args, ...patch } });
  }
  return allow();
}

main().catch(() => allow());
```

- **必须补的测试**：`vendor/auto-continue/test/cache-guard.test.mjs`（或 `vendor/external-orchestrator/test/`）——纯函数抽出后测：`150k/step60` 触发 210s、`>=1800` 提升 daemon、小会话不动、`IsDaemon` 已 true 不动、非法 JSON 输出 `{}`。测试文件加入 `package.json` 与 `scripts/verify-all.mjs`。
- **验收**：先手动 `echo '{"toolCall":{"name":"run_command","args":{"CommandLine":"..."}}}' | node vendor/auto-continue/hooks/cache-guard.mjs` 确认输出 `{}`；再在真实会话里用日志确认宿主是否接受改写。

---

### P0-2：后台空转唤醒拦截 + 零前缀污染约束（借 `agy-dart` + `context-mode`）

- **目标文件**：`vendor/auto-continue/hooks/idle-wakeup-guard.mjs`。
- **挂载**：`hooks.json` 的 `PreInvocation` 追加一条（现有 2 条 PreInvocation 之后，`timeout: 5`）。
- **重要修正（Assumed）**：现有 `PreInvocation` 实现只输出 `{}` 或 `{injectSteps:[...]}`，**没有 `decision:"block"` 的先例**。必须先实测宿主是否接受 PreInvocation 阻断；在验证前，本 hook 默认只做“零注入 + 记录命中”，不阻断（用 `HAGEMI_IDLE_BLOCK_VERIFIED=1` 才输出 block）。
- **输入字段（Assumed，待实测）**：现有 `pre-invocation.mjs` 使用 `payload.lastUserInput`、`conversationId`、`initialNumSteps`；v1 的 `prompt/userMessage/lastUserText`、`hasUndeliveredMessages` 未经证实。
- **预写代码（v2 修订）**：

```js
#!/usr/bin/env node
// vendor/auto-continue/hooks/idle-wakeup-guard.mjs
// PreInvocation: 识别宿主空转唤醒 notice；默认只记录并零注入（输出 {}）。
// [Assumed] 宿主是否接受 PreInvocation decision:"block" 未验证；
// 仅在 HAGEMI_IDLE_BLOCK_VERIFIED=1 时输出 block。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const IDLE_NOTICE_RE = /\[Notice\]\s*The conversation has been idle for\s+\d+[smhd]\s+with background tasks or subagents still running/i;
const COOLDOWN_SEC = Math.max(60, Math.min(1800, Number(process.env.HAGEMI_IDLE_COOLDOWN_SEC || 300)));
const DATA_DIR = process.env.STITUO_DATA_DIR || path.join(os.homedir(), ".gemini", "stitu-o-studio");
const STATE_FILE = path.join(DATA_DIR, "idle-wakeup-state.json");
const BLOCK_ENABLED = process.env.HAGEMI_IDLE_BLOCK_VERIFIED === "1";

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", () => resolve(""));
  });
}

function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, "utf8")); } catch { return {}; }
}

function saveState(state) {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), "utf8");
  } catch { /* 状态写入失败不阻断宿主 */ }
}

async function main() {
  const raw = (await readStdin()).trim();
  if (!raw) return process.stdout.write("{}");

  let payload;
  try { payload = JSON.parse(raw); } catch { return process.stdout.write("{}"); }

  const promptText = String(payload.lastUserInput ?? payload.prompt ?? payload.userMessage ?? payload.lastUserText ?? "");
  const convId = String(payload.conversationId || "global");
  const hasUndelivered = Boolean(payload.hasUndeliveredMessages); // [Assumed]

  if (IDLE_NOTICE_RE.test(promptText) && !hasUndelivered) {
    const now = Date.now();
    const state = loadState();
    const lastAt = Number(state[convId]?.lastBlockedAt || 0);
    if (now - lastAt >= COOLDOWN_SEC * 1000) {
      state[convId] = { lastBlockedAt: now, count: Number(state[convId]?.count || 0) + 1 };
      saveState(state);
      if (BLOCK_ENABLED) {
        return process.stdout.write(JSON.stringify({
          decision: "block",
          reason: "empty_idle_wakeup_suppressed",
          systemMessage: ""
        }));
      }
    }
  }

  // 热态零注入：与现有 pre-invocation.mjs 的“无注入”输出保持一致
  process.stdout.write("{}");
}

main().catch(() => process.stdout.write("{}"));
```

- **必须补的测试**：正则命中/不命中、冷却内不重复记录、冷却后可再次记录、`HAGEMI_IDLE_BLOCK_VERIFIED=1` 才输出 block、非法 JSON 输出 `{}`。
- **验收**：真实会话里确认“空转唤醒”是否真的是 `lastUserInput` 文本；若宿主字段不是文本，需要先采集一次 payload 再改实现。

---

### P0-3：`compact-return.mjs` 对齐 UTF-8 `8,800 B` 字节硬帽（借 `agy-fast` + `agy-dart`）

- **目标文件**：`vendor/external-orchestrator/lib/compact-return.mjs`（现有 135 行，`applyCompactReturn(result, store)`）。
- **现状（Observed）**：按档位 `TIER_RETURN_BUDGET[mode]` 以 JS `.length`（UTF-16 code units）截断，`safeSlice` 防代理对；无 UTF-8 字节帽；无 compact-return 单测。
- **v2 修正**：8,800 B 是 **Assumed**（宿主 ~10 KB 阈值待实测）。如果宿主统计包含 JSON 包装/MCP 回包，应把 `MAX_INLINE_UTF8_BYTES` 降到 8,400 或把包装字节计入预算；先写测试测量 `applyCompactReturn` 返回对象的实际 JSON 字节数。
- **预写代码（v2 修正版，替换 v1 的 `clampUtf8Bytes` / `sliceUtf8Safe` / `allocateDynamicBudget`）**：

```js
export const MAX_INLINE_UTF8_BYTES = 8800; // [Assumed] 宿主阈值待实测校准
const HEAD_BYTES_RATIO = 0.35;
const FOLD_MARKER = "\n…[中间输出已按字节帽折叠]…\n";

function isContinuationByte(b) {
  return (b & 0xc0) === 0x80;
}

// 返回 <= pos 的最大 UTF-8 字符边界
function floorUtf8Boundary(buf, pos) {
  let k = Math.max(0, Math.min(pos, buf.length));
  if (k === 0 || k === buf.length) return k;
  if (!isContinuationByte(buf[k])) return k; // buf[k] 是新字符起始
  while (k > 0 && isContinuationByte(buf[k])) k--;
  return k; // 回到被截断字符的起始位置
}

// 返回 >= pos 的最小 UTF-8 字符边界
function ceilUtf8Boundary(buf, pos) {
  let k = Math.max(0, Math.min(pos, buf.length));
  if (k === 0 || k === buf.length) return k;
  if (!isContinuationByte(buf[k])) return k;
  while (k < buf.length && isContinuationByte(buf[k])) k++;
  return k;
}

export function sliceUtf8Safe(buf, start, end) {
  const s = ceilUtf8Boundary(buf, start);
  const e = floorUtf8Boundary(buf, end);
  if (e <= s) return "";
  return buf.subarray(s, e).toString("utf8");
}

/**
 * 保证返回结果的 UTF-8 字节数 <= maxBytes。
 * 语义：未超限时原样返回（不附 note）；发生折叠时才附 note（note 计入预算）。
 */
export function clampUtf8Bytes(text, maxBytes = MAX_INLINE_UTF8_BYTES, note = "") {
  const src = String(text ?? "");
  const srcBuf = Buffer.from(src, "utf8");
  const limit = Math.max(0, Math.floor(Number(maxBytes) || 0));
  if (srcBuf.length <= limit) return src;
  if (limit === 0) return "";

  let noteStr = String(note || "");
  let noteBytes = Buffer.byteLength(noteStr, "utf8");
  const markerBytes = Buffer.byteLength(FOLD_MARKER, "utf8");

  // 放不下 note 时优先保留正文，丢弃 note
  if (limit - noteBytes < markerBytes + 2) {
    noteStr = "";
    noteBytes = 0;
  }
  const usable = limit - noteBytes - markerBytes;
  if (usable <= 0) {
    // 连标记都放不下：按字节硬切正文（仍不截断多字节字符）
    return sliceUtf8Safe(srcBuf, 0, limit) + noteStr;
  }

  const headTarget = Math.floor(usable * HEAD_BYTES_RATIO);
  const tailTarget = usable - headTarget;

  const head = sliceUtf8Safe(srcBuf, 0, headTarget);
  const headBytes = Buffer.byteLength(head, "utf8");
  const leftover = Math.max(0, headTarget - headBytes); // 头部分界回退省下的字节转给尾部

  const tailBudget = tailTarget + leftover;
  const tailStart = ceilUtf8Boundary(srcBuf, Math.max(0, srcBuf.length - tailBudget));
  const tail = srcBuf.subarray(tailStart).toString("utf8");

  return `${head}${FOLD_MARKER}${tail}${noteStr}`;
}

/**
 * 按条目分配 maxBytes（保证 sum(maxBytes) <= totalBytes）。
 * 约定：x.ok === true 为通过项（上限 passCap，按实际 text 字节占用）；其余为失败项，均分剩余。
 */
export function allocateDynamicBudget(items, totalBytes = MAX_INLINE_UTF8_BYTES, { passCap = 240 } = {}) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return [];
  const total = Math.max(0, Math.floor(Number(totalBytes) || 0));
  const passItems = list.filter((x) => x && x.ok === true);
  const failItems = list.filter((x) => !x || x.ok !== true);

  const passNeed = passItems.map((x) => Math.min(passCap, Buffer.byteLength(String(x.text ?? ""), "utf8")));
  const passSum = passNeed.reduce((a, b) => a + b, 0);

  if (passSum >= total) {
    // 通过项已占满预算：按比例压缩，失败项为 0
    let cursor = 0;
    return list.map((x) => {
      if (!x || x.ok !== true) return { ...x, maxBytes: 0 };
      const need = passNeed[cursor++];
      const alloc = passSum > 0 ? Math.floor((need / passSum) * total) : 0;
      return { ...x, maxBytes: alloc };
    });
  }

  const remaining = total - passSum;
  const perFail = failItems.length ? Math.floor(remaining / failItems.length) : 0;
  let passCursor = 0;
  return list.map((x) => {
    if (x && x.ok === true) {
      const alloc = passNeed[passCursor++];
      return { ...x, maxBytes: alloc };
    }
    return { ...x, maxBytes: perFail };
  });
}
```

- **接入 `applyCompactReturn` 时注意**：在最终返回前对主文本字段调用 `clampUtf8Bytes`，并确认 `fullLogPath` / `originalChars` 等包装字段也计入宿主 10 KB 限制（`[Assumed]` 需实测）。落盘失败时现有逻辑 `compactSkipped:"log-write-failed"` 保持不截断。
- **必须补的测试**：`vendor/external-orchestrator/test/compact-return.test.mjs`——
  - 纯中文、纯 emoji、中英混排、JSON 混排、`maxBytes` 极小、带 note；断言 `Buffer.byteLength(out,"utf8") <= maxBytes` 且不含 `\uFFFD`（乱码替换符）；
  - `allocateDynamicBudget` 总和 `<= totalBytes`，全 pass / 全 fail / 混合 / 空数组；
  - `applyCompactReturn` 返回对象整体 JSON 字节数（记录实测值，用于校准 8,800 或 8,400）。
  - **注册**：把该测试文件加入 `package.json` 的 `test` 与 `scripts/verify-all.mjs` 列表（两处都要）。

---

### P0-4：轻量行为规则补丁（融合 `agy-fast-io` + `Harness Kit`，零代码开销）

- **目标文件**：合入 `vendor/external-orchestrator/rules/AGENTS.md`（已有 tracked 文件；若希望同时作用于 orbit，可合入 `vendor/azure-orbit/rules/AGENTS.md`）。**不要新建根 `rules/AGENTS.md`**（不存在，也不会被复制进 `plugin/`）。
- **v2 修正**：改用 Windows PowerShell 5.1 写法；不假定 `grep`（可用 `rg` 前先探测）；不使用 `&&`、`||`、`2>/dev/null`。
- **规则片段（v2，PowerShell 版）**：

```markdown
## 省轮次与验收规则（HaGemi Fast-IO）

1. **定位分工**：单次快速只读定位优先用 `Select-String -Path core\*.mjs,assets\*.js,vendor\*\*.mjs -Pattern 'Pattern'`（或先 `Get-Command rg` 确认存在后用 `rg`）；禁止搜索 `.`、`node_modules`、`plugin/` 镜像；禁止使用 `&&`、`||`、`grep`、`2>/dev/null` 等 POSIX 写法。跨文件/多关键词批处理才调 `so_worker_execute` 或 MCP 批工具。
2. **切片尺寸**：命中后同轮并行 `read_file`，默认读 `150–200` 行；文件 `<= 300` 行一次读完；相邻切片间距 `< 200` 行直接合并，禁止连续 30 行碎读或重复读未改动文件。
3. **唯一命中免回读**：当 `Select-String` 命中行已唯一锚定编辑位置时，直接 `edit_file`，不要多花一轮 `read_file`。
4. **机械批量替换**：`>= 5` 个文件的同模式机械替换，写 1 个临时 Node 脚本执行后立即删除，不连发 N 次 `edit_file`。
5. **构建与测试合并**：测试/检查命令用 PowerShell 分号串联并检查退出码，例如 `node core/assemble.mjs; if ($LASTEXITCODE -eq 0) { node scripts/check-plugin-sync.mjs }; if ($LASTEXITCODE -eq 0) { npm run verify:release }`；输出用 `Select-Object -Last 20` 控制回显。
6. **Red→Green 闭环（非微小改动）**：新增功能或修 Bug 时，先补一条能复现问题的失败测试/断言，再改业务代码，最后跑门禁验证。
7. **结论优先**：普通排错与问答回复控制在 `<= 1,500` 字以内，先给结论再列关键证据，不复述大段代码。
```

- **注意**：改完规则文件后必须 `node core/assemble.mjs` + `node scripts/check-plugin-sync.mjs`；若 `plugin/` 中规则文件同步失败，`verify:release` 会拦截。规则中的品牌/称呼需先按 §1.2 第 8 条统一。

---

### P0-5：零上下文长任务完成提醒（借 `AGYTaskChime`）

- **目标文件**：新增 `vendor/auto-continue/hooks/task-notify.mjs`（**纯导出函数，不自己写 stdout**），并在现有 `vendor/auto-continue/hooks/stop.mjs` 内调用（不新增第二个 Stop hook，不改 `res.output` 输出契约）。
- **v2 修正**：
  - `stop.mjs` 的 payload 现有字段：`last_assistant_message`/`assistant_message`/`output`/`stop_hook_active`；`durationMs`/`terminationReason`/`fullyIdle`/`conversationId` 是否存在于 Stop payload 为 **Assumed**，需打印一次真实 payload 确认，缺失时降级为不通知或只按 `stop_hook_active` 判断；
  - Windows 通知必须 `Add-Type -AssemblyName System.Windows.Forms` 与 `System.Drawing`，并在 `ShowBalloonTip` 后 `Start-Sleep -Milliseconds 5000; $n.Dispose()`，否则气泡会随 PowerShell 退出立即消失；
  - **实测提醒**：Windows 11 开启“专注助手/勿扰模式”时，托盘气泡会被系统静默抑制；验收 §7 时需先确认系统通知开关，必要时用控制台日志/声音兜底验证；
  - `spawn` 失败通过异步 `'error'` 事件抛出，必须挂 `child.on("error", () => {})`（否则 Linux 缺 `notify-send` 等场景可能触发未处理错误）；
  - 标题/正文通过环境变量传给 PowerShell，避免引号/换行注入；
  - 保持 `HAGEMI_NOTIFY_OFF=1`、`notify-mute.json` 静音配置；默认数据目录 `~/.gemini/stitu-o-studio`（支持 `STITUO_DATA_DIR` 覆盖到 E 盘）。
- **预写代码（v2 修订）**：

```js
// vendor/auto-continue/hooks/task-notify.mjs
// 仅导出函数；由 vendor/auto-continue/hooks/stop.mjs 在输出 res.output 之前调用。
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MIN_DURATION_MS = Math.max(5_000, Number(process.env.HAGEMI_NOTIFY_MIN_MS || 45_000));
const DATA_DIR = process.env.STITUO_DATA_DIR || path.join(os.homedir(), ".gemini", "stitu-o-studio");
const MUTE_FILE = path.join(DATA_DIR, "notify-mute.json");

function isMuted(convId) {
  try {
    const m = JSON.parse(fs.readFileSync(MUTE_FILE, "utf8"));
    return Boolean(m?.global || (convId && m?.sessions?.[convId]));
  } catch { return false; }
}

function notifyOs(title, body) {
  const t = String(title || "HaGemi Crew").slice(0, 60);
  const b = String(body || "任务已完成").slice(0, 120);
  if (process.platform === "win32") {
    const ps = [
      "Add-Type -AssemblyName System.Windows.Forms;",
      "Add-Type -AssemblyName System.Drawing;",
      "$n = New-Object System.Windows.Forms.NotifyIcon;",
      "$n.Icon = [System.Drawing.SystemIcons]::Information;",
      "$n.Visible = $true;",
      "$n.ShowBalloonTip(3000, $env:HAGEMI_NOTIFY_TITLE, $env:HAGEMI_NOTIFY_BODY, [System.Windows.Forms.ToolTipIcon]::Info);",
      "Start-Sleep -Milliseconds 5000;",
      "$n.Dispose()"
    ].join(" ");
    const child = spawn("powershell", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: { ...process.env, HAGEMI_NOTIFY_TITLE: t, HAGEMI_NOTIFY_BODY: b }
    });
    child.on("error", () => {});
    child.unref();
  } else if (process.platform === "darwin") {
    const child = spawn("osascript", ["-e", 'display notification (system attribute "HAGEMI_NOTIFY_BODY") with title (system attribute "HAGEMI_NOTIFY_TITLE") sound name "Glass"'], {
      detached: true, stdio: "ignore",
      env: { ...process.env, HAGEMI_NOTIFY_TITLE: t, HAGEMI_NOTIFY_BODY: b }
    });
    child.on("error", () => {});
    child.unref();
  } else {
    const child = spawn("notify-send", [t, b], { detached: true, stdio: "ignore" });
    child.on("error", () => {});
    child.unref();
  }
}

export function maybeNotifyStop(payload) {
  try {
    if (process.env.HAGEMI_NOTIFY_OFF === "1") return;
    const convId = String(payload?.conversationId || "");
    if (isMuted(convId)) return;
    if (payload?.fullyIdle === false) return; // [Assumed]

    const durationMs = Number(payload?.durationMs || 0);          // [Assumed]
    const reason = String(payload?.terminationReason || "");      // [Assumed]
    const isError = reason === "ERROR";
    if (isError || durationMs >= MIN_DURATION_MS) {
      notifyOs(
        isError ? "HaGemi Crew · 任务异常" : "HaGemi Crew · 任务完成",
        isError ? "检测到执行异常中断，请查看控制台。" : `耗时 ${Math.round(durationMs / 1000)}s，已回到空闲状态。`
      );
    }
  } catch { /* 通知失败绝不影响 Stop 输出 */ }
}
```

- **`stop.mjs` 集成点（示意）**：在 `handleStop` 拿到 `res` 后、`process.stdout.write(...res.output)` 之前：`import { maybeNotifyStop } from "./task-notify.mjs";` → `try { maybeNotifyStop(payload); } catch {}`。确保 `payload` 变量是已解析的输入对象。
- **测试**：抽出纯逻辑（`shouldNotify(payload, now)`）测 `HAGEMI_NOTIFY_OFF=1`、mute、短耗时、错误原因；PowerShell 分支可只做参数/环境变量拼装测试，不做真实弹窗测试。

---

## 三、P1：中高改动、彻底压低固定税与并发返工率

### P1-1：MCP 工具分层（Eager / Lazy）+ Canonical `tools/list` + Turn-0 预算门禁（借 `agy-dart` + `agy-fast`）

- **现状（Observed）**：
  - `mcp-server.mjs` 的 `getTools()` = `agyAdapter.listTools()` + `router.getRoutes()`（`TOOL_ROUTES` 21 条）+ `ROOM_MCP_TOOLS`（5 条，`core/chatroom-mcp.mjs`），README 徽章为 **26**；
  - `tools/list` 每次返回全部工具，缓存于 `toolsCache`；`capabilities: { tools: {} }`，没有 `notifications/tools/list_changed`；
  - 启动日志已改为动态数量（Observed，2026-12-21：`mcp-server.mjs` L140–142 `readyTools = (await getTools()).length`，不再是 `ready: 20 tools`）。
- **v2 修正**：
  - **Lazy 分层暂停**：宿主是否支持按需拉取/动态通知未知；如果只过滤 `tools/list`，未暴露的工具宿主根本调不到。先只做 **canonical 排序 + 真实 schema 字节/token 预算门禁**；Lazy 作为后续实验（需先实测宿主 `notifications/tools/list_changed` 支持）。
  - v1 的 `check-prefix-budget.mjs` 是空壳（`eagerTools: []`、`TOOL_TIER_MAP` 未引用、`rules/AGENTS.md` 不存在→永远通过）。v2 改为从 `mcp-server.mjs` 真实取 `tools/list`，**取不到工具或工具数为 0 直接失败**；规则文本从 `vendor/external-orchestrator/rules/AGENTS.md`、`vendor/azure-orbit/rules/AGENTS.md` 读取；统计全部 26 个工具（若 Lazy 未落地）或 eager 集合。
  - 阈值：先测量当前 26 工具 + 规则的 baseline；若 baseline 已超 4,000 估算 token，则把门禁改为“不得高于已记录 baseline”，并在文档更新 baseline，不要用假数据通过。**实测（Observed，2026-12-21，P0-4 规则合并后）**：26 工具 schema = 5,333 tokens（22,223 B）、规则 = 1,299 tokens（5,793 B），合计 **6,632 tokens**，已超 4,000；门禁已按“≤ 6,632 baseline”落地（`scripts/check-prefix-budget.mjs` 的 `RECORDED_BASELINE_TOKENS = 6632`），并硬校验 `toolCount === 26`、canonical 排序、两份规则文件存在且非空；上调 baseline 必须同步改脚本常量与本行。
- **预写代码（v2，`scripts/check-prefix-budget.mjs` 核心）**：

```js
#!/usr/bin/env node
// scripts/check-prefix-budget.mjs
// 真实读取 mcp-server.mjs 的 tools/list，校验 canonical 排序并统计 Turn-0 估算开销。

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAX_TURN0_TOKENS = Number(process.env.HAGEMI_MAX_TURN0_TOKENS || 4000);
const RULE_FILES = [
  "vendor/external-orchestrator/rules/AGENTS.md",
  "vendor/azure-orbit/rules/AGENTS.md",
];

export function stableSortObject(val) {
  if (Array.isArray(val)) return val.map(stableSortObject);
  if (val && typeof val === "object") {
    const out = {};
    for (const k of Object.keys(val).sort()) out[k] = stableSortObject(val[k]);
    return out;
  }
  return val;
}

export function estimateTokens(text) {
  const s = String(text || "");
  const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  const ascii = s.length - cjk;
  return Math.ceil(cjk / 1.5 + ascii / 3.8); // 估算值，非精确 tokenizer
}

// 用 JSON-RPC 探针获取真实 tools/list；失败抛错（禁止空列表通过）
export function fetchToolsFromMcpServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, "mcp-server.mjs")], {
      cwd: ROOT, stdio: ["pipe", "pipe", "pipe"]
    });
    let buf = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error("tools/list timeout")); }, 15000);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id === 1) {
          if (msg.error) {
            clearTimeout(timer);
            child.kill();
            return reject(new Error(msg.error.message || "initialize failed"));
          }
          // 严格 MCP 状态机：收到 initialize 响应后再发 notifications/initialized，随后才发 tools/list
          child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
          child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }) + "\n");
        } else if (msg.id === 2) {
          clearTimeout(timer);
          child.kill();
          resolve(msg.result?.tools || []);
        }
      }
    });
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.stdin.write(JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "prefix-budget", version: "1.0.0" } }
    }) + "\n");
  });
}

export async function main() {
  const tools = await fetchToolsFromMcpServer();
  if (!tools.length) throw new Error("tools/list returned 0 tools");

  const canonical = stableSortObject(tools);
  const schemaText = JSON.stringify(canonical);
  const rulesText = RULE_FILES
    .map((f) => path.join(ROOT, f))
    .filter((p) => fs.existsSync(p))
    .map((p) => fs.readFileSync(p, "utf8"))
    .join("\n");
  if (!rulesText) throw new Error("no rule file found: " + RULE_FILES.join(", "));

  const schemaTokens = estimateTokens(schemaText);
  const ruleTokens = estimateTokens(rulesText);
  const totalTokens = schemaTokens + ruleTokens;
  const report = {
    ok: totalTokens <= MAX_TURN0_TOKENS,
    maxTokens: MAX_TURN0_TOKENS,
    toolCount: tools.length,
    schemaTokens,
    ruleTokens,
    totalTokens
  };
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
```

- **注意**：探针会启动 `mcp-server.mjs`（包括 sidecar/spa 初始化）；更干净的做法是在 `mcp-server.mjs` 增加 `--dump-tools` 参数（打印 `getTools()` 后退出，不启动 sidecar），脚本优先走该模式。此改动需同步 `plugin/`。
- **接入**：把 `node scripts/check-prefix-budget.mjs` 加进 `scripts/verify-all.mjs` 的步骤；启动日志已为动态数量；确认 26 个工具全部暴露且顺序稳定。
- **后续（暂缓）**：等实测宿主支持 `notifications/tools/list_changed` 后，再在 `mcp-server.mjs` 做 eager 子集 + lazy 动态通知；届时补 MCP 协议层测试。

---

### P1-2：三维读去重 + 失败编辑自动解锁 + 重复读图去重 Hook（借 `agy-dart` + `agy-max` + `agy-tune`）

- **目标文件**：`vendor/external-orchestrator/hooks/read-dedup-guard.mjs`。
- **挂载**：`hooks.json` 需要新增 `PreToolUse` matcher（`read_file` 等实际工具名）与 **`PostToolUse`** 事件（当前 hooks.json 无 PostToolUse，Observed）。
- **v2 必改点**：
  1. **字段对齐**：现有 `pre-tool-use.mjs` 读 `payload.toolCall ?? payload.tool_call` → `{name,args}`，或 `tool_name ?? toolName ?? name ?? tool`；v1 的 `payload.event`、`payload.stepIdx`、`payload.turnIdx`、`payload.contextTokens`、`payload.checkpointOffset` 均未证实，需先采集真实 payload；
  2. **去重 key 补 `ByteOffset`**：本会话 `read_file` schema 为 `Path/StartLine/EndLine/ByteOffset`，v1 只用 `StartLine/EndLine`，会误伤不同字节偏移的读取；
  3. **PostToolUse 成功判定**：v1 用 `payload.ok !== false && !payload.error`，字段未证实；需按真实 PostToolUse payload 适配（可能是 `toolResponse`/`result`）；
  4. **compact 后必须重置**：`/compact` 后旧内容已被压缩，去重会让模型无法重读。必须检测 compact（宿主事件字段优先；否则用 `contextTokens` 显著回落，如 `tokens + 20_000 < prev.tokens` 作为近似）并清空该会话 reads；
  5. **Windows 指纹**：`fs.statSync().ino` 在 Windows 可能为 0，不用 ino 作为唯一依据；用 `size:mtimeMs`（必要时加内容 sha1 前 12 位，仅对图片）；
  6. **防死循环**：同一 key 连续 deny 超过 3 次自动放行并重置计数（fail-open），避免模型反复重试；
  7. **热暂停与逃生**：`<DATA_DIR>/read-guard.pause` 或 `HAGEMI_READ_GUARD=off` 立即放行；状态文件写临时文件后 rename（原子写），并按会话/时间清理过期记录；
  8. **状态目录**：`STITUO_DATA_DIR` 或 `EXTERNAL_ORCHESTRATOR_DATA_DIR` 覆盖；默认 `~/.gemini/stitu-o-studio`（C 盘，需支持改到 E 盘）。
- **关键修正片段**：

```js
// 关键修正片段（放入 PreToolUse 检查函数内）
import fs from "node:fs";

export function inspectReadGate({ args, prev, sess, tokens, absPath }) {
  const rangeKey = `${args.StartLine ?? "all"}-${args.EndLine ?? "all"}-${args.ByteOffset ?? 0}`;
  const key = `${absPath}|${rangeKey}`;

  function fileFingerprint(p) {
    const st = fs.statSync(p);
    // Windows 下 st.ino 可能为 0，改用 size + mtimeMs
    return `${st.size}:${Math.floor(st.mtimeMs)}`;
  }

  // 单测或调用方未传前态时直接放行（此前直接读 prev.tokens 会抛 TypeError）
  if (!prev) return { key, decision: "allow", fp: fileFingerprint(absPath) };

  // compact 近似检测（真实字段待实测）
  const compacted = tokens > 0 && prev.tokens > 0 && tokens + 20_000 < prev.tokens;
  if (compacted) {
    delete sess.reads[key];
    return { key, decision: "allow", fp: fileFingerprint(absPath) };
  }

  // 连续 deny 上限：超过 3 次自动放行并重置计数
  if ((prev.denies || 0) >= 3) {
    delete sess.reads[key];
    return { key, decision: "allow", fp: fileFingerprint(absPath) };
  }
  return {
    key,
    decision: "deny",
    fp: fileFingerprint(absPath),
    denies: (prev.denies || 0) + 1
  };
}
```

- **必须补的测试**：`vendor/external-orchestrator/test/read-dedup-guard.test.mjs`——同范围重读 deny、文件修改后放行、compact 近似后放行、`ByteOffset` 不同放行、编辑失败解锁、连续 deny 3 次后放行、暂停文件放行。测试同时登记两处清单。
- **落地状态（Observed，2026-12-21）**：已实现 `vendor/external-orchestrator/hooks/read-dedup-guard.mjs`（9 条单测全过），`hooks.json` 已挂载 PreToolUse `read_file|view_file` 与 PostToolUse 编辑工具（`--post`）；默认 enforce，支持 `HAGEMI_READ_GUARD=off`/`observe` 与 `<DATA_DIR>/read-guard.pause`，状态原子写、12h/20 会话清理、图片指纹含 sha1 前 12 位；Run 9 实测宿主 PreToolUse payload `toolCall.name="read_file"` 命中该 matcher（CLI init 显示名为 `view_file`，保留别名覆盖）；宿主已安装插件的 `hooks.json` 已同步为完整挂载（重启会话生效）。

---

### P1-3：Git Worktree 并发隔离（借 `Antigravity Codex Monitor` / `Ajia Harness`）

- **目标文件**：新增 `vendor/external-orchestrator/lib/worktree-sandbox.mjs`；**原全仓无 `useWorktree` 实现（Observed），2026-12-21 已落地库层并接入 `executor.mjs` / MCP schema（默认 `false`）**。
- **v2 修正**：
  1. **根目录移到 E 盘/仓库同级**：`const DEFAULT_ROOT = process.env.HAGEMI_WORKTREE_ROOT || path.join(path.dirname(root), "scratch", "worktrees");`（对 `E:\AGY-Office\AGY-Tools` 即 `E:\AGY-Office\scratch\worktrees`；不要默认 `os.tmpdir()`）；
  2. **依赖与 gitignored 文件**：新 worktree 没有 `node_modules/`、`plugin/`、`AGENTS.md`、`docs/`；运行测试前需 `npm ci` 或用 Windows junction 链接主仓 `node_modules`（`New-Item -ItemType Junction -Path <wt>\node_modules -Target <root>\node_modules`；junction 对 git 来说在 gitignored 目录内，不污染 status）；
  3. **合并回主树**：`git diff` 不包含未跟踪新文件，需先 `git -C <wt> add -N -- .`（或 `git add -A` 后 `git diff --cached`）再输出 patch；主仓用 `git apply --3way` 或人工审阅合并；冲突/失败要保留 worktree 供排查；
  4. **清理与并发**：`removeWorkerWorktree` 检查 dirty（非 `--force` 不删）、失败时 `git worktree prune`；增加并发上限（如默认 2）与超时清理；`safeId` 限制长度（<= 48）并做字符过滤；
  5. **路径映射**：worker 的 `cwd` 是 worktree，`allowedPaths`/`verifyCommand` 的路径需要映射到 worktree 内；不得把主仓绝对路径直接传给 worker；
  6. **集成**：若要接 `executor.mjs`，需在 `worker_execute`/`worker_generate` 的 MCP schema 增加 `useWorktree` 参数并补测试；在此之前只在库层提供 API（2026-12-21 已完成接入，见落地状态）。
- **预写代码（v2 关键修正）**：

```js
// vendor/external-orchestrator/lib/worktree-sandbox.mjs
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

export function createWorkerWorktree(repoCwd, runId) {
  const root = git(repoCwd, ["rev-parse", "--show-toplevel"]);
  const safeId = String(runId || Date.now()).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48);
  const baseDir = process.env.HAGEMI_WORKTREE_ROOT || path.join(path.dirname(root), "scratch", "worktrees");
  fs.mkdirSync(baseDir, { recursive: true });
  const wtPath = path.join(baseDir, safeId);
  const branch = `hagemi-wt/${safeId}`;
  git(root, ["worktree", "add", "-b", branch, wtPath, "HEAD"]);
  return { root, wtPath, branch };
}

export function collectWorktreePatch(wtPath) {
  git(wtPath, ["add", "-N", "--", "."]); // 让未跟踪新文件进入 diff
  const status = git(wtPath, ["status", "--short"]);
  const patch = git(wtPath, ["diff", "--binary", "HEAD"]);
  return { status, patch, hasChanges: Boolean(status) };
}

export function removeWorkerWorktree(root, wtPath, branch, { force = false, deleteBranch = true } = {}) {
  const args = ["worktree", "remove", ...(force ? ["--force"] : []), wtPath];
  try { git(root, args); } catch { /* 交给调用方决定是否 force */ }
  if (deleteBranch && branch) {
    try { git(root, ["branch", "-D", branch]); } catch { /* 分支可能已合并/不存在 */ }
  }
  try { git(root, ["worktree", "prune"]); } catch { /* 忽略 */ }
}
```

- **必须补的测试**：在 E 盘临时目录创建一次性 git 仓库（`git init` + 初始 commit），验证：创建/改文件/收集 patch/应用 patch/删除、dirty 不 force 不删除、`safeId` 长度与非法字符、并发两个 worktree 互不干扰。测试放 `vendor/external-orchestrator/test/worktree-sandbox.test.mjs` 并登记两处清单。
- **落地状态（Observed，2026-12-21）**：库层 `vendor/external-orchestrator/lib/worktree-sandbox.mjs` 已落地（`createWorkerWorktree` 默认根 `path.dirname(root)/scratch/worktrees` 或 `HAGEMI_WORKTREE_ROOT`、并发上限默认 2、`safeId` ≤48 字符过滤且非 ASCII 折叠追加短哈希防撞名；`collectWorktreePatch` 在 `node_modules` 已被 `.gitignore` 忽略时改用 `git add -N -- .`，避开 Git for Windows 对 ignored pathspec 的报错，未忽略时仍带 `:(exclude)node_modules`；`applyWorktreePatch` 优先 `--3way` 再回退普通 `git apply`；`removeWorkerWorktree` 非 force 遇 dirty 抛 `WORKTREE_DIRTY` 保留、删除前仅解除 `node_modules` junction 链接、失败 `git worktree prune` 且不删分支；另有 `cleanupTimedOutWorktrees`、`linkNodeModules`/`unlinkNodeModules`、`mapPathToWorktree(s)`）。**接入层已落地**：`executor.mjs` 的 `prepareWorkerTask`/`executeWorkerTask` 支持 `useWorktree`（默认 `false`，仅 `edit`/`full`，要求 cwd 位于 Git 仓库内；自动创建 worktree、挂主仓 `node_modules` junction、改写 `allowedPaths`/`verifyCommand`/任务文本/`systemHint`/`contextFiles` 中的主仓绝对路径；完成时收集 patch 落 `<dataDir>/worktree-patches/<runId>.patch` 并 apply 到主仓后删除 worktree 与分支；abort/error/apply 失败保留 worktree 供排查；worktree 运行禁用文件快照，run 记录保留主仓 `cwd` 与原始 `verifyCommand`）。MCP schema 已给 `worker_execute`/`worker_generate` 增加 `useWorktree`（`worker_generate` 无 cwd/文件系统，传 `true` 返回 `WORKTREE_UNSUPPORTED`）；`background-runs.mjs` 的 `worker_wait` 投影保留 `worktree` 摘要。测试：`worktree-sandbox.test.mjs` 8 条 + `worktree-integration.test.mjs` 5 条（后台派单 patch 应用与路径改写、双 worktree 并发互不干扰并合并、abort 保留 dirty worktree、apply 冲突不污染主仓、模式/非 Git/`worker_generate` 守卫与默认路径回归）全过并已双处注册。真实宿主探针仍属 §7 NOT RUN。

---

### P1-4：离线 `transcript.jsonl` 配额与思考燃烧审计（借 `agy-fast` + `agy-dart`）

- **目标文件**：新增 `scripts/audit-quota.mjs`（当前不存在，Observed）。
- **Windows 入口判断**：脚本主入口必须用 `pathToFileURL(process.argv[1]).href` 与 `import.meta.url` 比较，勿用 `file://${process.argv[1]}` 字符串拼接。
- **已核实（Observed）**：文档称“账本写死 0.75 估算系数”属实——`vendor/external-orchestrator/lib/store.mjs` L332、L2127、L2245 使用 `Math.round(tTok * 0.75)`。
- **仍为 Assumed 的部分**：
  - 本机 Antigravity `transcript.jsonl` 的实际路径与 JSONL 字段（`timestamp`、`usage.promptTokens/cachedTokens/thinkingTokens/completionTokens`）未验证；`thinkingTokens` 是否存在于真实 transcript 待查；
  - `gapsOver60s` 只能统计**带 usage 的请求行**之间的时间差（先过滤掉 tool 输出行/纯文本行），不能按任意行时间戳差；
  - `cacheHitRatePct = cachedTokens / promptTokens` 需先确认 promptTokens 是否包含 cachedTokens、是否为 0（除零保护）；`thinking_burn` 的分母口径在文档中固定为 `thinking/(thinking+completion)`。
- **落地前必须补**：找一份真实 transcript 样本（请用户提供路径或从宿主日志目录采样），先跑一个只打印 schema/字段分布的小脚本，确认后再实现聚合；脚本需支持 `--json` 与退出码 0；补样例 JSONL 单测 `scripts/audit-quota.test.mjs` 并接入 `package.json`/`verify-all.mjs`。
- **预写代码保留 v1 结构，但修改**：
  - 时间戳兼容秒/毫秒（`ts < 1e12 ? ts * 1000 : ts`）；
  - 仅对 `p + o + th > 0` 的行更新 `lastTs` 和判断 gap；
  - 跳过 `promptTokens <= 0` 的缓存率计算；
  - 输出增加 `sampleRows` 与 `warnings`（字段缺失提示）。
- **落地状态（Observed，2026-12-21）**：`scripts/audit-quota.mjs` 已落地（只读本地文件，无网络/无子进程；显式传入路径或自动发现 `~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl` 最新文件；入口判断用 `pathToFileURL(path.resolve(process.argv[1])).href`；支持 `--json` / `--root`，成功退出码 0、缺失/不可读退出码 1）。**真实 schema 与假设不同（Observed）**：真实行用 `created_at`（ISO 字符串）、顶层 `input_tokens` / `cache_read_tokens` / `output_tokens`，`thinking` 是文本字符串；**没有** `usage.*` 与 `thinkingTokens`。实测 1988/2063 个 token 行 `cache_read_tokens > input_tokens`，故真实 schema 按 `input_tokens` = 未命中缓存输入、`promptTok = input + cache_read` 计算，`cacheHitRatePct = cachedTok / promptTok`（真实样本 95.7%）；原假设的 `timestamp + usage.promptTokens/cachedTokens/thinkingTokens/completionTokens` 仍兼容（promptTokens 视为已含 cached；`thinkingTokens >= 30000` 且 `thinking/(thinking+completion) >= 0.6` 才计 `thinkingBurnAlerts`，缺 thinkingTokens 时只告警 `THINKING_TOKENS_ABSENT` 不伪造 token）。`gapsOver60s` 只统计带 token 行之间的时间差（跳过 tool 输出/纯文本行），`promptTokens <= 0` 跳过缓存率且除零保护；输出含 `rowsTotal/malformedRows/tokenRows/promptTok/cachedTok/uncachedTok/outputTok/thinkingTok/cacheHitRatePct/gapsOver60s/maxGapSec/thinkingBurnAlerts/thinkingTextRows/thinkingChars/firstAt/lastAt/spanHours/tokenRowsByType/topModels/schema/sampleRows/warnings`。真实样本实测（Observed，2026-12-21，本机 `transcript.jsonl` 30561 行 / 54.2 MB）：tokenRows=2063、promptTok=456,898,860、cachedTok=437,101,705、uncachedTok=19,797,155、outputTok=1,686,482、cacheHitRatePct=95.7、gapsOver60s=305、maxGapSec=67412、spanHours=104.97、thinkingTextRows=848、thinkingChars=338467、thinkingTok=0、thinkingBurnAlerts=0、warnings=`THINKING_TOKENS_ABSENT`、退出码 0（日志 `scratch/audit-quota-real-summary.log`）。新增 `scripts/audit-quota.test.mjs` 4 条（真实 schema、假设 usage+thinking burn+除零保护、CLI `--json`/人类摘要、自动发现与缺失文件退出码 1），双处注册后共 38 个测试文件；定向 4/4 `TEST_EXIT=0`（`scratch/test-audit-quota-directed.log`）。门禁实测（Observed，2026-12-21）：`node core/assemble.mjs` `ASSEMBLE_EXIT=0`、`check-plugin-sync` `SYNC_EXIT=0`、`check-prefix-budget` `PREFIX_EXIT=0`（`toolCount=26`、`totalTokens=6803`、`canonical=true`，MCP schema 未改）、`npm run verify:release` `VERIFY_EXIT=0`（327/327 单测、10/10 E2E、`ALL VERIFY GATES PASSED.`，日志 `scratch/verify-release-p1-4.log`）。

---

### P1-5：宿主 5 小时额度监控安全设计（防 `stablyai/orca#65208` 弹登录坑）

- **约束（保持）**：绝对不要在后台定时器里盲目运行 `agy -p /usage`（瞬态网络 EOF 会触发 CLI 误判未登录并自动弹出浏览器 Google OAuth 登录页）。
- **落地规范（保持）**：
  1. 后台轮询只读取本地已落盘的缓存/状态文件；
  2. 仅当用户**主动点击「刷新宿主额度」**且带短超时保护时才触发实时查询；
  3. 遇到网络/刷新失败时保留上次有效缓存，UI 显示「暂不可用（保留旧快照）」。
- **v2 新增“未决数据源”**：5 小时额度的本地缓存文件路径 / CLI 子命令 / 是否需要读取宿主内部数据，目前**未确定**。在数据源确认前，本项不排入实现；先作为调研项，确认后再定义读取函数、刷新按钮 API 与测试。
- **数据源调研（Observed，2026-12-21）**：本机 `agy usage [--json]` 子命令确实存在（`usage --help` 可见，但未实际调用，避免在 CLI 认证失效时触发 OAuth 弹窗）；`~/.gemini/antigravity/account_ledgers/*.json`（mtime 2026-12-02，逐 call 的 input/cache/output/thinking tokens + cost）、`pricing_ledger_v1.json`、`token_usage_archive_v2.json`（planStatus/costEstimate/dailyMap）均无 5 小时滚动窗口/剩余额度字段。结论：本机暂无可读的 5h 额度本地快照，P1-5 挂起（当时代码未写）。
- **数据源确认（Observed，2026-12-21 晚）**：CLI 登录后实测 `agy usage --json`（exit 0，输出存 `scratch/agy-usage.json`，4,074 B）：结构化字段在 `command.data.groups[].buckets[]`，每桶含 `id/name/description/window/remaining_fraction/reset_time`；`window` 取值 `weekly` / `5h`，`remaining_fraction` 为 0..1 浮点，`reset_time` 为 UTC ISO（可能缺省，如 `3p-5h` 100% 时无该字段）。实例（2026-12-21T14:05:59Z）：Gemini Models `gemini-weekly` 90.09%（reset 2026-12-27T06:42:15Z）、`gemini-5h` 97.18%（reset 2026-12-21T18:40:32Z）；Claude and GPT `3p-weekly` 53.44%（reset 2026-12-25T17:38:36Z）、`3p-5h` 100%。外层还有 `response`（TSV 文本）。
- **落地状态（Observed，2026-12-21）**：已按上述约束实现并接入。
  - **库层 `core/host-quota.mjs`**：`HOST_QUOTA_SCHEMA="hagemi.host-quota/v1"`；`parseUsageJson()` 解析 `command.data.groups[].buckets[]`（`window/remaining_fraction/reset_time` 可缺省，坏输入拒绝）；快照落盘 `<STITUO_DATA_DIR>/host-quota.json`（默认 `~/.gemini/stitu-o-studio/host-quota.json`，tmp+rename 原子写）；`createHostQuotaService()` 的 `read()` **绝不执行子进程**，只读快照并计算 `ageSec/stale`（默认 `HAGEMI_QUOTA_STALE_MIN=30`）；`refresh()` 才 `execFile(agyBin, ["usage","--json"], {timeout, shell:false, windowsHide:true, maxBuffer:256KB})`（超时默认 `HAGEMI_QUOTA_TIMEOUT_MS=15000`，clamp 2s..30s；`resolveAgyBin` 支持 `HAGEMI_AGY_BIN` → `~/.local/bin/agy.exe` → `agy`），并发刷新共享同一个 in-flight Promise。失败分类 `QUOTA_CLI_NOT_FOUND / QUOTA_REFRESH_TIMEOUT / QUOTA_REFRESH_FAILED / QUOTA_PARSE_FAILED / QUOTA_CACHE_WRITE_FAILED`，**失败不覆盖旧快照**，返回 `{ok:false, code, error, snapshot: 旧快照|null, ageSec, stale}`。
  - **REST `core/routes/host-quota.mjs`**（挂载在 `core/spa-proxy.mjs` 的 pipeline 之后）：`GET /api/host-quota` 只读缓存（200，`available/snapshot/ageSec/stale`，损坏缓存给 `QUOTA_CACHE_CORRUPT`，仍不 spawn）；`POST /api/host-quota/refresh` 仅此处触发实时查询，成功 200 带新快照，失败映射 504（TIMEOUT）/503（CLI_NOT_FOUND）/502（PARSE_FAILED、REFRESH_FAILED）/500（CACHE_WRITE_FAILED），响应体仍带旧快照与 `ageSec/stale`；其它路径不接管，错误方法 405。
  - **控制台 UI `assets/modules/host-quota.js`**：`#host-quota-card` 面板，打开仅 `GET /api/host-quota` 渲染（`data-quota-state = loading|empty|ok|stale|unavailable`），桶以 `[data-quota-bucket][data-quota-window]` 标签展示；只有点击 `#btn-host-quota-refresh`「↻ 刷新宿主额度」才 `POST /api/host-quota/refresh`（`timeoutMs: 25000`），刷新中按钮禁用，失败显示「暂不可用（保留旧快照）」并保留旧快照渲染；**全程无任何后台定时器/轮询**。
  - **测试**：`core/host-quota.test.mjs` 6 条（真实形状解析/BOM、快照原子写/stale/损坏、refresh 成功参数与 `read()` 零 spawn、失败分类保留旧快照、并发共享 in-flight、REST 路由与错误映射），已双处注册（`package.json` + `scripts/verify-all.mjs`）；`core/spa-proxy.smoke.test.mjs` 补 `/assets/modules/host-quota.js`、`/api/host-quota` 200 与字段断言；E2E `scripts/e2e-console-smoke.mjs` 断言 10（打开卡片只读 97.2% 且 `hits=0` → 点击刷新后 87.5% 且 `hits=1`），原断言 10 顺延为 11。
  - **未跑/边界**：真实浏览器手工点按钮未跑（E2E 为 mock 后端 + 单测注入假 `execFileImpl`）；但真机 sidecar + 真 CLI 的 HTTP 链路已实测（Observed，2026-12-21 23:11，`scratch/host-quota-live-result.json`）：`GET /api/host-quota` 初始 `available:false` → `POST /api/host-quota/refresh` 返回 200 `fetchedAt=2026-12-21T15:11:10.640Z`（`gemini-5h` 85.1%、`3p-5h` 100%、`gemini-weekly` 87.8%、`3p-weekly` 53.4%）→ 再次 GET 同 `fetchedAt` 且 `ageSec=11`，快照文件 `C:\\Users\\111\\.gemini\\stitu-o-studio\\host-quota.json` 已落盘且与响应一致。

---

## 四、P2：长期复利与按需扩展

### P2-1：中文友好 FTS5 + 潮汐遗忘曲线 + 硬保护（借 `A16Nights/antigravity-lanxi-memory` + `context-mode`）

- **v2 结论：取消新建 `core/memory-fts.mjs`，直接复用现有 `core/memory-index.mjs`。**
- **现有能力（Observed，逐行核对）**：
  - L6：CJK 双字切词 + FTS5 毫秒级全文检索；
  - L8：`importance >= 0.7` & anchor 硬保护（删除需 `force: true`，L255–260）；
  - L9：双时态冲突演化（`supersedes`，L162）；
  - L10：私密分区（`intimate = 1` 严格隔离，L182–197）；
  - L67：`buildSafeFtsQuery` 已做 FTS5 查询表达式容错；
  - L111：`memories_fts` 虚表；L237：潮汐衰减 `decay = 0.5^(ageDays/30)` + `hit_count` 加权；
  - 测试：`core/memory-index.test.mjs` 已列入 `package.json` test 与 `verify-all.mjs`。
- **前置条件（Observed）**：`core/memory-index.mjs` 顶部注释写明基于 Node 24 内置 `node:sqlite`（本机 Node v24.21.0）；文档 §1.1 的 Node `>=20` 承诺与此冲突，需确认发布目标或为低版本提供回退（不可直接假设 Node 20 可用）。
- **若确实要扩展（只做增量，不动现有表结构）**：
  - 先写基准测试对比现有 CJK 双字切词 vs FTS5 `trigram`（trigram 对 <3 字中文查询不命中，不能盲目替换）；
  - 任何 FTS5 `MATCH` 必须经 `buildSafeFtsQuery` 或等价转义，不能直接传原始 query（引号/`OR`/`AND`/`-`/`*` 会抛错）；
  - 搜索命中时在事务内递增 `hit_count`（v1 的 `hits` 从不递增，导致 reinforce 永远为 0）；
  - 新增能力必须有 `memory-index.test.mjs` 之外的回归用例并登记两处测试清单。
- **验收**：不改代码的前提下先跑现有 `node --test core/memory-index.test.mjs` 确认基线全绿，再决定是否真需要扩展。
- **落地状态（Observed，2026-12-21）**：基线 `node --test core/memory-index.test.mjs` 7/7 全绿；逐行核对发现现有实现已具备 CJK 双字切词 + FTS5、`importance >= 0.7`/anchor 硬保护、`supersedes`、`intimate` 隔离、潮汐衰减，且 `search()` L244–250 **已经在真实 FTS 命中后递增 `hit_count`**（`touch:false` 可跳过）——因此不新建模块、不替换 trigram（双字切词覆盖 <3 字中文）。仅补充 2 条回归单测：`hit_count` 涨潮/`touch:false`/空查询不涨潮、FTS5 特殊字符（引号/OR/NOT/`*`/括号）不抛错。`README.zh-CN.md` L113 已写明 Node.js `>= 22.5`（推荐 24+，内置 `node:sqlite`），与 `core/memory-index.mjs` 前置一致；未做 trigram 基准对比（因不替换现有切词方案）。

---

### P2-2：可逆 JSON/JSONL 结构化压缩器（借 `agy-dart` SmartCrusher）

- **目标文件**：新增 `vendor/external-orchestrator/lib/json-crusher.mjs`（当前不存在）。
- **v2 修正**：
  1. 修正 `ANOMALY_RE`：v1 正则前 4 个词无键边界、会匹配 `"error": null` 等；改为遍历键路径判断（`error/err/exception/failed/fatal/timeout/status/code/ok`，仅当值为非空字符串/`false`/数字 `>=400` 时算异常）；
  2. **实现 `crushJsonl(text, opts)`**（按行 `JSON.parse`，逐行判断，跳过坏行并计数）；
  3. **明确不可逆**：输出 `reversible: false`、`rawBytes`、`rawSha256`（`node:crypto`），调用方必须保留原文/原文件路径；若未来需要恢复，提供 `expandFromRaw(rawText, crushed)` 并单测；
  4. 限制 `anomalies` 的 `sample` 大小（每项 <= 500 字节摘要，不是整个对象），限制 `head`/`tail` 元素大小；增加 `maxBytes` 预算（超限时先砍 head/tail/anomalies 数量）；
  5. 无调用方前不接入：确定在 `compact-return.mjs` 或 `executor.mjs` 哪个环节调用后再改主流程；
  6. 补单测 `vendor/external-orchestrator/test/json-crusher.test.mjs`（异常检测、JSONL、坏行、字节上限、hash）并登记两处清单。
- **预写代码（v2 关键部分，落地实现已按此扩展）**：

```js
// vendor/external-orchestrator/lib/json-crusher.mjs
import crypto from "node:crypto";

const ANOMALY_KEY_RE = /^(error|err|errors|exception|failed|fatal|timeout|status|code|ok)$/i;
const ERROR_TEXT_RE = /^(error|err|fail|failed|failure|fatal|timeout|denied|blocked|crash|exception|ENOENT|EACCES|4\d\d|5\d\d)/i;

function isAnomalyValue(v) {
  if (v == null) return false;
  if (typeof v === "boolean") return v === false;
  if (typeof v === "number") return v >= 400;
  if (typeof v === "string") return ERROR_TEXT_RE.test(v.trim()); // "ok"/"completed"/"running" 不算异常
  if (Array.isArray(v)) return v.length > 0;                       // 空数组不算异常
  if (typeof v === "object") return Object.keys(v).length > 0;     // 空对象不算异常
  return false;
}

export function hasAnomaly(value, depth = 0) {
  if (depth > 4 || value == null) return false;
  if (Array.isArray(value)) return value.some((x) => hasAnomaly(x, depth + 1));
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (ANOMALY_KEY_RE.test(k) && isAnomalyValue(v)) return true;
      if (hasAnomaly(v, depth + 1)) return true;
    }
  }
  return false;
}

export function crushJsonArray(items, { head = 3, tail = 2, maxAnomalies = 10, maxBytes = 8000 } = {}) {
  if (!Array.isArray(items)) return null;
  const total = items.length;
  const rawText = JSON.stringify(items);
  const rawSha256 = crypto.createHash("sha256").update(rawText).digest("hex");
  if (total <= head + tail + 2) return { crushed: false, reversible: true, items };
  // ...收集 anomalies（摘要化、限长）、head/tail（限长），超 maxBytes 时递减保留量
  return { crushed: true, reversible: false, rawBytes: Buffer.byteLength(rawText), rawSha256, totalItems: total, head: [], anomalies: [], tail: [] };
}

export function crushJsonl(text, opts = {}) {
  const lines = String(text || "").split(/\r?\n/).filter(Boolean);
  const rows = [];
  let badLines = 0;
  for (const line of lines) {
    try { rows.push(JSON.parse(line)); } catch { badLines++; }
  }
  const res = crushJsonArray(rows, opts);
  return { ...(res || {}), badLines };
}
```

- **落地状态（Observed，2026-12-21）**：库 `vendor/external-orchestrator/lib/json-crusher.mjs` 已实现并双处注册：`isAnomalyValue` 按 v2.1 修正（健康字符串/200/`true`/空数组/空对象不算异常；`false`/≥400/错误词表/非空数组算异常），`hasAnomaly`/`findAnomaly` 深度≤4 按键路径判断，`truncateUtf8` 按 UTF-8 字节安全截断，`crushJsonArray`（head 3 / tail 2 / maxAnomalies 10 / sample ≤500B / 单元素限长 / 总字节预算优先保 anomalies，超限依次砍 tail→head→anomalies，输出 `reversible:false`、`rawBytes`、`rawSha256`），`crushJsonl`（坏行计数），`expandFromRaw`（校验 rawSha256 一致后解析原文）；单测 `json-crusher.test.mjs` 8 条全过。**已接入 `compact-return.mjs`（未接 `executor.mjs`）**：仅在 `persistLog()` 完整原文原子落盘成功之后、且主字段自身超预算时触发；`[...]` 合法 JSON 数组 >7 项走 `crushJsonArray`，多行文本非空行中 ≥80% 可解析为 JSON 对象且有效行 >7 走 `crushJsonl`，其余普通文本/代码/Markdown 保持原折叠逻辑；`maxBytes = Math.max(1, Math.min(budget.maxChars, MAX_INLINE_UTF8_BYTES - wrapperOverhead))`，最终仍经 `fitPrimaryTextToJsonBudget()` 兜底整包 ≤8,800 B；返回元数据 `jsonCrushed = { format, totalItems, rawBytes, rawSha256, rawTextPath (= fullLogPath), rawSha256Basis, badLines? }`，主字段保持纯 JSON（可 `JSON.parse`），原文始终可由 `fullLogPath` 取回；`compact-return.test.mjs` 新增 3 条接入测试（大 JSON 数组保异常 + `fullLogPath`、大 JSONL 坏行容错 + hash 基准确认、普通文本不走 crusher），共 10 条全过。**接入注意**：`crushJsonl` 的 `rawSha256` 基于 `JSON.stringify(rows)`（解析后的数组）计算，恢复时从 `fullLogPath` 的 JSON 中取 `summary` 解析成 rows 再 `expandFromRaw(JSON.stringify(rows), crushed)`，不能直接传原始 JSONL 换行文本（否则 `RAW_HASH_MISMATCH`）。**NOT RUN**：生产级真实大 JSON/JSONL 样本验证。

---

### P2-3：零 Token 多生态 Skill 转换与项目级插件池（借 `Forge` / `Skill Dock` / `AGY Projects Plugin Manager`）

- **设计要点（保持，并补落地约束）**：
  - 插件池放在数据目录（支持 `STITUO_DATA_DIR` 覆盖），不放进仓库 `plugin/` 镜像；
  - 挂载到项目优先用 **Windows junction**（`New-Item -ItemType Junction`），不要默认用符号链接（需管理员/开发者模式）；写入 `.git/info/exclude` 避免污染 `git status`；卸载/恢复要可回滚（记录原始状态）；
  - 确定性转换脚本：Cursor `.mdc` / Claude `SKILL.md` / Codex 规则 → Antigravity 格式（0 AI Token）；转换器必须保证 `SKILL.md` frontmatter `name` 与父目录名一致（否则 `agy plugin validate --strict` 失败）；
  - 第三方 skill 只做文本转换，**不自动执行脚本**；记录来源 URL/commit/hash；转换后用 `agy plugin validate --strict` 验证；
  - 需补：接口清单（CLI 命令/参数）、目录结构、冲突与回滚、测试用例（含 Windows junction 行为）。
- **接口与数据结构评审（2026-12-21，Observed + 建议，详见 `docs/p2-3-p2-4-interface-review-2026-12-21.md` §A）**：
  - 现状（Observed）：`core/routes/skills.mjs` 已有 `.agy/skills/<slug>/SKILL.md`、`~/.gemini/antigravity/skills`、`session-inject`（`bus.addRule`）与 uninstall/installed；`core/assemble.mjs` 的 copyList 不含 `skills/`，`plugin/` 无 skills 目录；全仓检索无任何转换器 / 项目池 / junction 挂载实现；`/api/skills/uninstall` 目前 `rmSync(recursive)` 对 junction 是否跟随需实测。
  - 建议 v1：新增 `core/skill-convert.mjs`（cursor `.mdc` / claude `SKILL.md` / codex `AGENTS.md`/规则 → Antigravity `SKILL.md`，纯文本、无 `child_process`，frontmatter 只输出 `name`+`description` 且 `name===slug`）与 `core/skill-pool.mjs`（`<STITUO_DATA_DIR>/skill-pool/` 下的 `index.json` / `skills/<slug>/SKILL.md` / `mounts.json` / `backups/`；per-skill junction 挂到 `<project>/.agy/skills/<slug>`，写 `.git/info/exclude` 精确行，先写 pending journal 再挂载、失败回滚；卸载只 `unlink` 并精确删 exclude 行）。
  - 兼容与待裁决：`/api/skills/installed` 已接受 symlink 项（Windows junction 需实测）；`/api/skills/uninstall` 建议对池挂载 junction 返回 409 `SKILL_IS_POOL_MOUNT` 或委托 `pool.unmount`；`agy plugin validate --strict` 对 plugin 内 `skills/` 布局与 frontmatter 允许键待真实探针；v1 仅本地输入、不做远端抓取。
  - 测试计划：新增 `core/skill-convert.test.mjs`、`core/skill-pool.test.mjs`（双处注册，32→34 个文件，含 Windows 真 junction 挂载/卸载/冲突/回滚/`git status` 干净断言）。
- **P2-3 落地状态（Observed，2026-12-21）**：转换器、插件池与现有路由兼容已落地（不新增 MCP 工具/不改 MCP schema，prefix 仍 26 工具 / 6803 tokens）。新增 `core/skill-convert.mjs`（纯函数、无网络/无子进程/无动态求值：`parseSkillFrontmatter` 极简单层 YAML 解析、保留原始键名显示并小写语义匹配；`detectSkillSource` 识别 cursor `.mdc` / claude `SKILL.md` / codex `AGENTS.md` 与 `.codex/rules/*.md` / antigravity `.agy/skills/<slug>/SKILL.md`；`convertSkillSource` 输出仅 `name`+`description` 双引号 YAML 的 Antigravity `SKILL.md` 且 `name===slug`，其余键记 `DROPPED_FRONTMATTER_KEYS:*`，空描述回退首段/标题记 `DESCRIPTION_DERIVED`，目录输入记 `EXTRA_FILES_IGNORED`，含 symlink/junction、realpath 越界、256 KiB/50 文件/1 MiB/64 KiB frontmatter 上限、非法 UTF-8/NUL 与 `SKILL_NAME_INVALID/MISMATCH` 等错误码；`validateAntigravitySkill` 自检）与 `core/skill-pool.mjs`（`<STITUO_DATA_DIR>/skill-pool/` 下 `index.json` schema `hagemi.skill-pool/v1`、`skills/<slug>/SKILL.md`、`mounts.json` schema `hagemi.skill-mounts/v1`、`backups/<timestamp>-<slug>/`、`tmp/`；`importFromLocal` 按 `id=sk_+sha256(ecosystem:slug:outputSha256)[:16]` 幂等去重、同 slug 不同内容默认 `SLUG_CONFLICT`、显式 `replace:true` 先备份旧目录再替换（已挂载则 `MOUNTED_REFUSE`）；`mount` 先写 `pending` journal 再建 per-skill Windows junction（POSIX 为 dir），`.git/info/exclude` 精确追加 `/.agy/skills/<slug>/`（兼容 `.git` 文件/worktree `commondir`，非 git 跳过），exclude 写失败或 journal 失败回滚 junction/exclude/记录；`unmount` 仅当 lstat 为 symlink 且 readlink（归一化 `\\?\` 前缀）指向记录 target 才 `unlink`/`rmdir`，被替换为真实目录或指向别处报 `MOUNT_LINK_CHANGED` 不删除，链接已消失 `alreadyGone` 清记录并精确删 exclude 行；`verify` 重算 SKILL.md sha256 报 `POOL_HASH_MISMATCH`/`POOL_FILE_MISSING` 并做池目录 realpath 包含检查；`remove` 已挂载拒绝）。现有 `core/routes/skills.mjs`：`/api/skills/installed` scanDir 对 junction 增加 lstat 兜底；`/api/skills/uninstall` 与 `/api/skills/install` 检测到项目 `.agy/skills/<slug>` 为 junction 时返回 409 `SKILL_IS_POOL_MOUNT`，不递归跟随、不写穿池目录，普通 Skill 卸载保持原行为。测试：新增 `core/skill-convert.test.mjs` 8 条、`core/skill-pool.test.mjs` 10 条（含真实 Windows junction、git status 干净、挂载回滚无 pending、worktree `.git` 文件+commondir 场景、路由 409 集成），双处注册后共 36 个测试文件。实测（Observed）：定向 `skill-convert` 8/8、`skill-pool` 10/10（日志 `scratch/test-skill-convert.log`、`scratch/test-skill-pool.log`）；门禁实测（Observed，2026-12-21）：定向 `skill-convert` 8/8、`skill-pool` 10/10、`skills-session-inject` 6/6（合计 24/24，日志 `scratch/test-p2-3-directed.log`）；`node core/assemble.mjs` `ASSEMBLE_EXIT=0`、`check-plugin-sync` `SYNC_EXIT=0`（byte-identical）、`check-prefix-budget` `PREFIX_EXIT=0`（`toolCount=26`、`schemaBytes=22959`、`schemaTokens=5504`、`ruleTokens=1299`、`totalTokens=6803`、`canonical=true`，与 P2-4c 一致）；`npm run verify:release` 全绿（318/318 单测、9/9 E2E、`ALL VERIFY GATES PASSED.`、`VERIFY_EXIT=0`，日志 `scratch/verify-release-p2-3.log`）。真实探针（Observed，2026-12-21）：用转换器产出 `skills/demo-skill/SKILL.md` 的临时插件目录跑本机 `agy.exe plugin validate <dir> --strict` → exit 0、`skills 1 · agents 0 · rules 0 · hooks 0 · mcpServers 0 · sidecars 0`、`✔ Validation passed`（日志 `scratch/agy-skill-probe.log`）；在 SKILL.md 追加 `allowed-tools: Read` / `globs: "**/*.ts"` / `alwaysApply: true` 三个变体也各自 exit 0 通过（日志 `scratch/agy-skill-probe-*.log`），说明本机 agy 接受该 skills 布局与这些附加键；v1 仍保守只输出 `name`+`description`（附加键丢弃并记 warning），后续可按探针结论放宽映射。§A.5.4 第二阶段已落地（Observed，2026-12-21，P2-3 第二阶段）：`unmount`/`listMounts`/幂等匹配统一 `canonicalProjectKey`（优先 `realpathSync`，覆盖映射盘/symlink/junction 项目根）；新增 `core/routes/skill-pool.mjs`（`createSkillPoolRoutes`，6 个接口：`GET /api/skills/pool?projectRoot=&verify=1`、`POST /api/skills/pool/convert-preview` dry-run 不落盘、`import`、`mount`、`unmount`、`remove`；统一 `{ ok, code?, error }`，405/404/400/413/409/500 映射，`createSpaProxy` 在 `handleSkillsRoutes` 之前接入）；控制台 `stitu_console.html` Skills 页新增「项目插件池」子标签（`#ssub-pool`：路径/生态/slug/replace 表单 → 预览转换/导入；卡片显示生态/校验/已挂载/告警/短 sha，支持「挂载到当前项目」「卸载当前项目」「移除」二次点击确认），`assets/modules/skills.js` 新增 `loadSkillPool`/`renderSkillPool`/`renderPoolPreview` 与事件绑定（动态内容全部 `esc()`），`assets/modules/app-core.js` 增 6 个 `API.skillPool*` 客户端方法，`assets/console.css` 增 `.pool-card` 样式。测试：新增 `core/skill-pool-routes.test.mjs` 4 条（路径边界与 405/404/JSON 错误体、preview dry-run 不落盘、REST 全链路、错误码 HTTP 映射），`core/skill-pool.test.mjs` 增至 11 条（新增 junction 别名项目根 mount/listMounts/unmount 用例），`core/spa-proxy.smoke.test.mjs` 增 `/api/skills/pool` 200 冒烟，`scripts/e2e-console-smoke.mjs` 增断言 9（插件池 预览→导入→挂载→卸载→二次确认移除 闭环）并保留全程零 pageerror/零 5xx（现 10 条 E2E）；双处注册后共 37 个测试文件。实测（Observed，2026-12-21）：定向 `skill-pool` 11/11（`scratch/test-skill-pool-step2.log`）、`skill-pool-routes` 4/4（`scratch/test-skill-pool-routes.log`）、`spa-proxy.smoke` 2/2（`scratch/test-smoke-pool.log`）；E2E 10/10（`scratch/e2e-p2-3-step2.log`）；`node core/assemble.mjs` `ASSEMBLE_EXIT=0`、`check-plugin-sync` `SYNC_EXIT=0`、`check-prefix-budget` `PREFIX_EXIT=0`（`toolCount=26`、`totalTokens=6803`、`canonical=true`、`baselineTokens=6803`，MCP schema 未改）；`npm run verify:release` 全绿（323/323 单测、10/10 E2E、`ALL VERIFY GATES PASSED.`、`VERIFY_EXIT=0`，日志 `scratch/verify-release-p2-3-step2.log`）。v1 仅本地输入、不做远端抓取；v1.1 自动排队未做。

### P2-4：`AgentGraph` 风格任务依赖与证据链卡片

- **数据结构（保持，并补落点与采集）**：
  - `dependsOn: string[]`、`blockedBy: string[]`、`evidence: { command, exitCode, logPath, verifiedAt, outputSha256 }[]`；
  - **落点**：先明确在 `vendor/external-orchestrator/lib/store.mjs` 的 run JSON 与 `progress-ui` 中展示（当前 run 结构未含这些字段）；MCP 任务参数是否暴露依赖关系需另设计 schema；
  - **证据来源**：不要依赖现有 `fake-green`（它读 transcript 文本，不是结构化 command/exitCode）；应在 `executor.mjs` 执行 `verifyCommand` 时直接记录 `{ command, exitCode, logPath, verifiedAt, outputSha256 }`，并校验 logPath 在 run 目录内、exitCode 为 0 才能标绿；补防伪造校验与单测；
  - UI 卡片与测试在数据结构稳定后再做。
- **接口与数据结构评审（2026-12-21，Observed + 建议，详见 `docs/p2-3-p2-4-interface-review-2026-12-21.md` §B）**：
  - 现状（Observed）：`store.mjs` `createRun`（L1708–1751）无 `dependsOn/blockedBy/evidence`；`_upsertRunIndex` 只有 `verifyOk` 布尔；`executor.mjs` verify gate（L1333–1440）的 `verifyResult` 仅含截断到 2,000 字的 redacted stdout/stderr，无日志路径/完整输出/sha256；`worker-tools.mjs` `execRunCommand`（L636–721，`MAX_CAPTURE_BYTES=256KiB`）无落盘参数；`progress-ui.mjs` 只渲染步数/计数/摘要，不认 `blocked`；`BackgroundRunManager` 无依赖调度；MCP 无依赖/证据参数。
  - 建议拆分：**P2-4a 证据链**（新 `lib/evidence.mjs` + `execRunCommand` 可选流式脱敏日志落盘 + executor verify gate 写 `evidence[]`/`evidenceSummary`/`verifyResult.evidenceId` + store/index 字段 + `worker_wait/history/progress_api` 透出）；**P2-4b 依赖门禁**（新 `lib/run-deps.mjs`，`worker_execute` 加 `dependsOn`，派发时校验 `DEPENDENCY_INVALID/SELF/CYCLE/NOT_FOUND/PENDING/FAILED/VERIFY_FAILED`，v1 不做自动排队）；**P2-4c 卡片**（`progress-ui.mjs` 加依赖/证据行与 `blocked` 样式）。
  - 关键设计：证据日志路径 `<dataDir>/run-logs/evidence/<runId>/r<round>-<seq>.log`，`outputSha256 = sha256(落盘字节)`，`ok` 由 `exitCode===0 && !timedOut` 重算（防伪造/防改日志）；旧 run 缺省归一为 `[]`；不新增 MCP 工具（避免 prefix 膨胀），新增 `dependsOn` 字段后按实测重算 prefix baseline。
  - 测试计划：新增 `test/evidence-chain.test.mjs`、`test/run-dependencies.test.mjs`（双处注册，31→33 个文件）；`compact-return` 补 evidence 保留断言。
  - **P2-4a 落地状态（Observed，2026-12-21）**：证据链已落地。新增 `lib/evidence.mjs`（路径边界/防伪造校验/汇总/白名单归一化/流式脱敏日志写入器）；`execRunCommand` 支持可选 `auditOpts.evidenceLog`（按行脱敏、增量 sha256、8 MiB 截断标记，返回 `evidenceLogPath/evidenceLogBytes/evidenceLogTruncated/evidenceOutputSha256`，不传时行为不变）；`executor.mjs` verify gate 逐轮落盘 `<dataDir>/run-logs/evidence/<runId>/r<round>-<seq>.log` 并把 `evidence[]`/`evidenceSummary`/`verifyResult.evidenceId|logPath|outputSha256` 写入 run JSON（每轮立即持久化；落盘/写库失败不造伪证据，记 `evidenceError`）；`store.mjs` `createRun` 默认字段、旧 run 归一化、索引 `evidenceCount`/`evidenceOk`、`progress_api detail` 透出全量证据；`worker_wait` 投影精简证据（`id/ok/exitCode/command/outputSha256/logPath`）+ `evidenceSummary`；`compact-return` 保留这些字段。测试：新增 `test/evidence-chain.test.mjs` 8 条（成功/失败/超时/长输出/篡改/脱敏/无 verifyCommand/worker_wait 投影与 compact-return）+ `compact-return.test.mjs` 1 条 + `worktree-integration.test.mjs` 证据断言；双处注册后共 32 个测试文件。实测（Observed）：定向 26/26 通过（`evidence-chain` 8 + `compact-return` 11 + `worktree-integration` 5）；`npm run verify:release` 全绿（289/289 单测、9/9 E2E、`VERIFY_EXIT=0`）；`check-prefix-budget` 仍为 26 工具 / 6748 tokens（未改 MCP schema，baseline 不变）。P2-4b 依赖门禁与 P2-4c 卡片当时未做（P2-4b 见下条）。
- **P2-4b 落地状态（Observed，2026-12-21）**：依赖门禁已落地（v1 仅派发时校验，不自动排队）。新增 `lib/run-deps.mjs`：`MAX_DEPENDS_ON=8`、`normalizeDependsOn`（省略/null → `[]`；非数组/空串/非字符串/重复/超 8 个 → `DEPENDENCY_INVALID`）、`resolveRunDependencies`（按 `INVALID → SELF → CYCLE → NOT_FOUND → PENDING → FAILED → VERIFY_FAILED → 通过` 顺序短路；依赖状态读完整 run JSON，`completed` 且无 verifyCommand/无证据默认放行；`verifyResult.ok === false` 或任一 `evidence[].ok === false` 均判 `VERIFY_FAILED`）。`mcp-server.mjs` `worker_execute` schema 新增 `dependsOn`（`array<string>`、`maxItems:8`），`tools/call` 错误额外返回 `structuredContent.code/blockedBy/detail` 并保留 `isError:true`；`executor.mjs` 在 `prepareWorkerTask` 创建 worktree 与 `store.createRun` 之前校验（失败抛 `err.code`/`err.blockedBy` 且不产生半成品 run；`resumeRunId` 续聊未显式传 `dependsOn` 时不重查原依赖、新 run `dependsOn:[]`；显式传入则按新依赖校验并禁止含 `resumeRunId`），`dispatchWorkerTaskBackground`/`executeWorkerTask` 的 `createRun` 与返回/终态记录写入 `dependsOn`/`blockedBy`；`store.mjs` `createRun` 默认字段、旧 run 归一化、索引 `dependsOnCount`/`blockedBy`/`blockedByCount`、`listProgressRuns`/`getProgressRunDetail` 透出；`background-runs.mjs` `projectCompletedResult` 透传（`worker_wait` 投影含 `dependsOn`/`blockedBy`）；`worker_history(runId)`/`worker_progress_api detail` 读完整 run 自动透出。测试：新增 `test/run-dependencies.test.mjs` 8 条（允许链与 run/索引/wait/progress 透出、INVALID/NOT_FOUND、FAILED、VERIFY_FAILED 与无 verify 默认放行、PENDING、SELF/CYCLE、省略 dependsOn 与旧 run 归一化、dispatch/execute/MCP 失败依赖不创建 run 且返回结构化错误），双处注册后共 33 个测试文件。实测（Observed）：定向 8/8 通过；`check-prefix-budget` 实测 `toolCount=26`、`schemaBytes=22959`、`ruleBytes=5793`、`schemaTokens=5504`、`ruleTokens=1299`、`totalTokens=6803`、`canonical=true`（较 6748 增加 55 tokens，来自 `worker_execute.dependsOn`），baseline 已按实测更新为 6803；`npm run verify:release` 全绿（297/297 单测、9/9 E2E、`VERIFY_EXIT=0`，日志 `scratch/verify-release-p2-4b.log`）。P2-4c 卡片见下条；v1.1 自动排队（`blocked` 状态 + 队列）未做。
- **P2-4c 落地状态（Observed，2026-12-21）**：进度卡片 UI 展示已落地（未改 MCP schema/工具，prefix 仍 26 工具 / 6803 tokens / `canonical=true`）。`vendor/external-orchestrator/lib/progress-ui.mjs`：`statusMeta` 增加 `blocked` → `{ cls: "warn", label: "等待依赖", pulse: false }`（v1.1 启用，提前预留）；新增并导出纯函数 `shortRunId`（>18 字符取前 8 + `…` + 后 6）、`formatDependencyLine`（`blockedBy` 非空优先否则 `dependsOn`，最多列 8 个，`blockedBy` 非空时 `warn:true`）、`formatEvidenceLine`（`证据 <passed>/<total> ✓/✗ · exit=<exitCode> · <command 截 48 字> · sha <outputSha256 前 8 位>`；无完整 detail 时回退列表 `evidenceCount/evidenceOk` 显示 `证据 <passed>/<total> ✓/✗`）；`renderRun` 仅在文本非空时渲染 `.subline` 行（`blockedBy`/证据失败加 `.subline.warn`），全部经 `esc()` 转义、**不渲染 `logPath`**；`refresh()` 选中 run 后调用 `worker_progress_api detail`（`callApi("detail", { runId })`）取完整 `dependsOn/blockedBy/evidence/evidenceSummary` 并与列表摘要合并（保留列表的 `maxSteps`/`profileLabel` 等兜底），失败回退列表项；`BASE_CSS` 增 `.subline`/`.subline.warn`。测试：新增 `test/progress-ui.test.mjs` 3 条（卡片 HTML/内嵌脚本可解析/`blocked`/`detail`/无 `logPath`/快照转义、`shortRunId`+依赖行截断与 `blockedBy` 优先、`formatEvidenceLine` 失败/成功/命令截断/仅列表字段兜底），双处注册后共 34 个测试文件。实测（Observed）：定向 3/3 通过（`scratch/test-p2-4c-directed.log`）；`node core/assemble.mjs` `ASSEMBLE_EXIT=0`、`check-plugin-sync` `SYNC_EXIT=0`、`check-prefix-budget` `PREFIX_EXIT=0`（`toolCount=26`、`schemaBytes=22959`、`schemaTokens=5504`、`ruleTokens=1299`、`totalTokens=6803`、`canonical=true`，与 P2-4b 一致）；`npm run verify:release` 全绿（300/300 单测、9/9 E2E、`ALL VERIFY GATES PASSED.`、`VERIFY_EXIT=0`，日志 `scratch/verify-release-p2-4c.log`）。真实 MCP 宿主卡片渲染仍 NOT RUN；P2-3 转换器+插件池与 v1.1 自动排队（`blocked` 状态 + 队列）未做。

---

## 五、明确不搬清单（规避高维护成本与负收益）

1. **不搬 `agy-max` 的 CDP `/main.js` 内存微补丁**：强耦合宿主内部签名与 DOM，随 Antigravity 版本更新频繁崩溃。
2. **不默认开启定时 Keepalive ping**：用户离开电脑不回来时反而白烧 3 次 ping + 1 次 `/compact`。
3. **不默认全局注入 `CI=1`**：会悄悄改变 Playwright / Jest / CRA / pnpm 的运行语义。
4. **不引入无 SHA256/签名校验的静默自动更新器**。
5. **不在 `plugin.json` 里写虚构的 `permissions` 字段**。

---

## 六、分阶段验证与上线清单（v2 更新）

### 6.1 每阶段通用门禁（Observed）

- 测试注册：新测试文件必须同时加入 `package.json` 的 `test` 与 `scripts/verify-all.mjs` 的测试清单（两处当前各 38 个文件，硬编码）。
- 发布前命令：

```powershell
node core/assemble.mjs
node scripts/check-plugin-sync.mjs
agy plugin validate --strict ./plugin
npm run verify:release
```

- 回滚：改动已有 tracked 文件前先备份（`.bak-<date>` 被 `.gitignore` 忽略）；若 `plugin/` 与 root 不一致，先 `node core/assemble.mjs` 再跑 `check-plugin-sync.mjs`。

### 6.2 阶段验证

1. **落地 P0 后**：
   - 单测覆盖：`compact-return`（UTF-8 字节帽/分配器/乱码检查）、`cache-guard`（150k/step60/1800s daemon）、`idle-wakeup-guard`（拦截开关 + 冷却）、`task-notify`（静音/短耗时/关闭开关）；
   - 探针实测：PreToolUse args 改写、PreInvocation `decision:"block"`、Stop payload 字段；未验证前相关分支保持关闭；
   - **落地状态（Observed，2026-12-21）**：P0-3 / P0-4 / P0-5 已落地；P0-1 `vendor/auto-continue/hooks/cache-guard.mjs` 与 P0-2 `vendor/auto-continue/hooks/idle-wakeup-guard.mjs` 已落地并挂载 `hooks.json`（PreToolUse `run_command` / PreInvocation），对应单测 `cache-guard.test.mjs`、`idle-wakeup-guard.test.mjs`、`task-notify.test.mjs` 已注册两处；**真实宿主探针已完成（Observed，2026-12-21，agy CLI 1.6.1，见 §七）**：`PreToolUse` 的 `overwrite` 被宿主接受（patch 键须与宿主参数名一致，`run_command` 为 `CommandLine`/`NotificationTimeoutSeconds`/`IsDaemon`，Run 2/7/8 均见宿主 `Changed:` 提示）→ `cache-guard` 自 2026-12-21 起默认打开改写（`HAGEMI_HOOK_ARG_OVERWRITE=0` 可关闭）；`PreInvocation` `decision:"block"`（顶层或 `output` 包装）均无效 → `HAGEMI_IDLE_BLOCK_VERIFIED` 保持关闭；`Stop` 无 `durationMs`（有 `terminationReason/fullyIdle/continuationActive/executionNum`），`task-notify` 仍只在 `terminationReason === "ERROR"` 时通知；
   - 运行 6.1 的门禁命令。
2. **落地 P1 后**：
   - `node scripts/check-prefix-budget.mjs` 输出真实工具数（应为 26）与估算 token（先记录 baseline，超 4,000 时不得假绿）；**Observed 2026-12-21**：`toolCount=26`、`schemaTokens=5504`、`ruleTokens=1299`、`totalTokens=6803`、`canonical=true`，门禁上限取 `max(4000, 6803)=6803`（较上一版 6748 增加 55 tokens，来自 `worker_execute` 新增的 `dependsOn` schema 字段；更早 6632→6748 为 `useWorktree` schema 字段）。P2-4c 仅改卡片/测试/路线图，未改 MCP schema，实测仍为 6803 tokens；P2-3 转换器+插件池（含第二阶段 REST/控制台入口）同样未改 MCP schema，prefix 仍 6803 tokens。
   - 在真实会话后跑 `node scripts/audit-quota.mjs <transcript.jsonl>`，对比优化前后的 `cacheHitRatePct` 与 `gapsOver60s`；**Observed 2026-12-21**：真实样本 30561 行，`cacheHitRatePct=95.7`、`gapsOver60s=305`、`maxGapSec=67412`，详见 §P1-4 落地状态。
   - 用 2 个并发 worktree 任务验证互不踩文件、dirty 保护、patch 可应用、失败可清理（worktree 根在 E 盘）。
   - **P1 落地状态（Observed，2026-12-21）**：P1-1（canonical 排序 + `check-prefix-budget` 6,748 baseline，含 `useWorktree` schema +116 tokens）、P1-2（`read-dedup-guard` + 9 条单测 + `hooks.json` 挂载）、P1-3（`worktree-sandbox.mjs` 库 8 条单测 + `executor.mjs`/MCP schema 接入 + `worktree-integration.test.mjs` 5 条测试）已落地；P1-4 已落地（`scripts/audit-quota.mjs` + 4 条测试；真实 schema 为 `created_at` + 顶层 `input_tokens/cache_read_tokens/output_tokens`，无 `thinkingTokens`，实测 `cacheHitRatePct=95.7`、`gapsOver60s=305`，详见 §P1-4 落地状态）；P1-5 已落地（`core/host-quota.mjs` + `core/routes/host-quota.mjs` + 控制台 `assets/modules/host-quota.js`：只读快照缓存、仅点击刷新、失败保留旧快照，无后台定时器；6 条单测 + smoke + E2E 断言 10，详见 §P1-5 落地状态）。
3. **落地 P2 后**：
   - P2-1 先跑现有 `node --test core/memory-index.test.mjs` 基线；不新建重复模块；
   - P2-2 用真实大 JSON/JSONL 样本验证压缩后字节上限与异常不丢；已确认调用点 = `compact-return.mjs`（见 P2-2 落地状态）；
   - P2-3/P2-4 先评审接口与数据结构，再写代码（P2-3 已按转换器→池→路由兼容→REST/控制台入口全量落地，见 §P2-3 落地状态）。
   - **P2 落地状态（Observed，2026-12-21）**：P2-1 已审查并补 2 条回归测试（现有 `memory-index.mjs` 已具备全部核心能力且 `hit_count` 已递增，无需新建模块/替换 trigram；基线+新增共 9 条全过）；P2-2 `json-crusher.mjs` 库 + 8 条单测已落地，并接入 `compact-return.mjs`（新增 3 条接入测试，`compact-return.test.mjs` 共 10 条）；**P2-3 多生态 Skill 转换器+项目级插件池（含第二阶段 `/api/skills/pool/*` REST 与控制台「项目插件池」入口）已完成**（`core/skill-convert.mjs` + `core/skill-pool.mjs` + `routes/skills.mjs` junction 409 防护 + `routes/skill-pool.mjs` / `stitu_console.html` 池面板；新增 `skill-convert` 8 条 + `skill-pool` 11 条 + `skill-pool-routes` 4 条测试，双处注册后共 37 个测试文件；详见 §P2-3 落地状态）；**P2-4a 证据链已完成**（`lib/evidence.mjs` + `execRunCommand` 流式日志 + executor verify gate 证据写入 + store/index/worker_wait 透出；新增 8 条 `evidence-chain` 测试、1 条 `compact-return` 断言、`worktree-integration` 证据断言）；**P2-4b 依赖门禁已完成**（`lib/run-deps.mjs` + `worker_execute.dependsOn` schema + `prepareWorkerTask` 派发前校验 + store/index/background-runs/worker_wait 透出；新增 8 条 `run-dependencies` 测试，双处注册后共 33 个测试文件；`check-prefix-budget` 实测 6803 tokens）；**P2-4c 进度卡片已完成**（`progress-ui.mjs` `blocked` warn 状态 + 依赖行/证据行 + `detail` 拉取完整字段，全部 `esc()` 且不渲染 `logPath`；新增 3 条 `progress-ui` 测试，双处注册后共 34 个测试文件；未改 MCP schema，prefix 仍 6803 tokens）；v1.1 自动排队（`blocked` 状态 + 队列）未做（详见 P2-3 / P2-4 节）。

### 6.3 对外渠道现状（Observed，截至 2026-12-21）

- **已完成/已上架**：
  - Glama：`https://glama.ai/mcp/servers/ClearloveUzi7/hagemi-crew` 已认领，已显示英文 README（`Last known commit: e38f9ee`）；后续改 README 后在后台点 **Sync Server**；
  - ModelScope：`https://modelscope.cn/mcp/servers/situ777/hagemi-crew` 已上架，中文 README 已修复（`xxxx` 串已清除）；后续更新需手动重粘；
  - `punkpeye/awesome-mcp-servers` PR #24013 已提交（OPEN/MERGEABLE）；
  - `biTQ-m/awesome-antigravity-plugins`：**需确认是否已提交 PR**，不要重复提交。
- **仍阻塞**：Official MCP Registry —— `package.json` 仍是 `private: true`、npm 未登录、`agy-agency-agents` 未 vendor；解锁步骤：npm 登录 + 去 `private` + 发布 npm 包 + 填真实包名 + `mcp-publisher publish`。
- **后续发版同步**：按 ai-memory `procedures/hagemi-crew-external-channel-release-sync.md`（pinned）、lanxi-memory 与本地 `AGENTS.md` §7 执行；**不要再按 v1 的“从零提交”清单重复操作**。
- **对外文案工具数**：统一为 **26**（README 已是 26）；检查旧文案中残留的“25 个”并修正。

---

## 七、待确认/实测清单（Assumed）

| 项 | 需确认内容 | 验证方式 |
|---|---|---|
| PreToolUse 改写 | **Observed ✅**：宿主接受 `{overwrite:{...args, patch}}`；args 在 `toolCall.args`；`run_command` 参数键 `CommandLine` / `NotificationTimeoutSeconds` / `IsDaemon` 均已实测（patch 必须用同名键） | 已完成（2026-12-21，Run 2/7/8） |
| PreInvocation block | **Observed ❌**：顶层 `{decision:"block"}` 与 `{output:{decision:"block"}}` 均不生效（模型照常被调用，`status=SUCCESS`）；`injectSteps` 注入有效 | 已完成（Run 3/4）；`HAGEMI_IDLE_BLOCK_VERIFIED` 保持关闭 |
| PreInvocation 字段 | **Observed**：`lastUserInput`/`conversationId`/`cwd`/`modelName`/`transcriptPath`/`workspacePaths`/`invocationNum`/`initialNumSteps` 存在；真实空转 notice 原文尚未采集 | 部分实测；真实空转场景 NOT RUN |
| Stop payload | **Observed**：有 `conversationId/rootConversationId/terminationReason("NO_TOOL_CALL")/fullyIdle/continuationActive/executionNum/error/lastUserInput/modelName`；**无 `durationMs`** | 已完成（Run 1/3/4/5/6） |
| PostToolUse | **Observed ✅**：支持；`run_command` 与 `write_file` 均触发；字段 `toolCall` + `result`（截断后文本；写文件成功为 `Created file.`）+ `error`（成功/命令非零退出都是 `""`）+ `stepIdx`；PreToolUse read matcher 实测 `toolCall.name="read_file"`（Run 9） | 已完成（Run 1/5/6/9） |
| 8,800 B 阈值 | **Observed**：宿主内联工具输出截断边界实测 10,239 B（10,240 级；328 B 头 + 4,901 B + 64 B `<truncated 20153 of 30045 bytes from the middle of the output>` 标记 + 4,946 B 尾），完整原文落盘 `steps/<n>/output.txt`（30,045 B）；8,800 B 帽在其下安全；MCP JSON 回包是否同阈值未单独实测（Assumed 同机制） | 已完成（Run 6） |
| transcript | 本机 `transcript.jsonl` 路径与 usage 字段（含 `thinkingTokens`） | **已采样（Observed 2026-12-21）**：`~/.gemini/antigravity/brain/<conversationId>/.system_generated/logs/transcript.jsonl`；字段为 `step_index/source/type/status/created_at(ISO)/model/content/tool_calls/thinking(string)/input_tokens/cache_read_tokens/output_tokens/...`，无 `usage.*`、无 `thinkingTokens`（详见 §P1-4 落地状态） |
| Lazy 工具 | 宿主是否支持 `notifications/tools/list_changed` | MCP 协议探针 / 查宿主文档 |
| 5h 额度 | **Observed ✅**：`agy usage --json` → `command.data.groups[].buckets[]`（`window:"5h"`、`remaining_fraction` 0..1、`reset_time` UTC ISO，可能缺省） | 已完成（数据源 + 代码实现 + 真机 sidecar GET/POST 200 与快照落盘 2026-12-21：`core/host-quota.mjs` / `core/routes/host-quota.mjs` / 控制台卡片，见 §P1-5） |
| 品牌名 | 已裁决（2026-12-21）：统一“哈基米工程队”；仓库 tracked 文件与本地 `AGENTS.md` 均已同步 | 无需再确认（Observed：`git grep` 无“哈基米工作队”） |
| Windows 通知 | Windows 11 专注助手/勿扰模式会静默抑制托盘气泡 | 实测前确认系统通知开关；必要时控制台日志/声音兜底 |

- **§7 真实宿主探针进度（Observed，2026-12-21）**：
  - 本机 `agy.exe` 位于 `C:\Users\111\.local\bin\agy.exe`；`agy plugin list` 显示已安装的是旧名 `stitu-o-workbench` v1.9.0（`C:\Users\111\.gemini\config\plugins\stitu-o-workbench\hooks.json` 用绝对路径指向本仓库 `vendor/...` hooks；单个 hook 组件），本仓库 `plugin/`（`hagemi-crew` 2.3.8）未安装。**重要（Observed，2026-12-21 23:11）**：该宿主 `hooks.json` 原版只挂了旧的 5 类事件，缺少 `cache-guard` / `read-dedup-guard` / `idle-wakeup-guard` / `PostToolUse`；已按仓库根 `hooks.json` 全量同步（before SHA `cf04c7b7…47ad`，after `d1858966…97bf4`，备份 `hooks.json.bak-before-full-mounts-202612211511`）。宿主会话启动时加载 hooks、不支持热替换，所以**新挂载需重启/新开会话才生效**；回滚：把备份文件复制回 `hooks.json`。
  - **真实宿主探针（Observed，2026-12-21 晚，agy CLI 1.6.1；`agy -p ... --dangerously-skip-permissions --print-timeout Ns --output-format stream-json`；日志 `scratch/p7-probe-notes.md`、`scratch/agy-host-probe-payloads.jsonl`、`scratch/agy-probe-run-{1..9}*.stream.jsonl`、`scratch/p7b-probe-summary.json`）**：
    - **PreToolUse 改写 ✅**（Run 2/7/8）：`CommandLine` 改写生效；`NotificationTimeoutSeconds`（原 600 → 210）输出 `Changed: NotificationTimeoutSeconds.`；`IsDaemon`（原 false → true，原 timeout 1800）输出 `Changed: IsDaemon.` 且响应变为 `Waiting for background task completion.`。
    - **read matcher ✅**（Run 9）：探针 matcher 写 `read_file|view_file`，读文件命中 `PreToolUse:read`，payload `toolCall.name="read_file"`、args `{Path}`；`view_file` 未作为 toolCall.name 出现（保留双别名覆盖）。
    - **PreInvocation block ❌**（Run 3/4）：顶层 `{decision:"block",reason,systemMessage}` 与 `{output:{decision:"block",reason,systemMessage}}` 都未拦截，`result.status=SUCCESS`、`response="OK\n"`。`HAGEMI_IDLE_BLOCK_VERIFIED` 保持关闭；`idle-wakeup-guard` 维持“零注入 + 记录命中”。
    - **PostToolUse ✅**（Run 1/5/6）：`run_command` 的 `result` 是截断后输出文本、`error` 成功/非零退出均为 `""`；edit 实际工具名 **`write_file`**，argKeys=`Content|Overwrite|Path`，成功 `result="Created file."`（13 B）、`error=""`（`hooks.json` 现有 edit matcher 已含 `write_file`；read 工具在 CLI init 中显示为 `view_file`，但 Run 9 实测 PreToolUse payload `toolCall.name="read_file"` 且 matcher 命中）。
    - **Stop ✅**：有 `terminationReason`（`NO_TOOL_CALL`）、`fullyIdle`、`continuationActive`、`executionNum`、`error`；**无 `durationMs`**，`task-notify` 仍只在 `terminationReason === "ERROR"` 时通知。
    - **8,800 B 阈值**（Run 6）：30,000 B `run_command` 输出在 PostToolUse 前被宿主截断为 10,239 B（中间截断标记 `\n<truncated 20153 of 30045 bytes from the middle of the output>\n`，前 4,901 B + 后 4,946 B + 328 B 头），完整原文落盘 `~/.gemini/antigravity-cli/brain/<cid>/.system_generated/steps/9/output.txt`（30,045 B）；8,800 B 帽安全。
    - **Lazy 工具**（`notifications/tools/list_changed`）：仍 NOT RUN（需 MCP 协议探针或宿主文档）。
  - **探针收尾**：Run 7/8/9 后宿主 `hooks.json` 已自动恢复为探针前版本并 SHA256 校验 `restoredMatch=true`（`cf04c7b7…47ad`）；随后按计划全量同步挂载（见上，备份 `hooks.json.bak-before-full-mounts-202612211511`，回滚用该备份）；探针版另存 `hooks.json.probe-20261221`（非默认加载路径）。
  - **会话内热重载实测（Observed）**：运行中的 IDE 会话里把已安装 `hooks.json` 临时替换为只记录 payload 的探针 hook（原文件备份为 `hooks.json.bak-20261221-2055`，执行 `run_command` / `read_file` 后未产生任何探针记录），说明宿主在会话启动时加载 hooks、不支持热替换；该备份已恢复并以 SHA256 校验一致（`RESTORED_MATCH=True`）。
  - 探针脚本与配置保留在 `scratch/agy-host-probe.mjs`、`scratch/agy-host-probe-hooks.json`、`scratch/agy-host-probe-mode.json`（`scratch/` 被 gitignore）；用户登录后可直接替换 `hooks.json` 重跑同一流程，或重启宿主新开会话重试。

---

*本 v2.1 文档由 2026-12-21 审阅结论修订并复核微修；原 v1 保留在 `hagemi_crew_fusion_roadmap.md.bak-20261221-1258`。审阅明细见 `docs/fusion-roadmap-review-2026-12-21.md`（`docs/` 被 `.gitignore` 忽略）。*
