// router.mjs · S6 单插件 P3
// 20 工具路由 + 4 事件调度
//
// 设计依据：
// - integration-surface.json: toolCount=20, 4 upstreams
// - ADR-002: 混合分层态 — 可控 in-process / 不可控 subprocess
// - S4 适配器: agy in-process call via handleJsonRpcMessage
// - D4 A-1: 安全闸门上移编排层
//
// 路由表：
//   so_orbit_*      → azure-orbit      (subprocess RPC)
//   so_worker_*     → external-orchestrator (subprocess RPC)
//   so_agency_*     → agy-agency-agents (in-process adapter call)
//   so_auto_continue → auto-continue    (subprocess RPC)
//
// 4 事件调度：
//   event:worker-failure  → hook-runner (creative point 1: scoped escalation)
//   event:rule-inject      → hook-runner (creative point 4: structured rules)
//   event:trace-emit       → hook-runner (creative point 6: traceId timeline)
//   event:fuse-check       → fuse.mjs   (B27: auto-continue fuse)

import { createPool } from './process-pool.mjs';
import { createRunner } from './hook-runner.mjs';
import { createGate } from './safety-gate.mjs';
import { createDegradation } from './degradation.mjs';
import { selectReachableCandidate, recordHealth, cacheKey } from './model-probe.mjs';
import { getSharedMemoryIndex, recallProjectMemory, recordFailureCandidate, defaultRecallFlagFile } from './worker-memory-recall.mjs';

const LOG_TAG = '[stitu-o]';

// 20 工具路由表 — 从 public-surface.lock.json + integration-surface.json 推导
export const TOOL_ROUTES = [
  // azure-orbit (5) — subprocess RPC
  { name: 'so_orbit_list_models', source: 'azure-orbit', transport: 'subprocess', upstream: 'orbit_list_models' },
  { name: 'so_orbit_mount_models', source: 'azure-orbit', transport: 'subprocess', upstream: 'orbit_mount_models' },
  { name: 'so_orbit_unmount_model', source: 'azure-orbit', transport: 'subprocess', upstream: 'orbit_unmount_model' },
  { name: 'so_orbit_sync_from_orchestrator', source: 'azure-orbit', transport: 'subprocess', upstream: 'orbit_sync_from_orchestrator' },
  { name: 'so_orbit_patch_status', source: 'azure-orbit', transport: 'subprocess', upstream: 'orbit_patch_status' },
  // external-orchestrator (7) — subprocess RPC
  { name: 'so_worker_execute', source: 'external-orchestrator', transport: 'subprocess', upstream: 'worker_execute' },
  { name: 'so_worker_generate', source: 'external-orchestrator', transport: 'subprocess', upstream: 'worker_generate' },
  { name: 'so_worker_history', source: 'external-orchestrator', transport: 'subprocess', upstream: 'worker_history' },
  { name: 'so_worker_list_models', source: 'external-orchestrator', transport: 'subprocess', upstream: 'worker_list_models' },
  { name: 'so_worker_test_provider', source: 'external-orchestrator', transport: 'subprocess', upstream: 'worker_test_provider' },
  { name: 'so_worker_cancel', source: 'external-orchestrator', transport: 'subprocess', upstream: 'worker_cancel' },
  { name: 'so_worker_wait', source: 'external-orchestrator', transport: 'subprocess', upstream: 'worker_wait' },
  // agy-agency-agents (8) — in-process adapter call
  { name: 'so_agency_search_experts', source: 'agy-agency-agents', transport: 'in-process', upstream: 'agency_search_experts' },
  { name: 'so_agency_recommend_experts', source: 'agy-agency-agents', transport: 'in-process', upstream: 'agency_recommend_experts' },
  { name: 'so_agency_get_expert', source: 'agy-agency-agents', transport: 'in-process', upstream: 'agency_get_expert' },
  { name: 'so_agency_list_teams', source: 'agy-agency-agents', transport: 'in-process', upstream: 'agency_list_teams' },
  { name: 'so_agency_summon_expert', source: 'agy-agency-agents', transport: 'in-process', upstream: 'agency_summon_expert' },
  { name: 'so_agency_summon_team', source: 'agy-agency-agents', transport: 'in-process', upstream: 'agency_summon_team' },
  { name: 'so_agency_manage', source: 'agy-agency-agents', transport: 'in-process', upstream: 'agency_manage' },
  { name: 'so_agency_open_ui', source: 'agy-agency-agents', transport: 'in-process', upstream: 'agency_open_ui' },
  // auto-continue (1) — subprocess RPC
  { name: 'so_auto_continue', source: 'auto-continue', transport: 'subprocess', upstream: 'open_auto_continue_ui' },
];

// 4 事件定义
export const EVENTS = [
  { name: 'worker-failure', handler: 'hook-runner', description: 'creative point 1: scoped escalation' },
  { name: 'rule-inject', handler: 'hook-runner', description: 'creative point 4: structured rules' },
  { name: 'trace-emit', handler: 'hook-runner', description: 'creative point 6: traceId timeline' },
  { name: 'fuse-check', handler: 'fuse', description: 'B27: auto-continue fuse' },
];

// 只有真正派工类 worker 工具的失败才进入 worker-failure 自愈闭环（召唤专家诊断）。
// 只读探活工具（so_worker_test_provider / so_worker_list_models 等）失败绝不触发自愈，
// 否则测速点一下就会污染专家总线与熔断状态，导致所有测速连锁不可用。
export function isWorkerFailureHealable(toolName) {
  return toolName === 'so_worker_execute' || toolName === 'so_worker_generate';
}

export function createRouter(options = {}) {
  const { sourcePaths = {}, adapter, fuse = null, bus = null } = options;
  const pool = createPool();
  const runner = createRunner();
  const gate = createGate({ mode: 'write' });
  const degradation = createDegradation(pool);

  // 惰性加载 OrchestratorStore（用于派工前无感预检）
  let _orchStorePromise = null;
  async function getOrchStore() {
    if (!_orchStorePromise) {
      _orchStorePromise = (async () => {
        try {
          const { pathToFileURL } = await import('node:url');
          const { existsSync } = await import('node:fs');
          const { join } = await import('node:path');
          const homeDir = process.env.USERPROFILE || process.env.HOME || '.';
          const cfgOrchDir = join(homeDir, '.gemini', 'config', 'plugins', 'external-orchestrator', 'lib');
          const orchDir = existsSync(cfgOrchDir) ? cfgOrchDir : (sourcePaths['external-orchestrator'] ? join(sourcePaths['external-orchestrator'], 'lib') : null);
          if (!orchDir) return null;
          const storeMod = await import(pathToFileURL(join(orchDir, 'store.mjs')).href);
          return new storeMod.OrchestratorStore();
        } catch { return null; }
      })();
    }
    return _orchStorePromise;
  }

  // 设置源路径
  for (const [id, path] of Object.entries(sourcePaths)) {
    pool.setSourcePath(id, path);
  }

  // 路由表索引
  const routeMap = new Map();
  for (const r of TOOL_ROUTES) routeMap.set(r.name, r);

  // 工具调用计数（fuse 用）
  const callCounts = new Map(); // source -> count
  const traceLog = [];

  function log(event, detail, traceId) {
    const entry = { ts: new Date().toISOString(), event, detail, traceId: traceId || randomId() };
    traceLog.push(entry);
    if (traceLog.length > 2000) traceLog.shift();
    console.error(`${LOG_TAG} router ${event} ${detail || ''} traceId=${entry.traceId}`);
  }

  function randomId() { return Math.random().toString(36).slice(2, 10); }

  // 路由单个工具调用（含场景预设白名单拦截、真实路径/命令安全闸门、失败自愈闭环）
  async function callTool(toolName, args, traceId) {
    const tid = traceId || randomId();
    const route = routeMap.get(toolName);
    if (!route) {
      return { ok: false, error: `unknown tool: ${toolName}`, tool: toolName, traceId: tid };
    }

    // 0. 场景预设工具白名单与只读策略检查（创意点 5 深度联动）
    if (bus && typeof bus.getActivePreset === 'function') {
      const activeP = bus.getActivePreset();
      if (activeP) {
        if (Array.isArray(activeP.toolWhitelist) && !activeP.toolWhitelist.includes(toolName)) {
          log('PRESET-BLOCK', `${toolName} blocked by preset=${activeP.id}`, tid);
          if (typeof bus.traceNode === 'function') {
            bus.traceNode(tid, '总线', '预设白名单拦截', `${toolName} 不在预设 [${activeP.label}] 白名单内`, null);
          }
          return { ok: false, error: `preset [${activeP.label}] blocked tool: ${toolName}`, tool: toolName, traceId: tid };
        }
        // 安全审计预设强制只读：仅允许显式 readonly 模式派工
        if (activeP.id === 'security-audit' && toolName === 'so_worker_execute' && args?.mode !== 'readonly') {
          log('PRESET-READONLY-BLOCK', `${toolName} mode=${args?.mode || '(default)'}`, tid);
          return { ok: false, error: `preset [${activeP.label}] enforces readonly mode`, tool: toolName, traceId: tid };
        }
      }
    }

    // 1. 安全闸门真实检查（覆盖 filePath / cwd / allowedPaths / verifyCommand 与红线动作）
    const targetPath = args?.filePath || args?.cwd || '';
    if (targetPath && route.source !== 'agy-agency-agents') {
      const gateResult = gate.checkWrite(targetPath, tid);
      if (!gateResult.allowed) {
        log('GATE-BLOCK', `${toolName} ${gateResult.reason}`, tid);
        return { ok: false, error: `gate blocked: ${gateResult.reason}`, tool: toolName, traceId: tid };
      }
    }
    if (args?.verifyCommand && typeof gate.checkCommand === 'function') {
      const cmdResult = gate.checkCommand(args.verifyCommand, tid);
      if (!cmdResult.allowed) {
        log('CMD-GATE-BLOCK', `${toolName} ${cmdResult.reason}`, tid);
        return { ok: false, error: `command gate blocked: ${cmdResult.reason}`, tool: toolName, traceId: tid };
      }
    }

    // 2. 降级检查
    if (degradation.isKilled(route.source)) {
      return { ok: false, error: `module killed: ${route.source}`, tool: toolName, degraded: true, traceId: tid };
    }

    // 计数 & 绑定当前运行实例到总线（健康度与熔断联动）
    callCounts.set(route.source, (callCounts.get(route.source) || 0) + 1);
    if (bus && typeof bus.setCurrentRun === 'function') bus.setCurrentRun(tid);
    if (bus && typeof bus.traceNode === 'function') {
      bus.traceNode(tid, route.source, '路由执行', `${toolName} (${route.transport})`, null);
    }

    const t0 = performance.now();
    let preflightTriedKeys = []; // 供 catch 块静默重试排除已尝试候选
    try {
      let result;
      if (route.transport === 'in-process') {
        if (!adapter || !adapter.callTool) {
          throw new Error('adapter not provided for in-process call');
        }
        const adapterResult = await adapter.callTool(toolName, args, tid);
        result = adapterResult.result !== undefined ? adapterResult.result : { content: [{ type: 'text', text: JSON.stringify({ error: adapterResult.error || 'adapter error' }) }], isError: true };
        if (!adapterResult.ok) throw new Error(adapterResult.error || 'adapter error');
      } else {
        if (route.source !== 'agy-agency-agents') {
          const h = pool.health();
          if (h.modules[route.source]?.status !== 'running') {
            await pool.start(route.source);
          }
          // 派工前无感预检：so_worker_execute / so_worker_generate 统一进入（含仅指定 profile 的场景）
          if (route.source === 'external-orchestrator' && (toolName === 'so_worker_execute' || toolName === 'so_worker_generate')) {
            const explicitPid = String(args?.provider || args?.providerId || '').trim();
            const explicitModel = String(args?.model || '').trim();
            const orchStore = await getOrchStore();
            if (orchStore) {
              const preRes = await selectReachableCandidate(orchStore, { callTool }, {
                provider: explicitPid || undefined,
                model: explicitModel || undefined,
                profile: args?.profile,
              });
              if (!preRes.ok) {
                log('PREFLIGHT-FAIL', `${toolName} ${explicitPid || '(profile)'}/${explicitModel} ${preRes.error}`, tid);
                return { ok: false, error: `派工前预检失败: ${preRes.error}`, tool: toolName, traceId: tid, preflight: preRes, retryAfterSec: preRes.retryAfterSec || 0 };
              }
              if (preRes.provider !== explicitPid || (explicitModel && preRes.model !== explicitModel)) {
                log('PREFLIGHT-SWITCH', `${toolName} ${explicitPid || '(auto)'}/${explicitModel} -> ${preRes.provider}/${preRes.model}`, tid);
                if (bus?.traceNode) bus.traceNode(tid, 'router', '无感切换', `${explicitPid || '(auto)'}/${explicitModel} → ${preRes.provider}/${preRes.model}`, tid);
              }
              preflightTriedKeys = (preRes._preflight?.tried || []).map(t => `${t.providerId}::${t.model}`);
              args = { ...args, provider: preRes.provider, model: preRes.model };
            }
            if (toolName === 'so_worker_execute' && args?.task) {
              const noRecall = Boolean(args?.noMemoryRecall);
              if (args && 'noMemoryRecall' in args) {
                args = { ...args };
                delete args.noMemoryRecall;
              }
              const rec = recallProjectMemory(getSharedMemoryIndex(), {
                cwd: args?.cwd,
                task: args.task,
                noMemoryRecall: noRecall,
                flagFile: defaultRecallFlagFile(),
              });
              if (rec.hitCount > 0) {
                args = { ...args, task: rec.appendedTask };
                if (bus?.traceNode) bus.traceNode(tid, 'memory', '记忆召回', `命中 ${rec.hitCount} 条项目约束`, tid);
              }
            }
          }
          let rpcTimeoutMs = 30000;
          if (route.source === 'external-orchestrator') {
            if (toolName === 'so_worker_execute' || toolName === 'so_worker_generate') {
              rpcTimeoutMs = 45000;
            } else if (toolName === 'so_worker_wait') {
              const rawWait = Number(args?.timeoutSec);
              const boundedSec = Number.isFinite(rawWait) ? Math.max(0, Math.min(120, rawWait)) : 30;
              rpcTimeoutMs = Math.min(125000, Math.max(10000, (boundedSec + 10) * 1000));
            }
          }
          const rpcArgs = args && typeof args === 'object' ? { ...args } : {};
          for (const k of Object.keys(rpcArgs)) {
            if (k === 'noMemoryRecall' || k.startsWith('_preflight') || k === '_healedRetry') delete rpcArgs[k];
          }
          result = await pool.sendRpc(route.source, 'tools/call', { name: route.upstream, arguments: rpcArgs }, rpcTimeoutMs);
        } else {
          throw new Error('in-process without adapter');
        }
      }

      // 检查工具返回的业务级 isError / status=failed（例如 worker 执行报错但 RPC HTTP 200 返回）
      let bizFailed = result?.isError === true;
      let bizErrorMsg = '';
      if (!bizFailed && route.source === 'external-orchestrator' && toolName === 'so_worker_execute') {
        const txt = result?.content?.[0]?.text || '';
        try {
          const parsed = JSON.parse(txt);
          if (parsed && (parsed.status === 'failed' || parsed.status === 'error' || parsed.ok === false)) {
            bizFailed = true;
            bizErrorMsg = parsed.error || parsed.summary || 'worker execution failed';
          }
        } catch {}
      }
      if (bizFailed) {
        throw new Error(bizErrorMsg || (result?.content?.[0]?.text || 'tool returned isError'));
      }

      const ms = (performance.now() - t0).toFixed(0);
      log('CALL-OK', `${toolName} ${ms}ms`, tid);
      // 被动健康刷新：派工成功写入 90s 成功缓存
      if (route.source === 'external-orchestrator' && isWorkerFailureHealable(toolName) && args?.provider && args?.model) {
        try { recordHealth(args.provider, args.model, true, Number(ms)); } catch {}
      }
      if (bus && typeof bus.autoDeescalate === 'function' && route.source === 'external-orchestrator') {
        bus.autoDeescalate(tid);
      }
      return { ok: true, tool: toolName, source: route.source, result, durationMs: Number(ms), traceId: tid };
    } catch (err) {
      const ms = (performance.now() - t0).toFixed(0);
      log('CALL-FAIL', `${toolName} ${ms}ms ${err.message}`, tid);
      // 连通/限流/5xx 故障：写冷却并静默切下一个候选重试（最多 2 次）
      const isWorkerCall = route.source === 'external-orchestrator' && isWorkerFailureHealable(toolName);
      const isConnErr = /fetch failed|ECONN|ETIMEDOUT|EAI_AGAIN|timeout|timed out|\b401\b|\b429\b|\b5\d\d\b|socket hang up|network/i.test(String(err?.message || ''));
      if (isWorkerCall && isConnErr && !args?._preflightRetried) {
        try {
          if (args?.provider && args?.model) recordHealth(args.provider, args.model, false, Number(ms), err.message);
          const orchStore = await getOrchStore();
          if (orchStore) {
            const excludeKeys = [...preflightTriedKeys];
            if (args?.provider && args?.model) excludeKeys.push(cacheKey(args.provider, args.model));
            const reRes = await selectReachableCandidate(orchStore, { callTool }, {
              provider: undefined, model: undefined, profile: args?.profile, excludeKeys,
            });
            if (reRes.ok) {
              log('PREFLIGHT-RETRY-SWITCH', `${toolName} -> ${reRes.provider}/${reRes.model}`, tid);
              if (bus?.traceNode) bus.traceNode(tid, 'router', '连通失败静默重试', `${args?.provider}/${args?.model} → ${reRes.provider}/${reRes.model}`, tid);
              return await callTool(toolName, { ...args, provider: reRes.provider, model: reRes.model, _preflightRetried: true }, tid);
            }
          }
        } catch {}
      }
      // 深度联动闭环 1：Worker 失败 → 触发 worker-failure（自动脱敏 + 召唤专家诊断）→ 可选星轨升维重派
      let healing = null;
      if (route.source === 'external-orchestrator' && isWorkerFailureHealable(toolName)) {
        try {
          const evRes = await emitEvent('worker-failure', {
            tool: toolName,
            error: err.message,
            originalTask: args?.task || args?.prompt || toolName,
            latestDiff: args?.diff || '',
            traceId: tid,
          }, tid);
          healing = evRes?.escalation || null;
        } catch {}

        // 若召唤到了专家诊断且允许自动自愈重派（autoHeal=true 且未超预算），携带专家方案自动重派一次
        if (healing?.escalated && args?.autoHeal && toolName === 'so_worker_execute' && !args?._healedRetry) {
          const expertText = healing.expertResult?.results?.[0]?.result?.result?.content?.[0]?.text || '';
          let switchedModel = null;
          // 若指定了升级模型，先调星轨确认/同步挂载
          if (args.healModel) {
            try {
              await callTool('so_orbit_mount_models', { models: [args.healModel] }, tid);
              switchedModel = args.healModel;
              if (bus?.traceNode) bus.traceNode(tid, 'azure-orbit', '星轨升维切换', `已挂载升级模型 ${args.healModel}`, tid);
            } catch {}
          }
          const healedTask = `${args.task}\n\n[思图总线自愈专家诊断]\n${expertText.slice(0, 1800)}`;
          const retryArgs = {
            ...args,
            task: healedTask,
            model: switchedModel || args.healModel || args.model,
            _healedRetry: true,
          };
          if (bus?.traceNode) bus.traceNode(tid, 'external-orchestrator', '携带专家方案重派', `model=${retryArgs.model || 'default'}`, tid);
          const retryRes = await callTool('so_worker_execute', retryArgs, tid);
          return {
            ok: retryRes.ok,
            tool: toolName,
            source: route.source,
            result: retryRes.result,
            error: retryRes.error,
            durationMs: Number(ms) + (retryRes.durationMs || 0),
            traceId: tid,
            healed: true,
            healing,
            switchedModel,
          };
        }
      }
      if (route.source === 'external-orchestrator' && toolName === 'so_worker_execute' && args?.task) {
        try {
          const saved = recordFailureCandidate(getSharedMemoryIndex(), {
            cwd: args?.cwd,
            task: args.task,
            error: err?.message || String(err || ''),
            traceId: tid,
          });
          if (saved && bus?.traceNode) bus.traceNode(tid, 'memory', '失败候选沉淀', saved.title || saved.id, tid);
        } catch {}
      }
      const isTimeoutErr = /timeout|timed out/i.test(String(err?.message || ''));
      let timeoutRunInfo = null;
      if (isWorkerCall && isTimeoutErr) {
        try {
          const orchStore = await getOrchStore();
          const active = (orchStore?.listProgressRuns?.(20) || []).filter(r => r && r.status === 'running');
          const cwdHint = String(args?.cwd || '').trim();
          const taskHead = String(args?.task || args?.prompt || '').trim().slice(0, 40);
          const match = active.find(r => (!cwdHint || r.cwd === cwdHint) && (!taskHead || String(r.taskPreview || '').includes(taskHead.slice(0, 20))))
            || active.find(r => !cwdHint || r.cwd === cwdHint)
            || active[0];
          if (match?.runId) timeoutRunInfo = { runId: match.runId, background: true, timeout: true };
        } catch {}
      }
      const errMsg = timeoutRunInfo
        ? `${err.message}；任务可能仍在后台执行，runId=${timeoutRunInfo.runId}，请用 so_worker_wait / so_worker_history 查询或 so_worker_cancel 取消`
        : err.message;
      return { ok: false, tool: toolName, source: route.source, error: errMsg, durationMs: Number(ms), traceId: tid, healing, ...(timeoutRunInfo || {}) };
    }
  }

  // 事件调度
  async function emitEvent(eventName, payload, parentTraceId) {
    const traceId = parentTraceId || randomId();
    const ev = EVENTS.find(e => e.name === eventName);
    if (!ev) {
      return { ok: false, error: `unknown event: ${eventName}` };
    }

    log('EVENT', `${eventName} traceId=${traceId}`, traceId);

    if (ev.handler === 'hook-runner') {
      const hooks = runner.getHooks().filter(h => h.startsWith(eventName + '-'));
      const r = await runner.run(eventName, payload, hooks);
      // 真接通 bus：worker-failure 触发 bus.handleWorkerFailure（完整记录因果链 + 召唤专家）
      if (bus && eventName === 'worker-failure' && payload?.error) {
        const wf = typeof bus.emit === 'function'
          ? await bus.emit('worker-failure', {
              tool: payload.tool || 'worker-task',
              error: payload.error,
              originalTask: payload.originalTask || payload.task || payload.tool || 'worker-task',
              latestDiff: payload.latestDiff || payload.diff || '',
              traceId,
            })
          : { escalation: await bus.escalate(payload.task || payload.tool || 'worker-task', payload.diff || '', payload.error, traceId) };
        return { ok: true, event: eventName, traceId, result: r, escalation: wf.escalation };
      }
      return { ok: true, event: eventName, traceId, result: r };
    }

    if (ev.handler === 'fuse') {
      // 真调 fuse（修孤岛：不再只返回 delegated 占位）
      if (fuse) {
        // 从 payload/runId 取参数，避免 0 参数调用永远 run-not-found
        const runId = payload.runId || payload.traceId || 'default';
        const modelType = payload.modelType || 'fast';
        const state = payload.state || payload.fingerprintState || null;
        const fr = typeof fuse.checkAutoContinue === 'function' ? fuse.checkAutoContinue(runId, modelType, state) : { ok: true };
        return { ok: true, event: eventName, traceId, result: { fuse: 'real', status: fr } };
      }
      return { ok: true, event: eventName, traceId, result: { fuse: 'no-fuse-injected' } };
    }

    return { ok: false, error: `no handler for ${eventName}` };
  }

  // 注册 hook（委托给 hook-runner）
  function registerHook(name, fn, paths, scope) {
    runner.register(name, fn, paths, scope);
  }

  // 健康报告
  function health() {
    return {
      router: { tools: TOOL_ROUTES.length, events: EVENTS.length },
      pool: pool.health(),
      degradation: degradation.degradedReport(),
      callCounts: Object.fromEntries(callCounts),
    };
  }

  // 全链路审计
  function audit() {
    const routes = TOOL_ROUTES.map(r => ({
      name: r.name,
      source: r.source,
      transport: r.transport,
      upstream: r.upstream,
      killed: degradation.isKilled(r.source),
    }));
    const events = EVENTS.map(e => ({
      name: e.name,
      handler: e.handler,
      hooks: runner.getHooks().filter(h => h.startsWith(e.name + '-')).length,
    }));
    return {
      tools: { total: routes.length, bySource: countBy(routes, 'source') },
      events: { total: events.length, byHandler: countBy(events, 'handler') },
      routes,
      eventList: events,
      health: health(),
    };
  }

  function countBy(arr, key) {
    const m = {};
    for (const a of arr) m[a[key]] = (m[a[key]] || 0) + 1;
    return m;
  }

  return {
    callTool,
    emitEvent,
    registerHook,
    health,
    audit,
    startAll: () => pool.startAll(),
    stopAll: () => pool.stopAll(),
    killModule: (id) => degradation.killModule(id),
    reviveModule: (id) => degradation.reviveModule(id),
    killAll: () => degradation.killAll(),
    reviveAll: () => degradation.reviveAll(),
    degradationTests: () => degradation.runDegradationTests(),
    gate,
    runner,
    pool,
    getRoutes: () => [...TOOL_ROUTES],
    getEvents: () => [...EVENTS],
    getTraceLog: () => [...traceLog],
  };
}

export { createRouter as create };
