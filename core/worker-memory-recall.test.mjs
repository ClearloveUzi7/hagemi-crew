import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryIndex } from './memory-index.mjs';
import {
  RECALL_MARKER,
  RECALL_MAX_CHARS,
  RECALL_MAX_UTF8_BYTES,
  truncateUtf8Safe,
  recallProjectMemory,
  recordFailureCandidate,
  listFailureCandidates,
  promoteCandidateToRule,
} from './worker-memory-recall.mjs';

function makeIndex() {
  return new MemoryIndex(':memory:');
}

test('empty index returns original task untouched', () => {
  const idx = makeIndex();
  try {
    const res = recallProjectMemory(idx, { cwd: 'E:/proj/alpha', task: 'Fix login bug' });
    assert.equal(res.hitCount, 0);
    assert.equal(res.appendedTask, 'Fix login bug');
  } finally {
    idx.close();
  }
});

test('isolates project scope and excludes intimate/low-importance/episodic entries', () => {
  const idx = makeIndex();
  try {
    idx.upsert({
      id: 'alpha-rule',
      source: 'rule',
      roomId: 'alpha',
      layer: 'anchor',
      importance: 0.9,
      title: 'alpha login rule',
      content: 'Use session cookie on alpha login.',
    });
    idx.upsert({
      id: 'global-rule',
      source: 'rule',
      roomId: 'global',
      layer: 'knowledge',
      importance: 0.8,
      title: 'global login check',
      content: 'Always validate redirect URL.',
    });
    idx.upsert({
      id: 'beta-rule',
      source: 'rule',
      roomId: 'beta',
      layer: 'anchor',
      importance: 0.95,
      title: 'beta login rule',
      content: 'Beta secret rule must not leak.',
    });
    idx.upsert({
      id: 'intimate-mem',
      source: 'chatroom_mem',
      roomId: 'alpha',
      layer: 'anchor',
      importance: 0.95,
      intimate: true,
      title: 'alpha intimate login note',
      content: 'Private chat must never leak.',
    });
    idx.upsert({
      id: 'episodic-mem',
      source: 'chatroom_mem',
      roomId: 'alpha',
      layer: 'episodic',
      importance: 0.5,
      title: 'alpha casual login chat',
      content: 'Casual chatter ignored.',
    });

    const res = recallProjectMemory(idx, { cwd: 'E:/proj/alpha', task: 'Fix login flow' });
    assert.equal(res.hitCount, 2);
    assert.match(res.block, /alpha login rule/);
    assert.match(res.block, /global login check/);
    assert.doesNotMatch(res.block, /Beta secret rule/);
    assert.doesNotMatch(res.block, /Private chat/);
    assert.doesNotMatch(res.block, /Casual chatter/);
  } finally {
    idx.close();
  }
});

test('idempotent marker check and noMemoryRecall opt-out', () => {
  const idx = makeIndex();
  try {
    idx.upsert({
      id: 'r1', source: 'rule', roomId: 'alpha', layer: 'anchor', importance: 0.9,
      title: 'alpha build', content: 'Run npm check before commit.',
    });
    const first = recallProjectMemory(idx, { cwd: 'E:/proj/alpha', task: 'alpha build fix' });
    assert.equal(first.hitCount, 1);
    assert.ok(first.appendedTask.includes(RECALL_MARKER));

    const second = recallProjectMemory(idx, { cwd: 'E:/proj/alpha', task: first.appendedTask });
    assert.equal(second.hitCount, 0);
    assert.equal(second.skipped, 'already-present');
    assert.equal(second.appendedTask, first.appendedTask);

    const optedOut = recallProjectMemory(idx, { cwd: 'E:/proj/alpha', task: 'alpha build fix', noMemoryRecall: true });
    assert.equal(optedOut.hitCount, 0);
    assert.equal(optedOut.skipped, 'opted-out');
  } finally {
    idx.close();
  }
});

test('enforces UTF-8 safe truncation within char and byte budgets', () => {
  const idx = makeIndex();
  try {
    for (let i = 0; i < 8; i++) {
      idx.upsert({
        id: `big-${i}`, source: 'rule', roomId: 'alpha', layer: 'knowledge', importance: 0.85,
        title: `约束 ${i} 🚀`,
        content: '中文避坑说明'.repeat(40),
      });
    }
    const res = recallProjectMemory(idx, { cwd: 'E:/proj/alpha', task: '约束 中文避坑' });
    assert.ok(res.block.length <= RECALL_MAX_CHARS, `chars=${res.block.length}`);
    assert.ok(Buffer.byteLength(res.block, 'utf8') <= RECALL_MAX_UTF8_BYTES, `bytes=${Buffer.byteLength(res.block, 'utf8')}`);
    assert.equal(res.block.includes('\uFFFD'), false);

    const emojiCut = truncateUtf8Safe('a🚀b🚀c', 3, 6);
    assert.equal(emojiCut.includes('\uFFFD'), false);
  } finally {
    idx.close();
  }
});

test('records deduplicated failure candidates and promotes them to anchor project rules', () => {
  const idx = makeIndex();
  try {
    const first = recordFailureCandidate(idx, { cwd: 'E:/proj/alpha', task: 'Build release bundle', error: 'ENOENT dist', traceId: 't1' });
    const dup = recordFailureCandidate(idx, { cwd: 'E:/proj/alpha', task: 'Build release bundle', error: 'ENOENT dist v2', traceId: 't2' });
    assert.ok(first && dup);
    assert.equal(first.id, dup.id);
    assert.equal(listFailureCandidates(idx).length, 1);

    // Before promotion: episodic / 0.55 is NOT recalled automatically
    assert.equal(recallProjectMemory(idx, { cwd: 'E:/proj/alpha', task: 'Build release bundle' }).hitCount, 0);

    const promoted = promoteCandidateToRule(idx, first.id);
    assert.equal(promoted.layer, 'anchor');
    assert.equal(promoted.importance, 0.85);
    assert.equal(listFailureCandidates(idx).length, 0);

    // After promotion: recalled automatically for project alpha only
    assert.equal(recallProjectMemory(idx, { cwd: 'E:/proj/alpha', task: 'Build release bundle' }).hitCount, 1);
    assert.equal(recallProjectMemory(idx, { cwd: 'E:/proj/beta', task: 'Build release bundle' }).hitCount, 0);

    // Subsequent failure on the same task MUST NOT downgrade a promoted anchor rule
    const afterFail = recordFailureCandidate(idx, { cwd: 'E:/proj/alpha', task: 'Build release bundle', error: 'ENOENT dist v3', traceId: 't3' });
    assert.equal(afterFail.layer, 'anchor');
    assert.equal(afterFail.importance, 0.85);
    assert.equal(listFailureCandidates(idx).length, 0);
  } finally {
    idx.close();
  }
});
