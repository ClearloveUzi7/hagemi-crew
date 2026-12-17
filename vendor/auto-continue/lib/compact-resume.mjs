// lib/compact-resume.mjs — 检测 /compact 压缩后断点并按配置通知或前台续跑
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { dataDir, loadState, saveState, sessionMode, log as engineLog } from './engine.mjs';

const TAIL_BYTES = 64 * 1024;
const MAX_AGE_MS = 120 * 1000;

export function defaultBrainDir() {
  return path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
}

function readTailLines(filePath, maxBytes = TAIL_BYTES) {
  let fd = null;
  try {
    const st = fs.statSync(filePath);
    if (!st.size) return { mtimeMs: st.mtimeMs, lines: [] };
    const start = Math.max(0, st.size - maxBytes);
    const len = st.size - start;
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.allocUnsafe(len);
    fs.readSync(fd, buf, 0, len, start);
    const text = buf.toString('utf8');
    const rawLines = text.split(/\r?\n/);
    if (start > 0) rawLines.shift(); // 丢弃可能截断的首行
    return { mtimeMs: st.mtimeMs, lines: rawLines.filter(Boolean) };
  } catch {
    return { mtimeMs: 0, lines: [] };
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch {}
  }
}

/**
 * 扫描最近修改的 transcript.jsonl，找出"刚发生 /compact CHECKPOINT 且尚未有后续用户/模型回复"的会话。
 */
export function findPendingCompacts(brainDir = defaultBrainDir(), nowMs = Date.now(), maxAgeMs = MAX_AGE_MS) {
  const hits = [];
  let dirs = [];
  try {
    dirs = fs.readdirSync(brainDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return hits;
  }
  for (const d of dirs) {
    const convId = d.name;
    const tFile = path.join(brainDir, convId, '.system_generated', 'logs', 'transcript.jsonl');
    let st;
    try { st = fs.statSync(tFile); } catch { continue; }
    if ((nowMs - st.mtimeMs) > maxAgeMs) continue;
    const { lines } = readTailLines(tFile);
    let lastCpIdx = -1;
    let lastCpRaw = '';
    let lastFollowupIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      let j;
      try { j = JSON.parse(lines[i]); } catch { continue; }
      if (j.type === 'CHECKPOINT') {
        lastCpIdx = i;
        lastCpRaw = lines[i];
      } else if (j.type === 'PLANNER_RESPONSE' || j.type === 'GENERIC') {
        lastFollowupIdx = i;
      } else if (j.type === 'USER_INPUT') {
        const txt = String(j.content || '');
        if (!/\/compact\b/i.test(txt)) lastFollowupIdx = i;
      }
    }
    if (lastCpIdx >= 0 && lastCpIdx > lastFollowupIdx) {
      const key = `${convId}:${crypto.createHash('sha1').update(lastCpRaw).digest('hex').slice(0, 12)}`;
      hits.push({ convId, key, mtimeMs: st.mtimeMs });
    }
  }
  return hits;
}

const INJECT_CONTINUE_EXPR = `(() => {
  try {
    const stopBtn = document.querySelector('button[aria-label*="Stop"], button[aria-label*="Cancel"], button[title*="Stop"], button[title*="停止"]');
    if (stopBtn && stopBtn.offsetParent !== null) return JSON.stringify({ ok: false, reason: 'busy' });
    const editors = [...document.querySelectorAll('[contenteditable="true"], textarea')].filter(el => el && el.offsetParent !== null);
    const input = editors.find(el => {
      const r = el.getBoundingClientRect();
      return r.width > 120 && r.height >= 18;
    });
    if (!input) return JSON.stringify({ ok: false, reason: 'no-input' });
    input.focus();
    const cur = (input.tagName === 'TEXTAREA' ? input.value : input.innerText || '').trim();
    if (cur.length > 0) return JSON.stringify({ ok: false, reason: 'input-not-empty' });
    if (input.tagName === 'TEXTAREA') {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      if (setter) setter.call(input, '继续');
      else input.value = '继续';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      document.execCommand('insertText', false, '继续');
    }
    setTimeout(() => {
      const sendBtn = document.querySelector('button[aria-label*="Send"], button[title*="Send"], button[type="submit"]');
      if (sendBtn && !sendBtn.disabled) sendBtn.click();
      else input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
    }, 80);
    return JSON.stringify({ ok: true, action: 'injected' });
  } catch (e) {
    return JSON.stringify({ ok: false, reason: String(e && e.message || e) });
  }
})()`;

export async function tickCompactResume(rawCfg, cdpSession, { dir = dataDir(), brainDir = defaultBrainDir(), log = () => {} } = {}) {
  if (!rawCfg || rawCfg.enabled === false) return { checked: 0, triggered: 0 };
  const rac = rawCfg.resumeAfterCompact;
  if (!rac || !rac.enabled) return { checked: 0, triggered: 0 };

  const pending = findPendingCompacts(brainDir);
  if (!pending.length) return { checked: 0, triggered: 0 };

  const state = loadState(dir);
  if (!state.resumeAfterCompact || typeof state.resumeAfterCompact !== 'object') {
    state.resumeAfterCompact = { handled: {}, records: [] };
  }
  const racState = state.resumeAfterCompact;
  if (!racState.handled) racState.handled = {};
  if (!Array.isArray(racState.records)) racState.records = [];

  let triggered = 0;
  for (const hit of pending) {
    if (racState.handled[hit.key]) continue;
    const mode = sessionMode(dir, hit.convId);
    const inLoop = mode === 'loop' || (mode === 'default' && !!rawCfg.resumeCompletedTurns);
    if ((rac.scope || 'loop-only') === 'loop-only' && !inLoop) {
      racState.handled[hit.key] = Date.now();
      racState.records.unshift({
        ts: new Date().toISOString(), convId: hit.convId, mode: rac.mode || 'notify',
        dryRun: !!rac.dryRun, action: 'skipped-scope', detail: `scope=loop-only, session=${mode}`,
      });
      continue;
    }

    racState.handled[hit.key] = Date.now();
    const shouldInject = rac.mode === 'inject-foreground' && !rac.dryRun;
    let action = 'recorded-notify';
    let detail = 'compact detected';

    if (shouldInject) {
      if (cdpSession && !cdpSession.closed) {
        try {
          const rawRes = await cdpSession.evaluate(INJECT_CONTINUE_EXPR);
          const parsed = typeof rawRes === 'string' ? JSON.parse(rawRes) : (rawRes || {});
          action = parsed.ok ? 'injected-continue' : `inject-${parsed.reason || 'failed'}`;
          detail = parsed.reason || 'sent 继续 via CDP';
        } catch (e) {
          action = 'inject-error';
          detail = String(e && e.message || e);
        }
      } else {
        action = 'skipped-no-cdp';
        detail = 'CDP session not connected';
      }
    }

    racState.records.unshift({
      ts: new Date().toISOString(),
      convId: hit.convId,
      mode: rac.mode || 'notify',
      dryRun: !!rac.dryRun,
      action,
      detail,
    });
    if (racState.records.length > 20) racState.records.length = 20;
    // 清理过旧 handled key（保留最近 60 条）
    const hk = Object.keys(racState.handled);
    if (hk.length > 60) {
      for (const old of hk.slice(0, hk.length - 60)) delete racState.handled[old];
    }
    engineLog(dir, rawCfg, `resumeAfterCompact conv=${hit.convId} action=${action} detail=${detail}`);
    log(`compact-resume ${hit.convId}: ${action}`);
    triggered++;
  }

  if (triggered > 0 || pending.length > 0) {
    saveState(dir, state);
  }
  return { checked: pending.length, triggered };
}
