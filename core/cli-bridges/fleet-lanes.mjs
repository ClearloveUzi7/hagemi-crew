/**
 * core/cli-bridges/fleet-lanes.mjs
 * Fleet Lanes 分诊路由 + 项目级配置 SHA-256 审批 fail-closed + WindowsApps PATH 过滤 +
 * 只读 Git 绊线 (readOnlyViolation) + --stall-timeout 看门狗 + delegate-relay.result.v1 契约。
 */

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";

export const RESULT_CONTRACT_SCHEMA = "delegate-relay.result.v1";

export const DEFAULT_FLEET_LANES = Object.freeze({
  feature: Object.freeze({
    id: "feature",
    label: "功能开发",
    primary: "codex",
    fallback: "claude",
    readOnly: false,
    goldfish: false,
    stallTimeoutMs: 120_000,
    noAutoCommit: true,
  }),
  tests: Object.freeze({
    id: "tests",
    label: "测试补全",
    primary: "codex",
    fallback: "claude",
    readOnly: false,
    goldfish: false,
    stallTimeoutMs: 120_000,
    noAutoCommit: true,
  }),
  ui: Object.freeze({
    id: "ui",
    label: "前端与交互",
    primary: "claude",
    fallback: "codex",
    readOnly: false,
    goldfish: false,
    stallTimeoutMs: 120_000,
    noAutoCommit: true,
  }),
  review: Object.freeze({
    id: "review",
    label: "金鱼盲审",
    primary: "claude",
    fallback: "codex",
    readOnly: true,
    goldfish: true,
    stallTimeoutMs: 90_000,
    noAutoCommit: true,
  }),
});

/**
 * 过滤 Windows %LOCALAPPDATA%\Microsoft\WindowsApps 假壳目录，防止弹窗拉起应用商店。
 */
export function sanitizeEnvPath(env = process.env, platform = process.platform) {
  const next = { ...env };
  const pathKey = Object.keys(next).find((k) => k.toLowerCase() === "path") || "PATH";
  const raw = String(next[pathKey] || "");
  if (!raw) return next;
  const sep = platform === "win32" ? ";" : delimiter;
  const parts = raw.split(sep).filter(Boolean);
  const filtered = platform === "win32"
    ? parts.filter((seg) => !/[\\/]microsoft[\\/]windowsapps([\\/]?)$/i.test(seg.trim()))
    : parts;
  next[pathKey] = filtered.join(sep);
  return next;
}

/**
 * 安全探测可执行文件路径（shell: false + 过滤 WindowsApps）。
 */
export function resolveCliExecutable(binName, opts = {}) {
  const name = String(binName || "").trim();
  if (!name || !/^[a-zA-Z0-9._-]+$/.test(name)) return null;
  const env = sanitizeEnvPath(opts.env || process.env, opts.platform || process.platform);
  const platform = opts.platform || process.platform;
  const locator = platform === "win32" ? "where.exe" : "which";
  try {
    const out = execFileSync(locator, [name], {
      env,
      encoding: "utf8",
      timeout: 4000,
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const candidates = String(out || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .filter((p) => platform !== "win32" || !/[\\/]microsoft[\\/]windowsapps[\\/]/i.test(p));
    if (!candidates.length) return null;
    if (platform === "win32") {
      // Windows 优先 .cmd / .exe，避免无扩展名的 POSIX wrapper
      const preferred = candidates.find((p) => /\.(exe|cmd|bat)$/i.test(p));
      return preferred || candidates[0];
    }
    return candidates[0];
  } catch {
    return null;
  }
}

export function sha256Text(text) {
  return createHash("sha256").update(String(text || ""), "utf8").digest("hex");
}

function approvalsFilePath(dataDir) {
  return join(resolve(String(dataDir || process.cwd())), "fleet-approvals.json");
}

export function approveProjectFleetConfig(cwd, dataDir) {
  const cfgPath = join(resolve(String(cwd)), ".hagemi-fleet.json");
  if (!existsSync(cfgPath)) return { ok: false, error: "未找到 .hagemi-fleet.json" };
  const raw = readFileSync(cfgPath, "utf8");
  const hash = sha256Text(raw);
  const storePath = approvalsFilePath(dataDir);
  mkdirSync(resolve(String(dataDir)), { recursive: true });
  let map = {};
  if (existsSync(storePath)) {
    try { map = JSON.parse(readFileSync(storePath, "utf8")) || {}; } catch { map = {}; }
  }
  map[resolve(String(cwd))] = { hash, approvedAt: Date.now() };
  writeFileSync(storePath, JSON.stringify(map, null, 2), "utf8");
  return { ok: true, hash, cfgPath };
}

/**
 * 加载项目级 .hagemi-fleet.json（fail-closed：未经过 SHA-256 审批则拒绝采纳并回退默认路由）。
 */
export function loadFleetConfig(cwd, dataDir) {
  const baseLanes = JSON.parse(JSON.stringify(DEFAULT_FLEET_LANES));
  if (!cwd) return { lanes: baseLanes, source: "default", approvalRequired: false, configHash: null };
  const cfgPath = join(resolve(String(cwd)), ".hagemi-fleet.json");
  if (!existsSync(cfgPath)) {
    return { lanes: baseLanes, source: "default", approvalRequired: false, configHash: null };
  }
  let raw = "";
  try {
    raw = readFileSync(cfgPath, "utf8");
  } catch {
    return { lanes: baseLanes, source: "default", approvalRequired: false, configHash: null };
  }
  const hash = sha256Text(raw);
  const storePath = dataDir ? approvalsFilePath(dataDir) : "";
  let approvedHash = null;
  if (storePath && existsSync(storePath)) {
    try {
      const map = JSON.parse(readFileSync(storePath, "utf8")) || {};
      approvedHash = map[resolve(String(cwd))]?.hash || null;
    } catch {
      approvedHash = null;
    }
  }
  if (!approvedHash || approvedHash !== hash) {
    // fail-closed：未审批或内容已被篡改，绝不采纳项目配置
    return {
      lanes: baseLanes,
      source: "default-fail-closed",
      approvalRequired: true,
      configHash: hash,
      warning: ".hagemi-fleet.json 尚未通过 SHA-256 审批或已被修改，已自动回退默认安全路由",
    };
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed && parsed.lanes && typeof parsed.lanes === "object") {
      for (const [k, v] of Object.entries(parsed.lanes)) {
        if (!baseLanes[k] || !v || typeof v !== "object") continue;
        if (v.primary === "codex" || v.primary === "claude") baseLanes[k].primary = v.primary;
        if (v.fallback === "codex" || v.fallback === "claude") baseLanes[k].fallback = v.fallback;
        if (Number.isFinite(Number(v.stallTimeoutMs)) && Number(v.stallTimeoutMs) >= 10_000) {
          baseLanes[k].stallTimeoutMs = Math.min(600_000, Number(v.stallTimeoutMs));
        }
        // 安全铁律：review 通道的 readOnly 和 noAutoCommit 永远不可被项目配置关闭
        if (k !== "review" && typeof v.readOnly === "boolean") {
          baseLanes[k].readOnly = v.readOnly;
        }
        baseLanes[k].noAutoCommit = true;
      }
    }
    return { lanes: baseLanes, source: "project-approved", approvalRequired: false, configHash: hash };
  } catch {
    return { lanes: baseLanes, source: "default-parse-error", approvalRequired: false, configHash: hash };
  }
}

/**
 * 解析并选择本次任务的 Lane 与目标 CLI 桥接器。
 */
export function resolveFleetLane(opts = {}) {
  const { lanes, source, approvalRequired, configHash, warning } = loadFleetConfig(opts.cwd, opts.dataDir);
  const rawLane = String(opts.lane || "feature").trim().toLowerCase();
  const laneCfg = lanes[rawLane] || lanes.feature;
  const available = opts.available || { codex: true, claude: true };

  let bridge = opts.bridge && (opts.bridge === "codex" || opts.bridge === "claude") ? opts.bridge : "";
  if (!bridge) {
    if (available[laneCfg.primary]) bridge = laneCfg.primary;
    else if (available[laneCfg.fallback]) bridge = laneCfg.fallback;
    else bridge = laneCfg.primary;
  }

  return {
    lane: laneCfg.id,
    label: laneCfg.label,
    bridge,
    readOnly: opts.readOnly === true || laneCfg.readOnly === true,
    goldfish: opts.goldfish === true || laneCfg.goldfish === true,
    stallTimeoutMs: Math.max(5_000, Number(opts.stallTimeoutMs) || laneCfg.stallTimeoutMs || 120_000),
    noAutoCommit: true,
    configSource: source,
    approvalRequired,
    configHash,
    warning: warning || null,
  };
}

/**
 * 抓取只读 Git 状态快照（用于只读任务前后比对绊线）。
 */
export function captureGitStatusSnapshot(cwd) {
  if (!cwd || !existsSync(cwd)) return { isGitRepo: false, entries: [] };
  try {
    const out = execFileSync("git", ["status", "--porcelain=v1", "-uall"], {
      cwd: resolve(String(cwd)),
      encoding: "utf8",
      timeout: 5000,
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
    });
    const entries = String(out || "")
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter(Boolean)
      .sort();
    return { isGitRepo: true, entries };
  } catch {
    return { isGitRepo: false, entries: [] };
  }
}

/**
 * 比对前后 Git 快照，检测只读任务是否违规篡改工作区，以及返回发生变动的文件路径与覆盖完整性。
 */
export function diffGitStatusSnapshots(beforeSnap, afterSnap) {
  if (!beforeSnap?.isGitRepo || !afterSnap?.isGitRepo) {
    return { changed: false, changedFiles: [], coverageComplete: false };
  }
  const beforeSet = new Set(beforeSnap.entries || []);
  const afterSet = new Set(afterSnap.entries || []);
  const changedLines = [];
  for (const line of afterSet) {
    if (!beforeSet.has(line)) changedLines.push(line);
  }
  for (const line of beforeSet) {
    if (!afterSet.has(line)) changedLines.push(line);
  }
  const files = [...new Set(changedLines.map((l) => l.slice(3).trim()).filter(Boolean))];
  return { changed: files.length > 0, changedFiles: files, coverageComplete: true };
}

/**
 * 计算三态 readOnlyViolation：
 * - true：只读任务且证据显示工作区发生变动
 * - false：非只读任务，或只读任务且覆盖完整未发现变动
 * - null：只读任务但覆盖不完整（例如非 Git 仓库，无法证明未修改）
 */
export function computeReadOnlyViolation(readOnly, gitDiff) {
  if (!readOnly) return false;
  if (gitDiff?.changed) return true;
  if (gitDiff?.coverageComplete === false) return null;
  return false;
}

const FAKE_EXIT_ZERO_PATTERNS = [
  { id: "permission_denied", re: /\b(?:permission denied|auto[- ]denied|deniedTool)\b/i },
  { id: "not_logged_in", re: /\b(?:not logged in|loggedIn["']?\s*:\s*false|please run.*login|authentication required)\b/i },
];

/**
 * 检测「假 exit 0」：退出码为 0 但既无有效输出也无文件变更，或出现明显权限拒绝/未登录信号。
 */
export function detectFakeExitZero({ code, stdout = "", stderr = "", summary = "", changedFiles = [] } = {}) {
  if (code !== 0) return { fake: false, reason: null };
  const cleanSummary = String(summary || "").trim();
  const cleanOut = String(stdout || "").trim();
  const cleanErr = String(stderr || "").trim();
  const hasChanges = Array.isArray(changedFiles) && changedFiles.length > 0;
  if (!cleanSummary && !cleanOut && !hasChanges) {
    return { fake: true, reason: "empty_output_and_no_changes" };
  }
  const probeText = `${cleanSummary}\n${cleanErr}`;
  for (const p of FAKE_EXIT_ZERO_PATTERNS) {
    if (p.re.test(probeText) && !hasChanges) {
      return { fake: true, reason: p.id };
    }
  }
  return { fake: false, reason: null };
}

/**
 * 给发往本机 CLI 的提示词注入安全护栏（禁止自动 git commit/push；只读模式禁止修改文件）。
 */
export function buildGuardedCliPrompt(prompt, opts = {}) {
  const lines = [];
  lines.push("[HaGemi Fleet Guardrails]");
  lines.push("- NEVER run `git commit`, `git push`, `git reset --hard`, or modify git history.");
  if (opts.readOnly) {
    lines.push("- READ-ONLY MODE: Do NOT create, edit, delete, or overwrite any files on disk.");
  }
  if (opts.goldfish) {
    lines.push("- GOLDFISH BLIND REVIEW: Judge strictly from the code/diff and acceptance criteria; do not assume prior claims are true.");
    lines.push("- CHECKLIST: Trace data flow, boundary conditions, failure modes, and regression coverage (if UI changed, note clarity/AI-template smells).");
  }
  lines.push("");
  lines.push(String(prompt || "").trim());
  return lines.join("\n");
}

/**
 * 统一组装 delegate-relay.result.v1 契约输出。
 */
export function buildRelayResultV1(fields = {}) {
  const usage = fields.usage && typeof fields.usage === "object" ? fields.usage : {};
  const promptTokens = Math.max(0, Math.floor(Number(usage.promptTokens || 0)));
  const completionTokens = Math.max(0, Math.floor(Number(usage.completionTokens || 0)));
  const cachedTokens = Math.max(0, Math.floor(Number(usage.cachedTokens || 0)));
  const totalTokens = Math.max(0, Math.floor(Number(usage.totalTokens || (promptTokens + completionTokens))));

  return {
    schema: RESULT_CONTRACT_SCHEMA,
    bridge: String(fields.bridge || "unknown"),
    lane: String(fields.lane || "feature"),
    status: String(fields.status || "completed"),
    stopReason: fields.stopReason || null,
    exitCode: fields.exitCode === undefined ? null : fields.exitCode,
    readOnly: Boolean(fields.readOnly),
    readOnlyViolation: fields.readOnlyViolation === null ? null : Boolean(fields.readOnlyViolation),
    changedFiles: Array.isArray(fields.changedFiles) ? fields.changedFiles : [],
    summary: String(fields.summary || ""),
    usage: { promptTokens, completionTokens, totalTokens, cachedTokens },
    durationMs: Math.max(0, Math.round(Number(fields.durationMs) || 0)),
    warnings: Array.isArray(fields.warnings) ? fields.warnings.filter(Boolean) : [],
  };
}

/**
 * 带静默停摆超时（--stall-timeout）与总超时保护的子进程运行器。
 */
export function attachStallWatchdog(child, opts = {}) {
  const stallTimeoutMs = Math.max(1_000, Number(opts.stallTimeoutMs) || 120_000);
  const maxTimeoutMs = Math.max(stallTimeoutMs, Number(opts.maxTimeoutMs) || 600_000);
  let stalled = false;
  let timedOut = false;
  let stallTimer = null;
  let maxTimer = null;

  const killChild = () => {
    try {
      child.kill("SIGTERM");
      setTimeout(() => {
        try { child.kill("SIGKILL"); } catch { /* ignore */ }
      }, 1500).unref();
    } catch { /* ignore */ }
  };

  const resetStall = () => {
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      stalled = true;
      killChild();
    }, stallTimeoutMs);
    if (typeof stallTimer.unref === "function") stallTimer.unref();
  };

  resetStall();
  maxTimer = setTimeout(() => {
    timedOut = true;
    killChild();
  }, maxTimeoutMs);
  if (typeof maxTimer.unref === "function") maxTimer.unref();

  return {
    touch: resetStall,
    getState: () => ({ stalled, timedOut }),
    dispose: () => {
      if (stallTimer) clearTimeout(stallTimer);
      if (maxTimer) clearTimeout(maxTimer);
    },
  };
}
