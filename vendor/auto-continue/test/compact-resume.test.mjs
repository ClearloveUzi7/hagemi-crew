import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findPendingCompacts, tickCompactResume, buildInjectExpr, DEFAULT_CONTINUE_TEXT } from '../lib/compact-resume.mjs';

function makeBrain(tmp, convId = 'conv-123') {
  const brainDir = path.join(tmp, 'brain');
  const dataDir = path.join(tmp, 'data');
  const logDir = path.join(brainDir, convId, '.system_generated', 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  return { brainDir, dataDir, convId, tFile: path.join(logDir, 'transcript.jsonl') };
}

const CFG = {
  enabled: true,
  resumeAfterCompact: { enabled: true, dryRun: false, mode: 'inject-foreground', scope: 'all' },
};

test('compact-resume detects pending CHECKPOINT and skips after user followup', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-compact-test-'));
  const { brainDir, dataDir, convId, tFile } = makeBrain(tmp);

  fs.writeFileSync(tFile, [
    JSON.stringify({ type: 'USER_INPUT', content: '/compact' }),
    JSON.stringify({ type: 'CHECKPOINT', content: '# Resuming from a compaction' }),
  ].join('\n') + '\n', 'utf8');

  const hits = findPendingCompacts(brainDir, Date.now(), 60000);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].convId, convId);

  let evaluated = 0;
  const mockCdp = {
    closed: false,
    evaluate: async () => { evaluated++; return JSON.stringify({ ok: true, action: 'injected' }); },
  };

  const res1 = await tickCompactResume(CFG, mockCdp, { dir: dataDir, brainDir });
  assert.equal(res1.triggered, 1);
  assert.equal(evaluated, 1);

  // Idempotent on second tick
  const res2 = await tickCompactResume(CFG, mockCdp, { dir: dataDir, brainDir });
  assert.equal(res2.triggered, 0);
  assert.equal(evaluated, 1);

  // Once user sends followup, no longer pending
  fs.appendFileSync(tFile, JSON.stringify({ type: 'USER_INPUT', content: '继续' }) + '\n', 'utf8');
  const hitsAfter = findPendingCompacts(brainDir, Date.now(), 60000);
  assert.equal(hitsAfter.length, 0);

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

  const hits = findPendingCompacts(brainDir, Date.now(), 60000);
  assert.equal(hits.length, 1, 'auto-started turns must not close the detection window');

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('transient inject failure (busy) keeps key pending and retries on next tick', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-compact-test-'));
  const { brainDir, dataDir, tFile } = makeBrain(tmp, 'conv-busy');

  fs.writeFileSync(tFile, [
    JSON.stringify({ type: 'USER_INPUT', content: '/compact' }),
    JSON.stringify({ type: 'CHECKPOINT', content: '# Resuming from a compaction' }),
  ].join('\n') + '\n', 'utf8');

  let evaluated = 0;
  const mockCdp = {
    closed: false,
    evaluate: async () => {
      evaluated++;
      return evaluated === 1
        ? JSON.stringify({ ok: false, reason: 'busy' })
        : JSON.stringify({ ok: true, action: 'injected' });
    },
  };

  const r1 = await tickCompactResume(CFG, mockCdp, { dir: dataDir, brainDir });
  assert.equal(r1.triggered, 1);
  const r2 = await tickCompactResume(CFG, mockCdp, { dir: dataDir, brainDir });
  assert.equal(r2.triggered, 1, 'busy must not burn the checkpoint key');
  assert.equal(evaluated, 2);

  const r3 = await tickCompactResume(CFG, mockCdp, { dir: dataDir, brainDir });
  assert.equal(r3.triggered, 0, 'terminal injected-continue marks handled');
  assert.equal(evaluated, 2);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('retry attempts are capped by rac.maxAttempts', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-compact-test-'));
  const { brainDir, dataDir, tFile } = makeBrain(tmp, 'conv-cap');

  fs.writeFileSync(tFile, [
    JSON.stringify({ type: 'USER_INPUT', content: '/compact' }),
    JSON.stringify({ type: 'CHECKPOINT', content: '# Resuming from a compaction' }),
  ].join('\n') + '\n', 'utf8');

  let evaluated = 0;
  const mockCdp = {
    closed: false,
    evaluate: async () => { evaluated++; return JSON.stringify({ ok: false, reason: 'busy' }); },
  };
  const cfg = {
    enabled: true,
    resumeAfterCompact: { enabled: true, dryRun: false, mode: 'inject-foreground', scope: 'all', maxAttempts: 3 },
  };

  for (let i = 0; i < 3; i++) {
    const r = await tickCompactResume(cfg, mockCdp, { dir: dataDir, brainDir });
    assert.equal(r.triggered, 1);
  }
  const after = await tickCompactResume(cfg, mockCdp, { dir: dataDir, brainDir });
  assert.equal(after.triggered, 0, 'key must be retired after maxAttempts');
  assert.equal(evaluated, 3);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('injected text is configurable via rac.continueText', async () => {
  const expr = buildInjectExpr('继续压缩前未完成的任务');
  assert.ok(expr.includes('"继续压缩前未完成的任务"'), 'expr must carry JSON-encoded continue text');
  assert.ok(!expr.includes("'继续'"), 'hardcoded 继续 must be gone');
  assert.ok(buildInjectExpr('').includes(JSON.stringify(DEFAULT_CONTINUE_TEXT)));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-compact-test-'));
  const { brainDir, dataDir, tFile } = makeBrain(tmp, 'conv-text');
  fs.writeFileSync(tFile, [
    JSON.stringify({ type: 'USER_INPUT', content: '/compact' }),
    JSON.stringify({ type: 'CHECKPOINT', content: '# Resuming from a compaction' }),
  ].join('\n') + '\n', 'utf8');

  let seen = '';
  const mockCdp = {
    closed: false,
    evaluate: async (e) => { seen = e; return JSON.stringify({ ok: true, action: 'injected' }); },
  };
  const cfg = {
    enabled: true,
    resumeAfterCompact: {
      enabled: true, dryRun: false, mode: 'inject-foreground', scope: 'all',
      continueText: '接着做未完成的事',
    },
  };
  await tickCompactResume(cfg, mockCdp, { dir: dataDir, brainDir });
  assert.ok(seen.includes('"接着做未完成的事"'));

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('supervisor ticks compact-resume before the responder ok gate', () => {
  const src = fs.readFileSync(new URL('../lib/supervisor.mjs', import.meta.url), 'utf8');
  const tickIdx = src.indexOf('await tickCompactResume(raw, s)');
  const gateIdx = src.indexOf("if (status.ok !== true)");
  assert.ok(tickIdx > 0, 'tickCompactResume call must exist');
  assert.ok(gateIdx > 0, 'responder ok gate must exist');
  assert.ok(tickIdx < gateIdx, 'resume tick must run before the responder-not-ok early return');
});
