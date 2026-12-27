// context-xray.mjs — Batch 2: Streaming, read-only Token X-Ray analyzer for Antigravity transcript.jsonl
import { createRequire } from 'node:module';
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import readline from 'node:readline';

const require = createRequire(import.meta.url);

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
const DEFAULT_ANNOTATIONS_DIR = join(homedir(), '.gemini', 'antigravity', 'annotations');
const DEFAULT_SUMMARIES_DB = join(homedir(), '.gemini', 'antigravity', 'conversation_summaries.db');
const UNASSIGNED_PROJECT = '未归类';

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

function unescapePbtxtString(raw) {
  return String(raw || '')
    .replace(/\\(["nt\\])/g, (_, ch) => (ch === 'n' || ch === 't' ? ' ' : ch))
    .trim();
}

export function readAnnotationTitle(sessionId, annotationsDir = DEFAULT_ANNOTATIONS_DIR) {
  if (!annotationsDir || !sessionId || sessionId === '.' || sessionId === '..' || !/^[a-zA-Z0-9._-]+$/.test(sessionId)) return '';
  const fp = join(annotationsDir, `${sessionId}.pbtxt`);
  if (!existsSync(fp)) return '';
  try {
    const txt = readFileSync(fp, 'utf8');
    const m = txt.match(/(?:^|\s)title:\s*"((?:\\.|[^"\\])*)"/);
    return m ? unescapePbtxtString(m[1]) : '';
  } catch {
    return '';
  }
}

function decodeWorkspaceProject(workspaceUris) {
  if (!workspaceUris) return '';
  try {
    const arr = typeof workspaceUris === 'string' ? JSON.parse(workspaceUris) : workspaceUris;
    const first = Array.isArray(arr) ? String(arr[0] || '') : '';
    if (!first) return '';
    const cleaned = decodeURIComponent(first).replace(/\/+$/, '');
    const parts = cleaned.split('/').filter(Boolean);
    return parts.length ? parts[parts.length - 1] : '';
  } catch {
    return '';
  }
}

function parseTimestampMs(val) {
  if (typeof val === 'bigint') {
    const n = Number(val / 1000000n);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  }
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    if (val > 1e15) return Math.round(val / 1e6);
    if (val > 1e12) return Math.round(val);
    return Math.round(val * 1000);
  }
  const s = String(val || '').trim();
  if (/^\d{15,}$/.test(s)) return Math.round(Number(s.slice(0, -6)));
  if (/^\d{12,14}$/.test(s)) return Math.round(Number(s));
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
}

export function loadSummariesMetadata(dbPath = DEFAULT_SUMMARIES_DB) {
  const map = new Map();
  if (!dbPath || !existsSync(dbPath)) return map;
  let db;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const ftsRows = db.prepare(
        'SELECT conversation_id, title, project, CAST(last_modified_time AS TEXT) AS last_modified_time, archived FROM conversations_fts WHERE chunk_index = -1'
      ).all();
      for (const r of ftsRows) {
        const id = String(r?.conversation_id || '').trim();
        if (!id) continue;
        map.set(id, {
          title: String(r?.title || '').trim(),
          project: String(r?.project || '').trim(),
          lastModifiedMs: parseTimestampMs(r?.last_modified_time),
          archived: Boolean(r?.archived),
          nestingDepth: 0,
        });
      }
    } catch {}
    try {
      const sumRows = db.prepare(
        'SELECT conversation_id, title, workspace_uris, last_modified_time, nesting_depth FROM conversation_summaries'
      ).all();
      for (const r of sumRows) {
        const id = String(r?.conversation_id || '').trim();
        if (!id) continue;
        const prev = map.get(id) || { title: '', project: '', lastModifiedMs: 0, archived: false, nestingDepth: 0 };
        const sumTitle = String(r?.title || '').trim();
        const sumProject = prev.project || decodeWorkspaceProject(r?.workspace_uris);
        const sumMs = parseTimestampMs(r?.last_modified_time);
        map.set(id, {
          title: prev.title || sumTitle,
          project: sumProject,
          lastModifiedMs: Math.max(prev.lastModifiedMs || 0, sumMs),
          archived: prev.archived,
          nestingDepth: Number(r?.nesting_depth) || 0,
        });
      }
    } catch {}
  } catch {
    return map;
  } finally {
    if (db) try { db.close(); } catch {}
  }
  return map;
}

export function groupXraySessions(sessions) {
  const buckets = new Map();
  for (const s of Array.isArray(sessions) ? sessions : []) {
    const project = String(s?.project || '').trim() || UNASSIGNED_PROJECT;
    const cur = buckets.get(project) || { project, count: 0, totalBytes: 0, latestMtimeMs: 0, sessions: [] };
    cur.count++;
    cur.totalBytes += Number(s.size) || 0;
    if ((Number(s.mtimeMs) || 0) > cur.latestMtimeMs) cur.latestMtimeMs = Number(s.mtimeMs) || 0;
    cur.sessions.push(s);
    buckets.set(project, cur);
  }
  const groups = [...buckets.values()];
  for (const g of groups) {
    g.sessions.sort((a, b) => (Number(b.mtimeMs) || 0) - (Number(a.mtimeMs) || 0));
  }
  groups.sort((a, b) => b.latestMtimeMs - a.latestMtimeMs);
  return groups;
}

/**
 * List Antigravity sessions with read-only DB/annotation metadata, search, and project grouping.
 */
export function listXraySessions({
  brainDir = DEFAULT_BRAIN_DIR,
  annotationsDir = DEFAULT_ANNOTATIONS_DIR,
  summariesDbPath = DEFAULT_SUMMARIES_DB,
  limit = 10,
  q = '',
  includeSubagents = false,
} = {}) {
  if (!brainDir || !existsSync(brainDir)) return [];
  let entries = [];
  try {
    entries = readdirSync(brainDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const query = String(q || '').trim().toLowerCase();
  const maxItems = Math.max(1, Math.min(300, Number(limit) || 10));
  const metaMap = loadSummariesMetadata(summariesDbPath);
  const candidates = [];

  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name === '.' || ent.name === '..' || !/^[a-zA-Z0-9._-]+$/.test(ent.name)) continue;
    const fp = join(brainDir, ent.name, '.system_generated', 'logs', 'transcript.jsonl');
    let st;
    try {
      st = statSync(fp);
      if (!st.isFile() || st.size === 0) continue;
    } catch {
      continue;
    }
    const meta = metaMap.get(ent.name);
    if (!includeSubagents && meta && meta.nestingDepth > 0 && !(query && ent.name.toLowerCase().includes(query))) {
      continue;
    }
    const annTitle = readAnnotationTitle(ent.name, annotationsDir);
    const title = annTitle || meta?.title || '';
    const project = meta?.project || UNASSIGNED_PROJECT;
    const mtimeMs = Math.max(Math.round(st.mtimeMs), meta?.lastModifiedMs || 0);
    if (query) {
      const hay = `${ent.name}\n${title}\n${project}`.toLowerCase();
      if (!hay.includes(query)) continue;
    }
    candidates.push({
      id: ent.name,
      fp,
      size: st.size,
      mtimeMs,
      title,
      project,
      archived: Boolean(meta?.archived),
      isSubagent: Boolean(meta && meta.nestingDepth > 0),
    });
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates.slice(0, maxItems).map(({ fp, title, ...rest }) => ({
    ...rest,
    title: title || readSessionTitle(fp),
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

const CAT10_META = [
  ['assistantReply', '助手回复', 'Assistant', '#10b981'],
  ['toolResults', '工具结果', 'Tool results', '#f59e0b'],
  ['userMessages', '用户消息', 'User messages', '#38bdf8'],
  ['subagentNotices', '子代理通知', 'Subagent notices', '#a78bfa'],
  ['compactionSummary', '压缩摘要', 'Compaction', '#fb7185'],
  ['systemPrompt', '系统提示', 'System prompt', '#64748b'],
  ['systemTools', '系统工具', 'System tools', '#60a5fa'],
  ['mcpTools', 'MCP 工具', 'MCP tools', '#c084fc'],
  ['skills', 'Skills 载荷', 'Skills', '#2dd4bf'],
  ['userRules', '规则与钩子', 'Rules & hooks', '#818cf8'],
];

function classifySystemBlockCategory10(blk) {
  const s = String(blk || '');
  if (/<CONTEXT_SUMMARY>|POST-COMPACT REHYDRATION/i.test(s)) return 'compactionSummary';
  if (/\[Message\]\s*timestamp=|BROWSER_HOST_FACTS|subagent/i.test(s)) return 'subagentNotices';
  if (/<skills>|SKILL\.md/i.test(s)) return 'skills';
  if (/<mcp_servers>|mcp_servers/i.test(s)) return 'mcpTools';
  if (/<identity>|<guidelines>|<plan_execute_protocol>|<communication_style>/i.test(s)) return 'systemPrompt';
  return 'userRules';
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
  const cat10Bytes = Object.fromEntries(CAT10_META.map(([id]) => [id, 0]));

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
        const catId = classifySystemBlockCategory10(blk);
        cat10Bytes[catId] += blkBytes;
      }
    } else if (type === 'CHECKPOINT') {
      cat10Bytes.compactionSummary += contentBytes;
      dialogBytes += contentBytes;
    } else if (type === 'USER_INPUT') {
      let userText = content;
      if (/<CONTEXT_SUMMARY>|POST-COMPACT REHYDRATION/i.test(content)) {
        cat10Bytes.compactionSummary += contentBytes;
      } else {
        const reqMatch = content.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/);
        if (reqMatch) userText = reqMatch[1];
        cat10Bytes.userMessages += Buffer.byteLength(userText, 'utf8');
      }
      dialogBytes += contentBytes;
    } else if (type === 'PLANNER_RESPONSE' || row.source === 'MODEL') {
      const thoughtStr = typeof row.thought === 'string' ? row.thought : '';
      cat10Bytes.assistantReply += contentBytes + Buffer.byteLength(thoughtStr, 'utf8');
      dialogBytes += contentBytes;
    } else if (type === 'GENERIC' || type === 'TOOL_RESPONSE' || type === 'COMMAND_STATUS') {
      cat10Bytes.toolResults += contentBytes;
      if (contentBytes > OVERSIZED_BYTES) {
        oversizedBytes += contentBytes;
        oversized.push({ step: row.step_index ?? lines, type, bytes: contentBytes });
      } else {
        dialogBytes += contentBytes;
      }
    } else {
      dialogBytes += contentBytes;
    }

    // 2. Duplicate file read detection & tool schema attribution (lower-bound on non-truncated tool_calls)
    if (Array.isArray(row.tool_calls)) {
      if (isTruncated && row.truncated_fields.includes('tool_calls')) truncatedToolCalls++;
      for (const tc of row.tool_calls) {
        const fn = String(tc?.name || tc?.function?.name || '').toLowerCase();
        let tcBytes = 0;
        try { tcBytes = Buffer.byteLength(JSON.stringify(tc), 'utf8'); } catch { tcBytes = 0; }
        if (fn === 'call_mcp_tool' || fn.startsWith('mcp_')) {
          cat10Bytes.mcpTools += tcBytes;
        } else {
          cat10Bytes.systemTools += tcBytes;
        }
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
        if (key.endsWith('/skill.md') || key.endsWith('skill.md')) {
          cat10Bytes.skills += tcBytes;
        }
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

  const totalCatBytes = Math.max(1, Object.values(cat10Bytes).reduce((s, v) => s + v, 0));
  const categories10 = CAT10_META.map(([id, labelZh, labelEn, color]) => {
    const bytes = cat10Bytes[id] || 0;
    return {
      id,
      labelZh,
      labelEn,
      color,
      bytes,
      estTokens: estTokens(Math.round(bytes / 1.5)),
      pct: Math.round((bytes / totalCatBytes) * 1000) / 10,
    };
  });

  return {
    sessionId,
    size,
    mtimeMs,
    lines,
    breakdown,
    categories10,
    hookChannels5: hookSources.slice(0, 5),
    hookSources: hookSources.slice(0, 10),
    dupReads: dupSummary,
    oversized: oversizedSummary,
    cacheCurve: sampledCurve,
    cacheDrops: cacheDrops.slice(0, 10),
    cacheDropsTotal: cacheDrops.length,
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
  if (hit && hit.size === meta.size && hit.mtimeMs === meta.mtimeMs && hit.data && Array.isArray(hit.data.categories10)) {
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
      const tmp = `${cacheFile}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(cache), 'utf8');
      renameSync(tmp, cacheFile);
    } catch {}
  }
  return { ...data, cached: false };
}
