#!/usr/bin/env node
// scripts/audit-quota.mjs
// P1-4 离线 transcript.jsonl 配额与思考燃烧审计（只读本地文件，无网络、无子进程）。
//
// 真实 schema（Observed，2026-12-21 本机 transcript.jsonl）：
//   { step_index, source, type, status, created_at(ISO), model,
//     input_tokens, cache_read_tokens, output_tokens, thinking(string) }
//   - input_tokens 为未命中缓存的输入，cache_read_tokens 为缓存读取；两者相加为 prompt 总量。
//   - 无 usage.promptTokens / thinkingTokens 字段；thinking 是文本，不提供 token 数。
// 兼容 roadmap 原假设 schema（Assumed）：
//   { timestamp(sec/ms/ISO), usage: { promptTokens, cachedTokens, thinkingTokens, completionTokens } }
//   - 此形态下 promptTokens 视为已含 cachedTokens。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const GAP_WARN_MS = 60_000;
export const THINKING_BURN_MIN_TOK = 30_000;
export const THINKING_BURN_MIN_SHARE = 0.6;
export const MAX_SAMPLE_ROWS = 5;
export const MAX_DATE_MS = 8.64e15;

function toNum(v) {
  if (typeof v === "number" && Number.isFinite(v)) return v > 0 ? v : 0;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  return 0;
}

function firstDefined(obj, keys) {
  for (const k of keys) {
    if (obj && obj[k] !== undefined && obj[k] !== null) return obj[k];
  }
  return undefined;
}

function toIsoSafe(ms) {
  if (typeof ms !== "number" || !Number.isFinite(ms) || Math.abs(ms) > MAX_DATE_MS) return null;
  try {
    return new Date(ms).toISOString();
  } catch {
    return null;
  }
}

export function parseTimestamp(v) {
  if (typeof v === "number" && Number.isFinite(v)) {
    if (v <= 0) return null;
    const ms = v < 1e12 ? Math.round(v * 1000) : v;
    return Number.isFinite(ms) && Math.abs(ms) <= MAX_DATE_MS ? ms : null;
  }
  if (typeof v === "string" && v.trim() !== "") {
    const trimmed = v.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n <= 0) return null;
      const ms = n < 1e12 ? Math.round(n * 1000) : n;
      return Number.isFinite(ms) && Math.abs(ms) <= MAX_DATE_MS ? ms : null;
    }
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) && Math.abs(ms) <= MAX_DATE_MS ? ms : null;
  }
  return null;
}

function rowTimestamp(row) {
  const raw = firstDefined(row, ["created_at", "timestamp", "ts", "time"]);
  return parseTimestamp(raw);
}

function timeFieldName(row) {
  if (row.created_at !== undefined) return "created_at";
  if (row.timestamp !== undefined) return "timestamp";
  if (row.ts !== undefined) return "ts";
  if (row.time !== undefined) return "time";
  return "none";
}

// 返回 { promptTok, cachedTok, uncachedTok, thinkingTok, outputTok, shape, promptIncludesCached }
export function extractUsage(row) {
  const u = row && typeof row.usage === "object" && row.usage !== null ? row.usage : null;
  if (u) {
    const rawPrompt = firstDefined(u, ["promptTokens", "prompt_tokens"]);
    const rawInput = firstDefined(u, ["input_tokens", "inputTokens"]);
    const cached = toNum(firstDefined(u, ["cachedTokens", "cached_tokens", "cache_read_input_tokens", "cache_read_tokens"]));
    const thinking = toNum(firstDefined(u, ["thinkingTokens", "thinking_tokens", "reasoning_tokens", "reasoningTokens"]));
    const output = toNum(firstDefined(u, ["completionTokens", "completion_tokens", "output_tokens", "outputTokens"]));
    if (rawPrompt !== undefined) {
      const prompt = toNum(rawPrompt);
      if (prompt + cached + thinking + output > 0) {
        return {
          promptTok: prompt,
          cachedTok: cached,
          uncachedTok: Math.max(0, prompt - cached),
          thinkingTok: thinking,
          outputTok: output,
          shape: "usage",
          promptIncludesCached: true,
        };
      }
    } else {
      const input = toNum(rawInput);
      if (input + cached + thinking + output > 0) {
        return {
          promptTok: input + cached,
          cachedTok: cached,
          uncachedTok: input,
          thinkingTok: thinking,
          outputTok: output,
          shape: "usage",
          promptIncludesCached: false,
        };
      }
    }
  }

  const input = toNum(firstDefined(row, ["input_tokens", "inputTokens", "prompt_tokens", "promptTokens"]));
  const cached = toNum(firstDefined(row, ["cache_read_tokens", "cache_read_input_tokens", "cached_tokens", "cachedTokens"]));
  const output = toNum(firstDefined(row, ["output_tokens", "outputTokens", "completion_tokens", "completionTokens"]));
  const thinking = toNum(firstDefined(row, ["thinking_tokens", "thinkingTokens", "reasoning_tokens", "reasoningTokens"]));
  if (input + cached + output + thinking > 0) {
    return {
      promptTok: input + cached,
      cachedTok: cached,
      uncachedTok: input,
      thinkingTok: thinking,
      outputTok: output,
      shape: "top-level",
      promptIncludesCached: false,
    };
  }
  return null;
}

export function auditTranscriptLines(lines, base = {}) {
  let rowsTotal = 0;
  let malformedRows = 0;
  let tokenRows = 0;
  let promptTok = 0;
  let cachedTok = 0;
  let uncachedTok = 0;
  let outputTok = 0;
  let thinkingTok = 0;
  let thinkingTextRows = 0;
  let thinkingChars = 0;
  let gapsOver60s = 0;
  let maxGapMs = 0;
  let thinkingBurnAlerts = 0;
  let cacheOverPromptRows = 0;
  let firstTs = null;
  let lastTs = null;
  let prevTokenTs = null;
  const tokenRowsByType = {};
  const models = {};
  const shapes = new Set();
  const timeFields = new Set();
  const sampleRows = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const rawLine = lines[idx];
    if (typeof rawLine !== "string") continue;
    const line = idx === 0 ? rawLine.replace(/^\uFEFF/, "") : rawLine;
    if (line.trim() === "") continue;
    rowsTotal++;
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      malformedRows++;
      continue;
    }
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      malformedRows++;
      continue;
    }
    const usage = extractUsage(row);
    if (!usage) continue;

    const ts = rowTimestamp(row);
    const type = typeof row.type === "string" && row.type ? row.type : "(untyped)";
    shapes.add(usage.shape);
    timeFields.add(timeFieldName(row));

    tokenRows++;
    promptTok += usage.promptTok;
    cachedTok += usage.cachedTok;
    uncachedTok += usage.uncachedTok;
    outputTok += usage.outputTok;
    thinkingTok += usage.thinkingTok;
    tokenRowsByType[type] = (tokenRowsByType[type] || 0) + 1;
    if (typeof row.model === "string" && row.model) {
      models[row.model] = (models[row.model] || 0) + 1;
    }

    if (usage.promptIncludesCached && usage.cachedTok > usage.promptTok) cacheOverPromptRows++;

    let tChars = 0;
    if (typeof row.thinking === "string" && row.thinking.length > 0) {
      thinkingTextRows++;
      tChars = row.thinking.length;
      thinkingChars += tChars;
    }

    const outShareDen = usage.thinkingTok + usage.outputTok;
    if (
      usage.thinkingTok >= THINKING_BURN_MIN_TOK &&
      outShareDen > 0 &&
      usage.thinkingTok / outShareDen >= THINKING_BURN_MIN_SHARE
    ) {
      thinkingBurnAlerts++;
    }

    if (ts !== null) {
      if (firstTs === null || ts < firstTs) firstTs = ts;
      if (lastTs === null || ts > lastTs) lastTs = ts;
      if (prevTokenTs !== null && ts > prevTokenTs) {
        const gap = ts - prevTokenTs;
        if (gap > GAP_WARN_MS) gapsOver60s++;
        if (gap > maxGapMs) maxGapMs = gap;
      }
      if (prevTokenTs === null || ts > prevTokenTs) prevTokenTs = ts;
    }

    if (sampleRows.length < MAX_SAMPLE_ROWS) {
      sampleRows.push({
        step: row.step_index !== undefined ? row.step_index : null,
        at: ts === null ? null : toIsoSafe(ts),
        type,
        model: typeof row.model === "string" ? row.model : null,
        prompt: usage.promptTok,
        cached: usage.cachedTok,
        output: usage.outputTok,
        thinking: usage.thinkingTok,
        thinkingChars: tChars,
      });
    }
  }

  const warnings = [];
  if (rowsTotal === 0) warnings.push("EMPTY_TRANSCRIPT");
  if (tokenRows === 0) warnings.push("NO_TOKEN_ROWS");
  if (malformedRows > 0) warnings.push("MALFORMED_ROWS_SKIPPED");
  if (tokenRows > 0 && thinkingTok === 0) {
    warnings.push(thinkingTextRows > 0 ? "THINKING_TOKENS_ABSENT" : "THINKING_FIELD_ABSENT");
  }
  if (cacheOverPromptRows > 0) warnings.push("CACHE_EXCEEDS_PROMPT");

  const topModels = Object.entries(models)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([model, rows]) => ({ model, rows }));

  return {
    ...base,
    rowsTotal,
    malformedRows,
    tokenRows,
    promptTok,
    cachedTok,
    uncachedTok,
    outputTok,
    thinkingTok,
    cacheHitRatePct: promptTok > 0 ? Math.min(100, Number(((Math.min(cachedTok, promptTok) / promptTok) * 100).toFixed(1))) : 0,
    gapsOver60s,
    maxGapSec: Number((maxGapMs / 1000).toFixed(1)),
    thinkingBurnAlerts,
    thinkingTextRows,
    thinkingChars,
    firstAt: firstTs === null ? null : toIsoSafe(firstTs),
    lastAt: lastTs === null ? null : toIsoSafe(lastTs),
    spanHours: firstTs !== null && lastTs !== null ? Number(((lastTs - firstTs) / 3600000).toFixed(2)) : 0,
    tokenRowsByType,
    topModels,
    schema: {
      tokenShapes: [...shapes].sort(),
      timeFields: [...timeFields].sort(),
      thinkingTokensAvailable: thinkingTok > 0,
    },
    sampleRows,
    warnings,
  };
}

export function auditTranscriptText(raw, base = {}) {
  return auditTranscriptLines(String(raw).replace(/^\uFEFF/, "").split(/\r?\n/), base);
}

export function auditTranscriptFile(filePath) {
  const abs = path.resolve(filePath);
  let raw;
  try {
    raw = fs.readFileSync(abs, "utf8");
  } catch (err) {
    const e = new Error(`无法读取 transcript 文件: ${abs} (${err.code || err.message})`);
    e.code = "TRANSCRIPT_READ_FAILED";
    throw e;
  }
  return auditTranscriptText(raw, { file: abs });
}

// 本机 Antigravity 真实布局：<root>/<conversationId>/.system_generated/logs/transcript.jsonl
export function defaultTranscriptRoot() {
  return path.join(os.homedir(), ".gemini", "antigravity", "brain");
}

export function findLatestTranscript(root = defaultTranscriptRoot()) {
  const candidates = [];
  const direct = path.join(root, "transcript.jsonl");
  if (fs.existsSync(direct)) candidates.push(direct);
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    entries = [];
  }
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const p = path.join(root, ent.name, ".system_generated", "logs", "transcript.jsonl");
    if (fs.existsSync(p)) candidates.push(p);
  }
  let best = null;
  let bestMtime = -1;
  for (const p of candidates) {
    let st;
    try {
      st = fs.statSync(p);
    } catch {
      continue;
    }
    if (st.isFile() && st.mtimeMs > bestMtime) {
      best = p;
      bestMtime = st.mtimeMs;
    }
  }
  return best;
}

function resolveTarget(target, root) {
  if (!target) return findLatestTranscript(root || defaultTranscriptRoot());
  const abs = path.resolve(target);
  if (!fs.existsSync(abs)) return abs;
  if (fs.statSync(abs).isDirectory()) {
    const layout = path.join(abs, ".system_generated", "logs", "transcript.jsonl");
    if (fs.existsSync(layout)) return layout;
    const direct = path.join(abs, "transcript.jsonl");
    if (fs.existsSync(direct)) return direct;
    return findLatestTranscript(abs);
  }
  return abs;
}

function formatHuman(r) {
  const lines = [
    `transcript: ${r.file}`,
    `rows: ${r.rowsTotal} (tokenRows=${r.tokenRows}, malformed=${r.malformedRows})`,
    `span: ${r.firstAt || "-"} -> ${r.lastAt || "-"} (${r.spanHours}h)`,
    `tokens: prompt=${r.promptTok} cached=${r.cachedTok} uncached=${r.uncachedTok} output=${r.outputTok} thinking=${r.thinkingTok}`,
    `cacheHitRatePct: ${r.cacheHitRatePct}`,
    `gapsOver60s: ${r.gapsOver60s} (maxGapSec=${r.maxGapSec})`,
    `thinkingBurnAlerts: ${r.thinkingBurnAlerts} (thinkingTextRows=${r.thinkingTextRows}, thinkingChars=${r.thinkingChars})`,
    `schema: tokenShapes=${r.schema.tokenShapes.join(",") || "-"} timeFields=${r.schema.timeFields.join(",") || "-"} thinkingTokensAvailable=${r.schema.thinkingTokensAvailable}`,
    `warnings: ${r.warnings.join(",") || "-"}`,
  ];
  return lines.join("\n");
}

function parseArgs(argv) {
  const out = { json: false, root: null, target: null, help: false, error: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") out.json = true;
    else if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--root") {
      const next = argv[i + 1];
      if (next === undefined || next === "" || next.startsWith("-")) {
        out.error = "--root 缺少有效的目录路径参数";
        return out;
      }
      out.root = next;
      i++;
    } else if (a.startsWith("--root=")) {
      const val = a.slice("--root=".length).trim();
      if (!val) {
        out.error = "--root 缺少有效的目录路径参数";
        return out;
      }
      out.root = val;
    } else if (a.startsWith("-")) {
      out.error = `未知参数: ${a}`;
      return out;
    } else if (out.target === null) out.target = a;
  }
  return out;
}

function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.error) {
    console.error(`参数错误: ${args.error}`);
    console.error("Usage: node scripts/audit-quota.mjs [transcript.jsonl] [--json] [--root <brainDir>]");
    return 1;
  }
  if (args.help) {
    console.log("Usage: node scripts/audit-quota.mjs [transcript.jsonl] [--json] [--root <brainDir>]");
    return 0;
  }
  const target = resolveTarget(args.target, args.root);
  if (!target) {
    console.error("Usage: node scripts/audit-quota.mjs <transcript.jsonl> [--json] [--root <brainDir>]");
    console.error("未找到 transcript.jsonl；请显式传入路径，或确认 ~/.gemini/antigravity/brain 下存在会话日志。");
    return 1;
  }
  let report;
  try {
    report = auditTranscriptFile(target);
  } catch (err) {
    console.error(err.message);
    return 1;
  }
  if (args.json) console.log(JSON.stringify(report, null, 2));
  else console.log(formatHuman(report));
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isMain) {
  process.exitCode = main();
}
