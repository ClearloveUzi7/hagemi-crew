// context-xray.mjs — Batch 2: Streaming, read-only Token X-Ray analyzer for Antigravity transcript.jsonl
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import readline from 'node:readline';

const HOOK_SIGNATURES = [
  ['hagemi-crew', /哈基米|hagemi-crew|auto-continue|Fake-green|极核零耗|强力协作|智能按需|已注入会话规则/i],
  ['lanxi-memory', /lanxi_memory_context|蓝汐|cg_recall/i],
  ['azure-compass', /苍蓝罗盘|POST-COMPACT REHYDRATION/i],
  ['agy-fast', /agy-fast|quick_outline|batch_search/i],
  ['agy-dart', /agy-dart/i],
  ['pstack', /\bpstack\b/i],
  ['soul-md', /Soul\.md|soul-md/i],
];

const OVERSIZED_BYTES = 8 * 1024;
const DEFAULT_BRAIN_DIR = join(homedir(), '.gemini', 'antigravity', 'brain');

function classifyHookSource(text) {
  const s = String(text || '');
  for (const [id, re] of HOOK_SIGNATURES) {
    if (re.test(s)) return id;
  }
  return 'system-other';
}

function splitSystemBlocks(content) {
  const s = String(content || '');
  const matches = s.match(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/g);
  return matches && matches.length ? matches : [s];
}

function estTokens(chars) {
  return Math.round(Math.max(0, Number(chars) || 0) / 3);
}

function readSessionTitle(fp) {
  let fd = -1;
  try {
    fd = openSync(fp, 'r');
    const buf = Buffer.allocUnsafe(16384);
    const bytesRead = readSync(fd, buf, 0, buf.length, 0);
    if (bytesRead <= 0) return '';
    const head = buf.subarray(0, bytesRead).toString('utf8');
    const lines = head.split(/\r?\n/);
    for (const ln of lines) {
      if (!ln || !ln.includes('"USER_INPUT"')) continue;
      let row;
      try { row = JSON.parse(ln); } catch { continue; }
      let txt = typeof row.content === 'string' ? row.content : '';
      const m = txt.match(/<USER_REQUEST>\s*([\s\S]*?)\s*(?:<\/USER_REQUEST>|$)/);
      if (m) txt = m[1];
      txt = txt.replace(/\s+/g, ' ').replace(/@\[[^\]]+\]/g, '').trim();
      if (!txt) continue;
      return txt.length > 36 ? txt.slice(0, 36) + '…' : txt;
    }
  } catch {}
  finally {
    if (fd !== -1) try { closeSync(fd); } catch {}
  }
  return '';
}

/**
 * List recent Antigravity sessions using statSync + first 16KB title sniff (never scans full bodies).
 */
export function listXraySessions({ brainDir = DEFAULT_BRAIN_DIR, limit = 10 } = {}) {
  if (!brainDir || !existsSync(brainDir)) return [];
  let entries = [];
  try {
    entries = readdirSync(brainDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const sessions = [];
  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name === '.' || ent.name === '..' || !/^[a-zA-Z0-9._-]+$/.test(ent.name)) continue;
    const fp = join(brainDir, ent.name, '.system_generated', 'logs', 'transcript.jsonl');
    try {
      const st = statSync(fp);
      if (!st.isFile() || st.size === 0) continue;
      sessions.push({
        id: ent.name,
        fp,
        size: st.size,
        mtimeMs: Math.round(st.mtimeMs),
      });
    } catch {}
  }
  sessions.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return sessions.slice(0, Math.max(1, Math.min(50, Number(limit) || 10))).map(({ fp, ...rest }) => ({
    ...rest,
    title: readSessionTitle(fp),
  }));
}

export function resolveSessionTranscriptPath(sessionId, brainDir = DEFAULT_BRAIN_DIR) {
  const id = String(sessionId || '').trim();
  if (!id || id === '.' || id === '..' || !/^[a-zA-Z0-9._-]+$/.test(id)) return '';
  const fp = join(brainDir, id, '.system_generated', 'logs', 'transcript.jsonl');
  return existsSync(fp) ? fp : '';
}

function buildSuggestions({ hookSources, dupSummary, oversizedSummary, cacheDrops }) {
  const tips = [];
  const topHook = hookSources[0];
  const topHookBytes = Number(topHook?.bytes ?? topHook?.chars ?? 0);
  if (topHook && topHookBytes >= 20000) {
    tips.push(`钩子来源「${topHook.source}」累计注入 ${Math.round(topHookBytes / 1024)} KB（${topHook.count} 次），建议检查是否可去重、瘦身或按需启用。`);
  }
  if (dupSummary.extraReads >= 3) {
    tips.push(`检测到同一文件重复读取 ${dupSummary.extraReads} 次（涉及 ${dupSummary.uniqueDupFiles} 个文件，基于未截断调用下界估算），建议确认 read-dedup-guard 已开启或改为按行区间读取。`);
  }
  if (oversizedSummary.count >= 3) {
    tips.push(`出现 ${oversizedSummary.count} 条 >8 KB 的超大工具回包（共 ${Math.round(oversizedSummary.totalBytes / 1024)} KB），建议对日志/检索命令加过滤或分页。`);
  }
  if (cacheDrops.length > 0) {
    tips.push(`发现 ${cacheDrops.length} 处上下文缓存断崖（命中率骤降），通常由切换模型、长间隔过期或加载多张大图引发。`);
  }
  if (!tips.length) {
    tips.push('当前会话注入、重复读与大回包均处于健康范围。');
  }
  return tips.slice(0, 4);
}

/**
 * Analyze a transcript.jsonl stream without loading the whole file into memory.
 */
export async function analyzeTranscriptStream(inputStream, { sessionId = 'unknown', size = 0, mtimeMs = 0 } = {}) {
  const rl = readline.createInterface({ input: inputStream, crlfDelay: Infinity });
  const hookMap = new Map();
  const fileReads = new Map();
  const oversized = [];
  const cacheCurve = [];
  const cacheDrops = [];

  let lines = 0;
  let hookBytes = 0;
  let dialogBytes = 0;
  let oversizedBytes = 0;
  let truncatedToolCalls = 0;
  let prevHitRate = null;

  for await (const rawLine of rl) {
    if (!rawLine || !rawLine.trim()) continue;
    lines++;
    let row;
    try {
      row = JSON.parse(rawLine);
    } catch {
      continue;
    }

    const type = String(row.type || '').toUpperCase();
    const content = typeof row.content === 'string' ? row.content : (row.content ? JSON.stringify(row.content) : '');
    const contentBytes = Buffer.byteLength(content, 'utf8');
    const isTruncated = Array.isArray(row.truncated_fields) && row.truncated_fields.length > 0;

    // 1. Hook / system message attribution (split per <SYSTEM_MESSAGE> block, counted in UTF-8 bytes)
    if (type === 'SYSTEM_MESSAGE' || content.includes('<SYSTEM_MESSAGE>')) {
      const blocks = splitSystemBlocks(content);
      for (const blk of blocks) {
        const blkBytes = Buffer.byteLength(blk, 'utf8');
        const src = classifyHookSource(blk);
        const cur = hookMap.get(src) || { source: src, count: 0, chars: 0, bytes: 0 };
        cur.count++;
        cur.chars += blk.length;
        cur.bytes += blkBytes;
        hookMap.set(src, cur);
        hookBytes += blkBytes;
      }
    } else if (type === 'GENERIC' || type === 'TOOL_RESPONSE' || type === 'COMMAND_STATUS') {
      if (contentBytes > OVERSIZED_BYTES) {
        oversizedBytes += contentBytes;
        oversized.push({ step: row.step_index ?? lines, type, bytes: contentBytes });
      } else {
        dialogBytes += contentBytes;
      }
    } else {
      dialogBytes += contentBytes;
    }

    // 2. Duplicate file read detection (lower-bound on non-truncated tool_calls)
    if (Array.isArray(row.tool_calls)) {
      if (isTruncated && row.truncated_fields.includes('tool_calls')) truncatedToolCalls++;
      for (const tc of row.tool_calls) {
        const fn = String(tc?.name || tc?.function?.name || '').toLowerCase();
        if (fn !== 'read_file' && fn !== 'view_file') continue;
        const args = tc?.arguments || tc?.args || tc?.input || tc?.function?.arguments;
        let obj = args;
        if (typeof args === 'string') {
          try { obj = JSON.parse(args); } catch { obj = null; }
        }
        const target = String(obj?.Path || obj?.path || obj?.AbsolutePath || '').trim();
        if (!target) continue;
        const key = target.replace(/\\/g, '/').toLowerCase();
        const cur = fileReads.get(key) || { path: target, count: 0 };
        cur.count++;
        fileReads.set(key, cur);
      }
    }

    // 3. Token growth & cache-drop detection
    const inTok = Number(row.input_tokens);
    const cacheTok = Number(row.cache_read_tokens);
    if (Number.isFinite(inTok) && Number.isFinite(cacheTok) && (inTok + cacheTok) > 0) {
      const total = inTok + cacheTok;
      const hitRate = Math.round((cacheTok / total) * 1000) / 10;
      const step = row.step_index ?? lines;
      cacheCurve.push({ step, totalTokens: total, cacheReadTokens: cacheTok, hitRatePct: hitRate });
      if (prevHitRate !== null && prevHitRate >= 50 && hitRate < 35 && (prevHitRate - hitRate) >= 30) {
        cacheDrops.push({ step, fromPct: prevHitRate, toPct: hitRate });
      }
      prevHitRate = hitRate;
    }
  }

  const hookSources = [...hookMap.values()]
    .map(x => ({ ...x, estTokens: estTokens(x.chars) }))
    .sort((a, b) => b.bytes - a.bytes);

  const dupFiles = [...fileReads.values()]
    .filter(x => x.count >= 2)
    .sort((a, b) => b.count - a.count);
  const extraReads = dupFiles.reduce((s, x) => s + (x.count - 1), 0);
  const dupEstBytes = extraReads * 3600; // heuristic avg UTF-8 bytes per re-read

  oversized.sort((a, b) => b.bytes - a.bytes);

  const totalBytes = Math.max(1, hookBytes + dialogBytes + dupEstBytes + oversizedBytes);
  const breakdown = {
    hookPct: Math.round((hookBytes / totalBytes) * 1000) / 10,
    dupReadPct: Math.round((dupEstBytes / totalBytes) * 1000) / 10,
    oversizedPct: Math.round((oversizedBytes / totalBytes) * 1000) / 10,
    dialogPct: Math.max(0, Math.round((dialogBytes / totalBytes) * 1000) / 10),
    hookBytes,
    dialogBytes,
    dupEstBytes,
    oversizedBytes,
  };

  // Downsample curve to max 60 points for compact payload
  const stepStride = Math.max(1, Math.ceil(cacheCurve.length / 60));
  const sampledCurve = cacheCurve.filter((_, i) => i % stepStride === 0 || i === cacheCurve.length - 1);

  const dupSummary = {
    uniqueDupFiles: dupFiles.length,
    extraReads,
    truncatedToolCalls,
    note: '基于未截断调用（下界估算）',
    topFiles: dupFiles.slice(0, 8),
  };
  const oversizedSummary = {
    count: oversized.length,
    totalBytes: oversizedBytes,
    topSteps: oversized.slice(0, 5),
  };

  return {
    sessionId,
    size,
    mtimeMs,
    lines,
    breakdown,
    hookSources: hookSources.slice(0, 10),
    dupReads: dupSummary,
    oversized: oversizedSummary,
    cacheCurve: sampledCurve,
    cacheDrops: cacheDrops.slice(0, 10),
    suggestions: buildSuggestions({ hookSources, dupSummary, oversizedSummary, cacheDrops }),
  };
}

/**
 * Cached wrapper keyed by { size, mtimeMs } for fast repeated UI loads (<20ms on cache hit).
 */
export async function analyzeSessionXray(sessionId, { brainDir = DEFAULT_BRAIN_DIR, cacheFile = '' } = {}) {
  const fp = resolveSessionTranscriptPath(sessionId, brainDir);
  if (!fp) return null;
  const st = statSync(fp);
  const meta = { sessionId, size: st.size, mtimeMs: Math.round(st.mtimeMs) };

  let cache = {};
  if (cacheFile && existsSync(cacheFile)) {
    try { cache = JSON.parse(readFileSync(cacheFile, 'utf8')) || {}; } catch { cache = {}; }
  }
  const hit = cache[sessionId];
  if (hit && hit.size === meta.size && hit.mtimeMs === meta.mtimeMs && hit.data) {
    return { ...hit.data, cached: true };
  }

  const data = await analyzeTranscriptStream(createReadStream(fp, { encoding: 'utf8' }), meta);
  if (cacheFile) {
    cache[sessionId] = { size: meta.size, mtimeMs: meta.mtimeMs, data };
    // Keep cache bounded to 20 most recent entries
    const keys = Object.keys(cache);
    if (keys.length > 20) {
      keys.sort((a, b) => (cache[b]?.mtimeMs || 0) - (cache[a]?.mtimeMs || 0));
      for (const k of keys.slice(20)) delete cache[k];
    }
    try {
      mkdirSync(join(cacheFile, '..'), { recursive: true });
      writeFileSync(cacheFile, JSON.stringify(cache), 'utf8');
    } catch {}
  }
  return { ...data, cached: false };
}
