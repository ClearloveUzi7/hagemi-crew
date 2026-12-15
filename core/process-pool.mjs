// process-pool.mjs · S5 装配成立
// 四模块进程池管理：可控 in-process + 不可控 subprocess
// 4 独立 kill switch + degraded 状态（D2 B-2）
//
// 设计依据：
// - ADR-002: 混合分层态 — 可控 in-process / 不可控 subprocess
// - D2 B-2: 4 独立 kill switch + degraded 状态，4 单关闭 + 1 全关测试
// - D4 A-1: 安全闸门上移编排层
//
// 模块状态机：stopped → starting → running → degraded → stopped
// kill switch: 每个模块独立，kill 后模块标记 stopped，不重启

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { execSync } from 'node:child_process';

const LOG_TAG = '[stitu-o]';

// 模块注册表 — 从 upstreams.lock.json + integration-surface.json 推导
export const MODULE_DEFS = [
  { id: 'azure-orbit', control: 'uncontrolled', processModel: 'subprocess', mcpTools: 5, entry: 'mcp-server.mjs', sourcePath: null },
  { id: 'external-orchestrator', control: 'uncontrolled', processModel: 'subprocess', mcpTools: 6, entry: 'mcp-server.mjs', sourcePath: null },
  { id: 'agy-agency-agents', control: 'controlled', processModel: 'in-process-call', mcpTools: 8, entry: 'mcp-server.mjs', sourcePath: null, adapter: 'core/adapters/adapter-agy-agency-agents.mjs' },
  { id: 'auto-continue', control: 'controlled', processModel: 'in-process-stdio', mcpTools: 1, entry: 'mcp-server.mjs', sourcePath: null },
];

export function createProcessPool(config = {}) {
  const modules = new Map();
  const killSwitches = new Map();
  const eventLog = [];
  let fullKill = false;

  // 初始化模块状态
  for (const def of MODULE_DEFS) {
    modules.set(def.id, {
      def,
      status: 'stopped',
      process: null,
      rl: null,
      pendingCalls: new Map(),
      nextId: 1,
      killed: false,
      degraded: false,
      healthScore: 0,
      lastError: null,
      startedAt: null,
    });
    killSwitches.set(def.id, false);
  }

  function log(event, moduleId, detail) {
    const entry = { ts: new Date().toISOString(), event, moduleId, detail, traceId: randomUUID().slice(0, 8) };
    eventLog.push(entry);
    if (eventLog.length > 1000) eventLog.shift();
    console.error(`${LOG_TAG} pool ${event} ${moduleId || ''} ${detail || ''}`);
  }

  // 启动单个模块
  async function startModule(moduleId) {
    const mod = modules.get(moduleId);
    if (!mod) throw new Error(`unknown module: ${moduleId}`);
    if (killSwitches.get(moduleId) || fullKill) {
      mod.status = 'stopped';
      mod.killed = true;
      log('KILL-SKIP', moduleId, 'kill switch active');
      return { ok: false, reason: 'killed' };
    }
    if (mod.status === 'running') return { ok: true };

    mod.status = 'starting';
    log('START', moduleId, mod.def.processModel);

    try {
      if (mod.def.processModel === 'subprocess') {
        // 不可控：spawn 子进程
        const entryPath = mod.def.sourcePath
          ? `${mod.def.sourcePath}/${mod.def.entry}`
          : mod.def.entry;
        mod.process = spawn(process.execPath, [entryPath], {
          stdio: ['pipe', 'pipe', 'pipe'],
          cwd: mod.def.sourcePath || undefined,
          env: { ...process.env, STITUO_MODULE: moduleId },
        });
        mod.process.on('error', (err) => {
          mod.status = 'degraded';
          mod.degraded = true;
          mod.lastError = err.message;
          log('SPAWN-ERROR', moduleId, err.message);
        });
        mod.rl = createInterface({ input: mod.process.stdout, crlfDelay: Infinity });
        mod.process.stderr.on('data', (d) => {
          console.error(`${LOG_TAG} ${moduleId} stderr: ${d.toString().trim()}`);
        });
        mod.process.on('exit', (code) => {
          mod.status = 'stopped';
          mod.process = null;
          log('EXIT', moduleId, `code=${code}`);
        });
        // 挂 stdout 监听（握手 + 后续 RPC 共用）
        mod.rl.on('line', (line) => handleStdoutLine(moduleId, line));
        // MCP 标准握手：主动发 initialize，等 result
        const hs = await handshakeMcp(mod, moduleId, 10000);
        if (!hs.ok) {
          mod.status = 'degraded';
          mod.degraded = true;
          mod.healthScore = 0.3;
          log('DEGRADED', moduleId, `handshake failed: ${hs.reason}`);
          return { ok: false, reason: hs.reason };
        }
        // 握手成功，发 initialized 通知
        try { mod.process.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n'); } catch {}
      } else if (mod.def.processModel === 'in-process-call') {
        // 可控 agy：import 模块，直接调用 handleJsonRpcMessage
        // 不需要启动子进程，适配器直接函数调用
        mod.process = { type: 'in-process-call' };
      } else if (mod.def.processModel === 'in-process-stdio') {
        // 可控 auto-continue：自启动 stdio，spawn 子进程隔离 stdin/stdout
        const entryPath = mod.def.sourcePath
          ? `${mod.def.sourcePath}/${mod.def.entry}`
          : mod.def.entry;
        mod.process = spawn(process.execPath, [entryPath], {
          stdio: ['pipe', 'pipe', 'pipe'],
          cwd: mod.def.sourcePath || undefined,
          env: { ...process.env, STITUO_MODULE: moduleId },
        });
        mod.process.on('error', (err) => {
          mod.status = 'degraded';
          mod.degraded = true;
          mod.lastError = err.message;
          log('SPAWN-ERROR', moduleId, err.message);
        });
        mod.rl = createInterface({ input: mod.process.stdout, crlfDelay: Infinity });
        mod.process.stderr.on('data', (d) => {
          console.error(`${LOG_TAG} ${moduleId} stderr: ${d.toString().trim()}`);
        });
        mod.process.on('exit', (code) => {
          mod.status = 'stopped';
          mod.process = null;
          log('EXIT', moduleId, `code=${code}`);
        });
        // 挂 stdout 监听（握手 + 后续 RPC 共用）
        mod.rl.on('line', (line) => handleStdoutLine(moduleId, line));
        // MCP 标准握手：主动发 initialize，等 result
        const hs = await handshakeMcp(mod, moduleId, 10000);
        if (!hs.ok) {
          mod.status = 'degraded';
          mod.degraded = true;
          mod.healthScore = 0.3;
          log('DEGRADED', moduleId, `handshake failed: ${hs.reason}`);
          return { ok: false, reason: hs.reason };
        }
        // 握手成功，发 initialized 通知
        try { mod.process.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n'); } catch {}
      }

      mod.status = 'running';
      mod.healthScore = 1.0;
      mod.startedAt = new Date().toISOString();
      log('RUNNING', moduleId, `health=${mod.healthScore}`);
      return { ok: true };
    } catch (err) {
      mod.status = 'degraded';
      mod.degraded = true;
      mod.healthScore = 0;
      mod.lastError = err.message;
      log('START-FAIL', moduleId, err.message);
      return { ok: false, reason: err.message };
    }
  }

  // Windows 下 process.kill('SIGTERM') 杀不掉子进程树 — 用 taskkill /T /F
  // 非 Windows 用 SIGTERM
  function killProcessTree(mod) {
    if (!mod || !mod.process) return;
    const pid = mod.process.pid;
    if (!pid) return;
    if (process.platform === 'win32') {
      try {
        // taskkill /pid <pid> /T /F — 杀进程树（含子子孙孙）
        execSync(`taskkill /pid ${pid} /T /F 2>nul`, { stdio: 'ignore' });
        return;
      } catch (e) {
        // taskkill 失败（进程已退出）— 静默降级
      }
    }
    try { mod.process.kill('SIGTERM'); } catch {}
  }

  // 停止单个模块
  function stopModule(moduleId) {
    const mod = modules.get(moduleId);
    if (!mod) return;
    killProcessTree(mod);
    if (mod.rl) { try { mod.rl.close(); } catch {} }
    mod.status = 'stopped';
    mod.process = null;
    mod.rl = null;
    log('STOP', moduleId);
  }

  // 发送 JSON-RPC 请求到模块（subprocess 模式）
  function sendRpc(moduleId, method, params, timeoutMs = 30000) {
    return new Promise((resolve, reject) => {
      const mod = modules.get(moduleId);
      if (!mod) return reject(new Error(`unknown module: ${moduleId}`));
      if (mod.status !== 'running') return reject(new Error(`module ${moduleId} not running: ${mod.status}`));
      if (mod.def.processModel === 'in-process-call') {
        return reject(new Error(`in-process-call module ${moduleId} uses adapter directly, not sendRpc`));
      }
      const id = mod.nextId++;
      const req = { jsonrpc: '2.0', id, method, params };
      const line = JSON.stringify(req);
      const timer = setTimeout(() => {
        mod.pendingCalls.delete(id);
        reject(new Error(`timeout ${method} on ${moduleId}`));
      }, timeoutMs);
      mod.pendingCalls.set(id, { resolve, reject, timer });
      try {
        mod.process.stdin.write(line + '\n');
      } catch (err) {
        clearTimeout(timer);
        mod.pendingCalls.delete(id);
        reject(err);
      }
    });
  }

  // 处理 subprocess stdout 行
  function handleStdoutLine(moduleId, line) {
    const mod = modules.get(moduleId);
    if (!mod) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.id && mod.pendingCalls.has(msg.id)) {
      const { resolve, reject, timer } = mod.pendingCalls.get(msg.id);
      clearTimeout(timer);
      mod.pendingCalls.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  }

  // MCP 标准握手：挂 line 监听后主动发 initialize，等 result
  function handshakeMcp(mod, moduleId, timeoutMs = 10000) {
    return new Promise((resolve) => {
      const id = mod.nextId++;
      const req = {
        jsonrpc: '2.0', id, method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'stitu-o-workbench', version: '1.0.0' },
        },
      };
      const timer = setTimeout(() => {
        mod.pendingCalls.delete(id);
        resolve({ ok: false, reason: 'initialize-timeout' });
      }, timeoutMs);
      mod.pendingCalls.set(id, {
        resolve: (v) => resolve({ ok: true, result: v }),
        reject: () => resolve({ ok: false, reason: 'initialize-rejected' }),
        timer,
      });
      try { mod.process.stdin.write(JSON.stringify(req) + '\n'); }
      catch (e) { clearTimeout(timer); mod.pendingCalls.delete(id); resolve({ ok: false, reason: e.message }); }
    });
  }

  // 为所有 subprocess 模块挂载 stdout 监听（startModule 已逐模块挂载，此函数保留兼容，勿重复调用）
  function mountStdoutListeners() {
    for (const [id, mod] of modules) {
      if (mod.def.processModel === 'subprocess' || mod.def.processModel === 'in-process-stdio') {
        if (mod.rl) {
          mod.rl.on('line', (line) => handleStdoutLine(id, line));
        }
      }
    }
  }

  // 公开 API
  return {
    // 启动全部模块（受 kill switch 保护）
    async startAll() {
      if (fullKill) return { ok: false, reason: 'full-kill' };
      const results = [];
      for (const def of MODULE_DEFS) {
        if (killSwitches.get(def.id)) {
          results.push({ id: def.id, ok: false, reason: 'killed' });
          continue;
        }
        const r = await startModule(def.id);
        results.push({ id: def.id, ...r });
      }
      log('START-ALL', null, `done: ${results.filter(r => r.ok).length}/${results.length}`);
      return { ok: true, results };
    },

    // 停止全部
    stopAll() {
      for (const def of MODULE_DEFS) stopModule(def.id);
      log('STOP-ALL', null, 'done');
    },

    // 启动单个
    start(moduleId) { return startModule(moduleId); },

    // 停止单个
    stop(moduleId) { stopModule(moduleId); },

    // 重启单个
    async restart(moduleId) {
      stopModule(moduleId);
      await new Promise(r => setTimeout(r, 100));
      return startModule(moduleId);
    },

    // Kill switch：永久关闭单个模块（D2 B-2）
    killModule(moduleId) {
      killSwitches.set(moduleId, true);
      stopModule(moduleId);
      const mod = modules.get(moduleId);
      mod.killed = true;
      mod.status = 'stopped';
      log('KILL', moduleId, 'kill switch engaged');
    },

    // 恢复 kill switch（允许重启）
    reviveModule(moduleId) {
      killSwitches.set(moduleId, false);
      const mod = modules.get(moduleId);
      mod.killed = false;
      log('REVIVE', moduleId, 'kill switch released');
    },

    // 全关 kill switch（D2 B-2: 1 全关测试）
    killAll() {
      fullKill = true;
      for (const def of MODULE_DEFS) {
        killSwitches.set(def.id, true);
        stopModule(def.id);
        const mod = modules.get(def.id);
        mod.killed = true;
      }
      log('KILL-ALL', null, 'all modules killed');
    },

    reviveAll() {
      fullKill = false;
      for (const def of MODULE_DEFS) {
        killSwitches.set(def.id, false);
        const mod = modules.get(def.id);
        mod.killed = false;
      }
      log('REVIVE-ALL', null, 'all kill switches released');
    },

    // 发送 RPC（subprocess 模块）
    sendRpc(moduleId, method, params, timeoutMs) {
      return sendRpc(moduleId, method, params, timeoutMs);
    },

    // 健康检查
    health() {
      const report = {
        fullKill,
        modules: {},
        overall: 'healthy',
        runningCount: 0,
        degradedCount: 0,
        stoppedCount: 0,
        killedCount: 0,
      };
      for (const [id, mod] of modules) {
        report.modules[id] = {
          status: mod.status,
          killed: mod.killed,
          degraded: mod.degraded,
          healthScore: mod.healthScore,
          lastError: mod.lastError,
          processModel: mod.def.processModel,
          control: mod.def.control,
          startedAt: mod.startedAt,
        };
        if (mod.status === 'running') report.runningCount++;
        else if (mod.status === 'degraded') { report.degradedCount++; report.overall = 'degraded'; }
        else if (mod.killed) report.killedCount++;
        else report.stoppedCount++;
      }
      if (report.degradedCount > 0) report.overall = 'degraded';
      if (report.runningCount === 0 && report.killedCount === 4) report.overall = 'all-killed';
      return report;
    },

    // 降级自述（D9 B-12: doctor/health 报每模块可用性）
    degradedReport() {
      const h = this.health();
      const lines = [`[stitu-o] process-pool health: ${h.overall}`];
      for (const [id, m] of Object.entries(h.modules)) {
        const tag = m.killed ? 'KILLED' : m.status.toUpperCase();
        lines.push(`  ${id}: ${tag} health=${m.healthScore} model=${m.processModel} control=${m.control}${m.lastError ? ' err=' + m.lastError : ''}`);
      }
      return lines.join('\n');
    },

    // 事件日志（traceId 聚合）
    getEventLog() { return [...eventLog]; },

    // 模块定义访问
    getModuleDef(id) { return MODULE_DEFS.find(d => d.id === id); },
    getAllDefs() { return [...MODULE_DEFS]; },

    // 设置源路径（assemble 后调用）
    setSourcePath(moduleId, path) {
      const mod = modules.get(moduleId);
      if (mod) mod.def.sourcePath = path;
    },

    // 直接访问 in-process-call 模块的适配器
    getInProcessModule(moduleId) {
      const mod = modules.get(moduleId);
      if (!mod || mod.def.processModel !== 'in-process-call') return null;
      return mod;
    },
  };
}

export { createProcessPool as createPool };
