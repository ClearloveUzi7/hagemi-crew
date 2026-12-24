import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findPendingCompacts, tickCompactResume, injectContinue, DEFAULT_CONTINUE_TEXT, CONTINUE_TEXT_BY_LANG, resolveContinueText } from '../lib/compact-resume.mjs';

function makeBrain(tmp, convId = 'conv-123') {
  const brainDir = path.join(tmp, 'brain');
  const dataDir = path.join(tmp, 'data');
  const logDir = path.join(brainDir, convId, '.system_generated', 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  return { brainDir, dataDir, convId, tFile: path.join(logDir, 'transcript.jsonl') };
}

function writePending(tFile, convId) {
  fs.writeFileSync(tFile, [
    JSON.stringify({ type: 'USER_INPUT', content: '/compact' }),
    JSON.stringify({ type: 'CHECKPOINT', content: '# Resuming from a compaction' }),
  ].join('\n') + '\n', 'utf8');
}

const CFG = {
  enabled: true,
  resumeAfterCompact: { enabled: true, dryRun: false, mode: 'inject-foreground', scope: 'all' },
};

/**
 * Minimal simulation of the Antigravity composer over CDP:
 * - Input.insertText types into the composer (unless insertWorks=false)
 * - a real click on the send button submits (unless sendWorks=false)
 * - the send button only exists while there is text and no turn is running
 */
function makeSim(opts = {}) {
  const st = {
    text: opts.text || '',
    busy: !!opts.busy,
    insertWorks: opts.insertWorks !== false,
    fallbackWorks: opts.fallbackWorks !== false,
    sendWorks: opts.sendWorks !== false,
    enterWorks: !!opts.enterWorks,
    sendButton: opts.sendButton !== false,
    pageUrl: opts.pageUrl || null,
    inserts: 0,
    sends: 0,
    enters: 0,
    clicks: [],
    evals: 0,
  };
  const cdp = {
    closed: false,
    page: { id: 'p1', url: st.pageUrl },
    st,
    async evaluate(expr) {
      st.evals++;
      if (expr.includes('/*AC_STATE*/')) {
        const hasText = st.text.trim().length > 0;
        return JSON.stringify({
          ok: true,
          tag: 'DIV',
          x: 100,
          y: 200,
          text: st.text,
          len: st.text.trim().length,
          busy: st.busy,
          send: (st.sendButton && hasText && !st.busy) ? { x: 300, y: 260, visible: true, disabled: false } : null,
        });
      }
      if (expr.includes('/*AC_WRITE_FALLBACK*/')) {
        const m = /const text = ("(?:[^"\\]|\\.)*");/.exec(expr);
        const payload = m ? JSON.parse(m[1]) : '';
        if (st.fallbackWorks) st.text = payload;
        return JSON.stringify({ ok: st.fallbackWorks });
      }
      return 'true';
    },
    async send(method, params) {
      if (method === 'Input.insertText') {
        st.inserts++;
        if (st.insertWorks) st.text = String(params.text);
        return { result: {} };
      }
      if (method === 'Input.dispatchMouseEvent' && params.type === 'mousePressed') {
        st.clicks.push({ x: params.x, y: params.y });
        if (params.x === 300 && params.y === 260 && st.sendWorks) {
          st.sends++;
          st.text = '';
          st.busy = true;
        }
        return { result: {} };
      }
      if (method === 'Input.dispatchKeyEvent' && params.type === 'keyDown' && params.key === 'Enter') {
        st.enters++;
        if (st.enterWorks) {
          st.sends++;
          st.text = '';
          st.busy = true;
        }
        return { result: {} };
      }
      return { result: {} };
    },
  };
  return { cdp, st };
}

function lastRecord(dataDir) {
  const s = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8'));
  return (s.resumeAfterCompact.records || [])[0];
}

test('compact-resume detects pending CHECKPOINT, injects through CDP input, then goes idle', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-compact-test-'));
  const { brainDir, dataDir, convId, tFile } = makeBrain(tmp);
  writePending(tFile, convId);

  const hits = findPendingCompacts(brainDir, Date.now(), 60000);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].convId, convId);

  const { cdp, st } = makeSim({ pageUrl: 'http://127.0.0.1:1/c/' + convId });
  const res1 = await tickCompactResume(CFG, cdp, { dir: dataDir, brainDir });
  assert.equal(res1.triggered, 1);
  assert.equal(st.inserts, 1, 'text must be typed through Input.insertText');
  assert.equal(st.sends, 1, 'send button must be clicked exactly once');
  assert.equal(st.text, '', 'composer must be emptied by the submit');
  assert.equal(lastRecord(dataDir).action, 'injected-continue');

  // Idempotent on second tick
  const res2 = await tickCompactResume(CFG, cdp, { dir: dataDir, brainDir });
  assert.equal(res2.triggered, 0);
  assert.equal(st.inserts, 1);

  // Once user sends followup, no longer pending
  fs.appendFileSync(tFile, JSON.stringify({ type: 'USER_INPUT', content: '继续' }) + '\n', 'utf8');
  assert.equal(findPendingCompacts(brainDir, Date.now(), 60000).length, 0);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('post-checkpoint PLANNER_RESPONSE / GENERIC does NOT cancel pending compact', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-compact-test-'));
  const { brainDir, tFile } = makeBrain(tmp, 'conv-auto');

  fs.writeFileSync(tFile, [
    JSON.stringify({ type: 'USER_INPUT', content: '/compact' }),
    JSON.stringify({ type: 'CHECKPOINT', content: '# Resuming from a compaction' }),
    JSON.stringify({ type: 'PLANNER_RESPONSE', content: 'auto turn started by compaction' }),
    JSON.stringify({ type: 'GENERIC', content: 'auto turn' }),
    JSON.stringify({ type: 'SYSTEM_MESSAGE', content: 'noise' }),
  ].join('\n') + '\n', 'utf8');

  assert.equal(findPendingCompacts(brainDir, Date.now(), 60000).length, 1, 'auto-started turns must not close the detection window');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('transient inject failure (busy) keeps key pending and retries on next tick', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-compact-test-'));
  const { brainDir, dataDir, convId, tFile } = makeBrain(tmp, 'conv-busy');
  writePending(tFile, convId);

  const { cdp, st } = makeSim({ pageUrl: 'http://127.0.0.1:1/c/' + convId, busy: true });
  const r1 = await tickCompactResume(CFG, cdp, { dir: dataDir, brainDir });
  assert.equal(r1.triggered, 1);
  assert.equal(lastRecord(dataDir).action, 'inject-busy');
  assert.equal(st.inserts, 0, 'must not type while a turn is running');

  st.busy = false; // turn finished
  const r2 = await tickCompactResume(CFG, cdp, { dir: dataDir, brainDir });
  assert.equal(r2.triggered, 1, 'busy must not burn the checkpoint key');
  assert.equal(st.inserts, 1);
  assert.equal(lastRecord(dataDir).action, 'injected-continue');

  const r3 = await tickCompactResume(CFG, cdp, { dir: dataDir, brainDir });
  assert.equal(r3.triggered, 0, 'terminal injected-continue marks handled');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('retry attempts are capped by rac.maxAttempts (hard failures only)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-compact-test-'));
  const { brainDir, dataDir, convId, tFile } = makeBrain(tmp, 'conv-cap');
  writePending(tFile, convId);

  const { cdp } = makeSim({ pageUrl: 'http://127.0.0.1:1/c/' + convId, insertWorks: false, fallbackWorks: false });
  const cfg = {
    enabled: true,
    resumeAfterCompact: { enabled: true, dryRun: false, mode: 'inject-foreground', scope: 'all', maxAttempts: 3 },
  };

  for (let i = 0; i < 3; i++) {
    const r = await tickCompactResume(cfg, cdp, { dir: dataDir, brainDir });
    assert.equal(r.triggered, 1);
  }
  const after = await tickCompactResume(cfg, cdp, { dir: dataDir, brainDir });
  assert.equal(after.triggered, 0, 'key must be retired after maxAttempts');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('busy / no-cdp / wrong-page are soft failures: they never burn maxAttempts', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-compact-test-'));
  const { brainDir, dataDir, convId, tFile } = makeBrain(tmp, 'conv-soft');
  writePending(tFile, convId);

  const { cdp, st } = makeSim({ pageUrl: 'http://127.0.0.1:1/c/' + convId, busy: true });
  const cfg = {
    enabled: true,
    resumeAfterCompact: { enabled: true, dryRun: false, mode: 'inject-foreground', scope: 'all', maxAttempts: 3 },
  };

  // 20 busy ticks (40s of a 2s supervisor poll) must NOT retire the key
  for (let i = 0; i < 20; i++) {
    const r = await tickCompactResume(cfg, cdp, { dir: dataDir, brainDir });
    assert.equal(r.triggered, 1, 'busy tick ' + i + ' must stay pending');
  }
  assert.equal(st.inserts, 0);

  st.busy = false;
  const ok = await tickCompactResume(cfg, cdp, { dir: dataDir, brainDir });
  assert.equal(ok.triggered, 1);
  assert.equal(lastRecord(dataDir).action, 'injected-continue');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('soft failures are retired by rac.maxWaitMs', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-compact-test-'));
  const { brainDir, dataDir, convId, tFile } = makeBrain(tmp, 'conv-wait');
  writePending(tFile, convId);

  const realNow = Date.now;
  let fake = realNow();
  Date.now = () => fake;
  try {
    const { cdp } = makeSim({ pageUrl: 'http://127.0.0.1:1/c/' + convId, busy: true });
    const cfg = {
      enabled: true,
      resumeAfterCompact: { enabled: true, dryRun: false, mode: 'inject-foreground', scope: 'all', maxWaitMs: 60000 },
    };
    assert.equal((await tickCompactResume(cfg, cdp, { dir: dataDir, brainDir })).triggered, 1);
    fake += 30000;
    assert.equal((await tickCompactResume(cfg, cdp, { dir: dataDir, brainDir })).triggered, 1, 'still inside the wait window');
    fake += 40000;
    assert.equal((await tickCompactResume(cfg, cdp, { dir: dataDir, brainDir })).triggered, 1, 'last tick retires the key');
    assert.equal((await tickCompactResume(cfg, cdp, { dir: dataDir, brainDir })).triggered, 0, 'key retired after maxWaitMs');
  } finally {
    Date.now = realNow;
  }

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('a composer that already holds text is left alone and treated as terminal', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-compact-test-'));
  const { brainDir, dataDir, convId, tFile } = makeBrain(tmp, 'conv-typed');
  writePending(tFile, convId);

  const { cdp, st } = makeSim({ pageUrl: 'http://127.0.0.1:1/c/' + convId, text: 'user is typing' });
  const r = await tickCompactResume(CFG, cdp, { dir: dataDir, brainDir });
  assert.equal(r.triggered, 1);
  assert.equal(lastRecord(dataDir).action, 'inject-input-not-empty');
  assert.equal(st.inserts, 0, 'must not type over what the user is writing');
  assert.equal(st.sends, 0);

  const r2 = await tickCompactResume(CFG, cdp, { dir: dataDir, brainDir });
  assert.equal(r2.triggered, 0, 'user takeover is terminal');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('continueText is typed verbatim and defaults to DEFAULT_CONTINUE_TEXT', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-compact-test-'));
  const { brainDir, dataDir, convId, tFile } = makeBrain(tmp, 'conv-text');
  writePending(tFile, convId);

  const typed = [];
  const { cdp } = makeSim({ pageUrl: 'http://127.0.0.1:1/c/' + convId });
  const origSend = cdp.send.bind(cdp);
  cdp.send = async (m, p) => { if (m === 'Input.insertText') typed.push(p.text); return origSend(m, p); };

  const cfg = {
    enabled: true,
    resumeAfterCompact: {
      enabled: true, dryRun: false, mode: 'inject-foreground', scope: 'all',
      continueText: '接着做未完成的事',
    },
  };
  await tickCompactResume(cfg, cdp, { dir: dataDir, brainDir });
  assert.deepEqual(typed, ['接着做未完成的事']);

  const { cdp: cdp2 } = makeSim({ pageUrl: 'http://127.0.0.1:1/c/' + convId });
  const typed2 = [];
  const orig2 = cdp2.send.bind(cdp2);
  cdp2.send = async (m, p) => { if (m === 'Input.insertText') typed2.push(p.text); return orig2(m, p); };
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-compact-test-'));
  const b2 = makeBrain(tmp2, 'conv-text2');
  writePending(b2.tFile, 'conv-text2');
  cdp2.page.url = 'http://127.0.0.1:1/c/conv-text2';
  await tickCompactResume(CFG, cdp2, { dir: b2.dataDir, brainDir: b2.brainDir });
  assert.deepEqual(typed2, [DEFAULT_CONTINUE_TEXT]);

  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(tmp2, { recursive: true, force: true });
});

test('silent write failure is reported, nothing is submitted, and the key stays retryable', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-compact-test-'));
  const { brainDir, dataDir, convId, tFile } = makeBrain(tmp, 'conv-write');
  writePending(tFile, convId);

  const { cdp, st } = makeSim({
    pageUrl: 'http://127.0.0.1:1/c/' + convId,
    insertWorks: false,
    fallbackWorks: false,
  });
  const r = await tickCompactResume(CFG, cdp, { dir: dataDir, brainDir });
  assert.equal(r.triggered, 1);
  assert.equal(lastRecord(dataDir).action, 'inject-write-failed');
  assert.equal(st.sends, 0, 'must never click send when the text was not written');

  const r2 = await tickCompactResume(CFG, cdp, { dir: dataDir, brainDir });
  assert.equal(r2.triggered, 1, 'write failure must keep the key for a retry');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('write fallback (execCommand/beforeinput) is used when Input.insertText does not land', async () => {
  const { cdp, st } = makeSim({ insertWorks: false, fallbackWorks: true });
  const r = await injectContinue(cdp, 'FB-TEXT', { wait: async () => {} });
  assert.equal(r.ok, true);
  assert.equal(st.sends, 1);
});

test('submit without effect falls back to a real Enter, then reports send-no-effect', async () => {
  const a = makeSim({ sendWorks: false, enterWorks: true });
  const ok = await injectContinue(a.cdp, 'X', { wait: async () => {} });
  assert.equal(ok.ok, true);
  assert.equal(ok.via, 'enter-key');
  assert.equal(a.st.enters, 1);

  const b = makeSim({ sendWorks: false, enterWorks: false });
  const bad = await injectContinue(b.cdp, 'X', { wait: async () => {} });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'send-no-effect');
  assert.equal(b.st.sends, 0);
});

test('missing send button (turn still running) reports no-send and types nothing further', async () => {
  const { cdp, st } = makeSim({ sendButton: false });
  const r = await injectContinue(cdp, 'X', { wait: async () => {} });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no-send');
  assert.equal(st.sends, 0);
});

test('never types into a chat page that shows another conversation', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-compact-test-'));
  const { brainDir, dataDir, convId, tFile } = makeBrain(tmp, 'conv-mine');
  writePending(tFile, convId);

  const other = makeSim({ pageUrl: 'http://127.0.0.1:1/c/conv-other' });
  const r = await tickCompactResume(CFG, other.cdp, { dir: dataDir, brainDir });
  assert.equal(r.triggered, 1);
  assert.equal(lastRecord(dataDir).action, 'skipped-wrong-page');
  assert.equal(other.st.inserts, 0, 'must not type into another conversation');
  assert.equal(other.st.sends, 0);

  // a resolver that can attach to the right page unblocks it
  const mine = makeSim({ pageUrl: 'http://127.0.0.1:1/c/' + convId });
  const r2 = await tickCompactResume(CFG, other.cdp, {
    dir: dataDir,
    brainDir,
    resolveSession: async (id) => (id === convId ? mine.cdp : null),
  });
  assert.equal(r2.triggered, 1);
  assert.equal(lastRecord(dataDir).action, 'injected-continue');
  assert.equal(other.st.inserts, 0, 'the wrong page must still stay untouched');
  assert.equal(mine.st.sends, 1);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('no CDP session reports skipped-no-cdp and keeps the key', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-compact-test-'));
  const { brainDir, dataDir, convId, tFile } = makeBrain(tmp, 'conv-nocdp');
  writePending(tFile, convId);

  const r = await tickCompactResume(CFG, null, { dir: dataDir, brainDir });
  assert.equal(r.triggered, 1);
  assert.equal(lastRecord(dataDir).action, 'skipped-no-cdp');

  const r2 = await tickCompactResume(CFG, null, { dir: dataDir, brainDir });
  assert.equal(r2.triggered, 1, 'no-cdp must not burn the key');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('supervisor ticks compact-resume before the responder ok gate', () => {
  const src = fs.readFileSync(new URL('../lib/supervisor.mjs', import.meta.url), 'utf8');
  const tickIdx = src.indexOf('await tickCompactResume(raw, s');
  const gateIdx = src.indexOf("if (status.ok !== true)");
  assert.ok(tickIdx > 0, 'tickCompactResume call must exist');
  assert.ok(gateIdx > 0, 'responder ok gate must exist');
  assert.ok(tickIdx < gateIdx, 'resume tick must run before the responder-not-ok early return');
});

test('supervisor ticks compact-resume before the CDP-not-connected early return', () => {
  const src = fs.readFileSync(new URL('../lib/supervisor.mjs', import.meta.url), 'utf8');
  const tickIdx = src.indexOf('await tickCompactResume(raw, s');
  const noCdpIdx = src.indexOf('if (!s) {');
  assert.ok(tickIdx > 0, 'tickCompactResume call must exist');
  assert.ok(noCdpIdx > 0, 'CDP early return must exist');
  assert.ok(tickIdx < noCdpIdx, 'resume tick must run even when CDP is unavailable');
});

test('supervisor resolves a per-conversation chat page for resumeAfterCompact', () => {
  const src = fs.readFileSync(new URL('../lib/supervisor.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes('findChatPageForConv'), 'supervisor must be able to find the page of a given conversation');
  assert.ok(src.includes('resolveSession: sessionForConv'), 'supervisor must pass the resolver into the resume tick');
});

test('checkpoint beyond the old 64KB tail window is still detected', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-compact-test-'));
  const { brainDir, tFile } = makeBrain(tmp, 'conv-big');
  const filler = [];
  for (let i = 0; i < 200; i++) filler.push(JSON.stringify({ type: 'GENERIC', content: 'x'.repeat(2000) }));
  fs.writeFileSync(tFile, [
    JSON.stringify({ type: 'USER_INPUT', content: '/compact' }),
    JSON.stringify({ type: 'CHECKPOINT', content: '# Resuming from a compaction' }),
    ...filler,
  ].join('\n') + '\n', 'utf8');

  assert.equal(findPendingCompacts(brainDir, Date.now(), 60000).length, 1, 'checkpoint pushed past 64KB must still be found');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('resolveContinueText follows page language (zh -> Chinese, others -> matched or English)', () => {
  assert.equal(resolveContinueText({}, 'zh-CN'), DEFAULT_CONTINUE_TEXT);
  assert.equal(resolveContinueText({}, 'zh'), DEFAULT_CONTINUE_TEXT);
  assert.equal(resolveContinueText({}, 'en-US'), CONTINUE_TEXT_BY_LANG.en);
  assert.equal(resolveContinueText({}, 'ja-JP'), CONTINUE_TEXT_BY_LANG.ja);
  assert.equal(resolveContinueText({}, 'ko-KR'), CONTINUE_TEXT_BY_LANG.ko);
  assert.equal(resolveContinueText({}, 'it-IT'), CONTINUE_TEXT_BY_LANG.en);
  assert.equal(resolveContinueText({ autoLang: false, continueText: 'FIXED' }, 'en-US'), 'FIXED');
  assert.equal(resolveContinueText({ continueTextByLang: { fr: 'Continue ici' } }, 'fr-FR'), 'Continue ici');
  assert.equal(resolveContinueText({ continueText: '自定义中文' }, 'zh-TW'), '自定义中文');
  assert.equal(resolveContinueText({ continueText: '自定义中文' }, 'en-US'), CONTINUE_TEXT_BY_LANG.en);
});

test('tickCompactResume detects page language via CDP and injects matching language text', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-compact-lang-'));
  const { brainDir, dataDir, convId, tFile } = makeBrain(tmp, 'conv-lang');
  writePending(tFile, convId);

  const typed = [];
  const { cdp } = makeSim({ pageUrl: 'http://127.0.0.1:1/c/' + convId });
  const origEval = cdp.evaluate.bind(cdp);
  cdp.evaluate = async (expr) => {
    if (String(expr).includes('document.documentElement.lang')) return 'en-US';
    return origEval(expr);
  };
  const origSend = cdp.send.bind(cdp);
  cdp.send = async (m, p) => {
    if (m === 'Input.insertText') typed.push(p.text);
    return origSend(m, p);
  };

  await tickCompactResume(CFG, cdp, { dir: dataDir, brainDir });
  assert.deepEqual(typed, [CONTINUE_TEXT_BY_LANG.en]);
  assert.ok(lastRecord(dataDir).detail.includes('lang=en-US'));

  fs.rmSync(tmp, { recursive: true, force: true });
});
