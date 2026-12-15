// fuse.mjs · S6 单插件 P3
// 熔断护栏 — B27 验证（ADR-003 + ADR-009）
//
// 算法（ADR-003 多维状态指纹）：
// - maxAutoContinuePerRun = 3：单次 run 最多自动续跑 3 次
// - noProgressBackoff = 2：连续 2 次无进展 → 熔断
// - computeUnitsPerRun = 25：快模型=1 分，强推理=8 分
// - progressAlgorithm = multi-dimensional-state-fingerprint
// - stages: readonly / write / errorDedup
// - same-stack-2x → fuse（错误指纹去重）
//
// cost 三层互补（ADR-009）：
// 1. 算力积分（硬熔断主体，确定性）
// 2. 8788 网关成本账本（参考显示，不参与硬裁决）
// 3. token 不参与裁决（测量悖论）

import { createHash } from 'node:crypto';

const LOG_TAG = '[stitu-o]';

export function createFuse(userConfig = {}) {
  const cfg = {
    maxAutoContinuePerRun: 3,
    noProgressBackoff: 2,
    computeUnitsPerRun: 25,
    modelWeights: { fast: 1, 'strong-reasoning': 8 },
    ...userConfig,
  };

  const runs = new Map(); // runId -> state
  const eventLog = [];

  function log(event, runId, detail) {
    const traceId = Math.random().toString(36).slice(2, 10);
    eventLog.push({ ts: new Date().toISOString(), event, runId, detail, traceId });
    if (eventLog.length > 1000) eventLog.shift();
    console.error(`${LOG_TAG} fuse ${event} ${runId || ''} ${detail || ''} traceId=${traceId}`);
  }

  // 多维状态指纹 — 判定是否有进展
  function fingerprint(state) {
    const h = createHash('sha256');
    // 维度1: 文件树 hash（写阶段）
    if (state.fileTreeHash) h.update('tree:' + state.fileTreeHash);
    // 维度2: 工具调用参数去重
    if (state.callParams) h.update('params:' + JSON.stringify(state.callParams));
    // 维度3: 结论/输出 hash
    if (state.conclusion) h.update('concl:' + state.conclusion);
    // 维度4: 错误堆栈（错误去重阶段）
    if (state.errorStack) h.update('err:' + state.errorStack);
    return h.digest('hex').slice(0, 16);
  }

  // 开始一个 run
  function startRun(runId, initialState = {}) {
    runs.set(runId, {
      autoContinues: 0,
      noProgressCount: 0,
      computeUnitsUsed: 0,
      fingerprints: [],
      errorStacks: [],
      fused: false,
      startedAt: new Date().toISOString(),
      state: initialState,
    });
    log('RUN-START', runId, `units_budget=${cfg.computeUnitsPerRun}`);
    return { ok: true, runId };
  }

  // 检查是否允许自动续跑
  function checkAutoContinue(runId, modelType, state) {
    const run = runs.get(runId);
    if (!run) return { allowed: false, reason: 'run-not-found' };
    if (run.fused) return { allowed: false, reason: 'fused' };

    // 判据1: maxAutoContinuePerRun
    if (run.autoContinues >= cfg.maxAutoContinuePerRun) {
      run.fused = true;
      log('FUSE-MAX-CONTINUE', runId, `count=${run.autoContinues} max=${cfg.maxAutoContinuePerRun}`);
      return { allowed: false, reason: 'max-auto-continue-exceeded', fused: true };
    }

    // 判据2: 算力积分
    const weight = cfg.modelWeights[modelType] || 1;
    if (run.computeUnitsUsed + weight > cfg.computeUnitsPerRun) {
      run.fused = true;
      log('FUSE-COMPUTE-UNITS', runId, `used=${run.computeUnitsUsed} + ${weight} > ${cfg.computeUnitsPerRun}`);
      return { allowed: false, reason: 'compute-units-exceeded', fused: true };
    }

    // 判据3: 多维状态指纹 — 无进展检测
    if (state) {
      const fp = fingerprint(state);
      if (run.fingerprints.includes(fp)) {
        run.noProgressCount++;
        log('NO-PROGRESS', runId, `count=${run.noProgressCount} fp=${fp}`);
        if (run.noProgressCount >= cfg.noProgressBackoff) {
          run.fused = true;
          log('FUSE-NO-PROGRESS', runId, `count=${run.noProgressCount} backoff=${cfg.noProgressBackoff}`);
          return { allowed: false, reason: 'no-progress-backoff', fused: true };
        }
      } else {
        run.fingerprints.push(fp);
        run.noProgressCount = 0; // 有进展，重置
      }
    }

    // 判据4: 错误指纹去重 — same-stack-2x
    if (state?.errorStack) {
      if (run.errorStacks.includes(state.errorStack)) {
        run.fused = true;
        log('FUSE-SAME-STACK', runId, `stack=${state.errorStack.slice(0, 40)}`);
        return { allowed: false, reason: 'same-stack-2x', fused: true };
      }
      run.errorStacks.push(state.errorStack);
    }

    // 允许续跑
    run.autoContinues++;
    run.computeUnitsUsed += weight;
    log('AUTO-CONTINUE', runId, `count=${run.autoContinues} units=${run.computeUnitsUsed}/${cfg.computeUnitsPerRun}`);
    return { allowed: true, runId, autoContinues: run.autoContinues, computeUnitsUsed: run.computeUnitsUsed };
  }

  // 记录进展（手动调用，非续跑路径）
  function recordProgress(runId, state) {
    const run = runs.get(runId);
    if (!run) return { ok: false };
    const fp = fingerprint(state);
    if (!run.fingerprints.includes(fp)) {
      run.fingerprints.push(fp);
      run.noProgressCount = 0;
    }
    return { ok: true, fingerprints: run.fingerprints.length };
  }

  // 熔断状态
  function isFused(runId) {
    const run = runs.get(runId);
    return run ? run.fused : false;
  }

  // 获取 run 状态
  function status(runId) {
    const run = runs.get(runId);
    if (!run) return null;
    return {
      autoContinues: run.autoContinues,
      maxAutoContinue: cfg.maxAutoContinuePerRun,
      computeUnitsUsed: run.computeUnitsUsed,
      computeUnitsBudget: cfg.computeUnitsPerRun,
      noProgressCount: run.noProgressCount,
      noProgressBackoff: cfg.noProgressBackoff,
      fingerprints: run.fingerprints.length,
      errorStacks: run.errorStacks.length,
      fused: run.fused,
    };
  }

  // 重置 run
  function reset(runId) {
    runs.delete(runId);
    log('RUN-RESET', runId);
  }

  // B27 测试：模拟无限续跑，验证熔断触发
  function b27Test() {
    const results = { test: 'B27-fuse', steps: [], ok: true };
    function step(name, detail, status = 'ok') {
      results.steps.push({ step: name, detail, status });
      console.error(`${LOG_TAG} b27 ${name} ${detail}`);
    }

    const runId = 'b27-test-' + Date.now();
    startRun(runId);

    // 测试1: maxAutoContinuePerRun 熔断
    let fused = false;
    for (let i = 0; i < cfg.maxAutoContinuePerRun + 2; i++) {
      const r = checkAutoContinue(runId, 'fast', { conclusion: `step-${i}` });
      if (r.fused) { fused = true; break; }
    }
    if (fused) step('MAX-CONTINUE', `fused after ${cfg.maxAutoContinuePerRun} continues`);
    else { step('MAX-CONTINUE', 'not fused!', 'fail'); results.ok = false; }

    reset(runId);

    // 测试2: compute units 熔断
    startRun(runId);
    fused = false;
    for (let i = 0; i < 10; i++) {
      const r = checkAutoContinue(runId, 'strong-reasoning', { conclusion: `step-${i}` });
      if (r.fused) { fused = true; break; }
    }
    // 25 / 8 = 3.125 → 第4次强模型续跑熔断
    if (fused) step('COMPUTE-UNITS', `fused after strong-model continues`);
    else { step('COMPUTE-UNITS', 'not fused!', 'fail'); results.ok = false; }

    reset(runId);

    // 测试3: no-progress 熔断
    startRun(runId);
    fused = false;
    const sameState = { fileTreeHash: 'same', callParams: 'same', conclusion: 'same' };
    for (let i = 0; i < cfg.noProgressBackoff + 2; i++) {
      const r = checkAutoContinue(runId, 'fast', sameState);
      if (r.fused) { fused = true; break; }
    }
    if (fused) step('NO-PROGRESS', `fused after ${cfg.noProgressBackoff} no-progress`);
    else { step('NO-PROGRESS', 'not fused!', 'fail'); results.ok = false; }

    reset(runId);

    // 测试4: same-stack-2x 熔断
    startRun(runId);
    fused = false;
    const errStack = 'Error: ENOENT at fs.open (node:fs:...) ';
    checkAutoContinue(runId, 'fast', { errorStack: errStack, conclusion: 'a' });
    const r2 = checkAutoContinue(runId, 'fast', { errorStack: errStack, conclusion: 'b' });
    if (r2.fused) step('SAME-STACK', `fused on 2nd same stack`);
    else { step('SAME-STACK', 'not fused!', 'fail'); results.ok = false; }

    // 测试5: 正常续跑不熔断
    reset(runId);
    startRun(runId);
    let allOk = true;
    for (let i = 0; i < 2; i++) {
      const r = checkAutoContinue(runId, 'fast', { conclusion: `unique-${i}`, fileTreeHash: `tree-${i}` });
      if (!r.allowed) { allOk = false; break; }
    }
    if (allOk) step('NO-FALSE-FUSE', 'normal continues allowed');
    else { step('NO-FALSE-FUSE', 'falsely fused!', 'fail'); results.ok = false; }

    results.ok = results.steps.every(s => s.status !== 'fail');
    return results;
  }

  return {
    startRun,
    checkAutoContinue,
    recordProgress,
    isFused,
    status,
    reset,
    b27Test,
    getConfig: () => ({ ...cfg }),
    getEventLog: () => [...eventLog],
  };
}

export { createFuse as create };
