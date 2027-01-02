// core/lens-mcp.test.mjs — 苍蓝星瞳（Azure Lens）方案 B 核心引擎、4 MCP 工具与 REST 路由单测
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LENS_MCP_TOOLS, isLensTool, createLensRuntime, handleLensTool } from './lens-mcp.mjs';
import { createLensRoutes } from './routes/lens.mjs';

function mkTmp(prefix = 'hc-lens-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function callRoute(handle, { method = 'GET', url = '/', body = null } = {}) {
  const pathOnly = url.split('?')[0];
  let status = null;
  let payload = null;
  const handled = await handle({
    req: { method, on() {} },
    res: {},
    path: pathOnly,
    url,
    send(code, data) { status = code; payload = data; },
    readBody: async () => body,
  });
  return { handled, status, body: payload };
}

test('LENS_MCP_TOOLS 仅暴露 4 个精简工具且 isLensTool 精确匹配', () => {
  const names = LENS_MCP_TOOLS.map(t => t.name).sort();
  assert.deepEqual(names, ['so_lens_accounts', 'so_lens_ask', 'so_lens_cancel', 'so_lens_wait']);
  assert.equal(isLensTool('so_lens_ask'), true);
  assert.equal(isLensTool('so_lens_wait'), true);
  assert.equal(isLensTool('so_lens_unknown'), false);
});

test('so_lens_accounts 支持隔离目录 add / switch / list 且不启动浏览器', async () => {
  const tmp = mkTmp();
  try {
    const rt = createLensRuntime({ dataDir: tmp });
    // stub probeCdp 避免端口探测耗时
    rt.browser.probeCdp = async () => ({ alive: false });

    const addRes = await handleLensTool('so_lens_accounts', { action: 'add', label: 'Pro 主号', openLogin: false }, rt);
    const added = JSON.parse(addRes.content[0].text);
    assert.equal(added.ok, true);
    assert.equal(added.added.label, 'Pro 主号');

    const swRes = await handleLensTool('so_lens_accounts', { action: 'switch', account: added.added.id }, rt);
    const switched = JSON.parse(swRes.content[0].text);
    assert.equal(switched.ok, true);
    assert.equal(switched.activeAccountId, added.added.id);

    const listRes = await handleLensTool('so_lens_accounts', { action: 'list' }, rt);
    const listed = JSON.parse(listRes.content[0].text);
    assert.equal(listed.ok, true);
    assert.ok(listed.accounts.some(a => a.id === added.added.id && a.isActive === true));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('REST /api/lens/* 路由覆盖 state / accounts / ask 校验 / runs / cancel', async () => {
  const tmp = mkTmp();
  try {
    const rt = createLensRuntime({ dataDir: tmp });
    rt.browser.probeCdp = async () => ({ alive: false });
    const handle = createLensRoutes({ getRuntime: () => rt });

    const other = await callRoute(handle, { url: '/api/skills/installed' });
    assert.equal(other.handled, false);

    const st = await callRoute(handle, { url: '/api/lens/state' });
    assert.equal(st.handled, true);
    assert.equal(st.status, 200);
    assert.equal(st.body.ok, true);
    assert.ok(Array.isArray(st.body.accounts));

    const add = await callRoute(handle, { method: 'POST', url: '/api/lens/accounts/add', body: { label: '测试号B', openLogin: false } });
    assert.equal(add.status, 200);
    assert.equal(add.body.account.label, '测试号B');

    const badAsk = await callRoute(handle, { method: 'POST', url: '/api/lens/ask', body: { prompt: '   ' } });
    assert.equal(badAsk.status, 400);
    assert.equal(badAsk.body.ok, false);

    const runs = await callRoute(handle, { url: '/api/lens/runs' });
    assert.equal(runs.status, 200);
    assert.equal(runs.body.ok, true);

    const cancel = await callRoute(handle, { method: 'POST', url: '/api/lens/cancel', body: { cancelAll: true } });
    assert.equal(cancel.status, 200);
    assert.equal(cancel.body.ok, true);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
