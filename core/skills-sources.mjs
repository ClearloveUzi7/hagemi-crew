/**
 * External Skill Catalog source adapters (pure helpers).
 * Supports:
 *   - rmyndharis/antigravity-skills (catalog.json)
 *   - google/skills (index.json)
 *   - sickn33/agentic-awesome-skills (skills_index.json)
 */

export const EXTERNAL_CATALOG_SOURCES = Object.freeze({
  antigravity: {
    id: 'antigravity',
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
    repo: 'google/skills',
    cacheFile: 'google-skills-cache.json',
    ttlMs: 6 * 3600 * 1000,
    urls: Object.freeze([
      'https://cdn.jsdelivr.net/gh/google/skills@main/index.json',
      'https://raw.githubusercontent.com/google/skills/main/index.json',
    ]),
  },
  awesome: {
    id: 'awesome',
    repo: 'sickn33/agentic-awesome-skills',
    cacheFile: 'aas-skills-cache.json',
    ttlMs: 6 * 3600 * 1000,
    urls: Object.freeze([
      'https://cdn.jsdelivr.net/gh/sickn33/agentic-awesome-skills@main/skills_index.json',
      'https://raw.githubusercontent.com/sickn33/agentic-awesome-skills/main/skills_index.json',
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

export function parseAasSkillsIndex(payload) {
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
      source: 'sickn33/agentic-awesome-skills',
      author: String(s?.source || 'community').trim(),
      description: String(s?.description || '').trim(),
      installs: null,
      tier: 'B',
      eco: 'skills',
      category: String(s?.category || 'general').trim() || 'general',
      risk: String(s?.risk || '').trim(),
      skillPath,
      entrypoint: skillPath ? `https://raw.githubusercontent.com/sickn33/agentic-awesome-skills/main/${skillPath}` : '',
      url: `https://github.com/sickn33/agentic-awesome-skills/tree/main/${treePath}`,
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
