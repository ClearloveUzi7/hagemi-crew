#!/usr/bin/env node
// vendor/external-orchestrator/hooks/read-dedup-guard.mjs
// 三维读去重 + 文件变更自动放行 + compact 重置 + 连续 deny 3 次放行 + 编辑完成解锁。
//   PreToolUse(read_file)  : 同 Path + StartLine/EndLine + ByteOffset 且文件未变 → deny（防重复读）
//   PostToolUse(edit_*)    : 清除该路径的已读记录（编辑失败/成功都解锁，避免误拦重读）
// 逃生门：<DATA_DIR>/read-guard.pause 存在，或 HAGEMI_READ_GUARD=off → 立即放行；observe 模式只记录不拦截。
// [Assumed] contextTokens / conversationId / PostToolUse payload 字段待真实宿主探针校准。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const READ_TOOLS = new Set(["read_file", "view_file"]);
const EDIT_TOOLS = new Set([
  "edit_file",
  "write_file",
  "write_to_file",
  "multi_edit",
  "multi_edit_file",
  "multi_replace_file_content",
  "replace_file_content",
  "create_file",
]);
const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|ico|avif)$/i;
const COMPACT_DROP_TOKENS = 20_000;
const MAX_DENIES = 3;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_SESSIONS = 20;

export function resolveReadGuardConfig(env = process.env) {
  const dataDir = env.STITUO_DATA_DIR
    || env.EXTERNAL_ORCHESTRATOR_DATA_DIR
    || path.join(os.homedir(), ".gemini", "stitu-o-studio");
  const mode = String(env.HAGEMI_READ_GUARD || "").toLowerCase();
  return {
    dataDir,
    stateFile: path.join(dataDir, "read-dedup-state.json"),
    pauseFile: path.join(dataDir, "read-guard.pause"),
    disabled: mode === "off" || String(env.EXTERNAL_ORCHESTRATOR_READ_GUARD || "").toLowerCase() === "off",
    observe: mode === "observe",
  };
}

export function pickToolCall(payload) {
  if (!payload || typeof payload !== "object") return { toolName: "", args: {} };
  const tc = payload.toolCall ?? payload.tool_call;
  const toolName = String(tc?.name ?? payload.toolName ?? payload.tool_name ?? payload.name ?? payload.tool ?? "");
  const rawArgs = (tc && tc.args && typeof tc.args === "object" ? tc.args : null)
    || payload.toolInput || payload.tool_input || payload.args || payload.input || {};
  return { toolName, args: rawArgs && typeof rawArgs === "object" ? rawArgs : {} };
}

export function resolveReadPath(args, cwd) {
  const raw = args?.Path ?? args?.path ?? args?.file_path ?? args?.FilePath ?? args?.filePath
    ?? args?.AbsolutePath ?? args?.absolutePath ?? args?.absolute_path
    ?? args?.TargetFile ?? args?.targetFile ?? args?.target_file;
  if (typeof raw !== "string" || !raw.trim()) return "";
  return path.resolve(cwd || process.cwd(), raw.trim());
}

export function normalizePathKey(absPath, platform = process.platform) {
  const s = String(absPath || "");
  return platform === "win32" ? s.toLowerCase() : s;
}

export function buildReadRangeKey(args = {}) {
  const start = args.StartLine ?? args.startLine ?? args.start_line ?? "all";
  const end = args.EndLine ?? args.endLine ?? args.end_line ?? "all";
  const offset = args.ByteOffset ?? args.byteOffset ?? args.byte_offset ?? 0;
  return `${start}-${end}-${offset}`;
}

export function buildReadKey(absPath, args = {}) {
  return `${normalizePathKey(absPath)}|${buildReadRangeKey(args)}`;
}

/** Windows 下 ino 可能为 0：用 size:mtimeMs；图片再加内容 sha1 前 12 位防同尺寸同毫秒改写。 */
export function fileFingerprint(absPath) {
  try {
    const st = fs.statSync(absPath);
    let fp = `${st.size}:${Math.floor(st.mtimeMs)}`;
    if (IMAGE_EXT_RE.test(absPath) && st.isFile() && st.size <= 5 * 1024 * 1024) {
      try {
        const hash = createHash("sha1").update(fs.readFileSync(absPath)).digest("hex").slice(0, 12);
        fp += `:${hash}`;
      } catch { /* 图片哈希失败时退回 size:mtimeMs */ }
    }
    return fp;
  } catch {
    return "missing";
  }
}

export function loadReadState(stateFile) {
  try {
    const parsed = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    if (parsed && typeof parsed === "object" && parsed.sessions && typeof parsed.sessions === "object") return parsed;
  } catch { /* 首次运行或状态损坏 */ }
  return { sessions: {} };
}

export function saveReadState(stateFile, state) {
  let tmp = "";
  try {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    tmp = `${stateFile}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmp, stateFile);
  } catch {
    if (tmp) {
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    }
  }
}

export function pruneReadState(state, now = Date.now()) {
  const sessions = state?.sessions && typeof state.sessions === "object" ? state.sessions : {};
  for (const [id, sess] of Object.entries(sessions)) {
    if (!sess || typeof sess !== "object" || now - Number(sess.updatedAt || 0) > SESSION_TTL_MS) delete sessions[id];
  }
  const ids = Object.keys(sessions);
  if (ids.length > MAX_SESSIONS) {
    ids.sort((a, b) => Number(sessions[a]?.updatedAt || 0) - Number(sessions[b]?.updatedAt || 0));
    for (const id of ids.slice(0, ids.length - MAX_SESSIONS)) delete sessions[id];
  }
  state.sessions = sessions;
  return state;
}

/**
 * 核心判定：prev 为空、compact 近似、文件指纹变化、连续 deny 达到上限都放行；
 * 否则返回 deny 并累计 denies。会直接更新 sess.reads[key]。
 */
export function inspectReadGate({ args = {}, prev, sess, tokens = 0, absPath, fp, now = Date.now() } = {}) {
  const key = buildReadKey(absPath, args);
  const fingerprint = fp || fileFingerprint(absPath);
  const writeEntry = (entry) => {
    if (sess && typeof sess === "object") {
      if (!sess.reads || typeof sess.reads !== "object") sess.reads = {};
      sess.reads[key] = entry;
    }
  };
  const dropEntry = () => {
    if (sess && sess.reads) delete sess.reads[key];
  };

  if (!prev) {
    writeEntry({ fp: fingerprint, tokens, denies: 0, lastAt: now });
    return { key, decision: "allow", fp: fingerprint };
  }

  // compact 近似检测（真实字段待实测）：token 显著回落后清掉本 key
  const compacted = tokens > 0 && Number(prev.tokens || 0) > 0 && tokens + COMPACT_DROP_TOKENS < Number(prev.tokens);
  if (compacted) {
    dropEntry();
    return { key, decision: "allow", fp: fingerprint };
  }

  // 文件被编辑/替换：指纹变化直接放行并重置计数
  if (prev.fp && prev.fp !== fingerprint) {
    writeEntry({ fp: fingerprint, tokens, denies: 0, lastAt: now });
    return { key, decision: "allow", fp: fingerprint };
  }

  // 连续 deny 达到上限后自动放行并重置计数，防模型死循环重试
  if (Number(prev.denies || 0) >= MAX_DENIES) {
    dropEntry();
    return { key, decision: "allow", fp: fingerprint };
  }

  const denies = Number(prev.denies || 0) + 1;
  writeEntry({ ...prev, fp: fingerprint, tokens: tokens || prev.tokens, denies, lastAt: now });
  return { key, decision: "deny", fp: fingerprint, denies };
}

function unlockPath(stateFile, convId, absPath, now) {
  const state = loadReadState(stateFile);
  const sess = state.sessions[convId];
  if (!sess || !sess.reads) return;
  const prefix = `${normalizePathKey(absPath)}|`;
  let changed = false;
  for (const key of Object.keys(sess.reads)) {
    const cmp = process.platform === "win32" ? key.toLowerCase() : key;
    if (cmp.startsWith(prefix)) {
      delete sess.reads[key];
      changed = true;
    }
  }
  if (changed) {
    sess.updatedAt = now;
    pruneReadState(state, now);
    saveReadState(stateFile, state);
  }
}

export function processReadGuard(raw, { env = process.env, now = Date.now(), isPost = false, cwd } = {}) {
  const text = String(raw || "").trim();
  if (!text) return {};
  let payload;
  try { payload = JSON.parse(text); } catch { return {}; }

  const cfg = resolveReadGuardConfig(env);
  if (cfg.disabled) return {};

  const { toolName, args } = pickToolCall(payload);
  const convId = String(payload.conversationId || payload.sessionId || "global");
  const post = Boolean(isPost || payload.event === "PostToolUse" || payload.hookEventName === "PostToolUse");
  const effectiveCwd = (typeof cwd === "string" && cwd.trim())
    ? cwd
    : (payload.cwd || payload.workingDirectory || payload.working_directory || payload.projectPath || payload.project_path || undefined);

  if (post) {
    if (!EDIT_TOOLS.has(toolName)) return {};
    const absPath = resolveReadPath(args, effectiveCwd);
    if (!absPath) return {};
    unlockPath(cfg.stateFile, convId, absPath, now);
    return {};
  }

  if (!READ_TOOLS.has(toolName)) return {};
  if (fs.existsSync(cfg.pauseFile)) return {};
  const absPath = resolveReadPath(args, effectiveCwd);
  if (!absPath) return {};

  const fp = fileFingerprint(absPath);
  if (fp === "missing") return {}; // 文件不存在时交给宿主正常报错，不在这里拦截

  const rawTokens = Number(payload.contextTokens ?? payload.estimatedContextTokens ?? payload.tokens ?? 0);
  const tokens = Number.isFinite(rawTokens) && rawTokens > 0 ? rawTokens : 0;

  const state = loadReadState(cfg.stateFile);
  pruneReadState(state, now);
  const sess = state.sessions[convId] || { reads: {}, lastTokens: 0, updatedAt: now };
  if (!sess.reads || typeof sess.reads !== "object") sess.reads = {};

  // compact 近似：整会话 token 显著回落时清空全部 reads
  const lastTokens = Number(sess.lastTokens || 0);
  if (tokens > 0 && lastTokens > 0 && tokens + COMPACT_DROP_TOKENS < lastTokens) sess.reads = {};
  if (tokens > 0) sess.lastTokens = tokens;
  sess.updatedAt = now;

  const key = buildReadKey(absPath, args);
  const gate = inspectReadGate({ args, prev: sess.reads[key], sess, tokens, absPath, fp, now });
  state.sessions[convId] = sess;
  pruneReadState(state, now);
  saveReadState(cfg.stateFile, state);

  if (gate.decision === "deny" && !cfg.observe) {
    return {
      decision: "deny",
      reason: `[读去重守卫] 同一文件同一范围已读取且文件未变更（${path.basename(absPath)} ${buildReadRangeKey(args)}）。` +
        `请直接复用已读内容，勿重复读取；文件被修改、compact、连续 3 次 deny 或编辑完成后会自动放行。` +
        `（暂停：创建 ${cfg.pauseFile} 或设置 HAGEMI_READ_GUARD=off）`,
    };
  }
  return {};
}

function readStdin(timeoutMs = 4000) {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve("");
    let data = "";
    let done = false;
    const onData = (chunk) => { data += chunk; };
    const onEnd = () => finish(false);
    const onError = () => finish(false);
    const finish = (timedOut) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      process.stdin.off("data", onData);
      process.stdin.off("end", onEnd);
      process.stdin.off("error", onError);
      try { process.stdin.pause(); } catch { /* ignore */ }
      try { process.stdin.unref?.(); } catch { /* ignore */ }
      if (timedOut) {
        process.stdin.once("error", () => {});
        try { process.stdin.destroy(); } catch { /* ignore */ }
      }
      resolve(data);
    };
    const timer = setTimeout(() => finish(true), timeoutMs);
    if (typeof timer.unref === "function") timer.unref();
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", onData);
    process.stdin.on("end", onEnd);
    process.stdin.on("error", onError);
  });
}

async function main() {
  try {
    const raw = await readStdin();
    const isPost = process.argv.includes("--post");
    process.stdout.write(JSON.stringify(processReadGuard(raw, { isPost })));
  } catch {
    process.stdout.write("{}");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
