import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createSpaProxy } from './spa-proxy.mjs';
import { TOOLBAR_SOURCE, TOOLBAR_VERSION } from '../vendor/auto-continue/lib/toolbar.mjs';

const ROOT = resolve(import.meta.dirname, '..');

function httpRequest(port, path, headers = {}, method = 'GET') {
  return new Promise((res, rej) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, (resp) => {
      let body = '';
      resp.setEncoding('utf8');
      resp.on('data', (c) => (body += c));
      resp.on('end', () => res({ status: resp.statusCode, headers: resp.headers, body }));
    });
    req.on('error', rej);
    req.end();
  });
}

test('spa-proxy /api/mini/ping bypasses Origin check with ACAO:* and /mini serves mini_workbench.html', async () => {
  const spa = createSpaProxy({ port: 0, spaDir: ROOT, writeRuntime: false });
  const { port } = await spa.start();
  try {
    // 1. Cross-origin GET /api/mini/ping -> 200 + ACAO:* + summary fields
    const ping = await httpRequest(port, '/api/mini/ping', { Origin: 'https://antigravity.local' });
    assert.equal(ping.status, 200);
    assert.equal(ping.headers['access-control-allow-origin'], '*');
    const payload = JSON.parse(ping.body);
    assert.equal(payload.ok, true);
    assert.equal(payload.mode, 'mini');
    assert.equal(payload.port, port);
    assert.equal(typeof payload.tier, 'string');
    assert.equal(typeof payload.acEnabled, 'boolean');

    // 2. OPTIONS preflight
    const opt = await httpRequest(port, '/api/mini/ping', { Origin: 'https://antigravity.local' }, 'OPTIONS');
    assert.equal(opt.status, 204);
    assert.equal(opt.headers['access-control-allow-origin'], '*');

    // 3. Regular /api/* endpoints still enforce cross-origin CSRF protection
    const health = await httpRequest(port, '/api/health', { Origin: 'https://evil.example' });
    assert.equal(health.status, 403);

    // 4. /mini and /mini/ return 200 HTML
    for (const p of ['/mini', '/mini/']) {
      const r = await httpRequest(port, p);
      assert.equal(r.status, 200);
      assert.match(String(r.headers['content-type'] || ''), /text\/html/i);
      assert.match(r.body, /哈基米快捷台/);
      assert.match(r.body, /\/assets\/mini-workbench\.js/);
    }

    // 5. /assets/mini-workbench.js serves 200
    const js = await httpRequest(port, '/assets/mini-workbench.js');
    assert.equal(js.status, 200);
    assert.match(js.body, /\/api\/orch\/health/);
    assert.match(js.body, /\/api\/orch\/ledger/);
    assert.match(js.body, /wake-box/);
  } finally {
    spa.stop();
  }
});

test('core/assemble.mjs copyList includes mini_workbench.html', () => {
  const txt = readFileSync(resolve(ROOT, 'core', 'assemble.mjs'), 'utf8');
  assert.match(txt, /'mini_workbench\.html'/);
});

test('toolbar v10 invariants and offline main console fallback to 18797 /healthz', async () => {
  assert.equal(TOOLBAR_VERSION, 'v10');
  assert.match(TOOLBAR_SOURCE, /#mini-tabs/);
  assert.match(TOOLBAR_SOURCE, /if\s*\(d\.lang\)\s*applyToolbarLang\(d\.lang\)/);
  assert.match(TOOLBAR_SOURCE, /URLS\[URLS\.length - 1\]/);
  assert.match(TOOLBAR_SOURCE, /data:image\/jpeg;base64,/);
  assert.match(TOOLBAR_SOURCE, /__agyAcmToolbarCleanup/);
  assert.match(TOOLBAR_SOURCE, /ev\.source\s*!==\s*panelFrame\.contentWindow/);
  assert.match(TOOLBAR_SOURCE, /probeInitialDot/);
  assert.match(TOOLBAR_SOURCE, /copyFallback/);
  assert.match(TOOLBAR_SOURCE, /withTheme/);
  assert.match(TOOLBAR_SOURCE, /insertIntoComposer/);
  assert.match(TOOLBAR_SOURCE, /hagemi-mini-insert/);

  // Simulate pickUrlAndFrame fallback when main console /api/mini/ping fails
  const fnBody = TOOLBAR_SOURCE.match(/function pickUrlAndFrame\(frame\) \{[\s\S]*?\n  \}/)?.[0];
  assert.ok(fnBody, 'pickUrlAndFrame found');
  const probed = [];
  const frame = { src: '' };
  const runner = new Function(
    'URLS', 'fetch', 'withTheme', 'applyStatusDot', 'dotColorForSummary', 'TITLE', 'frame',
    `${fnBody}\npickUrlAndFrame(frame);`
  );
  runner(
    ['http://127.0.0.1:47999/mini', 'http://127.0.0.1:18797/'],
    async (url) => {
      probed.push(url);
      if (url.includes(':47999/api/mini/ping')) throw new Error('ECONNREFUSED');
      return { ok: true, json: async () => ({}) };
    },
    (u) => u,
    () => {},
    () => '#34d399',
    '哈基米快捷台',
    frame,
  );
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(probed, ['http://127.0.0.1:47999/api/mini/ping', 'http://127.0.0.1:18797/healthz']);
  assert.equal(frame.src, 'http://127.0.0.1:18797/');
});

test('model-probe respects 1/2/3 provider priority with automatic fallback on quarantine', async () => {
  const { selectReachableCandidate } = await import('./model-probe.mjs');
  const { getProviderHealthTracker } = await import('./provider-health.mjs');
  const tracker = getProviderHealthTracker();
  const providers = [
    { id: 'prio-3', name: 'P3', enabled: true, priority: 3, models: ['m3'], defaultModel: 'm3', baseUrl: 'http://127.0.0.1:1' },
    { id: 'prio-2', name: 'P2', enabled: true, priority: 2, models: ['m2'], defaultModel: 'm2', baseUrl: 'http://127.0.0.1:1' },
    { id: 'prio-1', name: 'P1', enabled: true, priority: 1, models: ['m1'], defaultModel: 'm1', baseUrl: 'http://127.0.0.1:1' },
  ];
  const mockStore = {
    getPublicConfig: () => ({ providers }),
    listProviders: () => providers,
    getProviderWithSecret: (id) => providers.find((p) => p.id === id) || null,
    listRuns: () => [],
  };
  const routerAlwaysOk = { callTool: async () => ({ result: { content: [{ text: JSON.stringify({ ok: true, latencyMs: 10 }) }] } }) };

  tracker.reset('prio-1'); tracker.reset('prio-2'); tracker.reset('prio-3');
  try {
    // 1. All healthy -> picks priority 1
    let r = await selectReachableCandidate(mockStore, routerAlwaysOk, { healthRand: () => 0.99 });
    assert.equal(r.provider, 'prio-1');

    // 2. Priority 1 quarantined -> falls back to priority 2
    for (let i = 0; i < 6; i++) tracker.record('prio-1', { ok: false, errorKind: '5xx' });
    r = await selectReachableCandidate(mockStore, routerAlwaysOk, { healthRand: () => 0.99 });
    assert.equal(r.provider, 'prio-2');

    // 3. Priority 2 quarantined -> falls back to priority 3
    for (let i = 0; i < 6; i++) tracker.record('prio-2', { ok: false, errorKind: '5xx' });
    r = await selectReachableCandidate(mockStore, routerAlwaysOk, { healthRand: () => 0.99 });
    assert.equal(r.provider, 'prio-3');

    // 4. Priority 1 recovers -> back to priority 1
    tracker.reset('prio-1');
    r = await selectReachableCandidate(mockStore, routerAlwaysOk, { healthRand: () => 0.99 });
    assert.equal(r.provider, 'prio-1');
  } finally {
    tracker.reset('prio-1'); tracker.reset('prio-2'); tracker.reset('prio-3');
  }
});

test('v2.5.1 regression guards: team card, single-slot mount, legacy tier map, /healthz CORS, default-on switches', () => {
  const miniJs = readFileSync(resolve(ROOT, 'assets', 'mini-workbench.js'), 'utf8');
  const teamStart = miniJs.indexOf('function renderTeamCard(tm)');
  assert.ok(teamStart > 0);
  const teamBlock = miniJs.slice(teamStart, miniJs.indexOf('function renderDivisionStrip()'));
  assert.doesNotMatch(teamBlock, /\bx\.slug\b/);
  assert.match(teamBlock, /data-team-id=/);
  assert.match(miniJs, /id:\s*'expert-mount-active'/);
  assert.match(miniJs, /const acOn = acCfg\.enabled !== false;/);
  assert.match(miniJs, /\$\('#sw-confirm'\)\.checked = confirmVal !== false;/);

  const serverMjs = readFileSync(resolve(ROOT, 'vendor', 'auto-continue', 'sidecars', 'dashboard', 'server.mjs'), 'utf8');
  const hzStart = serverMjs.indexOf('if (p === "/healthz")');
  assert.ok(hzStart > 0);
  assert.match(serverMjs.slice(hzStart, hzStart + 450), /Access-Control-Allow-Origin": "\*"/);

  const spaMjs = readFileSync(resolve(ROOT, 'core', 'spa-proxy.mjs'), 'utf8');
  assert.match(spaMjs, /invincible:\s*'supreme'/);
  assert.match(spaMjs, /'zero-burn':\s*'supreme'/);
  assert.match(spaMjs, /always:\s*'collab'/);
  assert.match(spaMjs, /dual:\s*'collab'/);
});
