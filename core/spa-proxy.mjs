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
      if (path === '/api/orch' || path.startsWith('/api/orch/')) {
        const sub = path.slice('/api/orch'.length) || '/state';
        try {
          const { pathToFileURL } = await import('node:url');
          const homeDir = process.env.USERPROFILE || process.env.HOME || '.';
          const cfgOrchDir = join(homeDir, '.gemini', 'config', 'plugins', 'external-orchestrator', 'lib');
          const orchDir = existsSync(cfgOrchDir) ? cfgOrchDir : join(spaDir, 'vendor', 'external-orchestrator', 'lib');
          const storeMod = await import(pathToFileURL(join(orchDir, 'store.mjs')).href);
          // 模块级复用 store：同进程只实例化一次（OrchestratorStore 每次调用均从磁盘读 JSON，单例无状态副作用）
          const orchStore = (globalThis.__soOrchStore && globalThis.__soOrchStoreDir === orchDir)
            ? globalThis.__soOrchStore
            : (globalThis.__soOrchStoreDir = orchDir, globalThis.__soOrchStore = new storeMod.OrchestratorStore());
          // 动态安全加载可选新模块（尚未创建时返回 null，不抛错、不阻断既有路由）
          const safeImport = async (relPath) => {
            try { return await import(pathToFileURL(join(orchDir, relPath)).href); } catch { return null; }
          };
          const body = (req.method !== 'GET' && req.method !== 'HEAD') ? await readBody(req).catch(() => ({})) : {};

          if (sub === '/state' && req.method === 'GET') {
            const cfg = orchStore.getPublicConfig();
            const runs = orchStore.listRuns(80, { includeArchived: false });
            const rawActive = typeof orchStore.listProgressRuns === 'function' ? orchStore.listProgressRuns(20) : [];
            const activeRuns = rawActive.filter(r => r && r.status === 'running' && !r.finishedAt && !r.endedAt);
            const archivedRuns = orchStore.listRuns(100, { archived: true });
            const breakers = orchStore.getBreakerStates();
            const byModel = {};
            for (const r of [...runs, ...archivedRuns]) {
              const key = `${r.providerId || r.provider || 'unknown'} / ${r.model || 'default'}`;
              if (!byModel[key]) byModel[key] = { key, count: 0, ok: 0, totalMs: 0, tokens: 0 };
              byModel[key].count++;
              if (r.ok || r.status === 'completed' || r.status === 'success') byModel[key].ok++;
              byModel[key].totalMs += Number(r.durationMs || 0);
              byModel[key].tokens += Number(r.totalTokens || r.tokens || 0);
            }
            const storeAnalytics = typeof orchStore.getAnalytics === 'function' ? orchStore.getAnalytics() : {};
            const analytics = {
              totalRuns: runs.length,
              okRuns: runs.filter(r => r.ok || r.status === 'completed' || r.status === 'success').length,
              failRuns: runs.filter(r => r.ok === false || r.status === 'failed' || r.status === 'error').length,
              archivedCount: archivedRuns.length,
              byModel: Object.values(byModel).sort((a, b) => b.count - a.count),
              totals: storeAnalytics.totals || {},
              channels: storeAnalytics.channels || [],
              byProject: storeAnalytics.byProject || [],
              bySession: storeAnalytics.bySession || [],
              insights: storeAnalytics.insights || [],
              timeline: storeAnalytics.timeline || [],
            };
            return send(200, { ok: true, masterEnabled: orchStore.isMasterEnabled(), config: cfg, breakers, runs, activeRuns, archivedRuns, analytics });
          }
          // GET /api/orch/live-board — 实时任务看板：活跃任务 + 最近 6 条任务（每条附 buildProgressDigest(run) 与 matchedConstraint）+ 预算熔断状态
          if (sub === '/live-board' && req.method === 'GET') {
            const liveMod = await safeImport('progress-digest.mjs');
            const digestFn = liveMod && typeof liveMod.buildProgressDigest === 'function' ? liveMod.buildProgressDigest : null;
            const rawActive = typeof orchStore.listProgressRuns === 'function' ? orchStore.listProgressRuns(20) : [];
            const activeRuns = rawActive.filter(r => r && r.status === 'running' && !r.finishedAt && !r.endedAt);
            const recentRuns = typeof orchStore.listRuns === 'function' ? orchStore.listRuns(6, { includeArchived: false }) : [];
            // listRuns 只返回索引条目（无 stepsLog/trace/usage），digest 之前优先用 getRun 补全完整 run 记录
            const hydrateRun = (entry) => {
              const id = entry && (entry.id || entry.runId);
              if (id && typeof orchStore.getRun === 'function') {
                try {
                  const full = orchStore.getRun(id);
                  if (full) return { ...full, ...entry, runId: full.id || entry.runId || id };
                } catch { /* 补全失败退回索引条目 */ }
              }
              return entry;
            };
            const decorate = (run) => {
              let digest = null;
              if (digestFn) { try { digest = digestFn(run); } catch { digest = null; } }
              return { ...run, buildProgressDigest: digest, matchedConstraint: run.matchedConstraint ?? null };
            };
            const recentRunsHydrated = recentRuns.map(hydrateRun);
            let budgetGuard = null;
            if (typeof orchStore.checkBudgetGuard === 'function') {
              try { budgetGuard = orchStore.checkBudgetGuard(); } catch (e) { budgetGuard = { error: e.message }; }
            }
            return send(200, { ok: true, activeRuns: activeRuns.map(decorate), recentRuns: recentRunsHydrated.map(decorate), budgetGuard, digestAvailable: Boolean(digestFn) });
          }
          // POST /api/orch/budget/reset — 重置预算熔断器（优先 resetBudgetGuard；旧 store 回退 resetCircuit）
          if (sub === '/budget/reset' && req.method === 'POST') {
            if (typeof orchStore.resetBudgetGuard === 'function') {
              try { orchStore.resetBudgetGuard(body.providerId || body.runId || ''); } catch (e) { return send(500, { ok: false, error: e.message }); }
              return send(200, { ok: true, budgetGuard: typeof orchStore.checkBudgetGuard === 'function' ? orchStore.checkBudgetGuard() : null });
            }
            if (typeof orchStore.resetCircuit === 'function') {
              try { orchStore.resetCircuit(body.providerId || ''); } catch (e) { return send(500, { ok: false, error: e.message }); }
              return send(200, { ok: true, fallback: 'resetCircuit', breakers: orchStore.getBreakerStates() });
            }
            return send(501, { ok: false, error: 'no budget/circuit reset method available on store' });
          }
          // POST /api/orch/verify-citations — 引用校验：verifyCitations(text || run.summary, cwd)
          // 支持两种调用形态：{ text }（纯文本校验，不依赖 run）或 { runId }（取 run.summary）
          if (sub === '/verify-citations' && req.method === 'POST') {
            const inlineText = String(body.text || '').trim();
            const runId = String(body.runId || '').trim();
            if (!inlineText && !runId) return send(400, { ok: false, error: 'text or runId required' });
            let run = null;
            if (!inlineText && runId) {
              run = typeof orchStore.getRun === 'function' ? orchStore.getRun(runId) : null;
              if (!run) return send(404, { ok: false, error: `run not found: ${runId}` });
            }
            const text = inlineText || String(run?.summary || '').trim();
            if (!text) return send(400, { ok: false, error: 'no text provided and run.summary is empty' });
            const cwd = String(body.cwd || run.cwd || spaDir);
            const citeMod = await safeImport('citation-verify.mjs');
            if (!citeMod || typeof citeMod.verifyCitations !== 'function') {
              return send(501, { ok: false, error: 'verifyCitations not available: module lib/citation-verify.mjs 加载失败（动态加载失败已兼容）' });
            }
            let result;
            try { result = await citeMod.verifyCitations(text, cwd); }
            catch (e) { result = { ok: false, error: e.message }; }
            return send(200, { ok: true, runId, cwd, result });
          }
          // /api/orch/findings/* — 对抗捉虫防重登记板、文件软锁与交叉修验
          if (sub.startsWith('/findings/')) {
            const fbMod = await safeImport('findings-board.mjs');
            if (!fbMod || typeof fbMod.FindingsBoard !== 'function') {
              return send(501, { ok: false, error: 'findings-board.mjs not available' });
            }
            const fb = new fbMod.FindingsBoard();
            if (sub === '/findings/board' && req.method === 'GET') {
              const boardId = urlObj.searchParams.get('boardId') || 'default';
              return send(200, { ok: true, ...fb.getBoard({ boardId }) });
            }
            if (sub === '/findings/register' && req.method === 'POST') {
              const r = fb.registerFinding(body || {});
              return send(r.accepted ? 200 : (r.duplicate ? 409 : 400), { ok: !!r.accepted, ...r });
            }
            if (sub === '/findings/claim' && req.method === 'POST') {
              const r = fb.claimFiles(body || {});
              return send(r.ok ? 200 : 409, r);
            }
            if (sub === '/findings/release' && req.method === 'POST') {
              return send(200, fb.releaseFiles(body || {}));
            }
            if (sub === '/findings/fix' && req.method === 'POST') {
              const r = fb.markFixed(body || {});
              return send(r.ok ? 200 : 400, r);
            }
            if (sub === '/findings/verify' && req.method === 'POST') {
              const r = fb.verifyFix(body || {});
              return send(r.ok ? 200 : 400, r);
            }
            if (sub === '/findings/reset' && req.method === 'POST') {
              return send(200, fb.resetBoard(body || {}));
            }
          }
          if (sub === '/master-switch' && req.method === 'POST') {
            orchStore.setMasterEnabled(body.enabled !== false);
            return send(200, { ok: true, masterEnabled: orchStore.isMasterEnabled() });
          }
          if (sub === '/provider' && req.method === 'POST') {
            const p = orchStore.upsertProvider(body);
            return send(200, { ok: true, provider: orchStore.getSanitizedProvider(p) });
          }
          if (sub === '/provider/toggle' && req.method === 'POST') {
            const p = orchStore.toggleProvider(body.id || body.providerId, body.enabled !== false);
            return send(200, { ok: true, provider: p ? orchStore.getSanitizedProvider(p) : null });
          }
          if (sub === '/provider/delete' && req.method === 'POST') {
            const pid = body.id || body.providerId;
            const removed = orchStore.deleteProvider(pid);
            let unmountedNative = 0;
            if (pid && body.alsoUnmountNative !== false) {
              try {
                const cfgOrbitLib = join(homeDir, '.gemini', 'config', 'plugins', 'azure-orbit', 'lib');
                const orbitLibDir = existsSync(cfgOrbitLib) ? cfgOrbitLib : join(spaDir, 'vendor', 'azure-orbit', 'lib');
                const orbitMod = await import(pathToFileURL(join(orbitLibDir, 'orbit-store.mjs')).href);
                const oStore = new orbitMod.OrbitStore();
                const raw = oStore.readCustomModelsRaw();
                const arr = Array.isArray(raw?.models) ? raw.models : [];
                const kept = arr.filter(m => String(m?._orbitProviderId || '') !== String(pid));
                unmountedNative = arr.length - kept.length;
                if (unmountedNative > 0) {
                  writeFileSync(oStore.customModelsPath, JSON.stringify({ ...raw, models: kept }, null, 2), 'utf8');
                  await oStore.refreshAntigravityModels().catch(() => {});
                }
                try { oStore.deleteProvider(pid); } catch {}
              } catch {}
            }
            return send(200, { ok: true, removed, unmountedNative });
          }
          if (sub === '/provider/models' && req.method === 'POST') {
            const llmMod = await import(pathToFileURL(join(orchDir, 'llm-client.mjs')).href);
            const fullProv = orchStore.getProviderWithSecret(body.id || body.providerId);
            if (!fullProv) return send(404, { error: 'Provider not found' });
            const models = await llmMod.fetchProviderModels(fullProv);
            if (Array.isArray(models) && models.length) {
              orchStore.upsertProvider({ ...fullProv, models });
            }
            return send(200, { ok: true, models: models || [] });
          }
          if (sub === '/provider/test' && req.method === 'POST') {
            if (!router) return send(503, { error: 'router not injected' });
            const r = await router.callTool('so_worker_test_provider', { provider: body.provider || body.id, ...(body.model ? { model: body.model } : {}) });
            const raw = r?.result?.content?.[0]?.text || '';
            let parsed = raw; try { parsed = JSON.parse(raw); } catch {}
            return send(200, { ok: true, result: parsed });
          }
          if (sub === '/provider/test-models' && req.method === 'POST') {
            if (!router) return send(503, { error: 'router not injected' });
            const pid = String(body.provider || body.id || body.providerId || '').trim();
            const fullProv = orchStore.getProviderWithSecret(pid);
            if (!fullProv) return send(404, { error: 'Provider not found: ' + pid });
            const models = Array.isArray(fullProv.models) && fullProv.models.length
              ? fullProv.models.map(m => typeof m === 'string' ? m : (m.id || m.model || m.name)).filter(Boolean)
              : (fullProv.defaultModel ? [fullProv.defaultModel] : []);
            const results = new Array(models.length);
            let cursor = 0;
            const concurrency = Math.min(4, Math.max(1, models.length));
            await Promise.all(Array.from({ length: concurrency }, async () => {
              while (cursor < models.length) {
                const idx = cursor++;
                const mid = models[idx];
                const t0 = Date.now();
                try {
                  const r = await Promise.race([
                    router.callTool('so_worker_test_provider', { provider: pid, model: mid }),
                    new Promise((_, rej) => setTimeout(() => rej(new Error('测试超时 (>9s)')), 9000))
                  ]);
                  const raw = r?.result?.content?.[0]?.text || '';
                  let parsed = {};
                  try { parsed = JSON.parse(raw); } catch {}
                  const ok = Boolean(r && r.ok !== false && parsed?.ok !== false && !parsed?.error);
                  results[idx] = {
                    model: mid,
                    ok,
                    latencyMs: parsed?.latencyMs || (Date.now() - t0),
                    error: ok ? '' : (parsed?.error || r?.error || raw || '连通失败')
                  };
                } catch (e) {
                  results[idx] = { model: mid, ok: false, latencyMs: Date.now() - t0, error: e?.message || '测试异常' };
                }
              }
            }));
            const passed = results.filter(x => x && x.ok).length;
            return send(200, { ok: passed > 0, providerId: pid, total: results.length, passed, failed: results.length - passed, results });
          }
          if (sub === '/routing/profile' && req.method === 'POST') {
            const cfg = orchStore.upsertRoutingProfile(body);
            return send(200, { ok: true, profiles: cfg.routing?.profiles || {} });
          }
          if (sub === '/routing/profile/delete' && req.method === 'POST') {
            const cfg = orchStore.deleteRoutingProfile(body.role || body.key);
            return send(200, { ok: true, profiles: cfg.routing?.profiles || {} });
          }
          if (sub === '/settings' && req.method === 'POST') {
            const cfg = orchStore.updateRoutingAndSettings(body);
            return send(200, { ok: true, config: cfg });
          }
          if (sub === '/reinforce' && req.method === 'POST') {
            const validModes = new Set(['off', 'smart', 'always', 'dual', 'invincible', 'supreme']);
            const mode = validModes.has(body.mode)
              ? body.mode
              : (body.enabled === false ? 'off' : 'smart');
            const cfg = orchStore.updateRoutingAndSettings({
              worker: { perTurnReinforce: mode !== 'off', reinforceMode: mode },
            });
            return send(200, {
              ok: true,
              perTurnReinforce: Boolean(cfg.worker?.perTurnReinforce),
              reinforceMode: cfg.worker?.reinforceMode || (cfg.worker?.perTurnReinforce === false ? 'off' : 'smart'),
            });
          }
          if (sub === '/run/abort' && req.method === 'POST') {
            const runId = String(body.runId || body.id || '').trim();
            if (!runId) return send(400, { error: 'runId required' });
            if (typeof orchStore.abortRun !== 'function') return send(501, { error: 'abortRun not supported by installed store' });
            const result = orchStore.abortRun(runId, { reason: body.reason });
            return send(200, { ok: true, ...result });
          }
          if (sub === '/run/rollback' && req.method === 'POST') {
            const runId = String(body.runId || body.id || '').trim();
            if (!runId) return send(400, { error: 'runId required' });
            const snapMod = await import(pathToFileURL(join(orchDir, 'guard-snapshot.mjs')).href);
            const result = snapMod.rollbackRunSnapshot(orchStore.dataDir, runId, { force: Boolean(body.force) });
            if (result && result.ok === false && result.code === 'ROLLBACK_CONFLICT') {
              return send(409, { ok: false, code: result.code, error: result.error, conflicts: result.conflicts, runId });
            }
            orchStore.updateRun(runId, { rolledBackAt: result.rolledBackAt });
            return send(200, { ok: true, result });
          }
          if (sub === '/routing' && req.method === 'POST') {
            const payload = {
              ...(body.routing && typeof body.routing === 'object' ? { routing: body.routing } : {}),
              ...(body.circuitBreaker && typeof body.circuitBreaker === 'object' ? { circuitBreaker: body.circuitBreaker } : {}),
              ...(body.worker && typeof body.worker === 'object' ? { worker: body.worker } : {}),
            };
            const cfg = orchStore.updateRoutingAndSettings(payload);
            return send(200, { ok: true, config: cfg });
          }
          if (sub === '/provider/pricing' && req.method === 'POST') {
            const pid = body.id || body.providerId;
            if (!pid) return send(400, { error: 'id required' });
            if (typeof orchStore.updateProviderPricing !== 'function') return send(501, { error: 'updateProviderPricing not supported by installed store' });
            const provider = orchStore.updateProviderPricing(pid, body.pricing || body);
            return send(200, { ok: true, provider });
          }
          if (sub === '/run' && req.method === 'GET') {
            const qUrl = new URL(url, 'http://127.0.0.1');
            const id = qUrl.searchParams.get('id') || '';
            if (!id) return send(400, { error: 'id required' });
            const run = orchStore.getRun(id) || (typeof orchStore.getProgressRunDetail === 'function' ? orchStore.getProgressRunDetail(id) : null);
            if (!run) return send(404, { error: 'Run not found' });
            return send(200, { ok: true, run });
          }
          if (sub === '/breaker/reset' && req.method === 'POST') {
            if (body.all) {
              for (const pid of Object.keys(orchStore.getBreakerStates() || {})) orchStore.resetCircuit(pid);
            } else {
              orchStore.resetCircuit(body.id || body.providerId);
            }
            return send(200, { ok: true, breakers: orchStore.getBreakerStates() });
          }
          if (sub === '/playground' && req.method === 'POST') {
            const llmMod = await import(pathToFileURL(join(orchDir, 'llm-client.mjs')).href);
            let effortMod = null;
            try { effortMod = await import(pathToFileURL(join(orchDir, 'reasoning-effort.mjs')).href); } catch {}
            let targetProv = body.provider || body.providerId || '';
            let targetModel = body.model || '';
            let profileEffort = '';
            if (body.profile) {
              const cfg = orchStore.getPublicConfig();
              const prof = cfg?.routing?.profiles?.[String(body.profile).trim()];
              if (prof) {
                if (!targetProv && prof.provider && prof.provider !== 'auto') targetProv = prof.provider;
                if (!targetModel && prof.model && prof.model !== 'default') targetModel = prof.model;
                profileEffort = prof.reasoningEffort || '';
              }
            }
            const fullProv = orchStore.getProviderWithSecret(targetProv || 'local-gateway');
            if (!fullProv) return send(404, { error: 'Provider not found' });
            const resolvedModel = targetModel || fullProv.defaultModel;
            const effectiveEffort = effortMod
              ? effortMod.resolveEffectiveReasoningEffort({ overrideEffort: body.reasoningEffort, profileEffort, provider: fullProv, model: resolvedModel })
              : (body.reasoningEffort || profileEffort || fullProv.defaultReasoningEffort || '');
            const t0 = Date.now();
            const messages = [];
            if (body.system) messages.push({ role: 'system', content: String(body.system) });
            messages.push({ role: 'user', content: String(body.prompt || body.userPrompt || '') });
            const res = await llmMod.callSingleProvider({
              provider: fullProv,
              model: resolvedModel,
              messages,
              temperature: Number(body.temperature ?? 0.3),
              maxTokens: Number(body.maxTokens ?? 1500),
              reasoningEffort: effectiveEffort,
            });
            return send(200, { ok: true, durationMs: Date.now() - t0, effectiveReasoningEffort: res?.reasoningEffort || effectiveEffort || '', ...res });
          }
          if (sub === '/runs/clear' && req.method === 'POST') {
            orchStore.archiveAllRuns();
            return send(200, { ok: true });
          }
          if (sub === '/runs/archive' && req.method === 'POST') {
            orchStore.archiveRuns(body.ids || []);
            return send(200, { ok: true });
          }
          if (sub === '/runs/unarchive' && req.method === 'POST') {
            orchStore.unarchiveRuns(body.ids || []);
            return send(200, { ok: true });
          }
          if (sub === '/runs/delete' && req.method === 'POST') {
            orchStore.deleteRuns(body.ids || []);
            return send(200, { ok: true });
          }
          if (sub === '/runs/clear-archived' && req.method === 'POST') {
            orchStore.clearArchivedRuns();
            return send(200, { ok: true });
          }
          return send(404, { error: `unknown orch endpoint: ${sub}` });
        } catch (e) {
          return send(500, { error: `orch store error: ${e.message}` });
        }
      }
      // ===== 反重力原生模型列表 (azure-orbit OrbitStore) 直连融合接口：无需 18796 独立运行 =====
      if (path === '/api/orbit' || path.startsWith('/api/orbit/')) {
        const sub = path.slice('/api/orbit'.length) || '/state';
        try {
          const { pathToFileURL } = await import('node:url');
          const homeDir = process.env.USERPROFILE || process.env.HOME || '.';
          const cfgOrbitRoot = join(homeDir, '.gemini', 'config', 'plugins', 'azure-orbit');
          const orbitPluginRoot = existsSync(cfgOrbitRoot) ? cfgOrbitRoot : join(spaDir, 'vendor', 'azure-orbit');
          const orbitMod = await import(pathToFileURL(join(orbitPluginRoot, 'lib', 'orbit-store.mjs')).href);
          const store = new orbitMod.OrbitStore();
          const body = (req.method !== 'GET' && req.method !== 'HEAD') ? await readBody(req).catch(() => ({})) : {};
          const buildState = () => ({
            ok: true,
            nativeModels: store.listNativeModels(),
            providers: store.listProviders(),
            presets: orbitMod.ORBIT_PRESETS,
            patchStatus: store.getPatchStatus(),
            customModelsPath: store.customModelsPath,
          });
          if (sub === '/state' && req.method === 'GET') {
            return send(200, buildState());
          }
          if (sub === '/patch/status' && req.method === 'GET') {
            return send(200, { ok: true, ...store.getPatchStatus() });
          }
          if (sub === '/patch/generate-bat' && req.method === 'POST') {
            const result = store.createDesktopPatchBat({
              resourcesDir: body.resourcesDir || '',
              action: body.action || 'install',
              pluginRoot: orbitPluginRoot,
            });
            return send(200, { ok: true, ...result, path: result.batPath || result.path, result, state: buildState() });
          }
          if (sub === '/sync-orchestrator' && req.method === 'POST') {
            if (body.removeDemos !== false) store.cleanDemoModels();
            const result = await store.importFromOrchestrator(body.alsoMountModels !== false);
            const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
            return send(200, { ok: true, result, refresh, state: buildState() });
          }
          if (sub === '/native/prune-orphans' && req.method === 'POST') {
            const orchCfgPath = join(homeDir, '.gemini', 'external-orchestrator', 'config.json');
            const activeIds = new Set();
            try {
              const oc = JSON.parse(readFileSync(orchCfgPath, 'utf8'));
              for (const p of (oc.providers || [])) {
                if (p?.id && p.enabled !== false) activeIds.add(String(p.id));
              }
            } catch {}
            const removedOrbitProvs = [];
            for (const p of store.listProviders()) {
              if (p?.id && !activeIds.has(String(p.id))) {
                try { store.deleteProvider(p.id); removedOrbitProvs.push(p.id); } catch {}
              }
            }
            const raw = store.readCustomModelsRaw();
            const arr = Array.isArray(raw?.models) ? raw.models : [];
            const removedProviders = new Set(removedOrbitProvs);
            const kept = arr.filter(m => {
              const pid = String(m?._orbitProviderId || '').trim();
              if (pid && !activeIds.has(pid)) {
                removedProviders.add(pid);
                return false;
              }
              return true;
            });
            const removed = arr.length - kept.length;
            if (removed > 0) {
              writeFileSync(store.customModelsPath, JSON.stringify({ ...raw, models: kept }, null, 2), 'utf8');
            }
            const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
            return send(200, { ok: true, removed, remaining: kept.length, removedProviders: [...removedProviders], refresh, state: buildState() });
          }
          if (sub === '/native/mount' && req.method === 'POST') {
            if (Array.isArray(body.modelNames)) {
              const result = await store.mountBatchModels({ providerId: body.providerId, modelNames: body.modelNames, removeDemos: Boolean(body.removeDemos) });
              const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
              return send(200, { ok: true, result, refresh, state: buildState() });
            }
            const model = store.mountModelToNativeMenu(body);
            const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
            return send(200, { ok: true, model, refresh, state: buildState() });
          }
          if (sub === '/native/update' && req.method === 'POST') {
            const model = store.updateNativeModel(body.name || body.oldName, body);
            const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
            return send(200, { ok: true, model, refresh, state: buildState() });
          }
          if (sub === '/native/unmount' && req.method === 'POST') {
            store.unmountNativeModel(body.name);
            const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
            return send(200, { ok: true, refresh, state: buildState() });
          }
          if (sub === '/native/probe' && req.method === 'POST') {
            const { probeModelEndpoint } = await import(pathToFileURL(join(orbitPluginRoot, 'lib', 'probe-client.mjs')).href);
            const modelName = String(body.name || '').trim();
            const baseModelName = orbitMod.stripEffortFromName(modelName);
            const rawModels = store.readCustomModelsRaw()?.models || [];
            const target = rawModels.find(m => m.name === modelName) || (baseModelName ? rawModels.find(m => orbitMod.stripEffortFromName(m.name) === baseModelName) : null) || body.modelConfig;
            if (!target) return send(404, { ok: false, error: `未找到待探活模型: ${modelName}` });
            const effectiveTarget = { ...target };
            const isEncryptedKey = Boolean(effectiveTarget.encrypted) || /^(enc:|local-gcm:)/.test(String(effectiveTarget.apiKey || ''));
            if (isEncryptedKey || !String(effectiveTarget.apiKey || '').trim()) {
              let providerId = String(effectiveTarget._orbitProviderId || '').trim();
              if (!providerId) {
                const mPrefix = /^models\/([^/]+)\//.exec(String(effectiveTarget.name || modelName));
                if (mPrefix) providerId = mPrefix[1];
              }
              const prov = providerId ? store.getProviderWithSecret(providerId) : null;
              if (prov?.apiKey && String(prov.apiKey).trim()) {
                effectiveTarget.apiKey = String(prov.apiKey).trim();
                effectiveTarget.encrypted = false;
              }
            }
            const probeRes = await probeModelEndpoint(effectiveTarget, { timeoutMs: body.timeoutMs });
            return send(200, probeRes);
          }
          if (sub === '/native/clean-demos' && req.method === 'POST') {
            const result = store.cleanDemoModels();
            const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
            return send(200, { ok: true, ...(typeof result === 'object' ? result : {}), result, refresh, state: buildState() });
          }
          if (sub === '/native/refresh' && req.method === 'POST') {
            const refresh = await store.refreshAntigravityModels();
            return send(200, { ok: true, refresh, state: buildState() });
          }
          if (sub === '/open-custom-models' && req.method === 'POST') {
            const target = store.customModelsPath;
            if (process.platform === 'win32' && existsSync(target)) {
              const { spawn } = await import('node:child_process');
              spawn('explorer.exe', [`/select,${target}`], { detached: true, stdio: 'ignore' }).unref();
            }
            return send(200, { ok: true, path: target });
          }
          return send(404, { error: `unknown orbit endpoint: ${sub}` });
        } catch (e) {
          return send(500, { error: `orbit store error: ${e.message}` });
        }
      }
      // ===== Route C 收口：专家工作台（agency）HTTP 面全线透传 =====
      // 把上游 agy-agency-agents studio 的 /api/* 治理面直接透传给思图，于是
      // 442 专家的 测评/启停/编辑删除/渠道管理/绑定模型/置顶/推荐/tool-need 一次性全部可用；
      // 且上游每新增一个路由，思图自动拥有（无需再改这里）。
      // 上游地址默认 18799（其内置 allowNoToken 桥），可用 STITUO_AGENCY_BASE 覆盖。
      const AGENCY_PREFIXES = ['/api/experts', '/api/pins', '/api/pin', '/api/providers', '/api/teams', '/api/recommend', '/api/summon', '/api/theme', '/api/tool-need'];
      let agencySub = null;
      if (AGENCY_PREFIXES.some((p) => path === p || path.startsWith(p + '/'))) {
        agencySub = path; // 原样转发到上游同名路径
      } else if (path === '/api/agency' || path.startsWith('/api/agency/')) {
        agencySub = path.slice('/api/agency'.length) || '/api/health'; // 通用逃生口：/api/agency/<x> -> /api/<x>
      }
      // 内嵌面板前的上游可达性探测（同源，给前端问）
      if (path === '/api/agency-status') {
        try {
          const r = await fetch(AGENCY_BASE + '/api/health', { headers: { accept: 'application/json' } });
          const j = await r.json().catch(() => ({}));
          return send(200, { reachable: r.ok, base: AGENCY_BASE, health: j });
        } catch (e) {
          return send(200, { reachable: false, base: AGENCY_BASE, error: e.message });
        }
      }
      // GET /api/agency/eval-index — 返回本地 vendor/agy-agency-agents/assets/eval-index.json 的 442 位哈基米行为纪律测评分数
      if (path === '/api/agency/eval-index') {
        if (req.method !== 'GET') return send(405, { error: 'method not allowed' });
        const evalFile = join(spaDir, 'vendor', 'agy-agency-agents', 'assets', 'eval-index.json');
        if (!existsSync(evalFile)) return send(200, { ok: true, entries: {} });
        try {
          const data = JSON.parse(readFileSync(evalFile, 'utf8'));
          return send(200, { ok: true, entries: data.entries || {} });
        } catch (e) {
          return send(500, { ok: false, error: e.message, entries: {} });
        }
      }
      if (agencySub) {
        const qs = url.includes('?') ? url.slice(url.indexOf('?')) : '';
        try {
          const init = { method: req.method, headers: { accept: 'application/json', origin: AGENCY_BASE } };
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            const body = await readBody(req).catch(() => ({}));
            init.headers['Content-Type'] = 'application/json';
            init.body = JSON.stringify(body || {});
          }
          const r = await fetch(AGENCY_BASE + agencySub + qs, init);
          const text = await r.text();
          let data; try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
          return send(r.status, data);
        } catch (e) {
          return send(502, { error: `agency studio unreachable at ${AGENCY_BASE}: ${e.message}`, hint: '启动 agy-agency-agents 的 studio sidecar（node sidecars/studio/server.mjs）后重试' });
        }
      }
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
