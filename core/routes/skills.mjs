// Extracted from core/spa-proxy.mjs (Wave 2.2): /api/skills/* and /api/projects
import { readFileSync, existsSync, writeFileSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { homedir } from 'node:os';

export function createSkillsRoutes({ spaDir, bus = null, router, isWithinDir }) {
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

  function sanitizeSkillSlug(raw) {
    const cleaned = String(raw || '').trim().replace(/[^a-zA-Z0-9._-]/g, '');
    if (!cleaned || cleaned === '.' || cleaned === '..' || cleaned.includes('..')) return '';
    return cleaned;
  }

  return async function handleSkillsRoutes(ctx) {
    const { req, res, path, url, send, readBody } = ctx;
    if (path !== '/api/projects' && !path.startsWith('/api/skills/')) {
      return false;
    }
      // GET /api/skills/search — 多页聚合 + 分类浏览 + 中文意图模型翻译检索 Vercel Labs skills.sh / agenticskills.io 注册表
      if (path === '/api/skills/search') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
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
          { send(200, {
            ok: true,
            query: rawQ,
            effectiveQuery: effectiveQ,
            translatedFrom,
            skills,
            count: skills.length,
            registry: 'multi-source',
          }); return true; }
        }
        { send(502, { ok: false, error: lastErr, skills: [] }); return true; }
      }
      // GET /api/skills/descs?ids=a,b,c — 批量回源 skills.sh 详情页抓真实简介（带磁盘缓存，并发 6）
      if (path === '/api/skills/descs') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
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
        { send(200, { ok: true, descs, zh }); return true; }
      }
      // POST /api/skills/pretranslate — 主动预翻译并落盘（幂等：命中缓存直接返回），供预热与"补翻译"按钮使用
      if (path === '/api/skills/pretranslate') {
        if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true; }
        if (!router) { send(503, { error: 'router not injected' }); return true; }
        const body = await readBody(req);
        let items = Array.isArray(body && body.items) ? body.items : [];
        if (!items.length && Array.isArray(body && body.ids)) {
          const dc = loadDescCache();
          items = body.ids.map(id => ({ id, text: (dc[id] && dc[id].d) || '' }));
        }
        items = items.filter(it => it && it.id && it.text).slice(0, 60);
        if (!items.length) { send(200, { ok: true, translations: {} }); return true; }
        try {
          const translations = await translateItems(items);
          { send(200, { ok: true, translations }); return true; }
        } catch (e) {
          { send(502, { ok: false, error: e.message, translations: {} }); return true; }
        }
      }
      // POST /api/skills/translate-cards — 可选模型批量将 Skill/专家描述翻译为中文
      if (path === '/api/skills/translate-cards') {
        if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true; }
        if (!router) { send(503, { error: 'router not injected' }); return true; }
        const body = await readBody(req);
        const items = Array.isArray(body?.items) ? body.items.slice(0, 20) : [];
        if (!items.length) { send(200, { ok: true, translations: {} }); return true; }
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
          { send(200, { ok: true, translations }); return true; }
        } catch (e) {
          { send(502, { ok: false, error: e.message, translations: {} }); return true; }
        }
      }
      // POST /api/skills/install — 拉取 SKILL.md 并安装到项目(.agy/skills/)或全局(~/.gemini/antigravity/skills/)，或生成会话注入指令
      if (path === '/api/skills/install') {
        if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true; }
        const body = await readBody(req);
        const slug = sanitizeSkillSlug(body?.slug || body?.name);
        const source = String(body?.source || 'vercel-labs/skills').trim();
        const scope = body?.scope === 'global' ? 'global' : 'project';
        const targetCwd = body?.cwd ? resolve(body.cwd) : resolve(spaDir);
        if (!slug) { send(400, { ok: false, error: 'skill slug required' }); return true; }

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
          { send(200, { ok: true, mode: 'session-inject', slug, fetchedFrom, skillMd: skillMd || null }); return true; }
        }

        // 落盘安装 SKILL.md 或 .agent/workflows/<slug>.md
        mkdirSync(baseSkillDir, { recursive: true });
        const targetFile = isWorkflow ? join(baseSkillDir, `${slug}.md`) : join(baseSkillDir, 'SKILL.md');
        const finalContent = skillMd || `---\nname: ${slug}\ndescription: Installed from ${repoPart} via HaGemi Crew\n---\n\n# ${slug}\n\nInstalled via \`npx skills add https://github.com/${repoPart} --skill ${slug}\`.\n`;
        writeFileSync(targetFile, finalContent, 'utf8');
        { send(200, {
          ok: true,
          slug,
          scope,
          eco: isWorkflow ? 'workflows' : 'skills',
          installedPath: targetFile,
          fetchedFrom: fetchedFrom || 'generated-stub',
          cliCommand: `npx skills add https://github.com/${repoPart} --skill ${slug}`,
        }); return true; }
      }
      // GET /api/skills/repo-meta?source=owner/repo — 获取项目详情统计（Stars/Forks/Updated/License/Author/CLI）
      if (path === '/api/skills/repo-meta') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
        const sp = new URL('http://localhost' + url).searchParams;
        const source = (sp.get('source') || '').trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '');
        if (!/^[\w.-]+\/[\w.-]+$/.test(source)) { send(400, { ok: false, error: 'invalid repo' }); return true; }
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
        { send(200, meta); return true; }
      }
      // GET /api/skills/stars?repos=a/b,c/d — 批量获取 GitHub Star 数（带 7 天缓存）
      if (path === '/api/skills/stars') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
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
        { send(200, { ok: true, stars }); return true; }
      }
      // GET /api/projects — 枚举本机常用工作区项目（默认当前项目）
      if (path === '/api/projects') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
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
        { send(200, { ok: true, current, projects: [...found.values()] }); return true; }
      }
      // GET /api/skills/installed?cwd=... — 扫描反重力全局 (~/.gemini/antigravity/skills) 与当前项目 (.agy/skills) 已装 Skills
      if (path === '/api/skills/installed') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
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
        { send(200, { ok: true, cwd: targetCwd.replace(/\\/g, '/'), global: globalSkills, project: projectSkills }); return true; }
      }
      // POST /api/skills/uninstall — 卸载项目或全局已安装的 Skill
      if (path === '/api/skills/uninstall') {
        if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true; }
        const body = await readBody(req);
        const slug = sanitizeSkillSlug(body?.slug);
        const scope = body?.scope === 'global' ? 'global' : 'project';
        const targetCwd = body?.cwd ? resolve(body.cwd) : resolve(spaDir);
        if (!slug) { send(400, { ok: false, error: 'skill slug required' }); return true; }
        const homeDir = process.env.HOME || process.env.USERPROFILE || '.';
        const baseDir = scope === 'global'
          ? join(homeDir, '.gemini', 'antigravity', 'skills')
          : join(targetCwd, '.agy', 'skills');
        const targetDir = join(baseDir, slug);
        // 纵深防御：rmSync recursive 属高危删除，除 sanitizeSkillSlug 外再校验 targetDir 必须位于 skills 基目录内
        if (typeof isWithinDir === 'function' && !isWithinDir(targetDir, baseDir)) {
          send(403, { ok: false, error: '非法 Skill 路径（越出 skills 基目录）' }); return true;
        }
        if (!existsSync(targetDir)) { send(404, { ok: false, error: '未找到已安装的 Skill 目录: ' + targetDir }); return true; }
        rmSync(targetDir, { recursive: true, force: true });
        { send(200, { ok: true, slug, scope, removedPath: targetDir.replace(/\\/g, '/') }); return true; }
      }
      // GET /api/skills/readme?source=...&slug=... — 拉取完整 SKILL.md 原文用于弹窗查看
      if (path === '/api/skills/readme') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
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
                { send(200, { ok: true, url: u, content: txt }); return true; }
              }
            }
          } catch {}
        }
        { send(404, { ok: false, error: '未找到公开 SKILL.md 文件' }); return true; }
      }
      // POST /api/skills/import-custom — 导入自定义 GitHub/URL/本地 SKILL.md（支持仅收藏或直接装入项目/全局）
      if (path === '/api/skills/import-custom') {
        if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true; }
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
        if (!slug) { send(400, { ok: false, error: '请填写 Skill 名称/Slug 或 GitHub 仓库' }); return true; }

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
        { send(200, {
          ok: true,
          skill: { id: `${repoPart || 'custom'}/${slug}`, slug, name, source: repoPart || 'custom', description: description || '自定义导入 Skill', installs: null, custom: true },
          installedPath,
        }); return true; }
      }
    return true;
  };
}
