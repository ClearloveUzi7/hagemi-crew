// Extracted from core/spa-proxy.mjs (Wave 2.8): /api/health, /api/traces, /api/preset, /api/rules, /api/fuse-check, /api/tools, /api/avatars, /api/tool, /api/autocontinue*
import { spawn } from 'node:child_process';
import { readFileSync, existsSync, writeFileSync, appendFileSync, mkdirSync, readdirSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { homedir } from 'node:os';

export function createCoreApiRoutes({ spaDir, bus, router, adapter, acBase }) {
  const AC_BASE = acBase;
  let builtInAcPromise = null;
  let nonAgySchemaCache = null;

  // 内置 dashboard 子进程 stderr/stdout 落盘日志（便于诊断"引擎未起"类故障）
  const AC_LOG_FILE = join(
    process.env.STITUO_DATA_DIR || join(process.env.HOME || process.env.USERPROFILE || '.', '.gemini', 'stitu-o-studio'),
    'auto-continue-sidecar.log',
  );
  function acLog(line) {
    try {
      mkdirSync(dirname(AC_LOG_FILE), { recursive: true });
      appendFileSync(AC_LOG_FILE, `[${new Date().toISOString()}] ${line}\n`, 'utf8');
    } catch { /* 日志写失败不影响功能 */ }
  }
  function acHeaders(extra = {}) {
    const token = (
      process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN
      || process.env.ANTIGRAVITY_SIDECAR_AUTH_TOKEN
      || process.env.ANTIGRAVITY_SIDECAR_WEB_TOKEN
      || process.env.UI_TOKEN
      || process.env.WEB_TOKEN
      || ''
    ).trim();
    const headers = { Origin: AC_BASE, ...extra };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
      headers['x-codeium-sidecar-token'] = token;
      headers['x-sidecar-token'] = token;
    }
    return headers;
  }
  // 探活：单次探测超时默认 2500ms（Windows 冷启动实测 1-3s，350ms 必误判）
  async function acHealthy(timeoutMs = 2500) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const r = await fetch(AC_BASE + '/healthz', { signal: ac.signal, headers: acHeaders() });
      return !!r.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(t);
    }
  }
  function ensureBuiltInAcServer() {
    if (builtInAcPromise) return builtInAcPromise;
    builtInAcPromise = (async () => {
      if (await acHealthy()) return true;
      let child = null;
      const acServer = join(resolve(spaDir), 'vendor', 'auto-continue', 'sidecars', 'dashboard', 'server.mjs');
      if (!existsSync(acServer)) {
        acLog(`skip spawn: dashboard server not found at ${acServer}`);
        builtInAcPromise = null;
        return false;
      }
      try {
        const acPort = String(new URL(AC_BASE).port || '18797');
        const userCfg = join(homedir(), '.gemini', 'config', 'plugins', 'auto-continue', 'config.json');
        const vendorCfg = join(resolve(spaDir), 'vendor', 'auto-continue', 'config.json');
        const hasAcTools = (p) => {
          try {
            const j = JSON.parse(readFileSync(p, 'utf8'));
            const t = j && j.autoConfirmTools;
            return Array.isArray(t) ? t.length > 0 : String(t || '').trim().length > 0;
          } catch { return false; }
        };
        // 旧版独立插件遗留的用户配置可能没有 autoConfirmTools；优先选用带有效
        // 自动确认白名单的配置，避免把白名单回退成缺失默认值导致自动确认失效。
        const cfgPath = existsSync(userCfg) && (hasAcTools(userCfg) || !existsSync(vendorCfg) || !hasAcTools(vendorCfg))
          ? userCfg
          : vendorCfg;
        child = spawn(process.execPath, [acServer], {
          cwd: dirname(acServer),
          env: {
            ...process.env,
            PORT: acPort,
            ANTIGRAVITY_SIDECAR_WEB_PORT: acPort,
            AUTO_CONTINUE_CONFIG: cfgPath,
          },
          // pipe 收集输出写日志（原先 stdio:'ignore' 导致异常完全不可诊断）
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        });
        const pipeLog = (stream, tag) => {
          if (!stream) return;
          stream.setEncoding('utf8');
          stream.on('data', chunk => acLog(`[${tag}] ${String(chunk).replace(/\s+$/, '')}`));
          stream.on('error', () => {});
        };
        pipeLog(child.stdout, 'stdout');
        pipeLog(child.stderr, 'stderr');
        child.on('error', (e) => { acLog(`spawn error: ${e && e.message}`); });
        child.unref();
        // 指数退避轮询探活：180ms 起步，1.6x 递增，单次上限 1.5s，总预算约 15s
        const startedAt = Date.now();
        const deadline = startedAt + 15000;
        let delay = 180;
        let exited = null;
        child.once('exit', (code, signal) => { exited = `code=${code} signal=${signal}`; });
        while (Date.now() < deadline) {
          await new Promise(r => setTimeout(r, delay));
          if (await acHealthy(2500)) {
            acLog(`dashboard healthy at ${AC_BASE} after ${Date.now() - startedAt}ms`);
            // 确认健康 → 清理单例（下次探活命中即直接返回，不会重复 spawn）
            builtInAcPromise = null;
            return true;
          }
          if (exited !== null) {
            acLog(`dashboard exited before healthy: ${exited}`);
            break;
          }
          delay = Math.min(Math.round(delay * 1.6), 1500);
        }
      } catch (e) {
        acLog(`ensureBuiltInAcServer error: ${e && e.message}`);
      }
      // 彻底失败：清理单例并允许下次重试（此时探活已确认无服务在跑）
      acLog(`dashboard unavailable at ${AC_BASE}; 下次请求将重试启动`);
      builtInAcPromise = null;
      return false;
    })();
    return builtInAcPromise;
  }
  setTimeout(() => { ensureBuiltInAcServer().catch((e) => acLog(`startup probe error: ${e && e.message}`)); }, 300);

  return async function handleCoreApiRoutes(ctx) {
    const { req, path, url, send, readBody } = ctx;
      if (path === '/api/health') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
        if (!bus) { send(503, { error: 'bus not injected' }); return true; }
        { send(200, bus.healthbar()); return true; }
      }
      // GET /api/traces 闂?bus.getTraceStore()
      if (path === '/api/traces') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
        if (!bus) { send(503, { error: 'bus not injected' }); return true; }
        const store = bus.getTraceStore();
        const traces = [];
        for (const [k, v] of store.entries()) traces.push({ traceId: k, nodes: v });
        { send(200, { traces, count: traces.length }); return true; }
      }
      // POST /api/preset — bus.activatePreset / deactivatePreset
      if (path === '/api/preset') {
        if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true; }
        if (!bus) { send(503, { error: 'bus not injected' }); return true; }
        const body = await readBody(req);
        const preset = String(body?.preset ?? body?.name ?? '').trim();
        if (!preset || preset === 'none' || preset === 'default' || body?.clear === true) {
          const r = typeof bus.deactivatePreset === 'function' ? bus.deactivatePreset() : { ok: true };
          { send(200, { ...r, ok: true, preset: '', cleared: true }); return true; }
        }
        const r = bus.activatePreset(preset);
        { send(r.ok ? 200 : 400, r); return true; }
      }
      // POST /api/rules/delete — 移除已注入规则/技能
      if (path === '/api/rules/delete') {
        if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true; }
        if (!bus) { send(503, { error: 'bus not injected' }); return true; }
        if (typeof bus.deleteRule !== 'function') { send(501, { ok: false, error: 'deleteRule not supported' }); return true; }
        const body = await readBody(req);
        const id = String(body?.id || '').trim();
        if (!id) { send(400, { ok: false, error: 'id required' }); return true; }
        const r = bus.deleteRule(id);
        { send(r.ok ? 200 : 404, r); return true; }
      }
      // GET/POST /api/rules — bus.getRules / bus.getActiveRules / bus.addRule
      if (path === '/api/rules') {
        if (!bus) { send(503, { error: 'bus not injected' }); return true; }
        if (req.method === 'GET') {
          const allRules = bus.getRules();
          const activeRules = typeof bus.getActiveRules === 'function' ? bus.getActiveRules() : allRules;
          const activePreset = typeof bus.getActivePreset === 'function' ? bus.getActivePreset() : null;
          { send(200, {
            rules: allRules,
            activeRules,
            count: allRules.length,
            activeCount: activeRules.length,
            cutCount: allRules.length - activeRules.length,
            activePreset: activePreset ? activePreset.id : null,
          }); return true; }
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          const content = body?.content || body?.rule;
          if (!content) { send(400, { error: 'content required' }); return true; }
          const payload = { ...body, content };
          if (typeof payload.scope === 'string') payload.scope = payload.scope === 'project' ? ['*'] : [payload.scope];
          const r = bus.addRule(payload);
          { send(r.ok ? 200 : 400, r); return true; }
        }
        { send(405, { error: 'method not allowed' }); return true; }
      }
      // POST /api/fuse-check — 触发熔断检查并联动暂停 18797 自动续跑
      if (path === '/api/fuse-check') {
        if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true; }
        if (!bus) { send(503, { error: 'bus not injected' }); return true; }
        const body = await readBody(req);
        const r = await bus.emit('fuse-check', body || {});
        { send(200, r); return true; }
      }
      // GET /api/tools 闂?真实工具目录 (router 20 路由 + adapter schema)
      if (path === '/api/tools') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
        if (!router) { send(503, { error: 'router not injected' }); return true; }
        let adapterTools = [];
        try { adapterTools = adapter && adapter.listTools ? adapter.listTools() : []; } catch { adapterTools = []; }
        const byName = new Map(adapterTools.map(t => [t.name, t]));
        // 非 agy：从各上游子进程 tools/list 拉真实 inputSchema（按 source|upstream 键，进程内缓存）
        if (!nonAgySchemaCache) nonAgySchemaCache = new Map();
        const sources = [...new Set(router.getRoutes().map(r => r.source))].filter(s => s !== 'agy-agency-agents');
        for (const source of sources) {
          if ([...nonAgySchemaCache.keys()].some(k => k.startsWith(source + '|'))) continue;
          try {
            const h = router.pool.health();
            if (h.modules?.[source]?.status !== 'running') await router.pool.start(source);
            const res = await router.pool.sendRpc(source, 'tools/list', {}, 8000);
            for (const t of (res?.tools || [])) {
              nonAgySchemaCache.set(`${source}|${t.name}`, {
                description: t.description || '',
                inputSchema: t.inputSchema || { type: 'object', properties: {} },
              });
            }
          } catch (e) { /* 拉不到就回落空 schema */ }
        }
        const tools = router.getRoutes().map(rt => {
          const a = byName.get(rt.name);
          const s = nonAgySchemaCache.get(`${rt.source}|${rt.upstream}`);
          return {
            name: rt.name,
            source: rt.source,
            transport: rt.transport,
            upstream: rt.upstream,
            description: a?.description || s?.description || '',
            inputSchema: a?.inputSchema || s?.inputSchema || { type: 'object', properties: {} },
          };
        });
        { send(200, { tools, count: tools.length }); return true; }
      }
      // GET /api/avatars — 专属头像清单（扫描 branding/<division>/<slug>.<ext>）
      if (path === '/api/avatars') {
        const declared = {};
        // 兼容两种布局：仓库根 branding/ 与打包后 vendor/agy-agency-agents/assets/branding/
        const brandRoots = [
          resolve(spaDir, 'branding'),
          resolve(spaDir, 'vendor', 'agy-agency-agents', 'assets', 'branding'),
        ];
        for (const brandRoot of brandRoots) {
          try {
            if (!existsSync(brandRoot)) continue;
            for (const div of readdirSync(brandRoot, { withFileTypes: true })) {
              if (!div.isDirectory()) continue;
              for (const f of readdirSync(join(brandRoot, div.name), { withFileTypes: true })) {
                if (!f.isFile()) continue;
                const m = f.name.match(/^([a-z0-9][a-z0-9-]*)\.(jpe?g)$/i);
                if (!m) continue;
                if (declared[m[1]]) continue;
                declared[m[1]] = `/branding/${div.name}/${f.name}`;
              }
            }
          } catch (e) { /* keep partial list */ }
        }
        { send(200, { ok: true, count: Object.keys(declared).length, avatars: declared }); return true; }
      }
      // POST /api/tool — 真实执行一个 so_ 工具 (router.callTool)
      if (path === '/api/tool') {
        if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true; }
        if (!router) { send(503, { error: 'router not injected' }); return true; }
        const body = await readBody(req);
        const name = body?.name;
        if (!name) { send(400, { error: 'name required' }); return true; }
        const traceId = body?.traceId || ('ui-' + Math.random().toString(36).slice(2, 10));
        const r = await router.callTool(name, body?.args || {}, traceId);
        const chain = bus && typeof bus.getCausalChain === 'function' ? bus.getCausalChain(traceId) : [];
        { send(r.ok ? 200 : 502, { ...r, traceId, causalChain: chain }); return true; }
      }
      // ===== 远程直插 Antigravity 聊天对话框（转发到 18797 CDP 通道） =====
      if (path === '/api/composer/insert' && req.method === 'POST') {
        await ensureBuiltInAcServer();
        const body = await readBody(req);
        try {
          const r = await fetch(AC_BASE + '/api/composer/insert', {
            method: 'POST',
            headers: { ...acHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: String(body?.text || '') }),
          });
          const data = await r.json().catch(() => ({}));
          { send(r.status, data); return true; }
        } catch (e) {
          { send(502, { ok: false, inserted: false, error: `auto-continue engine unreachable: ${e.message}` }); return true; }
        }
      }
      // ===== 自动续跑：代理到真实 auto-continue 引擎 (127.0.0.1:18797) =====
      // 只读/开关转发；/config 兼容映射到 /api/state.config（解决上游 /api/config GET 405）
      if (path === '/api/autocontinue' || path.startsWith('/api/autocontinue/')) {
        await ensureBuiltInAcServer();
        const sub = path.slice('/api/autocontinue'.length) || '/state';
        if (sub === '/config' && req.method === 'GET') {
          try {
            const r = await fetch(AC_BASE + '/api/state', { headers: acHeaders() });
            const st = await r.json();
            { send(r.status, { ok: r.ok, config: st.config || {} }); return true; }
          } catch (e) {
            { send(502, { error: `auto-continue engine unreachable at ${AC_BASE}: ${e.message}` }); return true; }
          }
        }
        const acMap = {
          '/health': '/healthz',
          '/state': '/api/state',
          '/sessions': '/api/sessions',
          '/projects': '/api/projects',
          '/resume-after-compact': '/api/resume-after-compact',
          '/config': '/api/config',
          '/toggle': '/api/toggle',
          // 统计/模式/会话/配置的复位类子路径：统一映射到 AC_BASE 的 /api/<subpath>
          '/stats/reset': '/api/stats/reset',
          '/mode': '/api/mode',
          '/session/reset': '/api/session/reset',
          '/config/reset': '/api/config/reset',
          '/fake-green/allow-once': '/api/fake-green/allow-once',
        };
        const targetPath = acMap[sub];
        if (!targetPath) { send(404, { error: `unknown autocontinue endpoint: ${sub}` }); return true; }
        const qs = url.includes('?') ? url.slice(url.indexOf('?')) : '';
        try {
          const init = { method: req.method, headers: acHeaders() };
          if (req.method === 'POST') {
            const body = await readBody(req);
            init.headers['Content-Type'] = 'application/json';
            init.body = JSON.stringify(body || {});
          }
          const r = await fetch(AC_BASE + targetPath + qs, init);
          const text = await r.text();
          let data; try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
          // 兜底：若运行中的旧版 18797 尚未支持 /api/resume-after-compact（返回 404）或 /api/state 缺该字段，由 spa-proxy 持久化到 ~/.gemini/stitu-o-studio/rac-config.json
          const racFile = join(
            process.env.STITUO_DATA_DIR || join(process.env.HOME || process.env.USERPROFILE || '.', '.gemini', 'stitu-o-studio'),
            'rac-config.json',
          );
          const readRac = () => {
            try { return JSON.parse(readFileSync(racFile, 'utf8')); } catch { return { enabled: false, dryRun: true, mode: 'notify', scope: 'loop-only' }; }
          };
          if (sub === '/resume-after-compact' && r.status === 404) {
            const prev = readRac();
            const b = JSON.parse(init.body || '{}');
            const nextRac = {
              enabled: typeof b.enabled === 'boolean' ? b.enabled : prev.enabled,
              dryRun: typeof b.dryRun === 'boolean' ? b.dryRun : prev.dryRun,
              mode: b.mode ? String(b.mode) : prev.mode,
              scope: b.scope ? String(b.scope) : prev.scope,
            };
            mkdirSync(dirname(racFile), { recursive: true });
            writeFileSync(racFile, JSON.stringify(nextRac, null, 2), 'utf8');
            { send(200, { ok: true, fallback: true, resumeAfterCompact: { config: nextRac } }); return true; }
          }
          // 兜底：若运行中的旧版 18797 尚未支持 /api/fake-green/allow-once（返回 404），回退到 /api/config 落盘 fakeGreenAllowOnce
          if (sub === '/fake-green/allow-once' && r.status === 404) {
            const b = (() => { try { return JSON.parse(init.body || '{}'); } catch { return {}; } })();
            const on = typeof b.on === 'boolean' ? b.on : true;
            try {
              const fb = await fetch(AC_BASE + '/api/config', {
                method: 'POST',
                headers: { ...acHeaders(), 'Content-Type': 'application/json' },
                body: JSON.stringify({ fakeGreenAllowOnce: on }),
              });
              const fbText = await fb.text();
              let fbData; try { fbData = fbText ? JSON.parse(fbText) : {}; } catch { fbData = { raw: fbText }; }
              if (fb.ok) { send(200, { ok: true, fallback: true, allowOnce: on, ...fbData }); return true; }
            } catch { /* 上游旧版也不可达时退回最小兜底响应 */ }
            { send(200, { ok: true, fallback: true, allowOnce: on }); return true; }
          }
          if (sub === '/state' && r.ok && data && typeof data === 'object' && !data.resumeAfterCompact) {
            // 兜底不伪造 status:'active'：该功能在引擎侧尚无消费方，如实暴露"不可用"
            const racCfg = readRac();
            data.resumeAfterCompact = { config: racCfg, available: false, status: 'unavailable', records: [] };
          }
          { send(r.status, data); return true; }
        } catch (e) {
          { send(502, { error: `auto-continue engine unreachable at ${AC_BASE}: ${e.message}` }); return true; }
        }
      }
    return false;
  };
}
