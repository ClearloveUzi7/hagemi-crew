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
});

export function safeRelativeSkillPath(rawPath) {
  const p = String(rawPath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!p || p.includes('..') || !/SKILL\.md$/i.test(p)) return '';
  if (!/^[a-zA-Z0-9._\-\/]+$/.test(p)) return '';
  return p;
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
