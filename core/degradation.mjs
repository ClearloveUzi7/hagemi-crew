// degradation.mjs · S5 装配成立
// 逐模块退化 — 4 独立 kill switch + degraded 状态（D2 B-2）
//
// 设计依据：
// - D2 B-2: 合并后 asar 补丁失效四项功能一起报错
//   必须加硬验收：运行时逐模块退化
//   4 独立 kill switch + degraded 状态
//   4 单关闭 + 1 全关测试
// - ADR-002: 混合分层态
// - integration-surface: 4 upstreams
//
// 职责：
// 1. 4 独立 kill switch（每上游一个）
// 2. degraded 状态报告
// 3. 退化测试框架：4 单关 + 1 全关
// 4. 确认单模块失效不级联

import { randomUUID } from 'node:crypto';

const LOG_TAG = '[stitu-o]';

// 4 模块定义（与 process-pool 一致）
const MODULE_IDS = ['azure-orbit', 'external-orchestrator', 'agy-agency-agents', 'auto-continue'];

export function createDegradationManager(processPool) {
  const killSwitches = new Map();
  const degradedState = new Map();
  const testLog = [];

  for (const id of MODULE_IDS) {
    killSwitches.set(id, false);
    degradedState.set(id, { killed: false, degraded: false, lastError: null, healthScore: 1.0 });
  }

  function log(event, detail, traceId) {
    const entry = { ts: new Date().toISOString(), event, detail, traceId: traceId || randomUUID().slice(0, 8) };
    testLog.push(entry);
    if (testLog.length > 500) testLog.shift();
    console.error(`${LOG_TAG} degrade ${event} ${detail || ''} traceId=${entry.traceId}`);
  }

  // kill 单个模块
  function killModule(moduleId) {
    if (!MODULE_IDS.includes(moduleId)) return { ok: false, error: 'unknown module' };
    killSwitches.set(moduleId, true);
    const ds = degradedState.get(moduleId);
    ds.killed = true;
    ds.degraded = true;
    ds.healthScore = 0;
    log('KILL', moduleId);
    // 通知 process-pool
    if (processPool && processPool.killModule) processPool.killModule(moduleId);
    return { ok: true, moduleId };
  }

  // 恢复单个模块
  function reviveModule(moduleId) {
    if (!MODULE_IDS.includes(moduleId)) return { ok: false, error: 'unknown module' };
    killSwitches.set(moduleId, false);
    const ds = degradedState.get(moduleId);
    ds.killed = false;
    ds.degraded = false;
    ds.healthScore = 1.0;
    log('REVIVE', moduleId);
    if (processPool && processPool.reviveModule) processPool.reviveModule(moduleId);
    return { ok: true, moduleId };
  }

  // 全关
  function killAll() {
    for (const id of MODULE_IDS) {
      killSwitches.set(id, true);
      const ds = degradedState.get(id);
      ds.killed = true;
      ds.degraded = true;
      ds.healthScore = 0;
    }
    log('KILL-ALL', 'all 4 modules killed');
    if (processPool && processPool.killAll) processPool.killAll();
    return { ok: true, count: 4 };
  }

  // 全恢复
  function reviveAll() {
    for (const id of MODULE_IDS) {
      killSwitches.set(id, false);
      const ds = degradedState.get(id);
      ds.killed = false;
      ds.degraded = false;
      ds.healthScore = 1.0;
    }
    log('REVIVE-ALL', 'all 4 modules revived');
    if (processPool && processPool.reviveAll) processPool.reviveAll();
    return { ok: true, count: 4 };
  }

  // 退化状态报告
  function degradedReport() {
    const report = {
      overall: 'healthy',
      modules: {},
      killedCount: 0,
      degradedCount: 0,
      runningCount: 0,
    };
    for (const id of MODULE_IDS) {
      const ds = degradedState.get(id);
      report.modules[id] = {
        killed: ds.killed,
        degraded: ds.degraded,
        healthScore: ds.healthScore,
        lastError: ds.lastError,
      };
      if (ds.killed) report.killedCount++;
      else if (ds.degraded) report.degradedCount++;
      else report.runningCount++;
    }
    if (report.killedCount === 4) report.overall = 'all-killed';
    else if (report.killedCount > 0 || report.degradedCount > 0) report.overall = 'degraded';
    return report;
  }

  // 退化测试：4 单关 + 1 全关
  async function runDegradationTests() {
    const results = { test: 'degradation', steps: [], ok: true };
    function step(name, detail, status = 'ok') {
      results.steps.push({ step: name, detail, status });
      console.error(`${LOG_TAG} degrade-test ${name} ${detail}`);
    }

    // 确保初始状态全运行
    reviveAll();
    const initial = degradedReport();
    step('INITIAL', `overall=${initial.overall} running=${initial.runningCount}`);
    if (initial.overall !== 'healthy') { results.ok = false; step('INITIAL-FAIL', 'not healthy', 'fail'); return results; }

    // 4 单关测试
    for (const id of MODULE_IDS) {
      killModule(id);
      const r = degradedReport();
      const expectedKilled = 1;
      const expectedRunning = 3;
      if (r.killedCount === expectedKilled && r.runningCount === expectedRunning) {
        step(`SINGLE-KILL-${id}`, `killed=${r.killedCount} running=${r.runningCount}`);
      } else {
        step(`SINGLE-KILL-${id}`, `expected killed=1 running=3 got killed=${r.killedCount} running=${r.runningCount}`, 'fail');
        results.ok = false;
      }
      // 验证其他 3 个模块不受影响（不级联）
      for (const other of MODULE_IDS) {
        if (other === id) continue;
        if (degradedState.get(other).killed) {
          step(`CASCADE-CHECK-${id}->${other}`, 'cascade detected!', 'fail');
          results.ok = false;
        }
      }
      reviveModule(id);
    }

    // 1 全关测试
    killAll();
    const r = degradedReport();
    if (r.killedCount === 4 && r.overall === 'all-killed') {
      step('ALL-KILL', `killed=${r.killedCount} overall=${r.overall}`);
    } else {
      step('ALL-KILL', `expected killed=4 got killed=${r.killedCount}`, 'fail');
      results.ok = false;
    }

    // 验证全关后不崩溃
    try {
      const report = degradedReport();
      step('NO-CRASH', `report ok overall=${report.overall}`);
    } catch (err) {
      step('NO-CRASH', err.message, 'fail');
      results.ok = false;
    }

    // 恢复
    reviveAll();
    const restored = degradedReport();
    step('RESTORE', `overall=${restored.overall} running=${restored.runningCount}`);
    if (restored.overall !== 'healthy') { results.ok = false; step('RESTORE-FAIL', 'not healthy', 'fail'); }

    results.ok = results.steps.every(s => s.status !== 'fail');
    return results;
  }

  return {
    killModule,
    reviveModule,
    killAll,
    reviveAll,
    degradedReport,
    runDegradationTests,
    isKilled: (id) => killSwitches.get(id) || false,
    getKillSwitches: () => new Map(killSwitches),
    getTestLog: () => [...testLog],
  };
}

export { createDegradationManager as createDegradation };
