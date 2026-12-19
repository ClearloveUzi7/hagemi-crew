import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { clearProbeCache, parseSpec } from './model-probe.mjs';
import { resetSharedHealthTrackers, getProviderHealthTracker } from './provider-health.mjs';

// 隔离探活缓存与健康账本到临时目录，严禁触碰真实用户 ~/.gemini 下的缓存
process.env.STITUO_MODEL_PROBE_CACHE_PATH = join(tmpdir(), `model-probe-test-${process.pid}.json`);
process.env.STITUO_PROVIDER_HEALTH_PATH = join(tmpdir(), `provider-health-test-probe-${process.pid}.json`);

function resetIsolatedFiles() {
  clearProbeCache();
  resetSharedHealthTrackers();
  try { if (existsSync(process.env.STITUO_PROVIDER_HEALTH_PATH)) unlinkSync(process.env.STITUO_PROVIDER_HEALTH_PATH); } catch {}
}

// 每个测试前清空模块级缓存与健康账本，避免跨测试污染
async function freshModule() {
  resetIsolatedFiles();
  return await import('./model-probe.mjs');
}

function cleanup() {
  clearProbeCache();
  try { if (existsSync(process.env.STITUO_MODEL_PROBE_CACHE_PATH)) unlinkSync(process.env.STITUO_MODEL_PROBE_CACHE_PATH); } catch {}
}

// 模拟 orchStore
function mockStore(providers = []) {
  const map = new Map(providers.map(p => [p.id, p]));
  return {
    getProviderWithSecret(id) { return map.get(id) || null; },
    listProviders() { return providers; },
    getPublicConfig() { return { routing: { profiles: {} } }; },
  };
}

// 模拟 router（可控探活结果）
function mockRouter(results = {}) {
  return {
    async callTool(name, args) {
      const key = `${args.provider}::${args.model || ''}`;
      const r = results[key] || { ok: false, error: 'not mocked' };
      return {
        ok: r.ok !== false,
        result: { content: [{ type: 'text', text: JSON.stringify(r) }] },
      };
    },
  };
}

describe('model-probe', () => {
  beforeEach(cleanup);

  test('内存缓存命中与过期', async () => {
    const mp = await freshModule();
    const store = mockStore([{ id: 'p1', name: 'P1', enabled: true, models: ['m1'], defaultModel: 'm1' }]);
    const router = mockRouter({ 'p1::m1': { ok: true, latencyMs: 123 } });

    const r1 = await mp.probeModel(store, router, 'p1', 'm1', { timeoutMs: 100 });
    assert.equal(r1.ok, true);
    assert.equal(r1.fromCache, undefined);

    const r2 = await mp.probeModel(store, router, 'p1', 'm1', { timeoutMs: 100 });
    assert.equal(r2.ok, true);
    assert.equal(r2.fromCache, true);
    assert.equal(r2.source, 'memory');
  });

  test('失败冷却：2 分钟内失败结果直接跳过', async () => {
    const mp = await freshModule();
    const store = mockStore([{ id: 'p1', name: 'P1', enabled: true, models: ['m1'], defaultModel: 'm1' }]);
    const router = mockRouter({ 'p1::m1': { ok: false, error: 'timeout' } });

    const r1 = await mp.probeModel(store, router, 'p1', 'm1', { timeoutMs: 100 });
    assert.equal(r1.ok, false);

    const r2 = await mp.probeModel(store, router, 'p1', 'm1', { timeoutMs: 100 });
    assert.equal(r2.ok, false);
    assert.equal(r2.fromCache, true);
    assert.equal(r2.error, 'timeout');
  });

  test('selectReachableCandidate：第一个候选失败时静默切换到第二个', async () => {
    const mp = await freshModule();
    const store = mockStore([
      { id: 'p1', name: 'P1', enabled: true, models: ['m1'], defaultModel: 'm1' },
      { id: 'p2', name: 'P2', enabled: true, models: ['m2'], defaultModel: 'm2' },
    ]);
    const router = mockRouter({
      'p1::m1': { ok: false, error: 'conn refused' },
      'p2::m2': { ok: true, latencyMs: 88 },
    });

    const r = await mp.selectReachableCandidate(store, router, { provider: 'p1', model: 'm1' });
    assert.equal(r.ok, true);
    assert.equal(r.provider, 'p2');
    assert.equal(r.model, 'm2');
    assert.equal(r._preflight.tried.length, 1);
    assert.equal(r._preflight.tried[0].status, 'failed');
  });

  test('selectReachableCandidate：全部失败返回 ok:false 且 tried 完整', async () => {
    const mp = await freshModule();
    const store = mockStore([
      { id: 'p1', name: 'P1', enabled: true, models: ['m1'], defaultModel: 'm1' },
      { id: 'p2', name: 'P2', enabled: true, models: ['m2'], defaultModel: 'm2' },
    ]);
    const router = mockRouter({
      'p1::m1': { ok: false, error: 'e1' },
      'p2::m2': { ok: false, error: 'e2' },
    });

    const r = await mp.selectReachableCandidate(store, router, { provider: 'p1', model: 'm1' });
    assert.equal(r.ok, false);
    assert.equal(r.tried.length, 2);
    assert.equal(r.tried[0].providerId, 'p1');
    assert.equal(r.tried[1].providerId, 'p2');
  });

  test('probeProviderModels：严格限定 providerIds，空数组返回空池', async () => {
    const mp = await freshModule();
    const store = mockStore([
      { id: 'p1', name: 'P1', enabled: true, models: ['m1'], defaultModel: 'm1' },
      { id: 'p2', name: 'P2', enabled: true, models: ['m2'], defaultModel: 'm2' },
    ]);
    const router = mockRouter({ 'p1::m1': { ok: true, latencyMs: 50 } });

    const r = await mp.probeProviderModels(store, router, ['p1'], { timeoutMs: 100 });
    assert.equal(r.total, 1);
    assert.equal(r.passed, 1);
    assert.equal(r.usableModels.length, 1);
    assert.equal(r.usableModels[0].providerId, 'p1');

    const empty = await mp.probeProviderModels(store, router, [], { timeoutMs: 100 });
    assert.equal(empty.total, 0);
    assert.equal(empty.usableModels.length, 0);
  });

  test('parseSpec：字符串 / 对象 / 空值 / 无冒号 四种形态', async () => {
    assert.deepEqual(parseSpec('deepseek:deepseek-chat'), { providerId: 'deepseek', model: 'deepseek-chat' });
    assert.deepEqual(parseSpec('  a : b '), { providerId: 'a', model: 'b' });
    assert.deepEqual(parseSpec({ providerId: 'p', model: 'm' }), { providerId: 'p', model: 'm' });
    assert.deepEqual(parseSpec({ provider: 'p2', model: 'm2' }), { providerId: 'p2', model: 'm2' });
    assert.deepEqual(parseSpec('noColon'), { providerId: 'noColon', model: '' });
    assert.equal(parseSpec(''), null);
    assert.equal(parseSpec(null), null);
    assert.equal(parseSpec({ model: 'm' }), null);
  });

  test('selectReachableCandidate：解析 "provider:model" 字符串格式的 primary 与 fallbacks', async () => {
    const mp = await freshModule();
    const store = mockStore([
      { id: 'p1', name: 'P1', enabled: true, models: ['m1'], defaultModel: 'm1' },
      { id: 'p2', name: 'P2', enabled: true, models: ['m2'], defaultModel: 'm2' },
    ]);
    store.getPublicConfig = () => ({ routing: { profiles: { reasoner: { primary: 'p1:m1', fallbacks: ['p2:m2'] } } } });
    const router = mockRouter({
      'p1::m1': { ok: false, error: 'conn refused' },
      'p2::m2': { ok: true, latencyMs: 66 },
    });

    const r = await mp.selectReachableCandidate(store, router, { profile: 'reasoner' });
    assert.equal(r.ok, true);
    assert.equal(r.provider, 'p2');
    assert.equal(r.model, 'm2');
    assert.equal(r._preflight.tried.length, 1);
    assert.equal(r._preflight.tried[0].providerId, 'p1');
  });

  test('selectReachableCandidate：冷却跳过不计切换额度，第 3 个健康候选可被选中', async () => {
    const mp = await freshModule();
    const store = mockStore([
      { id: 'p1', name: 'P1', enabled: true, models: ['m1'], defaultModel: 'm1' },
      { id: 'p2', name: 'P2', enabled: true, models: ['m2'], defaultModel: 'm2' },
      { id: 'p3', name: 'P3', enabled: true, models: ['m3'], defaultModel: 'm3' },
    ]);
    const router = mockRouter({
      'p1::m1': { ok: false, error: 'e1' },
      'p2::m2': { ok: false, error: 'e2' },
      'p3::m3': { ok: true, latencyMs: 33 },
    });

    // 先让 p1/p2 进入失败冷却
    await mp.probeModel(store, router, 'p1', 'm1', { timeoutMs: 100 });
    await mp.probeModel(store, router, 'p2', 'm2', { timeoutMs: 100 });

    // 显式指定 p1（冷却中），应 0ms 跳过 p1 冷却；p2 有失败缓存不进兜底池；p3 无缓存进兜底池被测通
    const r = await mp.selectReachableCandidate(store, router, { provider: 'p1', model: 'm1' });
    assert.equal(r.ok, true);
    assert.equal(r.provider, 'p3');
    assert.equal(r.model, 'm3');
    const cooldowns = r._preflight.tried.filter(t => t.status === 'cooldown').length;
    assert.equal(cooldowns, 1); // 仅 p1 冷却跳过；p2 失败缓存未入兜底池，p3 实测通过
    // 关键断言：冷却未消耗切换额度，p3（无缓存候选）仍被真实探活并选中
    assert.equal(r._preflight.final, 'p3::m3');
  });

  test('selectReachableCandidate：显式指定渠道即便降级也优先于未知健康兜底池', async () => {
    const mp = await freshModule();
    const store = mockStore([
      { id: 'p1', name: 'P1', enabled: true, models: ['m1'], defaultModel: 'm1' },
      { id: 'p2', name: 'P2', enabled: true, models: ['m2'], defaultModel: 'm2' },
    ]);
    const router = mockRouter({
      'p1::m1': { ok: true, latencyMs: 500 },
      'p2::m2': { ok: true, latencyMs: 20 },
    });
    // p1 单次失败进入 degraded（无成功样本 → 延迟不得分，分数 < 75）
    getProviderHealthTracker().record('p1', { ok: false, latencyMs: 900, errorKind: 'timeout' });
    assert.equal(getProviderHealthTracker().getStatus('p1').state, 'degraded');
    const r = await mp.selectReachableCandidate(store, router, { provider: 'p1', model: 'm1' });
    assert.equal(r.ok, true);
    assert.equal(r.provider, 'p1');
    assert.equal(r.model, 'm1');
  });

  test('selectReachableCandidate：隔离中的 profile 首选被健康备选接管', async () => {
    const mp = await freshModule();
    const store = mockStore([
      { id: 'p1', name: 'P1', enabled: true, models: ['m1'], defaultModel: 'm1' },
      { id: 'p2', name: 'P2', enabled: true, models: ['m2'], defaultModel: 'm2' },
    ]);
    store.getPublicConfig = () => ({ routing: { profiles: { reasoner: { primary: 'p1:m1', fallbacks: ['p2:m2'] } } } });
    for (let i = 0; i < 3; i++) getProviderHealthTracker().record('p1', { ok: false, latencyMs: 500, errorKind: 'timeout' });
    assert.equal(getProviderHealthTracker().getStatus('p1').state, 'quarantined');
    const router = mockRouter({
      'p1::m1': { ok: true, latencyMs: 100 },
      'p2::m2': { ok: true, latencyMs: 80 },
    });
    const r = await mp.selectReachableCandidate(store, router, { profile: 'reasoner' });
    assert.equal(r.ok, true);
    assert.equal(r.provider, 'p2');
  });

  test('selectReachableCandidate：兜底池 25% 灰度探活降级渠道', async () => {
    const mp = await freshModule();
    const store = mockStore([
      { id: 'p1', name: 'P1', enabled: true, models: ['m1'], defaultModel: 'm1' },
      { id: 'p2', name: 'P2', enabled: true, models: ['m2'], defaultModel: 'm2' },
    ]);
    const router = mockRouter({
      'p1::m1': { ok: true, latencyMs: 100 },
      'p2::m2': { ok: true, latencyMs: 80 },
    });
    getProviderHealthTracker().record('p1', { ok: false, latencyMs: 800, errorKind: 'timeout' });
    const normal = await mp.selectReachableCandidate(store, router, { healthRand: () => 0.9 });
    assert.equal(normal.provider, 'p2');
    // 清掉上一次探活缓存与健康状态，再以 10% 概率命中灰度放行 p1
    mp.clearProbeCache();
    resetSharedHealthTrackers();
    try { if (existsSync(process.env.STITUO_PROVIDER_HEALTH_PATH)) unlinkSync(process.env.STITUO_PROVIDER_HEALTH_PATH); } catch {}
    getProviderHealthTracker().record('p1', { ok: false, latencyMs: 800, errorKind: 'timeout' });
    const gray = await mp.selectReachableCandidate(store, router, { healthRand: () => 0.1 });
    assert.equal(gray.provider, 'p1');
  });

  test('probeModel：真实探活同步写入渠道健康分', async () => {
    const mp = await freshModule();
    const store = mockStore([{ id: 'p1', name: 'P1', enabled: true, models: ['m1'], defaultModel: 'm1' }]);
    const router = mockRouter({ 'p1::m1': { ok: true, latencyMs: 130 } });
    await mp.probeModel(store, router, 'p1', 'm1', { timeoutMs: 100 });
    const st = getProviderHealthTracker().getStatus('p1');
    assert.equal(st.successRate, 100);
    assert.equal(st.avgLatencyMs, 130);
    // 缓存命中不应重复记账
    await mp.probeModel(store, router, 'p1', 'm1', { timeoutMs: 100 });
    assert.equal(getProviderHealthTracker().getStatus('p1').updatedAt, st.updatedAt);
  });

  test('probeModel：超时返回 probe timeout', async () => {
    const mp = await freshModule();
    const store = mockStore([{ id: 'p1', name: 'P1', enabled: true, models: ['m1'], defaultModel: 'm1' }]);
    // mock router 永不 resolve
    const hangRouter = { callTool: () => new Promise(() => {}) };

    const t0 = Date.now();
    const r = await mp.probeModel(store, hangRouter, 'p1', 'm1', { timeoutMs: 150 });
    const elapsed = Date.now() - t0;
    assert.equal(r.ok, false);
    assert.equal(r.error, 'probe timeout');
    assert.ok(elapsed < 1000, `应在超时内返回，实际耗时 ${elapsed}ms`);
  });
});
