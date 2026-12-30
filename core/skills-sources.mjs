/**
 * External Skill Catalog source adapters (pure helpers).
 * Built-in sources (11 total):
 *   Tier 1 (Official): anthropic, google, copilot, openai
 *   Tier 2 (Curated):  antigravity, ash (agent-skills-hub), awesome, agenticskills, clawhub
 *   Registries:        skills.sh, skillforge
 * Plus user-defined custom tap sources (owner/repo or https://... JSON index).
 */

export const EXTERNAL_CATALOG_SOURCES = Object.freeze({
  antigravity: {
    id: 'antigravity',
    label: 'Antigravity Catalog',
    tier: 'A',
    group: 'curated',
    repo: 'rmyndharis/antigravity-skills',
    cacheFile: 'ag-skills-cache.json',
    ttlMs: 6 * 3600 * 1000,
    urls: Object.freeze([
      'https://cdn.jsdelivr.net/gh/rmyndharis/antigravity-skills@main/catalog.json',
      'https://raw.githubusercontent.com/rmyndharis/antigravity-skills/main/catalog.json',
    ]),
  },
  google: {
    id: 'google',
    label: 'Google Official',
    tier: 'A',
    group: 'official',
    repo: 'google/skills',
    cacheFile: 'google-skills-cache.json',
    ttlMs: 6 * 3600 * 1000,
    urls: Object.freeze([
      'https://cdn.jsdelivr.net/gh/google/skills@main/index.json',
      'https://raw.githubusercontent.com/google/skills/main/index.json',
    ]),
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic Official',
    tier: 'A',
    group: 'official',
    repo: 'anthropics/skills',
    cacheFile: 'anthropic-skills-cache.json',
    ttlMs: 6 * 3600 * 1000,
    urls: Object.freeze([
      'https://cdn.jsdelivr.net/gh/anthropics/skills@main/.claude-plugin/marketplace.json',
      'https://raw.githubusercontent.com/anthropics/skills/main/.claude-plugin/marketplace.json',
    ]),
  },
  copilot: {
    id: 'copilot',
    label: 'GitHub Official',
    tier: 'A',
    group: 'official',
    repo: 'github/awesome-copilot',
    cacheFile: 'copilot-skills-cache.json',
    ttlMs: 6 * 3600 * 1000,
    format: 'auto',
    urls: Object.freeze([
      'https://api.github.com/repos/github/awesome-copilot/contents/skills',
      'https://cdn.jsdelivr.net/gh/github/awesome-copilot@main/docs/README.skills.md',
    ]),
  },
  openai: {
    id: 'openai',
    label: 'OpenAI Official',
    tier: 'A',
    group: 'official',
    repo: 'openai/skills',
    cacheFile: 'openai-skills-cache.json',
    ttlMs: 6 * 3600 * 1000,
    urls: Object.freeze([
      'https://api.github.com/repos/openai/skills/contents/skills/.curated',
    ]),
  },
  awesome: {
    id: 'awesome',
    label: 'Agentic Awesome Skills',
    tier: 'B',
    group: 'curated',
    repo: 'sickn33/agentic-awesome-skills',
    cacheFile: 'aas-skills-cache.json',
    ttlMs: 6 * 3600 * 1000,
    urls: Object.freeze([
      'https://cdn.jsdelivr.net/gh/sickn33/agentic-awesome-skills@main/skills_index.json',
      'https://raw.githubusercontent.com/sickn33/agentic-awesome-skills/main/skills_index.json',
    ]),
  },
  ash: {
    id: 'ash',
    label: 'Agent Skills Hub',
    tier: 'B',
    group: 'curated',
    repo: 'agent-skills-hub/agent-skills-hub',
    cacheFile: 'ash-skills-cache.json',
    ttlMs: 6 * 3600 * 1000,
    urls: Object.freeze([
      'https://cdn.jsdelivr.net/gh/agent-skills-hub/agent-skills-hub@main/skills_index.json',
      'https://raw.githubusercontent.com/agent-skills-hub/agent-skills-hub/main/skills_index.json',
    ]),
  },
  agenticskills: {
    id: 'agenticskills',
    label: 'AgenticSkills',
    tier: 'B',
    group: 'curated',
    repo: '',
    cacheFile: 'agenticskills-sitemap-cache.json',
    ttlMs: 6 * 3600 * 1000,
    format: 'text',
    urls: Object.freeze([
      'https://agenticskills.io/sitemap.xml',
    ]),
  },
  addy: {
    id: 'addy',
    label: 'Addy Osmani Engineering',
    tier: 'A',
    group: 'curated',
    repo: 'addyosmani/agent-skills',
    cacheFile: 'addy-skills-cache.json',
    ttlMs: 6 * 3600 * 1000,
    format: 'text',
    urls: Object.freeze([
      'https://cdn.jsdelivr.net/gh/addyosmani/agent-skills@main/README.md',
      'https://raw.githubusercontent.com/addyosmani/agent-skills/main/README.md',
    ]),
  },
  tlc: {
    id: 'tlc',
    label: 'Tech Leads Club (Verified)',
    tier: 'A',
    group: 'curated',
    repo: 'tech-leads-club/agent-skills',
    cacheFile: 'tlc-skills-cache.json',
    ttlMs: 6 * 3600 * 1000,
    urls: Object.freeze([
      'https://cdn.jsdelivr.net/gh/tech-leads-club/agent-skills@main/packages/skills-catalog/skills-registry.json',
      'https://raw.githubusercontent.com/tech-leads-club/agent-skills/main/packages/skills-catalog/skills-registry.json',
    ]),
  },
  samberGo: {
    id: 'samberGo',
    label: 'Golang Production Skills',
    tier: 'A',
    group: 'curated',
    repo: 'samber/cc-skills-golang',
    cacheFile: 'samber-go-skills-cache.json',
    ttlMs: 6 * 3600 * 1000,
    format: 'text',
    urls: Object.freeze([
      'https://cdn.jsdelivr.net/gh/samber/cc-skills-golang@main/README.md',
      'https://raw.githubusercontent.com/samber/cc-skills-golang/main/README.md',
    ]),
  },
  illySeo: {
    id: 'illySeo',
    label: 'SEO & GEO Skills',
    tier: 'A',
    group: 'curated',
    repo: 'Illyism/seo-skills',
    cacheFile: 'illy-seo-skills-cache.json',
    ttlMs: 6 * 3600 * 1000,
    format: 'text',
    urls: Object.freeze([
      'https://cdn.jsdelivr.net/gh/Illyism/seo-skills@main/README.md',
      'https://raw.githubusercontent.com/Illyism/seo-skills/main/README.md',
    ]),
  },
});

export function safeRelativeSkillPath(rawPath) {
  const p = String(rawPath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!p || p.includes('..') || !/SKILL\.md$/i.test(p)) return '';
  if (!/^[a-zA-Z0-9._\-\/()]+$/.test(p)) return '';
  return p;
}

export function estimateSkillDescTokens(text) {
  const len = String(text || '').trim().length;
  return len > 0 ? Math.max(1, Math.ceil(len / 3.6)) : null;
}

export function extractRawSkillPath(entrypoint, repo) {
  const ep = String(entrypoint || '').trim();
  if (!ep) return '';
  const escRepo = String(repo || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = ep.match(new RegExp(`^https://raw\\.githubusercontent\\.com/${escRepo}/(?:main|master)/(.+)$`, 'i'));
  return m ? safeRelativeSkillPath(m[1]) : '';
}

function slugToTitle(slug) {
  return String(slug || '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function parseGoogleSkillsIndex(payload) {
  const arr = Array.isArray(payload?.skills) ? payload.skills : (Array.isArray(payload) ? payload : []);
  const out = [];
  for (const s of arr) {
    const slug = String(s?.name || s?.id || '').trim();
    if (!slug) continue;
    const skillPath = extractRawSkillPath(s?.entrypoint, 'google/skills') || safeRelativeSkillPath(s?.path || `skills/${slug}/SKILL.md`);
    const treePath = skillPath ? skillPath.replace(/\/SKILL\.md$/i, '') : `skills/${slug}`;
    out.push({
      id: slug,
      name: slug,
      slug,
      source: 'google/skills',
      author: 'google',
      description: String(s?.description || '').trim(),
      installs: null,
      tier: 'A',
      eco: 'skills',
      category: String(treePath.split('/')[1] || 'google').trim() || 'google',
      skillPath,
      entrypoint: skillPath ? `https://raw.githubusercontent.com/google/skills/main/${skillPath}` : '',
      url: `https://github.com/google/skills/tree/main/${treePath}`,
    });
  }
  return out;
}

export function parseAnthropicMarketplace(payload) {
  const plugins = Array.isArray(payload?.plugins) ? payload.plugins : [];
  const out = [];
  const seen = new Set();
  for (const p of plugins) {
    const category = String(p?.name || 'official').trim();
    const pDesc = String(p?.description || '').trim();
    const skills = Array.isArray(p?.skills) ? p.skills : [];
    for (const rawEntry of skills) {
      const dir = String(rawEntry || '').trim().replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\/+$/, '');
      if (!dir) continue;
      const slug = dir.split('/').pop();
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      const skillPath = safeRelativeSkillPath(`${dir}/SKILL.md`) || safeRelativeSkillPath(`skills/${slug}/SKILL.md`);
      const treePath = skillPath ? skillPath.replace(/\/SKILL\.md$/i, '') : dir;
      out.push({
        id: slug,
        name: slug,
        slug,
        source: 'anthropics/skills',
        author: 'anthropics',
        description: pDesc ? `${pDesc} (${category})` : `Anthropic official skill: ${slugToTitle(slug)}`,
        installs: null,
        tier: 'A',
        eco: 'skills',
        category,
        tags: ['official', 'anthropic', category],
        skillPath,
        entrypoint: skillPath ? `https://cdn.jsdelivr.net/gh/anthropics/skills@main/${skillPath}` : '',
        url: `https://github.com/anthropics/skills/tree/main/${treePath}`,
      });
    }
  }
  return out;
}

export function parseCopilotSkillsPayload(payload) {
  // Format A: GitHub Contents API array (/repos/github/awesome-copilot/contents/skills)
  if (Array.isArray(payload)) {
    const out = [];
    for (const item of payload) {
      if (!item || item.type !== 'dir' || !item.name) continue;
      const slug = String(item.name).trim();
      const rel = safeRelativeSkillPath(`skills/${slug}/SKILL.md`);
      out.push({
        id: slug,
        name: slug,
        slug,
        source: 'github/awesome-copilot',
        author: 'github',
        description: `GitHub official Copilot skill: ${slugToTitle(slug)}`,
        installs: null,
        tier: 'A',
        eco: 'skills',
        category: 'copilot',
        tags: ['official', 'github', 'copilot'],
        skillPath: rel,
        entrypoint: rel ? `https://cdn.jsdelivr.net/gh/github/awesome-copilot@main/${rel}` : '',
        url: item.html_url || `https://github.com/github/awesome-copilot/tree/main/skills/${slug}`,
      });
    }
    return out;
  }
  // Format B: Markdown table from docs/README.skills.md
  const text = typeof payload === 'string' ? payload : '';
  const out = [];
  const seen = new Set();
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('| [')) continue;
    const m = line.match(/^\|\s*\[([^\]]+)\]\(([^)]+)\)\s*\|\s*([^|]*)\|/);
    if (!m) continue;
    const name = m[1].trim();
    const href = m[2].trim();
    const desc = m[3].trim();
    const slugMatch = href.match(/skills\/([^\/)#]+)/i);
    const slug = (slugMatch ? slugMatch[1] : name.toLowerCase().replace(/[^a-z0-9-]+/g, '-')).trim();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const rel = safeRelativeSkillPath(`skills/${slug}/SKILL.md`);
    out.push({
      id: slug,
      name: name || slug,
      slug,
      source: 'github/awesome-copilot',
      author: 'github',
      description: desc || `GitHub official Copilot skill: ${name || slug}`,
      installs: null,
      tier: 'A',
      eco: 'skills',
      category: 'copilot',
      tags: ['official', 'github', 'copilot'],
      skillPath: rel,
      entrypoint: rel ? `https://cdn.jsdelivr.net/gh/github/awesome-copilot@main/${rel}` : '',
      url: `https://github.com/github/awesome-copilot/tree/main/skills/${slug}`,
    });
  }
  return out;
}

export function parseOpenAiCuratedSkills(payload) {
  const arr = Array.isArray(payload) ? payload : [];
  const out = [];
  for (const item of arr) {
    if (!item || item.type !== 'dir' || !item.name) continue;
    const slug = String(item.name).trim();
    const rel = safeRelativeSkillPath(`skills/.curated/${slug}/SKILL.md`);
    out.push({
      id: slug,
      name: slug,
      slug,
      source: 'openai/skills',
      author: 'openai',
      description: `OpenAI curated Codex skill: ${slugToTitle(slug)}`,
      installs: null,
      tier: 'A',
      eco: 'skills',
      category: 'openai',
      tags: ['official', 'openai', 'codex'],
      skillPath: rel,
      entrypoint: rel ? `https://cdn.jsdelivr.net/gh/openai/skills@main/${rel}` : '',
      url: item.html_url || `https://github.com/openai/skills/tree/main/skills/.curated/${slug}`,
    });
  }
  return out;
}

export function parseAasSkillsIndex(payload, repo = 'sickn33/agentic-awesome-skills', tier = 'B') {
  const arr = Array.isArray(payload) ? payload : (Array.isArray(payload?.skills) ? payload.skills : []);
  const out = [];
  for (const s of arr) {
    const slug = String(s?.id || s?.name || '').trim();
    if (!slug) continue;
    const rawDir = String(s?.path || `skills/${slug}`).trim().replace(/\\/g, '/').replace(/\/+$/, '');
    const skillPath = safeRelativeSkillPath(`${rawDir}/SKILL.md`) || safeRelativeSkillPath(`skills/${slug}/SKILL.md`);
    const treePath = skillPath ? skillPath.replace(/\/SKILL\.md$/i, '') : `skills/${slug}`;
    out.push({
      id: slug,
      name: String(s?.name || slug).trim(),
      slug,
      source: repo,
      author: String(s?.source || repo.split('/')[0] || 'community').trim(),
      description: String(s?.description || '').trim(),
      installs: null,
      tier,
      eco: 'skills',
      category: String(s?.category || 'general').trim() || 'general',
      risk: String(s?.risk || '').trim(),
      skillPath,
      entrypoint: skillPath ? `https://cdn.jsdelivr.net/gh/${repo}@main/${skillPath}` : '',
      url: `https://github.com/${repo}/tree/main/${treePath}`,
    });
  }
  return out;
}

export function parseAshSkillsIndex(payload) {
  return parseAasSkillsIndex(payload, 'agent-skills-hub/agent-skills-hub', 'B');
}

export function parseAgenticSkillsSitemap(xmlText) {
  const text = String(xmlText || '');
  const out = [];
  const seen = new Set();
  const re = /<loc>\s*(https:\/\/agenticskills\.io\/skills\/([a-zA-Z0-9._\-]+))\s*<\/loc>/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    const url = m[1].trim();
    const slug = m[2].trim();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push({
      id: slug,
      name: slugToTitle(slug),
      slug,
      source: 'agenticskills.io',
      author: 'agenticskills',
      description: `Verified skill from agenticskills.io: ${slugToTitle(slug)}`,
      installs: null,
      tier: 'B',
      eco: 'skills',
      category: 'verified',
      tags: ['verified', 'agenticskills'],
      entrypoint: `https://agenticskills.io/skills/${slug}/SKILL.md`,
      url,
    });
  }
  return out;
}

export function parseClawHubSearchResults(payload) {
  const arr = Array.isArray(payload?.results) ? payload.results : (Array.isArray(payload?.items) ? payload.items : []);
  const out = [];
  for (const r of arr) {
    const slug = String(r?.slug || '').trim();
    if (!slug) continue;
    const owner = String(r?.ownerHandle || r?.owner?.handle || r?.publisher?.handle || 'clawhub').trim();
    const stats = r?.native?.skill?.stats || {};
    const downloads = Number(r?.downloads ?? stats.downloads) || 0;
    const installs = Number(stats.installs ?? downloads) || null;
    const stars = Number(stats.stars) || null;
    const isSuspicious = Boolean(r?.native?.skill?.isSuspicious);
    const cats = Array.isArray(r?.categories) ? r.categories : [];
    const canonical = String(r?.canonicalUrl || '').trim();
    const url = canonical ? `https://clawhub.ai${canonical.startsWith('/') ? '' : '/'}${canonical}` : `https://clawhub.ai/${owner}/skills/${slug}`;
    out.push({
      id: String(r?.id || `clawhub:${slug}`),
      name: String(r?.displayName || slug).trim(),
      slug,
      source: `clawhub/${owner}`,
      author: owner,
      description: String(r?.summary || '').trim(),
      installs,
      stars,
      tier: r?.featured || (installs >= 3000) ? 'A' : 'B',
      eco: 'skills',
      category: String(cats[0] || 'clawhub').trim() || 'clawhub',
      tags: ['clawhub', ...cats.slice(0, 4)],
      risk: isSuspicious ? 'suspicious' : 'safe',
      url,
    });
  }
  return out;
}

// ===== Custom Tap Source Helpers (Homebrew Tap style) =====
function isBlockedHost(hostname) {
  const h = String(hostname || '').trim().toLowerCase();
  if (!h || h === 'localhost' || h === '::1' || h === '0.0.0.0' || h.endsWith('.local')) return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  if (/^169\.254\./.test(h)) return true;
  return false;
}

export function validateCustomSourceInput(raw) {
  const v = String(raw || '').trim();
  if (!v) return { ok: false, error: 'Source URL or owner/repo is required' };
  const repoMatch = v.match(/^([a-zA-Z0-9._-]+)\/([a-zA-Z0-9._-]+)$/);
  if (repoMatch) {
    const repo = `${repoMatch[1]}/${repoMatch[2]}`;
    return {
      ok: true,
      kind: 'github',
      repo,
      urls: buildCustomSourceProbeUrls(repo),
    };
  }
  let u;
  try { u = new URL(v); } catch { return { ok: false, error: 'Invalid URL or owner/repo format' }; }
  if (u.protocol !== 'https:') return { ok: false, error: 'Only https:// URLs or owner/repo are allowed' };
  if (isBlockedHost(u.hostname)) return { ok: false, error: 'Local/private hosts are not allowed' };
  return {
    ok: true,
    kind: 'url',
    repo: '',
    urls: [u.href],
  };
}

export function buildCustomSourceProbeUrls(repo) {
  return [
    `https://cdn.jsdelivr.net/gh/${repo}@main/.claude-plugin/marketplace.json`,
    `https://cdn.jsdelivr.net/gh/${repo}@main/catalog.json`,
    `https://cdn.jsdelivr.net/gh/${repo}@main/skills_index.json`,
    `https://cdn.jsdelivr.net/gh/${repo}@main/index.json`,
  ];
}

export function parseGenericSkillCatalog(payload, { id = 'custom', name = 'Custom Tap', repo = '', tier = 'B' } = {}) {
  if (payload && Array.isArray(payload.plugins)) {
    return parseAnthropicMarketplace(payload).map((x) => ({
      ...x,
      source: repo || name || id,
      author: repo ? repo.split('/')[0] : (name || id),
      tier,
      tags: Array.from(new Set(['custom', ...(x.tags || [])])),
    }));
  }
  const arr = Array.isArray(payload) ? payload : (Array.isArray(payload?.skills) ? payload.skills : []);
  const out = [];
  for (const s of arr) {
    const slug = String(s?.id || s?.slug || s?.name || '').trim();
    if (!slug) continue;
    const rawPath = String(s?.path || `skills/${slug}/SKILL.md`).trim();
    const skillPath = safeRelativeSkillPath(/SKILL\.md$/i.test(rawPath) ? rawPath : `${rawPath.replace(/\/+$/, '')}/SKILL.md`);
    const treePath = skillPath ? skillPath.replace(/\/SKILL\.md$/i, '') : `skills/${slug}`;
    out.push({
      id: slug,
      name: String(s?.name || slug).trim(),
      slug,
      source: repo || name || id,
      author: String(s?.author || (repo ? repo.split('/')[0] : name) || 'custom').trim(),
      description: String(s?.description || s?.summary || '').trim(),
      installs: s?.installs != null ? Number(s.installs) : null,
      tier,
      eco: 'skills',
      category: String(s?.category || 'custom').trim() || 'custom',
      tags: Array.isArray(s?.tags) ? Array.from(new Set(['custom', ...s.tags.slice(0, 6)])) : ['custom'],
      skillPath,
      entrypoint: (repo && skillPath) ? `https://cdn.jsdelivr.net/gh/${repo}@main/${skillPath}` : String(s?.entrypoint || '').trim(),
      url: String(s?.url || (repo ? `https://github.com/${repo}/tree/main/${treePath}` : '')).trim(),
    });
  }
  return out;
}

export function matchCatalogSkills(items, { isDefaultHot = false, tokens = [], limit = 60 } = {}) {
  const arr = Array.isArray(items) ? items : [];
  if (isDefaultHot) return arr.slice(0, limit);
  const qTokens = (Array.isArray(tokens) ? tokens : []).map(t => String(t || '').trim().toLowerCase()).filter(Boolean);
  if (!qTokens.length) return arr.slice(0, limit);
  const exact = [];
  const partial = [];
  for (const s of arr) {
    const hay = `${s.name || ''} ${s.slug || ''} ${s.description || ''} ${s.category || ''} ${(s.tags || []).join(' ')}`.toLowerCase();
    let hits = 0;
    for (const tk of qTokens) {
      if (hay.includes(tk)) hits++;
    }
    if (hits === 0) continue;
    if (hits === qTokens.length) exact.push(s);
    else partial.push({ s, hits });
  }
  partial.sort((a, b) => b.hits - a.hits);
  return [...exact, ...partial.map(x => x.s)].slice(0, limit);
}

export function buildCatalogSkillRawUrls(repo, skillPath) {
  const rel = safeRelativeSkillPath(skillPath);
  if (!repo || !rel) return [];
  return [
    `https://cdn.jsdelivr.net/gh/${repo}@main/${rel}`,
    `https://raw.githubusercontent.com/${repo}/main/${rel}`,
  ];
}

export function parseTlcSkillsRegistry(payload) {
  const arr = Array.isArray(payload?.skills) ? payload.skills : (Array.isArray(payload) ? payload : []);
  const out = [];
  const seen = new Set();
  for (const s of arr) {
    const folderSlug = String(s?.path || '').split('/').filter(Boolean).pop() || '';
    const slug = String(s?.name || folderSlug || '').trim();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const relDir = String(s?.path || slug).trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const skillPath = safeRelativeSkillPath(`packages/skills-catalog/skills/${relDir}/SKILL.md`)
      || safeRelativeSkillPath(`packages/skills-catalog/skills/${slug}/SKILL.md`);
    const treePath = skillPath ? skillPath.replace(/\/SKILL\.md$/i, '') : `packages/skills-catalog/skills/${relDir}`;
    const desc = String(s?.description || '').trim();
    const cat = String(s?.category || 'engineering').trim() || 'engineering';
    out.push({
      id: slug,
      name: slug,
      slug,
      source: 'tech-leads-club/agent-skills',
      author: String(s?.author || 'Tech Leads Club').trim(),
      attribution: 'Tech Leads Club (CC-BY-4.0)',
      license: 'CC-BY-4.0',
      contentHash: String(s?.contentHash || '').trim(),
      description: desc,
      installs: null,
      tier: 'A',
      eco: 'skills',
      category: cat,
      tags: ['verified', 'snyk-scanned', 'tlc', cat],
      estDescTokens: estimateSkillDescTokens(desc),
      skillPath,
      entrypoint: skillPath ? `https://cdn.jsdelivr.net/gh/tech-leads-club/agent-skills@main/${skillPath}` : '',
      url: `https://github.com/tech-leads-club/agent-skills/tree/main/${treePath}`,
    });
  }
  return out;
}

export function parseAddySkillsReadme(mdText) {
  const text = String(mdText || '');
  const out = [];
  const seen = new Set();
  let phase = 'engineering';
  for (const line of text.split(/\r?\n/)) {
    const hm = line.match(/^###\s+([A-Za-z]+)\s+-/);
    if (hm) { phase = hm[1].toLowerCase(); continue; }
    const m = line.match(/^\|\s*\[([a-zA-Z0-9._-]+)\]\((skills\/[a-zA-Z0-9._-]+\/SKILL\.md)\)\s*\|\s*([^|]+)\|\s*([^|]*)\|/);
    if (!m) continue;
    const slug = m[1].trim();
    const skillPath = safeRelativeSkillPath(m[2].trim());
    if (!slug || !skillPath || seen.has(slug)) continue;
    seen.add(slug);
    const what = m[3].trim();
    const when = m[4].trim();
    const desc = when ? `${what} — Use when: ${when}` : what;
    const treePath = skillPath.replace(/\/SKILL\.md$/i, '');
    out.push({
      id: slug,
      name: slug,
      slug,
      source: 'addyosmani/agent-skills',
      author: 'addyosmani',
      description: desc,
      installs: null,
      tier: 'A',
      eco: 'skills',
      category: phase,
      tags: ['engineering', 'addyosmani', phase],
      estDescTokens: estimateSkillDescTokens(desc),
      skillPath,
      entrypoint: `https://cdn.jsdelivr.net/gh/addyosmani/agent-skills@main/${skillPath}`,
      url: `https://github.com/addyosmani/agent-skills/tree/main/${treePath}`,
    });
  }
  return out;
}

export function parseSamberGolangReadme(mdText) {
  const text = String(mdText || '');
  const lines = text.split(/\r?\n/);
  const descMap = new Map();
  const tokMap = new Map();
  const orderedSlugs = [];
  const seenOrder = new Set();
  const pushSlug = (s) => {
    if (s && !seenOrder.has(s)) { seenOrder.add(s); orderedSlugs.push(s); }
  };

  // Pass 1: section descriptions `#### \`golang-...\``
  for (let i = 0; i < lines.length; i++) {
    const hm = lines[i].match(/^####\s+`?(golang-[a-z0-9-]+)`?\s*$/);
    if (!hm) continue;
    const slug = hm[1].trim();
    for (let j = i + 1; j < lines.length && j <= i + 5; j++) {
      const nxt = lines[j].trim();
      if (!nxt) continue;
      if (/^#{1,6}\s/.test(nxt)) break;
      descMap.set(slug, nxt);
      break;
    }
  }

  // Pass 2: published table rows (`✅`) with optional 3-tier token weights
  for (const line of lines) {
    if (!line.startsWith('|') || !line.includes('✅')) continue;
    const sm = line.match(/`(golang-[a-z0-9-]+)`/);
    if (!sm) continue;
    const slug = sm[1].trim();
    pushSlug(slug);
    const tm = line.match(/\|\s*(\d[\d,]*)\s*\|\s*(\d[\d,]*)\s*\|\s*(\d[\d,]*)\s*\|?\s*$/);
    if (tm) {
      tokMap.set(slug, {
        descTokens: Number(tm[1].replace(/,/g, '')) || null,
        skillMdTokens: Number(tm[2].replace(/,/g, '')) || null,
        dirTokens: Number(tm[3].replace(/,/g, '')) || null,
      });
    }
  }
  for (const slug of descMap.keys()) pushSlug(slug);

  const out = [];
  for (const slug of orderedSlugs) {
    const skillPath = safeRelativeSkillPath(`skills/${slug}/SKILL.md`);
    if (!skillPath) continue;
    const desc = descMap.get(slug) || `Production Golang skill: ${slugToTitle(slug)}`;
    const toks = tokMap.get(slug) || {};
    out.push({
      id: slug,
      name: slug,
      slug,
      source: 'samber/cc-skills-golang',
      author: 'samber',
      description: desc,
      installs: null,
      tier: 'A',
      eco: 'skills',
      category: 'golang',
      tags: ['golang', 'go', 'production'],
      estDescTokens: toks.descTokens ?? estimateSkillDescTokens(desc),
      ...(toks.skillMdTokens ? { skillMdTokens: toks.skillMdTokens } : {}),
      ...(toks.dirTokens ? { dirTokens: toks.dirTokens } : {}),
      skillPath,
      entrypoint: `https://cdn.jsdelivr.net/gh/samber/cc-skills-golang@main/${skillPath}`,
      url: `https://github.com/samber/cc-skills-golang/tree/main/skills/${slug}`,
    });
  }
  return out;
}

export function parseIllySeoReadme(mdText) {
  const text = String(mdText || '');
  const out = [];
  const seen = new Set();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\|\s*\[`?([a-zA-Z0-9._-]+)`?\]\(([a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+\/SKILL\.md)\)\s*\|\s*([^|]+)\|/);
    if (!m) continue;
    const slug = m[1].trim();
    const skillPath = safeRelativeSkillPath(m[2].trim());
    if (!slug || !skillPath || seen.has(slug)) continue;
    seen.add(slug);
    const desc = m[3].trim();
    const cat = skillPath.split('/')[0] || 'seo';
    const treePath = skillPath.replace(/\/SKILL\.md$/i, '');
    out.push({
      id: slug,
      name: slug,
      slug,
      source: 'Illyism/seo-skills',
      author: 'Illyism',
      description: desc,
      installs: null,
      tier: 'A',
      eco: 'skills',
      category: cat,
      tags: ['seo', 'geo', 'aeo', cat],
      estDescTokens: estimateSkillDescTokens(desc),
      skillPath,
      entrypoint: `https://cdn.jsdelivr.net/gh/Illyism/seo-skills@main/${skillPath}`,
      url: `https://github.com/Illyism/seo-skills/tree/main/${treePath}`,
    });
  }
  return out;
}

export function parseAntigravityBundles(payload) {
  const raw = payload && typeof payload.bundles === 'object' && !Array.isArray(payload.bundles) ? payload.bundles : {};
  const out = [];
  for (const [id, entry] of Object.entries(raw)) {
    const cleanId = String(id || '').trim();
    const skills = Array.isArray(entry?.skills) ? entry.skills.map(s => String(s || '').trim()).filter(Boolean) : [];
    if (!cleanId || !skills.length) continue;
    out.push({
      id: cleanId,
      description: String(entry?.description || '').trim(),
      skills,
      count: skills.length,
    });
  }
  return out;
}

/**
 * 标准 SKILL.md 仓库精选索引（与 EXTERNAL_CATALOG_SOURCES 的解析契约一致）。
 * 仅收录已核实仓名与标准 SKILL.md 结构，不包含外部 CLI / Python / MCP 工具。
 */
export const CURATED_SKILL_REPOS_EXTRA = Object.freeze([
  Object.freeze({
    id: 'mattpocock-skills',
    label: 'Matt Pocock Skills',
    repo: 'mattpocock/skills',
    category: 'workflow',
    workflowStyle: 'workflow:minimal',
    highlights: Object.freeze(['grilling', 'to-spec', 'to-ticket', 'retro']),
  }),
  Object.freeze({
    id: 'gstack',
    label: 'GStack',
    repo: 'garrytan/gstack',
    category: 'workflow',
    workflowStyle: 'workflow:heavy',
    highlights: Object.freeze(['office-hours', 'plan-ceo-review', 'plan-eng-review']),
  }),
  Object.freeze({
    id: 'pstack',
    label: 'pstack',
    repo: 'backnotprop/pstack',
    category: 'engineering',
    workflowStyle: 'workflow:minimal',
    highlights: Object.freeze(['arena', 'blast-radius', 'correct', 'benchmark-checklist']),
  }),
  Object.freeze({
    id: 'arnstack',
    label: 'Arnstack',
    repo: 'fossasia/arnstack',
    category: 'engineering',
    workflowStyle: 'workflow:heavy',
    highlights: Object.freeze(['improve', 'agy-loop', 'full-stop', 'file-pr']),
  }),
  Object.freeze({
    id: 'delegate-skills',
    label: 'Delegate Skills',
    repo: 'amElnagdy/delegate-skills',
    category: 'delegation',
    workflowStyle: null,
    highlights: Object.freeze(['claude-delegate', 'codex-delegate', 'agy-delegate']),
  }),
  Object.freeze({
    id: 'egm',
    label: 'Elephant-Goldfish Model',
    repo: 'google/elephant-goldfish-model',
    category: 'review',
    workflowStyle: null,
    highlights: Object.freeze(['comprehension', 'implementation_readiness', 'synthesizer']),
  }),
]);

/**
 * 外部 CLI / MCP / 网关生态推荐位（独立于 skills-sources 的 SKILL.md 解析器）。
 * 绝不混入 EXTERNAL_CATALOG_SOURCES，以免 safeRelativeSkillPath() 报错或拉空。
 */
export const EXTERNAL_CLI_MCP_ECOSYSTEM = Object.freeze([
  Object.freeze({
    id: 'rtk',
    name: 'RTK',
    kind: 'cli',
    repo: 'rtk-ai/rtk',
    category: 'token-saving',
    summary: 'Rust 编写的命令行输出压缩器，减少 git/测试/编译日志输入 Token。',
  }),
  Object.freeze({
    id: 'caveman',
    name: 'Caveman',
    kind: 'cli',
    repo: 'JuliusBrussee/caveman',
    category: 'token-saving',
    summary: '本地代理与输出压缩思路，在发送给模型前过滤无关日志与 JSON 噪音。',
  }),
  Object.freeze({
    id: 'markitdown',
    name: 'MarkItDown',
    kind: 'cli',
    repo: 'microsoft/markitdown',
    category: 'document-preprocess',
    summary: '微软开源 Python CLI，将 Office / PDF / ZIP 转为干净 Markdown 再送模型。',
  }),
  Object.freeze({
    id: 'spec-kit',
    name: 'Spec Kit',
    kind: 'scaffold',
    repo: 'github/spec-kit',
    category: 'workflow',
    summary: 'GitHub 官方 SDD 规范驱动开发 CLI 脚手架（需求 → 方案 → 任务清单）。',
  }),
  Object.freeze({
    id: 'rea',
    name: 'REA',
    kind: 'mcp',
    repo: 'morluto/rea',
    category: 'reverse-engineering',
    summary: '通过 MCP 聚合 IDA/Ghidra/Hopper 等本机逆向工具，零侵入插件本体。',
  }),
  Object.freeze({
    id: 'omniroute',
    name: 'OmniRoute',
    kind: 'gateway',
    repo: 'cheaper-inference/OmniRoute',
    category: 'routing',
    summary: '多供应商 API 网关与免费额度轮换参考项目。',
  }),
  Object.freeze({
    id: 'graphify',
    name: 'Graphify',
    kind: 'cli',
    repo: null,
    category: 'code-graph',
    summary: '本地 TreeSitter AST 代码知识图谱工具（可选外部增强，按本机探测接入）。',
  }),
  Object.freeze({
    id: 'understand-anything',
    name: 'Understand Anything',
    kind: 'cli',
    repo: null,
    category: 'code-graph',
    summary: '交互式代码仓库知识图谱工具（可选外部增强）。',
  }),
  Object.freeze({
    id: 'agent-reach',
    name: 'Agent Reach',
    kind: 'cli',
    repo: null,
    category: 'web-access',
    summary: '多平台网页内容读取聚合工具（需用户本机按需配置与登录态）。',
  }),
]);
