import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { analyzeTranscriptStream, analyzeSessionXray, groupXraySessions, listXraySessions, readAnnotationTitle } from './context-xray.mjs';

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
  assert.equal(res.cacheDropsTotal, 1);
  assert.equal(res.cacheDrops[0].step, 4);
  assert.ok(res.suggestions.length >= 1);
});

test('cacheDropsTotal preserves true count when cacheDrops list is capped at 10', async () => {
  const rows = [];
  let step = 1;
  for (let i = 0; i < 12; i++) {
    rows.push({ step_index: step++, type: 'PLANNER_RESPONSE', input_tokens: 1000, cache_read_tokens: 9000 });
    rows.push({ step_index: step++, type: 'PLANNER_RESPONSE', input_tokens: 9000, cache_read_tokens: 1000 });
  }
  const res = await analyzeTranscriptStream(Readable.from(rows.map(r => JSON.stringify(r) + '\n')), { sessionId: 'drops-12' });
  assert.equal(res.cacheDrops.length, 10);
  assert.equal(res.cacheDropsTotal, 12);
  assert.match(res.suggestions.join('\n'), /发现 12 处上下文缓存断崖/);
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

test('reads renamed annotation titles, filters by q (id/title/project), and groups by latest mtimeMs', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-xray-grp-'));
  const brainDir = path.join(root, 'brain');
  const annDir = path.join(root, 'annotations');
  fs.mkdirSync(annDir, { recursive: true });
  const mk = (id, text, mtimeSec) => {
    const ld = path.join(brainDir, id, '.system_generated', 'logs');
    fs.mkdirSync(ld, { recursive: true });
    const fp = path.join(ld, 'transcript.jsonl');
    fs.writeFileSync(fp, JSON.stringify({ step_index: 0, type: 'USER_INPUT', content: `<USER_REQUEST>${text}</USER_REQUEST>` }) + '\n', 'utf8');
    fs.utimesSync(fp, mtimeSec, mtimeSec);
  };
  try {
    mk('sess-111', '原始提问一', 1700000100);
    mk('sess-222', '原始提问二', 1700000200);
    fs.writeFileSync(path.join(annDir, 'sess-111.pbtxt'), 'title:"哈基米工程队" last_user_view_time:{seconds:1700000100}\n', 'utf8');
    assert.equal(readAnnotationTitle('sess-111', annDir), '哈基米工程队');

    const all = listXraySessions({ brainDir, annotationsDir: annDir, summariesDbPath: path.join(root, 'none.db'), limit: 10 });
    assert.equal(all.length, 2);
    assert.equal(all[0].id, 'sess-222');
    assert.equal(all[1].title, '哈基米工程队');

    const byTitle = listXraySessions({ brainDir, annotationsDir: annDir, summariesDbPath: path.join(root, 'none.db'), limit: 10, q: '哈基米' });
    assert.equal(byTitle.length, 1);
    assert.equal(byTitle[0].id, 'sess-111');

    const byId = listXraySessions({ brainDir, annotationsDir: annDir, summariesDbPath: path.join(root, 'none.db'), limit: 10, q: '222' });
    assert.equal(byId.length, 1);
    assert.equal(byId[0].id, 'sess-222');

    const groups = groupXraySessions([
      { id: 'a', project: 'ProjOld', size: 10, mtimeMs: 100 },
      { id: 'b', project: 'ProjNew', size: 20, mtimeMs: 500 },
      { id: 'c', project: 'ProjOld', size: 30, mtimeMs: 200 },
    ]);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].project, 'ProjNew');
    assert.equal(groups[1].project, 'ProjOld');
    assert.equal(groups[1].totalBytes, 40);
    assert.equal(groups[1].sessions[0].id, 'c');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('analyzeTranscriptStream computes 10-dimension categories10 and upgrades stale cache', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hg-xray10-'));
  try {
    const logDir = path.join(dir, 'sess-10', '.system_generated', 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    const fp = path.join(logDir, 'transcript.jsonl');
    const content = [
      JSON.stringify({ step_index: 0, type: 'SYSTEM_MESSAGE', content: '<SYSTEM_MESSAGE><skills>skill</skills><mcp_servers>mcp</mcp_servers></SYSTEM_MESSAGE>' }),
      JSON.stringify({ step_index: 1, type: 'USER_INPUT', content: '<USER_REQUEST>hello</USER_REQUEST>' }),
      JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', content: 'hi there', tool_calls: [{ name: 'read_file', arguments: { Path: 'a.js' } }] }),
    ].join('\n') + '\n';
    fs.writeFileSync(fp, content, 'utf8');
    const st = fs.statSync(fp);
    const cacheFile = path.join(dir, 'cache.json');
    fs.writeFileSync(cacheFile, JSON.stringify({
      'sess-10': { size: st.size, mtimeMs: Math.round(st.mtimeMs), data: { sessionId: 'sess-10', breakdown: {} } },
    }), 'utf8');

    const res = await analyzeSessionXray('sess-10', { brainDir: dir, cacheFile });
    assert.equal(res.cached, false, 'stale cache without categories10 should auto-upgrade');
    assert.equal(Array.isArray(res.categories10), true);
    assert.equal(res.categories10.length, 10);
    const byId = Object.fromEntries(res.categories10.map(c => [c.id, c]));
    assert.ok(byId.skills.bytes > 0);
    assert.ok(byId.userMessages.bytes > 0);
    assert.ok(byId.assistantReply.bytes > 0);
    assert.ok(byId.systemTools.bytes > 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
