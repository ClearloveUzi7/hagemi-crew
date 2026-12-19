import fs from "node:fs";
import path from "node:path";
import { normalizeReinforceMode, TIER_RETURN_BUDGET } from "./reinforce-mode.mjs";

const TEXT_FIELDS = ["summary", "text", "output", "content"];
const HEAVY_FIELDS = ["trace", "reasoningContent", "attempts"];
const MAX_LOG_BYTES = 8 * 1024 * 1024;
const MAX_LOG_STRING_CHARS = 500000;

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

/**
 * 按当前协作档位对 worker_execute / worker_generate 返回结果做硬压缩：
 * - 回传正文钳制到档位预算（collab ≤25 行 / 1400 字，supreme ≤20 行 / 900 字），含提示后缀也不超限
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
    return s.length > budget.maxChars || s.split(/\r?\n/).length > budget.maxLines;
  });
  if (!overBudget) return result;

  // 1. 完整结果原子落盘（落盘失败则放弃截断，返回原文 + 标记）
  const logPath = persistLog(store, result);
  if (!logPath) {
    return { ...result, compactedByTier: mode, compactSkipped: "log-write-failed" };
  }

  // 2. 硬截断正文：为提示后缀预留字符与行数，最终不超过档位预算
  const note = `\n…[已按 ${mode} 档硬压缩，完整输出已落盘：${logPath}]`;
  const bodyLimit = Math.max(0, budget.maxChars - note.length);
  const maxBodyLines = Math.max(1, budget.maxLines - 1);
  const clipped = safeSlice(lines.slice(0, maxBodyLines).join("\n"), bodyLimit).trimEnd();
  const compactedText = clipped + note;

  const out = { ...result };
  for (const key of HEAVY_FIELDS) delete out[key];
  for (const key of textFields) {
    if (key === primaryField) continue;
    if (String(result[key]).length > 200) delete out[key];
  }
  out[primaryField] = compactedText;
  out.fullLogPath = logPath;
  out.compactedByTier = mode;
  out.originalChars = rawText.length;
  out.originalLines = lines.length;
  if (Array.isArray(result.trace)) out.traceOmitted = result.trace.length;
  return out;
}
