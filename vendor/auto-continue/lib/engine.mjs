// auto-continue · 共享引擎：配置、状态、转录解析、错误分类、联网检测
// 移植自 HsiangNianian/dsh-auto-continue (MIT) 的核心判定逻辑，适配 Antigravity 生命周期钩子。
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import dns from "node:dns";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { detectFakeGreen } from "./fake-green.mjs";

export const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const DEFAULT_CONFIG = {
  // 常规
  enabled: true,                 // 全局总开关
  resumeSilentTurns: true,       // 只输出了思考、没有可见输出的回合也续跑
  resumeCompletedTurns: false,   // 默认会话模式：false 仅故障恢复，true 自主循环
  loopMaxIterations: 0,          // 自主循环轮数上限，0 不限
  loopStopMarker: "",            // 完成标记，模型单独一行写出时停止循环
  guardTools: true,              // 幂等护栏：告诉模型上一步工具是否完成
  loopGuard: true,               // 循环守卫
  injectSessionHint: true,       // 新会话注入一条简短提示（/auto-continue 用法）
  verbose: true,                 // 写日志文件
  // 重试策略
  graceMs: 3000,
  cooldownMs: 20000,
  maxConsecutive: 3,
  backoffFactor: 2,
  backoffMaxMs: 300000,
  classify: true,
  retryableErrorPatterns: "",
  pauseWhenOffline: true,
  offlineCheckMs: 15000,
  offlineMaxWaitMs: 300000,
  hookBudgetMs: 100000,          // 单次 Stop 钩子内最多等待多久（需小于 hooks.json 的 timeout）
  // 循环守卫
  loopToolRepeat: 5,
  loopRepeatText: 4,
  loopGuardRewarnAfter: 5,
  // 假绿守卫（模块 B）：命中「命令掩盖 / stub 占位 / 无测试输出却宣称通过」时拦住盲目续跑
  fakeGreenGuard: true,            // 总开关
  fakeGreenAllowOnce: false,       // 置 true：下一次命中只放行一次，用后自动复位（控制台可一键设置）
  fakeGreenMaxBlocks: 2,           // 同一会话同一证据连续拦截上限，超过后降级为告警放行（0 = 不限）
  fakeGreenBlockText:
    "[auto-continue · Fake-green 假绿守卫] 检测到疑似「假绿」：{reason}\n证据：\n{evidence}\n不要用 || true / ErrorAction SilentlyContinue / TODO 占位掩盖失败，也不要在没有测试输出时宣称全部通过。请先真实运行验证并贴出测试输出再结束；确属误报可在控制台点「本次放行」。",
  // 继续文本（支持 {code} {message} {status} {tool} {result} {errorCount} {elapsed}）
  continueText:
    "[auto-continue] 上一回合因错误中断({code}{status}: {message}，第 {errorCount} 次)。请从中断处直接继续，不要向用户确认是否继续。",
  continueTextMaxTokens:
    "[auto-continue] 上一回合触到输出/调用上限而被截断。请从中断处直接继续未完成的工作，不要重复已经完成的部分。",
  continueTextSilent:
    "[auto-continue] 你上一轮只输出了内部推理，既没有回复也没有调用工具，用户什么都没看到。每一轮都要以工具调用或可见回复结束。请继续。",
  continueTextLoop:
    "[auto-continue] 先核对最初的目标和当前进度。若目标要求的工作仍未完成，直接继续做，不要向用户确认。{markerRule}",
  markerRuleText:
    "若完成条件已经满足并验证过，单独一行写出 {marker} 然后停止。不要做原始范围之外的功能追加。",
  guardPendingText: "(上一步工具「{tool}」可能未完成，先确认状态再继续，不要重复执行)",
  guardDoneText: "(上一步工具「{tool}」已完成，结果: {result}；不要重复执行，直接继续)",
  loopText: "[auto-continue] 检测到你可能陷入循环(「{tool}」已连续重复执行且结果相同)。请停止重复刚才的动作，换一种方式继续，或向用户说明阻塞点。",
  loopTextRepeat: "[auto-continue] 检测到你连续 {count} 次输出完全相同的内容。请停止重复，换一种方式继续，或向用户说明阻塞点。",
  // 权限卡自动确认（CDP 主世界放行器；白名单外一律不碰）
  autoConfirm: true,               // 自动确认「Allow running <工具>?」权限卡的总开关（仅限白名单内工具）
  autoConfirmTools:
    "manage_task\nsearch_web\nupdate_focus\nupdate_steps\ninvoke_subagent\nsend_message", // 每行一个工具名；文件/终端/其它高危工具绝不加入
  autoConfirmSubmit: true,         // 旧版 DOM 点击器兼容项（新架构不使用）
  autoConfirmMode: "selected",     // "all"=所有项目区 | "selected"=仅 autoConfirmProjects 勾选的项目
  autoConfirmProjects: [],         // autoConfirmMode=selected 时生效：允许自动放行的项目文件夹 URI 列表
  autoConfirmSessions: [],         // autoConfirmMode=selected 时生效：允许自动放行的具体会话（conversationId）列表（比项目更精细，二选一/叠加均可）
};

// 危险工具硬黑名单：即使被写进 autoConfirmTools，也一律拒绝自动放行（fail-closed）。
// 覆盖 终端/命令、文件写入/修改/删除、Git、hook、凭据/密钥 类工具及其常见变体。
export const AUTO_CONFIRM_DENY = [
  // 终端 / 命令执行
  "run_command", "run_workflow", "run_checks", "run_in_terminal", "terminal", "bash", "shell", "powershell", "pwsh", "cmd", "exec", "execute", "execute_command", "spawn", "process", "command", "unsandboxed", "escalate_admin",
  // 文件写入 / 修改 / 删除
  "write_file", "write_to_file", "edit_file", "replace_file_content", "multi_replace_file_content", "apply_patch", "apply_edits", "delete_file", "remove_file", "create_file", "move_file", "rename_file", "write",
  // Git
  "git", "git_commit", "git_push",
  // hook / 凭据 / 密钥
  "hook", "hooks", "credential", "credentials", "secret", "secrets", "password", "token", "api_key", "apikey", "private_key",
];
// 名称前缀兜底（覆盖未列全的变体）；安全工具（read_/list_/search_/update_/manage_/invoke_/send_ 等）不匹配。
export const AUTO_CONFIRM_DENY_PATTERN = /^(run_|write_|edit_|replace_|multi_replace_|apply_|delete_|remove_|create_|move_|rename_|git|bash|shell|powershell|pwsh|terminal|exec|credential|secret|password|token|hook|unsandboxed|escalate_admin)/i;

// 把「工具清单」净化：去空、转小写、去重，并剔除危险工具。返回 { tools, rejected }。
export function sanitizeAutoConfirmTools(tools) {
  const arr = Array.isArray(tools) ? tools : String(tools == null ? "" : tools).split(/[\r\n,]+/);
  const deny = new Set(AUTO_CONFIRM_DENY);
  const out = [];
  const rejected = [];
  for (const raw of arr) {
    const t = String(raw == null ? "" : raw).trim().toLowerCase();
    if (!t) continue;
    if (deny.has(t) || AUTO_CONFIRM_DENY_PATTERN.test(t)) { rejected.push(t); continue; }
    if (!out.includes(t)) out.push(t);
  }
  return { tools: out, rejected };
}

export function loadConfig(overrides = {}, env = process.env) {
  const cfg = { ...DEFAULT_CONFIG };
  const rootFile = path.join(PLUGIN_ROOT, "config.json");
  const file = env.AUTO_CONTINUE_CONFIG || rootFile;
  const applyFile = (f, isExternal) => {
    try {
      if (!f || !fs.existsSync(f)) return;
      const raw = JSON.parse(fs.readFileSync(f, "utf8"));
      if (!raw || typeof raw !== "object") return;
      // 旧版外部配置可能缺少 autoConfirmTools 字段；此时不要让其中的空数组
      // 覆盖插件基线里已经配置好的项目/会话白名单（现代配置写了该字段则完全尊重）。
      const legacyAc = isExternal && !Object.prototype.hasOwnProperty.call(raw, "autoConfirmTools");
      for (const [k, v] of Object.entries(raw)) {
        if (v === undefined || v === null) continue;
        if (legacyAc && (k === "autoConfirmProjects" || k === "autoConfirmSessions") && Array.isArray(v) && v.length === 0) continue;
        cfg[k] = v;
      }
    } catch {
      /* 配置损坏时用默认值/上一份配置 */
    }
  };
  // 先读插件自带配置作为基线，再用外部指定配置覆盖：避免旧版用户配置缺少
  // autoConfirmTools / autoConfirmProjects 等新字段时把白名单回退成不完整默认值。
  applyFile(rootFile, false);
  if (file !== rootFile) applyFile(file, true);
  for (const [k, v] of Object.entries(overrides || {})) if (v !== undefined) cfg[k] = v;
  return cfg;
}

export function dataDir(env = process.env) {
  if (env.PLUGIN_DATA) return env.PLUGIN_DATA;
  const home = env.USERPROFILE || env.HOME || os.homedir();
  const base = env.ANTIGRAVITY_CONFIG_DIR || path.join(home, ".gemini", "antigravity");
  return path.join(base, "plugin_data", "auto-continue");
}

export function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    const finish = () => resolve(data);
    if (process.stdin.isTTY) return resolve("");
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => (data += c));
    process.stdin.on("end", finish);
    process.stdin.on("error", finish);
  });
}

export function parsePayload(raw) {
  try {
    const s = String(raw || "").trim();
    return s ? JSON.parse(s) : {};
  } catch {
    return {};
  }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

// ---------- 控制台 sidecar 保障 ----------
// 工具栏按钮 / MCP 工具都依赖本机 HTTP 控制台；sidecar 平时由 Antigravity 在用户打开面板时拉起，
// 这里在钩子里顺手确认它活着，没活着就静默拉起一个（随机端口，不与宿主实例冲突）。

export function dashboardRuntimeFile(env = process.env) {
  const home = env.USERPROFILE || env.HOME || os.homedir();
  const base = env.ANTIGRAVITY_EXECUTABLE_DATA_DIR || env.ANTIGRAVITY_CONFIG_DIR || path.join(home, ".gemini", "antigravity");
  return path.join(base, "plugin_data", "auto-continue", "runtime.json");
}

export function dashboardRuntime(env = process.env) {
  try {
    const d = JSON.parse(fs.readFileSync(dashboardRuntimeFile(env), "utf8"));
    let alive = false;
    try { process.kill(Number(d.pid), 0); alive = true; } catch { /* not running */ }
    return { alive: alive && !!d.url, url: d.url || "", port: d.port || 0 };
  } catch {
    return { alive: false, url: "", port: 0 };
  }
}

// 非阻塞：发现没活着就 spawn 后立刻返回，不等它 ready（钩子是同步预算的）。
// 固定用 18797（宿主 sidecar 用 18796），这样渲染进程里的工具栏按钮不用读 runtime.json 就能找到它。
// AUTO_CONTINUE_HOOK_PORT 仅供测试隔离使用。
export const HOOK_DASHBOARD_PORT = Number(process.env.AUTO_CONTINUE_HOOK_PORT) || 18797;

// 探测固定端口上有没有服务在听（连接成功即算，≤ timeoutMs）。
function portOpen(port, timeoutMs = 700) {
  return new Promise((resolve) => {
    let done = false;
    const sock = net.connect({ port, host: "127.0.0.1" });
    const fin = (v) => {
      if (done) return;
      done = true;
      try { sock.destroy(); } catch { /* ignore */ }
      resolve(v);
    };
    sock.setTimeout(timeoutMs, () => fin(false));
    sock.once("connect", () => fin(true));
    sock.once("error", () => fin(false));
  });
}

// 多个钩子同时发现服务不在时，只让第一个去 spawn（5 秒内的锁视为有效），避免堆出一串随机端口的残留实例。
function claimSpawnSlot(env) {
  const lock = path.join(path.dirname(dashboardRuntimeFile(env)), ".spawn.lock");
  try {
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    const age = Date.now() - fs.statSync(lock).mtimeMs;
    if (age < 5000) return false;
    fs.unlinkSync(lock);
  } catch { /* 无锁文件 */ }
  try { fs.writeFileSync(lock, String(process.pid), { flag: "wx" }); return true; } catch { return false; }
}

export async function ensureDashboardAsync(env = process.env) {
  const rt = dashboardRuntime(env);
  // 关键：看的是「固定端口有没有人听」，而不是 runtime.json 里的实例活没活。
  // 否则当随机端口实例还活着、18797 却被重启杀掉时，这里会误判为已就绪，工具栏按钮就永远找不到服务。
  if (await portOpen(HOOK_DASHBOARD_PORT)) {
    return rt.alive ? rt : { alive: true, url: `http://127.0.0.1:${HOOK_DASHBOARD_PORT}/`, port: HOOK_DASHBOARD_PORT };
  }
  if (!claimSpawnSlot(env)) return rt;
  try {
    const env2 = { ...env, PORT: String(HOOK_DASHBOARD_PORT) };
    delete env2.ANTIGRAVITY_SIDECAR_WEB_PORT; // 宿主 sidecar 的端口变量不能覆盖我们固定用的端口
    const child = spawn(process.execPath, [path.join(PLUGIN_ROOT, "sidecars", "dashboard", "server.mjs")], {
      detached: true, stdio: "ignore", windowsHide: true,
      env: env2,
    });
    child.unref();
  } catch { /* 拉不起也不影响钩子 */ }
  return rt;
}

// ---------- 日志 / 状态 ----------

export function log(dir, cfg, msg) {
  if (!cfg.verbose) return;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const line = `${new Date().toISOString()} [auto-continue] ${msg}\n`;
    fs.appendFileSync(path.join(dir, "auto-continue.log"), line);
  } catch {
    /* 日志失败不影响钩子 */
  }
}

export function loadState(dir) {
  const file = path.join(dir, "state.json");
  try {
    if (fs.existsSync(file)) {
      const s = JSON.parse(fs.readFileSync(file, "utf8"));
      s.conversations = s.conversations || {};
      s.handled = s.handled || {};
      return s;
    }
  } catch {
    /* fallthrough */
  }
  return { conversations: {}, handled: {} };
}

export function saveState(dir, state) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, "state.json.tmp");
    fs.writeFileSync(tmp, JSON.stringify(state, null, 1));
    fs.renameSync(tmp, path.join(dir, "state.json"));
  } catch {
    /* 状态写入失败不影响钩子 */
  }
}

function bump(st, key) {
  const today = new Date().toISOString().slice(0, 10);
  st.stats = st.stats && st.stats.day === today ? st.stats : { day: today };
  st.stats[key] = (st.stats[key] || 0) + 1;
}

// ---------- 假绿守卫（模块 B）辅助 ----------

/** 一次性放行开关用后复位：把 config.json 里的 fakeGreenAllowOnce 改回 false（best-effort） */
export function consumeFakeGreenAllowOnce(env = process.env) {
  const file = env.AUTO_CONTINUE_CONFIG || path.join(PLUGIN_ROOT, "config.json");
  try {
    if (!fs.existsSync(file)) return false;
    const cur = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!cur || cur.fakeGreenAllowOnce !== true) return false;
    cur.fakeGreenAllowOnce = false;
    const tmp = file + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(cur, null, 2) + "\n");
    fs.renameSync(tmp, file);
    return true;
  } catch {
    return false;
  }
}

/** 记一条假绿拦截/放行记录（state.fakeGreen，供控制台读取最近拦截记录） */
function pushFakeGreenRecord(state, entry) {
  const rec = { t: Date.now(), ...entry };
  if (!state.fakeGreen || typeof state.fakeGreen !== "object") state.fakeGreen = { blocks: [], last: null };
  if (!Array.isArray(state.fakeGreen.blocks)) state.fakeGreen.blocks = [];
  state.fakeGreen.blocks.push(rec);
  if (state.fakeGreen.blocks.length > 20) state.fakeGreen.blocks.splice(0, state.fakeGreen.blocks.length - 20);
  state.fakeGreen.last = rec;
  return rec;
}

/**
 * 汇总假绿检测的输入：
 * - text    : 最近一条模型可见输出（+ 停止钩子带回的最后一条消息）
 * - commands: 自上次用户输入以来调用过的命令
 * - results : 工具输出尾部（只用于判断「有没有真实测试输出 / 有没有失败」）
 */
export function collectFakeGreenInput(entries, tail, payload = {}, opts = {}) {
  let lastUserIndex = -1;
  for (let i = 0; i < entries.length; i++) if (entries[i].type === "USER_INPUT") lastUserIndex = i;
  const baseStart = lastUserIndex + 1;
  const cursorRaw = Number(opts && opts.cursor);
  const cursorActive = Number.isFinite(cursorRaw) && cursorRaw > 0 && cursorRaw >= baseStart && cursorRaw <= entries.length;
  const start = cursorActive ? Math.floor(cursorRaw) : baseStart;
  const commands = [];
  const results = [];
  let scannedLastPlannerText = "";
  for (let i = start; i < entries.length; i++) {
    const e = entries[i];
    if (e.type === "PLANNER_RESPONSE") {
      const t = textOf(e.content).trim();
      if (t) scannedLastPlannerText = t;
      for (const c of e.tool_calls || []) {
        const a = c && typeof c.args === "object" && c.args ? c.args : {};
        const cmd = a.command ?? a.cmd ?? a.script ?? a.CommandLine ?? a.commandLine ?? "";
        if (typeof cmd === "string" && cmd.trim()) commands.push(cmd.trim().slice(0, 2000));
      }
    } else if (e.type === "GENERIC") {
      const t = textOf(e.content).trim();
      if (t) results.push(t.slice(0, 2000));
    }
  }
  // 拦截复扫去重：cursor 生效时只用游标之后的新模型文本，避免旧宣称/旧负向输出反复触发
  const tailText = cursorActive ? scannedLastPlannerText : String(tail?.lastPlannerText || "");
  const text = [tailText, String(payload.last_assistant_message || payload.assistant_message || payload.output || "")]
    .filter((s) => s.trim())
    .join("\n");
  return { text: text.slice(-20000), commands: commands.slice(-20), results: results.slice(-10) };
}

function fillFakeGreenText(cfg, fg) {
  const template =
    typeof cfg.fakeGreenBlockText === "string" && cfg.fakeGreenBlockText.trim()
      ? cfg.fakeGreenBlockText
      : DEFAULT_CONFIG.fakeGreenBlockText;
  const evidence = (fg.evidence || []).slice(0, 5).map((e, i) => `${i + 1}. ${e}`).join("\n");
  return fill(template, { reason: fg.reason, evidence, severity: fg.severity });
}


function record(st, event, detail) {
  st.history = st.history || [];
  st.history.push({ t: Date.now(), event, detail: String(detail || "").slice(0, 300) });
  if (st.history.length > 20) st.history.splice(0, st.history.length - 20);
}

// 会话模式：'default' | 'off' | 'loop'（由 /auto-continue 命令写入，按 conversationId 存放）
export function sessionMode(dir, conversationId) {
  try {
    const f = path.join(dir, "modes", `${conversationId}.json`);
    if (fs.existsSync(f)) {
      const m = JSON.parse(fs.readFileSync(f, "utf8")).mode;
      if (m === "off" || m === "loop" || m === "default") return m;
    }
  } catch {
    /* ignore */
  }
  return "default";
}

export function setSessionMode(dir, conversationId, mode) {
  const d = path.join(dir, "modes");
  fs.mkdirSync(d, { recursive: true });
  const f = path.join(d, `${conversationId}.json`);
  if (mode === "default") {
    try { fs.unlinkSync(f); } catch { /* ok */ }
    return;
  }
  fs.writeFileSync(f, JSON.stringify({ mode, t: Date.now() }));
}

// ---------- 转录解析 ----------

export function resolveTranscriptPath(payload, cfg) {
  if (cfg.transcriptPathOverride) return cfg.transcriptPathOverride;
  return payload.transcriptPath || "";
}

export function readTranscript(transcriptPath) {
  try {
    if (!transcriptPath || !fs.existsSync(transcriptPath)) return [];
    return fs
      .readFileSync(transcriptPath, "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        try { return JSON.parse(l); } catch { return null; }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

function textOf(content) {
  if (content == null) return "";
  if (typeof content === "string") return content;
  try { return JSON.stringify(content); } catch { return String(content); }
}

function hash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return String(h);
}

/** 用户消息标识：下标 + 内容摘要，用于判断"用户是否发过新消息" */
export function userKeyOf(entries) {
  const { lastUserIndex } = analyzeTail(entries);
  if (lastUserIndex < 0) return "";
  return `${lastUserIndex}:${hash(textOf(entries[lastUserIndex].content))}`;
}

/**
 * 分析转录尾部：
 * - lastUserIndex: 最后一条用户输入的下标（用于判断"用户发过新消息"）
 * - lastPlanner: 最后一条模型回复
 * - lastPlannerText: 最后一条有可见文本的模型回复
 * - pendingTool / doneTool: 最近一次带工具调用的模型回复中，工具是否已有结果
 */
export function analyzeTail(entries) {
  let lastUserIndex = -1;
  let lastPlanner = null;
  let lastPlannerText = "";
  let lastToolPlannerIndex = -1;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.type === "USER_INPUT") lastUserIndex = i;
    if (e.type === "PLANNER_RESPONSE") {
      lastPlanner = e;
      if (Array.isArray(e.tool_calls) && e.tool_calls.length) lastToolPlannerIndex = i;
      const t = textOf(e.content).trim();
      if (t) lastPlannerText = t;
    }
  }
  let pendingTool = null;
  let doneTool = null;
  if (lastToolPlannerIndex >= 0) {
    const calls = entries[lastToolPlannerIndex].tool_calls || [];
    const results = [];
    for (let i = lastToolPlannerIndex + 1; i < entries.length; i++) {
      if (entries[i].type === "GENERIC") results.push(entries[i]);
    }
    if (results.length >= calls.length) {
      doneTool = { name: String(calls[calls.length - 1]?.name || ""), result: textOf(results[results.length - 1]?.content).slice(0, 200) };
    } else {
      pendingTool = { name: String(calls[results.length]?.name || calls[0]?.name || ""), done: results.length, total: calls.length };
    }
  }
  return { lastUserIndex, lastPlanner, lastPlannerText, pendingTool, doneTool };
}

/** 完成标记：必须单独成一行，且不在代码块内 */
export function hasStopMarker(text, marker) {
  if (!marker || !text) return false;
  const m = marker.trim();
  if (!m) return false;
  let inFence = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (/^(```|~~~)/.test(line)) { inFence = !inFence; continue; }
    if (!inFence && line === m) return true;
  }
  return false;
}

// ---------- 错误分类（移植自 dsh-auto-continue core.ts）----------

export function failureFacts(error) {
  let code = "";
  let message = "";
  let status;
  if (typeof error === "string") message = error;
  else if (error && typeof error === "object") {
    code = String(error.code || error.status_code || "");
    message = String(error.message || error.msg || error.toString?.() || JSON.stringify(error));
    if (typeof error.status === "number") status = error.status;
    else if (typeof error.http_status === "number") status = error.http_status;
  } else if (error != null) message = String(error);
  const m = /\b([45]\d\d)\b/.exec(message);
  if (status === undefined && m) status = Number(m[1]);
  if (!code) {
    const c = /\b([A-Z][A-Z_]{3,})\b/.exec(message);
    if (c) code = c[1];
  }
  return { code, message, status };
}

export function isTransientFailure(failure, retryableErrorPatterns = "") {
  const haystack = `${failure.code} ${failure.status ?? ""} ${failure.message}`.toLowerCase();
  const explicitlyRetryable = retryableErrorPatterns
    .split(/\r?\n/)
    .map((p) => p.trim().toLowerCase())
    .filter((p) => p !== "")
    .some((p) => haystack.includes(p));
  if (explicitlyRetryable) return true;
  const status = failure.status;
  if (status !== undefined && (status === 401 || status === 403)) return false;
  if (failure.code === "MALFORMED_RESPONSE") return true;
  const permanent =
    /auth|unauthor|forbidden|credential|api[_-]?key|permission/i.test(haystack) ||
    /insufficient.*(balance|quota)|billing|payment|quota.*exceeded/i.test(haystack) ||
    /model.*not[\s_-]?found|unknown[\s_-]?model(?:\s+key)?|not.*support.*model/i.test(haystack) ||
    /context.*(length|limit|overflow|exceed)|token.*limit|max.*context/i.test(haystack) ||
    /subagent.*(routing|route)|ambiguous\s+subagent/i.test(haystack) ||
    /invalid[_-]?request|bad[_-]?request/i.test(haystack);
  return !permanent;
}

export function isNetworkFailure(failure) {
  if (/^(TRANSPORT|TIMEOUT|NETWORK|E(CONN|NET|HOST|AI_|NOTFOUND|TIMEDOUT|PIPE))/i.test(failure.code)) return true;
  return (
    /network|fetch failed|econn|enotfound|eai_again|etimedout|enetunreach|ehostunreach|enetdown|getaddrinfo|socket hang up|offline|could not reach|connection (reset|refused|closed)|timed? ?out/i.test(
      failure.message,
    )
  );
}

// ---------- 联网检测（只做网卡检查与 DNS 解析，不建立连接）----------

export function hasNonLoopbackInterface() {
  try {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const ni of list || []) {
        if (ni.family === "IPv4" && ni.address && !ni.address.startsWith("127.")) return true;
      }
    }
  } catch {
    /* ignore */
  }
  return false;
}

export function canResolve(host, timeoutMs = 3000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    dns.lookup(host, (err) => {
      clearTimeout(timer);
      resolve(!err);
    });
  });
}

export async function isOnline(env = process.env) {
  if (!hasNonLoopbackInterface()) return false;
  if (env.HTTP_PROXY || env.HTTPS_PROXY || env.ALL_PROXY || env.http_proxy || env.https_proxy || env.all_proxy) return true;
  for (const host of ["api.deepseek.com", "www.baidu.com", "one.one.one.one"]) {
    if (await canResolve(host)) return true;
  }
  return false;
}

// ---------- 文本占位符 ----------

export function fill(text, vars) {
  return String(text).replace(/\{(\w+)\}/g, (m, k) => (k in vars && vars[k] !== undefined ? String(vars[k]) : m));
}

export function guardSuffix(cfg, tail) {
  if (!cfg.guardTools) return "";
  if (tail.pendingTool) return "\n" + fill(cfg.guardPendingText, { tool: tail.pendingTool.name });
  if (tail.doneTool) return "\n" + fill(cfg.guardDoneText, { tool: tail.doneTool.name, result: tail.doneTool.result });
  return "";
}

// ---------- Stop 钩子核心 ----------

const STOP_REASONS_IGNORED = new Set([
  "USER_CANCELED",
  "TERMINAL_CUSTOM_HOOK",
  "TERMINAL_STEP_TYPE",
  "INJECTED_RESPONSE",
  "MAX_FORCED_INVOCATIONS",
]);

/**
 * @returns {{ output: object, decision?: string, detail?: string }}
 */
export async function handleStop(payload, cfg, dir, deps = {}) {
  const out = { output: {} };
  if (!cfg.enabled) return { ...out, decision: "disabled" };
  const conv = String(payload.conversationId || "").trim();
  if (!conv) return { ...out, decision: "no-conversation" };
  const reason = String(payload.terminationReason || "");
  const state = loadState(dir);
  const st = (state.conversations[conv] ||= { count: 0, loopCount: 0, lastUserIndex: -1, lastContinueAt: 0, history: [] });

  const mode = sessionMode(dir, conv);
  if (mode === "off") {
    st.count = 0; st.loopCount = 0;
    saveState(dir, state);
    return { ...out, decision: "session-off" };
  }
  if (STOP_REASONS_IGNORED.has(reason)) {
    if (reason === "USER_CANCELED") { st.count = 0; st.loopCount = 0; saveState(dir, state); }
    return { ...out, decision: "ignored:" + reason };
  }
  if (payload.fullyIdle === false && reason !== "ERROR") return { ...out, decision: "not-idle" };

  const entries = readTranscript(resolveTranscriptPath(payload, cfg));
  const tail = analyzeTail(entries);
  // 用户发过新消息 / 点过停止 → 计数清零（用 下标+内容摘要 识别"同一条用户消息"）
  const userKey = tail.lastUserIndex >= 0 ? `${tail.lastUserIndex}:${hash(textOf(entries[tail.lastUserIndex].content))}` : "";
  if (userKey && userKey !== st.lastUserKey) {
    st.count = 0; st.loopCount = 0; st.lastUserKey = userKey; st.lastLoopWarnAt = 0;
    st.fakeGreenKey = ""; st.fakeGreenBlocks = 0; st.fakeGreenCursor = 0; st.fakeGreenUserAllowUsedKey = "";
  }

  // ---- 模块 B：Fake-green 假绿守卫 ----
  // 在「是否续跑 / 是否算正常结束」落盘之前先扫一遍：
  // 命中假绿 → 不续跑、不记正常完成，而是阻断并把清晰告警写进状态与日志，要求先真实验证。
  if (cfg.fakeGreenGuard !== false && reason === "NO_TOOL_CALL") {
    const fg = detectFakeGreen(collectFakeGreenInput(entries, tail, payload, { cursor: st.fakeGreenCursor }));
    if (fg.detected) {
      const fromPayload = payload.allowOnce === true;
      const fromConfig = cfg.fakeGreenAllowOnce === true;
      const lastUserText = tail.lastUserIndex >= 0 ? textOf(entries[tail.lastUserIndex]?.content) : "";
      const hasUserAllowCmd = /\/allow-fake-green|放行假绿/.test(lastUserText);
      const fromUserCommand =
        !fromPayload && !fromConfig && hasUserAllowCmd && st.fakeGreenUserAllowUsedKey !== userKey;
      const allowOnce = fromPayload || fromConfig || fromUserCommand;
      if (allowOnce) {
        const allowSource = fromPayload ? "payload" : fromConfig ? "config" : "user-command";
        // 一次性放行：放行即消费，避免开关长期打开把守卫变成摆设
        if (!fromPayload) consumeFakeGreenAllowOnce();
        cfg.fakeGreenAllowOnce = false;
        if (fromUserCommand) st.fakeGreenUserAllowUsedKey = userKey;
        // 放行后清零同证据的连续拦截计数：下一次再命中从第 1 次重新计，避免刚放行就被判超限降级
        st.fakeGreenKey = "";
        st.fakeGreenBlocks = 0;
        bump(state, "fakeGreenAllowedOnce");
        record(st, "fake-green-allow-once", `${fg.severity} ${fg.reason}`);
        pushFakeGreenRecord(state, {
          conversationId: conv, severity: fg.severity, reason: fg.reason,
          evidence: fg.evidence.slice(0, 5), blocked: false, allowed: true,
          allowSource,
        });
        log(dir, cfg, `fake-green allow-once conv=${conv} source=${allowSource} severity=${fg.severity} reason=${fg.reason}`);
        saveState(dir, state);
      } else {
        const key = `${userKey}|${fg.severity}|${fg.reason}`;
        const blocks = st.fakeGreenKey === key ? (Number(st.fakeGreenBlocks) || 0) + 1 : 1;
        const cap = Number(cfg.fakeGreenMaxBlocks);
        const overCap = cap > 0 && blocks > cap;
        st.fakeGreenKey = key;
        st.fakeGreenBlocks = blocks;
        // 记录本轮触发拦截时的转录游标：后续 Stop 只扫描游标之后新产生的命令与输出
        st.fakeGreenCursor = entries.length;
        st.lastFakeGreenAt = Date.now();
        pushFakeGreenRecord(state, {
          conversationId: conv, severity: fg.severity, reason: fg.reason,
          evidence: fg.evidence.slice(0, 5), blocked: !overCap, count: blocks,
        });
        if (!overCap) {
          bump(state, "fakeGreenBlocked");
          record(st, "fake-green-blocked", `${fg.severity} ${fg.reason}`);
          log(dir, cfg, `fake-green blocked conv=${conv} severity=${fg.severity} blocks=${blocks} reason=${fg.reason} | ${fg.evidence.slice(0, 3).join(" ; ")}`);
          saveState(dir, state);
          return {
            output: { decision: "block", reason: fillFakeGreenText(cfg, fg) },
            decision: "fake-green-blocked",
            detail: fg.reason,
          };
        }
        // 同一证据反复命中（疑似误报）→ 降级为告警放行，避免把会话锁死
        bump(state, "fakeGreenWarned");
        record(st, "fake-green-warn", `${fg.severity} ${fg.reason}`);
        log(dir, cfg, `fake-green warn(over-cap=${cap}) conv=${conv} severity=${fg.severity} reason=${fg.reason}`);
        saveState(dir, state);
      }
    }
  }

  const budget = Math.max(0, Number(cfg.hookBudgetMs) || 0);
  const started = Date.now();
  const remaining = () => budget - (Date.now() - started);
  const wait = async (ms) => { const r = Math.min(ms, remaining()); if (r > 0) await sleep(r); };

  let text = null;
  let kind = null;

  const enforceBudget = () => {
    st.count += 1;
    if (st.count > cfg.maxConsecutive) {
      bump(state, "givenUp");
      record(st, "give-up", `${reason} x${st.count}`);
      log(dir, cfg, `give-up conv=${conv} reason=${reason} count=${st.count}`);
      saveState(dir, state);
      return false;
    }
    return true;
  };

  // 冷却：同一会话两次续跑的最小间隔 = cooldownMs × backoffFactor^(已续跑次数-1)，上限 backoffMaxMs
  const cooldown = async () => {
    if (!st.lastContinueAt) return;
    const interval = Math.min(cfg.cooldownMs * Math.pow(cfg.backoffFactor, Math.max(0, st.count - 1)), cfg.backoffMaxMs);
    const due = st.lastContinueAt + interval;
    if (Date.now() < due) await wait(due - Date.now());
  };

  if (reason === "ERROR") {
    const facts = failureFacts(payload.error);
    if (cfg.classify && !isTransientFailure(facts, cfg.retryableErrorPatterns)) {
      st.count = 0;
      bump(state, "skippedPermanent");
      record(st, "skip-permanent", `${facts.code} ${facts.status ?? ""} ${facts.message}`);
      log(dir, cfg, `skip permanent conv=${conv} ${facts.code} ${facts.status ?? ""} ${facts.message.slice(0, 200)}`);
      saveState(dir, state);
      return { ...out, decision: "permanent-error", detail: facts.message };
    }
    if (cfg.pauseWhenOffline && isNetworkFailure(facts) && !(await isOnline())) {
      // 断网挂起：等网络恢复，不消耗重试次数
      let online = false;
      while (remaining() > 0) {
        await wait(cfg.offlineCheckMs);
        if (await isOnline()) { online = true; break; }
      }
      if (!online) {
        bump(state, "offlineSuspended");
        record(st, "offline-suspended", facts.message);
        log(dir, cfg, `offline suspended conv=${conv}`);
        saveState(dir, state);
        return { ...out, decision: "offline" };
      }
    }
    if (!enforceBudget()) return { ...out, decision: "give-up" };
    await cooldown();
    await wait(cfg.graceMs);
    text = fill(cfg.continueText, {
      code: facts.code, status: facts.status !== undefined ? ` ${facts.status}` : "", message: facts.message.slice(0, 300),
      errorCount: st.count, elapsed: st.lastContinueAt ? Math.round((Date.now() - st.lastContinueAt) / 1000) + "s" : "",
    });
    kind = "error";
  } else if (reason === "MAX_TOKEN_BUDGET_EXCEEDED" || reason === "MAX_INVOCATIONS") {
    if (!enforceBudget()) return { ...out, decision: "give-up" };
    await cooldown();
    await wait(cfg.graceMs);
    text = cfg.continueTextMaxTokens;
    kind = "max-tokens";
  } else if (reason === "NO_TOOL_CALL") {
    const lp = tail.lastPlanner || {};
    const silent = !textOf(lp.content).trim() && !(Array.isArray(lp.tool_calls) && lp.tool_calls.length);
    const loop = mode === "loop" || (mode === "default" && cfg.resumeCompletedTurns);
    if (loop) {
      if (cfg.loopStopMarker && hasStopMarker(tail.lastPlannerText, cfg.loopStopMarker)) {
        st.loopCount = 0; st.count = 0;
        bump(state, "loopStoppedByMarker");
        record(st, "loop-marker", cfg.loopStopMarker);
        log(dir, cfg, `loop stopped by marker conv=${conv}`);
        saveState(dir, state);
        return { ...out, decision: "loop-marker" };
      }
      st.loopCount += 1;
      if (cfg.loopMaxIterations > 0 && st.loopCount > cfg.loopMaxIterations) {
        st.loopCount = 0;
        bump(state, "loopCapReached");
        record(st, "loop-cap", cfg.loopMaxIterations);
        log(dir, cfg, `loop cap conv=${conv}`);
        saveState(dir, state);
        return { ...out, decision: "loop-cap" };
      }
      text = fill(cfg.continueTextLoop, {
        markerRule: cfg.loopStopMarker ? fill(cfg.markerRuleText, { marker: cfg.loopStopMarker }) : "",
      });
      kind = "loop";
      bump(state, "loopTurns");
    } else if (silent && cfg.resumeSilentTurns) {
      if (!enforceBudget()) return { ...out, decision: "give-up" };
      await cooldown();
      await wait(cfg.graceMs);
      text = cfg.continueTextSilent;
      kind = "silent";
    } else {
      st.count = 0; st.loopCount = 0;
      saveState(dir, state);
      return { ...out, decision: "normal-completion" };
    }
  } else {
    return { ...out, decision: "unhandled:" + reason };
  }

  if (kind !== "loop") bump(state, kind === "error" ? "errorRetries" : "maxTokenRetries");
  text += guardSuffix(cfg, tail);
  st.lastContinueAt = Date.now();
  record(st, "continue", kind);
  log(dir, cfg, `continue conv=${conv} kind=${kind} count=${st.count} loop=${st.loopCount}`);
  saveState(dir, state);
  return { output: { decision: "continue", reason: text }, decision: "continue", detail: kind };
}

// ---------- PostInvocation 循环守卫 ----------

export function detectLoop(entries, cfg) {
  let lastUserIndex = -1;
  for (let i = 0; i < entries.length; i++) if (entries[i].type === "USER_INPUT") lastUserIndex = i;
  const flat = []; // { key, result }
  const texts = [];
  for (let i = lastUserIndex + 1; i < entries.length; i++) {
    const e = entries[i];
    if (e.type === "PLANNER_RESPONSE") {
      for (const c of e.tool_calls || []) {
        flat.push({ key: `${c.name}:${JSON.stringify(c.args ?? {})}`, name: c.name, result: null });
      }
      const t = textOf(e.content).trim();
      if (t) texts.push(t);
    } else if (e.type === "GENERIC" && flat.length) {
      const last = flat[flat.length - 1];
      if (last.result === null) last.result = textOf(e.content);
    }
  }
  if (!cfg.loopGuard) return null;
  const n = Math.max(2, Number(cfg.loopToolRepeat) || 5);
  if (flat.length >= n) {
    const tail = flat.slice(-n);
    const same = tail.every((x) => x.key === tail[0].key && x.result !== null && x.result === tail[0].result);
    if (same) return { type: "tool", tool: tail[0].name, count: n };
  }
  const k = Math.max(2, Number(cfg.loopRepeatText) || 4);
  if (texts.length >= k) {
    const tail = texts.slice(-k);
    if (tail.every((x) => x === tail[0])) return { type: "text", count: k };
  }
  return null;
}
