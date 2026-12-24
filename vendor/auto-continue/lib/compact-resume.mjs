// lib/compact-resume.mjs — 检测 /compact 压缩后断点并按配置通知或前台续跑
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { dataDir, loadState, saveState, sessionMode, log as engineLog } from './engine.mjs';

const CHUNK_BYTES = 1024 * 1024;
const MAX_SCAN_BYTES = 16 * 1024 * 1024;
const MAX_AGE_MS = 600 * 1000;

const CP_RE = /"type"\s*:\s*"CHECKPOINT"/;
const UI_RE = /"type"\s*:\s*"USER_INPUT"/;

export function defaultBrainDir() {
  return path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
}

/**
 * Scan transcript.jsonl backwards in chunks and locate the LAST CHECKPOINT,
 * plus whether any real (non-/compact) USER_INPUT appears after it.
 * Stops as soon as the last CHECKPOINT is found, so a long transcript is not
 * fully parsed. The old implementation only read the last 64KB, which in real
 * transcripts is ~35 entries -- a fresh compaction checkpoint fell out of that
 * window within a couple of turns, so pending compacts were never detected.
 */
function scanForCompact(filePath, maxBytes = MAX_SCAN_BYTES) {
  let st;
  try { st = fs.statSync(filePath); } catch { return null; }
  if (!st.size) return { found: false, followupAfter: false, lastCpRaw: '' };
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    let pos = st.size;
    let scanned = 0;
    let carry = '';
    let found = false;
    let followupAfter = false;
    let lastCpRaw = '';
    outer: while (pos > 0 && scanned < maxBytes) {
      const len = Math.min(CHUNK_BYTES, pos);
      pos -= len;
      scanned += len;
      const buf = Buffer.allocUnsafe(len);
      fs.readSync(fd, buf, 0, len, pos);
      const lines = (buf.toString('utf8') + carry).split(/\r?\n/);
      carry = lines.shift() || '';
      for (let i = lines.length - 1; i >= 0; i--) {
        const ln = lines[i];
        if (!ln) continue;
        if (CP_RE.test(ln)) { found = true; lastCpRaw = ln; break outer; }
        if (!followupAfter && UI_RE.test(ln)) {
          let j = null;
          try { j = JSON.parse(ln); } catch { j = null; }
          if (j && j.type === 'USER_INPUT' && !/\/compact\b/i.test(String(j.content || ''))) {
            followupAfter = true;
          }
        }
      }
    }
    return { found, followupAfter, lastCpRaw };
  } catch {
    return null;
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch {}
  }
}

/**
 * Scan recently modified transcripts for a session that just emitted a /compact
 * CHECKPOINT and has no real user followup yet.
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
    const r = scanForCompact(tFile);
    if (!r || !r.found || r.followupAfter) continue;
    const key = `${convId}:${crypto.createHash('sha1').update(r.lastCpRaw).digest('hex').slice(0, 12)}`;
    hits.push({ convId, key, mtimeMs: st.mtimeMs });
  }
  return hits;
}

const DEFAULT_CONTINUE_TEXT = '继续压缩前未完成的任务';

const CONTINUE_TEXT_BY_LANG = {
  zh: DEFAULT_CONTINUE_TEXT,
  en: 'Continue the unfinished task from before compaction',
  ja: 'コンパクト化前の未完了のタスクを続けてください',
  ko: '압축 전 완료되지 않은 작업을 계속하세요',
  fr: 'Continuez la tâche inachevée avant la compaction',
  de: 'Setze die unvollendete Aufgabe vor der Komprimierung fort',
  es: 'Continúa la tarea sin terminar antes de la compactación',
  ru: 'Продолжите незавершённую задачу до сжатия контекста',
  pt: 'Continue a tarefa inacabada antes da compactação',
};

const PAGE_LANG_EXPR = `(() => {
  try {
    return String(
      (document.documentElement && document.documentElement.lang) ||
      (navigator && (navigator.language || (navigator.languages && navigator.languages[0]))) ||
      ''
    ).trim();
  } catch (e) {
    return '';
  }
})()`;

function normalizeLangCode(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  return s.split(/[-_]/)[0];
}

function resolveContinueText(rac, pageLang = '') {
  const customByLang = (rac && rac.continueTextByLang && typeof rac.continueTextByLang === 'object')
    ? rac.continueTextByLang
    : null;
  const rawLang = String(pageLang || '').trim().toLowerCase();
  const baseLang = normalizeLangCode(rawLang);
  if (customByLang) {
    if (rawLang && customByLang[rawLang]) return String(customByLang[rawLang]);
    if (baseLang && customByLang[baseLang]) return String(customByLang[baseLang]);
  }
  if (rac && rac.autoLang === false) {
    return String(rac.continueText || DEFAULT_CONTINUE_TEXT);
  }
  if (baseLang === 'zh') {
    return String((rac && rac.continueText) || DEFAULT_CONTINUE_TEXT);
  }
  if (baseLang && Object.hasOwn(CONTINUE_TEXT_BY_LANG, baseLang)) {
    return CONTINUE_TEXT_BY_LANG[baseLang];
  }
  if (baseLang) {
    return CONTINUE_TEXT_BY_LANG.en;
  }
  return String((rac && rac.continueText) || DEFAULT_CONTINUE_TEXT);
}

const LANG_TAG_RE = /^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*$/i;

async function detectPageLang(cdp) {
  if (!cdp || cdp.closed || typeof cdp.evaluate !== 'function') return '';
  try {
    const val = await cdp.evaluate(PAGE_LANG_EXPR);
    const s = typeof val === 'string' ? val.trim() : '';
    return LANG_TAG_RE.test(s) ? s : '';
  } catch {
    return '';
  }
}

const INJECT_CONTINUE_EXPR_TEMPLATE = `(() => {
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
      if (setter) setter.call(input, __CONTINUE_TEXT__);
      else input.value = __CONTINUE_TEXT__;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      document.execCommand('insertText', false, __CONTINUE_TEXT__);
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

function buildInjectExpr(text) {
  const safe = JSON.stringify(String(text || DEFAULT_CONTINUE_TEXT));
  return INJECT_CONTINUE_EXPR_TEMPLATE.split('__CONTINUE_TEXT__').join(safe);
}

export { DEFAULT_CONTINUE_TEXT, CONTINUE_TEXT_BY_LANG, resolveContinueText, detectPageLang, buildInjectExpr };

// ---------------------------------------------------------------------------
// Real injection through the CDP Input domain (v2.5.5).
//
// Why this exists: writing into the Antigravity composer with synthetic DOM
// calls silently no-ops. Observed on a live chat page: input.focus() left
// document.activeElement unchanged and document.execCommand('insertText')
// returned false, so the old single-evaluate path answered { ok: true } while
// nothing was ever typed and no turn was ever started.
//
// The flow below uses the real input pipeline and verifies every step:
//   1. locate composer + stop/send buttons (state probe)
//   2. real mouse click to focus the composer
//   3. Input.insertText, then read the text back
//   4. real click on the send button, then confirm the composer emptied
//      (or the stop button appeared = a turn is running)
// ---------------------------------------------------------------------------
const STATE_EXPR = `/*AC_STATE*/(() => {
  try {
    const vis = (el) => {
      if (!el || !el.isConnected) return false;
      if (el.offsetParent === null) return false;
      for (let x = el; x; x = x.parentElement) {
        if (x.hidden || x.getAttribute('aria-hidden') === 'true') return false;
        const s = window.getComputedStyle(x);
        if (s.display === 'none' || s.visibility === 'hidden') return false;
      }
      return true;
    };
    const panel = document.getElementById('agy-acm-panel');
    const cands = [...document.querySelectorAll('[contenteditable="true"], textarea')]
      .filter((el) => vis(el) && !(panel && panel.contains(el)));
    const input = cands.find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 120 && r.height >= 18;
    });
    if (!input) return JSON.stringify({ ok: false, reason: 'no-input' });
    const ir = input.getBoundingClientRect();
    const text = (input.tagName === 'TEXTAREA' ? input.value : input.innerText || '');
    const near = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return false;
      return r.y >= ir.y - 60 && r.y <= ir.y + ir.height + 160;
    };
    const btns = [...document.querySelectorAll('button')].filter((b) => vis(b) && near(b));
    const labelOf = (b) => ((b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('title') || ''));
    const stopBtn = btns.find((b) => {
      const dt = b.getAttribute('data-testid') || '';
      const cls = String(b.className || '');
      return dt === 'input-cancel-button' || /agy-stop-button/.test(cls) || /Stop|停止|取消|Cancel/i.test(labelOf(b));
    });
    const sendBtn = btns.find((b) => {
      const dt = b.getAttribute('data-testid') || '';
      const cls = String(b.className || '');
      return dt === 'send-button' || /agy-send-button/.test(cls) || /Send|发送/i.test(labelOf(b));
    });
    const centerOf = (el) => {
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), visible: true, disabled: !!el.disabled };
    };
    return JSON.stringify({
      ok: true,
      tag: input.tagName,
      x: Math.round(ir.x + ir.width / 2),
      y: Math.round(ir.y + ir.height / 2),
      text: String(text).slice(0, 200),
      len: String(text).trim().length,
      busy: !!stopBtn,
      send: sendBtn ? centerOf(sendBtn) : null,
    });
  } catch (e) {
    return JSON.stringify({ ok: false, reason: 'state-error: ' + String(e && e.message || e) });
  }
})()`;

function buildWriteFallbackExpr(text) {
  const payload = JSON.stringify(String(text || ''));
  return `/*AC_WRITE_FALLBACK*/(() => {
  try {
    const vis = (el) => !!el && el.isConnected && el.offsetParent !== null;
    const panel = document.getElementById('agy-acm-panel');
    const cands = [...document.querySelectorAll('[contenteditable="true"], textarea')]
      .filter((el) => vis(el) && !(panel && panel.contains(el)));
    const input = cands.find((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 120 && r.height >= 18;
    });
    if (!input) return JSON.stringify({ ok: false, reason: 'no-input' });
    const text = ${payload};
    try { input.focus(); } catch (e) {}
    if (input.tagName === 'TEXTAREA') {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value');
      if (setter && setter.set) setter.set.call(input, text);
      else input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return JSON.stringify({ ok: true, via: 'textarea-setter' });
    }
    try {
      if (document.execCommand('insertText', false, text)) return JSON.stringify({ ok: true, via: 'execCommand' });
    } catch (e) {}
    try {
      input.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: text, bubbles: true, cancelable: true }));
      if ((input.textContent || '').indexOf(text) >= 0) return JSON.stringify({ ok: true, via: 'beforeinput' });
    } catch (e) {}
    input.textContent = (input.textContent || '') + text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return JSON.stringify({ ok: true, via: 'textContent' });
  } catch (e) {
    return JSON.stringify({ ok: false, reason: String(e && e.message || e) });
  }
})()`;
}

const defaultWait = (ms) => new Promise((r) => setTimeout(r, ms));

async function clickAt(cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
}

async function pressEnter(cdp) {
  const base = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
  await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyDown', text: '\r' }, base));
  await cdp.send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
}

/**
 * Type `text` into the visible composer and submit it through the real CDP
 * input pipeline. Returns { ok, via } or { ok: false, reason }.
 * Never reports ok unless the text was read back and the submit took effect.
 */
export async function injectContinue(cdp, text, { wait = defaultWait } = {}) {
  if (!cdp || cdp.closed) return { ok: false, reason: 'no-cdp' };
  if (typeof cdp.send !== 'function' || typeof cdp.evaluate !== 'function') {
    return { ok: false, reason: 'no-cdp' };
  }
  const ev = async (expr) => {
    const raw = await cdp.evaluate(expr);
    return typeof raw === 'string' ? JSON.parse(raw) : (raw || {});
  };
  const payload = String(text || DEFAULT_CONTINUE_TEXT);
  const started = (s) => !!s && s.ok === true && (s.len === 0 || s.busy === true);

  const pre = await ev(STATE_EXPR);
  if (!pre.ok) return { ok: false, reason: pre.reason || 'no-input' };
  if (pre.busy) return { ok: false, reason: 'busy' };
  if (pre.len > 0) return { ok: false, reason: 'input-not-empty' };

  await clickAt(cdp, pre.x, pre.y);
  await wait(120);
  await cdp.send('Input.insertText', { text: payload });
  await wait(200);

  let after = await ev(STATE_EXPR);
  if (!after.ok || String(after.text || '').indexOf(payload) < 0) {
    await ev(buildWriteFallbackExpr(payload));
    await wait(200);
    after = await ev(STATE_EXPR);
    if (!after.ok || String(after.text || '').indexOf(payload) < 0) {
      return { ok: false, reason: 'write-failed' };
    }
  }
  if (after.busy) return { ok: false, reason: 'busy' };
  if (!after.send || after.send.disabled || after.send.visible === false) {
    return { ok: false, reason: 'no-send' };
  }

  await clickAt(cdp, after.send.x, after.send.y);
  await wait(400);
  let post = await ev(STATE_EXPR);
  if (started(post)) return { ok: true, via: 'send-button' };

  await pressEnter(cdp);
  await wait(400);
  post = await ev(STATE_EXPR);
  if (started(post)) return { ok: true, via: 'enter-key' };
  return { ok: false, reason: 'send-no-effect' };
}

export { STATE_EXPR, buildWriteFallbackExpr };


export async function tickCompactResume(rawCfg, cdpSession, { dir = dataDir(), brainDir = defaultBrainDir(), log = () => {}, resolveSession = null } = {}) {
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
  if (!racState.attempts || typeof racState.attempts !== 'object') racState.attempts = {};
  const MAX_ATTEMPTS = Math.max(1, Number(rac.maxAttempts) || 15);
  const continueText = String(rac.continueText || DEFAULT_CONTINUE_TEXT);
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

    const shouldInject = rac.mode === 'inject-foreground' && !rac.dryRun;
    let action = 'recorded-notify';
    let detail = 'compact detected';

    if (shouldInject) {
      // Only ever type into a chat page that actually shows THIS conversation:
      // injecting into another open conversation would start a stray turn there.
      const pageMatches = (x) => !x || !x.page || String(x.page.url || '').includes('/c/' + hit.convId);
      let sess = cdpSession && !cdpSession.closed ? cdpSession : null;
      if (sess && !pageMatches(sess) && typeof resolveSession === 'function') {
        const alt = await Promise.resolve(resolveSession(hit.convId)).catch(() => null);
        if (alt && !alt.closed) sess = alt;
      }
      if (!sess || sess.closed) {
        action = 'skipped-no-cdp';
        detail = 'CDP session not connected';
      } else if (!pageMatches(sess)) {
        action = 'skipped-wrong-page';
        detail = 'conversation not open in any chat page: ' + String((sess.page && sess.page.url) || '').slice(0, 90);
      } else {
        try {
          const detectedLang = rac.autoLang === false ? '' : await detectPageLang(sess);
          const resolvedText = resolveContinueText(rac, detectedLang);
          const r = await injectContinue(sess, resolvedText);
          action = r.ok ? 'injected-continue' : `inject-${r.reason || 'failed'}`;
          detail = r.ok
            ? `sent ${resolvedText} via CDP (${r.via}${detectedLang ? `, lang=${detectedLang}` : ''})`
            : String(r.reason || 'inject failed');
        } catch (e) {
          action = 'inject-error';
          detail = String(e && e.message || e);
        }
      }
    }

    // 终态：已注入 / 仅通知 / 用户已在输入框里有内容（不跟用户抢键盘）。
    // 软失败（busy / no-cdp / 错页面）不消耗 attempts —— /compact 之后宿主会自动续一轮，
    // 那几十秒里 busy 是常态，2s 轮询 × 15 次会把 key 直接烧掉；
    // 软失败只受 maxWaitMs 截止时间约束，硬失败才受 maxAttempts 约束。
    const SOFT = action === 'inject-busy' || action === 'skipped-no-cdp' || action === 'skipped-wrong-page';
    const terminal = action === 'injected-continue' || action === 'recorded-notify' || action === 'inject-input-not-empty';
    if (!racState.firstSeen || typeof racState.firstSeen !== 'object') racState.firstSeen = {};
    if (!racState.firstSeen[hit.key]) racState.firstSeen[hit.key] = Date.now();
    const waitedMs = Date.now() - racState.firstSeen[hit.key];
    const MAX_WAIT_MS = Math.max(60000, Number(rac.maxWaitMs) || 15 * 60 * 1000);
    const attempts = (racState.attempts[hit.key] || 0) + (SOFT ? 0 : 1);
    racState.attempts[hit.key] = attempts;
    if (terminal || attempts >= MAX_ATTEMPTS || waitedMs >= MAX_WAIT_MS) {
      racState.handled[hit.key] = Date.now();
      delete racState.attempts[hit.key];
      delete racState.firstSeen[hit.key];
    }

    racState.records.unshift({
      ts: new Date().toISOString(),
      convId: hit.convId,
      mode: rac.mode || 'notify',
      dryRun: !!rac.dryRun,
      action,
      detail,
      attempts,
      waitedMs,
    });
    if (racState.records.length > 40) racState.records.length = 40;
    // 清理过旧 handled key（保留最近 60 条）
    const hk = Object.keys(racState.handled);
    if (hk.length > 60) {
      for (const old of hk.slice(0, hk.length - 60)) delete racState.handled[old];
    }
    const ak = Object.keys(racState.attempts);
    if (ak.length > 60) {
      for (const old of ak.slice(0, ak.length - 60)) delete racState.attempts[old];
    }
    const fk = Object.keys(racState.firstSeen || {});
    if (fk.length > 60) {
      for (const old of fk.slice(0, fk.length - 60)) delete racState.firstSeen[old];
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
