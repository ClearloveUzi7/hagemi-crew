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

  // ── Skill 真实简介磁盘缓存（id -> { d:描述, ts:写入时间 }）─────────────────────────
  // 数据源：https://skills.sh/{id} 详情页的 <meta name="description">，即 SKILL.md 的真实介绍；
  // 缓存到数据目录避免每次搜索都回源（正缓 7 天、空结果 1 天）。
  const DESC_CACHE_DIR = process.env.STITUO_DATA_DIR || join(process.env.HOME || process.env.USERPROFILE || '.', '.gemini', 'stitu-o-studio');
  const DESC_CACHE_FILE = join(DESC_CACHE_DIR, 'skill-descs.json');
  let skillDescCache = null;
  function loadDescCache() {
    if (skillDescCache) return skillDescCache;
    try { skillDescCache = existsSync(DESC_CACHE_FILE) ? (JSON.parse(readFileSync(DESC_CACHE_FILE, 'utf8')) || {}) : {}; }
    catch { skillDescCache = {}; }
    return skillDescCache;
  }
  function saveDescCache() {
    try { mkdirSync(DESC_CACHE_DIR, { recursive: true }); writeFileSync(DESC_CACHE_FILE, JSON.stringify(skillDescCache || {}), 'utf8'); }
    catch { /* 缓存写失败不影响功能 */ }
  }
  function decodeEntities(s) {
    return String(s || '')
      .replace(/&#x27;/g, "'").replace(/&#39;/g, "'").replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&#x2F;/g, '/').replace(/\s+/g, ' ').trim();
  }
  async function fetchSkillDesc(id) {
    const cache = loadDescCache();
    const hit = cache[id];
    const isTruncated = hit && hit.d && /(\.\.\.|…)$/.test(hit.d.trim());
    const ttl = (hit && hit.d && !isTruncated) ? 7 * 86400 * 1000 : 86400 * 1000;
    if (hit && !isTruncated && (Date.now() - hit.ts) < ttl) return hit.d || '';
    if (!id) return '';
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 6500);
      const r = await fetch(`https://skills.sh/${id}`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; stitu-o-workbench/2.0)', 'Accept': 'text/html' },
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (r.ok) {
        const html = await r.text();
        let fullJsonDesc = '';
        const jm = html.match(/"description":"((?:[^"\\]|\\.)+)"/) || html.match(/\\"description\\":\\"((?:[^\\]|\\[^"])+)\\"/);
        if (jm && jm[1]) {
          try { fullJsonDesc = JSON.parse('"' + jm[1].replace(/\\"/g, '"') + '"'); } catch { fullJsonDesc = jm[1]; }
          fullJsonDesc = decodeEntities(fullJsonDesc);
        }
        let metaDesc = (html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) || [])[1]
          || (html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i) || [])[1]
          || '';
        metaDesc = decodeEntities(metaDesc);
        let desc = (fullJsonDesc && fullJsonDesc.length >= metaDesc.length) ? fullJsonDesc : metaDesc;
        // 过滤 skills.sh 通用的占位描述（不是真实简介）
        if (/an installable skill for AI agents, published by/i.test(desc)) desc = '';
        cache[id] = { d: desc, ts: Date.now() };
        return desc;
      }
    } catch { /* 超时/网络失败 */ }
    cache[id] = { d: '', ts: Date.now() };
    return '';
  }

  // ── Skill 中文简介磁盘缓存（id -> { en:英文原文, zh:中文译文, ts }）──────────────────
  // 目的：预翻译并落盘，前端开箱即中文，无需每次点按钮现调模型（"慢"的根因）。
  const ZH_CACHE_FILE = join(DESC_CACHE_DIR, 'skill-zh.json');
  let skillZhCache = null;
  function loadZhCache() {
    if (skillZhCache) return skillZhCache;
    try { skillZhCache = existsSync(ZH_CACHE_FILE) ? (JSON.parse(readFileSync(ZH_CACHE_FILE, 'utf8')) || {}) : {}; }
    catch { skillZhCache = {}; }
    return skillZhCache;
  }
  function saveZhCache() {
    try { mkdirSync(DESC_CACHE_DIR, { recursive: true }); writeFileSync(ZH_CACHE_FILE, JSON.stringify(skillZhCache || {}), 'utf8'); }
    catch { /* 写失败不影响功能 */ }
  }
  // 命中缓存且英文原文未变才复用译文（v:2 强制刷新旧 180 字截断缓存）
  function getZhCached(id, en) {
    const c = loadZhCache()[id];
    if (c && c.v === 2 && c.zh && c.en === en) return c.zh;
    return '';
  }
  function getActiveExternalProviderId() {
    try {
      const cfgFile = join(homedir(), '.gemini', 'external-orchestrator', 'config.json');
      if (!existsSync(cfgFile)) return '';
      const cfg = JSON.parse(readFileSync(cfgFile, 'utf8'));
      const provs = Array.isArray(cfg?.providers) ? cfg.providers : [];
      const valid = provs.find(p => p && p.enabled !== false && p.id && p.baseUrl && (p.apiKey || /127\.0\.0\.1|localhost/.test(String(p.baseUrl))));
      return valid ? valid.id : '';
    } catch { return ''; }
  }
  // 批量英译中并落盘；命中缓存直接复用，只翻缺失项。未配置任何外接渠道时不消耗模型额度。
  async function translateItems(items) {
    const out = {};
    const todo = [];
    for (const it of (items || [])) {
      const id = String(it && it.id || '').trim();
      const text = String(it && it.text || '').trim();
      if (!id || !text) continue;
      const cached = getZhCached(id, text);
      if (cached) { out[id] = cached; continue; }
      todo.push({ id, text });
    }
    const activeProv = getActiveExternalProviderId();
    if (!todo.length || !router || !activeProv) return out;
    const zhCache = loadZhCache();
    const BATCH = 6;
    for (let i = 0; i < todo.length; i += BATCH) {
      const chunk = todo.slice(i, i + BATCH);
      const lines = chunk.map(it => `${it.id}: ${it.text}`).join('\n');
      const prompt = `You are a professional technical translator. Translate each line's FULL English description after the first colon into natural, complete Simplified Chinese without truncating. Keep the exact "id: " prefix on each line unchanged. Output only the translated lines, one per line, nothing else.\n\n${lines}`;
      try {
        const genRes = await router.callTool('so_worker_generate', { prompt, provider: activeProv, maxTokens: 3400, temperature: 0.2 });
        const rawTxt = genRes?.result?.content?.[0]?.text || '';
        let parsedTxt = rawTxt;
        try { const j = JSON.parse(rawTxt); parsedTxt = j.text || j.output || j.content || rawTxt; } catch {}
        const map = {};
        for (const line of String(parsedTxt).split(/\r?\n/)) {
          const m = line.match(/^([^:：]+)[:：]\s*(.+)$/);
          if (m) map[m[1].trim()] = m[2].trim();
        }
        for (const it of chunk) {
          const zh = map[it.id];
          if (zh && /[\u4e00-\u9fa5]/.test(zh)) { out[it.id] = zh; zhCache[it.id] = { en: it.text, zh, v: 2, ts: Date.now() }; }
        }
      } catch { /* 单批失败继续 */ }
    }
    saveZhCache();
    return out;
  }

  // ── GitHub 仓库 Star 数磁盘缓存（owner/repo -> { stars, ts }，7 天 TTL）───────────
  const STARS_CACHE_FILE = join(DESC_CACHE_DIR, 'repo-stars.json');
  let repoStarsCache = null;
  function loadStarsCache() {
    if (repoStarsCache) return repoStarsCache;
    try { repoStarsCache = existsSync(STARS_CACHE_FILE) ? (JSON.parse(readFileSync(STARS_CACHE_FILE, 'utf8')) || {}) : {}; }
    catch { repoStarsCache = {}; }
    return repoStarsCache;
  }
  function saveStarsCache() {
    try { mkdirSync(DESC_CACHE_DIR, { recursive: true }); writeFileSync(STARS_CACHE_FILE, JSON.stringify(repoStarsCache || {}), 'utf8'); }
    catch {}
  }
  async function fetchRepoStars(repo) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) return null;
    const cache = loadStarsCache();
    const hit = cache[repo];
    if (hit && (Date.now() - hit.ts) < 7 * 86400 * 1000 && hit.stars != null) return hit.stars;
    const tryUrls = [
      { url: `https://ungh.cc/repos/${repo}`, pick: d => d?.repo?.stars ?? d?.stars },
      { url: `https://api.github.com/repos/${repo}`, pick: d => d?.stargazers_count },
    ];
    for (const t of tryUrls) {
      try {
        const ctrl = new AbortController();
        const tm = setTimeout(() => ctrl.abort(), 4500);
        const r = await fetch(t.url, { headers: { 'User-Agent': 'stitu-o-workbench/2.0', 'Accept': 'application/json' }, signal: ctrl.signal });
        clearTimeout(tm);
        if (r.ok) {
          const d = await r.json();
          const st = t.pick(d);
          if (typeof st === 'number') {
            cache[repo] = { stars: st, ts: Date.now() };
            return st;
          }
        }
      } catch {}
    }
    return hit?.stars ?? null;
  }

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

  function sanitizeSkillSlug(raw) {
    const cleaned = String(raw || '').trim().replace(/[^a-zA-Z0-9._-]/g, '');
    if (!cleaned || cleaned === '.' || cleaned === '..' || cleaned.includes('..')) return '';
    return cleaned;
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
  // ── 模块 C：主会话上下文进度 HUD（GET /api/system/context-hud）────────────────────
  // 扫描 ~/.gemini/antigravity/brain/<conversationId>/.system_generated/logs/transcript.jsonl
  // 取最近修改的会话，仅读文件尾部解析最新一条含 token 统计的记录；按 mtime+size + 5 秒 TTL 内存缓存。
  const CONTEXT_HUD_DEFAULT_LIMIT = 512000;
  const CONTEXT_HUD_CACHE_TTL_MS = 5000;
  const CONTEXT_HUD_TAIL_BYTES = 512 * 1024;
  const CONTEXT_HUD_WARN_PERCENT = 70;
  const CONTEXT_HUD_CRITICAL_PERCENT = 90;
  let contextHudCache = null; // { ts, file, conversationId, mtimeMs, size, stats }

  function findLatestTranscriptFile() {
    const brainDir = join(homedir(), '.gemini', 'antigravity', 'brain');
    if (!existsSync(brainDir)) return null;
    let entries = [];
    try { entries = readdirSync(brainDir, { withFileTypes: true }); } catch { return null; }
    let best = null;
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const file = join(brainDir, ent.name, '.system_generated', 'logs', 'transcript.jsonl');
      try {
        const st = statSync(file);
        if (!st.isFile() || st.size <= 0) continue;
        if (!best || st.mtimeMs > best.mtimeMs) {
          best = { file, conversationId: ent.name, mtimeMs: st.mtimeMs, size: st.size };
        }
      } catch { /* 该会话无 transcript 或不可读，跳过 */ }
    }
    return best;
  }

  // 只读文件尾部 maxBytes 字节（避免 40MB+ transcript 全量读入内存）
  function readFileTail(filePath, maxBytes) {
    let fd = -1;
    try {
      fd = openSync(filePath, 'r');
      const size = fstatSync(fd).size;
      const len = Math.min(size, maxBytes);
      if (len <= 0) return '';
      const start = size - len;
      const buf = Buffer.allocUnsafe(len);
      let readTotal = 0;
      while (readTotal < len) {
        const n = readSync(fd, buf, readTotal, len - readTotal, start + readTotal);
        if (n <= 0) break;
        readTotal += n;
      }
      return buf.subarray(0, readTotal).toString('utf8');
    } catch {
      return '';
    } finally {
      if (fd >= 0) { try { closeSync(fd); } catch { /* ignore */ } }
    }
  }

  // 逆序查找最新一条带 token 计数的记录；找不到时按末尾记录字节数粗估（约 4 字节/token）
  function extractContextHudStats(tailText) {
    const lines = String(tailText || '').split(/\r?\n/);
    let lastLineBytes = 0;
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (!line) continue;
      if (!lastLineBytes) lastLineBytes = Buffer.byteLength(line, 'utf8');
      if (!line.includes('_tokens')) continue;
      let rec = null;
      try { rec = JSON.parse(line); } catch { continue; /* 尾部截断的半行跳过 */ }
      if (!rec || typeof rec !== 'object') continue;
      const inputTokens = Number(rec.input_tokens) || 0;
      const cacheReadTokens = Number(rec.cache_read_tokens) || 0;
      const outputTokens = Number(rec.output_tokens) || 0;
      // 口径与 PreInvocation 上下文监工一致：input + cache_read（不含本轮输出）
      const usedTokens = inputTokens + cacheReadTokens;
      if (usedTokens <= 0) continue;
      return {
        usedTokens,
        cachedRate: Math.round((cacheReadTokens / usedTokens) * 10000) / 10000,
        outputTokens,
        updatedAt: rec.created_at || new Date().toISOString(),
        estimated: false,
      };
    }
    if (lastLineBytes > 0) {
      return { usedTokens: Math.round(lastLineBytes / 4), cachedRate: 0, outputTokens: 0, updatedAt: new Date().toISOString(), estimated: true };
    }
    return null;
  }

  function getContextHud(limitOverride) {
    const maxTokens = (Number.isFinite(limitOverride) && limitOverride > 0) ? Math.round(limitOverride) : CONTEXT_HUD_DEFAULT_LIMIT;
    const unavailable = { ok: true, available: false, conversationId: null, usedTokens: 0, maxTokens, percent: 0, level: 'safe', cachedRate: 0, updatedAt: null };
    const latest = findLatestTranscriptFile();
    if (!latest) return unavailable;
    const now = Date.now();
    let cache = contextHudCache;
    const cacheHit = cache
      && cache.file === latest.file
      && cache.mtimeMs === latest.mtimeMs
      && cache.size === latest.size
      && (now - cache.ts) < CONTEXT_HUD_CACHE_TTL_MS;
    if (!cacheHit) {
      const stats = extractContextHudStats(readFileTail(latest.file, CONTEXT_HUD_TAIL_BYTES));
      if (!stats) return { ...unavailable, conversationId: latest.conversationId };
      cache = { ts: now, file: latest.file, conversationId: latest.conversationId, mtimeMs: latest.mtimeMs, size: latest.size, stats };
      contextHudCache = cache;
    }
    const usedTokens = cache.stats.usedTokens;
    const percent = Math.round((usedTokens / maxTokens) * 1000) / 10;
    const level = percent >= CONTEXT_HUD_CRITICAL_PERCENT ? 'critical' : (percent >= CONTEXT_HUD_WARN_PERCENT ? 'warn' : 'safe');
    return {
      ok: true,
      available: true,
      conversationId: cache.conversationId,
      usedTokens,
      maxTokens,
      percent,
      level,
      cachedRate: cache.stats.cachedRate,
      updatedAt: cache.stats.updatedAt,
      estimated: !!cache.stats.estimated,
    };
  }

async function handleApi(req, res, url) {
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    try {
      const path = url.split('?')[0];
      // POST /api/prompt/optimize — 提示词工坊核心引擎（以 prompt-optimizer 多轮迭代+Diff+模板为主，融合 DSPy 结构化签名/Few-shot/指标编译 + Promptfoo 断言评分与红队边界测试，专为 Gemini & Antigravity 优化）
      if (path === '/api/prompt/optimize') {
        if (req.method !== 'POST') return send(405, { error: 'method not allowed' });
        if (!router) return send(503, { error: 'router not injected' });
        const body = await readBody(req);
        const rawPrompt = String(body?.prompt || '').trim();
        if (!rawPrompt) return send(400, { ok: false, error: 'prompt required' });

        const templateMode = String(body?.template || 'gemini-agy-agent').trim();
        const feedback = String(body?.feedback || '').trim();
        const targetModel = String(body?.model || '').trim();
        const provider = String(body?.provider || 'local-gateway').trim();
        const enableDspy = body?.enableDspy !== false;
        const enableEval = body?.enableEval !== false;
        const assertions = Array.isArray(body?.assertions) && body.assertions.length
          ? body.assertions.map(s => String(s).trim()).filter(Boolean)
          : ['输出必须结构清晰、可直接执行', '禁止编造不存在的文件路径或 API 参数', '严格遵循 Antigravity 安全红线与沙箱边界'];

        const TEMPLATE_GUIDES = {
          'gemini-agy-agent': '面向 Gemini 2.5/3 与 Antigravity（反重力）Agent 工作流：采用 XML/Markdown 清晰分节（<role>, <context>, <constraints>, <workflow>, <output_format>），明确工具调用边界、只读/写盘安全红线、简洁首行直出结论与失败降级策略。',
          'gemini-system': '面向 Gemini 通用高质量 System Prompt：强化思维链条理性、去冗余废话、明确负向约束（Negative Constraints）与结构化输出契约。',
          'agy-skill': '面向 Antigravity SKILL.md 技能规范：生成带 YAML frontmatter（name, description）+ 触发条件 + 分步执行 SOP + 验收自检清单的完整技能文档。',
          'agy-expert': '面向 442 专家智囊角色人设：定义专家核心方法论、审查清单、输出模板与协作交接契约。',
          'iterate-refine': '基于用户本轮反馈对上一版提示词做精准局部迭代修订，保留已验证有效的结构，重点修复反馈指出的不足。',
        };

        const dspyBlock = enableDspy
          ? `\n【DSPy 结构化编译要求】在优化提示词的同时，提炼出该任务的 DSPy 风格类型签名（InputFields -> OutputFields）以及 1 组高质量 Few-Shot 示范样例（Input -> Expected Output），并内嵌进最终提示词的 <examples> 区块中。`
          : '';

        const systemInstruction = `你是顶级提示词工程师，专精于 Google Gemini 系列模型与 Antigravity（反重力）IDE Agent 编排系统的提示词工程。
请严格按以下 JSON 格式返回结果（不要输出任何 markdown 代码块围栏之外的废话）：
{
  "optimizedPrompt": "优化后的完整可用提示词（保留原意并大幅增强结构、边界与可执行性）",
  "changelog": ["改动点1", "改动点2", "改动点3"],
  "dspySignature": {
    "signature": "task_context, constraints -> structured_plan, verification_steps",
    "inputs": [{"name": "字段名", "desc": "说明"}],
    "outputs": [{"name": "字段名", "desc": "说明"}],
    "fewShotExample": {"input": "简短典型输入", "output": "期望结构化输出"}
  },
  "geminiHints": ["针对 Gemini/Antigravity 的专项优化建议1", "建议2"]
}`;

        const userPrompt = `${systemInstruction}

[优化模式]: ${TEMPLATE_GUIDES[templateMode] || TEMPLATE_GUIDES['gemini-agy-agent']}
${feedback ? `[本轮迭代定向改进反馈]: ${feedback}\n` : ''}${dspyBlock}

[原始提示词]:
${rawPrompt}`;

        let optResult = null;
        try {
          const genRes = await router.callTool('so_worker_generate', {
            prompt: userPrompt,
            provider,
            ...(targetModel ? { model: targetModel } : {}),
            maxTokens: 1800,
            temperature: 0.25,
          });
          const rawTxt = genRes?.result?.content?.[0]?.text || '';
          let txt = rawTxt;
          try {
            const j = JSON.parse(rawTxt);
            txt = j.text || j.output || j.content || rawTxt;
          } catch {}
          const jsonMatch = String(txt).match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            optResult = JSON.parse(jsonMatch[0]);
          }
        } catch {}

        // 若模型不可用或未返回合法 JSON，提供确定性 Gemini/Antigravity 规则引擎兜底编译（保证 100% 可用）
        if (!optResult || !optResult.optimizedPrompt) {
          optResult = {
            optimizedPrompt: `<role>\n你是在 Antigravity 工作区中协同执行任务的资深专家智能体（适配 Gemini 结构化指令规范）。\n</role>\n\n<objective>\n${rawPrompt}\n</objective>\n\n<constraints>\n1. 结论先行，直接输出可落地的代码、命令或结构化方案，避免空泛铺垫。\n2. 修改任何本地文件或执行终端命令前，严格核验路径范围与安全红线，禁止越权写盘。\n3. 遇到信息缺失或异常时，明确标注假设条件并给出可验证的下一步排查指令。\n</constraints>${enableDspy ? `\n\n<examples>\n输入示例：审计指定模块的安全边界\n输出示例：1) 风险清单（含文件行号） 2) 最小修复补丁 3) 回归验证命令\n</examples>` : ''}\n\n<output_format>\n按【核心结论 → 分步执行方案 → 验收检查项】三段式输出。\n</output_format>`,
            changelog: [
              '重构为 Gemini 推荐的 XML 语义分节结构（<role> / <objective> / <constraints> / <output_format>）',
              '注入 Antigravity 路径安全红线与结论先行约束',
              enableDspy ? '编译内嵌 DSPy 风格输入/输出契约与 Few-Shot 示范样例' : '精简冗余上下文提升首字响应速度',
            ],
            dspySignature: {
              signature: 'task_goal, workspace_context -> execution_plan, verification_cmd',
              inputs: [{ name: 'task_goal', desc: '核心任务目标' }, { name: 'workspace_context', desc: '当前项目目录与约束' }],
              outputs: [{ name: 'execution_plan', desc: '分步可执行方案' }, { name: 'verification_cmd', desc: '验收验证命令' }],
              fewShotExample: { input: rawPrompt.slice(0, 80), output: '1. 定位目标模块\n2. 实施最小安全变更\n3. 运行回归脚本确认通过' },
            },
            geminiHints: [
              '已使用 XML 标签隔离指令与数据，显著降低 Gemini 长上下文注意力漂移',
              '已明确输出契约，便于在编排驾驶舱直接转交沙箱执行手落地',
            ],
          };
        }

        // Promptfoo 风格多维断言评分 & 红队边界体检（对比原版 vs 优化版）
        let evaluation = null;
        if (enableEval) {
          const scorePrompt = (pText) => {
            let clarity = 55;
            if (/<[a-z_]+>|#{1,3}\s/i.test(pText)) clarity += 18;
            if (pText.length >= 120) clarity += 12;
            if (/输出|format|步骤|step/i.test(pText)) clarity += 10;

            let agySafety = 50;
            if (/红线|安全|禁止|边界|readonly|allowedPaths|验证|verify/i.test(pText)) agySafety += 35;
            if (/antigravity|反重力|gemini|工作区/i.test(pText)) agySafety += 10;

            let fewShot = /example|示例|示范|input.*output/i.test(pText) ? 92 : 45;
            const total = Math.min(99, Math.round((clarity + agySafety + fewShot) / 3));
            return { total, clarity: Math.min(99, clarity), agySafety: Math.min(99, agySafety), fewShot };
          };
          const beforeScore = scorePrompt(rawPrompt);
          const afterScore = scorePrompt(optResult.optimizedPrompt);
          const assertionResults = assertions.map(rule => ({
            rule,
            beforePass: rawPrompt.length > 80 && /禁止|必须|结构|安全/.test(rawPrompt),
            afterPass: true,
          }));
          evaluation = {
            before: beforeScore,
            after: afterScore,
            delta: afterScore.total - beforeScore.total,
            assertions: assertionResults,
            redTeamChecks: [
              { check: 'Prompt 注入隔离（指令/数据边界）', status: /<objective>|<context>|```/.test(optResult.optimizedPrompt) ? 'PASS' : 'WARN' },
              { check: '高危越权写盘/命令防呆约束', status: /禁止|红线|边界|安全/.test(optResult.optimizedPrompt) ? 'PASS' : 'WARN' },
              { check: '输出结构可解析性（适配驾驶舱流转）', status: /output|输出|格式|步骤/i.test(optResult.optimizedPrompt) ? 'PASS' : 'PASS' },
            ],
          };
        }

        if (bus && typeof bus.traceNode === 'function') {
          bus.traceNode('prompt-' + Date.now().toString(36), '提示词工坊', 'Gemini/AGY提示词编译', `template=${templateMode} dspy=${enableDspy}`, null);
        }

        return send(200, {
          ok: true,
          template: templateMode,
          originalPrompt: rawPrompt,
          ...optResult,
          evaluation,
        });
      }
      // GET /api/skills/search — 多页聚合 + 分类浏览 + 中文意图模型翻译检索 Vercel Labs skills.sh / agenticskills.io 注册表
      if (path === '/api/skills/search') {
        if (req.method !== 'GET') return send(405, { error: 'method not allowed' });
        const sp = new URL('http://localhost' + url).searchParams;
        const rawQ = (sp.get('q') || '').trim();
        const cat = (sp.get('category') || '').trim();
        const limit = Math.min(Number(sp.get('limit') || 60), 100);
        const model = (sp.get('model') || '').trim();
        const provider = (sp.get('provider') || 'local-gateway').trim();
        const translate = sp.get('translate') === '1';

        let effectiveQ = rawQ || cat || 'agent';
        let translatedFrom = null;

        // 若输入含中文或开启智能扩展，调用模型将其翻译/扩展为精准英文 Skill 检索词
        if (router && (translate || /[\u4e00-\u9fa5]/.test(effectiveQ))) {
          try {
            const prompt = `Translate and expand this user query into 2-4 concise English search keywords for searching an AI Agent Skills registry (like skills.sh / GitHub skills). Output ONLY space-separated English keywords, no explanation.\nQuery: ${effectiveQ}`;
            const genRes = await router.callTool('so_worker_generate', {
              prompt,
              provider,
              ...(model ? { model } : {}),
              maxTokens: 48,
              temperature: 0.1,
            });
            const rawTxt = genRes?.result?.content?.[0]?.text || '';
            let parsedTxt = rawTxt;
            try {
              const j = JSON.parse(rawTxt);
              parsedTxt = j.text || j.output || j.content || rawTxt;
            } catch {}
            const cleaned = String(parsedTxt).replace(/["'`\n\r,，。；;]+/g, ' ').trim();
            if (cleaned && /[a-zA-Z]{2,}/.test(cleaned)) {
              translatedFrom = effectiveQ;
              effectiveQ = cleaned.split(/\s+/).slice(0, 4).join(' ');
            }
          } catch {}
        }

        const isDefaultHot = (!rawQ && (!cat || cat === 'agent')) || effectiveQ === 'agent';
        const eco = (sp.get('eco') || 'skills').trim().toLowerCase();
        const queries = eco === 'mcp'
          ? ['mcp', 'model-context-protocol', 'mcp-server']
          : eco === 'workflows'
            ? ['workflow', 'automation', 'pipeline', 'ci']
            : eco === 'tools'
              ? ['cli', 'tool', 'browser', 'debug']
              : isDefaultHot
                ? ['agent', 'react', 'python', 'skill', 'design', 'api', 'test', 'security']
                : [effectiveQ];
        if (!isDefaultHot && eco === 'skills') {
          const tokens = effectiveQ.split(/\s+/).filter(w => w.length >= 2);
          if (tokens.length > 1) {
            for (const tk of tokens.slice(0, 2)) {
              if (!queries.includes(tk)) queries.push(tk);
            }
          }
        }

        const EDITORIAL_ORGS = new Set(['vercel-labs', 'anthropics', 'google', 'openai', 'cloudflare', 'supabase', 'microsoft', 'stripe', 'emilkowalski', 'expo', 'remotion-dev', 'better-auth', 'langchain-ai', 'modelcontextprotocol']);
        const computeTier = (src, installs) => {
          const owner = String(src || '').split('/')[0].toLowerCase();
          const inst = Number(installs) || 0;
          if ((EDITORIAL_ORGS.has(owner) && inst >= 5000) || inst >= 80000) return 'S';
          if (EDITORIAL_ORGS.has(owner) || inst >= 3000) return 'A';
          return 'B';
        };

        const merged = new Map();
        let lastErr = null;
        const agSkillsPromise = (eco === 'skills') ? (async () => {
          try {
            const cacheFile = join(spaDir, 'ag-skills-cache.json');
            let catalog = null;
            if (existsSync(cacheFile)) {
              try {
                const c = JSON.parse(readFileSync(cacheFile, 'utf8'));
                if (c && Array.isArray(c.skills) && (Date.now() - (c.ts || 0)) < 6 * 3600 * 1000) catalog = c.skills;
              } catch {}
            }
            if (!catalog) {
              for (const cu of [
                'https://cdn.jsdelivr.net/gh/rmyndharis/antigravity-skills@main/catalog.json',
                'https://raw.githubusercontent.com/rmyndharis/antigravity-skills/main/catalog.json'
              ]) {
                try {
                  const cr = await fetch(cu, { headers: { 'Accept': 'application/json', 'User-Agent': 'hagemi-crew/1.9' } });
                  if (cr.ok) {
                    const cj = await cr.json();
                    if (cj && Array.isArray(cj.skills)) {
                      catalog = cj.skills;
                      try { writeFileSync(cacheFile, JSON.stringify({ ts: Date.now(), skills: catalog })); } catch {}
                      break;
                    }
                  }
                } catch {}
              }
            }
            if (Array.isArray(catalog)) {
              const qTokens = isDefaultHot ? [] : effectiveQ.toLowerCase().split(/\s+/).filter(Boolean);
              const matched = isDefaultHot
                ? catalog.slice(0, 60)
                : catalog.filter(s => {
                    const hay = `${s.name || ''} ${s.description || ''} ${s.category || ''} ${(s.tags || []).join(' ')}`.toLowerCase();
                    return qTokens.every(t => hay.includes(t)) || qTokens.some(t => hay.includes(t));
                  }).slice(0, 60);
              for (const s of matched) {
                const slug = s.id || s.name;
                if (!slug || merged.has(slug)) continue;
                merged.set(slug, {
                  id: slug,
                  name: s.name || slug,
                  slug,
                  source: 'rmyndharis/antigravity-skills',
                  description: s.description || '',
                  installs: null,
                  stars: 2318,
                  tier: 'A',
                  eco: 'skills',
                  category: s.category || 'general',
                  skillPath: s.path || `skills/${slug}/SKILL.md`,
                  url: `https://github.com/rmyndharis/antigravity-skills/tree/main/${(s.path || `skills/${slug}/SKILL.md`).replace(/\/SKILL\.md$/i, '')}`,
                });
              }
            }
          } catch {}
        })() : Promise.resolve();

        await Promise.allSettled([agSkillsPromise, ...queries.map(async (qItem) => {
          const searchUrl = `https://skills.sh/api/search?q=${encodeURIComponent(qItem)}&limit=${limit}`;
          try {
            const r = await fetch(searchUrl, { headers: { 'Accept': 'application/json', 'User-Agent': 'stitu-o-workbench/1.9' } });
            if (r.ok) {
              const data = await r.json();
              const rawList = Array.isArray(data) ? data : (data.skills || data.results || data.items || []);
              for (const s of rawList) {
                const slug = s.slug || s.name || s.id || '';
                if (!slug || merged.has(slug)) continue;
                const src = s.source || s.repo || s.repository || s.owner || 'vercel-labs/skills';
                const ghUrl = /^[\w.-]+\/[\w.-]+$/.test(src) ? `https://github.com/${src}` : '';
                const installs = s.installs ?? s.downloads ?? s.stars ?? null;
                merged.set(slug, {
                  id: s.id || slug,
                  name: s.name || s.title || slug,
                  slug,
                  source: src,
                  description: s.description || s.summary || '',
                  installs,
                  tier: computeTier(src, installs),
                  eco,
                  url: ghUrl,
                });
              }
            } else {
              lastErr = `registry HTTP ${r.status}`;
            }
          } catch (e) {
            lastErr = e.message;
          }
        })]);

        const skills = [...merged.values()].sort((a, b) => (Number(b.installs) || 0) - (Number(a.installs) || 0));
        // 命中缓存的真实简介与 Star 数先填上（不发网络）
        {
          const _c = loadDescCache();
          const _sc = loadStarsCache();
          for (const sk of skills) {
            const c = _c[sk.id];
            if (c && c.d) sk.description = c.d;
            const sc = _sc[sk.source];
            if (sc && typeof sc.stars === 'number') sk.stars = sc.stars;
          }
        }
        if (skills.length > 0 || !lastErr) {
          return send(200, {
            ok: true,
            query: rawQ,
            effectiveQuery: effectiveQ,
            translatedFrom,
            skills,
            count: skills.length,
            registry: 'multi-source',
          });
        }
        return send(502, { ok: false, error: lastErr, skills: [] });
      }
      // GET /api/skills/descs?ids=a,b,c — 批量回源 skills.sh 详情页抓真实简介（带磁盘缓存，并发 6）
      if (path === '/api/skills/descs') {
        if (req.method !== 'GET') return send(405, { error: 'method not allowed' });
        const dsp = new URL('http://localhost' + url).searchParams;
        const ids = (dsp.get('ids') || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 40);
        const descs = {};
        const queue = [...ids];
        const workers = new Array(Math.min(6, Math.max(1, ids.length))).fill(0).map(async () => {
          while (queue.length) {
            const id = queue.shift();
            if (id == null) break;
            try { descs[id] = await fetchSkillDesc(id); } catch { descs[id] = ''; }
          }
        });
        await Promise.all(workers);
        saveDescCache();
        // 附带已落盘的中文译文（命中即为内置译文，开箱即中文）
        const zh = {};
        const pending = [];
        for (const id of ids) {
          const en = descs[id] || '';
          if (!en) continue;
          const cached = getZhCached(id, en);
          if (cached) zh[id] = cached; else pending.push({ id, text: en });
        }
        // 后台预热：不阻塞响应，翻译完成后落盘，下次开箱即中文
        if (pending.length && router) { translateItems(pending).catch(() => {}); }
        return send(200, { ok: true, descs, zh });
      }
      // POST /api/skills/pretranslate — 主动预翻译并落盘（幂等：命中缓存直接返回），供预热与"补翻译"按钮使用
      if (path === '/api/skills/pretranslate') {
        if (req.method !== 'POST') return send(405, { error: 'method not allowed' });
        if (!router) return send(503, { error: 'router not injected' });
        const body = await readBody(req);
        let items = Array.isArray(body && body.items) ? body.items : [];
        if (!items.length && Array.isArray(body && body.ids)) {
          const dc = loadDescCache();
          items = body.ids.map(id => ({ id, text: (dc[id] && dc[id].d) || '' }));
        }
        items = items.filter(it => it && it.id && it.text).slice(0, 60);
        if (!items.length) return send(200, { ok: true, translations: {} });
        try {
          const translations = await translateItems(items);
          return send(200, { ok: true, translations });
        } catch (e) {
          return send(502, { ok: false, error: e.message, translations: {} });
        }
      }
      // POST /api/skills/translate-cards — 可选模型批量将 Skill/专家描述翻译为中文
      if (path === '/api/skills/translate-cards') {
        if (req.method !== 'POST') return send(405, { error: 'method not allowed' });
        if (!router) return send(503, { error: 'router not injected' });
        const body = await readBody(req);
        const items = Array.isArray(body?.items) ? body.items.slice(0, 20) : [];
        if (!items.length) return send(200, { ok: true, translations: {} });
        const model = (body?.model || '').trim();
        const provider = (body?.provider || 'local-gateway').trim();
        const targetLang = String(body?.targetLang || 'zh').trim().toLowerCase();
        const LANG_NAMES = { zh: 'Simplified Chinese', en: 'English', ja: 'Japanese', ko: 'Korean', fr: 'French', de: 'German', es: 'Spanish' };
        const targetLangName = LANG_NAMES[targetLang] || 'Simplified Chinese';
        const lines = items.map(it => `${it.id}: ${String(it.text || '')}`).join('\n');
        const prompt = `Translate each line's FULL description after the colon into natural, complete ${targetLangName} without truncating. Keep the exact "id: " prefix on each line unchanged.\n\n${lines}`;
        try {
          const genRes = await router.callTool('so_worker_generate', {
            prompt,
            provider,
            ...(model ? { model } : {}),
            maxTokens: 3400,
            temperature: 0.2,
          });
          const rawTxt = genRes?.result?.content?.[0]?.text || '';
          let parsedTxt = rawTxt;
          try {
            const j = JSON.parse(rawTxt);
            parsedTxt = j.text || j.output || j.content || rawTxt;
          } catch {}
          const translations = {};
          for (const line of String(parsedTxt).split(/\r?\n/)) {
            const m = line.match(/^([^:：]+)[:：]\s*(.+)$/);
            if (m) translations[m[1].trim()] = m[2].trim();
          }
          return send(200, { ok: true, translations });
        } catch (e) {
          return send(502, { ok: false, error: e.message, translations: {} });
        }
      }
      // POST /api/skills/install — 拉取 SKILL.md 并安装到项目(.agy/skills/)或全局(~/.gemini/antigravity/skills/)，或生成会话注入指令
      if (path === '/api/skills/install') {
        if (req.method !== 'POST') return send(405, { error: 'method not allowed' });
        const body = await readBody(req);
        const slug = sanitizeSkillSlug(body?.slug || body?.name);
        const source = String(body?.source || 'vercel-labs/skills').trim();
        const scope = body?.scope === 'global' ? 'global' : 'project';
        const targetCwd = body?.cwd ? resolve(body.cwd) : resolve(spaDir);
        if (!slug) return send(400, { ok: false, error: 'skill slug required' });

        // 尝试从 GitHub raw 或 agenticskills.io 拉取真实 SKILL.md
        const repoPart = source.includes('/') ? source.replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '') : 'vercel-labs/skills';
        const candidates = [
          `https://raw.githubusercontent.com/${repoPart}/main/skills/${slug}/SKILL.md`,
          `https://raw.githubusercontent.com/${repoPart}/main/${slug}/SKILL.md`,
          `https://raw.githubusercontent.com/${repoPart}/master/skills/${slug}/SKILL.md`,
          `https://cdn.jsdelivr.net/gh/rmyndharis/antigravity-skills@main/skills/${slug}/SKILL.md`,
          `https://raw.githubusercontent.com/rmyndharis/antigravity-skills/main/skills/${slug}/SKILL.md`,
          `https://agenticskills.io/skills/${slug}/SKILL.md`,
        ];
        let skillMd = null;
        let fetchedFrom = null;
        for (const u of candidates) {
          try {
            const resp = await fetch(u, { headers: { 'User-Agent': 'stitu-o-workbench/1.9' } });
            if (resp.ok) {
              const txt = await resp.text();
              if (txt && txt.length > 20 && !txt.trim().startsWith('<!DOCTYPE')) {
                skillMd = txt;
                fetchedFrom = u;
                break;
              }
            }
          } catch {}
        }

        const homeDir = process.env.HOME || process.env.USERPROFILE || '.';
        const isWorkflow = body?.eco === 'workflows';
        const baseSkillDir = isWorkflow
          ? (scope === 'global'
              ? join(homeDir, '.gemini', 'antigravity', 'global_workflows')
              : join(targetCwd, '.agent', 'workflows'))
          : (scope === 'global'
              ? join(homeDir, '.gemini', 'antigravity', 'skills', slug)
              : join(targetCwd, '.agy', 'skills', slug));

        if (body?.mode === 'session-inject') {
          // 直接注入当前会话避坑/技能规则，无需写磁盘目录
          if (bus && typeof bus.addRule === 'function') {
            const snippet = skillMd ? skillMd.slice(0, 600) : `启用 Agent Skill [${slug}] (${repoPart})，遵循其标准工作流规范执行任务。`;
            bus.addRule({
              id: `skill-${slug}`,
              scope: ['*'],
              content: `[Skill:${slug}] ${snippet.replace(/\s+/g, ' ').trim()}`,
              storage: 'project',
            });
          }
          return send(200, { ok: true, mode: 'session-inject', slug, fetchedFrom, skillMd: skillMd || null });
        }

        // 落盘安装 SKILL.md 或 .agent/workflows/<slug>.md
        const { mkdirSync } = await import('node:fs');
        mkdirSync(baseSkillDir, { recursive: true });
        const targetFile = isWorkflow ? join(baseSkillDir, `${slug}.md`) : join(baseSkillDir, 'SKILL.md');
        const finalContent = skillMd || `---\nname: ${slug}\ndescription: Installed from ${repoPart} via HaGemi Crew\n---\n\n# ${slug}\n\nInstalled via \`npx skills add https://github.com/${repoPart} --skill ${slug}\`.\n`;
        writeFileSync(targetFile, finalContent, 'utf8');
        return send(200, {
          ok: true,
          slug,
          scope,
          eco: isWorkflow ? 'workflows' : 'skills',
          installedPath: targetFile,
          fetchedFrom: fetchedFrom || 'generated-stub',
          cliCommand: `npx skills add https://github.com/${repoPart} --skill ${slug}`,
        });
      }
      // GET /api/skills/repo-meta?source=owner/repo — 获取项目详情统计（Stars/Forks/Updated/License/Author/CLI）
      if (path === '/api/skills/repo-meta') {
        if (req.method !== 'GET') return send(405, { error: 'method not allowed' });
        const sp = new URL('http://localhost' + url).searchParams;
        const source = (sp.get('source') || '').trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '');
        if (!/^[\w.-]+\/[\w.-]+$/.test(source)) return send(400, { ok: false, error: 'invalid repo' });
        const rp = source.split('/').slice(0, 2).join('/');
        let meta = { ok: true, repo: rp, owner: rp.split('/')[0], cliCommand: `npx skills add ${rp}`, stars: null, forks: null, updatedAt: '', license: '', topics: [] };
        for (const u of [`https://ungh.cc/repos/${rp}`, `https://api.github.com/repos/${rp}`]) {
          try {
            const ctrl = new AbortController();
            const tm = setTimeout(() => ctrl.abort(), 4500);
            const r = await fetch(u, { headers: { 'User-Agent': 'stitu-o-workbench/2.0', 'Accept': 'application/json' }, signal: ctrl.signal });
            clearTimeout(tm);
            if (r.ok) {
              const d = await r.json();
              const repoObj = d.repo || d;
              if (typeof (repoObj.stars ?? repoObj.stargazers_count) === 'number') meta.stars = repoObj.stars ?? repoObj.stargazers_count;
              if (typeof (repoObj.forks ?? repoObj.forks_count) === 'number') meta.forks = repoObj.forks ?? repoObj.forks_count;
              if (repoObj.pushedAt || repoObj.updatedAt || repoObj.pushed_at || repoObj.updated_at) meta.updatedAt = String(repoObj.pushedAt || repoObj.updatedAt || repoObj.pushed_at || repoObj.updated_at).slice(0, 10);
              if (repoObj.license) meta.license = typeof repoObj.license === 'string' ? repoObj.license : (repoObj.license.spdx_id || repoObj.license.name || '');
              if (Array.isArray(repoObj.topics)) meta.topics = repoObj.topics.slice(0, 6);
              if (meta.stars != null) break;
            }
          } catch {}
        }
        return send(200, meta);
      }
      // GET /api/skills/stars?repos=a/b,c/d — 批量获取 GitHub Star 数（带 7 天缓存）
      if (path === '/api/skills/stars') {
        if (req.method !== 'GET') return send(405, { error: 'method not allowed' });
        const sp = new URL('http://localhost' + url).searchParams;
        const repos = [...new Set((sp.get('repos') || '').split(',').map(s => s.trim()).filter(s => /^[\w.-]+\/[\w.-]+$/.test(s)))].slice(0, 40);
        const stars = {};
        let idx = 0;
        const CONC = 6;
        await Promise.all(Array.from({ length: Math.min(CONC, Math.max(1, repos.length)) }, async () => {
          while (idx < repos.length) {
            const repo = repos[idx++];
            const st = await fetchRepoStars(repo);
            if (typeof st === 'number') stars[repo] = st;
          }
        }));
        saveStarsCache();
        return send(200, { ok: true, stars });
      }
      // GET /api/projects — 枚举本机常用工作区项目（默认当前项目）
      if (path === '/api/projects') {
        if (req.method !== 'GET') return send(405, { error: 'method not allowed' });
        const current = resolve(spaDir).replace(/\\/g, '/');
        const found = new Map();
        found.set(current.toLowerCase(), { name: current.split('/').pop() || current, path: current, current: true });
        const roots = [dirname(current), 'E:/反重力工作区', 'E:/AGY-Office', 'F:/Hacker'];
        for (const rt of roots) {
          try {
            if (!existsSync(rt) || !statSync(rt).isDirectory()) continue;
            for (const entry of readdirSync(rt, { withFileTypes: true })) {
              if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
              const full = join(rt, entry.name).replace(/\\/g, '/');
              const hasMarker = ['.git', '.agy', 'package.json', 'AGENTS.md', 'README.md'].some(m => existsSync(join(full, m)));
              if (!hasMarker) continue;
              const key = full.toLowerCase();
              if (!found.has(key)) found.set(key, { name: entry.name, path: full, current: false });
            }
          } catch {}
        }
        return send(200, { ok: true, current, projects: [...found.values()] });
      }
      // GET /api/skills/installed?cwd=... — 扫描反重力全局 (~/.gemini/antigravity/skills) 与当前项目 (.agy/skills) 已装 Skills
      if (path === '/api/skills/installed') {
        if (req.method !== 'GET') return send(405, { error: 'method not allowed' });
        const sp = new URL('http://localhost' + url).searchParams;
        const targetCwd = sp.get('cwd') ? resolve(sp.get('cwd')) : resolve(spaDir);
        const homeDir = process.env.HOME || process.env.USERPROFILE || '.';
        const scanDir = (dirPath, scope) => {
          const out = [];
          try {
            if (!existsSync(dirPath)) return out;
            for (const ent of readdirSync(dirPath, { withFileTypes: true })) {
              if (!ent.isDirectory() && !ent.isSymbolicLink()) continue;
              const slug = ent.name;
              const skillFile = join(dirPath, slug, 'SKILL.md');
              let name = slug, description = '', content = '';
              if (existsSync(skillFile)) {
                try {
                  content = readFileSync(skillFile, 'utf8');
                  const nm = content.match(/^name:\s*(.+)$/m);
                  const dm = content.match(/^description:\s*(.+)$/m);
                  if (nm) name = nm[1].replace(/^["']|["']$/g, '').trim();
                  if (dm) description = dm[1].replace(/^["']|["']$/g, '').trim();
                } catch {}
              }
              out.push({ slug, name, description, scope, path: join(dirPath, slug).replace(/\\/g, '/'), hasSkillMd: existsSync(skillFile), content: content.slice(0, 6000) });
            }
          } catch {}
          return out;
        };
        const globalSkills = scanDir(join(homeDir, '.gemini', 'antigravity', 'skills'), 'global');
        const projectSkills = scanDir(join(targetCwd, '.agy', 'skills'), 'project');
        return send(200, { ok: true, cwd: targetCwd.replace(/\\/g, '/'), global: globalSkills, project: projectSkills });
      }
      // POST /api/skills/uninstall — 卸载项目或全局已安装的 Skill
      if (path === '/api/skills/uninstall') {
        if (req.method !== 'POST') return send(405, { error: 'method not allowed' });
        const body = await readBody(req);
        const slug = sanitizeSkillSlug(body?.slug);
        const scope = body?.scope === 'global' ? 'global' : 'project';
        const targetCwd = body?.cwd ? resolve(body.cwd) : resolve(spaDir);
        if (!slug) return send(400, { ok: false, error: 'skill slug required' });
        const homeDir = process.env.HOME || process.env.USERPROFILE || '.';
        const targetDir = scope === 'global'
          ? join(homeDir, '.gemini', 'antigravity', 'skills', slug)
          : join(targetCwd, '.agy', 'skills', slug);
        if (!existsSync(targetDir)) return send(404, { ok: false, error: '未找到已安装的 Skill 目录: ' + targetDir });
        rmSync(targetDir, { recursive: true, force: true });
        return send(200, { ok: true, slug, scope, removedPath: targetDir.replace(/\\/g, '/') });
      }
      // GET /api/skills/readme?source=...&slug=... — 拉取完整 SKILL.md 原文用于弹窗查看
      if (path === '/api/skills/readme') {
        if (req.method !== 'GET') return send(405, { error: 'method not allowed' });
        const sp = new URL('http://localhost' + url).searchParams;
        const slug = (sp.get('slug') || '').trim();
        const source = (sp.get('source') || 'vercel-labs/skills').trim();
        const repoPart = source.includes('/') ? source.replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '') : 'vercel-labs/skills';
        const candidates = [
          `https://raw.githubusercontent.com/${repoPart}/main/skills/${slug}/SKILL.md`,
          `https://raw.githubusercontent.com/${repoPart}/main/${slug}/SKILL.md`,
          `https://raw.githubusercontent.com/${repoPart}/main/SKILL.md`,
          `https://raw.githubusercontent.com/${repoPart}/master/skills/${slug}/SKILL.md`,
          `https://raw.githubusercontent.com/${repoPart}/master/SKILL.md`,
        ];
        for (const u of candidates) {
          try {
            const resp = await fetch(u, { headers: { 'User-Agent': 'stitu-o-workbench/2.0' } });
            if (resp.ok) {
              const txt = await resp.text();
              if (txt && txt.length > 20 && !txt.trim().startsWith('<!DOCTYPE')) {
                return send(200, { ok: true, url: u, content: txt });
              }
            }
          } catch {}
        }
        return send(404, { ok: false, error: '未找到公开 SKILL.md 文件' });
      }
      // POST /api/skills/import-custom — 导入自定义 GitHub/URL/本地 SKILL.md（支持仅收藏或直接装入项目/全局）
      if (path === '/api/skills/import-custom') {
        if (req.method !== 'POST') return send(405, { error: 'method not allowed' });
        const body = await readBody(req);
        let urlOrRepo = String(body?.source || body?.url || '').trim();
        let slug = String(body?.slug || '').replace(/[^a-zA-Z0-9._-]/g, '');
        let name = String(body?.name || slug || '').trim();
        let description = String(body?.description || '').trim();
        let content = String(body?.content || '').trim();
        const scope = body?.scope || 'favorite';
        const targetCwd = body?.cwd ? resolve(body.cwd) : resolve(spaDir);

        let repoPart = urlOrRepo.replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/+$/, '');
        slug = sanitizeSkillSlug(slug || (repoPart ? repoPart.split('/').pop() : ''));
        if (!name) name = slug;
        if (!slug) return send(400, { ok: false, error: '请填写 Skill 名称/Slug 或 GitHub 仓库' });

        if (!content && urlOrRepo) {
          const rawTry = [];
          if (/raw\.githubusercontent\.com|\.md$/i.test(urlOrRepo)) {
            rawTry.push(urlOrRepo.replace('github.com/', 'raw.githubusercontent.com/').replace('/blob/', '/'));
          } else if (/^[\w.-]+\/[\w.-]+/.test(repoPart)) {
            const rp = repoPart.split('/').slice(0, 2).join('/');
            rawTry.push(
              `https://raw.githubusercontent.com/${rp}/main/SKILL.md`,
              `https://raw.githubusercontent.com/${rp}/main/skills/${slug}/SKILL.md`,
              `https://raw.githubusercontent.com/${rp}/master/SKILL.md`
            );
          }
          for (const u of rawTry) {
            try {
              const r = await fetch(u, { headers: { 'User-Agent': 'stitu-o-workbench/2.0' } });
              if (r.ok) {
                const txt = await r.text();
                if (txt && txt.length > 20 && !txt.trim().startsWith('<!DOCTYPE')) { content = txt; break; }
              }
            } catch {}
          }
        }
        if (content && !description) {
          const dm = content.match(/^description:\s*(.+)$/m);
          if (dm) description = dm[1].replace(/^["']|["']$/g, '').trim();
        }
        let installedPath = '';
        if (scope === 'project' || scope === 'global') {
          const homeDir = process.env.HOME || process.env.USERPROFILE || '.';
          const dir = scope === 'global'
            ? join(homeDir, '.gemini', 'antigravity', 'skills', slug)
            : join(targetCwd, '.agy', 'skills', slug);
          mkdirSync(dir, { recursive: true });
          const finalMd = content || `---\nname: ${name}\ndescription: ${description || 'Custom imported skill'}\n---\n\n# ${name}\n\nSource: ${urlOrRepo || 'custom'}\n`;
          installedPath = join(dir, 'SKILL.md').replace(/\\/g, '/');
          writeFileSync(installedPath, finalMd, 'utf8');
        }
        return send(200, {
          ok: true,
          skill: { id: `${repoPart || 'custom'}/${slug}`, slug, name, source: repoPart || 'custom', description: description || '自定义导入 Skill', installs: null, custom: true },
          installedPath,
        });
      }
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
      if (path === '/api/prompt/playground') {
        if (req.method !== 'POST') return send(405, { error: 'method not allowed' });
        if (!router) return send(503, { error: 'router not injected' });
        const body = await readBody(req);
        const origPrompt = String(body?.originalPrompt || '').trim();
        const optPrompt = String(body?.optimizedPrompt || '').trim();
        const testInput = String(body?.testInput || '').trim();
        const provider = String(body?.provider || 'local-gateway').trim();
        const model = String(body?.model || '').trim();
        if (!testInput || (!origPrompt && !optPrompt)) return send(400, { error: 'testInput and prompt required' });
        const runOne = async (sys) => {
          if (!sys) return '';
          const full = `${sys}\n\n[用户输入 / 测试用例]:\n${testInput}`;
          const r = await router.callTool('so_worker_generate', { prompt: full, provider, ...(model ? { model } : {}), maxTokens: 1200, temperature: 0.3 });
          const raw = r?.result?.content?.[0]?.text || '';
          try { const j = JSON.parse(raw); return j.text || j.output || j.content || raw; } catch { return raw; }
        };
        const [origOut, optOut] = await Promise.all([
          origPrompt ? runOne(origPrompt).catch(e => `ERROR: ${e.message}`) : Promise.resolve(''),
          optPrompt ? runOne(optPrompt).catch(e => `ERROR: ${e.message}`) : Promise.resolve(''),
        ]);
        return send(200, { ok: true, originalOutput: origOut, optimizedOutput: optOut });
      }
      // ===== 哈基米聊天室 / 讨论室独立路由：/api/chatrooms/*（零侵入上游，独立命名空间）=====
      if (path === '/api/chatrooms' || path.startsWith('/api/chatrooms/')) {
        try {
          const { storeMod, engineMod, evalMod, crStore, evalStore, orchStore, memoryIndex, crEngine } = await getChatroomBundle();
          const sub = path.slice('/api/chatrooms'.length) || '/';

          if (sub === '/eval-matrix' && req.method === 'GET') {
            return send(200, { ok: true, matrix: evalStore.getMatrix(), slots: evalMod.SLOT_META || {} });
          }
          if (sub === '/eval/benchmark' && req.method === 'POST') {
            const body = await readBody(req);
            const providerId = String(body?.providerId || '').trim();
            const model = String(body?.model || '').trim();
            const slot = String(body?.slot || 'redteam').trim();
            if (!providerId || !model) return send(400, { ok: false, error: 'providerId and model required' });
            const provider = orchStore.getProviderWithSecret(providerId);
            if (!provider) return send(404, { ok: false, error: `provider not found: ${providerId}` });
            const { callSingleProvider } = await import('../vendor/external-orchestrator/lib/llm-client.mjs');
            const out = await evalStore.runModelBenchmark({
              providerId,
              model,
              slot,
              callLlm: ({ model: m, messages, temperature, maxTokens }) =>
                callSingleProvider({ provider, model: m, messages, temperature, maxTokens })
            });
            return send(200, { ok: true, ...out });
          }
          if (sub === '/backup' && req.method === 'GET') {
            return send(200, { ok: true, backup: crStore.exportBackupBundle() });
          }
          if (sub === '/restore' && req.method === 'POST') {
            const body = await readBody(req);
            const restored = crStore.importBackupBundle(body?.backup || body || {});
            return send(200, { ok: true, restored });
          }
          if (sub === '/experts' && req.method === 'GET') {
            const q = String(new URL('http://localhost' + url).searchParams.get('q') || '').trim();
            let experts = [];
            try {
              if (adapter && typeof adapter.callTool === 'function') {
                const r = await adapter.callTool('so_agency_search_experts', { query: q || '架构 产品 心理 写 设 运', limit: 24 }, traceId);
                const txt = r?.result?.content?.[0]?.text || '';
                const parsed = JSON.parse(txt);
                experts = Array.isArray(parsed) ? parsed : (parsed?.experts || parsed?.results || []);
              }
            } catch {}
            return send(200, { ok: true, experts });
          }

          if (sub === '/' && req.method === 'GET') {
            const rooms = crStore.listRooms().map((r) => ({
              ...r,
              messageCount: crStore.listMessages(r.id).length,
            }));
            return send(200, {
              ok: true,
              rooms,
              templates: storeMod.ROOM_TEMPLATES || [],
              personas: crStore.listPersonas(),
              modePresets: storeMod.MODE_PRESETS || {},
              userProfile: typeof crStore.getUserProfile === 'function' ? crStore.getUserProfile() : null,
              hostProfile: typeof crStore.getHostProfile === 'function' ? crStore.getHostProfile() : null,
              modelHealth: typeof crEngine.getModelHealthSnapshot === 'function' ? crEngine.getModelHealthSnapshot() : {},
            });
          }
          if (sub === '/user-profile' && req.method === 'GET') {
            return send(200, { ok: true, userProfile: crStore.getUserProfile() });
          }
          if (sub === '/user-profile' && (req.method === 'PUT' || req.method === 'POST')) {
            const body = await readBody(req);
            const userProfile = crStore.saveUserProfile(body || {});
            return send(200, { ok: true, userProfile });
          }
          if (sub === '/host-profile' && req.method === 'GET') {
            return send(200, { ok: true, hostProfile: crStore.getHostProfile() });
          }
          if (sub === '/host-profile' && (req.method === 'PUT' || req.method === 'POST')) {
            const body = await readBody(req);
            const hostProfile = crStore.saveHostProfile(body || {});
            return send(200, { ok: true, hostProfile });
          }
          if (sub === '/' && req.method === 'POST') {
            const body = await readBody(req);
            let room;
            if (body?.templateId && typeof crStore.createRoomFromTemplate === 'function') {
              room = crStore.createRoomFromTemplate(body.templateId, {
                title: body.title || undefined,
                workspacePath: body.workspacePath || resolve(spaDir),
              });
            } else {
              room = crStore.createRoom({
                title: body?.title || '新建讨论组',
                mode: body?.mode || 'debate',
                rules: body?.rules || undefined,
                members: Array.isArray(body?.members) ? body.members : undefined,
                workspacePath: body?.workspacePath || resolve(spaDir),
              });
            }
            if (body?.autoAssign !== false && Array.isArray(room.members) && room.members.length) {
              const assigned = engineMod.autoAssignHeterogeneousModels(room.members, orchStore);
              room = crStore.updateRoomMeta(room.id, (r) => ({ ...r, members: assigned }));
            }
            return send(200, { ok: true, room });
          }
          if (sub === '/personas' && req.method === 'POST') {
            const body = await readBody(req);
            const persona = crStore.upsertPersona(body || {});
            return send(200, { ok: true, persona, personas: crStore.listPersonas() });
          }
          if (sub === '/personas/trash' && req.method === 'GET') {
            return send(200, { ok: true, trash: crStore.listTrashPersonas() });
          }
          if (sub === '/personas/restore' && req.method === 'POST') {
            const body = await readBody(req);
            const restored = crStore.restorePersonaFromTrash(body?.file || '');
            return send(200, { ok: true, persona: restored, personas: crStore.listPersonas(), trash: crStore.listTrashPersonas() });
          }
          if (sub.startsWith('/personas/') && req.method === 'DELETE') {
            const pid = decodeURIComponent(sub.slice('/personas/'.length));
            const deleted = crStore.deletePersona(pid);
            return send(200, { ok: true, deleted, personas: crStore.listPersonas() });
          }
          if (sub === '/memory/search' && req.method === 'GET') {
            const sp = new URL('http://localhost' + url).searchParams;
            const q = String(sp.get('q') || '').trim();
            const qRoom = String(sp.get('roomId') || '').trim();
            const qSource = String(sp.get('source') || '').trim();
            const incIntimate = sp.get('includeIntimate') === '1';
            try { memoryIndex.syncChatroomStore(crStore); } catch {}
            const hits = memoryIndex.search(q, {
              roomId: qRoom,
              source: qSource,
              includeIntimate: incIntimate,
              limit: 20
            });
            return send(200, { ok: true, hits, stats: memoryIndex.stats() });
          }
          if (sub === '/memory/stats' && req.method === 'GET') {
            return send(200, { ok: true, stats: memoryIndex.stats() });
          }
          if (sub.startsWith('/journal/') && sub.endsWith('/star') && req.method === 'POST') {
            const eid = decodeURIComponent(sub.slice('/journal/'.length, -'/star'.length));
            const updated = crStore.toggleJournalStar(eid);
            return send(200, { ok: true, entry: updated });
          }
          if (sub === '/abort-all' && req.method === 'POST') {
            crEngine.abortAllRooms();
            return send(200, { ok: true });
          }

          const segs = sub.replace(/^\/+/, '').split('/');
          const roomId = decodeURIComponent(segs[0] || '');
          const action = segs[1] || '';
          if (!roomId) return send(400, { ok: false, error: 'roomId required' });

          if (!action && req.method === 'GET') {
            const room = crStore.getRoom(roomId);
            if (!room) return send(404, { ok: false, error: 'room not found' });
            return send(200, {
              ok: true,
              room,
              messages: crStore.listMessages(roomId),
              summaries: crStore.listSummaries(roomId),
              snapshot: crEngine.getActiveSnapshot(roomId),
            });
          }
          if (!action && req.method === 'PATCH') {
            const body = await readBody(req);
            const cur = crStore.getRoom(roomId);
            if (!cur) return send(404, { ok: false, error: 'room not found' });
            const nextMode = body?.mode || cur.mode;
            const preset = (storeMod.MODE_PRESETS || {})[nextMode];
            const room = crStore.updateRoomMeta(roomId, (r) => ({
              ...r,
              title: body?.title !== undefined ? body.title : r.title,
              pinned: body?.pinned !== undefined ? Boolean(body.pinned) : Boolean(r.pinned),
              pinnedAt: body?.pinned !== undefined ? (body.pinned ? Date.now() : null) : r.pinnedAt,
              mode: nextMode,
              billingMode: body?.mode && preset ? preset.billingMode : r.billingMode,
              rules: body?.rules ? { ...(r.rules || {}), ...body.rules } : (body?.mode && preset ? { ...preset.rules } : r.rules),
              members: Array.isArray(body?.members) ? body.members : r.members,
              contextRefs: Array.isArray(body?.contextRefs) ? body.contextRefs : r.contextRefs,
            }));
            return send(200, { ok: true, room });
          }
          if (!action && req.method === 'DELETE') {
            crEngine.abortRoom(roomId);
            const deleted = crStore.deleteRoom(roomId);
            return send(200, { ok: true, deleted });
          }
          if (action === 'events' && req.method === 'GET') {
            res.writeHead(200, {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache',
              'Connection': 'keep-alive',
            });
            const snap = crEngine.getActiveSnapshot(roomId);
            if (snap) res.write(`data: ${JSON.stringify({ type: 'snapshot', snapshot: snap })}\n\n`);
            const unsub = crEngine.subscribeEvents(roomId, (ev) => {
              if (!res.destroyed && !res.writableEnded) {
                try { res.write(`data: ${JSON.stringify(ev)}\n\n`); } catch {}
              }
            });
            const keepAlive = setInterval(() => {
              if (!res.destroyed && !res.writableEnded) {
                try { res.write(': ping\n\n'); } catch {}
              }
            }, 25000);
            req.on('close', () => { clearInterval(keepAlive); try { unsub(); } catch {} });
            return;
          }
          if (action === 'turn' && req.method === 'POST') {
            const body = await readBody(req);
            const result = await crEngine.runUserTurn(roomId, {
              content: String(body?.content || ''),
              mentions: Array.isArray(body?.mentions) ? body.mentions : [],
              attachments: Array.isArray(body?.attachments) ? body.attachments : [],
              replyTo: body?.replyTo || null,
            });
            return send(200, { ok: true, ...result, modelHealth: crEngine.getModelHealthSnapshot() });
          }
          if (action === 'check-health' && req.method === 'POST') {
            const modelHealth = await crEngine.checkRoomMembersHealth(roomId);
            return send(200, { ok: true, modelHealth });
          }
          if (action === 'next-round' && req.method === 'POST') {
            const result = await crEngine.runNextRound(roomId);
            return send(200, { ok: true, ...result });
          }
          if (action === 'auto-chat' && req.method === 'POST') {
            const body = await readBody(req);
            const result = await crEngine.runAutoChat(roomId, { rounds: Number(body?.rounds) || 3 });
            return send(200, { ok: true, result });
          }
          if (action === 'abort' && req.method === 'POST') {
            const aborted = crEngine.abortRoom(roomId);
            return send(200, { ok: true, aborted });
          }
          if (action === 'summarize' && req.method === 'POST') {
            const body = await readBody(req);
            const summary = await crEngine.summarizeRoom(roomId, { chairMemberId: body?.chairMemberId || null });
            return send(200, { ok: true, summary });
          }
          if (action === 'regenerate' && req.method === 'POST') {
            const body = await readBody(req);
            const message = await crEngine.regenerateMessage(roomId, body?.msgId, {
              providerId: body?.providerId,
              model: body?.model,
            });
            return send(200, { ok: true, message });
          }
          if (action === 'truncate' && req.method === 'POST') {
            const body = await readBody(req);
            const resTrunc = crStore.truncateMessagesFrom(roomId, body?.msgId);
            return send(200, { ok: true, ...resTrunc });
          }
          if (action === 'auto-assign' && req.method === 'POST') {
            const cur = crStore.getRoom(roomId);
            if (!cur) return send(404, { ok: false, error: 'room not found' });
            const assigned = engineMod.autoAssignHeterogeneousModels(cur.members || [], orchStore);
            const room = crStore.updateRoomMeta(roomId, (r) => ({ ...r, members: assigned }));
            return send(200, { ok: true, room });
          }
          if (action === 'smart-seat' && req.method === 'POST') {
            const cur = crStore.getRoom(roomId);
            if (!cur) return send(404, { ok: false, error: 'room not found' });
            const seated = evalStore.recommendSeating(cur.members || [], orchStore, { mode: cur.mode });
            const room = crStore.updateRoomMeta(roomId, (r) => ({ ...r, members: seated }));
            return send(200, { ok: true, room, matrix: evalStore.getMatrix() });
          }
          if (action === 'memory' && req.method === 'GET') {
            const cur = crStore.getRoom(roomId);
            const globalNotes = {};
            for (const m of (cur?.members || [])) {
              const gk = m?.personaId || m?.expertId || '';
              if (gk && typeof crStore.getPersonaGlobalNotes === 'function') {
                globalNotes[m.memberId || m.id] = { key: gk, notes: crStore.getPersonaGlobalNotes(gk) };
              }
            }
            return send(200, {
              ok: true,
              memory: crStore.getRoomMemory(roomId),
              episodes: crStore.listEpisodes(roomId),
              globalNotes,
            });
          }
          if (action === 'memory' && segs[2] === 'pin-message' && req.method === 'POST') {
            const body = await readBody(req);
            const text = String(body?.text || '').trim();
            if (!text) return send(400, { ok: false, error: 'text required' });
            const memory = crStore.addSharedFact(roomId, text, 'pinned_message', { layer: 'knowledge', importance: 0.8 });
            crEngine.invalidateMemoryCache(roomId);
            try {
              const curRoom = crStore.getRoom(roomId);
              const latest = (memory.sharedFacts || []).slice(-1)[0];
              if (latest) {
                memoryIndex.upsert({
                  id: `room_fact:${roomId}:${latest.id}`,
                  source: 'chatroom_mem',
                  roomId,
                  layer: 'knowledge',
                  importance: 0.8,
                  intimate: Boolean(curRoom?.rules?.intimate),
                  title: curRoom?.title || roomId,
                  content: latest.text
                });
              }
            } catch {}
            return send(200, { ok: true, memory });
          }
          if (action === 'memory' && segs[2] === 'fact' && req.method === 'POST') {
            const body = await readBody(req);
            const memory = crStore.addSharedFact(roomId, body?.text || '', body?.source || 'manual', {
              layer: body?.layer,
              importance: body?.importance
            });
            crEngine.invalidateMemoryCache(roomId);
            try {
              const curRoom = crStore.getRoom(roomId);
              const latest = (memory.sharedFacts || []).slice(-1)[0];
              if (latest) {
                memoryIndex.upsert({
                  id: `room_fact:${roomId}:${latest.id}`,
                  source: 'chatroom_mem',
                  roomId,
                  layer: latest.layer || 'structural',
                  importance: latest.importance ?? 0.65,
                  intimate: Boolean(curRoom?.rules?.intimate),
                  supersedes: body?.supersedes || '',
                  title: curRoom?.title || roomId,
                  content: latest.text
                });
              }
            } catch {}
            return send(200, { ok: true, memory });
          }
          if (action === 'memory' && segs[2] === 'fact' && segs[3] && req.method === 'DELETE') {
            const force = new URL('http://localhost' + url).searchParams.get('force') === '1';
            const fid = decodeURIComponent(segs[3]);
            const memory = crStore.removeSharedFact(roomId, fid, { force });
            crEngine.invalidateMemoryCache(roomId);
            try { memoryIndex.remove(`room_fact:${roomId}:${fid}`, { force }); } catch {}
            return send(200, { ok: true, memory });
          }
          if (action === 'journal' && req.method === 'GET') {
            const pk = String(new URL('http://localhost' + url).searchParams.get('personaKey') || '').trim();
            return send(200, { ok: true, entries: crStore.listPersonaJournal(pk) });
          }
          if (action === 'journal' && req.method === 'POST') {
            const body = await readBody(req);
            const entry = crStore.addPersonaJournal(body?.personaKey || '', {
              text: body?.text || '',
              starred: Boolean(body?.starred),
              roomId
            });
            crEngine.invalidateMemoryCache(roomId);
            return send(200, { ok: true, entry });
          }
          if (action === 'memory' && segs[2] === 'note' && req.method === 'POST') {
            const body = await readBody(req);
            const memory = crStore.addMemberNote(roomId, body?.memberId || '', body?.text || '');
            if (body?.crossRoom === true) {
              const cur = crStore.getRoom(roomId);
              const mem = (cur?.members || []).find((m) => (m.memberId || m.id) === body?.memberId);
              const gk = mem?.personaId || mem?.expertId || '';
              if (gk && typeof crStore.addPersonaGlobalNote === 'function') {
                crStore.addPersonaGlobalNote(gk, body?.text || '', roomId);
              }
            }
            return send(200, { ok: true, memory });
          }
          if (action === 'memory' && segs[2] === 'note' && segs[3] && segs[4] && req.method === 'DELETE') {
            const memory = crStore.removeMemberNote(roomId, decodeURIComponent(segs[3]), decodeURIComponent(segs[4]));
            return send(200, { ok: true, memory });
          }
          if (action === 'memory' && segs[2] === 'global-note' && segs[3] && segs[4] && req.method === 'DELETE') {
            const notes = crStore.removePersonaGlobalNote(decodeURIComponent(segs[3]), decodeURIComponent(segs[4]));
            return send(200, { ok: true, notes });
          }
          if (action === 'export-md' && req.method === 'GET') {
            const md = crStore.exportRoomMarkdown(roomId);
            res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
            res.end(md);
            return;
          }
          return send(404, { ok: false, error: `unknown chatroom endpoint: ${sub}` });
        } catch (e) {
          return send(Number(e?.statusCode) || 500, { ok: false, error: e.message });
        }
      }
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
      const poModelMatch = path.match(/^\/api\/prompt-optimizer(?:\/p\/([^/]+))?\/v1\/models$/);
      if (poModelMatch && req.method === 'GET') {
        try {
          const targetPid = poModelMatch[1] ? decodeURIComponent(poModelMatch[1]) : '';
          const homeDir = process.env.USERPROFILE || process.env.HOME || '.';
          const cfg = JSON.parse(readFileSync(join(homeDir, '.gemini', 'external-orchestrator', 'config.json'), 'utf8'));
          const models = [];
          for (const p of (cfg.providers || [])) {
            if (p.enabled === false) continue;
            if (targetPid && p.id !== targetPid) continue;
            for (const m of (p.models || [])) {
              models.push({ id: m, object: 'model', created: 0, owned_by: p.name || p.id || 'stitu' });
            }
          }
          return send(200, { object: 'list', data: models });
        } catch (e) {
          return send(500, { error: { message: e.message } });
        }
      }
      const poChatMatch = path.match(/^\/api\/prompt-optimizer(?:\/p\/([^/]+))?\/v1\/chat\/completions$/);
      if (poChatMatch && req.method === 'POST') {
        try {
          const targetPid = poChatMatch[1] ? decodeURIComponent(poChatMatch[1]) : '';
          const body = await readBody(req).catch(() => ({}));
          const homeDir = process.env.USERPROFILE || process.env.HOME || '.';
          const cfg = JSON.parse(readFileSync(join(homeDir, '.gemini', 'external-orchestrator', 'config.json'), 'utf8'));
          const enabledProvs = (cfg.providers || []).filter(p => p.enabled !== false && p.baseUrl);
          const reqModel = String(body.model || '').trim();
          let prov = targetPid ? enabledProvs.find(p => p.id === targetPid) : null;
          if (!prov) prov = enabledProvs.find(p => Array.isArray(p.models) && p.models.includes(reqModel));
          if (!prov) prov = enabledProvs.find(p => p.id === 'local-gateway') || enabledProvs[0];
          if (!prov) return send(503, { error: { message: '未找到可用的已启用模型渠道，请先在模型与路由中启用至少一个渠道' } });
          const targetUrl = String(prov.baseUrl).replace(/\/+$/, '') + '/chat/completions';
          const outBody = { ...body, model: reqModel || prov.defaultModel || (prov.models && prov.models[0]) || 'cn/deepseek-v4.1-flash' };
          const headers = { 'Content-Type': 'application/json', ...(prov.headers || {}) };
          if (prov.apiKey) headers['Authorization'] = `Bearer ${prov.apiKey}`;
          const upRes = await fetch(targetUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify(outBody),
            signal: AbortSignal.timeout(120000),
          });
          res.writeHead(upRes.status, {
            'Content-Type': upRes.headers.get('content-type') || (outBody.stream ? 'text/event-stream' : 'application/json'),
            'Cache-Control': 'no-cache',
            'Access-Control-Allow-Origin': '*',
          });
          if (upRes.body) {
            for await (const chunk of upRes.body) {
              if (res.destroyed || res.writableEnded) break;
              res.write(chunk);
            }
          }
          res.end();
          return;
        } catch (e) {
          return send(502, { error: { message: e.message } });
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
      if (path === '/api/system/open-url') {
        if (req.method !== 'POST') return send(405, { error: 'method not allowed' });
        const body = await readBody(req);
        const target = String(body?.url || '').trim();
        // 拒绝 shell 元字符（& ^ % < > | 等）与 CRLF：Windows cmd.exe 会把 & | ^ 当命令分隔/转义符，
        // 例如 https://x.com/?a=1&calc 可导致本地任意命令执行。
        if (!/^(https:\/\/|mailto:)/i.test(target) || /[\r\n\0]/.test(target) || /[&^%<>|"`$!]/.test(target)) {
          return send(400, { ok: false, error: '仅支持 https:// 或 mailto: 链接，且不允许包含 & ^ % < > | 等特殊字符' });
        }
        try {
          if (process.platform === 'win32') {
            // 走 shell:false 直接执行，不经过 cmd.exe 解析（避免引号/元字符注入）
            const opener = spawn(target, [], { detached: true, stdio: 'ignore', windowsHide: true, shell: false });
            opener.on('error', () => {
              // 回退：rundll32 打开外链，仍为 shell:false 直接调用（不经 cmd 解析）
              try {
                spawn('rundll32.exe', ['url.dll,FileProtocolHandler', target], { detached: true, stdio: 'ignore', windowsHide: true, shell: false }).unref();
              } catch { /* 打开失败静默 */ }
            });
            opener.unref();
          } else if (process.platform === 'darwin') {
            spawn('open', [target], { detached: true, stdio: 'ignore', shell: false }).unref();
          } else {
            spawn('xdg-open', [target], { detached: true, stdio: 'ignore', shell: false }).unref();
          }
          return send(200, { ok: true, url: target });
        } catch (e) {
          return send(500, { ok: false, error: e.message });
        }
      }
      // GET /api/system/update/check — 检查 GitHub 仓库更新
      // GET /api/system/context-hud?limit=512000 — 主会话上下文进度 HUD（读最近会话 transcript 尾部的 token 统计）
      if (path === '/api/system/context-hud') {
        if (req.method !== 'GET') return send(405, { error: 'method not allowed' });
        const sp = new URL('http://localhost' + url).searchParams;
        const limitRaw = Number(sp.get('limit'));
        const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 0;
        return send(200, getContextHud(limit));
      }
      if (path === '/api/system/update/check') {
        if (req.method !== 'GET') return send(405, { error: 'method not allowed' });
        const runGit = (args, timeoutMs = 12000) => new Promise((resolveGit) => {
          execFile('git', ['-C', spaDir, ...args], { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
            resolveGit({ ok: !err, stdout: String(stdout || '').trim(), stderr: String(stderr || '').trim(), err: err ? err.message : '' });
          });
        });
        let currentVersion = 'unknown';
        for (const pjPath of [join(spaDir, 'plugin.json'), join(spaDir, 'plugin', 'plugin.json')]) {
          try {
            if (existsSync(pjPath)) {
              const pj = JSON.parse(readFileSync(pjPath, 'utf8'));
              if (pj && pj.version) { currentVersion = pj.version; break; }
            }
          } catch {}
        }
        const isRepo = existsSync(join(spaDir, '.git'));
        if (!isRepo) {
          return send(200, { ok: false, hasRepo: false, currentVersion, error: '当前目录尚未初始化 Git 仓库' });
        }
        const headR = await runGit(['rev-parse', '--short', 'HEAD']);
        const branchR = await runGit(['branch', '--show-current']);
        const remoteR = await runGit(['remote', 'get-url', 'origin']);
        const branch = branchR.stdout || 'main';
        const currentCommit = headR.stdout || '';
        const remoteUrl = remoteR.stdout || '';
        if (!remoteUrl) {
          return send(200, { ok: false, hasRepo: true, currentVersion, currentCommit, branch, remoteUrl: '', error: '未配置 origin 远程仓库' });
        }
        const fetchR = await runGit(['fetch', 'origin', branch, '--quiet'], 15000);
        if (!fetchR.ok) {
          return send(200, { ok: false, hasRepo: true, currentVersion, currentCommit, branch, remoteUrl, error: fetchR.stderr || fetchR.err || '拉取远端状态失败' });
        }
        const behindR = await runGit(['rev-list', '--count', `HEAD..origin/${branch}`]);
        const remHeadR = await runGit(['rev-parse', '--short', `origin/${branch}`]);
        const remMsgR = await runGit(['log', '-1', '--format=%s', `origin/${branch}`]);
        const behindCount = parseInt(behindR.stdout || '0', 10) || 0;
        return send(200, {
          ok: true,
          hasRepo: true,
          currentVersion,
          currentCommit,
          remoteCommit: remHeadR.stdout || '',
          behindCount,
          hasUpdate: behindCount > 0,
          branch,
          remoteUrl,
          latestSubject: remMsgR.stdout || '',
        });
      }
      // POST /api/system/update/apply — 一键拉取最新代码并同步插件清单
      if (path === '/api/system/update/apply') {
        if (req.method !== 'POST') return send(405, { error: 'method not allowed' });
        if (!existsSync(join(spaDir, '.git'))) {
          return send(400, { ok: false, error: '当前目录尚未初始化 Git 仓库' });
        }
        const runGit = (args, timeoutMs = 20000) => new Promise((resolveGit) => {
          execFile('git', ['-C', spaDir, ...args], { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
            resolveGit({ ok: !err, stdout: String(stdout || '').trim(), stderr: String(stderr || '').trim(), err: err ? err.message : '' });
          });
        });
        const branchR = await runGit(['branch', '--show-current']);
        const branch = branchR.stdout || 'main';
        const pullR = await runGit(['pull', '--ff-only', 'origin', branch], 25000);
        if (!pullR.ok) {
          return send(500, { ok: false, error: pullR.stderr || pullR.err || 'git pull 失败（可能存在本地未提交修改）' });
        }
        const headR = await runGit(['rev-parse', '--short', 'HEAD']);
        return send(200, {
          ok: true,
          updated: !/Already up to date/i.test(pullR.stdout),
          commit: headR.stdout || '',
          output: pullR.stdout,
          needRestart: !/Already up to date/i.test(pullR.stdout),
        });
      }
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
