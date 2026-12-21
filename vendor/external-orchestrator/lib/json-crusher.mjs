// vendor/external-orchestrator/lib/json-crusher.mjs
// 可逆（需保留原文）JSON / JSONL 结构化压缩器（P2-2）。
// 已接入 compact-return.mjs（仅在完整原文落盘后触发）；注意 JSONL 的 rawSha256 基于 JSON.stringify(rows) 计算。
import crypto from "node:crypto";

const ANOMALY_KEY_RE = /^(error|err|errors|exception|failed|fatal|timeout|status|code|ok)$/i;
const ERROR_TEXT_RE = /^(error|err|fail|failed|failure|fatal|timeout|denied|blocked|crash|exception|ENOENT|EACCES|4\d\d|5\d\d)/i;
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

function safeJson(value) {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? "null" : text;
  } catch {
    return String(value);
  }
}

export function isAnomalyValue(v) {
  if (v == null) return false;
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
      if (ANOMALY_KEY_RE.test(k) && isAnomalyValue(v)) return { path, value: v };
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
  const raw = safeJson(item);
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
  const rawText = safeJson(items);
  const rawBytes = byteLength(rawText);

  if (total <= headCount + tailCount + 2) {
    return { crushed: false, reversible: true, items };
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
  const fits = () => byteLength(safeJson(result)) <= maxBytes;
  while (!fits() && result.tail.length > 0) result.tail.pop();
  while (!fits() && result.head.length > 0) result.head.pop();
  while (!fits() && result.anomalies.length > 0) result.anomalies.pop();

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
      rows.push(JSON.parse(line));
    } catch {
      badLines++;
    }
  }
  const res = crushJsonArray(rows, opts);
  return { ...(res || {}), badLines };
}

/**
 * 恢复入口：压缩输出本身不可逆，调用方必须保留原始 rawText；
 * 校验 sha256 一致后返回解析后的原始 JSON，避免把错配原文当恢复结果。
 */
export function expandFromRaw(rawText, crushed) {
  const text = String(rawText ?? "");
  if (crushed && crushed.rawSha256) {
    const got = crypto.createHash("sha256").update(text).digest("hex");
    if (got !== crushed.rawSha256) {
      const err = new Error("rawSha256 mismatch: rawText does not match crushed snapshot");
      err.code = "RAW_HASH_MISMATCH";
      throw err;
    }
  }
  return JSON.parse(text);
}
