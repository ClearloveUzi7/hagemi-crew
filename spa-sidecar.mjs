// spa-sidecar.mjs — sidecar CLI entry for spa-proxy
// AGY sidecar runs: node spa-sidecar.mjs
// Serves stitu_studio.html + 4 /api/* endpoints via bus
import { createSpaProxy } from './core/spa-proxy.mjs';
import { createBus } from './core/bus.mjs';
import { createRouter } from './core/router.mjs';
import * as agyAdapter from './core/adapters/adapter-agy-agency-agents.mjs';
import { resolve, join } from 'node:path';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';

const ROOT = resolve(import.meta.dirname);
const HOME = process.env.HOME || process.env.USERPROFILE || '.';
const DATA_DIR = process.env.STITUO_DATA_DIR || join(HOME, '.gemini/stitu-o-studio');
const CFG_DIR = process.env.STITUO_CONFIG_DIR || join(HOME, '.gemini', 'config', 'plugins');
const pickSrc = (envVal, name) => envVal || (existsSync(join(CFG_DIR, name)) ? join(CFG_DIR, name) : join(ROOT, 'vendor', name));
const SOURCE_PATHS = {
  'azure-orbit': pickSrc(process.env.STITUO_SOURCE_AZURE_ORBIT, 'azure-orbit'),
  'external-orchestrator': pickSrc(process.env.STITUO_SOURCE_EXTERNAL_ORCHESTRATOR, 'external-orchestrator'),
  'agy-agency-agents': process.env.STITUO_AGY_SOURCE ? undefined : (existsSync(join(ROOT, 'vendor', 'agy-agency-agents')) ? join(ROOT, 'vendor', 'agy-agency-agents') : 'E:/反重力工作区/agy-agency-agents'),
  'auto-continue': pickSrc(process.env.STITUO_SOURCE_AUTO_CONTINUE, 'auto-continue'),
};

const bus = createBus({ workspaceId: 'default', dataDir: DATA_DIR });
const adapter = { callTool: agyAdapter.callTool, listTools: agyAdapter.listTools };
const router = createRouter({ sourcePaths: SOURCE_PATHS, adapter, fuse: bus.fuse, bus });
const portRaw = process.env.SIDECAR_PORT || process.env.PORT || process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || '0';
const requestedPort = Number.isFinite(Number(portRaw)) ? Number(portRaw) : 0;
const spa = createSpaProxy({ spaDir: ROOT, port: requestedPort, workspaceId: 'default', indexFile: 'stitu_console.html', bus, router, adapter });

bus.registerHook('rule-inject-expert-summon', async (payload) => {
  const ctx = payload?.context || {};
  const args = { query: ctx.originalTask || payload?.originalTask || '' };
  try {
    const r = await adapter.callTool('so_agency_summon_expert', args, payload?.traceId);
    return { ok: r.ok === true, summoned: r.ok === true, result: r.result || null, error: r.error || null };
  } catch (e) {
    return { ok: false, summoned: false, error: e.message };
  }
});

try {
  await spa.start();
  console.error(`[stitu-o-sidecar] spa listening on 127.0.0.1:${spa.health().port}`);
} catch (e) {
  console.error(`[stitu-o-sidecar] spa start failed: ${e.message}`);
  process.exit(1);
}

process.on('SIGINT', async () => { try { spa.stop(); } catch {} process.exit(0); });
process.on('SIGTERM', async () => { try { spa.stop(); } catch {} process.exit(0); });
