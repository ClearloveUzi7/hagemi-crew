import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { redactSecrets } from "./redact.mjs";

/**
 * P2-4a 证据链：执行器 verify gate 落盘的防伪造证据。
 * 设计见 docs/p2-3-p2-4-interface-review-2026-12-21.md §B。
 */

export const EVIDENCE_SCHEMA = "hagemi.evidence/v1";
export const EVIDENCE_LOG_SCHEMA = "hagemi.evidence.log/v1";
export const EVIDENCE_LOG_MAX_BYTES = 8 * 1024 * 1024;
export const MAX_EVIDENCE_PER_RUN = 16;
export const EVIDENCE_LOG_TRUNCATED_MARKER = "\n…[evidence log truncated]…\n";

export function emptyEvidenceSummary() {
  return { total: 0, passed: 0, failed: 0, ok: null, verifiedAt: null };
}

export function sanitizeRunId(runId) {
  const raw = String(runId ?? "").trim();
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!cleaned || cleaned === "." || cleaned === "..") return "_";
  return cleaned;
}

function comparablePath(p) {
  const resolved = path.resolve(String(p ?? ""));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isStrictlyInside(parent, child) {
  const rel = path.relative(comparablePath(parent), comparablePath(child));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

export function evidenceDir(dataDir, runId) {
  return path.join(path.resolve(String(dataDir || ".")), "run-logs", "evidence", sanitizeRunId(runId));
}

function hasSymlinkBetween(rootDir, targetPath) {
  const rel = path.relative(path.resolve(rootDir), path.resolve(targetPath));
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return false;
  const parts = rel.split(path.sep).filter(Boolean);
  let cur = path.resolve(rootDir);
  for (const part of parts) {
    cur = path.join(cur, part);
    try {
      if (fs.lstatSync(cur).isSymbolicLink()) return true;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * 解析并校验证据日志路径：必须位于 <dataDir>/run-logs/evidence/<runId>/ 内，
 * 且内部目录与文件都不能是 symlink/junction（兼容 Windows 短路径/映射盘）。
 */
export function resolveEvidenceLogPath(dataDir, runId, file) {
  if (!dataDir || typeof file !== "string" || !file.trim()) {
    return { ok: false, code: "EVIDENCE_PATH_OUTSIDE" };
  }
  const dataRoot = path.resolve(String(dataDir || "."));
  const dir = evidenceDir(dataDir, runId);
  const candidate = path.isAbsolute(file) ? path.resolve(file) : path.resolve(dir, file);
  const lexicallyInside = isStrictlyInside(dir, candidate);
  let st;
  try {
    st = fs.lstatSync(candidate);
  } catch {
    return { ok: false, code: lexicallyInside ? "EVIDENCE_LOG_MISSING" : "EVIDENCE_PATH_OUTSIDE" };
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    return { ok: false, code: "EVIDENCE_PATH_OUTSIDE" };
  }
  if (hasSymlinkBetween(dataRoot, candidate)) {
    return { ok: false, code: "EVIDENCE_PATH_OUTSIDE" };
  }
  let realDataDir;
  let realDir;
  let realFile;
  try {
    realDataDir = fs.realpathSync(dataRoot);
    realDir = fs.realpathSync(dir);
    realFile = fs.realpathSync(candidate);
  } catch {
    return { ok: false, code: "EVIDENCE_PATH_OUTSIDE" };
  }
  if (!isStrictlyInside(realDataDir, realDir) || !isStrictlyInside(realDir, realFile)) {
    return { ok: false, code: "EVIDENCE_PATH_OUTSIDE" };
  }
  if (!lexicallyInside) {
    const expectedRealDir = path.join(realDataDir, "run-logs", "evidence", sanitizeRunId(runId));
    if (comparablePath(realDir) !== comparablePath(expectedRealDir)) {
      return { ok: false, code: "EVIDENCE_PATH_OUTSIDE" };
    }
  }
  return { ok: true, logPath: candidate, size: st.size };
}

/**
 * 防伪造校验：路径边界 → 存在性 → 大小 → sha256 → 首行 header 归属 → ok 重算。
 * 返回的 ok 表示“证据条目可信且自洽”，recomputedOk 才是自检本身的通过结果。
 */
export function verifyEvidenceEntry(dataDir, runId, ev) {
  if (!ev || typeof ev !== "object") {
    return { ok: false, code: "EVIDENCE_INVALID" };
  }
  const resolved = resolveEvidenceLogPath(dataDir, runId, ev.logPath);
  if (!resolved.ok) {
    return { ok: false, code: resolved.code };
  }
  const recomputedOk = Number.isInteger(ev.exitCode) && ev.exitCode === 0 && !ev.timedOut;
  const declaredBytes = Number(ev.logBytes);
  if (!Number.isFinite(declaredBytes) || declaredBytes !== resolved.size) {
    return { ok: false, code: "EVIDENCE_SIZE_MISMATCH", recomputedOk };
  }
  let rawBuf;
  let actualHash = "";
  try {
    rawBuf = fs.readFileSync(resolved.logPath);
    actualHash = crypto.createHash("sha256").update(rawBuf).digest("hex");
  } catch {
    return { ok: false, code: "EVIDENCE_LOG_MISSING", recomputedOk };
  }
  const declaredHash = String(ev.outputSha256 || "").toLowerCase();
  if (!declaredHash || actualHash !== declaredHash) {
    return { ok: false, code: "EVIDENCE_HASH_MISMATCH", recomputedOk };
  }
  const nlIdx = rawBuf.indexOf(0x0a);
  const firstLine = (nlIdx >= 0 ? rawBuf.subarray(0, nlIdx) : rawBuf).toString("utf8").trim();
  let header = null;
  try {
    header = firstLine ? JSON.parse(firstLine) : null;
  } catch {
    header = null;
  }
  if (!header || typeof header !== "object" || Array.isArray(header)) {
    return { ok: false, code: "EVIDENCE_HEADER_INVALID", recomputedOk };
  }
  if (header.schema !== EVIDENCE_LOG_SCHEMA) {
    return { ok: false, code: "EVIDENCE_HEADER_MISMATCH", recomputedOk };
  }
  const expectedRunId = String(runId ?? "").trim();
  const headerRunId = typeof header.runId === "string" ? header.runId.trim() : "";
  if (!headerRunId || (headerRunId !== expectedRunId && sanitizeRunId(headerRunId) !== sanitizeRunId(expectedRunId))) {
    return { ok: false, code: "EVIDENCE_HEADER_MISMATCH", recomputedOk };
  }
  if (header.kind !== undefined && header.kind !== null && typeof ev.kind === "string" && ev.kind && String(header.kind) !== ev.kind) {
    return { ok: false, code: "EVIDENCE_HEADER_MISMATCH", recomputedOk };
  }
  if (header.round !== undefined && header.round !== null && ev.round !== undefined && ev.round !== null && Number(header.round) !== Number(ev.round)) {
    return { ok: false, code: "EVIDENCE_HEADER_MISMATCH", recomputedOk };
  }
  if (typeof header.command === "string" && typeof ev.command === "string" && ev.command && header.command !== ev.command) {
    return { ok: false, code: "EVIDENCE_HEADER_MISMATCH", recomputedOk };
  }
  if (header.id !== undefined && header.id !== null && typeof ev.id === "string" && ev.id && String(header.id) !== ev.id) {
    return { ok: false, code: "EVIDENCE_HEADER_MISMATCH", recomputedOk };
  }
  if (header.sha256 !== undefined && header.sha256 !== null && String(header.sha256).toLowerCase() !== actualHash) {
    return { ok: false, code: "EVIDENCE_HEADER_MISMATCH", recomputedOk };
  }
  if (ev.ok !== recomputedOk) {
    return { ok: false, code: "EVIDENCE_OK_TAMPERED", recomputedOk };
  }
  return { ok: true, recomputedOk };
}

/**
 * 汇总证据。传入 { dataDir, runId } 时会先逐条 verifyEvidenceEntry；
 * 否则按 exitCode/timedOut 重算（不单独信任 ok 字段）。
 */
export function summarizeEvidence(evidence, opts = {}) {
  const list = Array.isArray(evidence) ? evidence.filter((item) => item && typeof item === "object") : [];
  const verifyMode = Boolean(opts && opts.dataDir && opts.runId);
  let passed = 0;
  let failed = 0;
  let verifiedAt = null;
  for (const ev of list) {
    let entryOk;
    if (verifyMode) {
      const check = verifyEvidenceEntry(opts.dataDir, opts.runId, ev);
      entryOk = check.ok ? Boolean(check.recomputedOk) : false;
    } else {
      entryOk = ev.ok === true && Number.isInteger(ev.exitCode) && ev.exitCode === 0 && !ev.timedOut;
    }
    if (entryOk) passed += 1;
    else failed += 1;
    const t = Number(ev.verifiedAt ?? ev.finishedAt ?? 0);
    if (Number.isFinite(t) && t > 0 && (verifiedAt === null || t > verifiedAt)) {
      verifiedAt = t;
    }
  }
  const total = list.length;
  return {
    total,
    passed,
    failed,
    ok: total === 0 ? null : failed === 0,
    verifiedAt: total === 0 ? null : verifiedAt,
    ...(opts && opts.truncated ? { truncated: true } : {})
  };
}

const HEX64_RE = /^[0-9a-fA-F]{64}$/;

/** 只保留白名单字段，过滤模型/外部注入的脏字段。 */
export function normalizeEvidenceEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const str = (v) => (typeof v === "string" ? v : null);
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const int = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : null);
  const command = str(raw.command) ?? "";
  const sha = HEX64_RE.test(String(raw.outputSha256 || "")) ? String(raw.outputSha256).toLowerCase() : "";
  const out = {
    id: str(raw.id) ?? "",
    kind: str(raw.kind) || "verify",
    round: int(raw.round) ?? 0,
    command,
    cwd: str(raw.cwd) ?? "",
    exitCode: int(raw.exitCode) ?? -1,
    timedOut: Boolean(raw.timedOut),
    ok: raw.ok === true,
    startedAt: num(raw.startedAt) ?? 0,
    finishedAt: num(raw.finishedAt) ?? 0,
    durationMs: num(raw.durationMs) ?? 0,
    logPath: str(raw.logPath) ?? "",
    logBytes: num(raw.logBytes) ?? 0,
    logTruncated: Boolean(raw.logTruncated),
    outputSha256: sha,
    redacted: raw.redacted === true,
    verifiedAt: num(raw.verifiedAt) ?? 0
  };
  const originalCommand = str(raw.originalCommand);
  if (originalCommand && originalCommand !== command) {
    out.originalCommand = originalCommand;
  }
  return out;
}

export function buildEvidenceId(round, outputSha256) {
  const r = Number.isFinite(Number(round)) ? Math.trunc(Number(round)) : 0;
  return `ev_${r}_${String(outputSha256 || "").slice(0, 8).toLowerCase()}`;
}

/** worker_wait 精简证据：只保留引用与结果所需的 6 个字段。 */
export function toCompactEvidence(ev) {
  if (!ev || typeof ev !== "object") return null;
  return {
    id: typeof ev.id === "string" ? ev.id : "",
    ok: ev.ok === true,
    exitCode: Number.isFinite(Number(ev.exitCode)) ? Number(ev.exitCode) : -1,
    command: typeof ev.command === "string" ? ev.command : "",
    outputSha256: typeof ev.outputSha256 === "string" ? ev.outputSha256 : "",
    logPath: typeof ev.logPath === "string" ? ev.logPath : ""
  };
}

/** 截断到 UTF-8 字符边界，避免把多字节字符切半。 */
function trimUtf8Tail(buf) {
  if (!buf || buf.length === 0) return buf;
  const end = buf.length;
  let i = end - 1;
  let cont = 0;
  while (i >= 0 && cont < 3 && (buf[i] & 0xc0) === 0x80) {
    i -= 1;
    cont += 1;
  }
  if (i < 0) return buf.subarray(0, 0);
  const lead = buf[i];
  let need = 1;
  if (lead >= 0xf0) need = 4;
  else if (lead >= 0xe0) need = 3;
  else if (lead >= 0xc0) need = 2;
  if (end - i >= need) return buf;
  return buf.subarray(0, i);
}

/**
 * 流式证据日志写入器。
 * - 格式：header JSON 行 + "=== stdout ===\n" + 脱敏 stdout + "=== stderr ===\n" + 脱敏 stderr
 * - stdout 按行缓冲、即时落盘；stderr 在内存中最多缓存 maxBytes，结束时写入（保证两段顺序确定）
 * - 超过 maxBytes 截断并写固定标记，哈希覆盖实际写入字节
 */
export function createEvidenceLogWriter({ filePath, header = null, maxBytes = EVIDENCE_LOG_MAX_BYTES } = {}) {
  if (!filePath || typeof filePath !== "string") {
    throw new Error("evidence log filePath is required");
  }
  const target = path.resolve(filePath);
  const limit = Math.max(64, Number(maxBytes) || EVIDENCE_LOG_MAX_BYTES);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const fd = fs.openSync(target, "w");
  const hash = crypto.createHash("sha256");
  let bytes = 0;
  let truncated = false;
  let finished = false;
  let result = null;
  let lastByte = -1;

  const writePart = (buf) => {
    if (!buf || buf.length === 0) return;
    fs.writeSync(fd, buf);
    hash.update(buf);
    bytes += buf.length;
    lastByte = buf[buf.length - 1];
  };

  const writeRaw = (input) => {
    if (truncated) return;
    const b = Buffer.isBuffer(input) ? input : Buffer.from(String(input ?? ""), "utf8");
    if (b.length === 0) return;
    if (bytes + b.length > limit) {
      const room = Math.max(0, limit - bytes);
      if (room > 0) writePart(trimUtf8Tail(b.subarray(0, room)));
      truncated = true;
      writePart(Buffer.from(EVIDENCE_LOG_TRUNCATED_MARKER, "utf8"));
      return;
    }
    writePart(b);
  };

  const consumeLines = (pending, chunk, sink, flushLimit = 0) => {
    const merged = pending && pending.length ? Buffer.concat([pending, chunk]) : chunk;
    let start = 0;
    let idx;
    while ((idx = merged.indexOf(0x0a, start)) !== -1) {
      const lineBuf = merged.subarray(start, idx + 1);
      sink(Buffer.from(redactSecrets(lineBuf.toString("utf8")), "utf8"));
      if (truncated) return Buffer.alloc(0);
      start = idx + 1;
    }
    let rest = merged.subarray(start);
    while (flushLimit > 0 && rest.length > flushLimit && !truncated) {
      const sliceLen = Math.min(rest.length, flushLimit + 512);
      const safe = trimUtf8Tail(rest.subarray(0, sliceLen));
      if (safe.length === 0) break;
      sink(Buffer.from(redactSecrets(safe.toString("utf8")), "utf8"));
      if (truncated) return Buffer.alloc(0);
      rest = rest.subarray(safe.length);
    }
    return rest;
  };

  try {
    if (header !== null && header !== undefined) {
      const headerText = typeof header === "string"
        ? (header.endsWith("\n") ? header : `${header}\n`)
        : `${JSON.stringify(header)}\n`;
      const redactedHeader = redactSecrets(headerText);
      const finalHeader = redactedHeader.endsWith("\n") ? redactedHeader : `${redactedHeader}\n`;
      writePart(Buffer.from(finalHeader, "utf8"));
    }
    writeRaw("=== stdout ===\n");
  } catch (err) {
    try { fs.closeSync(fd); } catch { /* ignore */ }
    throw err;
  }

  let stdoutPending = Buffer.alloc(0);
  const stderrChunks = [];
  let stderrBytes = 0;
  let stderrOverflow = false;

  return {
    path: target,
    push(stream, chunk) {
      if (finished || truncated) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk ?? ""), "utf8");
      if (buf.length === 0) return;
      if (stream === "stderr") {
        if (stderrOverflow) return;
        const room = Math.max(0, limit - stderrBytes);
        if (room <= 0) {
          stderrOverflow = true;
          return;
        }
        const take = buf.length > room ? trimUtf8Tail(buf.subarray(0, room)) : buf;
        if (take.length > 0) {
          stderrChunks.push(take);
          stderrBytes += take.length;
        }
        if (buf.length > room) stderrOverflow = true;
        return;
      }
      stdoutPending = consumeLines(stdoutPending, buf, writeRaw, Math.max(64, limit - bytes));
    },
    finish() {
      if (finished && result) return result;
      finished = true;
      try {
        if (stdoutPending.length > 0) {
          writeRaw(Buffer.from(redactSecrets(stdoutPending.toString("utf8")), "utf8"));
          stdoutPending = Buffer.alloc(0);
        }
        if (!truncated && bytes > 0 && lastByte !== 0x0a) {
          writeRaw("\n");
        }
        writeRaw("=== stderr ===\n");
        if (!truncated && stderrBytes > 0) {
          let pending = Buffer.alloc(0);
          for (const chunk of stderrChunks) {
            pending = consumeLines(pending, chunk, writeRaw);
            if (truncated) break;
          }
          if (!truncated && pending.length > 0) {
            writeRaw(Buffer.from(redactSecrets(pending.toString("utf8")), "utf8"));
          }
        }
        if (!truncated && stderrOverflow) {
          truncated = true;
          writePart(Buffer.from(EVIDENCE_LOG_TRUNCATED_MARKER, "utf8"));
        }
      } finally {
        try { fs.closeSync(fd); } catch { /* ignore */ }
      }
      result = { path: target, bytes, truncated, sha256: hash.digest("hex") };
      return result;
    }
  };
}

/** 兜底写入：execRunCommand 抛错/日志器初始化失败时仍尽力生成可校验日志。 */
export function writeSyntheticEvidenceLog({
  filePath,
  header = null,
  stdout = "",
  stderr = "",
  maxBytes = EVIDENCE_LOG_MAX_BYTES
} = {}) {
  const writer = createEvidenceLogWriter({ filePath, header, maxBytes });
  try {
    if (stdout) writer.push("stdout", Buffer.from(String(stdout), "utf8"));
    if (stderr) writer.push("stderr", Buffer.from(String(stderr), "utf8"));
  } catch {
    /* 继续 finish，返回已写入部分 */
  }
  return writer.finish();
}
