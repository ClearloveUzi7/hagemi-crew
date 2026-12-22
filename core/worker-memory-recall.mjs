// worker-memory-recall.mjs — Batch 1: Lightweight project-scoped memory recall for so_worker_execute
import path from 'node:path';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { MemoryIndex } from './memory-index.mjs';

export const RECALL_MARKER = '[项目已知约束与历史避坑 · 自动召回]';
export const RECALL_MAX_CHARS = 900;
export const RECALL_MAX_UTF8_BYTES = 1800;

const ALLOWED_LAYERS = new Set(['anchor', 'knowledge', 'structural']);

export function extractProjectName(cwd) {
  const raw = String(cwd || '').trim().replace(/[\\/]+$/, '');
  if (!raw) return '';
  return path.basename(raw).trim();
}

export function truncateUtf8Safe(input, maxChars = RECALL_MAX_CHARS, maxBytes = RECALL_MAX_UTF8_BYTES) {
  let out = '';
  let chars = 0;
  let bytes = 0;
  for (const ch of String(input || '')) {
    const cb = Buffer.byteLength(ch, 'utf8');
    if (chars + ch.length > maxChars || bytes + cb > maxBytes) break;
    out += ch;
    chars += ch.length;
    bytes += cb;
  }
  return out;
}

export function isAllowedRecallItem(item, projectName = '') {
  if (!item || item.intimate) return false;
  if (item.supersededBy) return false;
  const layer = String(item.layer || '').toLowerCase();
  const source = String(item.source || '').toLowerCase();
  const importance = Number(item.importance) || 0;
  const isRule = source === 'rule' || source === 'project_rule';
  if (!isRule && (!ALLOWED_LAYERS.has(layer) || importance < 0.6)) return false;

  // Scope isolation: block memories tagged with a different project/room
  const room = String(item.roomId || '').trim().toLowerCase();
  if (!room || room === 'global') return true;
  const proj = String(projectName || '').trim().toLowerCase();
  if (!proj) return false;
  return room === proj || room === `project:${proj}` || room === `ws:${proj}`;
}

export function buildRecallQuery(cwd, task) {
  const proj = extractProjectName(cwd);
  const head = String(task || '').trim().slice(0, 240);
  return `${proj} ${head}`.trim();
}

export function formatRecallBlock(items) {
  if (!Array.isArray(items) || !items.length) return { block: '', usedCount: 0 };
  const header = `${RECALL_MARKER}\n`;
  let body = '';
  let usedCount = 0;
  for (const it of items) {
    const tag = String(it.layer || it.source || 'rule');
    const title = String(it.title || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const content = String(it.content || '').replace(/\s+/g, ' ').trim().slice(0, 180);
    if (!title && !content) continue;
    const line = `- [${tag}] ${title}${title && content ? ': ' : ''}${content}\n`;
    const candidate = `${header}${body}${line}`;
    if (candidate.length > RECALL_MAX_CHARS || Buffer.byteLength(candidate, 'utf8') > RECALL_MAX_UTF8_BYTES) {
      if (usedCount === 0) {
        const roomChars = Math.max(0, RECALL_MAX_CHARS - header.length - 1);
        const roomBytes = Math.max(0, RECALL_MAX_UTF8_BYTES - Buffer.byteLength(header, 'utf8') - 3);
        body = truncateUtf8Safe(line.trimEnd(), roomChars, roomBytes) + '…';
        usedCount = 1;
      }
      break;
    }
    body += line;
    usedCount++;
  }
  if (!body.trim()) return { block: '', usedCount: 0 };
  return {
    block: truncateUtf8Safe(`${header}${body.trimEnd()}`, RECALL_MAX_CHARS, RECALL_MAX_UTF8_BYTES),
    usedCount,
  };
}

export function recallProjectMemory(memIndex, { cwd = '', task = '', noMemoryRecall = false, limit = 5, flagFile = '' } = {}) {
  const rawTask = String(task || '');
  if (noMemoryRecall) return { appendedTask: rawTask, hitCount: 0, block: '', skipped: 'opted-out' };
  if (flagFile && !readMemoryRecallEnabled(flagFile)) return { appendedTask: rawTask, hitCount: 0, block: '', skipped: 'disabled' };
  if (!rawTask.trim()) return { appendedTask: rawTask, hitCount: 0, block: '', skipped: 'empty-task' };
  if (rawTask.includes(RECALL_MARKER)) return { appendedTask: rawTask, hitCount: 0, block: '', skipped: 'already-present' };
  if (!memIndex || typeof memIndex.search !== 'function') return { appendedTask: rawTask, hitCount: 0, block: '', skipped: 'no-index' };

  const projectName = extractProjectName(cwd);
  const query = buildRecallQuery(cwd, rawTask);
  let rows = [];
  try {
    rows = memIndex.search(query, {
      limit: Math.max(limit * 3, 12),
      includeIntimate: false,
      includeSuperseded: false,
      touch: false,
    }) || [];
  } catch {
    return { appendedTask: rawTask, hitCount: 0, block: '', skipped: 'search-error' };
  }

  const hits = rows.filter(r => isAllowedRecallItem(r, projectName)).slice(0, limit);
  if (!hits.length) return { appendedTask: rawTask, hitCount: 0, block: '', skipped: 'no-hits' };
  const { block, usedCount } = formatRecallBlock(hits);
  if (!block || !usedCount) return { appendedTask: rawTask, hitCount: 0, block: '', skipped: 'empty-block' };
  return {
    appendedTask: `${rawTask}\n\n${block}`,
    hitCount: usedCount,
    block,
    skipped: '',
  };
}

export function defaultRecallFlagFile(dataDir = '') {
  const dir = dataDir || process.env.EXTERNAL_ORCHESTRATOR_DATA_DIR || path.join(homedir(), '.gemini', 'external-orchestrator');
  return path.join(dir, 'worker-memory-recall.json');
}

export function readMemoryRecallEnabled(flagFile = defaultRecallFlagFile()) {
  try {
    if (!flagFile || !existsSync(flagFile)) return true;
    const j = JSON.parse(readFileSync(flagFile, 'utf8'));
    return typeof j?.enabled === 'boolean' ? j.enabled : true;
  } catch {
    return true;
  }
}

export function writeMemoryRecallEnabled(enabled, flagFile = defaultRecallFlagFile()) {
  const dir = path.dirname(flagFile);
  if (dir && !existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(flagFile, JSON.stringify({ enabled: Boolean(enabled), updatedAt: new Date().toISOString() }, null, 2), 'utf8');
  return Boolean(enabled);
}

/**
 * Record a failed worker execution as a low-weight episodic candidate lesson.
 * Deduplicated per project + normalized task prefix so repeated failures update instead of spamming.
 */
export function recordFailureCandidate(memIndex, { cwd = '', task = '', error = '', traceId = '' } = {}) {
  if (!memIndex || typeof memIndex.upsert !== 'function') return null;
  const proj = extractProjectName(cwd) || 'global';
  const cleanTask = String(task || '').split(RECALL_MARKER)[0].replace(/\s+/g, ' ').trim();
  const cleanErr = String(error || '').replace(/\s+/g, ' ').trim();
  if (!cleanTask || !cleanErr) return null;
  const digest = createHash('sha1').update(`${proj}::${cleanTask.slice(0, 120)}`).digest('hex').slice(0, 10);
  const id = `worker_fail:${proj}:${digest}`;
  const title = `派单避坑：${cleanTask.slice(0, 48)}`;
  const content = `任务摘要：${cleanTask.slice(0, 180)}\n失败原因：${cleanErr.slice(0, 220)}${traceId ? `\ntraceId: ${traceId}` : ''}`;
  try {
    const existing = typeof memIndex.get === 'function' ? memIndex.get(id) : null;
    if (existing && (existing.layer === 'anchor' || existing.source === 'project_rule')) {
      return existing; // 保护已升级为项目规则的条目，绝不因同任务再次失败而被降级覆盖
    }
    return memIndex.upsert({
      id,
      source: 'worker_failure',
      roomId: proj,
      layer: 'episodic',
      importance: 0.55,
      intimate: false,
      title,
      content,
    });
  } catch {
    return null;
  }
}

export function listFailureCandidates(memIndex, { limit = 20 } = {}) {
  if (!memIndex || !memIndex.db) return [];
  try {
    const rows = memIndex.db.prepare(`
      SELECT id, source, room_id AS roomId, layer, importance, title, content, updated_at AS updatedAt
      FROM memories
      WHERE source = 'worker_failure' AND (superseded_by IS NULL OR superseded_by = '')
      ORDER BY updated_at DESC
      LIMIT ?
    `).all(Math.max(1, Math.min(100, Number(limit) || 20)));
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export function promoteCandidateToRule(memIndex, id) {
  if (!memIndex || typeof memIndex.get !== 'function' || typeof memIndex.upsert !== 'function') return null;
  const targetId = String(id || '').trim();
  if (!targetId) return null;
  const cur = memIndex.get(targetId);
  if (!cur) return null;
  return memIndex.upsert({
    id: cur.id,
    source: 'project_rule',
    roomId: cur.roomId || cur.room_id || 'global',
    layer: 'anchor',
    importance: 0.85,
    intimate: false,
    title: cur.title,
    content: cur.content,
  });
}

let cachedIndex = null;
export function getSharedMemoryIndex() {
  if (cachedIndex) return cachedIndex;
  try {
    cachedIndex = new MemoryIndex();
    return cachedIndex;
  } catch {
    return null;
  }
}
