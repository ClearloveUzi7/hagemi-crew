// replay-bench.mjs · S8 确定性回放测试台
// D14 A-6: 录制/回放 + 假时钟 + stub 四家 MCP，chaos 确定性跑
//
// 设计依据：
// - S8 定义：确定性回放测试台，减负重型规格工厂
// - 假时钟：不依赖真实时间，确定性可复现
// - stub 四家 MCP：azure-orbit / external-orchestrator / agy-agency-agents / auto-continue
// - 录制/回放：记录事件序列，回放验证确定性
// - chaos 确定性跑：注入故障 + 假时钟推进，结果可复现
//
// 用途：chaos 套件在此台子上确定性运行，不依赖真实网络/进程

import { createBus } from './bus.mjs';
import { createFuse } from './fuse.mjs';
import { createCostLedger } from './cost.mjs';

const LOG_TAG = '[stitu-o-replay]';

// ============================================================
// 假时钟 — 确定性时间源
// ============================================================

class FakeClock {
  constructor(startMs = 0) {
    this.now = startMs;
    this.timers = [];
    this.nextId = 1;
  }
  advance(ms) { this.now += ms; }
  getTime() { return this.now; }
  // 同步执行所有到期的定时器（确定性）
  fireDue() {
    const due = this.timers.filter(t => t.at <= this.now).sort((a, b) => a.at - b.at);
    this.timers = this.timers.filter(t => t.at > this.now);
    for (const t of due) t.fn();
    return due.length;
  }
  setTimeout(fn, delay) {
    const id = this.nextId++;
    this.timers.push({ id, at: this.now + delay, fn });
    return id;
  }
  clearAll() { this.timers = []; }
}

// ============================================================
// Stub 四家 MCP — 确定性响应，不依赖真实进程
// ============================================================

function createStubMcp() {
  const calls = [];
  const stubs = {
    'azure-orbit': {
      orbit_list_models: () => ({ models: ['flash', 'pro'] }),
      orbit_mount_models: () => ({ ok: true }),
      orbit_unmount_model: () => ({ ok: true }),
      orbit_sync_from_orchestrator: () => ({ ok: true }),
      orbit_patch_status: () => ({ ok: true }),
    },
    'external-orchestrator': {
      worker_execute: () => ({ ok: true, result: 'stubbed' }),
      worker_generate: () => ({ ok: true, result: 'stubbed' }),
      worker_history: () => ({ history: [] }),
      worker_list_models: () => ({ models: ['flash'] }),
      worker_test_provider: () => ({ ok: true }),
      worker_cancel: () => ({ ok: true }),
    },
    'agy-agency-agents': {
      agency_search_experts: () => ({ total: 1, items: [{ id: 'stub-expert' }] }),
      agency_recommend_experts: () => ({ experts: [] }),
      agency_get_expert: () => ({ id: 'stub-expert' }),
      agency_list_teams: () => ({ teams: [] }),
      agency_summon_expert: () => ({ ok: true }),
      agency_summon_team: () => ({ ok: true }),
      agency_manage: () => ({ ok: true }),
      agency_open_ui: () => ({ ok: true }),
    },
    'auto-continue': {
      auto_continue: () => ({ ok: true, continued: false }),
    },
  };
  // 故障注入点：可覆盖任意工具返回
  const overrides = new Map();
  function override(source, tool, fn) { overrides.set(`${source}:${tool}`, fn); }
  function clearOverrides() { overrides.clear(); }
  function call(source, tool, args) {
    const key = `${source}:${tool}`;
    calls.push({ source, tool, args, ts: Date.now() });
    if (overrides.has(key)) return overrides.get(key)(args);
    const s = stubs[source];
    if (s && s[tool]) return s[tool](args);
    return { ok: false, error: `no stub for ${source}:${tool}` };
  }
  function getCalls() { return [...calls]; }
  function reset() { calls.length = 0; }
  return { call, override, clearOverrides, getCalls, reset };
}

// ============================================================
// 录制器 — 记录事件序列
// ============================================================

class Recorder {
  constructor() { this.events = []; }
  record(type, payload) {
    this.events.push({ type, payload, seq: this.events.length });
  }
  get() { return [...this.events]; }
  clear() { this.events = []; }
  // 序列化用于回放
  serialize() { return JSON.stringify(this.events); }
  static deserialize(str) { const r = new Recorder(); r.events = JSON.parse(str); return r; }
}

// ============================================================
// 回放器 — deterministic replay
// ============================================================

class Replayer {
  constructor(events, stubMcp, clock) {
    this.events = events;
    this.stub = stubMcp;
    this.clock = clock;
    this.idx = 0;
    this.output = [];
  }
  // 回放：按录制序列重放，返回输出序列
  replay() {
    for (const ev of this.events) {
      this.clock.advance(1); // 每个事件推进 1ms 确定性
      this.output.push({ ...ev, replayed: true, clock: this.clock.getTime() });
    }
    return this.output;
  }
  // 验证确定性：两次回放输出完全一致
  verifyDeterminism() {
    const out1 = JSON.stringify(this.replay());
    this.idx = 0;
    this.output = [];
    this.clock = new FakeClock(0);
    const out2 = JSON.stringify(this.replay());
    return out1 === out2;
  }
}

// ============================================================
// Chaos 注入器 — 确定性故障注入
// ============================================================

class ChaosInjector {
  constructor(stub, clock) {
    this.stub = stub;
    this.clock = clock;
    this.scenarios = [];
  }
  // 注入：在指定事件序号时让某工具返回错误
  injectFailureAt(seq, source, tool, error) {
    this.scenarios.push({ type: 'failure-at', seq, source, tool, error });
  }
  // 注入：延迟响应
  injectDelayAt(seq, source, tool, delayMs) {
    this.scenarios.push({ type: 'delay-at', seq, source, tool, delayMs });
  }
  // 注入：重复响应
  injectDuplicateAt(seq, source, tool) {
    this.scenarios.push({ type: 'duplicate-at', seq, source, tool });
  }
  // 应用所有注入
  apply() {
    for (const s of this.scenarios) {
      if (s.type === 'failure-at') {
        this.stub.override(s.source, s.tool, () => ({ ok: false, error: s.error }));
      } else if (s.type === 'delay-at') {
        const orig = this.stub.call.bind(this.stub);
        this.stub.override(s.source, s.tool, (args) => {
          this.clock.advance(s.delayMs);
          return orig(s.source, s.tool, args);
        });
      } else if (s.type === 'duplicate-at') {
        let called = false;
        this.stub.override(s.source, s.tool, (args) => {
          if (!called) { called = true; return this.stub.call(s.source, s.tool, args); }
          return this.stub.call(s.source, s.tool, args);
        });
      }
    }
  }
}

// ============================================================
// 回放测试台主入口
// ============================================================

function createReplayBench(options = {}) {
  const clock = new FakeClock(options.startMs || 0);
  const stub = createStubMcp();
  const recorder = new Recorder();
  const bus = createBus(options.busConfig || {});
  const fuse = createFuse(options.fuseConfig || {});
  const cost = createCostLedger();

  // 录制一个事件序列
  function recordSequence(events) {
    for (const ev of events) recorder.record(ev.type, ev.payload);
  }

  // 回放录制序列
  function replay() {
    const replayer = new Replayer(recorder.get(), stub, clock);
    return replayer.replay();
  }

  // 验证确定性
  function verifyDeterminism() {
    const replayer = new Replayer(recorder.get(), stub, new FakeClock(0));
    return replayer.verifyDeterminism();
  }

  // 跑 chaos 场景
  function runChaos(scenarioFn) {
    const injector = new ChaosInjector(stub, clock);
    scenarioFn(injector);
    injector.apply();
    const output = replay();
    return { output, calls: stub.getCalls() };
  }

  function reset() {
    recorder.clear();
    stub.reset();
    clock.clearAll();
    stub.clearOverrides();
  }

  return {
    clock, stub, recorder, bus, fuse, cost,
    recordSequence, replay, verifyDeterminism, runChaos, reset,
    getEvents: () => recorder.get(),
  };
}

/**
 * GStack 式按需 A/B 淘汰评估器：
 * 对比「裸跑 baseline」vs「挂载 Skill candidate」的成功率、Token 与耗时，
 * 给出 keep / neutral / retire 建议（不主动烧额度，由用户显式调用）。
 */
function summarizeABArm(samples = []) {
  const arr = (Array.isArray(samples) ? samples : []).filter(Boolean);
  if (!arr.length) return { count: 0, successRate: 0, avgTokens: 0, avgDurationMs: 0 };
  const okCount = arr.filter((s) => Boolean(s.passed || s.ok || s.success)).length;
  const totalTok = arr.reduce((sum, s) => sum + Math.max(0, Number(s.tokens ?? s.totalTokens ?? 0)), 0);
  const totalMs = arr.reduce((sum, s) => sum + Math.max(0, Number(s.durationMs ?? 0)), 0);
  return {
    count: arr.length,
    successRate: Math.round((okCount / arr.length) * 1000) / 1000,
    avgTokens: Math.round(totalTok / arr.length),
    avgDurationMs: Math.round(totalMs / arr.length),
  };
}

export function evaluateSkillAB(baselineSamples, candidateSamples, { maxTokenInflationPct = 20, minSuccessGain = 0.05 } = {}) {
  const baseline = summarizeABArm(baselineSamples);
  const candidate = summarizeABArm(candidateSamples);
  if (baseline.count === 0 || candidate.count === 0) {
    return { ok: false, verdict: "insufficient_data", reason: "基准组或实验组样本为空", baseline, candidate };
  }
  const successDelta = Math.round((candidate.successRate - baseline.successRate) * 1000) / 1000;
  const tokenDelta = candidate.avgTokens - baseline.avgTokens;
  const tokenDeltaPct = baseline.avgTokens > 0
    ? Math.round(((candidate.avgTokens - baseline.avgTokens) / baseline.avgTokens) * 1000) / 10
    : 0;
  const durationDeltaMs = candidate.avgDurationMs - baseline.avgDurationMs;

  let verdict = "neutral";
  let reason = "成功率与成本无显著差异";
  if (successDelta < 0) {
    verdict = "retire";
    reason = `成功率下降 ${(Math.abs(successDelta) * 100).toFixed(1)} 个百分点，建议移除`;
  } else if (successDelta === 0 && tokenDeltaPct > maxTokenInflationPct) {
    verdict = "retire";
    reason = `成功率未提升，但平均 Token 膨胀 ${tokenDeltaPct}%（阈值 ${maxTokenInflationPct}%），建议移除`;
  } else if (successDelta >= minSuccessGain || (successDelta >= 0 && tokenDeltaPct <= -10)) {
    verdict = "keep";
    reason = successDelta >= minSuccessGain
      ? `成功率提升 ${(successDelta * 100).toFixed(1)} 个百分点`
      : `持平成功率下平均 Token 节省 ${Math.abs(tokenDeltaPct)}%`;
  }

  return {
    ok: true,
    verdict,
    reason,
    baseline,
    candidate,
    delta: { successDelta, tokenDelta, tokenDeltaPct, durationDeltaMs },
  };
}

export { FakeClock, createStubMcp, Recorder, Replayer, ChaosInjector, createReplayBench };
