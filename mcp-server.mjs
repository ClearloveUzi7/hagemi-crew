#!/usr/bin/env node
// mcp-server.mjs · 思图工作台单插件真入口
// stdio JSON-RPC MCP Server：initialize / tools/list / tools/call（支持 --dump-tools 打印 tools/list 后退出）
// 把 router + bus + fuse + safety-gate + spa-proxy + adapter 实例化在同一主进程并互注入
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { resolve, join } from 'node:path';
import { homedir } from 'node:os';
import { createRouter } from './core/router.mjs';
import { createBus } from './core/bus.mjs';
import { createSpaProxy } from './core/spa-proxy.mjs';
import * as agyAdapter from './core/adapters/adapter-agy-agency-agents.mjs';
import { ROOM_MCP_TOOLS, isRoomTool, handleRoomTool } from './core/chatroom-mcp.mjs';
import { LENS_MCP_TOOLS, isLensTool, handleLensTool } from './core/lens-mcp.mjs';
import { sortToolsCanonical } from './core/mcp-tools-canonical.mjs';

const LOG_TAG = '[stitu-o-mcp]';
const ROOT = resolve(import.meta.dirname);
const HOME = process.env.HOME || process.env.USERPROFILE || '.';
const DATA_DIR = process.env.STITUO_DATA_DIR || join(HOME, '.gemini/stitu-o-studio');

import { existsSync, readFileSync } from 'node:fs';

function readServerInfo() {
  try {
    const raw = readFileSync(join(ROOT, 'package.json'), 'utf8').replace(/^\uFEFF/, '');
    const pkg = JSON.parse(raw);
    return {
      name: String(pkg?.name || 'hagemi-crew'),
      version: String(pkg?.version || '2.4.10'),
    };
  } catch {
    try {
      const raw = readFileSync(join(ROOT, 'plugin.json'), 'utf8').replace(/^\uFEFF/, '');
      const pj = JSON.parse(raw);
      if (pj?.name && pj?.version) return { name: String(pj.name), version: String(pj.version) };
    } catch { /* ignore fallback error */ }
    return { name: 'hagemi-crew', version: '2.4.10' };
  }
}
const SERVER_INFO = readServerInfo();
// 4 上游源码路径（优先 vendor/ 与环境变量，默认回退本地/homedir，不硬编码）
const CFG_DIR = process.env.STITUO_CONFIG_DIR || join(HOME, '.gemini', 'config', 'plugins');
const defaultAgyDir = existsSync(join(ROOT, 'vendor', 'agy-agency-agents'))
  ? join(ROOT, 'vendor', 'agy-agency-agents')
  : resolve(ROOT, '..', '..', '反重力工作区', 'agy-agency-agents');
const SOURCE_PATHS = {
  'azure-orbit': process.env.STITUO_SOURCE_AZURE_ORBIT || (existsSync(join(ROOT, 'vendor', 'azure-orbit')) ? join(ROOT, 'vendor', 'azure-orbit') : join(CFG_DIR, 'azure-orbit')),
  'external-orchestrator': process.env.STITUO_SOURCE_EXTERNAL_ORCHESTRATOR || (existsSync(join(ROOT, 'vendor', 'external-orchestrator')) ? join(ROOT, 'vendor', 'external-orchestrator') : join(CFG_DIR, 'external-orchestrator')),
  'agy-agency-agents': process.env.STITUO_AGY_SOURCE || defaultAgyDir,
  'auto-continue': process.env.STITUO_SOURCE_AUTO_CONTINUE || (existsSync(join(ROOT, 'vendor', 'auto-continue')) ? join(ROOT, 'vendor', 'auto-continue') : join(CFG_DIR, 'auto-continue')),
};

// 实例化总线（含 fuse/cost/runner）
const bus = createBus({ workspaceId: 'default', dataDir: DATA_DIR });

// 适配器对象（in-process agy）
const adapter = { callTool: agyAdapter.callTool, listTools: agyAdapter.listTools };

// 实例化路由器（注入 adapter + fuse + bus，修孤岛）
const router = createRouter({ sourcePaths: SOURCE_PATHS, adapter, fuse: bus.fuse, bus });

// SPA 代理（4 真接口接 bus）
const spa = createSpaProxy({ spaDir: ROOT, port: 0, workspaceId: 'default', indexFile: 'stitu_console.html', bus, router, adapter });

// 注册 rule-inject-expert-summon hook：escalate 升维时真调 agy 召唤专家（闭环断链 A）
// bus.escalate 内部 runner.run('rule-inject', ..., ['rule-inject-expert-summon']) 会命中此 hook
bus.registerHook('rule-inject-expert-summon', async (payload) => {
  const ctx = payload?.context || {};
  const args = {
    query: ctx.originalTask || payload?.originalTask || '',
  };
  try {
    const r = await adapter.callTool('so_agency_summon_expert', args, payload?.traceId);
    return { ok: r.ok === true, summoned: r.ok === true, result: r.result || null, error: r.error || null };
  } catch (e) {
    return { ok: false, summoned: false, error: e.message };
  }
}, [], 'rule-inject-expert-summon');

// 工具定义缓存（tools/list 返回全部实际工具，canonical 排序）
// agy 工具用 adapter 的真实 inputSchema；其余在各 source 子进程 tools/list 握手后拉取真实 schema
let toolsCache = null;
let nonAgySchemas = null; // Map<name, {description, inputSchema}>

async function ensureNonAgySchemas() {
  if (nonAgySchemas) return nonAgySchemas;
  nonAgySchemas = new Map();
  // 按唯一 source 拉一次 tools/list，避免同一 source 多路由重复握手
  const sources = [...new Set(router.getRoutes().map(r => r.source))]
    .filter(s => s !== 'agy-agency-agents');
  for (const source of sources) {
    try {
      const h = router.pool.health();
      if (h.modules?.[source]?.status !== 'running') await router.pool.start(source);
      const res = await router.pool.sendRpc(source, 'tools/list', {}, 8000);
      const tools = res?.tools || [];
      for (const t of tools) {
        // 以 source|真实工具名 为键，路由别名（如 so_auto_continue→open_auto_continue_ui）也能命中
        nonAgySchemas.set(`${source}|${t.name}`, {
          description: t.description || '',
          inputSchema: t.inputSchema || { type: 'object', properties: {} },
        });
      }
    } catch (e) {
      console.error(`${LOG_TAG} schema fetch ${source}: ${e.message}`);
    }
  }
  return nonAgySchemas;
}

async function getTools() {
  if (toolsCache) return toolsCache;
  const tools = [];
  const agyTools = agyAdapter.listTools();
  tools.push(...agyTools);
  const agyNames = new Set(agyTools.map(t => t.name));
  const schemas = await ensureNonAgySchemas();
  for (const r of router.getRoutes()) {
    if (agyNames.has(r.name)) continue;
    const s = schemas.get(`${r.source}|${r.upstream}`);
    tools.push({
      name: r.name,
      description: s?.description || `so_ wrapper for ${r.upstream} (${r.source})`,
      inputSchema: s?.inputSchema || { type: 'object', properties: {} },
      source: r.source,
      sourceTool: r.upstream,
    });
  }
  tools.push(...ROOM_MCP_TOOLS);
  tools.push(...LENS_MCP_TOOLS);
  toolsCache = sortToolsCanonical(tools);
  return toolsCache;
}

if (process.argv.includes('--dump-tools')) {
  let failed = false;
  try {
    const tools = await getTools();
    process.stdout.write(JSON.stringify(tools) + '\n');
  } catch (e) {
    failed = true;
    console.error(`${LOG_TAG} dump-tools: ${e.message}`);
  }
  try { router.stopAll(); } catch (e) {}
  process.exit(failed ? 1 : 0);
}

function send(msg) { process.stdout.write(JSON.stringify(msg) + '\n'); }

async function handleRequest(req) {
  if (req.method === 'initialize') {
    return send({ jsonrpc: '2.0', id: req.id, result: {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: SERVER_INFO,
    }});
  }
  if (req.method === 'notifications/initialized') {
    try { await router.startAll(); } catch (e) { console.error(`${LOG_TAG} startAll: ${e.message}`); }
    try { await spa.start(); } catch (e) { console.error(`${LOG_TAG} spa: ${e.message}`); }
    let readyTools = 0;
    try { readyTools = (await getTools()).length; } catch (e) { console.error(`${LOG_TAG} tools/list: ${e.message}`); }
    console.error(`${LOG_TAG} ready: ${readyTools} tools, pool started, spa 127.0.0.1`);
    return;
  }
  if (req.method === 'tools/list') {
    return send({ jsonrpc: '2.0', id: req.id, result: { tools: await getTools() } });
  }
  if (req.method === 'tools/call') {
    const { name, arguments: args } = req.params || {};
    const traceId = randomUUID().slice(0, 8);
    try {
      if (isRoomTool(name)) {
        const res = await handleRoomTool(name, args || {});
        return send({ jsonrpc: '2.0', id: req.id, result: res });
      }
      if (isLensTool(name)) {
        const res = await handleLensTool(name, args || {});
        return send({ jsonrpc: '2.0', id: req.id, result: res });
      }
      const r = await router.callTool(name, args || {}, traceId);
      // r.result 已是 MCP 标准 { content: [...], isError? }，直接转发，不再双层套娃
      if (r.ok) return send({ jsonrpc: '2.0', id: req.id, result: r.result });
      const errPayload = { error: r.error, tool: r.tool };
      for (const k of ['runId', 'status', 'background', 'preflight', 'retryAfterSec', 'hint', 'timeout', 'healing']) {
        if (r[k] !== undefined && r[k] !== null) errPayload[k] = r[k];
      }
      return send({ jsonrpc: '2.0', id: req.id, result: { content: [{ type: 'text', text: JSON.stringify(errPayload) }], isError: true } });
    } catch (e) {
      return send({ jsonrpc: '2.0', id: req.id, error: { code: -32603, message: e.message } });
    }
  }
  return send({ jsonrpc: '2.0', id: req.id, error: { code: -32601, message: `unknown method: ${req.method}` } });
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  try {
    handleRequest(JSON.parse(line)).catch(e => send({ jsonrpc: '2.0', id: null, error: { code: -32603, message: e.message } }));
  } catch (e) {
    send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } });
  }
});

// 优雅收尾：AGY 断连（stdin close）或 SIGTERM/SIGINT 时杀子进程树，防孤儿进程
function gracefulShutdown(signal) {
  console.error(`${LOG_TAG} shutdown via ${signal}`);
  try { router.stopAll(); } catch (e) {}
  try { spa.stop(); } catch (e) {}
  // process-pool 的 stopAll 已用 taskkill /T /F 杀 Windows 进程树
  process.exit(0);
}
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.stdin.on('close', () => gracefulShutdown('stdin-close'));
process.stdin.on('end', () => gracefulShutdown('stdin-end'));
console.error(`${LOG_TAG} booting...`);
