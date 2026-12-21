// vendor/external-orchestrator/lib/json-crusher.mjs
// 可逆（需保留原文）JSON / JSONL 结构化压缩器（P2-2）。
// 已接入 compact-return.mjs（仅在完整原文落盘后触发）；注意 JSONL 的 rawSha256 基于 JSON.stringify(rows) 计算。
import crypto from "node:crypto";

const POSITIVE_KEY_RE = /^(ok|success|passed)$/i;
const NEGATIVE_KEY_RE = /^(error|err|errors|exception|failed|fatal|timeout|failure)$/i;
const STATUS_KEY_RE = /^(status|code)$/i;
const ANOMALY_KEY_RE = /^(error|err|errors|exception|failed|fatal|timeout|failure|status|code|ok|success|passed)$/i;
const ERROR_TEXT_RE = /^(error|err|fail|failed|failure|fatal|timeout|denied|blocked|crash|exception|ENOENT|EACCES)/i;
const DEFAULT_MAX_SAMPLE_BYTES = 500;
const DEFAULT_MAX_ITEM_BYTES = 600;
const MAX_ANOMALY_DEPTH = 4;

function byteLength(text) {
  return Buffer.byteLength(String(text ?? ""), "utf8");
}

/** 按 UTF-8 字节安全截断，不会切坏多字节字符；截断时在预算内补省略号。 */
export function truncateUtf8(text, maxBytes, suffix = "…") {
  const str = String(text ?? "");
  const limit = Math.max(0, Number(maxBytes) || 0);
  if (byteLength(str) <= limit) return str;
  const suffixBytes = byteLength(suffix);
  if (limit <= suffixBytes) return "";
  const budget = limit - suffixBytes;
  let used = 0;
  let out = "";
  for (const ch of str) {
    const b = byteLength(ch);
    if (used + b > budget) break;
    out += ch;
    used += b;
  }
  return out + suffix;
}

function tryJson(value) {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? "null" : text;
  } catch {
    return null;
  }
}

function safeJson(value) {
  return tryJson(value) ?? '"[unserializable]"';
}

export function isAnomalyValue(v, key) {
  if (v == null) return false;
  if (key && POSITIVE_KEY_RE.test(key)) {
    if (typeof v === "boolean") return v === false;
    if (typeof v === "string") return v.trim().toLowerCase() === "false";
    return false;
  }
  if (key && NEGATIVE_KEY_RE.test(key)) {
    if (typeof v === "boolean") return v === true;
    if (typeof v === "number") return Number.isFinite(v) && v !== 0;
    if (typeof v === "string") {
      const s = v.trim().toLowerCase();
      return s !== "" && s !== "0" && s !== "none" && s !== "false";
    }
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === "object") return Object.keys(v).length > 0;
    return false;
  }
  if (key && STATUS_KEY_RE.test(key)) {
    if (typeof v === "number") return Number.isFinite(v) && v >= 400;
    if (typeof v === "string") {
      const s = v.trim();
      return ERROR_TEXT_RE.test(s) || (/^\d+$/.test(s) && Number(s) >= 400);
    }
    return false;
  }
  if (typeof v === "boolean") return v === false;
  if (typeof v === "number") return Number.isFinite(v) && v >= 400;
  if (typeof v === "string") return ERROR_TEXT_RE.test(v.trim());
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === "object") return Object.keys(v).length > 0;
  return false;
}

/**
 * 查找第一个异常键路径；健康值（status:"ok"、code:200、ok:true、errors:[]、error:{}）不算异常。
 * 返回 { path, value } 或 null。
 */
export function findAnomaly(value, depth = 0, prefix = "") {
  if (depth > MAX_ANOMALY_DEPTH || value == null) return null;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = findAnomaly(value[i], depth + 1, prefix ? `${prefix}[${i}]` : `[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      const path = prefix ? `${prefix}.${k}` : k;
      if (ANOMALY_KEY_RE.test(k) && isAnomalyValue(v, k)) return { path, value: v };
      const hit = findAnomaly(v, depth + 1, path);
      if (hit) return hit;
    }
  }
  return null;
}

export function hasAnomaly(value, depth = 0) {
  return Boolean(findAnomaly(value, depth));
}

function clampInt(n, fallback, min = 0) {
  const num = Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.floor(num));
}

function boundItem(item, maxItemBytes) {
  const raw = tryJson(item);
  if (raw === null) {
    return { __truncated: true, preview: "[unserializable]" };
  }
  if (byteLength(raw) <= maxItemBytes) return item;
  const previewBudget = Math.max(16, maxItemBytes - 32);
  return { __truncated: true, preview: truncateUtf8(raw, previewBudget) };
}

function summarizeAnomaly(item, anomaly, maxSampleBytes) {
  const detail = anomaly ? `${anomaly.path}=${safeJson(anomaly.value)}` : "";
  const body = safeJson(item);
  const combined = detail && body !== "null" ? `[${detail}] ${body}` : body;
  return truncateUtf8(combined, maxSampleBytes);
}

function collectAnomalies(items, { maxAnomalies, maxSampleBytes }) {
  const out = [];
  if (maxAnomalies <= 0) return out;
  for (let i = 0; i < items.length && out.length < maxAnomalies; i++) {
    const anomaly = findAnomaly(items[i]);
    if (!anomaly) continue;
    out.push({ index: i, path: anomaly.path, sample: summarizeAnomaly(items[i], anomaly, maxSampleBytes) });
  }
  return out;
}

export function crushJsonArray(items, opts = {}) {
  if (!Array.isArray(items)) return null;
  const headCount = clampInt(opts.head, 3);
  const tailCount = clampInt(opts.tail, 2);
  const maxAnomalies = clampInt(opts.maxAnomalies, 10);
  const maxBytes = clampInt(opts.maxBytes, 8000, 1);
  const maxSampleBytes = clampInt(opts.maxSampleBytes, DEFAULT_MAX_SAMPLE_BYTES, 1);
  const maxItemBytes = clampInt(opts.maxItemBytes, DEFAULT_MAX_ITEM_BYTES, 32);

  const total = items.length;
  let rawText;
  try {
    rawText = JSON.stringify(items);
  } catch {
    return null;
  }
  if (typeof rawText !== "string") return null;
  const rawBytes = byteLength(rawText);

  if (total <= headCount + tailCount + 2) {
    const small = { crushed: false, reversible: true, items };
    const smallText = tryJson(small);
    if (smallText !== null && byteLength(smallText) <= maxBytes) return small;
  }

  const rawSha256 = crypto.createHash("sha256").update(rawText).digest("hex");

  const head = items.slice(0, Math.min(headCount, total)).map((x) => boundItem(x, maxItemBytes));
  const tailStart = Math.max(head.length, total - tailCount);
  const tail = items.slice(tailStart).map((x) => boundItem(x, maxItemBytes));
  const anomalies = collectAnomalies(items, { maxAnomalies, maxSampleBytes });

  const result = {
    crushed: true,
    reversible: false,
    rawBytes,
    rawSha256,
    totalItems: total,
    head,
    anomalies,
    tail,
  };

  // 预算优先保 anomalies；超限时依次削减 tail、head、anomalies 数量。
  const fits = () => {
    const serialized = tryJson(result);
    return serialized !== null && byteLength(serialized) <= maxBytes;
  };
  while (!fits() && result.tail.length > 0) result.tail.pop();
  while (!fits() && result.head.length > 0) result.head.pop();
  while (!fits() && result.anomalies.length > 0) result.anomalies.pop();
  if (!fits()) return null;

  return result;
}

export function crushJsonl(text, opts = {}) {
  const lines = String(text ?? "")
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "");
  const rows = [];
  let badLines = 0;
  for (const line of lines) {
    try {
      const v = JSON.parse(line);
      if (v && typeof v === "object" && !Array.isArray(v)) {
        rows.push(v);
      } else {
        badLines++;
      }
    } catch {
      badLines++;
    }
  }
  const maxBytes = clampInt(opts.maxBytes, 8000, 1);
  // 预留成品末尾追加 ",\"badLines\":<n>" 的字节，确保追加后仍满足 maxBytes 契约。
  const suffixBytes = 12 + String(badLines).length;
  let innerMaxBytes = maxBytes - suffixBytes;
  for (let attempt = 0; attempt < 4 && innerMaxBytes >= 1; attempt++) {
    const base = crushJsonArray(rows, { ...opts, maxBytes: innerMaxBytes });
    if (!base) return null;
    const out = { ...base, badLines };
    const serialized = tryJson(out);
    if (serialized === null) return null;
    const size = byteLength(serialized);
    if (size <= maxBytes) return out;
    innerMaxBytes -= size - maxBytes;
  }
  return null;
}

/**
 * 恢复入口：压缩输出本身不可逆，调用方必须保留原始 rawText；
 * 校验 sha256 一致后返回解析后的原始 JSON，避免把错配原文当恢复结果。
 * 若原文为带缩进的合法 JSON，允许按紧凑 JSON.stringify 重新计算比对。
 */
export function expandFromRaw(rawText, crushed) {
  const text = String(rawText ?? "");
  if (crushed && crushed.rawSha256) {
    const got = crypto.createHash("sha256").update(text).digest("hex");
    if (got === crushed.rawSha256) {
      return JSON.parse(text);
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      const err = new Error("rawSha256 mismatch: rawText does not match crushed snapshot");
      err.code = "RAW_HASH_MISMATCH";
      throw err;
    }
    const canonical = JSON.stringify(parsed);
    const canonicalHash = typeof canonical === "string"
      ? crypto.createHash("sha256").update(canonical).digest("hex")
      : "";
    if (canonicalHash !== crushed.rawSha256) {
      const err = new Error("rawSha256 mismatch: rawText does not match crushed snapshot");
      err.code = "RAW_HASH_MISMATCH";
      throw err;
    }
    return parsed;
  }
  return JSON.parse(text);
}
