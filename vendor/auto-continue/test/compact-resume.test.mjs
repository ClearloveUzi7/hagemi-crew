import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findPendingCompacts, tickCompactResume } from '../lib/compact-resume.mjs';

test('compact-resume detects pending CHECKPOINT and skips after user followup', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-compact-test-'));
  const brainDir = path.join(tmp, 'brain');
  const dataDir = path.join(tmp, 'data');
  const convId = 'conv-123';
  const logDir = path.join(brainDir, convId, '.system_generated', 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  const tFile = path.join(logDir, 'transcript.jsonl');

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
  const cfg = {
    enabled: true,
    resumeAfterCompact: { enabled: true, dryRun: false, mode: 'inject-foreground', scope: 'all' },
  };

  const res1 = await tickCompactResume(cfg, mockCdp, { dir: dataDir, brainDir });
  assert.equal(res1.triggered, 1);
  assert.equal(evaluated, 1);

  // Idempotent on second tick
  const res2 = await tickCompactResume(cfg, mockCdp, { dir: dataDir, brainDir });
  assert.equal(res2.triggered, 0);
  assert.equal(evaluated, 1);

  // Once user sends followup, no longer pending
  fs.appendFileSync(tFile, JSON.stringify({ type: 'USER_INPUT', content: '继续' }) + '\n', 'utf8');
  const hitsAfter = findPendingCompacts(brainDir, Date.now(), 60000);
  assert.equal(hitsAfter.length, 0);

  fs.rmSync(tmp, { recursive: true, force: true });
});
