import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, unlinkSync, readFileSync } from 'node:fs';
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

  test('selectReachableCandidate：store 无 listProviders 时回退 getPublicConfig().providers，显式渠道失败自动切备用渠道', async () => {
    const mp = await freshModule();
    const providers = [
      { id: 'p1', name: 'P1', enabled: true, models: ['m1'], defaultModel: 'm1' },
      { id: 'p2', name: 'P2', enabled: true, models: ['m2'], defaultModel: 'm2' },
    ];
    const map = new Map(providers.map(p => [p.id, p]));
    // 模拟已安装的旧版 store：没有 listProviders 方法
    const store = {
      getProviderWithSecret(id) { return map.get(id) || null; },
      getPublicConfig() { return { providers, routing: { profiles: {} } }; },
    };
    const router = mockRouter({
      'p1::m1': { ok: false, error: 'timeout' },
      'p2::m2': { ok: true, latencyMs: 77 },
    });

    const r = await mp.selectReachableCandidate(store, router, { provider: 'p1', model: 'm1' });
    assert.equal(r.ok, true);
    assert.equal(r.provider, 'p2');
    assert.equal(r.model, 'm2');
    assert.equal(r._preflight.tried.length, 1);
    assert.equal(r._preflight.tried[0].providerName, 'P1');
  });

  test('selectReachableCandidate：冷却中的候选在错误信息中透出剩余秒数与 retryAfterSec', async () => {
    const mp = await freshModule();
    const store = mockStore([
      { id: 'p1', name: '蚂蚁177', enabled: true, models: ['m1'], defaultModel: 'm1' },
    ]);
    const router = mockRouter({ 'p1::m1': { ok: false, error: 'probe timeout' } });
    // 先探活一次进入失败冷却
    await mp.probeModel(store, router, 'p1', 'm1', { timeoutMs: 100 });

    const r = await mp.selectReachableCandidate(store, router, { provider: 'p1', model: 'm1' });
    assert.equal(r.ok, false);
    assert.ok(r.retryAfterSec > 0, `应返回 retryAfterSec，实际 ${r.retryAfterSec}`);
    assert.match(r.error, /候选链全部不可用（tried 1）/);
    assert.match(r.error, /蚂蚁177:m1/);
    assert.match(r.error, /剩余\d+s/);
    assert.match(r.error, /probe timeout/);
    assert.ok(r.tried[0].cooldownRemainingSec > 0);
    assert.equal(r.tried[0].status, 'cooldown');
  });

  test('selectReachableCandidate：断路器打开的渠道被跳过并提示剩余秒数', async () => {
    const mp = await freshModule();
    const providers = [
      { id: 'p1', name: 'P1', enabled: true, models: ['m1'], defaultModel: 'm1' },
      { id: 'p2', name: 'P2', enabled: true, models: ['m2'], defaultModel: 'm2' },
    ];
    const map = new Map(providers.map(p => [p.id, p]));
    const store = {
      getProviderWithSecret(id) { return map.get(id) || null; },
      listProviders() { return providers; },
      getPublicConfig() { return { providers, routing: { profiles: {} } }; },
      getBreakerStates() {
        return { p1: { isOpen: true, remainingSec: 42, lastError: 'HTTP 503' } };
      },
    };
    const router = mockRouter({
      'p1::m1': { ok: true, latencyMs: 10 },
      'p2::m2': { ok: true, latencyMs: 80 },
    });
    const r = await mp.selectReachableCandidate(store, router, { provider: 'p1', model: 'm1' });
    assert.equal(r.ok, true);
    assert.equal(r.provider, 'p2');
    assert.equal(r._preflight.tried[0].status, 'cooldown');
    assert.equal(r._preflight.tried[0].breakerRemainingSec, 42);
    assert.match(r._preflight.tried[0].reason, /断路器熔断中，剩余 42s/);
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

// ===== 回归：点一下测速后所有测速不可用（3 个根因）=====
describe('speed-test regression', () => {
  test('testProvider：慢上游在 timeoutMs 内真中止 fetch 并归一超时文案', async () => {
    const { createServer } = await import('node:http');
    const { pathToFileURL } = await import('node:url');
    const llmUrl = new URL('../vendor/external-orchestrator/lib/llm-client.mjs', import.meta.url).href;
    const llm = await import(llmUrl);

    let abortedAt = 0;
    let reqSeen = 0;
    const timers = [];
    const server = createServer((req, res) => {
      reqSeen++;
      const onClose = () => { if (!abortedAt) abortedAt = Date.now(); };
      req.on('close', onClose);
      res.on('close', onClose);
      // 慢响应：5s 后才回，超时后连接应被客户端 abort
      timers.push(setTimeout(() => { try { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: 'OK' } }] })); } catch { /* 已 abort */ } }, 5000));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    const failures = [];
    const testResults = [];
    const store = {
      getProviderWithSecret(id) {
        return { id, name: 'Slow', baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'k', protocol: 'openai', models: ['m'], defaultModel: 'm' };
      },
      recordFailure: (id, msg) => failures.push(msg),
      recordSuccess: () => {},
      updateProviderTestResult: (id, r) => testResults.push(r),
    };

    const t0 = Date.now();
    const startedAt = t0;
    try {
      const r = await llm.testProvider(store, 'p', 'm', { timeoutMs: 150 });
      const elapsed = Date.now() - t0;
      assert.equal(r.ok, false, '超时应返回 ok:false');
      assert.ok(elapsed < 2500, `应在超时内返回，实际 ${elapsed}ms`);
      assert.match(String(r.message), /测试超时/, 'message 含 测试超时');
      assert.match(String(r.message), /150ms/, 'message 含 timeoutMs 数值');
      assert.equal(failures.length, 1, 'recordFailure 被调用一次');
      assert.equal(testResults.length, 1, 'updateProviderTestResult 被调用一次');
      assert.equal(testResults[0].ok, false);
      // 确认底层 HTTP 连接被真正 abort（server 端 close 事件在 2000ms 内触发）
      const deadline = Date.now() + 2000;
      while (!abortedAt && Date.now() < deadline) await new Promise((r2) => setTimeout(r2, 20));
      assert.ok(reqSeen >= 1, 'server 端收到请求');
      assert.ok(abortedAt > 0 && abortedAt - startedAt < 2000, `底层连接应在 2000ms 内被 abort，实际 ${abortedAt ? abortedAt - startedAt : 'never'}ms`);
    } finally {
      for (const t of timers) clearTimeout(t);
      await new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); });
    }
  });

  test('isWorkerFailureHealable：仅派工类工具可自愈', async () => {
    const { isWorkerFailureHealable } = await import('./router.mjs');
    assert.equal(isWorkerFailureHealable('so_worker_execute'), true);
    assert.equal(isWorkerFailureHealable('so_worker_generate'), true);
    assert.equal(isWorkerFailureHealable('so_worker_test_provider'), false);
    assert.equal(isWorkerFailureHealable('so_worker_list_models'), false);
  });

  test('router.mjs 源码守卫：worker-failure 触发点被 isWorkerFailureHealable(toolName) 包裹', () => {
    const src = readFileSync(new URL('./router.mjs', import.meta.url), 'utf8');
    // 1) 守卫函数存在且只放行派工类工具（见上一条单测的行为断言）
    assert.match(src, /export function isWorkerFailureHealable\(toolName\)\s*\{/, 'isWorkerFailureHealable 守卫函数必须导出');
    // 2) emitEvent('worker-failure') 必须位于
    //    if (route.source === 'external-orchestrator' && isWorkerFailureHealable(toolName)) { ... } 块内
    const guardRe = /if\s*\(\s*route\.source === 'external-orchestrator' && isWorkerFailureHealable\(toolName\)\s*\)\s*\{[\s\S]{0,400}?emitEvent\('worker-failure'/;
    assert.match(src, guardRe, "emitEvent('worker-failure') 必须被 isWorkerFailureHealable(toolName) 守卫包裹");
    // 3) 全文件仅此一处触发点，避免出现绕过守卫的裸 emit
    const occurrences = src.split("emitEvent('worker-failure'").length - 1;
    assert.equal(occurrences, 1, "emitEvent('worker-failure') 应仅出现一次（且已在守卫块内）");
  });

  test('createRouter：只读探活工具失败不触发 bus worker-failure/escalate（不 spawn 子进程）', async () => {
    const { createRouter } = await import('./router.mjs');
    const emits = [];
    let escalated = 0;
    const bus = {
      emit: async (name, payload) => { emits.push({ name, payload }); return { escalation: null }; },
      escalate: async () => { escalated++; return null; },
      setCurrentRun: () => {},
      traceNode: () => {},
      autoDeescalate: () => {},
      getActivePreset: () => null,
    };
    const router = createRouter({ sourcePaths: {}, bus });
    // 注入桩：拦截 pool.start / pool.sendRpc，彻底避免 spawn 真实 MCP 子进程与 10s 握手等待
    let startCalls = 0;
    let rpcCalls = 0;
    router.pool.start = async () => { startCalls++; return { ok: true }; };
    router.pool.health = () => ({ modules: { 'external-orchestrator': { status: 'stopped' } } });
    router.pool.sendRpc = async () => {
      rpcCalls++;
      throw new Error('stub rpc failure');
    };

    const t0 = Date.now();
    const r = await router.callTool('so_worker_test_provider', { provider: 'p', model: 'm' });
    const elapsed = Date.now() - t0;

    assert.equal(r.ok, false, '探活失败应返回 ok:false');
    assert.equal(r.error, 'stub rpc failure', '返回底层桩错误信息');
    assert.equal(startCalls, 1, '走通 subprocess 分支（start 桩被调用一次）');
    assert.equal(rpcCalls, 1, 'sendRpc 桩被调用一次');
    assert.ok(elapsed < 1000, `必须快速返回（无真实子进程/握手等待），实际 ${elapsed}ms`);
    assert.equal(emits.filter((e) => e.name === 'worker-failure').length, 0, '探活失败不得 emit worker-failure');
    assert.equal(escalated, 0, '探活失败不得 escalate 召唤专家');
  });
});
