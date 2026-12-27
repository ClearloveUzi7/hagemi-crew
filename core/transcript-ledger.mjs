/**
 * core/transcript-ledger.mjs — Wave 1 (v2.6.0): 免 app.asar 双轨主会话账本与单次请求可观测流
 *
 * 主信源：~/.gemini/antigravity/brain/<convId>/.system_generated/logs/transcript.jsonl（只读增量扫描，按 size + mtimeMs 缓存）
 * 增强信源（可选）：~/.gemini/external-orchestrator/main-session-usage.jsonl（补齐 latencyMs / status / providerId，±8s 去重关联）
 */
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";

const DEFAULT_BRAIN_DIR = join(homedir(), ".gemini", "antigravity", "brain");
const DEFAULT_DATA_DIR = join(homedir(), ".gemini", "external-orchestrator");
const CACHE_VERSION = 1;
const MAX_CACHE_ENTRIES = 120;

const __memLedgerCache = new Map();

function parseEntryTs(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  }
  if (typeof value === "string" && value.trim()) {
    const num = Number(value);
    if (Number.isFinite(num) && num > 0) {
      return num < 1e12 ? Math.round(num * 1000) : Math.round(num);
    }
    const ms = Date.parse(value);
    if (Number.isFinite(ms) && ms > 0) return Math.round(ms);
  }
  return 0;
}

function extractProviderFromModelsPath(modelName) {
  const s = String(modelName || "").trim();
  const m = s.match(/^models\/([^/]+)\//i);
  if (m && m[1]) return m[1];
  if (s.toLowerCase().startsWith("custom-")) return "custom";
  return "";
}

/**
 * 区分宿主原生模型与经由本地代理的外接模型。
 */
export function classifyTranscriptModel(modelName) {
  const raw = String(modelName || "").trim();
  const lower = raw.toLowerCase();
  if (lower.startsWith("models/") || lower.startsWith("custom-")) {
    return {
      isExternal: true,
      source: "host-proxy",
      providerId: extractProviderFromModelsPath(raw) || "external-proxy",
    };
  }
  const providerId = lower.includes("gemini")
    ? "host:gemini"
    : (lower.includes("claude") ? "host:claude" : "host:other");
  return {
    isExternal: false,
    source: "host-native",
    providerId,
  };
}

function* iterFileLinesSync(fp, chunkBytes = 256 * 1024) {
  let fd = -1;
  try {
    fd = openSync(fp, "r");
    const buf = Buffer.allocUnsafe(chunkBytes);
    const dec = new StringDecoder("utf8");
    let carry = "";
    while (true) {
      const n = readSync(fd, buf, 0, chunkBytes, null);
      if (n <= 0) break;
      const chunk = carry + dec.write(buf.subarray(0, n));
      const parts = chunk.split(/\r?\n/);
      carry = parts.pop() || "";
      for (const ln of parts) yield ln;
    }
    carry += dec.end();
    if (carry) yield carry;
  } finally {
    if (fd !== -1) try { closeSync(fd); } catch { /* ignore */ }
  }
}

/**
 * 扫描单条会话的 transcript.jsonl 行流，生成 RequestEvent 列表与异常标记。
 */
export function scanTranscriptEvents(lines, { convId = "unknown" } = {}) {
  const events = [];
  let pendingCompaction = false;
  let prevPlannerTs = 0;
  let prevHitPct = null;
  let prevModel = "";
  let lineIdx = 0;

  for (const rawLine of lines || []) {
    lineIdx += 1;
    let row = rawLine;
    if (typeof rawLine === "string") {
      const t = rawLine.trim();
      if (!t) continue;
      try {
        row = JSON.parse(t);
      } catch {
        continue;
      }
    }
    if (!row || typeof row !== "object") continue;

    const type = String(row.type || "").toUpperCase();
    if (type === "CHECKPOINT") {
      pendingCompaction = true;
      continue;
    }

    const isPlanner = type === "PLANNER_RESPONSE" || row.source === "MODEL";
    if (!isPlanner) continue;

    const inTok = Math.max(0, Math.floor(Number(row.input_tokens ?? row.usage?.input_tokens ?? row.usage?.prompt_tokens ?? 0) || 0));
    const cacheRead = Math.max(0, Math.floor(Number(row.cache_read_tokens ?? row.usage?.cache_read_tokens ?? row.usage?.cached_tokens ?? 0) || 0));
    const outTok = Math.max(0, Math.floor(Number(row.output_tokens ?? row.usage?.output_tokens ?? row.usage?.completion_tokens ?? 0) || 0));
    if (inTok === 0 && cacheRead === 0 && outTok === 0) continue;

    const promptTokens = inTok + cacheRead;
    const totalTokens = promptTokens + outTok;
    const cacheHitPercent = promptTokens > 0 ? Math.round((cacheRead / promptTokens) * 1000) / 10 : null;
    const ts = parseEntryTs(row.created_at ?? row.timestamp ?? row.ts);
    const model = String(row.model || row.model_name || row.modelName || "unknown").trim() || "unknown";
    const cls = classifyTranscriptModel(model);

    const shortIntervalCacheDrop = Boolean(
      prevPlannerTs > 0 &&
      ts > 0 &&
      (ts - prevPlannerTs) >= 0 &&
      (ts - prevPlannerTs) <= 180_000 &&
      prevHitPct !== null &&
      cacheHitPercent !== null &&
      (prevHitPct - cacheHitPercent) >= 50
    );
    const compactionBefore = pendingCompaction;
    pendingCompaction = false;

    const modelChanged = Boolean(
      prevModel &&
      model !== "unknown" &&
      prevModel !== "unknown" &&
      prevModel !== model
    );
    const lowCache = Boolean(promptTokens >= 4000 && cacheHitPercent !== null && cacheHitPercent < 25);
    const highContext = Boolean(promptTokens >= 150_000);
    const statusStr = String(row.status || "").toUpperCase();
    const failed = statusStr === "ERROR" || statusStr === "FAILED";
    const stepIndex = row.step_index ?? lineIdx;

    events.push({
      id: `${convId}:${stepIndex}`,
      ts,
      convId,
      stepIndex,
      source: cls.source,
      isExternal: cls.isExternal,
      providerId: cls.providerId,
      model,
      prevModel: prevModel || null,
      inputTokens: inTok,
      cacheReadTokens: cacheRead,
      promptTokens,
      outputTokens: outTok,
      totalTokens,
      cacheHitPercent,
      latencyMs: null,
      ok: !failed,
      savedMainTokens: cls.isExternal ? Math.round(totalTokens * 0.75) : 0,
      flags: {
        shortIntervalCacheDrop,
        compactionBefore,
        modelChanged,
        lowCache,
        highContext,
        slowLatency: false,
        failed,
      },
    });

    if (ts > 0) prevPlannerTs = ts;
    if (cacheHitPercent !== null) prevHitPct = cacheHitPercent;
    if (model !== "unknown") prevModel = model;
  }

  return events;
}

function emptyAnomalyCounts() {
  return {
    total: 0,
    shortIntervalCacheDrop: 0,
    compactionBefore: 0,
    modelChanged: 0,
    lowCache: 0,
    highContext: 0,
    slowLatency: 0,
    failed: 0,
    hostProxy: 0,
    hostNative: 0,
    orchestrator: 0,
  };
}

export function computeAnomalyCounts(events) {
  const counts = emptyAnomalyCounts();
  for (const ev of events || []) {
    if (!ev) continue;
    counts.total += 1;
    if (ev.source === "host-proxy") counts.hostProxy += 1;
    else if (ev.source === "host-native") counts.hostNative += 1;
    else if (ev.source === "orchestrator") counts.orchestrator += 1;
    const f = ev.flags || {};
    if (f.shortIntervalCacheDrop) counts.shortIntervalCacheDrop += 1;
    if (f.compactionBefore) counts.compactionBefore += 1;
    if (f.modelChanged) counts.modelChanged += 1;
    if (f.lowCache) counts.lowCache += 1;
    if (f.highContext) counts.highContext += 1;
    if (f.slowLatency) counts.slowLatency += 1;
    if (f.failed) counts.failed += 1;
  }
  return counts;
}

function cloneEvent(ev) {
  return {
    ...ev,
    flags: { ...(ev.flags || {}) },
  };
}

function loadDiskCache(fp) {
  if (!fp || !existsSync(fp)) return {};
  try {
    const parsed = JSON.parse(readFileSync(fp, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveDiskCache(fp, cache) {
  if (!fp) return;
  try {
    const keys = Object.keys(cache);
    if (keys.length > MAX_CACHE_ENTRIES) {
      keys.sort((a, b) => (cache[b]?.mtimeMs || 0) - (cache[a]?.mtimeMs || 0));
      for (const k of keys.slice(MAX_CACHE_ENTRIES)) delete cache[k];
    }
    mkdirSync(join(fp, ".."), { recursive: true });
    const tmp = `${fp}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, JSON.stringify(cache), "utf8");
    renameSync(tmp, fp);
  } catch { /* never break ledger read */ }
}

function modelsMatch(evModel, proxyModel) {
  const a = String(evModel || "").toLowerCase();
  const b = String(proxyModel || "").toLowerCase();
  if (!a || !b || a === "unknown" || b === "unknown") return false;
  return a.includes(b) || b.includes(a);
}

/**
 * 读取统一双轨账本（transcript.jsonl 主信源 + 可选 main-session-usage.jsonl 增强 + 可选 orchestratorRuns）。
 */
export function readUnifiedTranscriptLedger({
  brainDir = DEFAULT_BRAIN_DIR,
  dataDir = DEFAULT_DATA_DIR,
  cacheFile,
  maxFiles = 80,
  proxyEntries = [],
  orchestratorRuns = [],
  ttlMs = 30_000,
  now = Date.now(),
} = {}) {
  const resolvedCacheFile = cacheFile !== undefined
    ? cacheFile
    : join(dataDir || DEFAULT_DATA_DIR, "transcript-ledger-cache.json");
  const memKey = `${brainDir}|${resolvedCacheFile}|${proxyEntries.length}|${orchestratorRuns.length}`;
  if (ttlMs > 0) {
    const hit = __memLedgerCache.get(memKey);
    if (hit && (now - hit.ts) < ttlMs) return hit.value;
  }

  let files = [];
  if (brainDir && existsSync(brainDir)) {
    try {
      for (const ent of readdirSync(brainDir, { withFileTypes: true })) {
        if (!ent.isDirectory() || ent.name === "." || ent.name === "..") continue;
        const fp = join(brainDir, ent.name, ".system_generated", "logs", "transcript.jsonl");
        if (!existsSync(fp)) continue;
        try {
          const st = statSync(fp);
          if (st.isFile() && st.size > 0) {
            files.push({ convId: ent.name, fp, size: st.size, mtimeMs: Math.round(st.mtimeMs) });
          }
        } catch { /* ignore */ }
      }
    } catch { /* ignore */ }
  }

  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  files = files.slice(0, Math.max(1, Number(maxFiles) || 80));

  const diskCache = loadDiskCache(resolvedCacheFile);
  let dirty = false;
  const transcriptEvents = [];
  const activeConvIds = new Set();

  for (const f of files) {
    activeConvIds.add(f.convId);
    const cached = diskCache[f.convId];
    let evs;
    if (cached && cached.v === CACHE_VERSION && cached.size === f.size && cached.mtimeMs === f.mtimeMs && Array.isArray(cached.events)) {
      evs = cached.events;
    } else {
      try {
        evs = scanTranscriptEvents(iterFileLinesSync(f.fp), { convId: f.convId });
        diskCache[f.convId] = { v: CACHE_VERSION, size: f.size, mtimeMs: f.mtimeMs, events: evs };
        dirty = true;
      } catch {
        continue;
      }
    }
    for (const ev of evs) transcriptEvents.push(cloneEvent(ev));
  }

  for (const k of Object.keys(diskCache)) {
    if (!activeConvIds.has(k)) {
      delete diskCache[k];
      dirty = true;
    }
  }
  if (dirty && resolvedCacheFile) saveDiskCache(resolvedCacheFile, diskCache);

  // 2. 与 main-session-usage.jsonl（proxyEntries）做 ±8s 去重关联与耗时/状态增强
  transcriptEvents.sort((a, b) => a.ts - b.ts);
  const matchedEventIndices = new Set();
  const standaloneProxyEvents = [];

  for (let i = 0; i < (proxyEntries || []).length; i++) {
    const p = proxyEntries[i];
    if (!p || typeof p !== "object") continue;
    const pTs = parseEntryTs(p.ts ?? p.timestamp);
    if (!(pTs > 0)) continue;
    const pPrompt = Math.max(0, Math.floor(Number(p.promptTokens ?? p.inputTokens ?? 0) || 0));
    const pCached = Math.min(pPrompt, Math.max(0, Math.floor(Number(p.cachedTokens ?? 0) || 0)));
    const pTotal = Math.max(0, Math.floor(Number(p.totalTokens ?? 0) || 0));
    const pComp = Math.max(0, Math.floor(Number(p.completionTokens ?? (pTotal - pPrompt)) || 0));
    const pLatency = Math.max(0, Math.floor(Number(p.durationMs ?? p.latencyMs ?? 0) || 0));
    const pOk = p.ok !== false && String(p.outcome || "").toLowerCase() !== "failed";
    const pModel = String(p.model || "unknown").trim() || "unknown";
    const pProvider = String(p.providerId || p.provider || "external").trim() || "external";

    let bestIdx = -1;
    let bestDiff = Infinity;
    for (let j = 0; j < transcriptEvents.length; j++) {
      if (matchedEventIndices.has(j)) continue;
      const ev = transcriptEvents[j];
      if (!(ev.ts > 0)) continue;
      const diff = Math.abs(pTs - ev.ts);
      if (diff > 8000) continue;
      const tokMatch = ev.isExternal && Math.abs(pPrompt - ev.promptTokens) <= Math.max(1024, ev.promptTokens * 0.2);
      const modMatch = modelsMatch(ev.model, pModel);
      if ((tokMatch || modMatch) && diff < bestDiff) {
        bestDiff = diff;
        bestIdx = j;
      }
    }

    if (bestIdx >= 0) {
      matchedEventIndices.add(bestIdx);
      const ev = transcriptEvents[bestIdx];
      ev.source = "host-proxy";
      ev.isExternal = true;
      ev.providerId = pProvider;
      ev.latencyMs = pLatency > 0 ? pLatency : null;
      ev.ok = pOk;
      ev.savedMainTokens = Number(p.savedMainTokens) || Math.round(ev.totalTokens * 0.75);
      ev.flags.slowLatency = (ev.latencyMs || 0) >= 30_000;
      ev.flags.failed = !pOk;
    } else {
      const hitPct = pPrompt > 0 ? Math.round((pCached / pPrompt) * 1000) / 10 : null;
      standaloneProxyEvents.push({
        id: `proxy:${pTs}:${i}`,
        ts: pTs,
        convId: String(p.convId || "main-proxy"),
        stepIndex: i,
        source: "host-proxy",
        isExternal: true,
        providerId: pProvider,
        model: pModel,
        prevModel: null,
        inputTokens: Math.max(0, pPrompt - pCached),
        cacheReadTokens: pCached,
        promptTokens: pPrompt,
        outputTokens: pComp,
        totalTokens: pTotal || (pPrompt + pComp),
        cacheHitPercent: hitPct,
        latencyMs: pLatency > 0 ? pLatency : null,
        ok: pOk,
        savedMainTokens: Number(p.savedMainTokens) || Math.round((pTotal || (pPrompt + pComp)) * 0.75),
        flags: {
          shortIntervalCacheDrop: false,
          compactionBefore: false,
          modelChanged: false,
          lowCache: Boolean(pPrompt >= 4000 && hitPct !== null && hitPct < 25),
          highContext: Boolean(pPrompt >= 150_000),
          slowLatency: pLatency >= 30_000,
          failed: !pOk,
        },
      });
    }
  }

  const hostEvents = [...transcriptEvents, ...standaloneProxyEvents];
  const externalTimeline = [];
  const nativeSummary = { count: 0, promptTokens: 0, cachedTokens: 0, completionTokens: 0, totalTokens: 0 };
  const externalSummary = { count: 0, okCount: 0, failedCount: 0, promptTokens: 0, cachedTokens: 0, completionTokens: 0, totalTokens: 0, savedMainTokens: 0 };

  for (const ev of hostEvents) {
    if (ev.isExternal) {
      externalSummary.count += 1;
      if (ev.ok) externalSummary.okCount += 1;
      else externalSummary.failedCount += 1;
      externalSummary.promptTokens += ev.promptTokens;
      externalSummary.cachedTokens += ev.cacheReadTokens;
      externalSummary.completionTokens += ev.outputTokens;
      externalSummary.totalTokens += ev.totalTokens;
      externalSummary.savedMainTokens += ev.savedMainTokens;
      externalTimeline.push({
        ts: ev.ts,
        ok: ev.ok,
        source: "main-session-external",
        mainSession: true,
        providerId: ev.providerId,
        model: ev.model,
        promptTokens: ev.promptTokens,
        totalTokens: ev.totalTokens,
        cachedTokens: ev.cacheReadTokens,
        durationMs: ev.latencyMs || 0,
        savedMainTokens: ev.savedMainTokens,
      });
    } else {
      nativeSummary.count += 1;
      nativeSummary.promptTokens += ev.promptTokens;
      nativeSummary.cachedTokens += ev.cacheReadTokens;
      nativeSummary.completionTokens += ev.outputTokens;
      nativeSummary.totalTokens += ev.totalTokens;
    }
  }
  externalTimeline.sort((a, b) => a.ts - b.ts);

  // 3. 可选合并外派编排任务流水
  const orchEvents = [];
  for (let i = 0; i < (orchestratorRuns || []).length; i++) {
    const r = orchestratorRuns[i];
    if (!r || typeof r !== "object") continue;
    const rTs = parseEntryTs(r.startedAt ?? r.createdAt ?? r.finishedAt ?? r.ts);
    if (!(rTs > 0)) continue;
    const pTok = Math.max(0, Math.floor(Number(r.usage?.promptTokens ?? r.promptTokens ?? 0) || 0));
    const cTok = Math.max(0, Math.floor(Number(r.usage?.completionTokens ?? r.completionTokens ?? 0) || 0));
    const cachedTok = Math.min(pTok, Math.max(0, Math.floor(Number(r.usage?.cachedTokens ?? r.usage?.cache_read_input_tokens ?? 0) || 0)));
    const totalTok = Math.max(0, Math.floor(Number(r.usage?.totalTokens ?? r.totalTokens ?? r.tokens ?? (pTok + cTok)) || 0));
    const dur = Math.max(0, Math.floor(Number(r.durationMs || 0) || 0));
    const ok = Boolean(r.ok || r.status === "completed" || r.status === "success");
    const hitPct = pTok > 0 ? Math.round((cachedTok / pTok) * 1000) / 10 : null;
    orchEvents.push({
      id: `orch:${r.id || r.runId || i}`,
      ts: rTs,
      convId: String(r.sessionId || r.id || r.runId || "orchestrator"),
      stepIndex: i,
      source: "orchestrator",
      isExternal: true,
      providerId: String(r.providerId || r.provider || "orchestrator"),
      model: String(r.model || "default"),
      prevModel: null,
      inputTokens: Math.max(0, pTok - cachedTok),
      cacheReadTokens: cachedTok,
      promptTokens: pTok,
      outputTokens: cTok,
      totalTokens: totalTok,
      cacheHitPercent: hitPct,
      latencyMs: dur > 0 ? dur : null,
      ok,
      savedMainTokens: Math.round(totalTok * 0.75),
      flags: {
        shortIntervalCacheDrop: false,
        compactionBefore: false,
        modelChanged: false,
        lowCache: Boolean(pTok >= 4000 && hitPct !== null && hitPct < 25),
        highContext: Boolean(pTok >= 150_000),
        slowLatency: dur >= 30_000,
        failed: !ok,
      },
    });
  }

  const requests = [...hostEvents, ...orchEvents].sort((a, b) => b.ts - a.ts);
  const anomalyCounts = computeAnomalyCounts(requests);
  const result = {
    mode: (proxyEntries || []).length > 0 ? "transcript+proxy" : "transcript-only",
    patchFreeReady: true,
    filesScanned: files.length,
    externalTimeline,
    nativeSummary,
    externalSummary,
    anomalyCounts,
    requests,
  };

  if (ttlMs > 0) {
    if (__memLedgerCache.size > 16) __memLedgerCache.clear();
    __memLedgerCache.set(memKey, { ts: now, value: result });
  }
  return result;
}

/**
 * 过滤并分页单次请求事件流。
 */
export function filterRequestEvents(
  requests,
  { sinceMs = 0, untilMs = 0, source = "all", anomaly = "", q = "", limit = 100, offset = 0 } = {}
) {
  const sMs = Number(sinceMs) || 0;
  const uMs = Number(untilMs) || 0;
  const src = String(source || "all").trim();
  const anom = String(anomaly || "").trim();
  const query = String(q || "").trim().toLowerCase();

  const timeAndSource = [];
  for (const ev of requests || []) {
    if (!ev) continue;
    if (sMs > 0 && ev.ts < sMs) continue;
    if (uMs > 0 && ev.ts > uMs) continue;
    if (src && src !== "all" && ev.source !== src) continue;
    if (query) {
      const hay = `${ev.model || ""}\n${ev.prevModel || ""}\n${ev.convId || ""}\n${ev.providerId || ""}`.toLowerCase();
      if (!hay.includes(query)) continue;
    }
    timeAndSource.push(ev);
  }

  const anomalyCounts = computeAnomalyCounts(timeAndSource);
  const finalList = anom
    ? timeAndSource.filter((ev) => {
        if (anom === "hostProxy") return ev.source === "host-proxy";
        if (anom === "hostNative") return ev.source === "host-native";
        if (anom === "orchestrator") return ev.source === "orchestrator";
        return Boolean(ev.flags && ev.flags[anom]);
      })
    : timeAndSource;

  const off = Math.max(0, Math.floor(Number(offset) || 0));
  const lim = Math.max(1, Math.min(300, Math.floor(Number(limit) || 100)));
  return {
    total: finalList.length,
    anomalyCounts,
    requests: finalList.slice(off, off + lim),
  };
}
