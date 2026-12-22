import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, statSync, writeFileSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function classifyHostModelGroup(modelName) {
  const m = String(modelName || '').toLowerCase();
  if (m.includes('gemini')) return { providerId: 'host:gemini', group: 'Gemini' };
  if (m.includes('claude')) return { providerId: 'host:claude', group: 'Claude' };
  if (m.startsWith('custom-')) return { providerId: 'host:custom', group: 'Custom' };
  return { providerId: 'host:other', group: 'Other' };
}

function percentile(values, p) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

export function computeEstCost({ promptTokens = 0, cachedTokens = 0, completionTokens = 0 }, pricing) {
  if (!pricing || typeof pricing !== 'object') return null;
  const inPrice = Number(pricing.inputPer1M ?? pricing.input ?? NaN);
  const outPrice = Number(pricing.outputPer1M ?? pricing.output ?? NaN);
  const hasIn = Number.isFinite(inPrice);
  const hasOut = Number.isFinite(outPrice);
  if (!hasIn && !hasOut) return null;
  const cachedRaw = pricing.cachedInputPer1M ?? pricing.cached;
  const cachedPrice = Number.isFinite(Number(cachedRaw)) && cachedRaw !== '' && cachedRaw !== null && cachedRaw !== undefined
    ? Number(cachedRaw)
    : (hasIn ? inPrice : 0);
  const cached = Math.max(0, Number(cachedTokens) || 0);
  const prompt = Math.max(0, Number(promptTokens) || 0);
  const uncached = Math.max(0, prompt - cached);
  const comp = Math.max(0, Number(completionTokens) || 0);
  const amount =
    (uncached / 1e6) * (hasIn ? inPrice : 0) +
    (cached / 1e6) * cachedPrice +
    (comp / 1e6) * (hasOut ? outPrice : 0);
  return {
    amount: Math.round(amount * 1e6) / 1e6,
    currency: String(pricing.currency || 'CNY'),
  };
}

function parseEntryTs(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string' && value.trim()) {
    const num = Number(value);
    if (Number.isFinite(num) && num > 0) return num;
    const ms = Date.parse(value);
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  return 0;
}

export function aggregateTranscriptModels(lines) {
  const map = new Map();
  let plannerRows = 0;
  let tokenRows = 0;
  let minTs = 0;
  let maxTs = 0;
  for (const rawLine of lines || []) {
    let row = rawLine;
    if (typeof rawLine === 'string') {
      const t = rawLine.trim();
      if (!t) continue;
      try {
        row = JSON.parse(t);
      } catch {
        continue;
      }
    }
    if (!row || typeof row !== 'object') continue;
    const isPlanner = row.type === 'PLANNER_RESPONSE' || row.source === 'MODEL';
    if (!isPlanner) continue;
    const model = String(row.model || row.model_name || row.modelName || '').trim();
    const inTok = Number(row.input_tokens ?? row.usage?.input_tokens ?? row.usage?.prompt_tokens ?? 0);
    const cacheRead = Number(row.cache_read_tokens ?? row.usage?.cache_read_tokens ?? row.usage?.cached_tokens ?? 0);
    const outTok = Number(row.output_tokens ?? row.usage?.output_tokens ?? row.usage?.completion_tokens ?? 0);
    const hasTokens = inTok > 0 || cacheRead > 0 || outTok > 0;
    plannerRows += 1;
    if (!hasTokens) continue;
    tokenRows += 1;
    const ts = parseEntryTs(row.created_at ?? row.timestamp ?? row.ts);
    if (ts > 0) {
      if (!minTs || ts < minTs) minTs = ts;
      if (ts > maxTs) maxTs = ts;
    }
    const modelName = model || 'unknown';
    const { providerId } = classifyHostModelGroup(modelName);
    const key = `${providerId} / ${modelName}`;
    let bucket = map.get(key);
    if (!bucket) {
      bucket = {
        key,
        source: 'host',
        providerId,
        model: modelName,
        count: 0,
        ok: 0,
        promptTokens: 0,
        cachedTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        totalMs: 0,
        minTs: 0,
        maxTs: 0,
        byHour: {},
      };
      map.set(key, bucket);
    }
    const promptTokens = Math.max(0, inTok) + Math.max(0, cacheRead);
    const cachedTokens = Math.max(0, cacheRead);
    const completionTokens = Math.max(0, outTok);
    const totalTokens = promptTokens + completionTokens;
    bucket.count += 1;
    bucket.ok += 1;
    bucket.promptTokens += promptTokens;
    bucket.cachedTokens += cachedTokens;
    bucket.completionTokens += completionTokens;
    bucket.totalTokens += totalTokens;
    if (ts > 0) {
      if (!bucket.minTs || ts < bucket.minTs) bucket.minTs = ts;
      if (ts > bucket.maxTs) bucket.maxTs = ts;
      const hk = String(Math.floor(ts / 3600000) * 3600000);
      const h = bucket.byHour[hk] || (bucket.byHour[hk] = [0, 0, 0, 0, 0]);
      h[0] += 1;
      h[1] += promptTokens;
      h[2] += cachedTokens;
      h[3] += completionTokens;
      h[4] += totalTokens;
    }
  }
  return {
    plannerRows,
    tokenRows,
    minTs,
    maxTs,
    models: Array.from(map.values()).map((b) => ({
      key: b.key,
      source: 'host',
      providerId: b.providerId,
      model: b.model,
      count: b.count,
      ok: b.ok,
      promptTokens: b.promptTokens,
      cachedTokens: b.cachedTokens,
      completionTokens: b.completionTokens,
      totalTokens: b.totalTokens,
      totalMs: b.totalMs,
      minTs: b.minTs,
      maxTs: b.maxTs,
      byHour: b.byHour,
    })),
  };
}

function mergeHostModelEntries(list, { sinceMs = 0, untilMs = 0 } = {}) {
  const hasFilter = (sinceMs > 0) || (untilMs > 0);
  const map = new Map();
  let minTs = 0;
  let maxTs = 0;
  for (const m of list || []) {
    if (!m || !m.key) continue;
    let count = 0;
    let ok = 0;
    let promptTokens = 0;
    let cachedTokens = 0;
    let completionTokens = 0;
    let totalTokens = 0;
    let mMin = 0;
    let mMax = 0;
    if (hasFilter && m.byHour && typeof m.byHour === 'object') {
      for (const [hk, arr] of Object.entries(m.byHour)) {
        const hTs = Number(hk);
        if (!Number.isFinite(hTs)) continue;
        if (sinceMs > 0 && hTs + 3600000 - 1 < sinceMs) continue;
        if (untilMs > 0 && hTs > untilMs) continue;
        count += Number(arr[0] || 0);
        ok += Number(arr[0] || 0);
        promptTokens += Number(arr[1] || 0);
        cachedTokens += Number(arr[2] || 0);
        completionTokens += Number(arr[3] || 0);
        totalTokens += Number(arr[4] || 0);
        if (!mMin || hTs < mMin) mMin = hTs;
        if (hTs > mMax) mMax = hTs;
      }
      if (count === 0) continue;
    } else if (hasFilter) {
      continue;
    } else {
      count = Number(m.count || 0);
      ok = Number(m.ok || 0);
      promptTokens = Number(m.promptTokens || 0);
      cachedTokens = Number(m.cachedTokens || 0);
      completionTokens = Number(m.completionTokens || 0);
      totalTokens = Number(m.totalTokens || 0);
      mMin = Number(m.minTs || 0);
      mMax = Number(m.maxTs || 0);
    }
    if (mMin > 0 && (!minTs || mMin < minTs)) minTs = mMin;
    if (mMax > maxTs) maxTs = mMax;
    let bucket = map.get(m.key);
    if (!bucket) {
      bucket = {
        key: m.key,
        source: 'host',
        providerId: m.providerId || 'host:other',
        model: m.model || 'unknown',
        count: 0,
        ok: 0,
        promptTokens: 0,
        cachedTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        totalMs: 0,
      };
      map.set(m.key, bucket);
    }
    bucket.count += count;
    bucket.ok += ok;
    bucket.promptTokens += promptTokens;
    bucket.cachedTokens += cachedTokens;
    bucket.completionTokens += completionTokens;
    bucket.totalTokens += totalTokens;
    bucket.totalMs += Number(m.totalMs || 0);
  }
  return { models: Array.from(map.values()), minTs, maxTs };
}

function* iterFileLinesSync(fp, chunkBytes = 256 * 1024) {
  let fd = -1;
  try {
    fd = openSync(fp, 'r');
    const buf = Buffer.allocUnsafe(chunkBytes);
    const dec = new StringDecoder('utf8');
    let carry = '';
    while (true) {
      const n = readSync(fd, buf, 0, chunkBytes, null);
      if (n <= 0) break;
      const chunk = carry + dec.write(buf.subarray(0, n));
      const parts = chunk.split(/\r?\n/);
      carry = parts.pop() || '';
      for (const ln of parts) yield ln;
    }
    carry += dec.end();
    if (carry) yield carry;
  } finally {
    if (fd !== -1) try { closeSync(fd); } catch {}
  }
}

export function readHostTranscriptModels({ brainDir, cacheFile, maxFiles = 20, sinceMs = 0, untilMs = 0 } = {}) {
  const root = brainDir || join(homedir(), '.gemini', 'antigravity', 'brain');
  const empty = { coverage: { plannerRows: 0, tokenRows: 0, filesScanned: 0 }, dateRange: { minTs: 0, maxTs: 0 }, models: [] };
  if (!existsSync(root)) return empty;

  let cache = {};
  if (cacheFile && existsSync(cacheFile)) {
    try {
      const parsed = JSON.parse(readFileSync(cacheFile, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) cache = parsed;
    } catch {
      cache = {};
    }
  }

  let files = [];
  try {
    for (const ent of readdirSync(root, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const fp = join(root, ent.name, '.system_generated', 'logs', 'transcript.jsonl');
      if (!existsSync(fp)) continue;
      try {
        const st = statSync(fp);
        files.push({ fp, size: st.size, mtimeMs: st.mtimeMs });
      } catch { /* ignore unreadable file */ }
    }
  } catch {
    return empty;
  }

  files.sort((a, b) => b.mtimeMs - a.mtimeMs);
  files = files.slice(0, Math.max(1, Number(maxFiles) || 20));

  let dirty = false;
  let plannerRows = 0;
  let tokenRows = 0;
  const collected = [];
  const activeKeys = new Set();

  for (const f of files) {
    activeKeys.add(f.fp);
    const cached = cache[f.fp];
    let entry;
    if (cached && cached.v === 2 && cached.size === f.size && cached.mtimeMs === f.mtimeMs && Array.isArray(cached.models)) {
      entry = cached;
    } else {
      try {
        const agg = aggregateTranscriptModels(iterFileLinesSync(f.fp));
        entry = {
          v: 2,
          size: f.size,
          mtimeMs: f.mtimeMs,
          plannerRows: agg.plannerRows,
          tokenRows: agg.tokenRows,
          minTs: agg.minTs,
          maxTs: agg.maxTs,
          models: agg.models,
        };
        cache[f.fp] = entry;
        dirty = true;
      } catch {
        continue;
      }
    }
    plannerRows += Number(entry.plannerRows || 0);
    tokenRows += Number(entry.tokenRows || 0);
    for (const m of entry.models) collected.push(m);
  }

  for (const k of Object.keys(cache)) {
    if (!activeKeys.has(k)) {
      delete cache[k];
      dirty = true;
    }
  }

  if (dirty && cacheFile) {
    try {
      mkdirSync(join(cacheFile, '..'), { recursive: true });
      writeFileSync(cacheFile, JSON.stringify(cache), 'utf8');
    } catch { /* never break /api/orch/state */ }
  }

  const merged = mergeHostModelEntries(collected, { sinceMs: Number(sinceMs) || 0, untilMs: Number(untilMs) || 0 });
  return {
    coverage: { plannerRows, tokenRows, filesScanned: files.length },
    dateRange: { minTs: merged.minTs, maxTs: merged.maxTs },
    models: merged.models,
  };
}

export function buildModelComparison({ externalRuns = [], hostModels = [], pricingByProvider = {}, sinceMs = 0, untilMs = 0 } = {}) {
  const map = new Map();
  const sMs = Number(sinceMs) || 0;
  const uMs = Number(untilMs) || 0;

  for (const r of externalRuns || []) {
    if (!r || typeof r !== 'object') continue;
    const rTs = parseEntryTs(r.startedAt ?? r.createdAt ?? r.finishedAt ?? r.ts ?? r.timestamp);
    if (sMs > 0 && rTs > 0 && rTs < sMs) continue;
    if (uMs > 0 && rTs > 0 && rTs > uMs) continue;
    if ((sMs > 0 || uMs > 0) && rTs === 0) continue;
    const providerId = String(r.providerId || r.provider || 'unknown');
    const model = String(r.model || 'default');
    const key = `${providerId} / ${model}`;
    let b = map.get(key);
    if (!b) {
      b = {
        key,
        source: 'external',
        providerId,
        model,
        count: 0,
        ok: 0,
        totalMs: 0,
        durations: [],
        ttfts: [],
        promptTokens: 0,
        cachedTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        tpsSum: 0,
        tpsCount: 0,
        savedMainTokens: 0,
      };
      map.set(key, b);
    }
    b.count += 1;
    if (r.ok || r.status === 'completed' || r.status === 'success') b.ok += 1;
    const dur = Number(r.durationMs || 0);
    if (Number.isFinite(dur) && dur > 0) {
      b.totalMs += dur;
      b.durations.push(dur);
    }
    const ttft = Number(r.ttftMs ?? r.usage?.ttftMs);
    if (Number.isFinite(ttft) && ttft > 0) b.ttfts.push(ttft);

    const promptTok = Number(r.promptTokens ?? r.usage?.promptTokens ?? r.usage?.inputTokens ?? 0);
    const cachedTok = Number(r.cachedTokens ?? r.usage?.cachedTokens ?? r.usage?.cacheReadTokens ?? 0);
    const compTok = Number(r.completionTokens ?? r.usage?.completionTokens ?? r.usage?.outputTokens ?? 0);
    const totalTokRaw = Number(r.totalTokens ?? r.tokens ?? r.usage?.totalTokens ?? 0);
    const totalTok = totalTokRaw > 0 ? totalTokRaw : (promptTok + compTok);

    b.promptTokens += Math.max(0, promptTok);
    b.cachedTokens += Math.max(0, cachedTok);
    b.completionTokens += Math.max(0, compTok);
    b.totalTokens += Math.max(0, totalTok);

    if (dur > 0 && compTok > 0) {
      b.tpsSum += compTok / (dur / 1000);
      b.tpsCount += 1;
    }
    b.savedMainTokens += Math.round(Math.max(0, totalTok) * 0.75);
  }

  const rows = [];
  for (const b of map.values()) {
    const cacheHitRatePct = b.promptTokens > 0 ? round1((b.cachedTokens / b.promptTokens) * 100) : null;
    const avgMs = b.durations.length > 0 ? Math.round(b.totalMs / b.durations.length) : null;
    const p95Ms = percentile(b.durations, 95);
    const avgTtftMs = b.ttfts.length > 0 ? Math.round(b.ttfts.reduce((a, x) => a + x, 0) / b.ttfts.length) : null;
    const avgTps = b.tpsCount > 0 ? round1(b.tpsSum / b.tpsCount) : null;
    const estCost = computeEstCost(
      { promptTokens: b.promptTokens, cachedTokens: b.cachedTokens, completionTokens: b.completionTokens },
      pricingByProvider[b.providerId]
    );
    rows.push({
      key: b.key,
      source: 'external',
      providerId: b.providerId,
      model: b.model,
      count: b.count,
      ok: b.ok,
      successRatePct: Math.round((b.ok * 100) / Math.max(1, b.count)),
      totalMs: b.totalMs,
      avgMs,
      p95Ms,
      avgTtftMs,
      avgTps,
      promptTokens: b.promptTokens,
      cachedTokens: b.cachedTokens,
      completionTokens: b.completionTokens,
      totalTokens: b.totalTokens,
      tokens: b.totalTokens,
      cacheHitRatePct,
      savedMainTokens: b.savedMainTokens,
      estCost,
    });
  }

  for (const h of hostModels || []) {
    if (!h) continue;
    const promptTokens = Number(h.promptTokens || 0);
    const cachedTokens = Number(h.cachedTokens || 0);
    const completionTokens = Number(h.completionTokens || 0);
    const totalTokens = Number(h.totalTokens || (promptTokens + completionTokens));
    const count = Number(h.count || 0);
    const ok = Number(h.ok ?? count);
    rows.push({
      key: h.key || `${h.providerId || 'host:other'} / ${h.model || 'unknown'}`,
      source: 'host',
      providerId: h.providerId || 'host:other',
      model: h.model || 'unknown',
      count,
      ok,
      successRatePct: count > 0 ? Math.round((ok * 100) / count) : 100,
      totalMs: Number(h.totalMs || 0),
      avgMs: null,
      p95Ms: null,
      avgTtftMs: null,
      avgTps: null,
      promptTokens,
      cachedTokens,
      completionTokens,
      totalTokens,
      tokens: totalTokens,
      cacheHitRatePct: promptTokens > 0 ? round1((cachedTokens / promptTokens) * 100) : null,
      savedMainTokens: 0,
      estCost: computeEstCost(
        { promptTokens, cachedTokens, completionTokens },
        pricingByProvider[h.providerId]
      ),
    });
  }

  rows.sort((a, b) => (b.totalTokens || 0) - (a.totalTokens || 0) || (b.count || 0) - (a.count || 0));
  return rows;
}
