// adapter-agy-agency-agents.mjs · S4 最小闭环适配器
// 把 agy-agency-agents 的 MCP 工具接入单插件 so_ 前缀命名空间
// 设计：in-process module-import（可控上游，直接 import 导出）
//
// 验证方式：node test-adapter.mjs（真调通，非 mock）

import { createHash } from 'node:crypto';
// 可控上游 in-process import：支持环境变量覆盖，默认从本地仓或 sibling/vendor 解析（消除硬编码路径）
import { resolve, join } from 'node:path';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function resolveAgyEntry() {
  if (process.env.STITUO_AGY_SOURCE) {
    const raw = process.env.STITUO_AGY_SOURCE;
    if (raw.startsWith('file://')) return raw;
    const resolved = resolve(raw);
    return existsSync(resolved) ? pathToFileURL(resolved).href : null;
  }
  const rootDir = resolve(import.meta.dirname, '..', '..');
  const candidates = [
    join(rootDir, 'vendor', 'agy-agency-agents', 'mcp-server.mjs'),
    resolve(rootDir, '..', '..', '反重力工作区', 'agy-agency-agents', 'mcp-server.mjs'),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return pathToFileURL(c).href;
  }
  return null;
}

const LOG_TAG = '[stitu-o]';
const AGY_SOURCE = resolveAgyEntry();
let TOOL_DEFINITIONS = [];
let agyAvailable = false;
let agyLoadError = AGY_SOURCE ? null : 'upstream mcp-server.mjs not found';
let handleJsonRpcMessage = async (req) => ({
  jsonrpc: '2.0',
  id: req?.id ?? null,
  error: {
    code: -32001,
    message: `agy-agency-agents upstream unavailable: ${agyLoadError || 'not loaded'}`,
  },
});

if (AGY_SOURCE) {
  try {
    const mod = await import(AGY_SOURCE);
    if (Array.isArray(mod?.TOOL_DEFINITIONS) && typeof mod?.handleJsonRpcMessage === 'function') {
      TOOL_DEFINITIONS = mod.TOOL_DEFINITIONS;
      handleJsonRpcMessage = mod.handleJsonRpcMessage;
      agyAvailable = true;
      agyLoadError = null;
    } else {
      agyLoadError = 'missing TOOL_DEFINITIONS or handleJsonRpcMessage export';
    }
  } catch (err) {
    agyLoadError = err?.message || String(err);
  }
}

if (!agyAvailable) {
  console.error(`${LOG_TAG} agy-agency-agents unavailable (degraded mode): ${agyLoadError}`);
}

const PREFIX = 'so_agency_';

// 映射上游工具名 → so_ 前缀
export function toSoName(upstreamName) {
  if (!upstreamName.startsWith('agency_')) throw new Error(`non-agency tool: ${upstreamName}`);
  return PREFIX + upstreamName.slice('agency_'.length);
}

// 映射 so_ 前缀 → 上游工具名
export function toUpstreamName(soName) {
  if (!soName.startsWith(PREFIX)) throw new Error(`non-so_agency tool: ${soName}`);
  return 'agency_' + soName.slice(PREFIX.length);
}

// 动态计算 schemaHash（S8 审计问题 8 修复：不再硬编码 TBD-S4）
function computeSchemaHash(inputSchema) {
  return createHash('sha256').update(JSON.stringify(inputSchema)).digest('hex').slice(0, 16);
}

// 列出工具（so_ 前缀版，带动态 schema hash）
export function listTools() {
  return TOOL_DEFINITIONS.map((t) => ({
    name: toSoName(t.name),
    description: t.description,
    inputSchema: t.inputSchema,
    source: 'agy-agency-agents',
    sourceTool: t.name,
    schemaHash: computeSchemaHash(t.inputSchema),
  }));
}

// 调用工具：通过 JSON-RPC handleJsonRpcMessage 转发（不改上游源码，不破坏 SHA-256 锁）
export async function callTool(soName, args, traceId) {
  const upstreamName = toUpstreamName(soName);
  const t0 = performance.now();
  const logPrefix = `${LOG_TAG} traceId=${traceId || 'none'} ${soName}`;
  console.error(`${logPrefix} START`);
  try {
    const req = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: upstreamName, arguments: args || {} } };
    const response = await handleJsonRpcMessage(req);
    const ms = (performance.now() - t0).toFixed(0);
    console.error(`${logPrefix} DONE ${ms}ms`);
    // response = { jsonrpc, id, result: { content, isError? } } 或 { error }
    if (response.error) {
      return {
        ok: false,
        tool: soName,
        source: 'agy-agency-agents',
        upstreamTool: upstreamName,
        traceId: traceId || null,
        durationMs: Number(ms),
        error: response.error.message || JSON.stringify(response.error),
      };
    }
    return {
      ok: !response.result?.isError,
      tool: soName,
      source: 'agy-agency-agents',
      upstreamTool: upstreamName,
      traceId: traceId || null,
      durationMs: Number(ms),
      result: response.result,
      isError: response.result?.isError || false,
    };
  } catch (err) {
    const ms = (performance.now() - t0).toFixed(0);
    console.error(`${logPrefix} ERROR ${ms}ms ${err.message}`);
    return {
      ok: false,
      tool: soName,
      source: 'agy-agency-agents',
      upstreamTool: upstreamName,
      traceId: traceId || null,
      durationMs: Number(ms),
      error: err.message,
    };
  }
}

// 导出原始 TOOL_DEFINITIONS 与降级状态供 schema 生成与诊断用
export { TOOL_DEFINITIONS, handleJsonRpcMessage, agyAvailable };
