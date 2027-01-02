// spa-proxy.mjs - 本地 SPA 静态资源 + CDP 安全代理（安全等级 P3）
// SPA 静态文件服务 + 实例 key 校验 + 1.5 层防越权（目录穿越 / 实例伪装）防护
//
// 集成面（integration-surface）：
// - integration-surface cdpSecurity: bind=127.0.0.1, tokenAuth=false, lifecycle=on-demand-short-lived, ownership=instanceId
// - integration-surface instanceKey: workspaceId + instanceId + realSelfPrinciple
// - A-8: 实例 key 由工作区 + 实例 ID 派生；页面 nonce 不作为唯一身份，真实 PID 来自 OS，
//   CDP target 来自 DevToolsActivePort 文件，二者交叉校验
//
// 1.5 层防越权要点：
// - 仅绑定回环 127.0.0.1
// - 实例 key 校验（workspaceId + instanceId 派生，防止其他实例冒用本代理）
// - 目录穿越防护（resolve 后校验前缀 + sep 边界，阻止 /app 被解析到 /app-backup 等）
// - Windows 下统一 toLowerCase 再比较（NTFS 不区分大小写）
// - 页面 nonce 仅作一次性令牌，真正身份 = 127.0.0.1 + 实例 key 校验 + CDP target 交叉验证
import { createServer } from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { readFileSync, existsSync, realpathSync, statSync, writeFileSync, appendFileSync, mkdirSync, readdirSync, rmSync, openSync, readSync, closeSync, fstatSync } from 'node:fs';
import { resolve, join, extname, sep, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { handleChatroomRoutes } from './routes/chatroom.mjs';
import { createPromptRoutes } from './routes/prompt.mjs';
import { createSystemRoutes } from './routes/system.mjs';
import { createOrchRoutes } from './routes/orch.mjs';
import { createOrbitRoutes } from './routes/orbit.mjs';
import { createCoreApiRoutes } from './routes/core-api.mjs';
import { createAgencyRoutes } from './routes/agency.mjs';
import { createSkillsRoutes } from './routes/skills.mjs';
import { createSkillPoolRoutes } from './routes/skill-pool.mjs';
import { createRoiRoutes } from './routes/roi.mjs';
import { createPipelineRoutes } from './routes/pipeline.mjs';
import { createHostQuotaRoutes } from './routes/host-quota.mjs';
import { createLensRoutes } from './routes/lens.mjs';

const LOG_TAG = '[stitu-o]';

const MIME_TYPES = {
  '.html': 'text/html', '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
};

export function createSpaProxy(options = {}) {
  const {
    spaDir = '.',
    port = 0, // 0 = 随机分配空闲端口
    workspaceId = 'default',
    indexFile = 'index.html',
    bus = null,
    router = null,
    adapter = null,
    writeRuntime = true, // 测试/临时实例可传 false，避免覆写真实 runtime.json
  } = options;

  // 自动续跑真实引擎地址（原 auto-continue 插件 dashboard，默认固定端口 18797）
  const AC_BASE = process.env.STITUO_AUTOCONTINUE_BASE || 'http://127.0.0.1:18797';
  let builtInAcPromise = null;
  let _chatroomBundle = null;
  let _chatroomBundlePromise = null;
  async function getChatroomBundle() {
    if (_chatroomBundle) return _chatroomBundle;
    if (_chatroomBundlePromise) return _chatroomBundlePromise;
    _chatroomBundlePromise = (async () => {
      const { pathToFileURL } = await import('node:url');
      const storeMod = await import(pathToFileURL(join(resolve(spaDir), 'core', 'chatroom-store.mjs')).href);
      const engineMod = await import(pathToFileURL(join(resolve(spaDir), 'core', 'chatroom-engine.mjs')).href);
      const evalMod = await import(pathToFileURL(join(resolve(spaDir), 'core', 'chatroom-eval.mjs')).href);
      const memMod = await import(pathToFileURL(join(resolve(spaDir), 'core', 'memory-index.mjs')).href);
      const orchMod = await import(pathToFileURL(join(resolve(spaDir), 'vendor', 'external-orchestrator', 'lib', 'store.mjs')).href);
      const crStore = new storeMod.ChatroomStore();
      const evalStore = new evalMod.ChatroomEvalStore();
      const orchStore = new orchMod.OrchestratorStore();
      const memoryIndex = new memMod.MemoryIndex();
      try {
        memoryIndex.syncProjectRules(resolve(spaDir));
        memoryIndex.syncChatroomStore(crStore);
      } catch {}
      const crEngine = new engineMod.ChatroomEngine({ store: crStore, orchStore, evalStore, memoryIndex });
      _chatroomBundle = { storeMod, engineMod, evalMod, crStore, evalStore, orchStore, memoryIndex, crEngine };
      return _chatroomBundle;
    })();
    try {
      return await _chatroomBundlePromise;
    } catch (e) {
      _chatroomBundlePromise = null;
      throw e;
    }
  }
  // 专家工作台（agy-agency-agents）studio HTTP 面地址（其内置 allowNoToken 桥固定 18799）
  const AGENCY_BASE = process.env.STITUO_AGENCY_BASE || 'http://127.0.0.1:18799';
  // 苍蓝协奏台 (external-orchestrator) 与 苍蓝星轨 (azure-orbit) 地址
  const ORCH_BASE = process.env.STITUO_ORCH_BASE || 'http://127.0.0.1:18795';
  const ORBIT_BASE = process.env.STITUO_ORBIT_BASE || 'http://127.0.0.1:18796';

  let server = null;
  let actualPort = null;
  const instanceId = createHash('sha256').update(workspaceId + process.pid + Date.now()).digest('hex').slice(0, 12);
  const eventLog = [];
  // 非 agy 工具真实 inputSchema 缓存（按 source|upstream 键），首次 /api/tools 时从子进程 tools/list 拉取
  let nonAgySchemaCache = null;

  const handleCoreApiRoutes = createCoreApiRoutes({ spaDir, bus, router, adapter, acBase: AC_BASE });
  const handleSkillsRoutes = createSkillsRoutes({ spaDir, bus, router, isWithinDir });
  const handleSkillPoolRoutes = createSkillPoolRoutes();
  const handlePromptRoutes = createPromptRoutes({ bus, router, spaDir, getChatroomBundle });
  const handleSystemRoutes = createSystemRoutes({ spaDir });
  const handleOrchRoutes = createOrchRoutes({ spaDir, orchBase: ORCH_BASE, router });
  const handleOrbitRoutes = createOrbitRoutes({ spaDir, orbitBase: ORBIT_BASE });
  const handleAgencyRoutes = createAgencyRoutes({ spaDir, agencyBase: AGENCY_BASE });
  const handleRoiRoutes = createRoiRoutes({ getChatroomBundle });
  const handlePipelineRoutes = createPipelineRoutes({ spaDir, getChatroomBundle });
  const handleHostQuotaRoutes = createHostQuotaRoutes();
  const handleLensRoutes = createLensRoutes();

  function log(event, detail) {
    const traceId = Math.random().toString(36).slice(2, 10);
    eventLog.push({ ts: new Date().toISOString(), event, detail, traceId });
    if (eventLog.length > 500) eventLog.shift();
    console.error(`${LOG_TAG} spa ${event} ${detail || ''} traceId=${traceId}`);
  }

  // 读取轻量非敏感状态摘要（tier + acEnabled），供 /api/mini/ping 跨源点亮宿主 6px 状态点
  function readMiniStatusSummary() {
    let tier = 'smart';
    let acEnabled = true;
    const legacyMap = {
      off: 'off', smart: 'smart',
      always: 'collab', dual: 'collab', collab: 'collab',
      invincible: 'supreme', 'zero-burn': 'supreme', supreme: 'supreme',
    };
    const orchCandidates = [
      process.env.EXT_ORCH_CONFIG || '',
      join(homedir(), '.gemini', 'external-orchestrator', 'config.json'),
      join(resolve(spaDir), 'vendor', 'external-orchestrator', 'config.json'),
    ].filter(Boolean);
    for (const fp of orchCandidates) {
      try {
        if (!existsSync(fp)) continue;
        const cfg = JSON.parse(readFileSync(fp, 'utf8'));
        const rawMode = cfg?.worker?.reinforceMode;
        tier = legacyMap[rawMode] || (cfg?.worker?.perTurnReinforce === false ? 'off' : 'smart');
        break;
      } catch {}
    }
    const acCandidates = [
      join(resolve(spaDir), 'vendor', 'auto-continue', 'config.json'),
      join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'auto-continue', 'config.json'),
    ];
    for (const fp of acCandidates) {
      try {
        if (!existsSync(fp)) continue;
        const cfg = JSON.parse(readFileSync(fp, 'utf8'));
        if (typeof cfg?.enabled === 'boolean') acEnabled = cfg.enabled;
        break;
      } catch {}
    }
    return { tier, acEnabled, lang: readUiLang() };
  }

  const UI_LANG_FILE = join(process.env.STITUO_DATA_DIR || join(homedir(), '.gemini', 'stitu-o-studio'), 'ui-lang.json');
  function readUiLang() {
    try {
      if (!existsSync(UI_LANG_FILE)) return 'zh';
      const d = JSON.parse(readFileSync(UI_LANG_FILE, 'utf8'));
      return d && d.lang === 'en' ? 'en' : 'zh';
    } catch { return 'zh'; }
  }
  function writeUiLang(lang) {
    const val = lang === 'en' ? 'en' : 'zh';
    try {
      mkdirSync(dirname(UI_LANG_FILE), { recursive: true });
      writeFileSync(UI_LANG_FILE, JSON.stringify({ lang: val, updatedAt: Date.now() }), 'utf8');
    } catch {}
    return val;
  }

  // 实例 key 派生（工作区 + 实例 + PID）
  function generateKeys() {
    const wsKey = createHash('sha256').update(workspaceId).digest('hex').slice(0, 12);
    const instKey = createHash('sha256').update(workspaceId + process.pid + instanceId).digest('hex').slice(0, 16);
    return { workspaceId, instanceId, wsKey, instKey, pid: process.pid };
  }

  // 实例校验：比对派生 key，附 realSelfPrinciple 说明
  function verifyInstance(wsKey, instKey) {
    const keys = generateKeys();
    return {
      workspaceOk: wsKey === keys.wsKey,
      instanceOk: instKey === keys.instKey,
      pid: keys.pid,
      realSelfPrinciple: 'page-nonce-not-unique-id; real-pid-from-OS, CDP-target-from-DevToolsActivePort, cross-verify',
    };
  }

  // 目录穿越防护：resolve 归一化后尝试 realpathSync 防符号链接越界，再做 toLowerCase + 前缀 + sep 边界校验
  function isWithinDir(target, dir) {
    if (target === undefined || dir === undefined) return false;
    let rt = resolve(target);
    let rd = resolve(dir);
    try { if (existsSync(rd)) rd = realpathSync(rd); } catch {}
    try { if (existsSync(rt)) rt = realpathSync(rt); } catch {}
    rt = rt.toLowerCase();
    rd = rd.toLowerCase();
    return rt === rd || rt.startsWith(rd + sep);
  }


  function readBody(req, maxBytes = 4 * 1024 * 1024) {
    return new Promise((res, rej) => {
      const chunks = [];
      let total = 0;
      let aborted = false;
      req.on('data', (chunk) => {
        if (aborted) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
        total += buf.length;
        if (total > maxBytes) {
          aborted = true;
          const err = new Error('request body too large');
          err.statusCode = 413;
          rej(err);
          return;
        }
        chunks.push(buf);
      });
      req.on('end', () => {
        if (aborted) return;
        try {
          const text = chunks.length ? Buffer.concat(chunks).toString('utf8') : '';
          res(text ? JSON.parse(text) : {});
        } catch (e) {
          const err = new Error('invalid JSON body: ' + e.message);
          err.statusCode = 400;
          rej(err);
        }
      });
      req.on('error', rej);
    });
  }

  // 统一 API 路由分发（只读/只写按模块委托至 core/routes/*.mjs）

async function handleApi(req, res, url) {
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    try {
      const path = url.split('?')[0];
      // POST /api/prompt/optimize — 提示词工坊核心引擎（以 prompt-optimizer 多轮迭代+Diff+模板为主，融合 DSPy 结构化签名/Few-shot/指标编译 + Promptfoo 断言评分与红队边界测试，专为 Gemini & Antigravity 优化）
      if (await handlePromptRoutes({ req, res, path, send, readBody })) return;
      if (await handleSkillPoolRoutes({ req, res, path, url, send, readBody })) return;
      if (await handleSkillsRoutes({ req, res, path, url, send, readBody })) return;
      if (await handleLensRoutes({ req, res, path, url, send, readBody })) return;
      // GET /api/health — bus.healthbar()
      if (await handleCoreApiRoutes({ req, path, url, send, readBody })) return;
      // POST /api/prompt/playground — 提示词工坊双栏真机试跑对比（原版 vs 优化版 + 变量注入）
      // ===== 哈基米聊天室 / 讨论室独立路由：/api/chatrooms/*（零侵入上游，独立命名空间）=====
      if (await handleChatroomRoutes({ req, res, path, url, send, readBody, spaDir, adapter, traceId: 'cr-' + Math.random().toString(36).slice(2, 10), getChatroomBundle })) return;
      // ===== 苍蓝协奏台 (external-orchestrator) 全量功能融合接口：直连 OrchestratorStore + llm-client =====
      if (await handleOrchRoutes({ req, path, url, send, readBody })) return;
      if (await handleOrbitRoutes({ req, path, url, send, readBody })) return;
      if (await handleAgencyRoutes({ req, path, url, send, readBody })) return;
      if (await handleRoiRoutes({ req, res, path, url, send, readBody })) return;
      if (await handlePipelineRoutes({ req, res, path, url, send, readBody })) return;
      if (await handleHostQuotaRoutes({ req, res, path, url, send, readBody })) return;
      // POST /api/system/open-url — 使用系统默认浏览器或邮件客户端打开安全外链
      if (await handleSystemRoutes({ req, path, url, send, readBody })) return;
      return send(404, { error: `unknown endpoint: ${url}` });
    } catch (e) {
      const code = Number(e?.statusCode) || 500;
      send(code, { error: e.message });
    }
  }

  // SPA static & API HTTP server
  function start() {
    return new Promise((res, rej) => {
      server = createServer(async (req, res) => {
        try {
        // 仅允许 127.0.0.1 本机访问
        const remote = req.socket.remoteAddress;
        if (remote !== '127.0.0.1' && remote !== '::1' && remote !== '::ffff:127.0.0.1') {
          res.writeHead(403);
          res.end('forbidden: non-local');
          log('NON-LOCAL', remote);
          return;
        }

        const url = req.url;
        const cleanUrl = url.split('?')[0];
        // 迷你工作台跨源探活：必须位于 Origin 校验之前，供 Antigravity 宿主 toolbar.mjs 探活并同步 6px 状态点
        if (cleanUrl === '/api/mini/ping') {
          if (req.method === 'OPTIONS') {
            res.writeHead(204, {
              'Access-Control-Allow-Origin': '*',
              'Access-Control-Allow-Methods': 'GET, OPTIONS',
              'Access-Control-Allow-Headers': 'Content-Type',
              'Cache-Control': 'no-store',
            });
            res.end();
            return;
          }
          const summary = readMiniStatusSummary();
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*',
          });
          res.end(JSON.stringify({ ok: true, mode: 'mini', port: actualPort, ...summary }));
          return;
        }
        // 语言同步真源（GET 允许跨源供宿主小窗读取；POST 走下方同源校验）
        if (cleanUrl === '/api/ui-lang' && req.method === 'GET') {
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*',
          });
          res.end(JSON.stringify({ ok: true, lang: readUiLang() }));
          return;
        }
        if (url.startsWith('/api/')) {
          // 防 DNS rebinding 与跨站 CSRF：校验 Host 为回环地址，带 Origin 时必须同源
          const hostHdr = String(req.headers.host || '').trim().toLowerCase();
          if (hostHdr && !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(hostHdr)) {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'forbidden: invalid host' }));
            log('BAD-HOST', hostHdr);
            return;
          }
          const originHdr = String(req.headers.origin || '').trim().toLowerCase();
          if (originHdr && originHdr !== 'null') {
            if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(originHdr)) {
              res.writeHead(403, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: 'forbidden: cross-origin' }));
              log('BAD-ORIGIN', originHdr);
              return;
            }
          }
          if (cleanUrl === '/api/ui-lang' && req.method === 'POST') {
            const chunks = [];
            for await (const c of req) chunks.push(c);
            let body = {};
            try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch {}
            const lang = writeUiLang(body.lang);
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ ok: true, lang }));
            return;
          }
          await handleApi(req, res, url);
          return;
        }

        // 迷你工作台静态入口：/mini -> mini_workbench.html
        if (cleanUrl === '/mini' || cleanUrl === '/mini/') {
          const miniPath = resolve(spaDir, 'mini_workbench.html');
          if (existsSync(miniPath) && statSync(miniPath).isFile()) {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(readFileSync(miniPath));
            return;
          }
        }
        if (cleanUrl === '/prompt-optimizer') {
          res.writeHead(302, { Location: '/prompt-optimizer/' });
          res.end();
          return;
        }
        if (cleanUrl.startsWith('/prompt-optimizer/')) {
          const poRoot = resolve(spaDir, 'vendor/prompt-optimizer');
          const rel = cleanUrl.slice('/prompt-optimizer/'.length) || 'index.html';
          const poFull = resolve(poRoot, rel);
          if (!isWithinDir(poFull, poRoot) || !existsSync(poFull) || !statSync(poFull).isFile()) {
            res.writeHead(404);
            res.end('not found');
            return;
          }
          const ext = extname(poFull);
          const mime = MIME_TYPES[ext] || (ext === '.ico' ? 'image/x-icon' : ext === '.woff2' ? 'font/woff2' : 'application/octet-stream');
          res.writeHead(200, { 'Content-Type': mime, ...(['.html', '.js', '.mjs', '.css'].includes(ext) ? { 'Cache-Control': 'no-store' } : {}) });
          res.end(readFileSync(poFull));
          return;
        }
        // 哈基米立绘静态别名：仓库根 branding/ 或打包后的 vendor/agy-agency-agents/assets/branding/
        if (cleanUrl.startsWith('/branding/')) {
          const brandRoots = [
            resolve(spaDir, 'branding'),
            resolve(spaDir, 'vendor', 'agy-agency-agents', 'assets', 'branding'),
          ];
          const brandRoot = brandRoots.find(r => existsSync(r));
          const rel = cleanUrl.slice('/branding/'.length);
          const brandFull = brandRoot ? resolve(brandRoot, rel) : '';
          if (!brandRoot || !isWithinDir(brandFull, brandRoot) || !existsSync(brandFull) || !statSync(brandFull).isFile()) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('not found');
            return;
          }
          const bExt = extname(brandFull);
          res.writeHead(200, {
            'Content-Type': MIME_TYPES[bExt] || 'application/octet-stream',
            'Cache-Control': 'public, max-age=86400',
          });
          res.end(readFileSync(brandFull));
          return;
        }
        let filePath = cleanUrl === '/' ? `/${indexFile}` : cleanUrl;
        const full = resolve(spaDir, '.' + filePath);
        if (!isWithinDir(full, spaDir)) {
          res.writeHead(403);
          res.end('forbidden: path traversal');
          return;
        }
        if (!existsSync(full) || !statSync(full).isFile()) {
          const index = resolve(spaDir, indexFile);
          if (existsSync(index)) {
            res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
            res.end(readFileSync(index));
            return;
          }
          res.writeHead(404);
          res.end('not found');
          return;
        }
        const ext = extname(full);
        const mime = MIME_TYPES[ext] || 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': mime, ...(['.html', '.js', '.mjs', '.css'].includes(ext) ? { 'Cache-Control': 'no-store' } : {}) });
        res.end(readFileSync(full));
        } catch (err) {
          log('REQ-ERROR', err?.message || String(err));
          if (!res.headersSent && !res.destroyed) {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: err?.message || 'internal error' }));
          } else if (!res.destroyed && !res.writableEnded) {
            res.end();
          }
        }
      });

      server.on('error', (err) => {
        log('SERVER-ERROR', err.message);
        rej(err);
      });

      server.listen(port, '127.0.0.1', () => {
        actualPort = server.address().port;
        log('START', `127.0.0.1:${actualPort} instance=${instanceId}`);
        // 落盘 runtime.json 供外部探活与端口发现使用（测试可传 writeRuntime:false 禁止写入）
        if (writeRuntime !== false) {
          try {
            const runtimePath = join(spaDir, 'runtime.json');
            writeFileSync(runtimePath, JSON.stringify({
              port: actualPort,
              instanceId,
              pid: process.pid,
              bind: '127.0.0.1',
              startedAt: new Date().toISOString(),
            }, null, 2), 'utf8');
            log('RUNTIME-JSON', `port=${actualPort} written`);
          } catch (e) {
            log('RUNTIME-JSON-FAIL', e.message);
          }
        } else {
          log('RUNTIME-JSON', 'skipped (writeRuntime=false)');
        }
        res({ port: actualPort, instanceId });
      });
    });
  }

  // 优雅关闭 HTTP 服务与 SQLite 记忆索引句柄
  function stop() {
    if (_chatroomBundle?.memoryIndex?.close) {
      try { _chatroomBundle.memoryIndex.close(); } catch {}
    }
    _chatroomBundle = null;
    _chatroomBundlePromise = null;
    if (server) {
      try { server.closeAllConnections?.(); } catch {}
      server.close();
      server = null;
      log('STOP', `port=${actualPort}`);
    }
  }

  // 代理健康状态与实例校验信息
  function health() {
    return {
      running: !!server,
      port: actualPort,
      bind: '127.0.0.1',
      instanceId,
      workspaceId,
      pid: process.pid,
      keys: generateKeys(),
      cdpSecurity: {
        bind: '127.0.0.1',
        tokenAuth: false,
        lifecycle: 'on-demand-short-lived',
        ownership: 'instanceId',
      },
    };
  }

  return {
    start,
    stop,
    health,
    generateKeys,
    verifyInstance,
    getEventLog: () => [...eventLog],
  };
}

export { createSpaProxy as create };
