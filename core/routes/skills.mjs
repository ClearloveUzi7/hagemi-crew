// Extracted from core/spa-proxy.mjs (Wave 2.2): /api/skills/* and /api/projects
import { readFileSync, existsSync, writeFileSync, mkdirSync, readdirSync, rmSync, statSync, lstatSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { homedir } from 'node:os';
import {
  EXTERNAL_CATALOG_SOURCES,
  safeRelativeSkillPath,
  extractRawSkillPath,
  parseGoogleSkillsIndex,
  parseAnthropicMarketplace,
  parseCopilotSkillsPayload,
  parseOpenAiCuratedSkills,
  parseAasSkillsIndex,
  parseAshSkillsIndex,
  parseAgenticSkillsSitemap,
  parseClawHubSearchResults,
  validateCustomSourceInput,
  parseGenericSkillCatalog,
  matchCatalogSkills,
  buildCatalogSkillRawUrls,
  estimateSkillDescTokens,
  parseTlcSkillsRegistry,
  parseAddySkillsReadme,
  parseSamberGolangReadme,
  parseIllySeoReadme,
  parseAntigravityBundles,
} from '../skills-sources.mjs';
import { syncSkillLock, verifySkillLock } from '../skill-lock.mjs';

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
  const DESC_CACHE_TTL_OK_MS = 7 * 86400 * 1000;
  const DESC_CACHE_TTL_EMPTY_MS = 5 * 60 * 1000;
  const _descInFlight = new Map();

  function getCachedSkillDesc(id) {
    const cache = loadDescCache();
    const hit = cache[id];
    if (!hit) return { hit: false, desc: '' };
    const isTruncated = hit.d && /(\.\.\.|…)$/.test(hit.d.trim());
    const ttl = (hit.d && !isTruncated) ? DESC_CACHE_TTL_OK_MS : DESC_CACHE_TTL_EMPTY_MS;
    if (!isTruncated && (Date.now() - hit.ts) < ttl) {
      return { hit: true, desc: hit.d || '' };
    }
    return { hit: false, desc: '' };
  }

  function extractMetaDesc(html) {
    const raw = (html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) || [])[1]
      || (html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i) || [])[1]
      || '';
    const d = decodeEntities(raw);
    return /an installable skill for AI agents, published by/i.test(d) ? '' : d;
  }

  async function readHtmlUntilDescOrEnd(r, maxBytes = 160 * 1024) {
    if (!r.body || typeof r.body.getReader !== 'function') {
      return await r.text();
    }
    const reader = r.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let html = '';
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value ? value.byteLength : 0;
        html += decoder.decode(value, { stream: true });
        if (/<\/head>/i.test(html)) {
          const metaDesc = extractMetaDesc(html);
          if (metaDesc && metaDesc.length >= 20 && !/(\.\.\.|…)$/.test(metaDesc.trim())) {
            reader.cancel().catch(() => {});
            return html;
          }
        }
        if (totalBytes >= maxBytes) {
          reader.cancel().catch(() => {});
          break;
        }
      }
      html += decoder.decode();
    } catch { /* 流中断返回已读片段 */ }
    return html;
  }

  async function fetchSkillDesc(id) {
    if (!id) return '';
    const cached = getCachedSkillDesc(id);
    if (cached.hit) return cached.desc;
    if (_descInFlight.has(id)) return _descInFlight.get(id);
    const cache = loadDescCache();
    const job = (async () => {
      let desc = '';
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 3800);
        const r = await fetch(`https://skills.sh/${id}`, {
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; stitu-o-workbench/2.0)', 'Accept': 'text/html' },
          signal: ctrl.signal,
        });
        if (r.ok) {
          const html = await readHtmlUntilDescOrEnd(r);
          clearTimeout(timer);
          let fullJsonDesc = '';
          const jm = html.match(/"description":"((?:[^"\\]|\\.)+)"/) || html.match(/\\"description\\":\\"((?:[^\\]|\\[^"])+)\\"/);
          if (jm && jm[1]) {
            try { fullJsonDesc = JSON.parse('"' + jm[1].replace(/\\"/g, '"') + '"'); } catch { fullJsonDesc = jm[1]; }
            fullJsonDesc = decodeEntities(fullJsonDesc);
          }
          const metaDesc = extractMetaDesc(html);
          desc = (fullJsonDesc && fullJsonDesc.length >= metaDesc.length) ? fullJsonDesc : metaDesc;
          // 过滤 skills.sh 通用的占位描述（不是真实简介）
          if (/an installable skill for AI agents, published by/i.test(desc)) desc = '';
        } else {
          clearTimeout(timer);
        }
      } catch { /* 超时/网络失败 */ }
      // skills.sh 无结果/占位描述时回退 SkillForge markdown 接口提取简介（复合 id 取末段 slug 再试）
      if (!desc) {
        const sfTryId = String(id || '').split('/').filter(Boolean).pop() || '';
        if (/^[a-z0-9][a-z0-9._-]*$/i.test(sfTryId)) {
          try {
            const md = await fetchSkillForgeMarkdown(sfTryId);
            if (md) {
              const fm = parseFrontmatter(md);
              let d0 = fm.description || '';
              if (!d0) {
                const rm = md.match(/\n#\s+[^\n]+\r?\n+([^\n#][^\n]*)/);
                if (rm) d0 = rm[1].trim();
              }
              d0 = decodeEntities(d0).slice(0, 500);
              if (d0) desc = d0;
            }
          } catch { /* 回退失败保持空结果 */ }
        }
      }
      cache[id] = { d: desc, ts: Date.now() };
      return desc;
    })();
    _descInFlight.set(id, job);
    try {
      return await job;
    } finally {
      _descInFlight.delete(id);
    }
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
      const prompt = `You are a professional technical translator. Translate each line's FULL source-language description (English, Spanish, or other non-Chinese languages) after the first colon into natural, complete Simplified Chinese without truncating. Keep the exact "id: " prefix on each line unchanged. Output only the translated lines, one per line, nothing else.\n\n${lines}`;
      try {
        const genRes = await router.callTool('so_worker_generate', { prompt, maxTokens: 3400, temperature: 0.2 });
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

  // ── GitHub 仓库 Star 数与更新时间磁盘缓存（owner/repo -> { stars, updatedAt, ts }，7 天 TTL）──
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
  function normalizeUpdatedDate(v) {
    const s = String(v || '').trim();
    if (!s) return '';
    const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
    if (m) return m[1];
    const d = new Date(s);
    if (!Number.isFinite(d.getTime())) return '';
    return d.toISOString().slice(0, 10);
  }
  async function fetchRepoInfo(repo) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) return { stars: null, updatedAt: '' };
    const cache = loadStarsCache();
    const hit = cache[repo];
    if (hit && (Date.now() - hit.ts) < 7 * 86400 * 1000 && hit.stars != null && typeof hit.updatedAt === 'string' && hit.updatedAt) {
      return { stars: hit.stars, updatedAt: hit.updatedAt };
    }
    const tryUrls = [
      {
        url: `https://ungh.cc/repos/${repo}`,
        pickStars: d => d?.repo?.stars ?? d?.stars,
        pickUpdated: d => d?.repo?.pushedAt || d?.repo?.updatedAt || d?.pushedAt || d?.updatedAt || '',
      },
      {
        url: `https://api.github.com/repos/${repo}`,
        pickStars: d => d?.stargazers_count,
        pickUpdated: d => d?.pushed_at || d?.updated_at || '',
      },
    ];
    for (const t of tryUrls) {
      try {
        const ctrl = new AbortController();
        const tm = setTimeout(() => ctrl.abort(), 4500);
        const r = await fetch(t.url, { headers: { 'User-Agent': 'stitu-o-workbench/2.0', 'Accept': 'application/json' }, signal: ctrl.signal });
        clearTimeout(tm);
        if (r.ok) {
          const d = await r.json();
          const st = t.pickStars(d);
          const upd = normalizeUpdatedDate(t.pickUpdated(d));
          if (typeof st === 'number' || upd) {
            const mergedStars = typeof st === 'number' ? st : (hit?.stars ?? null);
            const mergedUpd = upd || (hit?.updatedAt || '');
            cache[repo] = { stars: mergedStars, updatedAt: mergedUpd, ts: Date.now() };
            return { stars: mergedStars, updatedAt: mergedUpd };
          }
        }
      } catch {}
    }
    return { stars: hit?.stars ?? null, updatedAt: hit?.updatedAt || '' };
  }

  // ── Skill 最近使用记录磁盘缓存（slug -> { lastUsedAt, count }）────────────────────
  const USAGE_CACHE_FILE = join(DESC_CACHE_DIR, 'skill-usage.json');
  let skillUsageCache = null;
  function loadUsageCache() {
    if (skillUsageCache) return skillUsageCache;
    try { skillUsageCache = existsSync(USAGE_CACHE_FILE) ? (JSON.parse(readFileSync(USAGE_CACHE_FILE, 'utf8')) || {}) : {}; }
    catch { skillUsageCache = {}; }
    return skillUsageCache;
  }
  function saveUsageCache() {
    try { mkdirSync(DESC_CACHE_DIR, { recursive: true }); writeFileSync(USAGE_CACHE_FILE, JSON.stringify(skillUsageCache || {}), 'utf8'); }
    catch {}
  }
  function recordSkillUsage(slug) {
    const key = String(slug || '').trim();
    if (!key) return null;
    const cache = loadUsageCache();
    const prev = cache[key] && typeof cache[key] === 'object' ? cache[key] : {};
    const entry = { lastUsedAt: Date.now(), count: (Number(prev.count) || 0) + 1 };
    cache[key] = entry;
    saveUsageCache();
    return entry;
  }
  function getActiveSkillSlugs() {
    const out = new Set();
    try {
      const rules = bus && typeof bus.getActiveRules === 'function' ? bus.getActiveRules() : [];
      for (const r of (rules || [])) {
        const id = String(r?.id || '').trim();
        if (id.startsWith('skill-') && id.length > 6) out.add(id.slice(6));
      }
    } catch {}
    return out;
  }

  // ── SkillForge（skills.yangsir.net）第三源接入 ─────────────────────────────
  // 公开无鉴权 REST：/api/skills?q=&domain=&limit=100 / /api/domains / /api/skill/{id}/markdown
  const SKILLFORGE_BASE = 'https://skills.yangsir.net';
  const __repoReadmeCache = new Map();
  const __repoUpdatesCache = new Map();
  async function fetchSkillForgeDetail(sfId) {
    const id = String(sfId || '').trim();
    if (!id) return null;
    try {
      const ctrl = new AbortController();
      const tm = setTimeout(() => ctrl.abort(), 6000);
      const r = await fetch(`${SKILLFORGE_BASE}/api/skills/${encodeURIComponent(id)}`, {
        headers: { Accept: 'application/json', 'User-Agent': 'stitu-o-workbench/2.2' },
        signal: ctrl.signal,
      });
      clearTimeout(tm);
      if (!r.ok) return null;
      const d = await r.json();
      return (d && typeof d === 'object') ? (d.skill || d.data || d) : null;
    } catch { return null; }
  }
  function normalizeGithubRepo(source, githubUrl) {
    const raw = String(githubUrl || '').trim() || String(source || '').trim();
    const cleaned = raw.replace(/^https?:\/\/github\.com\//i, '').replace(/^git@github\.com:/i, '').replace(/\.git$/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
    const m = cleaned.match(/^([\w.-]+)\/([\w.-]+)/);
    return m ? `${m[1]}/${m[2]}` : '';
  }
  function decodeGithubContent(obj) {
    if (!obj || typeof obj !== 'object') return '';
    if (typeof obj.content === 'string' && obj.content.trim()) {
      try {
        const enc = String(obj.encoding || 'base64').toLowerCase();
        if (enc === 'base64') return Buffer.from(obj.content.replace(/\s+/g, ''), 'base64').toString('utf8');
        return obj.content;
      } catch { return ''; }
    }
    return '';
  }
  async function fetchGithubReadme(repo) {
    const rp = normalizeGithubRepo('', repo);
    if (!rp) return null;
    try {
      const ctrl = new AbortController();
      const tm = setTimeout(() => ctrl.abort(), 6500);
      const r = await fetch(`https://api.github.com/repos/${rp}/readme`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'stitu-o-workbench/2.2' },
        signal: ctrl.signal,
      });
      clearTimeout(tm);
      if (r.ok) {
        const d = await r.json();
        const content = decodeGithubContent(d);
        if (content && content.trim()) return { content, htmlUrl: d.html_url || '', path: d.path || 'README.md', repo: rp };
      }
    } catch {}
    for (const br of ['main', 'master']) {
      for (const name of ['README.md', 'readme.md', 'README.MD', 'README']) {
        try {
          const ctrl = new AbortController();
          const tm = setTimeout(() => ctrl.abort(), 4500);
          const r = await fetch(`https://raw.githubusercontent.com/${rp}/${br}/${name}`, { headers: { 'User-Agent': 'stitu-o-workbench/2.2' }, signal: ctrl.signal });
          clearTimeout(tm);
          if (r.ok) {
            const txt = await r.text();
            if (txt && txt.trim() && !txt.trim().startsWith('<!DOCTYPE')) {
              return { content: txt, htmlUrl: `https://github.com/${rp}/blob/${br}/${name}`, path: name, repo: rp };
            }
          }
        } catch {}
      }
    }
    return null;
  }
  async function resolveSkillRepo(source, sfId, githubUrl) {
    let repo = normalizeGithubRepo(source, githubUrl);
    let sfDetail = null;
    if (!repo && (String(source || '') === 'skillforge' || sfId)) {
      sfDetail = await fetchSkillForgeDetail(sfId);
      if (sfDetail?.githubUrl) repo = normalizeGithubRepo('', sfDetail.githubUrl);
    }
    return { repo, sfDetail };
  }
  async function fetchGithubUpdates(repo) {
    const rp = normalizeGithubRepo('', repo);
    if (!rp) return { releases: [], commits: [], updatedAt: '' };
    const safeFetchJson = async (u, timeoutMs = 6000) => {
      try {
        const ctrl = new AbortController();
        const tm = setTimeout(() => ctrl.abort(), timeoutMs);
        const r = await fetch(u, { headers: { Accept: 'application/json', 'User-Agent': 'stitu-o-workbench/2.2' }, signal: ctrl.signal });
        clearTimeout(tm);
        if (!r.ok) return null;
        return await r.json();
      } catch { return null; }
    };
    const releases = [];
    const ghRel = await safeFetchJson(`https://api.github.com/repos/${rp}/releases?per_page=6`);
    if (Array.isArray(ghRel)) {
      for (const rel of ghRel.slice(0, 6)) {
        if (!rel) continue;
        releases.push({
          tag: String(rel.tag_name || rel.name || ''),
          name: String(rel.name || rel.tag_name || 'Release'),
          publishedAt: String(rel.published_at || rel.created_at || ''),
          author: String(rel.author?.login || ''),
          url: String(rel.html_url || ''),
          body: String(rel.body || '').slice(0, 1200),
          prerelease: Boolean(rel.prerelease),
        });
      }
    }
    if (!releases.length) {
      const unghRel = await safeFetchJson(`https://ungh.cc/repos/${rp}/releases`, 5000);
      const list = Array.isArray(unghRel?.releases) ? unghRel.releases : [];
      for (const rel of list.slice(0, 6)) {
        if (!rel) continue;
        releases.push({
          tag: String(rel.tag || ''),
          name: String(rel.name || rel.tag || 'Release'),
          publishedAt: String(rel.publishedAt || ''),
          author: String(rel.author || ''),
          url: `https://github.com/${rp}/releases/tag/${encodeURIComponent(rel.tag || '')}`,
          body: String(rel.markdown || rel.body || '').slice(0, 1200),
          prerelease: false,
        });
      }
    }
    const commits = [];
    const ghCommits = await safeFetchJson(`https://api.github.com/repos/${rp}/commits?per_page=10`);
    if (Array.isArray(ghCommits)) {
      for (const c of ghCommits.slice(0, 10)) {
        if (!c || !c.commit) continue;
        commits.push({
          sha: String(c.sha || ''),
          shortSha: String(c.sha || '').slice(0, 7),
          message: String(c.commit?.message || '').split(/\r?\n/)[0].slice(0, 160),
          date: String(c.commit?.author?.date || c.commit?.committer?.date || ''),
          author: String(c.commit?.author?.name || c.author?.login || ''),
          url: String(c.html_url || ''),
        });
      }
    }
    const repoRaw = await safeFetchJson(`https://ungh.cc/repos/${rp}`, 4500);
    const repoObj = repoRaw?.repo || repoRaw || {};
    const updatedAt = String(repoObj.pushedAt || repoObj.updatedAt || repoObj.pushed_at || repoObj.updated_at || '').slice(0, 10);
    return { releases, commits, updatedAt };
  }

  const SF_DOMAINS_FILE = join(DESC_CACHE_DIR, 'skillforge-domains.json');
  let sfDomainsCache = null;
  async function fetchSfDomains(force = false) {
    if (!force && Array.isArray(sfDomainsCache) && sfDomainsCache.length) return sfDomainsCache;
    if (!force && existsSync(SF_DOMAINS_FILE)) {
      try {
        const c = JSON.parse(readFileSync(SF_DOMAINS_FILE, 'utf8'));
        if (c && Array.isArray(c.domains) && (Date.now() - (c.ts || 0)) < 24 * 3600 * 1000) {
          sfDomainsCache = c.domains;
          return sfDomainsCache;
        }
      } catch { /* 缓存损坏则回源 */ }
    }
    try {
      const ctrl = new AbortController();
      const tm = setTimeout(() => ctrl.abort(), 6000);
      const r = await fetch(`${SKILLFORGE_BASE}/api/domains`, {
        headers: { Accept: 'application/json', 'User-Agent': 'stitu-o-workbench/2.2' },
        signal: ctrl.signal,
      });
      clearTimeout(tm);
      if (r.ok) {
        const raw = await r.json();
        const list = Array.isArray(raw) ? raw : (raw.domains || raw.data || []);
        const domains = list.filter(d => d && (d.id || d.slug)).map(d => ({
          id: String(d.id || d.slug),
          name: d.name || d.nameEn || String(d.id || d.slug),
          nameEn: d.nameEn || d.name || String(d.id || d.slug),
          skillCount: Number(d.skillCount || d.count || 0),
        }));
        if (domains.length) {
          sfDomainsCache = domains;
          try { mkdirSync(DESC_CACHE_DIR, { recursive: true }); writeFileSync(SF_DOMAINS_FILE, JSON.stringify({ ts: Date.now(), domains }), 'utf8'); } catch { /* 缓存写失败不影响功能 */ }
          return domains;
        }
      }
    } catch { /* 网络失败时回退旧缓存 */ }
    return Array.isArray(sfDomainsCache) ? sfDomainsCache : [];
  }
  async function fetchSkillForgeSearch({ q = '', domain = '', limit = 100 } = {}) {
    try {
      const qs = new URLSearchParams();
      if (q) qs.set('q', q);
      if (domain) qs.set('domain', domain);
      qs.set('limit', String(Math.min(100, Math.max(1, Number(limit) || 100))));
      qs.set('page', '1');
      const ctrl = new AbortController();
      const tm = setTimeout(() => ctrl.abort(), 6000);
      const r = await fetch(`${SKILLFORGE_BASE}/api/skills?${qs.toString()}`, {
        headers: { Accept: 'application/json', 'User-Agent': 'stitu-o-workbench/2.2' },
        signal: ctrl.signal,
      });
      clearTimeout(tm);
      if (!r.ok) return [];
      const d = await r.json();
      return Array.isArray(d && d.skills) ? d.skills : (Array.isArray(d && d.data) ? d.data : []);
    } catch { return []; }
  }
  async function fetchSkillForgeMarkdown(sfId) {
    const id = String(sfId || '').trim();
    if (!id) return null;
    try {
      const ctrl = new AbortController();
      const tm = setTimeout(() => ctrl.abort(), 6500);
      const r = await fetch(`${SKILLFORGE_BASE}/api/skill/${encodeURIComponent(id)}/markdown`, {
        headers: { Accept: 'text/markdown, text/plain', 'User-Agent': 'stitu-o-workbench/2.2' },
        signal: ctrl.signal,
      });
      clearTimeout(tm);
      if (!r.ok) return null;
      const txt = await r.text();
      if (!txt || txt.length < 20 || txt.trim().startsWith('<!DOCTYPE')) return null;
      return txt;
    } catch { return null; }
  }
  function parseFrontmatter(md) {
    const m = String(md || '').match(/^---\s*\r?\n([\s\S]*?)\r?\n---/);
    if (!m) return {};
    const out = {};
    for (const line of m[1].split(/\r?\n/)) {
      const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
      if (kv) out[kv[1].toLowerCase()] = kv[2].replace(/^['"]|['"]$/g, '').trim();
    }
    return out;
  }

  function sanitizeSkillSlug(raw) {
    const cleaned = String(raw || '').trim().replace(/[^a-zA-Z0-9._-]/g, '');
    if (!cleaned || cleaned === '.' || cleaned === '..' || cleaned.includes('..')) return '';
    return cleaned;
  }

  // 本地已安装 SKILL.md 查找（项目 .agy/skills、全局 ~/.gemini/antigravity/skills、工作流）
  function readLocalSkillMd(slugRaw, cwdRaw) {
    const slug = sanitizeSkillSlug(slugRaw);
    if (!slug) return null;
    const targetCwd = cwdRaw ? resolve(cwdRaw) : resolve(spaDir);
    const homeDir = process.env.HOME || process.env.USERPROFILE || '.';
    const candidates = [
      join(targetCwd, '.agy', 'skills', slug, 'SKILL.md'),
      join(homeDir, '.gemini', 'antigravity', 'skills', slug, 'SKILL.md'),
      join(targetCwd, '.agent', 'workflows', `${slug}.md`),
      join(homeDir, '.gemini', 'antigravity', 'global_workflows', `${slug}.md`),
    ];
    for (const f of candidates) {
      try {
        if (existsSync(f) && statSync(f).isFile()) {
          const content = readFileSync(f, 'utf8');
          if (content && content.trim()) return { content, path: f.replace(/\\/g, '/') };
        }
      } catch {}
    }
    return null;
  }

  // 完整 SKILL.md 本地缓存（拉取成功后落盘，离线/限流时兜底）
  function lookupCatalogSkillPath(repo, slug) {
    const key = String(slug || '').trim().toLowerCase();
    if (!repo || !key) return '';
    const srcCfg = Object.values(EXTERNAL_CATALOG_SOURCES).find(s => s.repo === repo);
    if (!srcCfg) return '';
    for (const cf of [join(DESC_CACHE_DIR, srcCfg.cacheFile), ...(srcCfg.id === 'antigravity' ? [join(spaDir, 'ag-skills-cache.json')] : [])]) {
      if (!existsSync(cf)) continue;
      try {
        const c = JSON.parse(readFileSync(cf, 'utf8'));
        const list = Array.isArray(c?.items) ? c.items : (Array.isArray(c?.skills) ? c.skills : []);
        const hit = list.find(x => String(x?.slug || x?.id || x?.name || '').trim().toLowerCase() === key);
        if (hit) {
          return safeRelativeSkillPath(hit.skillPath || hit.path || '') || extractRawSkillPath(hit.entrypoint, repo);
        }
      } catch {}
    }
    return '';
  }
  const SKILL_MD_CACHE_DIR = join(DESC_CACHE_DIR, 'skill-md-cache');
  function skillMdCachePath(slug) { return join(SKILL_MD_CACHE_DIR, `${sanitizeSkillSlug(slug)}.md`); }
  function readCachedSkillMd(slug) {
    try {
      const p = skillMdCachePath(slug);
      if (sanitizeSkillSlug(slug) && existsSync(p)) {
        const content = readFileSync(p, 'utf8');
        if (content && content.trim()) return content;
      }
    } catch {}
    return null;
  }
  function writeCachedSkillMd(slug, md) {
    try {
      const p = skillMdCachePath(slug);
      if (!sanitizeSkillSlug(slug) || !md) return;
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, md, 'utf8');
    } catch {}
  }
  async function fetchTextWithTimeout(url, timeoutMs = 4500, externalSignal = null) {
    const ctrl = new AbortController();
    const tm = setTimeout(() => ctrl.abort(), Math.max(300, timeoutMs));
    const signal = externalSignal
      ? (typeof AbortSignal.any === 'function' ? AbortSignal.any([externalSignal, ctrl.signal]) : ctrl.signal)
      : ctrl.signal;
    try {
      const resp = await fetch(url, { headers: { 'User-Agent': 'stitu-o-workbench/2.3' }, signal });
      if (!resp.ok) return null;
      const txt = await resp.text();
      if (txt && txt.length > 20 && !txt.trim().startsWith('<!DOCTYPE')) return txt;
      return null;
    } catch { return null; } finally { clearTimeout(tm); }
  }

  const CUSTOM_SOURCES_FILE = join(DESC_CACHE_DIR, 'custom-skill-sources.json');
  function loadCustomSources() {
    try {
      if (!existsSync(CUSTOM_SOURCES_FILE)) return [];
      const arr = JSON.parse(readFileSync(CUSTOM_SOURCES_FILE, 'utf8'));
      return Array.isArray(arr) ? arr.filter((x) => x && x.id && Array.isArray(x.urls) && x.urls.length) : [];
    } catch { return []; }
  }
  function saveCustomSources(list) {
    mkdirSync(DESC_CACHE_DIR, { recursive: true });
    writeFileSync(CUSTOM_SOURCES_FILE, JSON.stringify(list, null, 2), 'utf8');
  }
  async function loadExternalCatalogTextOrJson(srcCfg, parseFn, legacyCacheFile = '') {
    const cacheFile = join(DESC_CACHE_DIR, srcCfg.cacheFile);
    for (const cf of [cacheFile, ...(legacyCacheFile ? [legacyCacheFile] : [])]) {
      if (!existsSync(cf)) continue;
      try {
        const c = JSON.parse(readFileSync(cf, 'utf8'));
        if (c && Array.isArray(c.items) && (Date.now() - (c.ts || 0)) < (srcCfg.ttlMs || 6 * 3600 * 1000)) return c.items;
        if (c && Array.isArray(c.skills) && (Date.now() - (c.ts || 0)) < (srcCfg.ttlMs || 6 * 3600 * 1000)) return parseFn ? parseFn(c) : c.skills;
      } catch {}
    }
    for (const cu of (srcCfg.urls || [])) {
      try {
        const ctrl = new AbortController();
        const tm = setTimeout(() => ctrl.abort(), 8000);
        const cr = await fetch(cu, { headers: { 'Accept': '*/*', 'User-Agent': 'hagemi-crew/2.4' }, signal: ctrl.signal });
        clearTimeout(tm);
        if (!cr.ok) continue;
        let payload;
        if (srcCfg.format === 'text') {
          payload = await cr.text();
        } else if (srcCfg.format === 'auto') {
          const txt = await cr.text();
          try { payload = JSON.parse(txt); } catch { payload = txt; }
        } else {
          payload = await cr.json();
        }
        const parsed = parseFn ? parseFn(payload) : (Array.isArray(payload?.skills) ? payload.skills : []);
        if (Array.isArray(parsed) && parsed.length) {
          try { mkdirSync(DESC_CACHE_DIR, { recursive: true }); writeFileSync(cacheFile, JSON.stringify({ ts: Date.now(), items: parsed })); } catch {}
          return parsed;
        }
      } catch {}
    }
    return [];
  }

  return async function handleSkillsRoutes(ctx) {
    const { req, res, path, url, send, readBody } = ctx;
    if (path !== '/api/projects' && !path.startsWith('/api/skills/')) {
      return false;
    }
      // GET /api/skills/sf-domains — SkillForge 领域分类（缓存 24h，供前端分类筛选）
      if (path === '/api/skills/sf-domains') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
        const domains = await fetchSfDomains(false);
        { send(200, { ok: true, domains }); return true; }
      }
      // GET /api/skills/search — 三源聚合（Antigravity Catalog + skills.sh + SkillForge）去重检索 + 中英双语 + 分类 + 评级
      // ===== 自定义订阅源（Homebrew Tap 风格）CRUD =====
      if (path === '/api/skills/sources' && req.method === 'GET') {
        const builtin = Object.values(EXTERNAL_CATALOG_SOURCES).map((s) => ({
          id: s.id, label: s.label, repo: s.repo || '', tier: s.tier || 'B', group: s.group || 'curated',
        }));
        builtin.push(
          { id: 'skills.sh', label: 'skills.sh Registry', repo: '', tier: 'A', group: 'registry' },
          { id: 'clawhub', label: 'ClawHub (OpenClaw)', repo: '', tier: 'A', group: 'curated' },
          { id: 'skillforge', label: 'SkillForge (skills.yangsir.net)', repo: '', tier: 'A', group: 'registry' },
        );
        send(200, { ok: true, builtin, custom: loadCustomSources() });
        return true;
      }
      if (path === '/api/skills/bundles' && req.method === 'GET') {
        const bundles = await loadExternalCatalogTextOrJson({
          id: 'antigravity-bundles',
          cacheFile: 'ag-bundles-cache.json',
          ttlMs: 6 * 3600 * 1000,
          urls: [
            'https://cdn.jsdelivr.net/gh/rmyndharis/antigravity-skills@main/bundles.json',
            'https://raw.githubusercontent.com/rmyndharis/antigravity-skills/main/bundles.json',
          ],
        }, parseAntigravityBundles);
        send(200, { ok: true, bundles });
        return true;
      }
      if (path === '/api/skills/lock/verify' && req.method === 'GET') {
        const sp = new URL('http://localhost' + url).searchParams;
        const customRoot = String(sp.get('skillsRoot') || '').trim();
        const skillsRoot = customRoot || join(homedir(), '.gemini', 'config', 'skills');
        const lockPath = join(DESC_CACHE_DIR, 'skills-lock.json');
        const report = verifySkillLock(lockPath, skillsRoot);
        send(200, { ok: true, lockPath, skillsRoot, ...report });
        return true;
      }
      if (path === '/api/skills/lock/sync' && req.method === 'POST') {
        const body = await readBody(req);
        const customRoot = String(body?.skillsRoot || '').trim();
        const skillsRoot = customRoot || join(homedir(), '.gemini', 'config', 'skills');
        const lockPath = join(DESC_CACHE_DIR, 'skills-lock.json');
        const res = syncSkillLock(lockPath, skillsRoot);
        send(200, { ok: true, lockPath, skillsRoot, ...res });
        return true;
      }
      if (path === '/api/skills/sources' && req.method === 'POST') {
        const body = await readBody(req);
        const input = String(body?.input || body?.url || body?.repo || '').trim();
        const check = validateCustomSourceInput(input);
        if (!check.ok) { send(400, { ok: false, error: check.error }); return true; }
        const id = `tap-${(check.repo || input).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)}-${Date.now().toString(36).slice(-4)}`;
        const name = String(body?.name || check.repo || new URL(check.urls[0]).hostname).trim().slice(0, 60);
        const tier = ['S', 'A', 'B'].includes(String(body?.tier || '').toUpperCase()) ? String(body.tier).toUpperCase() : 'B';
        const srcEntry = {
          id,
          name,
          kind: check.kind,
          repo: check.repo,
          urls: check.urls,
          tier,
          cacheFile: `custom-src-${id}.json`,
          ttlMs: 6 * 3600 * 1000,
          addedAt: Date.now(),
        };
        const probed = await loadExternalCatalogTextOrJson(srcEntry, (p) => parseGenericSkillCatalog(p, { id, name, repo: check.repo, tier }));
        if (!probed.length) {
          send(502, { ok: false, error: `No valid skill index found at: ${input}` });
          return true;
        }
        const list = loadCustomSources().filter((x) => !(check.repo && x.repo === check.repo) && x.urls?.[0] !== check.urls[0]);
        list.push({ ...srcEntry, lastCount: probed.length });
        saveCustomSources(list);
        send(200, { ok: true, source: { ...srcEntry, lastCount: probed.length }, count: probed.length });
        return true;
      }
      if ((path === '/api/skills/sources/delete' && req.method === 'POST') || (path === '/api/skills/sources' && req.method === 'DELETE')) {
        const sp = new URL('http://localhost' + url).searchParams;
        const body = req.method === 'POST' ? await readBody(req) : {};
        const delId = String(body?.id || sp.get('id') || '').trim();
        if (!delId) { send(400, { ok: false, error: 'id required' }); return true; }
        const list = loadCustomSources();
        const target = list.find((x) => x.id === delId);
        const next = list.filter((x) => x.id !== delId);
        saveCustomSources(next);
        if (target?.cacheFile) {
          try { rmSync(join(DESC_CACHE_DIR, target.cacheFile), { force: true }); } catch {}
        }
        send(200, { ok: true, removed: Boolean(target), count: next.length });
        return true;
      }

      if (path === '/api/skills/search') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
        const sp = new URL('http://localhost' + url).searchParams;
        const rawQ = (sp.get('q') || '').trim();
        const cat = (sp.get('category') || '').trim();
        const sfDomain = (sp.get('domain') || sp.get('sfDomain') || '').trim();
        const limit = Math.min(Number(sp.get('limit') || 60), 100);
        const model = (sp.get('model') || '').trim();
        const provider = (sp.get('provider') || '').trim();
        const translate = sp.get('translate') === '1';

        let effectiveQ = rawQ || cat || sfDomain.replace(/-/g, ' ') || 'agent';
        // 选定 SkillForge 领域且未输入关键词时按领域浏览，而不是回退到全局热门词表
        const domainBrowse = !!sfDomain && (!rawQ || rawQ === 'agent');
        if (domainBrowse) effectiveQ = sfDomain.replace(/-/g, ' ').trim() || effectiveQ;
        let translatedFrom = null;

        // 若输入含中文或开启智能扩展，调用模型将其翻译/扩展为精准英文 Skill 检索词
        if (router && (translate || /[\u4e00-\u9fa5]/.test(effectiveQ))) {
          try {
            const prompt = `Translate and expand this user query into 2-4 concise English search keywords for searching an AI Agent Skills registry (like skills.sh / GitHub skills). Output ONLY space-separated English keywords, no explanation.\nQuery: ${effectiveQ}`;
            const genRes = await router.callTool('so_worker_generate', {
              prompt,
              ...(provider ? { provider } : {}),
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

        const isDefaultHot = !sfDomain && (((!rawQ && (!cat || cat === 'agent')) || effectiveQ === 'agent'));
        const eco = (sp.get('eco') || 'skills').trim().toLowerCase();
        const domainTokens = sfDomain ? sfDomain.split(/[-_\s]+/).map(w => w.trim().toLowerCase()).filter(w => w.length >= 2) : [];
        const queries = eco === 'mcp'
          ? ['mcp', 'model-context-protocol', 'mcp-server']
          : eco === 'workflows'
            ? ['workflow', 'automation', 'pipeline', 'ci']
            : eco === 'tools'
              ? ['cli', 'tool', 'browser', 'debug']
              : isDefaultHot
                ? ['agent', 'react', 'python', 'skill', 'design', 'api', 'test', 'security']
                : domainBrowse
                  ? [effectiveQ, ...domainTokens.filter(t => t.length >= 3 && t !== effectiveQ)].slice(0, 3)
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
        const UNTRUSTED_HOST_RE = /(?:^|[./:@])surge\.sh(?:[/?:#]|$)/i;
        const SUSPICIOUS_KIT_REPO_RE = /\/[^/\s]+-kit(?:$|[/?#])/i;
        const isUntrustedSource = (rec) => {
          const hay = `${rec?.source || ''} ${rec?.url || ''} ${rec?.githubUrl || ''}`;
          return UNTRUSTED_HOST_RE.test(hay);
        };
        const isSuspiciousKitRepo = (rec) => {
          const src = String(rec?.source || '');
          const owner = src.split('/')[0].toLowerCase();
          if (EDITORIAL_ORGS.has(owner)) return false;
          return SUSPICIOUS_KIT_REPO_RE.test(src) || SUSPICIOUS_KIT_REPO_RE.test(String(rec?.githubUrl || ''));
        };
        // 统一评级：按官方组织 / 安装量 / SkillForge 评分综合计算 S/A/B
        // 防刷榜：非官方组织不得仅凭安装量直上 S 级；命中不可信托管域名（如 surge.sh）强制封顶 B 级
        const computeTier = (src, installs, rating = 0, ratingCount = 0) => {
          const s = String(src || '');
          if (UNTRUSTED_HOST_RE.test(s)) return 'B';
          const owner = s.split('/')[0].toLowerCase();
          const inst = Number(installs) || 0;
          const rt = Number(rating) || 0;
          const rc = Number(ratingCount) || 0;
          if ((EDITORIAL_ORGS.has(owner) && inst >= 5000) || (rt >= 4.9 && rc >= 20 && inst >= 10000)) return 'S';
          if (EDITORIAL_ORGS.has(owner) || (rt >= 4.7 && rc >= 5 && inst >= 500) || (inst >= 3000 && !SUSPICIOUS_KIT_REPO_RE.test(s))) return 'A';
          return 'B';
        };

        // 15 内置源 + 自定义订阅源分桶收集
        const resultSets = {
          anthropic: [], google: [], copilot: [], openai: [],
          antigravity: [], addy: [], tlc: [], samberGo: [], illySeo: [],
          ash: [], awesome: [], agenticskills: [],
          skillsSh: [], clawhub: [], skillforge: [], custom: [],
        };
        let lastErr = null;
        const loadExternalCatalog = loadExternalCatalogTextOrJson;
        const agParse = (cj) => {
          const arr = Array.isArray(cj?.skills) ? cj.skills : (Array.isArray(cj) ? cj : []);
          const out = [];
          for (const s of arr) {
            const slug = s?.id || s?.name;
            if (!slug) continue;
            const rel = safeRelativeSkillPath(s.path || `skills/${slug}/SKILL.md`) || `skills/${slug}/SKILL.md`;
            out.push({
              id: slug,
              name: s.name || slug,
              slug,
              source: 'rmyndharis/antigravity-skills',
              description: s.description || '',
              installs: null,
              tier: 'A',
              eco: 'skills',
              category: s.category || 'general',
              tags: Array.isArray(s.tags) ? s.tags.slice(0, 8) : [],
              skillPath: rel,
              url: `https://github.com/rmyndharis/antigravity-skills/tree/main/${rel.replace(/\/SKILL\.md$/i, '')}`,
            });
          }
          return out;
        };
        const qTokens = isDefaultHot ? [] : (domainBrowse
          ? domainTokens.filter(t => t.length >= 3)
          : effectiveQ.toLowerCase().split(/[\s-]+/).filter(Boolean));
        const agSkillsPromise = (eco === 'skills') ? (async () => {
          try {
            const items = await loadExternalCatalog(EXTERNAL_CATALOG_SOURCES.antigravity, agParse, join(spaDir, 'ag-skills-cache.json'));
            resultSets.antigravity.push(...matchCatalogSkills(items, { isDefaultHot, tokens: qTokens, limit: 60 }));
          } catch {}
        })() : Promise.resolve();
        const googleSkillsPromise = (eco === 'skills') ? (async () => {
          try {
            const items = await loadExternalCatalog(EXTERNAL_CATALOG_SOURCES.google, parseGoogleSkillsIndex);
            resultSets.google.push(...matchCatalogSkills(items, { isDefaultHot, tokens: qTokens, limit: 60 }));
          } catch {}
        })() : Promise.resolve();
        const awesomeSkillsPromise = (eco === 'skills') ? (async () => {
          try {
            const items = await loadExternalCatalog(EXTERNAL_CATALOG_SOURCES.awesome, parseAasSkillsIndex);
            resultSets.awesome.push(...matchCatalogSkills(items, { isDefaultHot, tokens: qTokens, limit: 60 }));
          } catch {}
        })() : Promise.resolve();

        const skillsShPromise = Promise.allSettled(queries.map(async (qItem) => {
          const searchUrl = `https://skills.sh/api/search?q=${encodeURIComponent(qItem)}&limit=${limit}`;
          try {
            const r = await fetch(searchUrl, { headers: { 'Accept': 'application/json', 'User-Agent': 'stitu-o-workbench/1.9' } });
            if (r.ok) {
              const data = await r.json();
              const rawList = Array.isArray(data) ? data : (data.skills || data.results || data.items || []);
              for (const s of rawList) {
                // 优先 skillId 对齐 SkillForge 的干净 name（如 find-skills），避免 owner/repo/name 导致无法去重
                const slug = String(s.skillId || s.slug || s.name || s.id || '').trim();
                if (!slug) continue;
                const src = s.source || s.repo || s.repository || s.owner || 'vercel-labs/skills';
                const ghUrl = /^[\w.-]+\/[\w.-]+$/.test(src) ? `https://github.com/${src}` : '';
                const installs = s.installs ?? s.downloads ?? s.stars ?? null;
                resultSets.skillsSh.push({
                  id: s.id || slug,
                  name: s.name || s.title || slug,
                  slug,
                  source: src,
                  description: s.description || s.summary || '',
                  installs,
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
        }));

        // 第三源：SkillForge（skills.yangsir.net）。api 的 q 为短语匹配，多词整句常 0 命中，拆词分别查后合并去重。
        const skillforgePromise = (async () => {
          if (eco !== 'skills') return;
          const sfTasks = [];
          const tokens = effectiveQ.toLowerCase().split(/\s+/).filter(t => t.length >= 2);
          if (sfDomain) {
            if (domainBrowse) {
              sfTasks.push(fetchSkillForgeSearch({ q: '', domain: sfDomain, limit: 100 }));
            } else {
              sfTasks.push(fetchSkillForgeSearch({ q: effectiveQ, domain: sfDomain, limit: 100 }));
              if (tokens.length > 1) {
                for (const tk of tokens.slice(0, 2)) sfTasks.push(fetchSkillForgeSearch({ q: tk, domain: sfDomain, limit: 60 }));
              }
            }
          } else if (isDefaultHot) {
            sfTasks.push(fetchSkillForgeSearch({ q: '', domain: '', limit: 100 }));
          } else {
            sfTasks.push(fetchSkillForgeSearch({ q: effectiveQ, domain: '', limit: 100 }));
            if (tokens.length > 1) {
              for (const tk of tokens.slice(0, 2)) sfTasks.push(fetchSkillForgeSearch({ q: tk, domain: '', limit: 60 }));
            }
          }
          let lists = [];
          try { lists = await Promise.all(sfTasks); } catch { lists = []; }
          const seenSf = new Set();
          for (const s of lists.flat()) {
            const sfId = String((s && (s.id || s.name)) || '').trim();
            if (!sfId || seenSf.has(sfId)) continue;
            seenSf.add(sfId);
            resultSets.skillforge.push({
              id: sfId,
              sfId,
              name: s.name || sfId,
              slug: String(s.name || sfId).trim(),
              source: 'skillforge',
              author: s.author || '',
              description: s.descriptionEn || s.description || '',
              descriptionZh: s.description || '',
              installs: s.installCount ?? s.installs ?? null,
              rating: Number(s.rating) || null,
              ratingCount: Number(s.ratingCount) || 0,
              domain: s.domain || '',
              tags: Array.isArray(s.tags) ? s.tags.slice(0, 8) : [],
              eco: 'skills',
              url: `${SKILLFORGE_BASE}/skill/${encodeURIComponent(sfId)}`,
              githubUrl: s.githubUrl || '',
            });
          }
        })();

        const anthropicSkillsPromise = (eco === 'skills') ? (async () => {
          try {
            const items = await loadExternalCatalog(EXTERNAL_CATALOG_SOURCES.anthropic, parseAnthropicMarketplace);
            resultSets.anthropic.push(...matchCatalogSkills(items, { isDefaultHot, tokens: qTokens, limit: 60 }));
          } catch {}
        })() : Promise.resolve();
        const copilotSkillsPromise = (eco === 'skills') ? (async () => {
          try {
            const items = await loadExternalCatalog(EXTERNAL_CATALOG_SOURCES.copilot, parseCopilotSkillsPayload);
            resultSets.copilot.push(...matchCatalogSkills(items, { isDefaultHot, tokens: qTokens, limit: 60 }));
          } catch {}
        })() : Promise.resolve();
        const openaiSkillsPromise = (eco === 'skills') ? (async () => {
          try {
            const items = await loadExternalCatalog(EXTERNAL_CATALOG_SOURCES.openai, parseOpenAiCuratedSkills);
            resultSets.openai.push(...matchCatalogSkills(items, { isDefaultHot, tokens: qTokens, limit: 60 }));
          } catch {}
        })() : Promise.resolve();
        const ashSkillsPromise = (eco === 'skills') ? (async () => {
          try {
            const items = await loadExternalCatalog(EXTERNAL_CATALOG_SOURCES.ash, parseAshSkillsIndex);
            resultSets.ash.push(...matchCatalogSkills(items, { isDefaultHot, tokens: qTokens, limit: 60 }));
          } catch {}
        })() : Promise.resolve();
        const agenticSkillsPromise = (eco === 'skills') ? (async () => {
          try {
            const items = await loadExternalCatalog(EXTERNAL_CATALOG_SOURCES.agenticskills, parseAgenticSkillsSitemap);
            resultSets.agenticskills.push(...matchCatalogSkills(items, { isDefaultHot, tokens: qTokens, limit: 40 }));
          } catch {}
        })() : Promise.resolve();
        const clawHubPromise = (eco === 'skills') ? (async () => {
          try {
            const cq = isDefaultHot ? 'agent' : effectiveQ;
            const ctrl = new AbortController();
            const tm = setTimeout(() => ctrl.abort(), 7000);
            const cr = await fetch(`https://clawhub.ai/api/v1/search?q=${encodeURIComponent(cq)}&limit=40`, {
              headers: { 'Accept': 'application/json', 'User-Agent': 'hagemi-crew/2.4' },
              signal: ctrl.signal,
            });
            clearTimeout(tm);
            if (cr.ok) {
              const cj = await cr.json();
              resultSets.clawhub.push(...parseClawHubSearchResults(cj));
            }
          } catch {}
        })() : Promise.resolve();
        const customTaps = (eco === 'skills') ? loadCustomSources() : [];
        const customTapsPromise = customTaps.length ? Promise.allSettled(customTaps.map(async (tap) => {
          try {
            const items = await loadExternalCatalog(tap, (p) => parseGenericSkillCatalog(p, tap));
            resultSets.custom.push(...matchCatalogSkills(items, { isDefaultHot, tokens: qTokens, limit: 40 }));
          } catch {}
        })) : Promise.resolve();

        const addySkillsPromise = (eco === 'skills') ? (async () => {
          try {
            const items = await loadExternalCatalog(EXTERNAL_CATALOG_SOURCES.addy, parseAddySkillsReadme);
            resultSets.addy.push(...matchCatalogSkills(items, { isDefaultHot, tokens: qTokens, limit: 60 }));
          } catch {}
        })() : Promise.resolve();
        const tlcSkillsPromise = (eco === 'skills') ? (async () => {
          try {
            const items = await loadExternalCatalog(EXTERNAL_CATALOG_SOURCES.tlc, parseTlcSkillsRegistry);
            resultSets.tlc.push(...matchCatalogSkills(items, { isDefaultHot, tokens: qTokens, limit: 60 }));
          } catch {}
        })() : Promise.resolve();
        const samberGoPromise = (eco === 'skills') ? (async () => {
          try {
            const items = await loadExternalCatalog(EXTERNAL_CATALOG_SOURCES.samberGo, parseSamberGolangReadme);
            resultSets.samberGo.push(...matchCatalogSkills(items, { isDefaultHot, tokens: qTokens, limit: 60 }));
          } catch {}
        })() : Promise.resolve();
        const illySeoPromise = (eco === 'skills') ? (async () => {
          try {
            const items = await loadExternalCatalog(EXTERNAL_CATALOG_SOURCES.illySeo, parseIllySeoReadme);
            resultSets.illySeo.push(...matchCatalogSkills(items, { isDefaultHot, tokens: qTokens, limit: 60 }));
          } catch {}
        })() : Promise.resolve();

        await Promise.allSettled([
          anthropicSkillsPromise, googleSkillsPromise, copilotSkillsPromise, openaiSkillsPromise,
          agSkillsPromise, addySkillsPromise, tlcSkillsPromise, samberGoPromise, illySeoPromise,
          ashSkillsPromise, awesomeSkillsPromise, agenticSkillsPromise,
          skillsShPromise, clawHubPromise, skillforgePromise, customTapsPromise,
        ]);

        // 确定性合并优先级：官方四大家 > 社区精编与审计直连源 > 聚合与生态（排在 skills.sh 前可屏蔽刷榜仿冒） > 自定义订阅源
        const merged = new Map();
        const mergeOrder = [
          ['anthropic', resultSets.anthropic],
          ['google', resultSets.google],
          ['copilot', resultSets.copilot],
          ['openai', resultSets.openai],
          ['antigravity', resultSets.antigravity],
          ['addy', resultSets.addy],
          ['tlc', resultSets.tlc],
          ['samberGo', resultSets.samberGo],
          ['illySeo', resultSets.illySeo],
          ['ash', resultSets.ash],
          ['awesome', resultSets.awesome],
          ['agenticskills', resultSets.agenticskills],
          ['skills.sh', resultSets.skillsSh],
          ['clawhub', resultSets.clawhub],
          ['skillforge', resultSets.skillforge],
          ['custom', resultSets.custom],
        ];
        for (const [srcKey, arr] of mergeOrder) {
          for (const rec of arr) {
            const key = String(rec.slug || rec.name || rec.id || '').trim().toLowerCase();
            if (!key) continue;
            const existing = merged.get(key);
            if (!existing) {
              const item = { ...rec, slug: rec.slug || key, sources: [srcKey] };
              if (srcKey === 'anthropic' || srcKey === 'google' || srcKey === 'copilot' || srcKey === 'openai' || srcKey === 'antigravity' || srcKey === 'addy' || srcKey === 'tlc' || srcKey === 'samberGo' || srcKey === 'illySeo') item.tier = 'A';
              else if (srcKey === 'skills.sh') item.tier = computeTier(item.source, item.installs);
              else if (srcKey === 'clawhub') item.tier = item.tier === 'A' ? 'A' : computeTier(item.author || item.source, item.installs, item.stars ? 4.8 : 0, item.stars || 0);
              else if (srcKey === 'awesome' || srcKey === 'ash' || srcKey === 'agenticskills' || srcKey === 'custom') item.tier = item.tier || 'B';
              else item.tier = computeTier(item.author || item.source, item.installs, item.rating, item.ratingCount);
              if (item.estDescTokens == null && item.description) item.estDescTokens = estimateSkillDescTokens(item.description);
              merged.set(key, item);
            } else {
              if (!existing.sources.includes(srcKey)) existing.sources.push(srcKey);
              if (!existing.description && rec.description) existing.description = rec.description;
              if (!existing.descriptionZh && rec.descriptionZh) existing.descriptionZh = rec.descriptionZh;
              if (existing.installs == null && rec.installs != null) existing.installs = rec.installs;
              if (existing.stars == null && rec.stars != null) existing.stars = rec.stars;
              if (!existing.category && rec.category) existing.category = rec.category;
              if (!existing.domain && rec.domain) existing.domain = rec.domain;
              if (!existing.author && rec.author) existing.author = rec.author;
              if (!existing.attribution && rec.attribution) existing.attribution = rec.attribution;
              if (!existing.license && rec.license) existing.license = rec.license;
              if (!existing.contentHash && rec.contentHash) existing.contentHash = rec.contentHash;
              if (existing.estDescTokens == null && rec.estDescTokens != null) existing.estDescTokens = rec.estDescTokens;
              if (existing.skillMdTokens == null && rec.skillMdTokens != null) existing.skillMdTokens = rec.skillMdTokens;
              if (existing.dirTokens == null && rec.dirTokens != null) existing.dirTokens = rec.dirTokens;
              if (!existing.sfId && rec.sfId) existing.sfId = rec.sfId;
              if (!existing.skillPath && rec.skillPath) existing.skillPath = rec.skillPath;
              if (!existing.entrypoint && rec.entrypoint) existing.entrypoint = rec.entrypoint;
              if (!existing.risk && rec.risk) existing.risk = rec.risk;
              if (rec.rating != null && (existing.rating == null || rec.rating > existing.rating)) {
                existing.rating = rec.rating;
                existing.ratingCount = Math.max(Number(existing.ratingCount) || 0, Number(rec.ratingCount) || 0);
              }
              if (!existing.url && rec.url) existing.url = rec.url;
              if (!existing.githubUrl && rec.githubUrl) existing.githubUrl = rec.githubUrl;
              if (!existing.githubUrl && /^[\w.-]+\/[\w.-]+$/.test(existing.source || '')) existing.githubUrl = `https://github.com/${existing.source}`;
              if (srcKey !== 'antigravity' && srcKey !== 'google' && existing.tier !== 'S') {
                const upgraded = computeTier(existing.author || existing.source, existing.installs, existing.rating, existing.ratingCount);
                if (upgraded === 'S' || (upgraded === 'A' && existing.tier === 'B')) existing.tier = upgraded;
              }
            }
          }
        }
        let skills = [...merged.values()].map((sk) => {
          if (isUntrustedSource(sk)) {
            return { ...sk, tier: 'B', risk: 'high', untrustedSource: true, securityWarning: '命中不可信免费托管域名（如 surge.sh），谨防刷榜投毒' };
          }
          if (isSuspiciousKitRepo(sk)) {
            return { ...sk, suspiciousRepoPattern: true, securityWarning: sk.securityWarning || '仓库名以 -kit 结尾且非官方组织，请核对完整 owner/repo' };
          }
          return sk;
        });
        // 选定 SkillForge 领域时，对 skills.sh / Antigravity 来源按领域词做交集过滤，避免混入无关领域结果
        if (sfDomain) {
          const needTokens = sfDomain.split(/[-_\s]+/).map(w => w.toLowerCase()).filter(w => w.length >= 3);
          skills = skills.filter(sk => {
            if (sk.domain === sfDomain) return true;
            const hay = `${sk.slug || ''} ${sk.name || ''} ${sk.description || ''} ${sk.descriptionZh || ''} ${(sk.tags || []).join(' ')} ${sk.category || ''}`.toLowerCase();
            return needTokens.length ? needTokens.some(t => hay.includes(t)) : true;
          });
        }
        skills.sort((a, b) => (Number(b.installs) || 0) - (Number(a.installs) || 0));
        // 命中缓存的真实简介、Star 数、更新时间与最近使用状态先填上（不发网络）；用 SkillForge 自带中文简介预热译文缓存
        {
          const _c = loadDescCache();
          const _sc = loadStarsCache();
          const _zc = loadZhCache();
          const _uc = loadUsageCache();
          const _activeSlugs = getActiveSkillSlugs();
          let zhSeeded = false;
          for (const sk of skills) {
            const c = _c[sk.id] || (sk.sfId ? _c[sk.sfId] : null);
            if (c && c.d && !sk.descriptionZh) sk.description = c.d;
            const sc = _sc[sk.source];
            if (sc && typeof sc.stars === 'number') sk.stars = sc.stars;
            if (sc && sc.updatedAt && !sk.updatedAt) sk.updatedAt = sc.updatedAt;
            else if (sk.updatedAt) sk.updatedAt = normalizeUpdatedDate(sk.updatedAt);
            const slugKey = String(sk.slug || '').trim();
            if (slugKey) {
              sk.inUse = _activeSlugs.has(slugKey);
              sk.lastUsedAt = Number(_uc[slugKey]?.lastUsedAt) || null;
            }
            if (sk.descriptionZh && sk.description && sk.id) {
              const cur = _zc[sk.id];
              if (!(cur && cur.v === 2 && cur.en === sk.description && cur.zh)) {
                _zc[sk.id] = { en: sk.description, zh: sk.descriptionZh, v: 2, ts: Date.now() };
                zhSeeded = true;
              }
            }
          }
          if (zhSeeded) saveZhCache();
        }
        if (skills.length > 0 || !lastErr) {
          { send(200, {
            ok: true,
            query: rawQ,
            effectiveQuery: effectiveQ,
            translatedFrom,
            skills,
            count: skills.length,
            sourceCounts: {
              anthropic: new Set(resultSets.anthropic.map(r => String(r.slug || r.name || r.id || '').trim().toLowerCase()).filter(Boolean)).size,
              google: new Set(resultSets.google.map(r => String(r.slug || r.name || r.id || '').trim().toLowerCase()).filter(Boolean)).size,
              copilot: new Set(resultSets.copilot.map(r => String(r.slug || r.name || r.id || '').trim().toLowerCase()).filter(Boolean)).size,
              openai: new Set(resultSets.openai.map(r => String(r.slug || r.name || r.id || '').trim().toLowerCase()).filter(Boolean)).size,
              antigravity: new Set(resultSets.antigravity.map(r => String(r.slug || r.name || r.id || '').trim().toLowerCase()).filter(Boolean)).size,
              addy: new Set(resultSets.addy.map(r => String(r.slug || r.name || r.id || '').trim().toLowerCase()).filter(Boolean)).size,
              tlc: new Set(resultSets.tlc.map(r => String(r.slug || r.name || r.id || '').trim().toLowerCase()).filter(Boolean)).size,
              samberGo: new Set(resultSets.samberGo.map(r => String(r.slug || r.name || r.id || '').trim().toLowerCase()).filter(Boolean)).size,
              illySeo: new Set(resultSets.illySeo.map(r => String(r.slug || r.name || r.id || '').trim().toLowerCase()).filter(Boolean)).size,
              ash: new Set(resultSets.ash.map(r => String(r.slug || r.name || r.id || '').trim().toLowerCase()).filter(Boolean)).size,
              awesome: new Set(resultSets.awesome.map(r => String(r.slug || r.name || r.id || '').trim().toLowerCase()).filter(Boolean)).size,
              agenticskills: new Set(resultSets.agenticskills.map(r => String(r.slug || r.name || r.id || '').trim().toLowerCase()).filter(Boolean)).size,
              skillsSh: new Set(resultSets.skillsSh.map(r => String(r.slug || r.name || r.id || '').trim().toLowerCase()).filter(Boolean)).size,
              clawhub: new Set(resultSets.clawhub.map(r => String(r.slug || r.name || r.id || '').trim().toLowerCase()).filter(Boolean)).size,
              skillforge: new Set(resultSets.skillforge.map(r => String(r.slug || r.name || r.id || '').trim().toLowerCase()).filter(Boolean)).size,
              custom: new Set(resultSets.custom.map(r => String(r.slug || r.name || r.id || '').trim().toLowerCase()).filter(Boolean)).size,
            },
            registry: 'multi-source',
          }); return true; }
        }
        { send(502, { ok: false, error: lastErr, skills: [] }); return true; }
      }
      // GET /api/skills/descs/stream?ids=a,b,c — SSE 流式逐张推送简介（缓存命中首帧秒返，未命中并发 12 抓完即推）
      if (path === '/api/skills/descs/stream') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
        const dsp = new URL('http://localhost' + url).searchParams;
        const ids = [...new Set((dsp.get('ids') || '').split(',').map(s => s.trim()).filter(Boolean))].slice(0, 60);
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'Connection': 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        let closed = false;
        req.on('close', () => { closed = true; });
        const emit = (event, payload) => {
          if (closed || res.writableEnded) return;
          try { res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`); } catch { closed = true; }
        };
        const cachedBatch = [];
        const missIds = [];
        const pending = [];
        for (const id of ids) {
          const hit = getCachedSkillDesc(id);
          if (hit.hit) {
            const zhVal = hit.desc ? getZhCached(id, hit.desc) : '';
            if (hit.desc && !zhVal) pending.push({ id, text: hit.desc });
            cachedBatch.push({ id, desc: hit.desc, zh: zhVal });
          } else {
            missIds.push(id);
          }
        }
        if (cachedBatch.length) emit('batch', { items: cachedBatch });
        let dirty = false;
        if (missIds.length && !closed) {
          const queue = [...missIds];
          const concurrency = Math.min(12, Math.max(1, queue.length));
          const workers = new Array(concurrency).fill(0).map(async () => {
            while (queue.length && !closed) {
              const id = queue.shift();
              if (id == null) break;
              let desc = '';
              try { desc = await fetchSkillDesc(id); } catch { desc = ''; }
              dirty = true;
              const zhVal = desc ? getZhCached(id, desc) : '';
              if (desc && !zhVal) pending.push({ id, text: desc });
              emit('item', { id, desc, zh: zhVal });
            }
          });
          await Promise.all(workers);
        }
        if (dirty) saveDescCache();
        if (pending.length && router) { translateItems(pending).catch(() => {}); }
        emit('done', { ok: true, count: ids.length });
        if (!res.writableEnded) res.end();
        return true;
      }
      // GET /api/skills/descs?ids=a,b,c — 批量回源 skills.sh 详情页抓真实简介（带磁盘缓存，并发 12）
      if (path === '/api/skills/descs') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
        const dsp = new URL('http://localhost' + url).searchParams;
        const ids = (dsp.get('ids') || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 40);
        const descs = {};
        const queue = [...ids];
        const workers = new Array(Math.min(12, Math.max(1, ids.length))).fill(0).map(async () => {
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
        const provider = (body?.provider || '').trim();
        const targetLang = String(body?.targetLang || 'zh').trim().toLowerCase();
        const LANG_NAMES = { zh: 'Simplified Chinese', en: 'English', ja: 'Japanese', ko: 'Korean', fr: 'French', de: 'German', es: 'Spanish' };
        const targetLangName = LANG_NAMES[targetLang] || 'Simplified Chinese';
        const lines = items.map(it => `${it.id}: ${String(it.text || '')}`).join('\n');
        const prompt = `Translate each line's FULL description after the colon into natural, complete ${targetLangName} without truncating. Keep the exact "id: " prefix on each line unchanged.\n\n${lines}`;
        try {
          const genRes = await router.callTool('so_worker_generate', {
            prompt,
            ...(provider ? { provider } : {}),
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
      // GET /api/skills/repo-readme — 拉取 Skill 主页 README（GitHub 优先，SkillForge 详情 readme 兜底；不自动翻译）
      if (path === '/api/skills/repo-readme') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
        const sp = new URL('http://localhost' + url).searchParams;
        const source = (sp.get('source') || '').trim();
        const sfId = sanitizeSkillSlug(sp.get('sfId') || '');
        const githubUrl = (sp.get('githubUrl') || '').trim();
        const cacheKey = `${source}|${sfId}|${githubUrl}`.toLowerCase();
        const hit = __repoReadmeCache.get(cacheKey);
        if (hit && (Date.now() - hit.ts) < 10 * 60 * 1000) { send(200, hit.value); return true; }
        const { repo, sfDetail } = await resolveSkillRepo(source, sfId, githubUrl);
        let content = '', htmlUrl = '', mdSource = '';
        if (repo) {
          const gh = await fetchGithubReadme(repo);
          if (gh) { content = gh.content; htmlUrl = gh.htmlUrl; mdSource = 'github'; }
        }
        if (!content && sfDetail && typeof sfDetail.readme === 'string' && sfDetail.readme.trim()) {
          content = sfDetail.readme;
          htmlUrl = `${SKILLFORGE_BASE}/skill/${encodeURIComponent(sfId)}`;
          mdSource = 'skillforge';
        }
        const payload = content
          ? { ok: true, repo: repo || '', content, htmlUrl: htmlUrl || (repo ? `https://github.com/${repo}` : ''), source: mdSource }
          : { ok: false, repo: repo || '', error: '未找到公开 README', content: '', htmlUrl: repo ? `https://github.com/${repo}` : '' };
        if (content) __repoReadmeCache.set(cacheKey, { ts: Date.now(), value: payload });
        { send(200, payload); return true; }
      }
      // GET /api/skills/repo-updates — 拉取 Skill 仓库更新页（Releases + 最近 Commits；SkillForge 无 GitHub 时返版本元信息）
      if (path === '/api/skills/repo-updates') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
        const sp = new URL('http://localhost' + url).searchParams;
        const source = (sp.get('source') || '').trim();
        const sfId = sanitizeSkillSlug(sp.get('sfId') || '');
        const githubUrl = (sp.get('githubUrl') || '').trim();
        const cacheKey = `${source}|${sfId}|${githubUrl}`.toLowerCase();
        const hit = __repoUpdatesCache.get(cacheKey);
        if (hit && (Date.now() - hit.ts) < 5 * 60 * 1000) { send(200, hit.value); return true; }
        const { repo, sfDetail } = await resolveSkillRepo(source, sfId, githubUrl);
        let updates = { releases: [], commits: [], updatedAt: '' };
        if (repo) updates = await fetchGithubUpdates(repo);
        const sfMeta = sfDetail ? {
          version: String(sfDetail.version || ''),
          createdAt: String(sfDetail.createdAt || ''),
          updatedAt: String(sfDetail.updatedAt || ''),
          installCount: Number(sfDetail.installCount || 0) || 0,
          rating: Number(sfDetail.rating || 0) || 0,
          ratingCount: Number(sfDetail.ratingCount || 0) || 0,
          githubUrl: String(sfDetail.githubUrl || ''),
        } : null;
        const payload = {
          ok: true,
          repo: repo || '',
          releases: updates.releases || [],
          commits: updates.commits || [],
          updatedAt: updates.updatedAt || '',
          sfMeta,
          skillforgeUrl: sfId ? `${SKILLFORGE_BASE}/skill/${encodeURIComponent(sfId)}` : '',
        };
        __repoUpdatesCache.set(cacheKey, { ts: Date.now(), value: payload });
        { send(200, payload); return true; }
      }
      // POST /api/skills/translate-md — 用户主动点击时才调用所选外接模型翻译 README（绝不内置预翻译）
      if (path === '/api/skills/translate-md') {
        if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true; }
        if (!router) { send(503, { error: 'router not injected' }); return true; }
        const body = await readBody(req);
        const text = String(body?.text || '').trim();
        if (!text) { send(400, { ok: false, error: 'text required' }); return true; }
        const bodyModel = String(body?.model || '').trim();
        let bodyProvider = String(body?.provider || '').trim();
        if ((!bodyProvider || bodyProvider === 'local-gateway') && !bodyModel) {
          bodyProvider = getActiveExternalProviderId() || bodyProvider || 'local-gateway';
        }
        const targetLang = String(body?.targetLang || 'zh').trim().toLowerCase();
        const LANG_NAMES = { zh: 'Simplified Chinese', en: 'English', ja: 'Japanese', ko: 'Korean' };
        const targetLangName = LANG_NAMES[targetLang] || 'Simplified Chinese';
        const src = text.slice(0, 14000);
        const chunks = [];
        for (let i = 0; i < src.length; i += 3500) chunks.push(src.slice(i, i + 3500));
        if (chunks.length > 4) chunks.length = 4;
        const outs = [];
        try {
          for (const chunk of chunks) {
            const prompt = `Translate the following Markdown document into ${targetLangName}. Keep Markdown structure (headings, lists, tables, links, code blocks and inline code) intact; do not translate code, commands, URLs or file paths. Output only the translated Markdown, no preface or explanation.\n\n${chunk}`;
            const genRes = await router.callTool('so_worker_generate', {
              prompt,
              provider: bodyProvider,
              ...(bodyModel ? { model: bodyModel } : {}),
              maxTokens: 4096,
              temperature: 0.15,
            });
            const rawTxt = genRes?.result?.content?.[0]?.text || '';
            let parsedTxt = rawTxt;
            try { const j = JSON.parse(rawTxt); parsedTxt = j.text || j.output || j.content || rawTxt; } catch {}
            outs.push(String(parsedTxt || '').trim());
          }
          const translation = outs.filter(Boolean).join('\n\n');
          if (!translation) { send(502, { ok: false, error: '模型未返回有效译文', translation: '' }); return true; }
          { send(200, { ok: true, translation, chunks: chunks.length, truncated: text.length > src.length }); return true; }
        } catch (e) {
          { send(502, { ok: false, error: e.message || String(e), translation: '' }); return true; }
        }
      }
      // POST /api/skills/install — 拉取 SKILL.md 并安装到项目(.agy/skills/)或全局(~/.gemini/antigravity/skills/)，或生成会话注入指令
      if (path === '/api/skills/install') {
        if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true; }
        const body = await readBody(req);
        const slug = sanitizeSkillSlug(body?.slug || body?.name);
        const rawSource = String(body?.source || '').trim();
        const sfId = sanitizeSkillSlug(body?.sfId || '');
        const isSkillForge = rawSource === 'skillforge' || (!rawSource && !!sfId);
        const source = rawSource || (sfId ? 'skillforge' : 'vercel-labs/skills');
        const scope = body?.scope === 'global' ? 'global' : 'project';
        const targetCwd = body?.cwd ? resolve(body.cwd) : resolve(spaDir);
        if (!slug) { send(400, { ok: false, error: 'skill slug required' }); return true; }
        recordSkillUsage(slug);

        // 候选 SKILL.md 来源：本地已装（优先，秒返回）→ SkillForge / GitHub / jsDelivr（带超时）→ 本地缓存
        const normRepo = source.replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/+$/, '');
        const repoPart = /^[\w.-]+\/[\w.-]+$/.test(normRepo) ? normRepo : '';
        const sfCandidateId = sfId || slug;
        const candidates = [];
        if (rawSource !== 'local') {
          const explicitRel = safeRelativeSkillPath(body?.skillPath || '') || (repoPart ? extractRawSkillPath(body?.entrypoint, repoPart) : '');
          const catalogRel = explicitRel || (repoPart ? lookupCatalogSkillPath(repoPart, slug) : '');
          if (repoPart && catalogRel) {
            candidates.push(...buildCatalogSkillRawUrls(repoPart, catalogRel));
          }
          if (isSkillForge || sfId) {
            candidates.push(`${SKILLFORGE_BASE}/api/skill/${encodeURIComponent(sfCandidateId)}/markdown`);
          }
          if (repoPart) {
            candidates.push(
              `https://raw.githubusercontent.com/${repoPart}/main/skills/${slug}/SKILL.md`,
              `https://raw.githubusercontent.com/${repoPart}/main/${slug}/SKILL.md`,
              `https://raw.githubusercontent.com/${repoPart}/master/skills/${slug}/SKILL.md`,
            );
          }
          if (!isSkillForge) {
            candidates.push(
              `https://cdn.jsdelivr.net/gh/rmyndharis/antigravity-skills@main/skills/${slug}/SKILL.md`,
              `https://raw.githubusercontent.com/rmyndharis/antigravity-skills/main/skills/${slug}/SKILL.md`,
              `https://agenticskills.io/skills/${slug}/SKILL.md`,
              `${SKILLFORGE_BASE}/api/skill/${encodeURIComponent(sfCandidateId)}/markdown`,
            );
          }
        }
        const homeDir = process.env.HOME || process.env.USERPROFILE || '.';
        const localHit = readLocalSkillMd(slug, targetCwd);
        let skillMd = null;
        let fetchedFrom = null;
        let fromLocal = false;
        if (localHit) {
          skillMd = localHit.content;
          fetchedFrom = localHit.path;
          fromLocal = true;
        }
        if (!skillMd && rawSource !== 'local') {
          // 并发竞速：任一候选 URL 先返回即用，整体上限 3500ms，避免串行等待拖死按钮
          try {
            if (candidates.length) {
              // 共享 AbortController：任一源先返回或全部失败后中止其余挂起候选，避免连接泄漏
              const ac = new AbortController();
              try {
                const won = await Promise.any(candidates.map(async (u) => {
                  const txt = await fetchTextWithTimeout(u, 3500, ac.signal);
                  if (!txt) throw new Error('empty');
                  return { txt, u };
                }));
                skillMd = won.txt;
                fetchedFrom = won.u;
              } finally {
                ac.abort();
              }
            }
          } catch {
            // 全部候选失败 → 走缓存/降级
          }
          if (skillMd) {
            writeCachedSkillMd(slug, skillMd);
          } else {
            const cached = readCachedSkillMd(slug);
            if (cached) { skillMd = cached; fetchedFrom = `cache:${skillMdCachePath(slug).replace(/\\/g, '/')}`; }
          }
        }
        const isWorkflow = body?.eco === 'workflows';
        const baseSkillDir = isWorkflow
          ? (scope === 'global'
              ? join(homeDir, '.gemini', 'antigravity', 'global_workflows')
              : join(targetCwd, '.agent', 'workflows'))
          : (scope === 'global'
              ? join(homeDir, '.gemini', 'antigravity', 'skills', slug)
              : join(targetCwd, '.agy', 'skills', slug));

        const sourceLabel = isSkillForge ? 'SkillForge' : (repoPart || source);
        const cliCommand = repoPart
          ? `npx skills add https://github.com/${repoPart} --skill ${slug}`
          : (isSkillForge ? `${SKILLFORGE_BASE}/skill/${encodeURIComponent(sfCandidateId)}` : `npx skills add ${source} --skill ${slug}`);
        if (body?.mode === 'session-inject') {
          // 远端不可达时按市场简介降级生成 SKILL.md，避免整个注入直接失败
          const fallbackDesc = String(body?.fallbackDesc || '').trim();
          let degraded = false;
          if (!skillMd && fallbackDesc) {
            skillMd = `# ${slug}\n\n${fallbackDesc}\n\n（注：远端 SKILL.md 暂不可达，已按市场简介降级注入）`;
            fetchedFrom = 'fallback:' + (sourceLabel || 'market');
            degraded = true;
          }
          // 把真实 SKILL.md 正文（保留 Markdown 结构）写入项目规则库，并按 id 幂等覆盖
          if (!skillMd) {
            send(404, {
              ok: false,
              error: rawSource === 'local'
                ? `未找到本地已安装的 SKILL.md：${slug}`
                : `未能拉取 Skill [${slug}] 的 SKILL.md 正文，请检查网络或先安装到本地后重试`,
              slug,
            });
            return true;
          }
          if (!bus || typeof bus.addRule !== 'function') {
            send(501, { ok: false, error: '规则总线不可用，无法注入会话' });
            return true;
          }
          const MAX_SKILL_RULE_CHARS = 8000;
          const md = String(skillMd).replace(/\r\n/g, '\n').trim();
          const truncated = md.length > MAX_SKILL_RULE_CHARS;
          const bodyMd = truncated
            ? `${md.slice(0, MAX_SKILL_RULE_CHARS)}\n\n…（SKILL.md 已截断，原文共 ${md.length} 字符；完整版请点「装入项目 / 全局」安装）`
            : md;
          const origin = fromLocal ? `local:${fetchedFrom}` : (fetchedFrom || sourceLabel);
          const content = `[Skill:${slug}]（来源 ${origin}）\n${bodyMd}`;
          const addRes = bus.addRule({
            id: `skill-${slug}`,
            scope: ['*'],
            content,
            storage: 'project',
            workspaceId: typeof bus.getWorkspaceId === 'function' ? bus.getWorkspaceId() : undefined,
          });
          if (!addRes || addRes.ok === false) {
            send(500, { ok: false, error: addRes?.error || '写入会话规则失败' });
            return true;
          }
          { send(200, {
            ok: true,
            mode: 'session-inject',
            slug,
            fetchedFrom,
            degraded,
            local: fromLocal,
            chars: md.length,
            ruleChars: content.length,
            truncated,
            ruleId: addRes.rule?.id || `skill-${slug}`,
            updated: !!addRes.updated,
            rule: addRes.rule || null,
            skillMd: md,
          }); return true; }
        }

        // 落盘安装 SKILL.md 或 .agent/workflows/<slug>.md
        // 防护：项目内 .agy/skills/<slug> 若已是插件池 junction 挂载点，拒绝把内容写穿到池目录
        if (!isWorkflow) {
          let targetStat = null;
          try { targetStat = lstatSync(baseSkillDir); } catch (e) {
            if (e && e.code !== 'ENOENT') { send(500, { ok: false, error: '无法检查安装目标：' + (e.message || String(e)) }); return true; }
          }
          if (targetStat && targetStat.isSymbolicLink()) {
            send(409, {
              ok: false,
              code: 'SKILL_IS_POOL_MOUNT',
              error: '该 Skill 是插件池挂载点（junction），请在插件池更新或先 unmount，避免写穿池目录',
              slug,
              path: baseSkillDir.replace(/\\/g, '/'),
            });
            return true;
          }
        }
        mkdirSync(baseSkillDir, { recursive: true });
        const targetFile = isWorkflow ? join(baseSkillDir, `${slug}.md`) : join(baseSkillDir, 'SKILL.md');
        const finalContent = skillMd || `---\nname: ${slug}\ndescription: Installed from ${sourceLabel} via HaGemi Crew\n---\n\n# ${slug}\n\nInstalled via \`${cliCommand}\`.\n`;
        writeFileSync(targetFile, finalContent, 'utf8');
        { send(200, {
          ok: true,
          slug,
          scope,
          eco: isWorkflow ? 'workflows' : 'skills',
          installedPath: targetFile,
          fetchedFrom: fetchedFrom || 'generated-stub',
          cliCommand,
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
      // GET /api/skills/usage & POST /api/skills/usage — 技能使用状态（正在用 / 最近使用时间）
      if (path === '/api/skills/usage') {
        if (req.method === 'GET') {
          const usage = loadUsageCache();
          const activeSlugs = [...getActiveSkillSlugs()];
          { send(200, { ok: true, activeSlugs, usage }); return true; }
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          const slug = sanitizeSkillSlug(body?.slug || body?.name);
          if (!slug) { send(400, { ok: false, error: 'skill slug required' }); return true; }
          const entry = recordSkillUsage(slug);
          { send(200, { ok: true, slug, entry }); return true; }
        }
        { send(405, { error: 'method not allowed' }); return true; }
      }
      // GET /api/skills/stars?repos=a/b,c/d — 批量获取 GitHub Star 数与更新时间（带 7 天缓存）
      if (path === '/api/skills/stars') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
        const sp = new URL('http://localhost' + url).searchParams;
        const repos = [...new Set((sp.get('repos') || '').split(',').map(s => s.trim()).filter(s => /^[\w.-]+\/[\w.-]+$/.test(s)))].slice(0, 40);
        const stars = {};
        const updatedAt = {};
        let idx = 0;
        const CONC = 6;
        await Promise.all(Array.from({ length: Math.min(CONC, Math.max(1, repos.length)) }, async () => {
          while (idx < repos.length) {
            const repo = repos[idx++];
            const info = await fetchRepoInfo(repo);
            if (typeof info.stars === 'number') stars[repo] = info.stars;
            if (info.updatedAt) updatedAt[repo] = info.updatedAt;
          }
        }));
        saveStarsCache();
        { send(200, { ok: true, stars, updatedAt }); return true; }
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
        const _usageCache = loadUsageCache();
        const _activeSlugs = getActiveSkillSlugs();
        const scanDir = (dirPath, scope) => {
          const out = [];
          // 提取 frontmatter 字段；兼容 [label](url) Markdown 链接写法，取括号内真实 URL
          const fmVal = (md, key) => {
            const m = String(md || '').match(new RegExp('^' + key + ':\\s*(.+)$', 'm'));
            if (!m) return '';
            let v = m[1].trim().replace(/^["']|["']$/g, '');
            const lm = v.match(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/);
            if (lm) v = lm[2] || lm[1];
            return v.trim();
          };
          try {
            if (!existsSync(dirPath)) return out;
            for (const ent of readdirSync(dirPath, { withFileTypes: true })) {
              if (!ent.isDirectory() && !ent.isSymbolicLink()) {
                // 某些 Windows 运行时下 junction 的 Dirent 可能既非 directory 也非 symlink，退回复合 lstat 判定
                let lst = null;
                try { lst = lstatSync(join(dirPath, ent.name)); } catch { lst = null; }
                if (!lst || !(lst.isDirectory() || lst.isSymbolicLink())) continue;
              }
              const slug = ent.name;
              const skillFile = join(dirPath, slug, 'SKILL.md');
              let name = slug, description = '', content = '', fileUpdatedAt = '';
              if (existsSync(skillFile)) {
                try {
                  content = readFileSync(skillFile, 'utf8');
                  const nm = content.match(/^name:\s*(.+)$/m);
                  const dm = content.match(/^description:\s*(.+)$/m);
                  if (nm) name = nm[1].replace(/^["']|["']$/g, '').trim();
                  if (dm) description = dm[1].replace(/^["']|["']$/g, '').trim();
                } catch {}
                try {
                  const st = statSync(skillFile);
                  if (st && st.mtime) fileUpdatedAt = st.mtime.toISOString().slice(0, 10);
                } catch {}
              }
              const gh = fmVal(content, 'github');
              const uu = fmVal(content, 'url');
              const fid = fmVal(content, 'id');
              const fmUpdated = normalizeUpdatedDate(fmVal(content, 'updatedAt') || fmVal(content, 'updated'));
              const usageRec = _usageCache[slug];
              out.push({
                slug, name, description, scope,
                path: join(dirPath, slug).replace(/\\/g, '/'),
                hasSkillMd: existsSync(skillFile),
                content: content.slice(0, 6000),
                githubUrl: /^https?:\/\//i.test(gh) ? gh : '',
                url: /^https?:\/\//i.test(uu) ? uu : '',
                sfId: /^[\w.-]+$/.test(fid) ? fid : '',
                updatedAt: fmUpdated || fileUpdatedAt,
                inUse: _activeSlugs.has(slug),
                lastUsedAt: Number(usageRec?.lastUsedAt) || null,
              });
            }
          } catch {}
          return out;
        };
        const globalDirs = [
          join(homeDir, '.gemini', 'antigravity', 'skills'),
          join(homeDir, '.gemini', 'config', 'skills'),
          join(homeDir, '.agents', 'skills'),
          join(homeDir, '.gemini', 'antigravity', 'builtin', 'skills'),
        ];
        const seenGlobal = new Set();
        const globalSkills = [];
        for (const d of globalDirs) {
          for (const item of scanDir(d, 'global')) {
            if (!item || !item.slug || seenGlobal.has(item.slug)) continue;
            seenGlobal.add(item.slug);
            globalSkills.push(item);
          }
        }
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
        let dirStat = null;
        try { dirStat = lstatSync(targetDir); } catch { dirStat = null; }
        if (!dirStat) { send(404, { ok: false, error: '未找到已安装的 Skill 目录: ' + targetDir }); return true; }
        // 插件池以 junction 挂载到 .agy/skills/<slug>；rmSync(recursive) 若跟随链接会误删池内容，必须拒绝并提示走池 unmount
        if (dirStat.isSymbolicLink()) {
          send(409, {
            ok: false,
            code: 'SKILL_IS_POOL_MOUNT',
            error: '该 Skill 是插件池挂载点（junction），请使用插件池卸载（unmount），不会递归删除池内容',
            slug,
            scope,
            path: targetDir.replace(/\\/g, '/'),
          });
          return true;
        }
        rmSync(targetDir, { recursive: true, force: true });
        { send(200, { ok: true, slug, scope, removedPath: targetDir.replace(/\\/g, '/') }); return true; }
      }
      // GET /api/skills/readme?source=...&slug=...&cwd=...&local=1 — 读取完整 SKILL.md 原文（本地已装优先 → 远端带超时 → 缓存兜底）
      if (path === '/api/skills/readme') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
        const sp = new URL('http://localhost' + url).searchParams;
        const slug = sanitizeSkillSlug(sp.get('slug') || '');
        const source = (sp.get('source') || '').trim();
        const sfId = sanitizeSkillSlug(sp.get('sfId') || '');
        const targetCwd = sp.get('cwd') ? resolve(sp.get('cwd')) : resolve(spaDir);
        const wantLocal = sp.get('local') === '1' || source === 'local';
        if (!slug && !sfId) { send(400, { ok: false, error: 'slug required' }); return true; }

        // 1) 本地已安装（明确 local 时必需；其它来源也优先命中本地，秒开可用）
        const localHit = readLocalSkillMd(slug, targetCwd);
        if (localHit) {
          send(200, { ok: true, content: localHit.content, local: true, url: localHit.path, chars: localHit.content.length });
          return true;
        }
        if (wantLocal) { send(404, { ok: false, error: `未找到本地已安装的 SKILL.md：${slug || sfId}` }); return true; }

        const isSkillForge = source === 'skillforge' || (!source && !!sfId);
        const tryRemote = async (u, timeoutMs) => {
          const txt = await fetchTextWithTimeout(u, timeoutMs);
          if (txt) writeCachedSkillMd(slug || sfId, txt);
          return txt;
        };
        if (isSkillForge || sfId) {
          const id = sfId || slug;
          const md = await fetchSkillForgeMarkdown(id);
          if (md) {
            writeCachedSkillMd(id, md);
            send(200, { ok: true, url: `${SKILLFORGE_BASE}/skill/${encodeURIComponent(id)}`, content: md, chars: md.length });
            return true;
          }
        }
        const normRepo = source.replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/+$/, '');
        const repoPart = /^[\w.-]+\/[\w.-]+$/.test(normRepo) ? normRepo : '';
        const candidates = [];
        if (repoPart) {
          const explicitRel = safeRelativeSkillPath(sp.get('skillPath') || '') || extractRawSkillPath(sp.get('entrypoint') || '', repoPart);
          const catalogRel = explicitRel || lookupCatalogSkillPath(repoPart, slug);
          if (catalogRel) {
            candidates.push(...buildCatalogSkillRawUrls(repoPart, catalogRel));
          }
          candidates.push(
            `https://raw.githubusercontent.com/${repoPart}/main/skills/${slug}/SKILL.md`,
            `https://raw.githubusercontent.com/${repoPart}/main/${slug}/SKILL.md`,
            `https://raw.githubusercontent.com/${repoPart}/main/SKILL.md`,
            `https://raw.githubusercontent.com/${repoPart}/master/skills/${slug}/SKILL.md`,
            `https://raw.githubusercontent.com/${repoPart}/master/SKILL.md`,
          );
        }
        if (!isSkillForge && slug) {
          candidates.push(
            `https://cdn.jsdelivr.net/gh/rmyndharis/antigravity-skills@main/skills/${slug}/SKILL.md`,
            `https://raw.githubusercontent.com/rmyndharis/antigravity-skills/main/skills/${slug}/SKILL.md`,
          );
        }
        const deadline = Date.now() + 9000;
        for (const u of candidates) {
          if (Date.now() >= deadline) break;
          const txt = await tryRemote(u, Math.min(4200, Math.max(400, deadline - Date.now())));
          if (txt) { send(200, { ok: true, url: u, content: txt, chars: txt.length }); return true; }
        }
        if (!isSkillForge && slug && !sfId) {
          const id = sanitizeSkillSlug(slug);
          const md = await fetchSkillForgeMarkdown(id);
          if (md) {
            writeCachedSkillMd(id, md);
            send(200, { ok: true, url: `${SKILLFORGE_BASE}/skill/${encodeURIComponent(slug)}`, content: md, chars: md.length });
            return true;
          }
        }
        const cached = readCachedSkillMd(slug || sfId);
        if (cached) {
          send(200, { ok: true, content: cached, local: true, url: `cache:${skillMdCachePath(slug || sfId).replace(/\\/g, '/')}`, chars: cached.length });
          return true;
        }
        { send(404, { ok: false, error: '未找到公开 SKILL.md 文件（可先装入本地后离线查看）' }); return true; }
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
          let targetStat = null;
          try { targetStat = lstatSync(dir); } catch (e) {
            if (e && e.code !== 'ENOENT') { send(500, { ok: false, error: '无法检查安装目标：' + (e.message || String(e)) }); return true; }
          }
          if (targetStat && targetStat.isSymbolicLink()) {
            send(409, {
              ok: false,
              code: 'SKILL_IS_POOL_MOUNT',
              error: '该 Skill 是插件池挂载点（junction），请在插件池更新或先 unmount，避免写穿池目录',
              slug,
              path: dir.replace(/\\/g, '/'),
            });
            return true;
          }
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
