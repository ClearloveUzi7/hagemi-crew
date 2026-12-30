import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { callWithFallback } from "./llm-client.mjs";
import { getWorkerToolSchemas, resolveSafePath, safeRealpath, runWorkerTool, execRunCommand, assertCommandSafe, truncateHeadTail } from "./worker-tools.mjs";
import { RunSnapshotManager, normalizeAllowedPaths, globalWriteLocks } from "./guard-snapshot.mjs";
import {
  DEFAULT_RESUME_TTL_SEC,
  saveRunSession,
  loadRunSession,
  validateResumeSecurity,
  detectDriftedFiles,
  compactOldToolResults,
  countMessageChars
} from "./session-cache.mjs";
import { redactSecrets, isSensitiveFilePath, isEnvStyleFile, redactEnvContent } from "./redact.mjs";
import { loadProjectConfig } from "./project-config.mjs";
import { compareProviderReliability } from "./response-guard.mjs";
import { normalizeReasoningEffort } from "./reasoning-effort.mjs";
import { matchTaskConstraints, buildConstraintHint } from "./task-matcher.mjs";
import { buildProgressDigest } from "./progress-digest.mjs";
import {
  git as gitWorktree,
  createWorkerWorktree,
  linkNodeModules,
  collectWorktreePatch,
  applyWorktreePatch,
  removeWorkerWorktree,
  mapPathToWorktree
} from "./worktree-sandbox.mjs";
import {
  EVIDENCE_LOG_SCHEMA,
  EVIDENCE_LOG_MAX_BYTES,
  MAX_EVIDENCE_PER_RUN,
  buildEvidenceId,
  evidenceDir,
  normalizeEvidenceEntry,
  summarizeEvidence,
  writeSyntheticEvidenceLog
} from "./evidence.mjs";
import { resolveRunDependencies } from "./run-deps.mjs";

function comparablePathKey(p) {
  const resolved = path.resolve(String(p ?? ""));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isInsideRepo(repoRoot, targetPath) {
  const rel = path.relative(comparablePathKey(repoRoot), comparablePathKey(targetPath));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 把主仓绝对路径引用改写为 worktree 路径；仅替换完整路径边界，避免误伤同前缀兄弟目录。
 */
export function rewriteRepoPathRefs(value, repoRoot, wtPath) {
  const src = String(value ?? "");
  if (!src || !repoRoot || !wtPath) return src;
  const rootAbs = path.resolve(repoRoot);
  const wtAbs = path.resolve(wtPath);
  const variants = [
    [rootAbs, wtAbs],
    [rootAbs.replace(/\\/g, "/"), wtAbs.replace(/\\/g, "/")]
  ];
  let out = src;
  for (const [from, to] of variants) {
    if (!from || from === to) continue;
    const re = new RegExp(
      "(?<![a-zA-Z0-9_./\\\\-])" + escapeRegExp(from) + "(?=[\\\\/\\s\"'`]|$)",
      process.platform === "win32" ? "gi" : "g"
    );
    out = out.replace(re, () => to);
  }
  return out;
}

function mapContextFilesForWorktree(files, repoRoot, wtPath) {
  if (!Array.isArray(files)) return files;
  return files.map((item) => {
    const s = String(item ?? "");
    if (!s || !path.isAbsolute(s) || !isInsideRepo(repoRoot, s)) return item;
    try {
      return mapPathToWorktree(repoRoot, wtPath, s);
    } catch {
      return item;
    }
  });
}

export function mapAllowedPathsForWorktree(paths, workerCwd, repoRoot, wtPath) {
  return normalizeAllowedPaths(paths).map((pattern) => {
    if (!path.isAbsolute(pattern) || !isInsideRepo(repoRoot, pattern)) return pattern;
    try {
      const mapped = mapPathToWorktree(repoRoot, wtPath, pattern);
      const rel = path.relative(workerCwd, mapped).replace(/\\/g, "/");
      if (rel === "") return ".";
      if (!rel.startsWith("..") && !path.isAbsolute(rel)) return rel;
      return mapped.replace(/\\/g, "/");
    } catch {
      return pattern;
    }
  });
}

function parseCandidateSpec(spec) {
  const s = String(spec || "").trim();
  if (!s) return null;
  const idx = s.indexOf(":");
  if (idx <= 0) {
    return { providerId: s, model: "" };
  }
  return {
    providerId: s.slice(0, idx).trim(),
    model: s.slice(idx + 1).trim()
  };
}

export function resolveCandidates(store, { profile, provider, model } = {}) {
  const cfg = store.readRawConfig();
  const profileName = String(profile || cfg.routing?.defaultProfile || "default").trim();
  const route = cfg.routing?.profiles?.[profileName] || cfg.routing?.profiles?.[cfg.routing?.defaultProfile] || null;

  const list = [];
  const seen = new Set();
  const pushUnique = (cand) => {
    if (!cand || !cand.providerId) return;
    const key = `${cand.providerId}::${cand.model || ""}`;
    if (!seen.has(key)) {
      seen.add(key);
      list.push(cand);
    }
  };

  if (provider) {
    pushUnique({ providerId: String(provider).trim(), model: String(model || "").trim() });
    if (route) {
      for (const fb of route.fallbacks || []) {
        pushUnique(parseCandidateSpec(fb));
      }
    }
    return list;
  }

  if (route) {
    if (route.primary) pushUnique(parseCandidateSpec(route.primary));
    for (const fb of route.fallbacks || []) {
      pushUnique(parseCandidateSpec(fb));
    }
  }

  // Fallback safety net: any enabled configured provider (ordered by complianceTag & stabilityTier)
  const safetyNet = cfg.providers.filter((p) => p && p.enabled).sort(compareProviderReliability);
  for (const p of safetyNet) {
    pushUnique({ providerId: p.id, model: p.defaultModel || p.models?.[0] || "" });
  }
  return list;
}

function buildWorkerSystemPrompt({ cwd, mode, profileName, profileLabel, profileSystemPrompt, systemHint, allowedPaths = [], readonlyPaths = [], reviewProtocol = false, goldfish = false }) {
  const roleDesc = profileLabel && profileLabel !== profileName
    ? `${profileLabel} (${profileName})`
    : (profileName || "default");
  const lines = [
    "你是主规划手（Antigravity Orchestrator）委派的外部执行手（Worker Agent）。",
    `当前调度角色：${roleDesc}`,
    `当前工作目录：${cwd}`,
    `当前权限模式：${mode}`,
    "执行原则：",
    "1. 只完成本次委派的任务，不要擅自改动无关文件或偏离范围。",
    "2. 修改代码/文本前先用 read_file 或 search_files 确认真实上下文，改完后务必复核确认。",
    "3. 严格遵守工作区边界，禁止编造未观察到的文件内容或命令输出。",
    "4. 完成全部操作后，用简洁清晰的中文汇报：做了什么改动、涉及哪些文件、验证结果如何、是否存在未解决的阻塞项。"
  ];
  if (mode === "edit" || mode === "full") {
    lines.push(
      "",
      "精简工程准则（防过度设计与返工）：",
      "- 先思考再编码：需求存在关键歧义时明确列出阻塞点并停下，不要擅自脑补。",
      "- 简单至上 / 防造轮子：优先复用仓库现有模块与语言/平台原生能力，能少装依赖绝不装新包，能 50 行解决不写 200 行。",
      "- 外科手术式修改：每一行 diff 须能追溯到本次任务，禁顺手重构无关代码。",
      "- 目标驱动验证：优先跑可证伪检查，如实贴出退出码与失败栈。"
    );
  }
  if (Array.isArray(allowedPaths) && allowedPaths.length > 0) {
    lines.push(
      "",
      `写域白名单限制（严格遵守）：本次任务仅允许修改/创建匹配 [${allowedPaths.join(", ")}] 的文件（读操作不受限）。禁止修改白名单之外的任何文件。`
    );
  }
  if (Array.isArray(readonlyPaths) && readonlyPaths.length > 0) {
    lines.push(
      "",
      `项目只读保护：匹配 [${readonlyPaths.join(", ")}] 的文件只能读取，任何情况下都不得修改。`
    );
  }
  if (profileSystemPrompt && String(profileSystemPrompt).trim()) {
    lines.push("", `调度角色（${roleDesc}）专属指令：`, String(profileSystemPrompt).trim());
  }
  if (reviewProtocol) {
    lines.push(
      "",
      "异构复核判词协议（强制）：你当前处于只读复核模式，最终回复首行必须以 APPROVED: / CHANGES_REQUESTED (P1): / CHANGES_REQUESTED (P2): 三者之一开头，冒号后写一句结论摘要；P1 为阻断性缺陷，P2 为非阻断改进项。若首行写 APPROVED，正文不得再出现 FAIL 或 P1 阻断项，否则会被判定为自相矛盾并强制改判 CHANGES_REQUESTED (P1)。",
      "超时预算说明：复核同样受硬预算约束（maxTurns 轮数上限、累计 token 上限与费用上限）。接近预算上限时请优先给出首行判词与关键证据，不要在无关细节上消耗轮次；预算耗尽会被标记为 budget_exhausted 并中止。"
    );
  }
  if (goldfish) {
    lines.push(
      "",
      "[🐟 金鱼零前文盲审模式（Goldfish Blind Review）] 你未继承任何起草阶段的对话上下文或作者辩解。请仅依据当前提供的源码文件、Git Diff 与客观测试输出独立审查，主动质疑隐含前提，拒绝附和任何未经代码证实的说法。"
    );
  }
  if (systemHint && String(systemHint).trim()) {
    lines.push("", "主规划手附加要求：", String(systemHint).trim());
  }
  return lines.join("\n");
}

function preloadContextFiles(cwd, contextFiles, allowOutside, allowSensitive = false) {
  if (!Array.isArray(contextFiles) || contextFiles.length === 0) return "";
  const chunks = [];
  for (const rel of contextFiles.slice(0, 5)) {
    try {
      const abs = resolveSafePath(cwd, rel, allowOutside);
      if (!fs.existsSync(abs) || fs.statSync(abs).isDirectory()) continue;
      const realAbs = safeRealpath(abs);
      const sensitive = !allowSensitive && (isSensitiveFilePath(abs) || isSensitiveFilePath(realAbs));
      const envStyle = isEnvStyleFile(abs) || isEnvStyleFile(realAbs);
      if (sensitive && !envStyle) {
        chunks.push(`### 参考文件：${rel}\n（敏感密钥/证书文件，已拒绝预加载）`);
        continue;
      }
      let content = fs.readFileSync(abs, "utf8");
      if (sensitive) content = redactEnvContent(content);
      content = redactSecrets(content);
      if (content.length > 16000) {
        content = content.slice(0, 16000) + "\n... [预加载文件已截断]";
      }
      chunks.push(`### 参考文件：${rel}\n\`\`\`\n${content}\n\`\`\``);
    } catch (err) {
      chunks.push(`### 参考文件：${rel}\n（读取失败：${err.message}）`);
    }
  }
  return chunks.length > 0 ? "\n\n以下为主规划手预先指定的参考文件内容：\n" + chunks.join("\n\n") : "";
}

/**
 * 容错解析工具参数：便宜模型常吐 Markdown 围栏、尾逗号或双重编码的 JSON。
 * 修复失败时返回标准错误让模型自纠，绝不抛异常中断整次 Run。
 */
export function safeParseToolArgs(rawArgs) {
  if (rawArgs === undefined || rawArgs === null || rawArgs === "") return { ok: true, value: {}, repaired: false };
  if (typeof rawArgs === "object") return { ok: true, value: rawArgs, repaired: false };
  const text = String(rawArgs);
  if (!text.trim()) return { ok: true, value: {}, repaired: false };
  const asObject = (v) => {
    if (typeof v === "string") {
      try { v = JSON.parse(v); } catch { return null; }
    }
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  };
  let firstErr = "";
  try {
    const v = asObject(JSON.parse(text));
    if (v) return { ok: true, value: v, repaired: false };
    firstErr = "参数必须是 JSON 对象";
  } catch (err) {
    firstErr = err?.message || String(err);
  }
  let fixed = text.trim()
    .replace(/^```(?:json|JSON)?\s*/, "")
    .replace(/\s*```$/, "")
    .replace(/,\s*([}\]])/g, "$1");
  const start = fixed.indexOf("{");
  const end = fixed.lastIndexOf("}");
  if (start > 0 || (end >= 0 && end < fixed.length - 1)) {
    if (start >= 0 && end > start) fixed = fixed.slice(start, end + 1);
  }
  try {
    const v = asObject(JSON.parse(fixed));
    if (v) return { ok: true, value: v, repaired: true };
  } catch {}
  return {
    ok: false,
    error: `INVALID_TOOL_ARGS: 参数不是合法 JSON，请修正后重试（${firstErr}）`
  };
}

function summarizeToolResult(result) {
  const s = typeof result === "string" ? result : JSON.stringify(result);
  return s.length > 500 ? s.slice(0, 500) + "..." : s;
}

// ---------------------------------------------------------------------------
// 硬预算上限（maxTurns / maxTotalTokens / maxCostUsd）与异构复核首行判词协议
// ---------------------------------------------------------------------------
const DEFAULT_CNY_PER_USD = 7.2;

export function normalizeBudgetParams(opts = {}, workerCfg = {}, mode = "edit") {
  const explicitRaw = opts.maxTurns !== undefined && opts.maxTurns !== null && opts.maxTurns !== ""
    ? Math.round(Number(opts.maxTurns))
    : NaN;
  const explicitTurns = Number.isFinite(explicitRaw) && explicitRaw > 0;
  const defaultTurns = (mode === "edit" || mode === "full") ? 40 : 20;
  const maxTurns = explicitTurns ? Math.max(1, explicitRaw) : defaultTurns;
  const tokRaw = opts.maxTotalTokens !== undefined && opts.maxTotalTokens !== null && opts.maxTotalTokens !== ""
    ? Number(opts.maxTotalTokens) : 0;
  const maxTotalTokens = Number.isFinite(tokRaw) && tokRaw > 0 ? tokRaw : 0;
  const costRaw = opts.maxCostUsd !== undefined && opts.maxCostUsd !== null && opts.maxCostUsd !== ""
    ? Number(opts.maxCostUsd) : 0;
  const maxCostUsd = Number.isFinite(costRaw) && costRaw > 0 ? costRaw : 0;
  return { maxTurns, defaultTurns, explicitTurns, maxTotalTokens, maxCostUsd };
}

export function computeUsageCostUsd(provider, usage, cnyPerUsd = DEFAULT_CNY_PER_USD) {
  const pricing = provider && provider.pricing && typeof provider.pricing === "object" ? provider.pricing : null;
  if (!pricing) return 0;
  const num = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Number(v)) : 0);
  const inputPer1M = num(pricing.inputPer1M);
  const outputPer1M = num(pricing.outputPer1M);
  const cachedRaw = pricing.cachedInputPer1M;
  const cachedPer1M = cachedRaw !== undefined && cachedRaw !== null && cachedRaw !== "" && Number.isFinite(Number(cachedRaw))
    ? Math.max(0, Number(cachedRaw))
    : inputPer1M;
  const pTok = Math.max(0, Number(usage?.promptTokens || 0) || 0);
  const cTok = Math.max(0, Number(usage?.completionTokens || 0) || 0);
  const cachedTok = Math.min(pTok, Math.max(0, Number(usage?.cachedTokens || 0) || 0));
  const cost = ((pTok - cachedTok) / 1e6) * inputPer1M + (cachedTok / 1e6) * cachedPer1M + (cTok / 1e6) * outputPer1M;
  const currency = String(pricing.currency || "CNY").toUpperCase() === "USD" ? "USD" : "CNY";
  if (currency === "USD") return cost;
  const rate = Number.isFinite(Number(cnyPerUsd)) && Number(cnyPerUsd) > 0 ? Number(cnyPerUsd) : DEFAULT_CNY_PER_USD;
  return cost / rate;
}

function resolveCnyPerUsd(cfg) {
  const v = Number(cfg?.worker?.cnyPerUsd ?? cfg?.pricing?.cnyPerUsd ?? cfg?.exchangeRate ?? NaN);
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_CNY_PER_USD;
}

function findProviderById(cfg, providerId) {
  const list = Array.isArray(cfg?.providers) ? cfg.providers : [];
  return list.find((p) => p && p.id === providerId) || null;
}

export function isReviewMode(mode, opts = {}, profileName = "") {
  if (mode !== "readonly") return false;
  if (opts.review === true) return true;
  const prof = String(opts.profile || profileName || "");
  return /review|audit/i.test(prof);
}

/**
 * 异构复核首行判词协议解析（纯函数）：
 * 首行必须是 APPROVED: / CHANGES_REQUESTED (P1): / CHANGES_REQUESTED (P2): 之一。
 * 若首行 APPROVED 但正文含 FAIL / P1 阻断项，则强制改判 changes_requested(P1) 并标记 contradictory。
 */
export function parseReviewVerdict(text) {
  const raw = String(text === undefined || text === null ? "" : text);
  const lines = raw.replace(/\r\n/g, "\n").split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
  const firstLine = lines[0] || "";
  const body = lines.slice(1).join("\n");
  const base = {
    verdict: "unknown",
    severity: null,
    contradictory: false,
    firstLine: firstLine.slice(0, 200),
    reason: "",
    matched: false
  };
  if (!firstLine) return { ...base, reason: "empty" };
  const APPROVED_RE = /^APPROVED\s*[:：]/i;
  const CHANGES_RE = /^CHANGES_REQUESTED\s*(?:\(\s*(P[12])\s*\))?\s*[:：]/i;
  if (APPROVED_RE.test(firstLine)) {
    const reason = firstLine.replace(APPROVED_RE, "").trim().slice(0, 500) || (lines[1] || "").slice(0, 200);
    const hasFailMarker = /(^|[^A-Za-z0-9_])FAIL([^A-Za-z0-9_]|$)/.test(body);
    const hasP1Blocker = /(^|[^A-Za-z0-9_])P1([^0-9]|$)/.test(body) || /阻断项/.test(body);
    if (hasFailMarker || hasP1Blocker) {
      return {
        ...base,
        verdict: "changes_requested",
        severity: "P1",
        contradictory: true,
        matched: true,
        reason: reason || "首行 APPROVED 但正文含 FAIL/P1 阻断项，强制改判"
      };
    }
    return { ...base, verdict: "approved", severity: null, contradictory: false, matched: true, reason };
  }
  const m = firstLine.match(CHANGES_RE);
  if (m) {
    const sev = m[1] ? String(m[1]).toUpperCase() : "P1";
    const reason = firstLine.replace(CHANGES_RE, "").trim().slice(0, 500);
    return { ...base, verdict: "changes_requested", severity: sev, contradictory: false, matched: true, reason };
  }
  return { ...base, reason: "no_protocol_prefix" };
}

// ---------------------------------------------------------------------------
// 实时进度埋点（MCP App 进度卡片 / aux_pane 数据源）
// 全部写入均包裹在 try/catch 内：任何进度写入失败都绝不影响主执行流程。
// ---------------------------------------------------------------------------
function safeProgress(store, fn) {
  try {
    if (!store || typeof fn !== "function") return null;
    return fn();
  } catch {
    return null;
  }
}

function createProgressWriter(store, base) {
  const pushRun = (extra = {}) => safeProgress(store, () => {
    const patch = { ...base, ...extra };
    const written = store.upsertActiveRun(patch);
    // 旧版活动面板将未知状态归为 running，避免已终止任务重新显示为运行中。
    if (extra.status === "aborted" && written?.status === "running") {
      return store.upsertActiveRun({ ...patch, status: "error" });
    }
    return written;
  });
  const pushStep = (entry) =>
    safeProgress(store, () => store.appendActiveRunStep(base.runId, entry));
  return { pushRun, pushStep };
}

function computeToolSignature(toolName, rawArgs) {
  const payload = `${toolName}::${typeof rawArgs === "string" ? rawArgs : JSON.stringify(rawArgs || {})}`;
  return crypto.createHash("sha1").update(payload).digest("hex").slice(0, 12);
}

/**
 * 过度委派提示：按实际变更行数判定，单文件大改动或新建文件不再误报。
 * changedLines 为 null（快照关闭、无法统计）时不以行数为条件。
 */
export function detectOverDelegatedHint({ mode, step, durationMs, createdFiles, modifiedFiles, resumedFrom, changedLines = null }) {
  if (resumedFrom) return null;
  if (mode !== "edit" && mode !== "full") return null;
  const created = createdFiles?.length || 0;
  const modified = modifiedFiles?.length || 0;
  const smallChange = changedLines === null || changedLines === undefined || Number(changedLines) <= 15;
  if (modified <= 1 && created === 0 && smallChange && step <= 3 && durationMs >= 8000) {
    return "本次派单仅涉及极少量改动且耗时较长，若属单文件局部小改，下次可由主规划手直接完成以降低延迟。";
  }
  return null;
}

export function shouldTriggerPremiseChallenge(consecutiveAllErrorSteps, premiseChallenged = false) {
  return Boolean(Number(consecutiveAllErrorSteps) >= 2 && !premiseChallenged);
}

export function buildPremiseChallengePrompt(recentErrorSummary = "") {
  const detail = String(recentErrorSummary || "").trim();
  return [
    "[前提质疑刹车 · 2-Strike Premise Challenge]",
    "你已连续 2 步出现工具/验证全部失败。按工程原则，禁止基于同一前提继续打第 3 次补丁。",
    detail ? `近期失败摘要：${detail.slice(0, 300)}` : "",
    "请先明确写出：1) 你刚才隐含依赖的哪个前提可能错了；2) 用哪一条最小只读命令或文件读取直接证伪/验证该前提。验证通过后再决定下一步，否则立即停手如实汇报阻塞原因。"
  ].filter(Boolean).join("\n");
}

/**
 * 振荡型软死循环检测（精确重复签名检测之外的补充）：
 * 1. 最近 4 次调用呈 A→B→A→B，或最近 6 次呈 A→B→C 周期，且半数以上失败；
 * 2. 对同一 (toolName, path) 自上次成功以来累计失败 ≥ loopThreshold + 1（微变参反复改同一文件）。
 * recentCalls: Array<{ sig, toolName, path, ok }>
 */
export function detectOscillationLoop(recentCalls, loopThreshold = 3) {
  const calls = Array.isArray(recentCalls) ? recentCalls : [];
  const failedCount = (arr) => arr.filter((c) => !c.ok).length;
  if (calls.length >= 4) {
    const w = calls.slice(-4);
    if (w[0].sig === w[2].sig && w[1].sig === w[3].sig && w[0].sig !== w[1].sig && failedCount(w) >= 2) {
      return { type: "oscillation", detail: `${w[0].toolName} ↔ ${w[1].toolName} 交替振荡` };
    }
  }
  if (calls.length >= 6) {
    const w = calls.slice(-6);
    const distinct = new Set(w.slice(0, 3).map((c) => c.sig)).size === 3;
    if (distinct && w[0].sig === w[3].sig && w[1].sig === w[4].sig && w[2].sig === w[5].sig && failedCount(w) >= 3) {
      return { type: "oscillation", detail: `${w.slice(0, 3).map((c) => c.toolName).join(" → ")} 周期振荡` };
    }
  }
  const streaks = new Map();
  for (const c of calls) {
    if (!c.path) continue;
    const key = `${c.toolName}::${c.path}`;
    streaks.set(key, c.ok ? 0 : (streaks.get(key) || 0) + 1);
    if ((streaks.get(key) || 0) >= loopThreshold + 1) {
      return { type: "same_target_failures", detail: `${c.toolName}(${c.path}) 连续失败 ${streaks.get(key)} 次` };
    }
  }
  return null;
}

export const ORCHESTRATOR_PAUSED_CODE = "ORCHESTRATOR_PAUSED";

function buildPausedResult(kind = "execute") {
  const summary =
    "思图工作台总开关当前处于关闭状态（休眠模式），已自动跳过本次外部模型派单（零外部请求、零扣费）。" +
    "请由主规划手直接完成当前任务；如需恢复外部执行手调度，请在思图工作台顶部开启总开关。";
  return {
    paused: true,
    skipped: true,
    status: "paused",
    code: ORCHESTRATOR_PAUSED_CODE,
    kind,
    summary,
    ...(kind === "generate" ? { text: "" } : { modifiedFiles: [], createdFiles: [] })
  };
}

export function prepareWorkerTask(store, opts = {}) {
  const cfg = store.readRawConfig();
  const workerCfg = cfg.worker || {};
  if (workerCfg.enabled === false && opts.ignoreMasterSwitch !== true) {
    return { paused: true, pausedResult: buildPausedResult("execute") };
  }

  const task = String(opts.task || "").trim();
  if (!task) throw new Error("缺少 task 参数");

  const validModes = new Set(["readonly", "edit", "full"]);

  // 1. 轻量续聊（resumeRunId）：继承原会话上下文、权限、写域，并执行防提权与文件漂移检测
  const resumeRunId = String(opts.resumeRunId || "").trim();
  const useWorktree = opts.useWorktree === true;
  if (useWorktree && resumeRunId) {
    const e = new Error("useWorktree 暂不支持与 resumeRunId 混用；请新开一次派单（不传 resumeRunId）或省略 useWorktree。");
    e.code = "WORKTREE_RESUME_UNSUPPORTED";
    throw e;
  }
  let resumedSession = null;
  let driftedFiles = [];
  if (resumeRunId) {
    resumedSession = loadRunSession(store.dataDir, resumeRunId);
    validateResumeSecurity(resumedSession, {
      cwd: opts.cwd,
      mode: opts.mode,
      allowedPaths: opts.allowedPaths
    });
    driftedFiles = detectDriftedFiles(resumedSession.cwd, resumedSession.fileFingerprints);
  }

  const cwdRaw = String(opts.cwd || resumedSession?.cwd || "").trim();
  if (!cwdRaw) throw new Error("缺少 cwd（工作目录）参数");
  const cwd = path.resolve(cwdRaw);
  if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
    throw new Error(`工作目录不存在或不是目录：${cwd}`);
  }

  // 0. 依赖门禁（v1：派发时校验；必须在创建 worktree 与 store.createRun 之前）
  // resumeRunId 续聊且未显式传 dependsOn 时不重查原依赖，新 run 的 dependsOn 记为 []。
  const hasExplicitDependsOn = opts.dependsOn !== undefined && opts.dependsOn !== null;
  let dependsOn = [];
  if (!(resumeRunId && !hasExplicitDependsOn)) {
    const depRes = resolveRunDependencies({
      store,
      dependsOn: hasExplicitDependsOn ? opts.dependsOn : [],
      selfRunId: opts._preCreatedRun?.id || "",
      resumeRunId
    });
    if (!depRes.ok) {
      const e = new Error(depRes.detail || `依赖校验失败：${depRes.code}`);
      e.code = depRes.code;
      e.detail = depRes.detail || "";
      e.blockedBy = Array.isArray(depRes.blockedBy) ? depRes.blockedBy : [];
      throw e;
    }
    dependsOn = Array.isArray(depRes.dependsOn) ? depRes.dependsOn : [];
  }

  const profileName = String(opts.profile || resumedSession?.profile || cfg.routing?.defaultProfile || "default").trim();
  const route = cfg.routing?.profiles?.[profileName] || cfg.routing?.profiles?.[cfg.routing?.defaultProfile] || null;
  const profileLabel = store.getProfileLabel ? store.getProfileLabel(profileName, cfg) : (route?.label || profileName);
  const hasExplicitEffort = opts.reasoningEffort !== undefined && opts.reasoningEffort !== null;
  const overrideReasoningEffort = hasExplicitEffort
    ? normalizeReasoningEffort(opts.reasoningEffort)
    : normalizeReasoningEffort(resumedSession?.reasoningEffort);
  const useProfileEffort = !opts.provider || Boolean(opts.profile || resumedSession?.profile);
  const profileReasoningEffort = useProfileEffort ? normalizeReasoningEffort(route?.reasoningEffort) : "";
  const mode = resumedSession
    ? (validModes.has(opts.mode) ? opts.mode : resumedSession.mode)
    : (validModes.has(opts.mode)
      ? opts.mode
      : (validModes.has(route?.defaultMode) ? route.defaultMode : (workerCfg.defaultMode || "edit")));
  const allowedPaths = resumedSession
    ? (Array.isArray(opts.allowedPaths) && opts.allowedPaths.length > 0
      ? normalizeAllowedPaths(opts.allowedPaths)
      : normalizeAllowedPaths(resumedSession.allowedPaths))
    : normalizeAllowedPaths(opts.allowedPaths);

  // 项目级轻量配置（可选）：.external-orchestrator.json
  const projectConfig = loadProjectConfig(cwd);
  const projectCfgOk = projectConfig && !projectConfig.error ? projectConfig : null;
  const readonlyPaths = projectCfgOk ? projectCfgOk.readonlyPaths : [];

  let verifyCommand = String(opts.verifyCommand || "").trim();
  let verifySource = verifyCommand ? "explicit" : "";
  if (!verifyCommand && projectCfgOk?.defaultVerifyCommand && (mode === "edit" || mode === "full")) {
    verifyCommand = projectCfgOk.defaultVerifyCommand;
    verifySource = "project";
  }
  if (verifyCommand) assertCommandSafe(verifyCommand);
  const maxFixRounds = verifyCommand
    ? Math.max(0, Math.min(3, opts.maxFixRounds !== undefined ? Math.round(Number(opts.maxFixRounds)) : 1))
    : 0;
  const resumeTtlSec = Math.max(60, Math.min(7200, Number(workerCfg.resumeTtlSec || DEFAULT_RESUME_TTL_SEC)));
  const loopThreshold = Math.max(2, Math.min(8, Number(workerCfg.loopDetectThreshold || 3)));
  const maxTokensPerRun = Math.max(0, Number(workerCfg.maxTokensPerRun || 0));
  const maxWallSec = Math.max(0, Number(workerCfg.maxWallSec || 0));

  const maxLimit = Number(workerCfg.maxStepsLimit || 500);
  const maxSteps = Math.max(1, Math.min(maxLimit, Number(opts.maxSteps) || Number(workerCfg.defaultMaxSteps || 100)));
  // 硬预算上限：仅显式传入 opts.maxTurns>0 时启用轮数硬预算并返回 budget_exhausted；
  // 未传时不再用硬编码默认轮数（40/20）覆盖控制台配置的 maxSteps（defaultMaxSteps / maxStepsLimit）。
  const budget = normalizeBudgetParams(opts, workerCfg, mode);
  const maxTurns = budget.maxTurns;
  const effectiveMaxTurns = budget.explicitTurns ? Math.max(1, Math.min(maxTurns, maxSteps)) : maxSteps;
  const enforceMaxTurnsBudget = budget.explicitTurns;
  const maxTotalTokens = budget.maxTotalTokens;
  const maxCostUsd = budget.maxCostUsd;
  const goldfishMode = opts.goldfish === true;
  const reviewMode = goldfishMode || isReviewMode(mode, opts, profileName);

  const candidates = resolveCandidates(store, {
    profile: profileName,
    provider: opts.provider,
    model: opts.model
  });
  const preferredSpec = !opts.provider ? projectCfgOk?.preferredProfiles?.[profileName] : "";
  if (preferredSpec) {
    const pref = parseCandidateSpec(preferredSpec);
    if (pref?.providerId) {
      const dupIdx = candidates.findIndex((c) => c.providerId === pref.providerId && (c.model || "") === (pref.model || ""));
      if (dupIdx >= 0) candidates.splice(dupIdx, 1);
      candidates.unshift(pref);
    }
  }

  let workerCwd = cwd;
  let worktree = null;
  let effectiveTask = task;
  let effectiveSystemHint = opts.systemHint;
  let effectiveContextFiles = opts.contextFiles;
  let effectiveAllowedPaths = allowedPaths;
  let effectiveVerifyCommand = verifyCommand;
  if (useWorktree) {
    if (mode !== "edit" && mode !== "full") {
      const e = new Error("useWorktree 仅支持 edit/full 模式；readonly 任务无需创建隔离 worktree。");
      e.code = "WORKTREE_MODE_UNSUPPORTED";
      throw e;
    }
    let repoRoot;
    try {
      repoRoot = path.resolve(gitWorktree(cwd, ["rev-parse", "--show-toplevel"]));
    } catch (err) {
      const e = new Error(`useWorktree 需要 cwd 位于 Git 工作树内且仓库有可用的 HEAD 提交：${cwd}`);
      e.code = "WORKTREE_NOT_GIT_REPO";
      e.cause = err;
      throw e;
    }
    const wtRequestId = String(opts.worktreeId || `wt_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`);
    const wt = createWorkerWorktree(repoRoot, wtRequestId, {
      baseDir: opts.worktreeBaseDir,
      maxConcurrent: opts.worktreeMaxConcurrent,
      timeoutMs: opts.worktreeTimeoutMs
    });
    try {
      const relCwd = path.relative(repoRoot, cwd);
      const mappedCwd = relCwd ? path.join(wt.wtPath, relCwd) : wt.wtPath;
      if (!fs.existsSync(mappedCwd)) fs.mkdirSync(mappedCwd, { recursive: true });
      workerCwd = mappedCwd;
      let nodeModules = { linked: false, reason: "missing-in-main" };
      const mainNodeModules = path.join(repoRoot, "node_modules");
      if (fs.existsSync(mainNodeModules)) {
        try {
          const linkRes = linkNodeModules(wt.wtPath, mainNodeModules);
          nodeModules = { linked: Boolean(linkRes.linked), ...(linkRes.reason ? { reason: linkRes.reason } : {}) };
        } catch (linkErr) {
          nodeModules = { linked: false, error: linkErr?.message || String(linkErr) };
        }
      }
      worktree = {
        ...wt,
        repoRoot,
        mainCwd: cwd,
        workerCwd,
        nodeModules
      };
      effectiveAllowedPaths = mapAllowedPathsForWorktree(allowedPaths, workerCwd, repoRoot, wt.wtPath);
      effectiveVerifyCommand = rewriteRepoPathRefs(verifyCommand, repoRoot, wt.wtPath);
      effectiveTask = rewriteRepoPathRefs(task, repoRoot, wt.wtPath);
      if (opts.systemHint !== undefined && opts.systemHint !== null) {
        effectiveSystemHint = rewriteRepoPathRefs(opts.systemHint, repoRoot, wt.wtPath);
      }
      effectiveContextFiles = mapContextFilesForWorktree(opts.contextFiles, repoRoot, wt.wtPath);
    } catch (err) {
      try {
        removeWorkerWorktree(repoRoot, wt.wtPath, wt.branch, { force: true, deleteBranch: true, baseDir: wt.baseDir });
      } catch { /* ignore cleanup failure */ }
      throw err;
    }
  }

  return {
    paused: false,
    cfg,
    workerCfg,
    task,
    workerTask: effectiveTask,
    resumeRunId,
    resumedSession,
    driftedFiles,
    dependsOn,
    cwd,
    workerCwd,
    useWorktree,
    worktree,
    profileName,
    route,
    profileLabel,
    overrideReasoningEffort,
    profileReasoningEffort,
    mode,
    allowedPaths: effectiveAllowedPaths,
    contextFiles: effectiveContextFiles,
    workerSystemHint: effectiveSystemHint,
    projectConfig,
    readonlyPaths,
    verifyCommand: effectiveVerifyCommand,
    originalVerifyCommand: verifyCommand,
    verifySource,
    maxFixRounds,
    resumeTtlSec,
    loopThreshold,
    maxTokensPerRun,
    maxWallSec,
    maxSteps,
    maxTurns,
    effectiveMaxTurns,
    enforceMaxTurnsBudget,
    maxTotalTokens,
    maxCostUsd,
    reviewMode,
    goldfishMode,
    candidates
  };
}

function cleanupPreparedWorktree(prep) {
  const wt = prep?.worktree;
  if (!wt || !wt.wtPath) return;
  try {
    removeWorkerWorktree(wt.root, wt.wtPath, wt.branch, {
      force: true,
      deleteBranch: true,
      baseDir: wt.baseDir
    });
  } catch { /* ignore cleanup failure */ }
}

export function dispatchWorkerTaskBackground(store, bgManager, opts = {}) {
  const prep = prepareWorkerTask(store, opts);
  if (prep.paused) return prep.pausedResult;
  if (bgManager.getActiveCount() >= bgManager.maxConcurrent) {
    cleanupPreparedWorktree(prep);
    throw new Error(
      `后台并发任务已达上限 (${bgManager.maxConcurrent})，请先调用 worker_wait 回收已完成任务后再继续派发。`
    );
  }
  const run = store.createRun({
    kind: "execute",
    task: prep.task,
    cwd: prep.cwd,
    mode: prep.mode,
    profile: prep.profileName,
    profileLabel: prep.profileLabel,
    resumedFrom: prep.resumeRunId || "",
    dependsOn: prep.dependsOn || [],
    blockedBy: [],
    allowedPaths: prep.allowedPaths,
    verifyCommand: prep.originalVerifyCommand ?? prep.verifyCommand
  });
  const progress = createProgressWriter(store, {
    runId: run.id,
    kind: "execute",
    status: "running",
    profile: prep.profileName,
    profileLabel: prep.profileLabel,
    cwd: prep.cwd,
    mode: prep.mode,
    taskPreview: prep.resumeRunId ? `[续聊] ${prep.task}` : prep.task,
    step: 0,
    maxSteps: prep.maxSteps,
    currentAction: prep.worktree
      ? `隔离 worktree 已创建：${prep.workerCwd}`
      : "后台异步任务已派发，等待调度执行",
    startedAt: run.startedAt
  });
  progress.pushRun();

  try {
    bgManager.register({
      runId: run.id,
      kind: "execute",
      meta: {
        profile: prep.profileName,
        profileLabel: prep.profileLabel,
        mode: prep.mode,
        cwd: prep.cwd,
        maxSteps: prep.maxSteps,
        startedAt: run.startedAt
      },
      runner: ({ signal }) => executeWorkerTask(store, { ...opts, signal, _prepared: prep, _preCreatedRun: run })
    });
  } catch (err) {
    cleanupPreparedWorktree(prep);
    const finishedAt = Date.now();
    const errMsg = err?.message || String(err);
    store.updateRun(run.id, { status: "failed", error: errMsg, finishedAt });
    progress.pushRun({ status: "error", currentAction: "后台派发失败", error: errMsg, finishedAt });
    throw err;
  }

  return {
    runId: run.id,
    status: "running",
    background: true,
    profile: prep.profileName,
    profileLabel: prep.profileLabel,
    mode: prep.mode,
    cwd: prep.cwd,
    maxSteps: prep.maxSteps,
    ...(prep.resumeRunId ? { resumedFrom: prep.resumeRunId } : {}),
    dependsOn: prep.dependsOn || [],
    blockedBy: [],
    ...(prep.worktree
      ? {
          useWorktree: true,
          worktree: {
            root: prep.worktree.root,
            wtPath: prep.worktree.wtPath,
            workerCwd: prep.workerCwd,
            branch: prep.worktree.branch,
            safeId: prep.worktree.safeId
          }
        }
      : {}),
    startedAt: run.startedAt,
    activeBackgroundCount: bgManager.getActiveCount(),
    message: `外部执行手已在后台启动 (${run.id})，主脑可立即继续推进其他任务或并发派发更多子代理；稍后调用 worker_wait(runIds: ["${run.id}"]) 获取结果。`
  };
}

function runAborted(store, run, signal, err) {
  return signal?.aborted || err?.abortedByUser || err?.code === "RUN_ABORTED" || store.isRunAborted?.(run.id);
}

export async function executeWorkerTask(store, opts = {}) {
  const __eoPick = (fn, fallback) => {
    try {
      const value = fn();
      return value === undefined || value === null ? fallback : value;
    } catch {
      return fallback;
    }
  };
  const __eoArgs =
    __eoPick(() => args, null) ||
    __eoPick(() => input, null) ||
    __eoPick(() => options, null) ||
    __eoPick(() => payload, null) ||
    __eoPick(() => request, null) ||
    {};
  const __eoStore = __eoPick(() => store, null) || __eoPick(() => orchestrator, null) || __eoPick(() => db, null);
  const __eoWorkerConfig = (() => {
    try {
      if (__eoStore && typeof __eoStore.getConfig === "function") return (__eoStore.getConfig() || {}).worker || {};
      if (__eoStore && typeof __eoStore.getPublicConfig === "function") return (__eoStore.getPublicConfig() || {}).worker || {};
      if (__eoStore && typeof __eoStore.getWorkerConfig === "function") return __eoStore.getWorkerConfig() || {};
      if (__eoStore && __eoStore.config && typeof __eoStore.config === "object") return __eoStore.config.worker || {};
    } catch {
      /* ignore */
    }
    return {};
  })();
  const __eoTask = String(__eoPick(() => task, null) || __eoPick(() => (__eoArgs && __eoArgs.task), "") || "");
  const __eoMode = __eoPick(() => mode, null) || __eoPick(() => (__eoArgs && __eoArgs.mode), "edit") || "edit";
  const __eoCwd = __eoPick(() => cwd, null) || __eoPick(() => (__eoArgs && __eoArgs.cwd), undefined);
  const __eoConstraint =
    __eoWorkerConfig.autoMatchConstraints === false
      ? null
      : matchTaskConstraints({
          task: __eoTask,
          mode: __eoMode,
          cwd: __eoCwd,
          contextFiles: __eoArgs?.contextFiles || opts.contextFiles
        });
  const __eoMatched =
    __eoConstraint && __eoConstraint.injected
      ? {
          expert: __eoConstraint.expert ? __eoConstraint.expert.name : null,
          skill: __eoConstraint.skill ? __eoConstraint.skill.name : null
        }
      : null;
  const __eoAppendHint = (base, m) => {
    const extra = buildConstraintHint(m);
    if (!extra) return base;
    const text = base === undefined || base === null ? "" : String(base);
    return text.trim() ? text + "\n\n" + extra : extra;
  };

  const prep = opts._prepared || prepareWorkerTask(store, opts);
  if (prep.paused) {
    return prep.pausedResult;
  }
  const {
    cfg,
    workerCfg,
    task,
    workerTask = task,
    resumeRunId,
    resumedSession,
    driftedFiles,
    dependsOn: prepDependsOn = [],
    cwd,
    workerCwd = cwd,
    useWorktree = false,
    worktree = null,
    profileName,
    route,
    profileLabel,
    overrideReasoningEffort,
    profileReasoningEffort,
    mode,
    allowedPaths,
    contextFiles: effectiveContextFiles = opts.contextFiles,
    projectConfig,
    readonlyPaths,
    verifyCommand,
    originalVerifyCommand = verifyCommand,
    workerSystemHint = opts.systemHint,
    verifySource,
    maxFixRounds,
    resumeTtlSec,
    loopThreshold,
    maxTokensPerRun,
    maxWallSec,
    maxSteps,
    maxTurns,
    effectiveMaxTurns,
    enforceMaxTurnsBudget,
    maxTotalTokens,
    maxCostUsd,
    reviewMode,
    goldfishMode = false,
    candidates
  } = prep;

  const run = opts._preCreatedRun || store.createRun({
    kind: "execute",
    task,
    cwd,
    mode,
    profile: profileName,
    profileLabel,
    resumedFrom: resumeRunId || "",
    dependsOn: Array.isArray(prepDependsOn) ? prepDependsOn.slice() : [],
    blockedBy: [],
    allowedPaths,
    verifyCommand: originalVerifyCommand ?? verifyCommand
  });
  if (!Array.isArray(run.dependsOn)) run.dependsOn = Array.isArray(prepDependsOn) ? prepDependsOn.slice() : [];
  if (!Array.isArray(run.blockedBy)) run.blockedBy = [];
  const dependsOnList = run.dependsOn.slice();
  const blockedByList = run.blockedBy.slice();

  const evidence = [];
  let evidenceSeq = 0;
  let evidenceTruncated = false;
  const evidenceSummaryNow = () => summarizeEvidence(evidence, { truncated: evidenceTruncated });
  const pushEvidence = (ev) => {
    evidence.push(ev);
    if (evidence.length > MAX_EVIDENCE_PER_RUN) {
      const dropIdx = evidence.findIndex((item) => item && item.ok !== true);
      if (dropIdx >= 0) {
        evidence.splice(dropIdx, 1);
        evidenceTruncated = true;
      }
    }
  };

  const worktreePatchDir = worktree ? path.join(store.dataDir, "worktree-patches") : "";
  let worktreeSummary = null;
  let worktreeFinalized = false;
  const finalizeWorktree = async ({ apply = true, keepReason = "" } = {}) => {
    if (!worktree) return null;
    if (worktreeFinalized) return worktreeSummary;
    worktreeFinalized = true;
    const summary = {
      root: worktree.root,
      wtPath: worktree.wtPath,
      workerCwd: worktree.workerCwd,
      branch: worktree.branch,
      safeId: worktree.safeId,
      baseDir: worktree.baseDir,
      nodeModulesLinked: Boolean(worktree.nodeModules?.linked),
      hasChanges: false,
      applied: false,
      kept: false,
      removed: false,
      branchDeleted: false
    };
    try {
      const collected = collectWorktreePatch(worktree.wtPath);
      const patchData = collected.patchBuffer || collected.patch;
      summary.hasChanges = Boolean(collected.hasChanges);
      summary.changedEntries = collected.status
        ? collected.status.split(/\r?\n/).filter(Boolean).length
        : 0;
      if (collected.hasChanges && patchData && (Buffer.isBuffer(patchData) ? patchData.length > 0 : Boolean(patchData))) {
        summary.patchBytes = Buffer.isBuffer(patchData) ? patchData.length : Buffer.byteLength(patchData, "utf8");
        try {
          fs.mkdirSync(worktreePatchDir, { recursive: true });
          const patchPath = path.join(worktreePatchDir, `${run.id}.patch`);
          fs.writeFileSync(patchPath, patchData);
          summary.patchPath = patchPath;
        } catch (patchErr) {
          summary.patchPathError = patchErr?.message || String(patchErr);
        }
      }
      if (collected.hasChanges && apply) {
        const releaseApplyLock = await globalWriteLocks.acquire(worktree.root, `${run.id}:worktree-apply`, []);
        try {
          const applied = applyWorktreePatch(worktree.root, patchData);
          summary.applied = Boolean(applied?.applied);
          if (applied && applied.threeWay !== undefined) summary.threeWay = Boolean(applied.threeWay);
        } catch (applyErr) {
          summary.applied = false;
          summary.applyError = applyErr?.message || String(applyErr);
          if (applyErr?.code) summary.applyErrorCode = String(applyErr.code);
          summary.kept = true;
        } finally {
          releaseApplyLock();
        }
      } else if (collected.hasChanges) {
        summary.keepReason = keepReason || "not-applied";
        summary.kept = true;
      } else {
        summary.reason = "no-changes";
      }

      const canRemove = !collected.hasChanges || summary.applied === true;
      if (canRemove && fs.existsSync(worktree.wtPath)) {
        try {
          const rem = removeWorkerWorktree(worktree.root, worktree.wtPath, worktree.branch, {
            force: summary.applied === true,
            deleteBranch: true,
            baseDir: worktree.baseDir
          });
          summary.removed = Boolean(rem?.removed);
          summary.branchDeleted = Boolean(rem?.branchDeleted);
          summary.kept = false;
        } catch (removeErr) {
          summary.removed = false;
          summary.kept = fs.existsSync(worktree.wtPath);
          summary.removeError = removeErr?.message || String(removeErr);
        }
      } else {
        summary.kept = fs.existsSync(worktree.wtPath);
      }
    } catch (err) {
      summary.error = err?.message || String(err);
      summary.kept = fs.existsSync(worktree.wtPath);
    }
    worktreeSummary = summary;
    return worktreeSummary;
  };

  // 预算熔断前置门禁：窗口内 token 或连续失败超阈值时直接拒绝派单，不消耗任何模型调用
  if (typeof store.checkBudgetGuard === "function") {
    const guard = store.checkBudgetGuard();
    if (guard && guard.open) {
      const finishedAt = Date.now();
      const errMsg = String(guard.reason || "budget circuit open");
      const wtInfo = await finalizeWorktree({ apply: false, keepReason: "budget_circuit_open" });
      store.updateRun(run.id, {
        status: "failed",
        error: errMsg,
        ...(wtInfo ? { worktree: wtInfo } : {}),
        finishedAt
      });
      return {
        runId: run.id,
        ok: false,
        status: "BUDGET_CIRCUIT_OPEN",
        error: guard.reason,
        guard,
        dependsOn: dependsOnList,
        blockedBy: blockedByList,
        ...(wtInfo ? { worktree: wtInfo } : {}),
        finishedAt
      };
    }
  }

  const progress = createProgressWriter(store, {
    runId: run.id,
    kind: "execute",
    status: "running",
    profile: profileName,
    profileLabel,
    cwd,
    mode,
    taskPreview: resumeRunId ? `[续聊] ${task}` : task,
    step: 0,
    maxSteps,
    currentAction: worktree
      ? `隔离 worktree 已创建：${workerCwd}`
      : (resumeRunId ? `正在恢复会话 ${resumeRunId} 上下文` : "正在准备任务上下文"),
    startedAt: run.startedAt
  });
  progress.pushRun();
  progress.pushStep({
    step: 0,
    action: resumeRunId ? `续聊任务已派发（继承自 ${resumeRunId}）` : "任务已派发，正在准备上下文",
    tool: "dispatch",
    phase: "start",
    ok: true
  });

  const tracker = {
    createdFiles: [],
    modifiedFiles: [],
    blockedWrites: [],
    fileFingerprints: resumedSession?.fileFingerprints ? { ...resumedSession.fileFingerprints } : {}
  };
  const snapshotEnabled = !worktree && workerCfg.enableSnapshots !== false && (mode === "edit" || mode === "full");
  const snapshotManager = new RunSnapshotManager(store.dataDir, run.id, workerCwd, snapshotEnabled);

  const trace = [];
  const totalUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0, cachedTokens: 0 };
  let estCostUsd = 0;
  const cnyPerUsd = resolveCnyPerUsd(cfg);
  const allAttempts = [];
  const toolSchemas = getWorkerToolSchemas(mode);
  const compactThresholdChars = Math.max(20000, Number(workerCfg.compactThresholdChars || 160000));

  const effectiveTaskText = workerTask || task;
  const preloadText = preloadContextFiles(workerCwd, effectiveContextFiles, Boolean(workerCfg.allowOutsideWorkspace), Boolean(workerCfg.allowSensitiveFiles));
  let messages;
  if (resumedSession && !goldfishMode && Array.isArray(resumedSession.messages) && resumedSession.messages.length > 0) {
    // 续聊时折叠较早的大块工具输出，只保留最近 6 条完整结果
    messages = compactOldToolResults(resumedSession.messages.map((m) => ({ ...m })));
    let followUp = effectiveTaskText + preloadText;
    if (driftedFiles.length > 0) {
      const driftList = driftedFiles.map((d) => `${d.path} (${d.reason === "deleted" ? "已删除" : "已被外部修改"})`).join(", ");
      followUp = `[State Sync] 以下文件在上一轮后已被外部修改或删除，编辑前请先重新 read_file：${driftList}\n\n${followUp}`;
    }
    messages.push({ role: "user", content: followUp });
  } else {
    messages = [
      {
        role: "system",
        content: buildWorkerSystemPrompt({
          cwd: workerCwd,
          mode,
          profileName,
          profileLabel,
          profileSystemPrompt: route?.systemPrompt || "",
          systemHint: workerSystemHint,
          allowedPaths,
          readonlyPaths,
          reviewProtocol: reviewMode,
          goldfish: goldfishMode
        })
      },
      { role: "user", content: effectiveTaskText + preloadText }
    ];
  }

  let lastMeta = {
    providerId: resumedSession?.lastProviderId || "",
    providerName: "",
    model: resumedSession?.lastModel || "",
    fallbackUsed: false
  };
  let lastReasoning = "";
  let verifyRoundsUsed = 0;
  let verifyResult = null;

  // 死循环与预算状态追踪
  const sigRepeatCounts = new Map();
  let recentCalls = [];
  let consecutiveAllErrorSteps = 0;
  let loopNudged = false;
  let premiseChallenged = false;
  let stopReason = "";
  let stopKind = "";
  const softAnomalyCounts = new Map();
  let releaseWriteLock = null;

  const finalizeAndPersistSession = () => {
    const snapshotAvailable = snapshotManager.finalize();
    saveRunSession(store.dataDir, {
      runId: run.id,
      profile: profileName,
      profileLabel,
      cwd,
      mode,
      reasoningEffort: overrideReasoningEffort,
      allowedPaths,
      lastProviderId: lastMeta.providerId,
      lastModel: lastMeta.model,
      messages,
      fileFingerprints: tracker.fileFingerprints,
      ttlSec: resumeTtlSec
    });
    return snapshotAvailable;
  };

  const isAborted = err => runAborted(store, run, opts.signal, err);
  const finishAborted = async () => {
    const finishedAt = Date.now();
    const wtInfo = await finalizeWorktree({ apply: false, keepReason: "aborted" });
    const result = {
      ...lastMeta,
      status: "aborted",
      steps: trace.length,
      usage: totalUsage,
      createdFiles: tracker.createdFiles,
      modifiedFiles: tracker.modifiedFiles,
      blockedWrites: tracker.blockedWrites,
      snapshotAvailable: finalizeAndPersistSession(),
      summary: "用户手动终止任务",
      trace,
      evidence: evidence.slice(),
      evidenceSummary: evidenceSummaryNow(),
      dependsOn: dependsOnList,
      blockedBy: blockedByList,
      finishedAt,
      ...(wtInfo ? { worktree: wtInfo } : {})
    };
    store.updateRun(run.id, { ...result, attempts: allAttempts.slice(-20) });
    progress.pushRun({ status: "aborted", currentAction: result.summary, finishedAt });
    store.clearRunAbortFlag?.(run.id);
    return { runId: run.id, aborted: true, resumableTtlSec: resumeTtlSec, ...result };
  };

  const finishBudgetExhausted = async (reason, turns) => {
    const finishedAt = Date.now();
    const wtInfo = await finalizeWorktree({ apply: true });
    const budgetInfo = {
      exhausted: true,
      reason,
      turns,
      totalTokens: totalUsage.totalTokens,
      estCostUsd: Number(estCostUsd.toFixed(6))
    };
    const summary = `[BUDGET_EXHAUSTED] 已达到硬预算上限（${reason}），已中止执行：不再执行后续工具调用，也不再发起收尾请求。`;
    const snapshotAvailable = finalizeAndPersistSession();
    const reviewVerdict = reviewMode ? parseReviewVerdict(summary) : null;
    store.updateRun(run.id, {
      status: "budget_exhausted",
      providerId: lastMeta.providerId,
      providerName: lastMeta.providerName,
      model: lastMeta.model,
      ...(lastMeta.reasoningEffort ? { reasoningEffort: lastMeta.reasoningEffort } : {}),
      fallbackUsed: lastMeta.fallbackUsed,
      attempts: allAttempts.slice(-20),
      steps: turns,
      usage: totalUsage,
      budget: budgetInfo,
      ...(reviewVerdict ? { reviewVerdict } : {}),
      createdFiles: tracker.createdFiles,
      modifiedFiles: tracker.modifiedFiles,
      blockedWrites: tracker.blockedWrites,
      snapshotAvailable,
      ...(wtInfo ? { worktree: wtInfo } : {}),
      evidence: evidence.slice(),
      evidenceSummary: evidenceSummaryNow(),
      dependsOn: dependsOnList,
      blockedBy: blockedByList,
      verifyResult,
      trace,
      summary,
      reasoningContent: lastReasoning,
      finishedAt
    });
    progress.pushRun({
      status: "budget_exhausted",
      providerId: lastMeta.providerId,
      providerName: lastMeta.providerName,
      model: lastMeta.model,
      step: turns,
      maxSteps,
      currentAction: "硬预算超限中止",
      summary,
      modifiedFiles: tracker.modifiedFiles,
      createdFiles: tracker.createdFiles,
      finishedAt
    });
    progress.pushStep({
      step: turns,
      action: `硬预算超限中止（${reason}）`,
      tool: "budget_guard",
      phase: "done",
      ok: false,
      detail: summary.slice(0, 400)
    });
    return {
      runId: run.id,
      resumableTtlSec: resumeTtlSec,
      ...(resumeRunId ? { resumedFrom: resumeRunId } : {}),
      status: "budget_exhausted",
      budget: budgetInfo,
      ...(reviewVerdict ? { reviewVerdict } : {}),
      providerId: lastMeta.providerId,
      providerName: lastMeta.providerName,
      model: lastMeta.model,
      ...(lastMeta.reasoningEffort ? { reasoningEffort: lastMeta.reasoningEffort } : {}),
      fallbackUsed: lastMeta.fallbackUsed,
      steps: turns,
      usage: totalUsage,
      durationMs: finishedAt - run.startedAt,
      createdFiles: tracker.createdFiles,
      modifiedFiles: tracker.modifiedFiles,
      blockedWrites: tracker.blockedWrites,
      snapshotAvailable,
      ...(wtInfo ? { worktree: wtInfo } : {}),
      ...(verifyResult ? { verifyResult } : {}),
      evidence: evidence.slice(),
      evidenceSummary: evidenceSummaryNow(),
      dependsOn: dependsOnList,
      blockedBy: blockedByList,
      summary,
      trace
    };
  };

  try {
    if (isAborted()) return await finishAborted();
    // 并发写域锁：同工作区写域重叠的 edit/full 派单串行排队，finally 中保证释放
    if (mode === "edit" || mode === "full") {
      releaseWriteLock = await globalWriteLocks.acquire(workerCwd, run.id, allowedPaths, {
        onWait: (blockers) => {
          progress.pushRun({ status: "running", currentAction: `写域与进行中的派单重叠，排队等待：${blockers.join(", ")}` });
          progress.pushStep({ step: 0, action: `写域锁排队中（等待 ${blockers.join(", ")}）`, tool: "write_lock", phase: "start", ok: true });
        }
      });
    }

    for (let step = 1; step <= maxSteps; step++) {
      // 手动终止信号检查（防止控制台点终止后下一步把状态覆盖回 running）
      if (isAborted()) return await finishAborted();
      // 预算熔断检查（仅在用户配置了上限时生效）
      if (maxTokensPerRun > 0 && totalUsage.totalTokens >= maxTokensPerRun) {
        stopKind = "budget";
        stopReason = `已达到单次任务 Token 预算上限 (${totalUsage.totalTokens}/${maxTokensPerRun})，自动提前收尾`;
        break;
      }
      if (maxWallSec > 0 && (Date.now() - run.startedAt) / 1000 >= maxWallSec) {
        stopKind = "budget";
        stopReason = `已达到单次任务耗时上限 (${maxWallSec}s)，自动提前收尾`;
        break;
      }

      const res = await callWithFallback({
        signal: opts.signal,
        store,
        candidates,
        messages: countMessageChars(messages) > compactThresholdChars ? (messages = compactOldToolResults(messages)) : messages,
        tools: toolSchemas,
        reasoningEffort: overrideReasoningEffort,
        profileReasoningEffort,
        lastProviderId: lastMeta.providerId,
        lastModel: lastMeta.model
      });

      lastMeta = {
        providerId: res.providerId,
        providerName: res.providerName,
        model: res.model,
        reasoningEffort: res.reasoningEffort || "",
        fallbackUsed: lastMeta.fallbackUsed || Boolean(res.fallbackUsed)
      };
      allAttempts.push(...res.attempts);
      totalUsage.promptTokens += res.usage?.promptTokens || 0;
      totalUsage.completionTokens += res.usage?.completionTokens || 0;
      totalUsage.totalTokens += res.usage?.totalTokens || 0;
      totalUsage.cachedTokens += res.usage?.cachedTokens || 0;
      estCostUsd += computeUsageCostUsd(findProviderById(cfg, res.providerId), res.usage, cnyPerUsd);
      // 每轮 LLM 返回并累计 usage 后立即校验硬预算上限
      let budgetHitReason = "";
      if (maxTotalTokens > 0 && totalUsage.totalTokens >= maxTotalTokens) {
        budgetHitReason = "maxTotalTokens";
      } else if (maxCostUsd > 0 && estCostUsd >= maxCostUsd) {
        budgetHitReason = "maxCostUsd";
      } else if (enforceMaxTurnsBudget && step >= effectiveMaxTurns && Array.isArray(res.toolCalls) && res.toolCalls.length > 0) {
        budgetHitReason = "maxTurns";
      }
      if (budgetHitReason) return await finishBudgetExhausted(budgetHitReason, step);
      if (res.reasoningContent) {
        lastReasoning = res.reasoningContent;
      }

      // 模型请求返回后再次检查手动终止信号（已先累计本轮真实消耗，不蒸发账本）
      if (isAborted()) return await finishAborted();

      // 单次 Run 粘性降权：同一候选连续触发软异常 ≥ 2 次时移到队尾，避免后续步数重复踩坑
      for (const att of res.attempts || []) {
        if (att && att.status === "anomaly_fallback") {
          const key = `${att.providerId}::${att.model || ""}`;
          const cnt = (softAnomalyCounts.get(key) || 0) + 1;
          softAnomalyCounts.set(key, cnt);
          if (cnt >= 2 && candidates.length > 1) {
            const idx = candidates.findIndex((c) => c.providerId === att.providerId && (!c.model || c.model === att.model));
            if (idx >= 0 && idx < candidates.length - 1) {
              const [demoted] = candidates.splice(idx, 1);
              candidates.push(demoted);
            }
          }
        }
      }

      progress.pushRun({
        status: "running",
        providerId: lastMeta.providerId,
        providerName: lastMeta.providerName,
        model: lastMeta.model,
        step,
        maxSteps,
        currentAction: `第 ${step}/${maxSteps} 步：模型推理中`
      });

      const assistantMsg = {
        role: "assistant",
        content: res.content || ""
      };
      if (res.reasoningContent) {
        assistantMsg.reasoning_content = res.reasoningContent;
      }
      if (res.toolCalls && res.toolCalls.length > 0) {
        assistantMsg.tool_calls = res.toolCalls;
      }
      messages.push(assistantMsg);

      if (!res.toolCalls || res.toolCalls.length === 0) {
        // 执行后自检门禁（Post-Edit Verify）
        const hasEdits = tracker.createdFiles.length > 0 || tracker.modifiedFiles.length > 0;
        if (verifyCommand && hasEdits && verifyRoundsUsed <= maxFixRounds) {
          progress.pushRun({
            status: "running",
            step,
            maxSteps,
            currentAction: `执行后自检：${verifyCommand.slice(0, 60)}`
          });
          const evRound = verifyRoundsUsed + 1;
          const evSeq = ++evidenceSeq;
          const evLogPath = path.join(evidenceDir(store.dataDir, run.id), `r${evRound}-${evSeq}.log`);
          const evHeader = {
            schema: EVIDENCE_LOG_SCHEMA,
            runId: run.id,
            kind: "verify",
            round: evRound,
            command: redactSecrets(verifyCommand)
          };
          const evStartedAt = Date.now();
          let vRes;
          try {
            vRes = await execRunCommand(workerCwd, { command: verifyCommand }, workerCfg.commandTimeoutMs || 60000, {
              evidenceLog: { filePath: evLogPath, header: evHeader }
            });
          } catch (vErr) {
            vRes = { exitCode: -1, timedOut: false, stdout: "", stderr: vErr?.message || String(vErr) };
          }
          const evFinishedAt = Date.now();
          const vOk = vRes.exitCode === 0 && !vRes.timedOut;
          vRes = { ...vRes, stdout: redactSecrets(String(vRes.stdout || "")), stderr: redactSecrets(String(vRes.stderr || "")) };

          let evLogInfo = null;
          if (typeof vRes.evidenceOutputSha256 === "string" && vRes.evidenceOutputSha256) {
            evLogInfo = {
              path: vRes.evidenceLogPath || evLogPath,
              bytes: Number(vRes.evidenceLogBytes) || 0,
              truncated: Boolean(vRes.evidenceLogTruncated),
              sha256: vRes.evidenceOutputSha256
            };
          } else {
            try {
              evLogInfo = writeSyntheticEvidenceLog({
                filePath: evLogPath,
                header: evHeader,
                stdout: vRes.stdout,
                stderr: vRes.stderr || vRes.evidenceLogError || "",
                maxBytes: EVIDENCE_LOG_MAX_BYTES
              });
            } catch {
              evLogInfo = null;
            }
          }

          let evError = evLogInfo && evLogInfo.sha256 ? "" : "EVIDENCE_LOG_FAILED";
          let ev = null;
          if (evLogInfo && evLogInfo.sha256) {
            ev = normalizeEvidenceEntry({
              id: buildEvidenceId(evRound, evLogInfo.sha256),
              kind: "verify",
              round: evRound,
              command: redactSecrets(verifyCommand),
              ...(originalVerifyCommand && originalVerifyCommand !== verifyCommand
                ? { originalCommand: redactSecrets(originalVerifyCommand) }
                : {}),
              cwd: workerCwd,
              exitCode: vRes.exitCode,
              timedOut: Boolean(vRes.timedOut),
              ok: vOk,
              startedAt: evStartedAt,
              finishedAt: evFinishedAt,
              durationMs: Math.max(0, evFinishedAt - evStartedAt),
              logPath: evLogInfo.path,
              logBytes: evLogInfo.bytes,
              logTruncated: Boolean(evLogInfo.truncated),
              outputSha256: evLogInfo.sha256,
              redacted: true,
              verifiedAt: evFinishedAt
            });
          }

          if (ev) {
            pushEvidence(ev);
            try {
              const updated = store.updateRun(run.id, {
                evidence: evidence.slice(),
                evidenceSummary: evidenceSummaryNow()
              });
              if (!updated) throw new Error("run record missing");
            } catch {
              const idx = evidence.indexOf(ev);
              if (idx >= 0) evidence.splice(idx, 1);
              ev = null;
              evError = "EVIDENCE_PERSIST_FAILED";
            }
          }

          verifyResult = {
            ok: vOk,
            command: verifyCommand,
            ...(verifySource === "project" ? { source: "project" } : {}),
            rounds: evRound,
            exitCode: vRes.exitCode,
            timedOut: Boolean(vRes.timedOut),
            // 头尾截断：失败断言通常在日志末尾
            stdout: truncateHeadTail(vRes.stdout, 2000, 0.3),
            stderr: truncateHeadTail(vRes.stderr, 2000, 0.3),
            ...(ev ? { evidenceId: ev.id, logPath: ev.logPath, outputSha256: ev.outputSha256 } : {}),
            ...(evError ? { evidenceError: evError } : {})
          };
          if (isAborted()) return await finishAborted();
          progress.pushStep({
            step,
            action: vOk ? "执行后自检通过" : `执行后自检失败 (exit=${vRes.exitCode})`,
            tool: "verify_gate",
            phase: "tool",
            ok: vOk,
            detail: truncateHeadTail(vRes.stderr || vRes.stdout || "", 400, 0.3)
          });
          trace.push({
            step,
            model: `${lastMeta.providerId}:${lastMeta.model}`,
            thoughtPreview: `[Verify Gate] ${verifyCommand}`,
            tools: [{
              tool: "verify_gate",
              args: { command: verifyCommand, round: evRound },
              ok: vOk,
              preview: summarizeToolResult(vRes.stderr || vRes.stdout || `exitCode=${vRes.exitCode}`)
            }]
          });

          if (!vOk && verifyRoundsUsed < maxFixRounds && step < maxSteps) {
            verifyRoundsUsed++;
            const errBody = [
              vRes.stderr ? `stderr:\n${truncateHeadTail(vRes.stderr, 3000, 0.3)}` : "",
              vRes.stdout ? `stdout:\n${truncateHeadTail(vRes.stdout, 3000, 0.3)}` : ""
            ].filter(Boolean).join("\n\n");
            messages.push({
              role: "user",
              content: `[自动验证失败 - 第 ${verifyRoundsUsed}/${maxFixRounds} 轮修复机会]\n验证命令：${verifyCommand}\n退出码：${vRes.exitCode}${vRes.timedOut ? " (超时)" : ""}\n${errBody || "（无输出）"}\n\n请根据以上报错直接修复代码，修完后再给出最终汇报。`
            });
            continue;
          }
        }

        const finishedAt = Date.now();
        const durationMs = finishedAt - run.startedAt;
        const finalSummary = String(res.content || "").trim() || "（执行完成，模型未返回文本摘要）";
        const completedReviewVerdict = reviewMode ? parseReviewVerdict(finalSummary) : null;
        const snapshotAvailable = finalizeAndPersistSession();
        const wtInfo = await finalizeWorktree({ apply: true });
        let overDelegatedHint = detectOverDelegatedHint({
          mode,
          step,
          durationMs,
          createdFiles: tracker.createdFiles,
          modifiedFiles: tracker.modifiedFiles,
          resumedFrom: resumeRunId,
          changedLines: snapshotManager.stats ? snapshotManager.stats.changedLines : null
        });
        overDelegatedHint = __eoAppendHint(overDelegatedHint, __eoConstraint);

        store.updateRun(run.id, {
          status: "completed",
          providerId: lastMeta.providerId,
          providerName: lastMeta.providerName,
          model: lastMeta.model,
          ...(lastMeta.reasoningEffort ? { reasoningEffort: lastMeta.reasoningEffort } : {}),
          fallbackUsed: lastMeta.fallbackUsed,
          attempts: allAttempts.slice(-20),
          steps: step,
          usage: totalUsage,
          createdFiles: tracker.createdFiles,
          modifiedFiles: tracker.modifiedFiles,
          blockedWrites: tracker.blockedWrites,
          snapshotAvailable,
          ...(wtInfo ? { worktree: wtInfo } : {}),
          verifyResult,
          evidence: evidence.slice(),
          evidenceSummary: evidenceSummaryNow(),
          dependsOn: dependsOnList,
          blockedBy: blockedByList,
          overDelegatedHint,
          driftedFiles,
          trace,
          summary: finalSummary,
          ...(completedReviewVerdict ? { reviewVerdict: completedReviewVerdict } : {}),
          reasoningContent: lastReasoning,
          finishedAt
        });

        progress.pushRun({
          status: "completed",
          providerId: lastMeta.providerId,
          providerName: lastMeta.providerName,
          model: lastMeta.model,
          step,
          maxSteps,
          currentAction: "任务完成",
          summary: finalSummary,
          modifiedFiles: tracker.modifiedFiles,
          createdFiles: tracker.createdFiles,
          finishedAt
        });
        progress.pushStep({
          step,
          action: "任务完成",
          tool: "finish",
          phase: "done",
          ok: true,
          detail: finalSummary.slice(0, 400)
        });

        return {
          runId: run.id,
          resumableTtlSec: resumeTtlSec,
          ...(resumeRunId ? { resumedFrom: resumeRunId } : {}),
          ...(driftedFiles.length > 0 ? { driftedFiles } : {}),
          ...(wtInfo ? { worktree: wtInfo } : {}),
          status: "completed",
          providerId: lastMeta.providerId,
          providerName: lastMeta.providerName,
          model: lastMeta.model,
          ...(lastMeta.reasoningEffort ? { reasoningEffort: lastMeta.reasoningEffort } : {}),
          fallbackUsed: lastMeta.fallbackUsed,
          steps: step,
          usage: totalUsage,
          durationMs,
          createdFiles: tracker.createdFiles,
          modifiedFiles: tracker.modifiedFiles,
          blockedWrites: tracker.blockedWrites,
          snapshotAvailable,
          ...(verifyResult ? { verifyResult } : {}),
          evidence: evidence.slice(),
          evidenceSummary: evidenceSummaryNow(),
          dependsOn: dependsOnList,
          blockedBy: blockedByList,
          ...(overDelegatedHint ? { overDelegatedHint } : {}),
          ...(projectConfig ? { projectConfig: projectConfig.error ? { path: projectConfig.path, error: projectConfig.error } : projectConfig.path } : {}),
          ...(completedReviewVerdict ? { reviewVerdict: completedReviewVerdict } : {}),
          summary: finalSummary,
          trace
        };
      }

      const stepToolLogs = [];
      let repeatedLoopTriggered = false;
      let oscillation = null;
      for (const tc of res.toolCalls) {
        if (isAborted()) return await finishAborted();
        const fnName = tc.function?.name || "";
        const rawArgsForLog = tc.function?.arguments;
        const parsed = safeParseToolArgs(rawArgsForLog);
        // 历史消息里的工具参数必须是合法 JSON，否则部分渠道下一轮会直接拒绝请求
        if (tc.function) {
          if (parsed.ok && parsed.repaired) tc.function.arguments = JSON.stringify(parsed.value);
          else if (!parsed.ok) tc.function.arguments = "{}";
        }
        let output;
        let ok = true;
        if (!parsed.ok) {
          ok = false;
          output = { error: parsed.error, code: "INVALID_TOOL_ARGS" };
        } else {
          try {
            output = await runWorkerTool({
              name: fnName,
              args: parsed.value,
              cwd: workerCwd,
              mode,
              workerConfig: workerCfg,
              tracker,
              allowedPaths,
              snapshotManager,
              readonlyPaths
            });
            if (output && typeof output === "object" && output.blocked === true) {
              ok = false;
            }
          } catch (toolErr) {
            ok = false;
            output = { error: toolErr?.message || String(toolErr) };
          }
        }

        if (isAborted()) return await finishAborted();
        const sig = computeToolSignature(fnName, parsed.ok ? parsed.value : tc.function?.arguments);
        const prevCount = sigRepeatCounts.get(sig) || 0;
        const nextCount = ok ? (fnName === "read_file" ? prevCount + 1 : 0) : prevCount + 1;
        sigRepeatCounts.set(sig, nextCount);
        if ((!ok && nextCount >= loopThreshold) || (ok && nextCount >= loopThreshold + 2)) {
          repeatedLoopTriggered = true;
        }
        recentCalls.push({
          sig,
          toolName: fnName,
          path: parsed.ok && parsed.value && typeof parsed.value.path === "string" ? parsed.value.path.replace(/\\/g, "/") : "",
          ok
        });
        if (recentCalls.length > 12) recentCalls = recentCalls.slice(-12);
        if (!oscillation) oscillation = detectOscillationLoop(recentCalls, loopThreshold);

        // 发往外部模型与 Sidecar 轨迹前统一脱敏
        const serialized = redactSecrets(typeof output === "string" ? output : JSON.stringify(output));
        messages.push({
          role: "tool",
          tool_call_id: tc.id,
          content: serialized.length > 24000 ? serialized.slice(0, 24000) + "\n... [工具输出已截断]" : serialized
        });
        stepToolLogs.push({
          tool: fnName,
          args: parsed.ok ? parsed.value : redactSecrets(String(rawArgsForLog || "").slice(0, 200)),
          ok,
          blocked: Boolean(output && typeof output === "object" && output.blocked === true),
          preview: summarizeToolResult(serialized)
        });

        progress.pushStep({
          step,
          action: `${fnName || "工具"}${parsed.ok ? (output?.blocked ? "（写域拦截）" : "") : "（参数解析失败）"}`,
          tool: fnName,
          phase: "tool",
          ok,
          detail: summarizeToolResult(serialized)
        });
      }


      const allFailedThisStep = stepToolLogs.length > 0 && stepToolLogs.every((t) => !t.ok);
      consecutiveAllErrorSteps = allFailedThisStep ? consecutiveAllErrorSteps + 1 : 0;

      // 2-Strike 前提质疑刹车：连续 2 步全败时，在撞到第 3 次硬停前强制要求质疑隐含前提
      if (shouldTriggerPremiseChallenge(consecutiveAllErrorSteps, premiseChallenged) && step < maxSteps && consecutiveAllErrorSteps < loopThreshold) {
        premiseChallenged = true;
        const errHint = stepToolLogs.map((t) => `${t.tool}: ${t.preview}`).join(" | ");
        messages.push({
          role: "user",
          content: buildPremiseChallengePrompt(errHint)
        });
      }

      // 死循环软故障保护：先给 1 次纠偏机会，再次撞墙则早停不烧钱
      if (repeatedLoopTriggered || oscillation || consecutiveAllErrorSteps >= loopThreshold) {
        if (!loopNudged && step < maxSteps) {
          loopNudged = true;
          recentCalls = [];
          messages.push({
            role: "user",
            content: `[系统防死循环提醒] 检测到连续重复、来回振荡或失败的工具调用${oscillation ? `（${oscillation.detail}）` : ""}。请立即停止重复相同调用，换用不同策略（例如先 read_file 核对精确上下文），或直接停止操作并如实向主规划手汇报阻塞原因。`
          });
        } else {
          stopKind = "loop";
          stopReason = repeatedLoopTriggered
            ? `检测到连续重复调用相同工具/参数（达到阈值 ${loopThreshold}），触发死循环早停保护`
            : oscillation
              ? `检测到振荡型软死循环（${oscillation.detail}），触发早停保护`
              : `连续 ${consecutiveAllErrorSteps} 步工具调用全部失败，触发软故障早停保护`;
          progress.pushRun({
            status: "running",
            step,
            maxSteps,
            currentAction: "触发防死循环早停，正在整理摘要"
          });
          trace.push({
            step,
            model: `${lastMeta.providerId}:${lastMeta.model}`,
            thoughtPreview: String(res.content || "").slice(0, 200),
            tools: stepToolLogs
          });
          break;
        }
      }

      if (maxSteps >= 6 && step === maxSteps - 2) {
        messages.push({
          role: "user",
          content:
            "[系统提示] 剩余可用步数仅剩 2 步，请停止继续大范围读取或探索，立即完成必要的文件修改落盘，并在最后一步直接输出精简结果摘要。"
        });
      }

      progress.pushRun({
        status: "running",
        providerId: lastMeta.providerId,
        providerName: lastMeta.providerName,
        model: lastMeta.model,
        step,
        maxSteps,
        currentAction:
          stepToolLogs.map((t) => t.tool).filter(Boolean).join(" → ") || `第 ${step} 步完成`,
        modifiedFiles: tracker.modifiedFiles,
        createdFiles: tracker.createdFiles
      });

      trace.push({
        step,
        model: `${lastMeta.providerId}:${lastMeta.model}`,
        thoughtPreview: String(res.content || "").slice(0, 200),
        tools: stepToolLogs
      });

      store.updateRun(run.id, {
        providerId: lastMeta.providerId,
        providerName: lastMeta.providerName,
        model: lastMeta.model,
        ...(lastMeta.reasoningEffort ? { reasoningEffort: lastMeta.reasoningEffort } : {}),
        fallbackUsed: lastMeta.fallbackUsed,
        steps: step,
        usage: totalUsage,
        createdFiles: tracker.createdFiles,
        modifiedFiles: tracker.modifiedFiles,
        blockedWrites: tracker.blockedWrites,
        trace
      });
    }

    if (isAborted()) return await finishAborted();
    // Reached maxSteps or triggered early stop (loop / budget): request a concise wrap-up without tools (skip extra call on budget stop)
    let wrapSummary = "";
    if (stopKind !== "budget") {
      try {
        messages.push({
          role: "user",
          content: stopReason
            ? `${stopReason}。请立即停止进一步工具调用，简要汇总目前已完成的工作、改动文件和阻塞原因。`
            : "已达到最大执行步数上限，请立即停止进一步操作并简要汇总目前已完成的工作、修改的文件以及剩余待办。"
        });
        const wrapRes = await callWithFallback({
          signal: opts.signal,
          store,
          candidates,
          messages,
          tools: [],
          maxTokens: 512,
          disableReasoningEffort: true,
          lastProviderId: lastMeta.providerId,
          lastModel: lastMeta.model
        });
        if (Array.isArray(wrapRes.attempts)) {
          allAttempts.push(...wrapRes.attempts);
        }
        totalUsage.promptTokens += wrapRes.usage?.promptTokens || 0;
        totalUsage.completionTokens += wrapRes.usage?.completionTokens || 0;
        totalUsage.totalTokens += wrapRes.usage?.totalTokens || 0;
        totalUsage.cachedTokens += wrapRes.usage?.cachedTokens || 0;
        wrapSummary = String(wrapRes.content || "").trim();
      } catch (err) {
        if (isAborted(err)) return await finishAborted();
      }
    }
    if (isAborted()) return await finishAborted();

    const finishedAt = Date.now();
    const endStatus = stopKind === "budget"
      ? "budget_stopped"
      : (stopReason ? "loop_stopped" : "max_steps_reached");
    const summary = wrapSummary || (stopReason
      ? `${stopReason}，请主规划手核查当前改动。`
      : `已达到最大步数上限 (${maxSteps})，请主规划手核查当前改动。`);
    const snapshotAvailable = finalizeAndPersistSession();
    const wtInfo = await finalizeWorktree({ apply: true });
    const stepsExecuted = trace.length || maxSteps;

    store.updateRun(run.id, {
      status: endStatus,
      maxSteps,
      providerId: lastMeta.providerId,
      providerName: lastMeta.providerName,
      model: lastMeta.model,
      ...(lastMeta.reasoningEffort ? { reasoningEffort: lastMeta.reasoningEffort } : {}),
      fallbackUsed: lastMeta.fallbackUsed,
      attempts: allAttempts.slice(-20),
      steps: stepsExecuted,
      usage: totalUsage,
      createdFiles: tracker.createdFiles,
      modifiedFiles: tracker.modifiedFiles,
      blockedWrites: tracker.blockedWrites,
      snapshotAvailable,
      ...(wtInfo ? { worktree: wtInfo } : {}),
      verifyResult,
      evidence: evidence.slice(),
      evidenceSummary: evidenceSummaryNow(),
      dependsOn: dependsOnList,
      blockedBy: blockedByList,
      stopReason,
      trace,
      summary,
      reasoningContent: lastReasoning,
      finishedAt
    });

    const endAction =
      endStatus === "budget_stopped"
        ? "触发预算熔断"
        : endStatus === "loop_stopped"
          ? "触发防死循环早停"
          : "已达最大步数上限";
    progress.pushRun({
      status: endStatus,
      providerId: lastMeta.providerId,
      providerName: lastMeta.providerName,
      model: lastMeta.model,
      step: stepsExecuted,
      maxSteps,
      currentAction: endAction,
      summary,
      modifiedFiles: tracker.modifiedFiles,
      createdFiles: tracker.createdFiles,
      finishedAt
    });
    progress.pushStep({
      step: stepsExecuted,
      action: `${endAction}，输出收尾摘要`,
      tool: "wrap-up",
      phase: "done",
      ok: true,
      detail: summary.slice(0, 400)
    });

    return {
      runId: run.id,
      resumableTtlSec: resumeTtlSec,
      ...(resumeRunId ? { resumedFrom: resumeRunId } : {}),
      status: endStatus,
      ...(stopReason ? { stopReason } : {}),
      providerId: lastMeta.providerId,
      providerName: lastMeta.providerName,
      model: lastMeta.model,
      ...(lastMeta.reasoningEffort ? { reasoningEffort: lastMeta.reasoningEffort } : {}),
      fallbackUsed: lastMeta.fallbackUsed,
      steps: stepsExecuted,
      usage: totalUsage,
      durationMs: finishedAt - run.startedAt,
      createdFiles: tracker.createdFiles,
      modifiedFiles: tracker.modifiedFiles,
      blockedWrites: tracker.blockedWrites,
      snapshotAvailable,
      ...(wtInfo ? { worktree: wtInfo } : {}),
      ...(verifyResult ? { verifyResult } : {}),
      evidence: evidence.slice(),
      evidenceSummary: evidenceSummaryNow(),
      dependsOn: dependsOnList,
      blockedBy: blockedByList,
      summary,
      trace
    };
  } catch (err) {
    if (isAborted(err)) return await finishAborted();
    const finishedAt = Date.now();
    const errMsg = err?.message || String(err);
    const wtInfo = await finalizeWorktree({ apply: false, keepReason: "error" });
    const snapshotAvailable = snapshotManager.finalize();
    store.updateRun(run.id, { matchedConstraint: __eoMatched,
      status: "failed",
      providerId: lastMeta.providerId,
      providerName: lastMeta.providerName,
      model: lastMeta.model,
      ...(lastMeta.reasoningEffort ? { reasoningEffort: lastMeta.reasoningEffort } : {}),
      fallbackUsed: lastMeta.fallbackUsed,
      attempts: allAttempts.slice(-20),
      usage: totalUsage,
      createdFiles: tracker.createdFiles,
      modifiedFiles: tracker.modifiedFiles,
      blockedWrites: tracker.blockedWrites,
      snapshotAvailable,
      ...(wtInfo ? { worktree: wtInfo } : {}),
      evidence: evidence.slice(),
      evidenceSummary: evidenceSummaryNow(),
      dependsOn: dependsOnList,
      blockedBy: blockedByList,
      trace,
      error: errMsg,
      finishedAt
    });

    progress.pushRun({
      status: "error",
      providerId: lastMeta.providerId,
      providerName: lastMeta.providerName,
      model: lastMeta.model,
      currentAction: "执行中断",
      summary: "",
      error: errMsg,
      modifiedFiles: tracker.modifiedFiles,
      createdFiles: tracker.createdFiles,
      finishedAt
    });
    progress.pushStep({
      action: `执行失败：${errMsg}`,
      tool: "error",
      phase: "error",
      ok: false,
      detail: errMsg.slice(0, 400)
    });
    try {
      if (wtInfo) err.worktree = wtInfo;
    } catch {}
    throw err;
  } finally {
    if (releaseWriteLock) releaseWriteLock();
  }
}

export function dispatchGenerateBackground(store, bgManager, opts = {}) {
  if (opts.useWorktree === true) {
    const err = new Error("worker_generate 不读写本地文件、也没有 cwd，不支持 useWorktree；文件隔离请使用 worker_execute。");
    err.code = "WORKTREE_UNSUPPORTED";
    throw err;
  }
  const cfg = store.readRawConfig();
  if (cfg.worker?.enabled === false && opts.ignoreMasterSwitch !== true) {
    return buildPausedResult("generate");
  }
  const prompt = String(opts.prompt || "").trim();
  if (!prompt) throw new Error("缺少 prompt 参数");
  if (bgManager.getActiveCount() >= bgManager.maxConcurrent) {
    throw new Error(
      `后台并发任务已达上限 (${bgManager.maxConcurrent})，请先调用 worker_wait 回收已完成任务后再继续派发。`
    );
  }

  const profileName = String(opts.profile || cfg.routing?.defaultProfile || "default").trim();
  const route = cfg.routing?.profiles?.[profileName] || cfg.routing?.profiles?.[cfg.routing?.defaultProfile] || null;
  const profileLabel = store.getProfileLabel ? store.getProfileLabel(profileName, cfg) : (route?.label || profileName);
  const run = store.createRun({
    kind: "generate",
    task: prompt.slice(0, 500),
    profile: profileName,
    profileLabel
  });
  const progress = createProgressWriter(store, {
    runId: run.id,
    kind: "generate",
    status: "running",
    profile: profileName,
    profileLabel,
    taskPreview: prompt.slice(0, 500),
    step: 0,
    maxSteps: 1,
    currentAction: "后台异步生成已派发",
    startedAt: run.startedAt
  });
  progress.pushRun();

  try {
    bgManager.register({
      runId: run.id,
      kind: "generate",
      meta: {
        profile: profileName,
        profileLabel,
        maxSteps: 1,
        startedAt: run.startedAt
      },
      runner: ({ signal }) => generateOnce(store, { ...opts, signal, _preCreatedRun: run })
    });
  } catch (err) {
    const finishedAt = Date.now();
    const errMsg = err?.message || String(err);
    store.updateRun(run.id, { status: "failed", error: errMsg, finishedAt });
    progress.pushRun({ status: "error", currentAction: "后台派发失败", error: errMsg, finishedAt });
    throw err;
  }

  return {
    runId: run.id,
    status: "running",
    background: true,
    profile: profileName,
    profileLabel,
    startedAt: run.startedAt,
    activeBackgroundCount: bgManager.getActiveCount(),
    message: `单轮生成任务已在后台启动 (${run.id})，主脑可立即继续推进其他任务；稍后调用 worker_wait(runIds: ["${run.id}"]) 获取结果。`
  };
}

export async function generateOnce(store, opts = {}) {
  if (opts.useWorktree === true) {
    const err = new Error("worker_generate 不读写本地文件、也没有 cwd，不支持 useWorktree；文件隔离请使用 worker_execute。");
    err.code = "WORKTREE_UNSUPPORTED";
    throw err;
  }
  const cfg = store.readRawConfig();
  if (cfg.worker?.enabled === false && opts.ignoreMasterSwitch !== true) {
    return buildPausedResult("generate");
  }

  const prompt = String(opts.prompt || "").trim();
  if (!prompt) throw new Error("缺少 prompt 参数");

  const profileName = String(opts.profile || cfg.routing?.defaultProfile || "default").trim();
  const route = cfg.routing?.profiles?.[profileName] || cfg.routing?.profiles?.[cfg.routing?.defaultProfile] || null;
  const profileLabel = store.getProfileLabel ? store.getProfileLabel(profileName, cfg) : (route?.label || profileName);
  const candidates = resolveCandidates(store, {
    profile: profileName,
    provider: opts.provider,
    model: opts.model
  });

  const run = opts._preCreatedRun || store.createRun({
    kind: "generate",
    task: prompt.slice(0, 500),
    profile: profileName,
    profileLabel
  });

  const progress = createProgressWriter(store, {
    runId: run.id,
    kind: "generate",
    status: "running",
    profile: profileName,
    profileLabel,
    taskPreview: prompt.slice(0, 500),
    step: 0,
    maxSteps: 1,
    currentAction: "正在调用外部模型生成",
    startedAt: run.startedAt
  });
  progress.pushRun();
  progress.pushStep({ step: 0, action: "单轮生成任务已派发", tool: "dispatch", phase: "start", ok: true });

  const messages = [];
  const sysParts = [];
  if (route?.systemPrompt && String(route.systemPrompt).trim()) {
    sysParts.push(String(route.systemPrompt).trim());
  }
  if (opts.system && String(opts.system).trim()) {
    sysParts.push(String(opts.system).trim());
  }
  if (sysParts.length > 0) {
    messages.push({ role: "system", content: sysParts.join("\n\n") });
  }
  messages.push({ role: "user", content: prompt });

  const started = Date.now();
  const overrideReasoningEffort = normalizeReasoningEffort(opts.reasoningEffort);
  const useProfileEffort = !opts.provider || Boolean(opts.profile);
  const profileReasoningEffort = useProfileEffort ? normalizeReasoningEffort(route?.reasoningEffort) : "";
  const isAborted = err => runAborted(store, run, opts.signal, err);
  const finishAborted = () => {
    const finishedAt = Date.now();
    const result = { status: "aborted", finishedAt, durationMs: finishedAt - started };
    store.updateRun(run.id, result);
    progress.pushRun({ status: "aborted", currentAction: "用户手动终止任务", finishedAt });
    store.clearRunAbortFlag?.(run.id);
    return { runId: run.id, aborted: true, ...result };
  };
  try {
    if (isAborted()) return finishAborted();
    const res = await callWithFallback({
      signal: opts.signal,
      store,
      candidates,
      messages,
      tools: [],
      temperature: opts.temperature,
      maxTokens: opts.maxTokens,
      reasoningEffort: overrideReasoningEffort,
      profileReasoningEffort
    });
    if (isAborted()) return finishAborted();
    const finishedAt = Date.now();
    const latencyMs = finishedAt - started;

    // worker_generate 单轮硬预算校验（maxTurns 规范化为 >= 1，不触发轮数中止）
    const genBudgetOpts = normalizeBudgetParams(opts, cfg.worker || {}, "generate");
    const genCostUsd = computeUsageCostUsd(findProviderById(cfg, res.providerId), res.usage, resolveCnyPerUsd(cfg));
    const genTurns = 1; // 单轮生成的实际轮数固定为 1（不受 opts.maxTurns 影响）
    const genTotalTokens = Number(res.usage?.totalTokens || ((res.usage?.promptTokens || 0) + (res.usage?.completionTokens || 0)) || 0);
    let genBudgetHit = "";
    if (genBudgetOpts.maxTotalTokens > 0 && genTotalTokens >= genBudgetOpts.maxTotalTokens) genBudgetHit = "maxTotalTokens";
    else if (genBudgetOpts.maxCostUsd > 0 && genCostUsd >= genBudgetOpts.maxCostUsd) genBudgetHit = "maxCostUsd";
    if (genBudgetHit) {
      const genBudgetInfo = {
        exhausted: true,
        reason: genBudgetHit,
        turns: genTurns,
        totalTokens: genTotalTokens,
        estCostUsd: Number(genCostUsd.toFixed(6))
      };
      const genSummary = `[BUDGET_EXHAUSTED] 单轮生成已达到硬预算上限（${genBudgetHit}），已中止并停止后续处理。`;
      store.updateRun(run.id, {
        status: "budget_exhausted",
        providerId: res.providerId,
        providerName: res.providerName,
        model: res.model,
        ...(res.reasoningEffort ? { reasoningEffort: res.reasoningEffort } : {}),
        fallbackUsed: res.fallbackUsed,
        attempts: res.attempts,
        steps: genTurns,
        usage: res.usage,
        budget: genBudgetInfo,
        summary: genSummary,
        reasoningContent: res.reasoningContent || "",
        finishedAt,
        durationMs: latencyMs
      });
      progress.pushRun({
        status: "budget_exhausted",
        providerId: res.providerId,
        providerName: res.providerName,
        model: res.model,
        step: genTurns,
        maxSteps: 1,
        currentAction: "硬预算超限中止",
        summary: genSummary,
        finishedAt
      });
      progress.pushStep({
        step: genTurns,
        action: `硬预算超限中止（${genBudgetHit}）`,
        tool: "budget_guard",
        phase: "done",
        ok: false,
        detail: genSummary.slice(0, 400)
      });
      return {
        runId: run.id,
        status: "budget_exhausted",
        budget: genBudgetInfo,
        text: String(res.content || ""),
        reasoningContent: res.reasoningContent || "",
        providerId: res.providerId,
        providerName: res.providerName,
        model: res.model,
        reasoningEffort: res.reasoningEffort || "",
        fallbackUsed: res.fallbackUsed,
        attempts: res.attempts,
        usage: res.usage,
        latencyMs,
        summary: genSummary
      };
    }

    store.updateRun(run.id, {
      status: "completed",
      providerId: res.providerId,
      providerName: res.providerName,
      model: res.model,
      ...(res.reasoningEffort ? { reasoningEffort: res.reasoningEffort } : {}),
      fallbackUsed: res.fallbackUsed,
      attempts: res.attempts,
      steps: 1,
      usage: res.usage,
      summary: res.content,
      reasoningContent: res.reasoningContent || "",
      finishedAt,
      durationMs: latencyMs
    });

    const finalText = String(res.content || "");
    progress.pushRun({
      status: "completed",
      providerId: res.providerId,
      providerName: res.providerName,
      model: res.model,
      step: 1,
      maxSteps: 1,
      currentAction: "生成完成",
      summary: finalText.slice(0, 4000),
      finishedAt
    });
    progress.pushStep({
      step: 1,
      action: "生成完成",
      tool: "generate",
      phase: "done",
      ok: true,
      detail: summarizeToolResult(finalText).slice(0, 400)
    });

    return {
      runId: run.id,
      text: res.content,
      reasoningContent: res.reasoningContent || "",
      providerId: res.providerId,
      providerName: res.providerName,
      model: res.model,
      reasoningEffort: res.reasoningEffort || "",
      fallbackUsed: res.fallbackUsed,
      attempts: res.attempts,
      usage: res.usage,
      latencyMs
    };
  } catch (err) {
    if (isAborted(err)) return finishAborted();
    const finishedAt = Date.now();
    const errMsg = err?.message || String(err);
    store.updateRun(run.id, {
      status: "failed",
      error: errMsg,
      finishedAt,
      durationMs: finishedAt - started
    });
    progress.pushRun({
      status: "error",
      currentAction: "生成中断",
      summary: "",
      error: errMsg,
      finishedAt
    });
    progress.pushStep({
      step: 0,
      action: `生成失败：${errMsg}`,
      tool: "error",
      phase: "error",
      ok: false,
      detail: errMsg.slice(0, 400)
    });
    throw err;
  }
}
