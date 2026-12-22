import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { analyzeTranscriptStream, analyzeSessionXray, listXraySessions } from './context-xray.mjs';

test('attributes <SYSTEM_MESSAGE> blocks, dup reads, oversized outputs, and cache drops', async () => {
  const rows = [
    {
      step_index: 1,
      type: 'SYSTEM_MESSAGE',
      content: '<SYSTEM_MESSAGE>[哈基米 · 强力协作] test</SYSTEM_MESSAGE>\n<SYSTEM_MESSAGE><lanxi_memory_context>mem</lanxi_memory_context></SYSTEM_MESSAGE>',
    },
    {
      step_index: 2,
      type: 'PLANNER_RESPONSE',
      input_tokens: 1000,
      cache_read_tokens: 9000,
      tool_calls: [{ name: 'read_file', arguments: { Path: 'E:/repo/a.js' } }],
    },
    {
      step_index: 3,
      type: 'GENERIC',
      content: 'x'.repeat(10000),
    },
    {
      step_index: 4,
      type: 'PLANNER_RESPONSE',
      input_tokens: 9000,
      cache_read_tokens: 1000,
      tool_calls: [{ name: 'read_file', arguments: JSON.stringify({ Path: 'E:/repo/a.js' }) }],
    },
  ];
  const stream = Readable.from(rows.map(r => JSON.stringify(r) + '\n'));
  const res = await analyzeTranscriptStream(stream, { sessionId: 'test-1' });

  const srcs = Object.fromEntries(res.hookSources.map(x => [x.source, x.count]));
  assert.equal(srcs['hagemi-crew'], 1);
  assert.equal(srcs['lanxi-memory'], 1);
  assert.equal(res.dupReads.uniqueDupFiles, 1);
  assert.equal(res.dupReads.extraReads, 1);
  assert.equal(res.oversized.count, 1);
  assert.ok(res.oversized.totalBytes >= 10000);
  assert.equal(res.cacheDrops.length, 1);
  assert.equal(res.cacheDrops[0].step, 4);
  assert.ok(res.suggestions.length >= 1);
});

test('listXraySessions and analyzeSessionXray cache by mtimeMs + size and block traversal', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-xray-'));
  try {
    const logDir = path.join(dir, 'sess-abc', '.system_generated', 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    fs.writeFileSync(
      path.join(logDir, 'transcript.jsonl'),
      JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>\n修复登录页面样式\n</USER_REQUEST>' }) + '\n' +
      JSON.stringify({ step_index: 1, type: 'SYSTEM_MESSAGE', content: '<SYSTEM_MESSAGE>agy-fast rules</SYSTEM_MESSAGE>' }) + '\n',
      'utf8'
    );
    const cacheFile = path.join(dir, 'cache.json');
    const sessions = listXraySessions({ brainDir: dir, limit: 5 });
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].id, 'sess-abc');
    assert.equal(sessions[0].title, '修复登录页面样式');

    assert.equal(await analyzeSessionXray('../escape', { brainDir: dir, cacheFile }), null);
    assert.equal(await analyzeSessionXray('.', { brainDir: dir, cacheFile }), null);
    assert.equal(await analyzeSessionXray('..', { brainDir: dir, cacheFile }), null);

    const first = await analyzeSessionXray('sess-abc', { brainDir: dir, cacheFile });
    assert.equal(first.cached, false);
    assert.ok(first.breakdown.hookBytes > 0);
    assert.ok(first.hookSources[0].bytes > 0);
    const second = await analyzeSessionXray('sess-abc', { brainDir: dir, cacheFile });
    assert.equal(second.cached, true);
    assert.equal(second.hookSources[0].source, 'agy-fast');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
