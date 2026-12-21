import fs from "node:fs";
import path from "node:path";
import { normalizeReinforceMode, TIER_RETURN_BUDGET } from "./reinforce-mode.mjs";
import { crushJsonArray, crushJsonl } from "./json-crusher.mjs";

const TEXT_FIELDS = ["summary", "text", "output", "content"];
const HEAVY_FIELDS = ["trace", "reasoningContent", "attempts"];
const MAX_LOG_BYTES = 8 * 1024 * 1024;
const MAX_LOG_STRING_CHARS = 500000;

/** 回传 JSON 的 UTF-8 字节硬帽（[Assumed] 宿主 ~10 KB 阈值，待实测校准） */
export const MAX_INLINE_UTF8_BYTES = 8800;
const HEAD_BYTES_RATIO = 0.35;
const FOLD_MARKER = "\n…[中间输出已按字节帽折叠]…\n";

function isContinuationByte(b) {
  return (b & 0xc0) === 0x80;
}

/** 返回 <= pos 的最大 UTF-8 字符边界 */
function floorUtf8Boundary(buf, pos) {
  let k = Math.max(0, Math.min(pos, buf.length));
  if (k === 0 || k === buf.length) return k;
  if (!isContinuationByte(buf[k])) return k;
  while (k > 0 && isContinuationByte(buf[k])) k--;
  return k;
}

/** 返回 >= pos 的最小 UTF-8 字符边界 */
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

/**
 * 把主文本字段压进“整个返回对象 JSON <= MAX_INLINE_UTF8_BYTES”的预算。
 * 先测量除主字段外的包装字节（fullLogPath / compactedByTier / originalChars 等），
 * 若 JSON 转义导致膨胀则二分回退正文预算，确保最终 JSON 不超帽。
 */
function fitPrimaryTextToJsonBudget(out, primaryField, clipped, note) {
  const noteStr = String(note || "");
  const clippedBytes = Buffer.byteLength(clipped, "utf8");
  const noteBytes = Buffer.byteLength(noteStr, "utf8");
  out[primaryField] = "";
  const wrapperBytes = Buffer.byteLength(JSON.stringify(out), "utf8");
  const maxTextBytes = Math.max(0, MAX_INLINE_UTF8_BYTES - wrapperBytes);

  const buildText = (budget) => {
    if (budget <= 0) return "";
    if (clippedBytes + noteBytes <= budget) return clipped + noteStr;
    return clampUtf8Bytes(clipped, budget, noteStr);
  };

  let text = buildText(maxTextBytes);
  out[primaryField] = text;
  if (Buffer.byteLength(JSON.stringify(out), "utf8") <= MAX_INLINE_UTF8_BYTES) return out;

  // JSON 转义/换行可能让实际字节大于正文预算：二分查找最大可行预算
  let low = 0;
  let high = maxTextBytes;
  let bestText = "";
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = buildText(mid);
    out[primaryField] = candidate;
    const bytes = Buffer.byteLength(JSON.stringify(out), "utf8");
    if (bytes <= MAX_INLINE_UTF8_BYTES) {
      bestText = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  out[primaryField] = bestText;
  return out;
}

/** 截断时不切坏 UTF-16 代理对，避免落盘/回传出现孤立代理字符 */
function safeSlice(value, maxLen) {
  const s = String(value || "");
  if (s.length <= maxLen) return s;
  let out = s.slice(0, Math.max(0, maxLen));
  const lastCode = out.charCodeAt(out.length - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) out = out.slice(0, -1);
  return out;
}

function pickPrimaryField(result) {
  let best = "summary";
  let bestLen = -1;
  for (const key of TEXT_FIELDS) {
    const v = result?.[key];
    if (typeof v === "string" && v.length > bestLen) {
      best = key;
      bestLen = v.length;
    }
  }
  return best;
}

function serializeLog(result) {
  const clip = (_key, value) => (typeof value === "string" && value.length > MAX_LOG_STRING_CHARS
    ? `${safeSlice(value, MAX_LOG_STRING_CHARS)}\n…[log truncated]`
    : value);
  let json = JSON.stringify(result, clip, 2);
  if (Buffer.byteLength(json, "utf8") > MAX_LOG_BYTES) {
    let trimmed = "";
    try {
      trimmed = JSON.stringify(result, (key, value) => {
        if (HEAVY_FIELDS.includes(key)) return undefined;
        return clip(key, value);
      }, 2);
    } catch {
      trimmed = "";
    }
    json = trimmed && Buffer.byteLength(trimmed, "utf8") <= MAX_LOG_BYTES ? trimmed : "";
    if (!json) {
      json = JSON.stringify({
        runId: result.runId,
        status: result.status,
        _logTruncated: true,
        summary: safeSlice(result.summary || result.text || "", 200000),
      }, null, 2);
    }
  }
  return json;
}

/** 原子落盘完整原始结果；失败返回空串，由调用方决定不截断 */
function persistLog(store, result) {
  try {
    const dataDir = store?.dataDir || path.dirname(String(store?.configPath || path.join(process.cwd(), "config.json")));
    const dir = path.join(dataDir, "run-logs");
    fs.mkdirSync(dir, { recursive: true });
    const safeId = String(result.runId || `run_${Date.now()}`).replace(/[^a-zA-Z0-9._-]/g, "_");
    const logPath = path.join(dir, `${safeId}.json`);
    const body = serializeLog(result);
    const tmpPath = `${logPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, body, "utf8");
    try {
      fs.renameSync(tmpPath, logPath);
    } catch (err) {
      try { fs.unlinkSync(tmpPath); } catch { /* ignore */ }
      throw err;
    }
    return logPath;
  } catch {
    return "";
  }
}

const MIN_STRUCTURED_ITEMS = 7; // 有效条目需 > 7 才走结构化压缩

/**
 * 保守识别可结构化压缩的文本：仅 >7 项 JSON 数组，或非空行中 >=80% 可解析为
 * JSON 对象且有效行 >7 的多行 JSONL；其余普通文本 / 代码 / Markdown 返回 null。
 */
function detectStructuredText(rawText) {
  const text = String(rawText ?? "");
  const trimmed = text.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    try {
      const arr = JSON.parse(trimmed);
      if (Array.isArray(arr) && arr.length > MIN_STRUCTURED_ITEMS) return "json-array";
    } catch { /* 不是合法 JSON 数组 */ }
    return null;
  }

  const nonEmpty = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (nonEmpty.length < 2) return null;
  let validObjects = 0;
  for (const line of nonEmpty) {
    try {
      const v = JSON.parse(line);
      if (v && typeof v === "object" && !Array.isArray(v)) validObjects++;
    } catch { /* 坏行及非 JSON 行都计入分母 */ }
  }
  if (validObjects > MIN_STRUCTURED_ITEMS && validObjects / nonEmpty.length >= 0.8) return "jsonl";
  return null;
}

/** 按识别出的格式调用对应 crusher；未真正压缩时返回 null */
function crushStructuredText(rawText, format, maxBytes) {
  if (format === "json-array") {
    let arr;
    try { arr = JSON.parse(String(rawText).trim()); } catch { return null; }
    if (!Array.isArray(arr) || arr.length <= MIN_STRUCTURED_ITEMS) return null;
    const crushed = crushJsonArray(arr, { maxBytes });
    return crushed && crushed.crushed ? crushed : null;
  }
  if (format === "jsonl") {
    const crushed = crushJsonl(rawText, { maxBytes });
    return crushed && crushed.crushed ? crushed : null;
  }
  return null;
}

/**
 * 按当前协作档位对 worker_execute / worker_generate 返回结果做硬压缩：
 * - 回传正文钳制到档位预算（collab ≤25 行 / 1400 字，supreme ≤20 行 / 900 字），含提示后缀也不超限
 * - 整个返回对象 JSON 额外受 MAX_INLINE_UTF8_BYTES（8,800 B）UTF-8 字节硬帽约束（多字节字符安全折叠）
 * - 大 JSON 数组 / JSONL 在完整原文落盘后优先结构化压缩（P2-2，保留异常条目并带 rawSha256）
 * - 始终剥离大体积 trace / reasoningContent / attempts（完整原始结果原子落盘）
 * - 完整原始输出自动落盘至 <dataDir>/run-logs/<runId>.json，主脑可按需定向抽查
 * - 落盘失败时绝不截断原文，避免不可逆数据丢失
 */
export function applyCompactReturn(result, store) {
  if (!result || typeof result !== "object") return result;
  const cfg = store?.getPublicConfig?.() || {};
  const mode = normalizeReinforceMode(cfg.worker?.reinforceMode, cfg.worker?.perTurnReinforce);
  const budget = TIER_RETURN_BUDGET[mode];
  if (!budget || !budget.enabled) return result;

  const textFields = TEXT_FIELDS.filter((k) => typeof result[k] === "string" && result[k]);
  const primaryField = pickPrimaryField(result);
  const rawText = String(result[primaryField] || "");
  const lines = rawText.split(/\r?\n/);
  const hasHeavyFields = HEAVY_FIELDS.some((k) => (Array.isArray(result[k]) ? result[k].length > 0 : Boolean(result[k])));
  const overBudget = hasHeavyFields || textFields.some((k) => {
    const s = String(result[k] || "");
    return s.length > budget.maxChars
      || s.split(/\r?\n/).length > budget.maxLines
      || Buffer.byteLength(s, "utf8") > MAX_INLINE_UTF8_BYTES;
  });
  if (!overBudget) return result;

  // 1. 完整结果原子落盘（落盘失败则放弃截断，返回原文 + 标记）
  const logPath = persistLog(store, result);
  if (!logPath) {
    return { ...result, compactedByTier: mode, compactSkipped: "log-write-failed" };
  }

  // 2. 组装输出壳（剥离重字段与非主文本字段），供后续测量包装字节
  const note = `\n…[已按 ${mode} 档硬压缩，完整输出已落盘：${logPath}]`;
  const bodyLimit = Math.max(0, budget.maxChars - note.length);
  const maxBodyLines = Math.max(1, budget.maxLines - 1);

  const out = { ...result };
  for (const key of HEAVY_FIELDS) delete out[key];
  for (const key of textFields) {
    if (key === primaryField) continue;
    if (String(result[key]).length > 200) delete out[key];
  }
  out[primaryField] = "";
  out.fullLogPath = logPath;
  out.compactedByTier = mode;
  out.originalChars = rawText.length;
  out.originalLines = lines.length;
  if (Array.isArray(result.trace)) out.traceOmitted = result.trace.length;

  // 3. 结构化压缩（P2-2）：仅在完整原文已落盘之后、且主字段本身超预算时尝试。
  //    rawTextPath 指向 fullLogPath（完整 run-log JSON，原文位于其中的对应主字段，如 summary）；
  //    rawSha256 基于 rawSha256Basis（JSON.stringify(items) 或 JSON.stringify(rows)）计算，
  //    JSONL 恢复时勿直接传原始 JSONL 文本给 expandFromRaw，须先逐行解析为 rows 对象数组再 stringify。
  const primaryOverBudget = rawText.length > budget.maxChars
    || lines.length > budget.maxLines
    || Buffer.byteLength(rawText, "utf8") > MAX_INLINE_UTF8_BYTES;
  if (primaryOverBudget) {
    const format = detectStructuredText(rawText);
    if (format) {
      const baseMeta = {
        format,
        totalItems: 0,
        rawBytes: 0,
        rawSha256: "0".repeat(64),
        rawTextPath: logPath,
        rawSha256Basis: format === "jsonl" ? "JSON.stringify(rows)" : "JSON.stringify(items)",
        ...(format === "jsonl" ? { badLines: 0 } : {}),
      };
      out.jsonCrushed = baseMeta;
      const wrapperOverhead = Buffer.byteLength(JSON.stringify(out), "utf8") + Buffer.byteLength(note, "utf8");
      const maxBytes = Math.max(1, Math.min(budget.maxChars, MAX_INLINE_UTF8_BYTES - wrapperOverhead));
      let payload = crushStructuredText(rawText, format, maxBytes);
      if (payload) {
        const setMeta = (p) => {
          out.jsonCrushed = {
            ...baseMeta,
            totalItems: p.totalItems,
            rawBytes: p.rawBytes,
            rawSha256: p.rawSha256,
            ...(format === "jsonl" ? { badLines: p.badLines ?? 0 } : {}),
          };
        };
        setMeta(payload);
        let text = JSON.stringify(payload);
        // 外层 JSON 嵌入字符串会转义引号/换行：若实际占用超帽，按超出比例收紧 maxBytes 重压一次
        const embeddedBytes = () => Buffer.byteLength(JSON.stringify(text), "utf8") - 2;
        const wrapperNow = Buffer.byteLength(JSON.stringify(out), "utf8");
        if (wrapperNow + embeddedBytes() > MAX_INLINE_UTF8_BYTES) {
          const allowed = Math.max(1, MAX_INLINE_UTF8_BYTES - wrapperNow);
          const tightened = Math.max(1, Math.floor(maxBytes * (allowed / Math.max(1, embeddedBytes()))));
          const retry = crushStructuredText(rawText, format, tightened);
          if (retry) {
            payload = retry;
            setMeta(payload);
            text = JSON.stringify(payload);
          }
        }
        // 主字段保持纯 JSON（可 JSON.parse）；若整包仍超帽，清除 jsonCrushed 并回退到第 4 步普通折叠
        out[primaryField] = text;
        if (Buffer.byteLength(JSON.stringify(out), "utf8") <= MAX_INLINE_UTF8_BYTES) {
          return out;
        }
        out[primaryField] = "";
      }
      delete out.jsonCrushed;
    }
  }

  // 4. 兜底：普通文本/代码/Markdown 走原头尾折叠截断，为提示后缀预留字符与行数
  const clipped = safeSlice(lines.slice(0, maxBodyLines).join("\n"), bodyLimit).trimEnd();
  // 再把主文本字段压进 UTF-8 字节帽（整个返回 JSON <= MAX_INLINE_UTF8_BYTES）
  return fitPrimaryTextToJsonBudget(out, primaryField, clipped, note);
}
