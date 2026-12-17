// spa-proxy.mjs 閻?S6 闂佸憡顨嗗ú妯裤亹閸愨晝顩?P3
// SPA 闂佸憡鐟ョ粔鎶藉船?+ 闂?key 闂傚倸鎳忓濠氣€?+ 闁?1.5 闂佸搫鐗滈崜娆忥耿鐎靛摜鍗氭い鏍ㄨ壘缂嶆捇姊洪弶鎴犳憼婵?
//
// 闁荤姳鐒﹀畷姗€顢橀崨濠勭懝婵犻潧娲ょ粊锕傛煥?// - integration-surface cdpSecurity: bind=127.0.0.1, tokenAuth=false, lifecycle=on-demand-short-lived, ownership=instanceId
// - integration-surface instanceKey: workspaceId + instanceId + realSelfPrinciple
// - A-8: 闂?key 闂佹椿浜為崰鏇㈡閳哄倻鈻旂€广儱瀚换鍡椕?闂?婵＄偑鍊楅弫璇差焽娴兼潙绀?nonce 婵炴垶鎸哥粔宕囩礊閺冨牆鑸规い鏍ㄧ懅椤忛亶妫呴澶婁簵闁哥偑鍊濋弫宥呪槈濮橆厼鐒搁柣?pid 婵?OS 闂佸湱鏌夐敓銉╁焵椤戣法顏笵P 婵?DevToolsActivePort 闂佺懓鍢茬亸鍛濠靛洨顩查柕鍫濇噹缁狙囨煛瀹ュ繒绡€闁?
//
// 闁?1.5 闂佸搫鐗滈崜娆忥耿鐎靛摜鍗氭い鏍ㄨ壘缂嶆捇姊洪弶鎴犳憼婵炵厧鐗撻弫?// - 闂佸憡鐟禍鐐靛垝閿旈敮鍋?127.0.0.1
// - 闂佹椿鍙庨崢楣冨极閹捐宸濋柦妯侯槹閸ｎ垶鏌￠崼銏犳珢缂佽鲸鐟╁鎹愮疀濮樿京顔掔紓浣割儏椤戝懘骞嗘惔銊ョ?闂佺绻戞繛濠偽涢幘顔芥櫖?// - 闁哄鏅滅粙鎾诲煝閼硅埇浜归柟鐑樺灩濞硷絽螖閻樿尙鐒烽柣锕€顦甸弫宥夊锤椤棛 + workspaceId 婵炲瓨鍤庨崐鏇烆嚕閸洖鍐€闁跨喓濮峰畷锝夋煥?// - 婵炴垶鎸哥粔瀛樼?token 闂備焦娼欓悺銊ヮ焽閸儲鏅柛顐犲劜濞?127.0.0.1 + 闂佹椿鍙庨崢楣冨极閹捐宸濋柦妯侯槹閸ｎ垶鏌?+ 闁哄鏅滅粙鎾诲煝閼硅埇浜归柟鐑樺灩濞硷綁鏌涜箛鏃傜煀缂併劍濞婇弫?
import { createServer } from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { readFileSync, existsSync, statSync, writeFileSync, appendFileSync, mkdirSync, readdirSync, rmSync, openSync, readSync, closeSync, fstatSync } from 'node:fs';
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
import { createRoiRoutes } from './routes/roi.mjs';
import { createPipelineRoutes } from './routes/pipeline.mjs';

const LOG_TAG = '[stitu-o]';

const MIME_TYPES = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
};

export function createSpaProxy(options = {}) {
  const {
    spaDir = '.',
    port = 0, // 0 = 闂傚倸鎳庣换鎴濃攦閳ь剛绱掗弮鎴濈仩鐟?
    workspaceId = 'default',
    indexFile = 'index.html',
    bus = null,
    router = null,
    adapter = null,
  } = options;

  // 自动续跑真实引擎地址（原 auto-continue 插件 dashboard，默认固定端口 18797）
  const AC_BASE = process.env.STITUO_AUTOCONTINUE_BASE || 'http://127.0.0.1:18797';
  let builtInAcPromise = null;
  let _chatroomBundle = null;
  async function getChatroomBundle() {
    if (_chatroomBundle) return _chatroomBundle;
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
  const handlePromptRoutes = createPromptRoutes({ bus, router, spaDir, getChatroomBundle });
  const handleSystemRoutes = createSystemRoutes({ spaDir });
  const handleOrchRoutes = createOrchRoutes({ spaDir, orchBase: ORCH_BASE, router });
  const handleOrbitRoutes = createOrbitRoutes({ spaDir, orbitBase: ORBIT_BASE });
  const handleAgencyRoutes = createAgencyRoutes({ spaDir, agencyBase: AGENCY_BASE });
  const handleRoiRoutes = createRoiRoutes({ getChatroomBundle });
  const handlePipelineRoutes = createPipelineRoutes({ spaDir, getChatroomBundle });

  function log(event, detail) {
    const traceId = Math.random().toString(36).slice(2, 10);
    eventLog.push({ ts: new Date().toISOString(), event, detail, traceId });
    if (eventLog.length > 500) eventLog.shift();
    console.error(`${LOG_TAG} spa ${event} ${detail || ''} traceId=${traceId}`);
  }

  // 闂?key 闂佹眹鍨婚崰鎰板垂?
  function generateKeys() {
    const wsKey = createHash('sha256').update(workspaceId).digest('hex').slice(0, 12);
    const instKey = createHash('sha256').update(workspaceId + process.pid + instanceId).digest('hex').slice(0, 16);
    return { workspaceId, instanceId, wsKey, instKey, pid: process.pid };
  }

  // 闂佹椿浜為崰鏇㈡閳哄偆娈界€光偓閸愵亝顫?闂?realSelfPrinciple
  function verifyInstance(wsKey, instKey) {
    const keys = generateKeys();
    return {
      workspaceOk: wsKey === keys.wsKey,
      instanceOk: instKey === keys.instKey,
      pid: keys.pid,
      realSelfPrinciple: 'page-nonce-not-unique-id; real-pid-from-OS, CDP-target-from-DevToolsActivePort, cross-verify',
    };
  }

  // 闁荤姳璀﹂崹鎵閻愬瓨缍囬柛锔诲幗濞呮洟鏌″蹇曠瘈闁绘稒鐟╅弫宥咁潰閻晣olve 闁荤喐鐟ョ€氼垳鈧灚鐗犲畷?+ 婵犮垹鐖㈤崘顏呯槗闂佸憡鍔栭悷锔芥叏瀹€鍕煑?+ sep 闁哄鐗嗗﹢閬嶅疾椤愶附鏅柛顐犲劜浜?/app 闁荤姴娴傞崹顖氣攽閳?/app-backup闂?  // Windows 婵犮垹鐖㈤崘顏呯槗闂佸憡鍔栭悷锔芥叏瀹€鍕煑闁绘瑥鎳愮粣姊﹐LowerCase
  function isWithinDir(target, dir) {
    if (target === undefined || dir === undefined) return false;
    const rt = resolve(target).toLowerCase();
    const rd = resolve(dir).toLowerCase();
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
      if (await handleSkillsRoutes({ req, res, path, url, send, readBody })) return;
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
        if (url.startsWith('/api/')) {
          await handleApi(req, res, url);
          return;
        }

        const cleanUrl = url.split('?')[0];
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
          res.writeHead(200, { 'Content-Type': mime, ...(ext === '.html' ? { 'Cache-Control': 'no-store' } : {}) });
          res.end(readFileSync(poFull));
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
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end(readFileSync(index));
            return;
          }
          res.writeHead(404);
          res.end('not found');
          return;
        }
        const ext = extname(full);
        const mime = MIME_TYPES[ext] || 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': mime, ...(ext === '.html' ? { 'Cache-Control': 'no-store' } : {}) });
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
        // 落盘 runtime.json 供外部探活与端口发现使用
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
        res({ port: actualPort, instanceId });
      });
    });
  }

  // 优雅关闭 HTTP 服务与 SQLite 记忆索引句柄
  function stop() {
    if (_chatroomBundle?.memoryIndex?.close) {
      try { _chatroomBundle.memoryIndex.close(); } catch {}
    }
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
