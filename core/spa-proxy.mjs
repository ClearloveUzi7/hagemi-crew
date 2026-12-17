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
import { createAgencyRoutes } from './routes/agency.mjs';
import { createSkillsRoutes } from './routes/skills.mjs';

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
  // 探活：单次探测超时默认 2500ms（Windows 冷启动实测 1-3s，350ms 必误判）
  async function acHealthy(timeoutMs = 2500) {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const r = await fetch(AC_BASE + '/healthz', { signal: ac.signal });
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
        const cfgPath = existsSync(userCfg) ? userCfg : vendorCfg;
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

  const handleSkillsRoutes = createSkillsRoutes({ spaDir, router, isWithinDir });
  const handlePromptRoutes = createPromptRoutes({ bus, router });
  const handleSystemRoutes = createSystemRoutes({ spaDir });
  const handleOrchRoutes = createOrchRoutes({ spaDir, orchBase: ORCH_BASE });
  const handleOrbitRoutes = createOrbitRoutes({ spaDir, orbitBase: ORBIT_BASE });
  const handleAgencyRoutes = createAgencyRoutes({ spaDir, agencyBase: AGENCY_BASE });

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

  // 4 闂佹椿浜為崰鎰暜閹绢喖鐭楅柨婵嗙箳缁愭鏌?bus 闂佹椿浜為崰搴ㄦ偪閸曨垱鍋愰柤鍝ヮ暯閸嬫挻绗熸繝鍕槱婵烇絽娴傞崰鏍敆濠靛棛鏆嗘繛鎴濈－缁愭鈽夐幘宕囆㈤柛鐔插亾闁哄鏅滈弻銊ッ洪弽顓炵倞闁告繂瀚弳?JSON 闂佸憡顨堟慨宕囩礊閸涘瓨鏅?

async function handleApi(req, res, url) {
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    try {
      const path = url.split('?')[0];
      // POST /api/prompt/optimize — 提示词工坊核心引擎（以 prompt-optimizer 多轮迭代+Diff+模板为主，融合 DSPy 结构化签名/Few-shot/指标编译 + Promptfoo 断言评分与红队边界测试，专为 Gemini & Antigravity 优化）
      if (await handlePromptRoutes({ req, res, path, send, readBody })) return;
      if (await handleSkillsRoutes({ req, res, path, url, send, readBody })) return;
      // GET /api/health — bus.healthbar()
      if (path === '/api/health') {
        if (req.method !== 'GET') return send(405, { error: 'method not allowed' });
        if (!bus) return send(503, { error: 'bus not injected' });
        return send(200, bus.healthbar());
      }
      // GET /api/traces 闂?bus.getTraceStore()
      if (path === '/api/traces') {
        if (req.method !== 'GET') return send(405, { error: 'method not allowed' });
        if (!bus) return send(503, { error: 'bus not injected' });
        const store = bus.getTraceStore();
        const traces = [];
        for (const [k, v] of store.entries()) traces.push({ traceId: k, nodes: v });
        return send(200, { traces, count: traces.length });
      }
      // POST /api/preset 闂?bus.activatePreset
      if (path === '/api/preset') {
        if (req.method !== 'POST') return send(405, { error: 'method not allowed' });
        if (!bus) return send(503, { error: 'bus not injected' });
        const body = await readBody(req);
        const preset = body?.preset || body?.name;
        if (!preset) return send(400, { error: 'preset required' });
        const r = bus.activatePreset(preset);
        return send(r.ok ? 200 : 400, r);
      }
      // GET/POST /api/rules — bus.getRules / bus.getActiveRules / bus.addRule
      if (path === '/api/rules') {
        if (!bus) return send(503, { error: 'bus not injected' });
        if (req.method === 'GET') {
          const allRules = bus.getRules();
          const activeRules = typeof bus.getActiveRules === 'function' ? bus.getActiveRules() : allRules;
          const activePreset = typeof bus.getActivePreset === 'function' ? bus.getActivePreset() : null;
          return send(200, {
            rules: allRules,
            activeRules,
            count: allRules.length,
            activeCount: activeRules.length,
            cutCount: allRules.length - activeRules.length,
            activePreset: activePreset ? activePreset.id : null,
          });
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          if (!body?.content) return send(400, { error: 'content required' });
          const r = bus.addRule(body);
          return send(r.ok ? 200 : 400, r);
        }
        return send(405, { error: 'method not allowed' });
      }
      // POST /api/fuse-check — 触发熔断检查并联动暂停 18797 自动续跑
      if (path === '/api/fuse-check') {
        if (req.method !== 'POST') return send(405, { error: 'method not allowed' });
        if (!bus) return send(503, { error: 'bus not injected' });
        const body = await readBody(req);
        const r = await bus.emit('fuse-check', body || {});
        return send(200, r);
      }
      // GET /api/tools 闂?真实工具目录 (router 20 路由 + adapter schema)
      if (path === '/api/tools') {
        if (req.method !== 'GET') return send(405, { error: 'method not allowed' });
        if (!router) return send(503, { error: 'router not injected' });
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
        return send(200, { tools, count: tools.length });
      }
      // GET /api/avatars — 专属头像清单（扫描 branding/<division>/<slug>.<ext>）
      if (path === '/api/avatars') {
        const declared = {};
        const brandRoot = resolve(spaDir, 'branding');
        try {
          if (existsSync(brandRoot)) {
            for (const div of readdirSync(brandRoot, { withFileTypes: true })) {
              if (!div.isDirectory()) continue;
              for (const f of readdirSync(join(brandRoot, div.name), { withFileTypes: true })) {
                if (!f.isFile()) continue;
                const m = f.name.match(/^([a-z0-9][a-z0-9-]*)\.(jpe?g)$/i);
                if (!m) continue;
                declared[m[1]] = `/branding/${div.name}/${f.name}`;
              }
            }
          }
        } catch (e) { /* keep partial list */ }
        return send(200, { ok: true, count: Object.keys(declared).length, avatars: declared });
      }
      // POST /api/tool — 真实执行一个 so_ 工具 (router.callTool)
      if (path === '/api/tool') {
        if (req.method !== 'POST') return send(405, { error: 'method not allowed' });
        if (!router) return send(503, { error: 'router not injected' });
        const body = await readBody(req);
        const name = body?.name;
        if (!name) return send(400, { error: 'name required' });
        const traceId = body?.traceId || ('ui-' + Math.random().toString(36).slice(2, 10));
        const r = await router.callTool(name, body?.args || {}, traceId);
        const chain = bus && typeof bus.getCausalChain === 'function' ? bus.getCausalChain(traceId) : [];
        return send(r.ok ? 200 : 502, { ...r, traceId, causalChain: chain });
      }
      // ===== 自动续跑：代理到真实 auto-continue 引擎 (127.0.0.1:18797) =====
      // 只读/开关转发；/config 兼容映射到 /api/state.config（解决上游 /api/config GET 405）
      if (path === '/api/autocontinue' || path.startsWith('/api/autocontinue/')) {
        await ensureBuiltInAcServer();
        const sub = path.slice('/api/autocontinue'.length) || '/state';
        if (sub === '/config' && req.method === 'GET') {
          try {
            const r = await fetch(AC_BASE + '/api/state');
            const st = await r.json();
            return send(r.status, { ok: r.ok, config: st.config || {} });
          } catch (e) {
            return send(502, { error: `auto-continue engine unreachable at ${AC_BASE}: ${e.message}` });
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
        };
        const targetPath = acMap[sub];
        if (!targetPath) return send(404, { error: `unknown autocontinue endpoint: ${sub}` });
        const qs = url.includes('?') ? url.slice(url.indexOf('?')) : '';
        try {
          const init = { method: req.method, headers: {} };
          if (req.method === 'POST') {
            const body = await readBody(req);
            init.headers['Content-Type'] = 'application/json';
            init.body = JSON.stringify(body || {});
          }
          const r = await fetch(AC_BASE + targetPath + qs, init);
          const text = await r.text();
          let data; try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
          // 兜底：若运行中的旧版 18797 尚未支持 /api/resume-after-compact（返回 404）或 /api/state 缺该字段，由 spa-proxy 持久化到 ~/.gemini/stitu-o-studio/rac-config.json
          const racFile = join(process.env.USERPROFILE || process.env.HOME || '.', '.gemini', 'stitu-o-studio', 'rac-config.json');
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
            return send(200, { ok: true, fallback: true, resumeAfterCompact: { config: nextRac } });
          }
          if (sub === '/state' && r.ok && data && typeof data === 'object' && !data.resumeAfterCompact) {
            // 兜底不伪造 status:'active'：该功能在引擎侧尚无消费方，如实暴露"不可用"
            const racCfg = readRac();
            data.resumeAfterCompact = { config: racCfg, available: false, status: 'unavailable', records: [] };
          }
          return send(r.status, data);
        } catch (e) {
          return send(502, { error: `auto-continue engine unreachable at ${AC_BASE}: ${e.message}` });
        }
      }
      // POST /api/prompt/playground — 提示词工坊双栏真机试跑对比（原版 vs 优化版 + 变量注入）
      // ===== 哈基米聊天室 / 讨论室独立路由：/api/chatrooms/*（零侵入上游，独立命名空间）=====
      if (await handleChatroomRoutes({ req, res, path, url, send, readBody, spaDir, adapter, traceId: 'cr-' + Math.random().toString(36).slice(2, 10), getChatroomBundle })) return;
      // ===== 苍蓝协奏台 (external-orchestrator) 全量功能融合接口：直连 OrchestratorStore + llm-client =====
      if (await handleOrchRoutes({ req, path, url, send, readBody })) return;
      if (await handleOrbitRoutes({ req, path, url, send, readBody })) return;
      if (await handleAgencyRoutes({ req, path, url, send, readBody })) return;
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
        // 闂?runtime.json闂佹寧绋掗鐠穇agency_open_ui / 闂佸憡鎸哥粔鍫曨敂椤掑嫬绀傞柕澶堝劚缂嶆捇鏌涘▎妯虹仴妞ゆ洑鍗冲畷锝夊冀椤愵偂绱撻梺?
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

  // 闂佺顑嗙划宥夘敆濞戙垹瀚夌€广儱鎳庨～銈夋煕?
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

  // 闂佺顑冮崕閬嶅箖瀹ュ憘娑㈠焵椤掑嫬钃?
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
