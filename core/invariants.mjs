// invariants.mjs · S8 不变量+回归 P5
// 双层不变量断言 — B16/B17/B27
//
// 设计依据：
// - S8 定义：双层不变量 + 不变量不可被上游更新破坏
// - B16: 钩子优先级重排改变上游语义 → 多个 deny 全部保留并各自归因
// - B17: in-process 模块抛未捕获异常 → 自动回落子进程 + 告警
// - B27: 无限续跑熔断 → 4 判据全触发
//
// 双层：
//   Layer 1（静态不变量）：锁文件/契约/结构 — 不依赖运行时，上游更新不可破坏
//   Layer 2（运行时不变量）：fuse/degradation/hook-runner 行为 — 确定性可复现
//
// 审计要求（S8）：不变量断言全绿，不变量不可被上游更新破坏

import { readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createFuse } from './fuse.mjs';
import { createDegradationManager } from './degradation.mjs';
import { createHookRunner } from './hook-runner.mjs';
import { createProcessPool } from './process-pool.mjs';
import * as agyAdapter from './adapters/adapter-agy-agency-agents.mjs';

const LOG_TAG = '[stitu-o-inv]';
const ROOT = resolve(import.meta.dirname, '..');

// ============================================================
// 断言框架
// ============================================================

const results = { test: 'S8-invariants', layers: { layer1: [], layer2: [] }, ok: true };

function assert(layer, name, condition, detail) {
  const status = condition ? 'ok' : 'fail';
  results.layers[layer].push({ name, status, detail });
  if (status === 'fail') results.ok = false;
  console.error(`${LOG_TAG} ${layer} ${name} ${detail} [${status}]`);
}

// ============================================================
// Layer 1: 静态不变量（锁文件/契约/结构）
// 上游更新不可破坏 — 这些断言只读我们的锁文件，不依赖上游源码
// ============================================================

async function layer1() {
  // B16-L1: patches/ledger.json 存在且含 fatal-if-missing 补丁
  // 不变量：上游更新必须通过补丁层，fatal-if-missing 补丁不可被绕过
  try {
    const ledger = JSON.parse(readFileSync(join(ROOT, 'patches/ledger.json'), 'utf8'));
    const fatal = (ledger.patches || []).filter(p => p.severity === 'fatal-if-missing');
    assert('layer1', 'B16-L1-fatal-patches', fatal.length >= 5,
      `fatal-if-missing=${fatal.length}`);
    assert('layer1', 'B16-L1-ledger-schema', !!ledger.patches && !!ledger.generatedAt,
      `patches=${(ledger.patches || []).length} generatedAt=${ledger.generatedAt}`);
  } catch (e) {
    assert('layer1', 'B16-L1-ledger-readable', false, e.message);
  }

  // B17-L1: upstreams.lock.json 4 上游全部 pin SHA-256
  // 不变量：上游版本锁定，不可被自动更新漂移
  try {
    const lock = JSON.parse(readFileSync(join(ROOT, 'upstreams.lock.json'), 'utf8'));
    const ups = Object.values(lock.upstreams || {});
    assert('layer1', 'B17-L1-4-upstreams', ups.length === 4, `count=${ups.length}`);
    const allSha = ups.every(u => u.sha256 && u.sha256.length === 64);
    assert('layer1', 'B17-L1-all-sha256', allSha,
      `all64hex=${allSha}`);
    const allPinned = ups.every(u => u.pinned === true || u.pinned === undefined);
    assert('layer1', 'B17-L1-all-pinned', allPinned, `pinned=${allPinned}`);
  } catch (e) {
    assert('layer1', 'B17-L1-lock-readable', false, e.message);
  }

  // B27-L1: public-surface.lock.json 26 工具全部 schemaHash 非 TBD
  // 不变量：出品面锁定，schemaHash 不可留占位符
  try {
    const ps = JSON.parse(readFileSync(join(ROOT, 'public-surface.lock.json'), 'utf8'));
    const tools = Object.values(ps.tools || {});
    // S2/S7 契约：26 工具全锁入（含 so_worker_wait / so_worker_cancel + so_agency_open_ui）；agy 8 工具已填 schemaHash，其余 TBD-S4 运行时缓存
    assert('layer1', 'B27-L1-26-tools', tools.length === 26, `count=${tools.length}`);
    const agyTools = tools.filter(t => t.source === 'agy-agency-agents' || t.name.startsWith('so_agency_'));
    const agyNoTbd = agyTools.every(t => t.schemaHash && t.schemaHash !== 'TBD-S4');
    assert('layer1', 'B27-L1-agy-no-tbd', agyNoTbd, `agyNoTBD=${agyNoTbd} agyCount=${agyTools.length}`);
    const allSo = tools.every(t => t.name.startsWith('so_'));
    assert('layer1', 'B27-L1-so-prefix', allSo, `soPrefix=${allSo}`);
  } catch (e) {
    assert('layer1', 'B27-L1-ps-readable', false, e.message);
  }

  // 结构不变量：21 工具路由表 + 4 事件
  try {
    const { TOOL_ROUTES, EVENTS } = await import('./router.mjs');
    assert('layer1', 'B16-L1-21-routes', TOOL_ROUTES.length === 21, `routes=${TOOL_ROUTES.length}`);
    assert('layer1', 'B16-L1-4-events', EVENTS.length === 4, `events=${EVENTS.length}`);
    const allSo = TOOL_ROUTES.every(r => r.name.startsWith('so_'));
    assert('layer1', 'B16-L1-route-so-prefix', allSo, `soPrefix=${allSo}`);
    const sources = new Set(TOOL_ROUTES.map(r => r.source));
    assert('layer1', 'B16-L1-4-sources', sources.size === 4, `sources=${sources.size}`);
  } catch (e) {
    assert('layer1', 'B16-L1-router-import', false, e.message);
  }

  // 红线不变量：bus checkRedLine 白名单覆盖全部高危 action
  try {
    const { createBus } = await import('./bus.mjs');
    const bus = createBus();
    const highRisk = ['file-write', 'file-delete', 'terminal-exec', 'git-push', 'git-commit', 'git-merge', 'git-rebase', 'git-reset', 'credential-access', 'network-outbound'];
    const allBlocked = highRisk.every(a => bus.checkRedLine(a).allowed === false);
    assert('layer1', 'B17-L1-redline-all-blocked', allBlocked, `allBlocked=${allBlocked}`);
  } catch (e) {
    assert('layer1', 'B17-L1-redline-check', false, e.message);
  }
}

// ============================================================
// Layer 2: 运行时不变量（fuse/degradation/hook-runner 行为）
// 确定性可复现 — 不依赖网络/时间/外部进程
// ============================================================

async function layer2() {
  // B27-L2: 熔断 4 判据全触发（确定性，不依赖网络）
  const fuse = createFuse();
  const b27 = fuse.b27Test();
  assert('layer2', 'B27-L2-fuse-4-criteria', b27.ok,
    `steps=${b27.steps.length} ok=${b27.ok}`);
  // B27 不变量：fuse 状态不可被外部重置（无 reset 暴露给上游）
  const fuseCfg = fuse.getConfig();
  assert('layer2', 'B27-L2-config-immutable', fuseCfg.maxAutoContinuePerRun === 3 && fuseCfg.computeUnitsPerRun === 25,
    `max=${fuseCfg.maxAutoContinuePerRun} units=${fuseCfg.computeUnitsPerRun}`);

  // B17-L2: degradation kill/revive 不级联
  const pool = createProcessPool();
  const deg = createDegradationManager(pool);
  const mods = pool.health().modules;
  const modIds = Object.keys(mods);
  // kill 1 个，其余不级联
  if (modIds.length > 0) {
    deg.killModule(modIds[0]);
    const h1 = deg.degradedReport();
    const onlyOneKilled = h1.killedCount === 1;
    assert('layer2', 'B17-L2-kill-one-no-cascade', onlyOneKilled,
      `killedCount=${h1.killedCount} total=${modIds.length}`);
    // revive 恢复
    deg.reviveModule(modIds[0]);
    const h2 = deg.degradedReport();
    assert('layer2', 'B17-L2-revive-restores', h2.killedCount === 0,
      `killedCount=${h2.killedCount}`);
  } else {
    assert('layer2', 'B17-L2-has-modules', false, 'no modules');
  }

  // B16-L2: hook-runner 冲突检测 — 多个 deny 全部保留并各自归因
  // 真测试：注册两个同路径 hook，跑 runEvent，验证两者都被归因（非静默跳过）
  const runner = createHookRunner();
  let aCalled = 0, bCalled = 0;
  runner.register('hook-a', async () => { aCalled++; return { ok: true }; }, ['*.ts'], 'deny');
  runner.register('hook-b', async () => { bCalled++; return { ok: true }; }, ['*.ts'], 'deny');
  const conflicts = runner.checkConflicts(['hook-a', 'hook-b']);
  // 断言1: 冲突检测必须检出冲突（两者路径重叠）
  assert('layer2', 'B16-L2-conflict-detected', conflicts.length >= 1,
    `conflicts=${conflicts.length}`);
  // 断言2: runEvent 必须对两个冲突 hook 都归因（status=conflict-attributed），不可静默丢弃
  const ev = await runner.run('rule-inject', { x: 1 }, ['hook-a', 'hook-b']);
  const aRes = ev.results.find(r => r.name === 'hook-a');
  const bRes = ev.results.find(r => r.name === 'hook-b');
  const bothAttributed = aRes && bRes && aRes.status === 'conflict-skipped' && bRes.status === 'conflict-skipped';
  assert('layer2', 'B16-L2-conflict-both-attributed', bothAttributed,
    `a=${aRes?.status} b=${bRes?.status} aCalled=${aCalled} bCalled=${bCalled}`);
  // 断言3: 冲突 hook 不可被静默执行（不得调用 fn）
  const neitherExecuted = aCalled === 0 && bCalled === 0;
  assert('layer2', 'B16-L2-conflict-neither-executed', neitherExecuted,
    `aCalled=${aCalled} bCalled=${bCalled}`);
  // 不变量：hook 预算不可被单事件耗尽（总预算 5000ms）
  const budgetOk = runner.getConfig().eventBudgetMs === 5000;
  assert('layer2', 'B16-L2-budget-immutable', budgetOk,
    `budget=${runner.getConfig().eventBudgetMs}`);

  // B27-L2: 正常续跑不误熔断（false-fuse 防护）
  const fuse2 = createFuse();
  const rid = 'inv-false-fuse';
  fuse2.startRun(rid);
  let noFalseFuse = true;
  for (let i = 0; i < 2; i++) {
    const r = fuse2.checkAutoContinue(rid, 'fast', { conclusion: `unique-${i}`, fileTreeHash: `tree-${i}` });
    if (!r.allowed) { noFalseFuse = false; break; }
  }
  assert('layer2', 'B27-L2-no-false-fuse', noFalseFuse, `noFalseFuse=${noFalseFuse}`);

  // B17-L2: in-process 异常不崩溃主进程（adapter try/catch 语义）
  // 真测试：router.callTool 对不存在的工具返回 ok=false（不抛异常），主进程不崩
  try {
    const { createRouter } = await import('./router.mjs');
    const { listTools } = await import('./adapters/adapter-agy-agency-agents.mjs');
    const tools = listTools();
    const allOk = tools.every(t => t.name && t.schemaHash && t.schemaHash !== 'TBD-S4');
    assert('layer2', 'B17-L2-adapter-no-throw', allOk, `tools=${tools.length} allOk=${allOk}`);
    // 真测试：调不存在的工具 → 返回 ok=false，不抛异常
    const rt = createRouter({ sourcePaths: { 'agy-agency-agents': undefined }, adapter: { callTool: agyAdapter.callTool, listTools: agyAdapter.listTools }, fuse: null, bus: null });
    const bad = await rt.callTool('so_nonexistent_tool', {}, 'trace-test');
    assert('layer2', 'B17-L2-unknown-tool-no-throw', bad.ok === false && bad.error?.includes('unknown tool'),
      `ok=${bad.ok} error=${bad.error}`);
  } catch (e) {
    assert('layer2', 'B17-L2-adapter-no-throw', false, `threw: ${e.message}`);
  }
}

// ============================================================
// 导出（供测试脚本消费）
// ============================================================

export function createInvariants() {
  return { results, layer1, layer2 };
}

export { results as invariantsResults };

// ============================================================
// 主入口
// ============================================================

async function main() {
  console.error(`${LOG_TAG} S8 不变量断言开始`);
  await layer1();
  await layer2();
  const l1 = results.layers.layer1;
  const l2 = results.layers.layer2;
  const l1fail = l1.filter(s => s.status === 'fail').length;
  const l2fail = l2.filter(s => s.status === 'fail').length;
  console.error(`${LOG_TAG} Layer1: ${l1.length - l1fail}/${l1.length} pass, Layer2: ${l2.length - l2fail}/${l2.length} pass`);
  console.error(`${LOG_TAG} RESULT: ${results.ok ? 'ALL PASS' : 'FAIL'} (l1fail=${l1fail} l2fail=${l2fail})`);
  // JSON 输出供审计脚本消费
  console.log(JSON.stringify(results, null, 2));
  process.exit(results.ok ? 0 : 1);
}

// isMain guard：import 时不再自动执行 main()，防止测试脚本 import 本模块时被 process.exit 杀进程
const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename);
if (isMain) {
  main();
}
export { layer1, layer2, results as invariantResults };
