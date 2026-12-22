// worker-memory-recall.mjs — Batch 1: Lightweight project-scoped memory recall for so_worker_execute
import path from 'node:path';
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

export function recallProjectMemory(memIndex, { cwd = '', task = '', noMemoryRecall = false, limit = 5 } = {}) {
  const rawTask = String(task || '');
  if (noMemoryRecall) return { appendedTask: rawTask, hitCount: 0, block: '', skipped: 'opted-out' };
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
