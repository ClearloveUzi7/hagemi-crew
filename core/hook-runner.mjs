// hook-runner.mjs · S5 装配成立
// hook 调度器 — 解决 hook 合并四难点（D11 B-4）
//
// 四难点：
// 1. 单事件总预算：所有 hook 共享一个时间预算，超时熔断
// 2. 同路径冲突：vendor/<id>/ 整树 — 两个 hook 不可写同一路径
// 3. 失败传播：单个 hook 失败不级联，隔离 + 降级
// 4. 幂等：scopedRewrite 名字=目录 — 重跑结果一致
//
// 设计依据：
// - D11 B-4: hook 合并四难点
// - D6 ADR-010: 失败分类 auth/config 停 / transient 重试 / capability 升维
// - ADR-003: 熔断算法 — 多维状态指纹
// - D4 A-1: 安全闸门上移编排层

import { randomUUID } from 'node:crypto';

const LOG_TAG = '[stitu-o]';

const DEFAULT_CONFIG = {
  eventBudgetMs: 5000,
  vendorRoot: 'vendor',
  maxFailuresPerEvent: 2,
  scopedRewritePrefix: 'scoped-',
  hookTimeoutMs: 2000,
};

export function createHookRunner(userConfig = {}) {
  const config = { ...DEFAULT_CONFIG, ...userConfig };
  const hooks = new Map();
  const rewriteDirs = new Map();
  const eventLog = [];

  function registerHook(name, fn, paths = [], scope = 'default') {
    if (hooks.has(name)) {
      log('HOOK-REPLACE', name, 're-register (idempotent)');
    }
    hooks.set(name, { fn, paths: new Set(paths), scope, name });
    log('HOOK-REGISTER', name, `paths=${paths.length} scope=${scope}`);
  }

  function registerScopedRewrite(name, dirPath) {
    const key = config.scopedRewritePrefix + name;
    if (rewriteDirs.has(key)) {
      log('SCOPED-EXISTS', key, 'skip (idempotent)');
      return { registered: false, dir: rewriteDirs.get(key) };
    }
    rewriteDirs.set(key, dirPath);
    log('SCOPED-REGISTER', key, `dir=${dirPath}`);
    return { registered: true, dir: dirPath };
  }

  function detectPathConflicts(hookNames) {
    const pathMap = new Map();
    for (const name of hookNames) {
      const hook = hooks.get(name);
      if (!hook) continue;
      for (const p of hook.paths) {
        const normalized = normalizePath(p);
        if (!pathMap.has(normalized)) pathMap.set(normalized, []);
        pathMap.get(normalized).push(name);
      }
    }
    const conflicts = [];
    for (const [path, names] of pathMap) {
      if (names.length > 1) conflicts.push({ path, hooks: names });
    }
    return conflicts;
  }

  function normalizePath(p) {
    const vendorMatch = p.match(/^(vendor\/[^/]+\/)/);
    if (vendorMatch) return vendorMatch[1];
    return p;
  }

  async function runEvent(eventName, eventPayload, hookNames = null) {
    const traceId = randomUUID().slice(0, 8);
    const eventLog_ = { traceId, eventName, startedAt: new Date().toISOString(), results: [], conflicts: [], failures: 0 };

    const targets = hookNames || [...hooks.keys()];
    if (targets.length === 0) {
      log('EVENT-EMPTY', eventName, traceId, 'no hooks');
      return { traceId, eventName, results: [], skipped: true };
    }

    const conflicts = detectPathConflicts(targets);
    eventLog_.conflicts = conflicts;
    if (conflicts.length > 0) {
      log('EVENT-CONFLICT', eventName, traceId, `${conflicts.length} conflicts`);
      const conflictedHooks = new Set();
      for (const c of conflicts) for (const h of c.hooks) conflictedHooks.add(h);
      const safeTargets = targets.filter(t => !conflictedHooks.has(t));
      for (const h of conflictedHooks) {
        eventLog_.results.push({ name: h, status: 'conflict-skipped', durationMs: 0 });
      }
      return executeHooks(eventName, eventPayload, safeTargets, traceId, eventLog_);
    }

    return executeHooks(eventName, eventPayload, targets, traceId, eventLog_);
  }

  async function executeHooks(eventName, eventPayload, targets, traceId, eventLog_) {
    const budgetStart = performance.now();
    let failures = 0;

    for (const name of targets) {
      const elapsed = performance.now() - budgetStart;
      if (elapsed > config.eventBudgetMs) {
        log('EVENT-BUDGET-EXCEEDED', eventName, traceId, `elapsed=${elapsed.toFixed(0)}ms`);
        eventLog_.results.push({ name, status: 'budget-skipped', durationMs: 0 });
        continue;
      }

      if (failures >= config.maxFailuresPerEvent) {
        log('EVENT-FAILURE-LIMIT', eventName, traceId, `failures=${failures}`);
        eventLog_.results.push({ name, status: 'failure-limit-skipped', durationMs: 0 });
        continue;
      }

      const hook = hooks.get(name);
      if (!hook) {
        eventLog_.results.push({ name, status: 'not-found', durationMs: 0 });
        continue;
      }

      const t0 = performance.now();
      try {
        const result = await withTimeout(hook.fn(eventPayload), config.hookTimeoutMs, name);
        const ms = (performance.now() - t0).toFixed(0);
        eventLog_.results.push({ name, status: 'ok', durationMs: Number(ms), result });
        log('HOOK-OK', name, traceId, `${ms}ms`);
      } catch (err) {
        const ms = (performance.now() - t0).toFixed(0);
        failures++;
        eventLog_.failures = failures;
        eventLog_.results.push({ name, status: 'failed', durationMs: Number(ms), error: err.message });
        log('HOOK-FAIL', name, traceId, `${ms}ms ${err.message}`);
      }
    }

    eventLog_.finishedAt = new Date().toISOString();
    eventLog_.totalMs = performance.now() - budgetStart;
    eventLog.push(eventLog_);
    return eventLog_;
  }

  function withTimeout(promise, ms, name) {
    return Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error(`hook ${name} timeout ${ms}ms`)), ms)),
    ]);
  }

  function log(event, moduleId, traceId, detail) {
    const entry = { ts: new Date().toISOString(), event, moduleId, traceId, detail };
    eventLog.push(entry);
    if (eventLog.length > 2000) eventLog.shift();
    console.error(`${LOG_TAG} hook ${event} ${moduleId || ''} traceId=${traceId} ${detail || ''}`);
  }

  return {
    register: registerHook,
    registerScopedRewrite,
    run: runEvent,
    getHooks: () => [...hooks.keys()],
    getEventLog: () => [...eventLog],
    getConfig: () => ({ ...config }),
    isScopedRegistered: (name) => rewriteDirs.has(config.scopedRewritePrefix + name),
    checkConflicts: (hookNames) => detectPathConflicts(hookNames),
    clear() { hooks.clear(); rewriteDirs.clear(); eventLog.length = 0; },
  };
}

export { createHookRunner as createRunner };
