import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXTERNAL_CATALOG_SOURCES,
  safeRelativeSkillPath,
  parseAnthropicMarketplace,
  parseCopilotSkillsPayload,
  parseOpenAiCuratedSkills,
  parseAshSkillsIndex,
  parseAgenticSkillsSitemap,
  parseClawHubSearchResults,
  validateCustomSourceInput,
  parseGenericSkillCatalog,
  parseTlcSkillsRegistry,
  parseAddySkillsReadme,
  parseSamberGolangReadme,
  parseIllySeoReadme,
  parseAntigravityBundles,
} from './skills-sources.mjs';

test('EXTERNAL_CATALOG_SOURCES includes tier 1 and tier 2 sources', () => {
  for (const id of ['antigravity', 'google', 'anthropic', 'copilot', 'openai', 'addy', 'tlc', 'samberGo', 'illySeo', 'awesome', 'ash', 'agenticskills']) {
    assert.ok(EXTERNAL_CATALOG_SOURCES[id], `missing source ${id}`);
  }
});

test('parseAnthropicMarketplace extracts plugin skills with A tier', () => {
  const items = parseAnthropicMarketplace({
    plugins: [{ name: 'document-skills', description: 'Docs suite', skills: ['./skills/xlsx', './skills/pdf'] }],
  });
  assert.equal(items.length, 2);
  assert.equal(items[0].slug, 'xlsx');
  assert.equal(items[0].source, 'anthropics/skills');
  assert.equal(items[0].tier, 'A');
  assert.match(items[0].entrypoint, /cdn\.jsdelivr\.net\/gh\/anthropics\/skills@main\/skills\/xlsx\/SKILL\.md/);
});

test('parseCopilotSkillsPayload handles GitHub Contents API and Markdown table', () => {
  const fromApi = parseCopilotSkillsPayload([{ type: 'dir', name: 'audit-integrity', html_url: 'https://github.com/github/awesome-copilot/tree/main/skills/audit-integrity' }]);
  assert.equal(fromApi.length, 1);
  assert.equal(fromApi[0].slug, 'audit-integrity');
  assert.equal(fromApi[0].tier, 'A');

  const fromMd = parseCopilotSkillsPayload('| [Autoresearch](../skills/autoresearch/SKILL.md) | Automated experiment loop |');
  assert.equal(fromMd.length, 1);
  assert.equal(fromMd[0].slug, 'autoresearch');
  assert.equal(fromMd[0].description, 'Automated experiment loop');
});

test('parseOpenAiCuratedSkills parses official curated directories', () => {
  const items = parseOpenAiCuratedSkills([{ type: 'dir', name: 'cloudflare-deploy', html_url: 'https://github.com/openai/skills/tree/main/skills/.curated/cloudflare-deploy' }]);
  assert.equal(items.length, 1);
  assert.equal(items[0].source, 'openai/skills');
  assert.equal(items[0].tier, 'A');
});

test('parseAshSkillsIndex and parseAgenticSkillsSitemap work', () => {
  const ash = parseAshSkillsIndex([{ id: '2d-games', path: 'skills/game-development/2d-games', category: 'game-development', name: '2d-games', description: '2D games', risk: 'unknown' }]);
  assert.equal(ash[0].source, 'agent-skills-hub/agent-skills-hub');
  assert.equal(ash[0].tier, 'B');

  const as = parseAgenticSkillsSitemap('<urlset><url><loc>https://agenticskills.io/skills/code-review</loc></url></urlset>');
  assert.equal(as.length, 1);
  assert.equal(as[0].slug, 'code-review');
  assert.equal(as[0].entrypoint, 'https://agenticskills.io/skills/code-review/SKILL.md');
});

test('parseClawHubSearchResults preserves downloads, stars, and suspicious risk', () => {
  const items = parseClawHubSearchResults({
    results: [{
      id: 'clawhub:1', slug: 'proactive-agent', displayName: 'Proactive Agent', ownerHandle: 'bestrocky',
      downloads: 42000, featured: true, categories: ['agents'], summary: 'Proactive helper',
      canonicalUrl: '/bestrocky/skills/proactive-agent',
      native: { skill: { isSuspicious: true, stats: { installs: 1500, stars: 66 } } },
    }],
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].tier, 'A');
  assert.equal(items[0].risk, 'suspicious');
  assert.equal(items[0].stars, 66);
});

test('validateCustomSourceInput blocks private/http URLs and accepts owner/repo + https', () => {
  assert.equal(validateCustomSourceInput('http://example.com/index.json').ok, false);
  assert.equal(validateCustomSourceInput('https://127.0.0.1/index.json').ok, false);
  assert.equal(validateCustomSourceInput('https://192.168.1.1/index.json').ok, false);
  const gh = validateCustomSourceInput('anthropics/skills');
  assert.equal(gh.ok, true);
  assert.equal(gh.kind, 'github');
  assert.ok(gh.urls.length >= 3);
  const url = validateCustomSourceInput('https://example.com/skills.json');
  assert.equal(url.ok, true);
  assert.equal(url.kind, 'url');
});

test('parseGenericSkillCatalog handles marketplace and array shapes', () => {
  const fromMp = parseGenericSkillCatalog({ plugins: [{ name: 'core', skills: ['./skills/a'] }] }, { id: 'tap-1', name: 'My Tap', repo: 'me/my-skills', tier: 'A' });
  assert.equal(fromMp.length, 1);
  assert.equal(fromMp[0].tier, 'A');
  assert.equal(fromMp[0].source, 'me/my-skills');

  const fromArr = parseGenericSkillCatalog([{ id: 'my-skill', name: 'My Skill', description: 'Hi', category: 'ops' }], { id: 'tap-2', name: 'Tap 2', tier: 'B' });
  assert.equal(fromArr.length, 1);
  assert.equal(fromArr[0].slug, 'my-skill');
  assert.equal(fromArr[0].category, 'ops');
});

test('safeRelativeSkillPath allows parenthesized category dirs and blocks traversal', () => {
  assert.equal(
    safeRelativeSkillPath('packages/skills-catalog/skills/(quality)/web-accessibility/SKILL.md'),
    'packages/skills-catalog/skills/(quality)/web-accessibility/SKILL.md'
  );
  assert.equal(safeRelativeSkillPath('../evil/SKILL.md'), '');
  assert.equal(safeRelativeSkillPath('foo;rm/SKILL.md'), '');
});

test('curated direct parsers (TLC, Addy, samberGo, IllySeo, AGY bundles) extract metadata and tokens', () => {
  const tlc = parseTlcSkillsRegistry({
    skills: [{
      name: 'accessibility',
      description: 'Audit and improve web accessibility',
      category: 'quality',
      path: '(quality)/web-accessibility',
      author: 'web-quality-skills',
      contentHash: 'abc123',
    }],
  });
  assert.equal(tlc.length, 1);
  assert.equal(tlc[0].attribution, 'Tech Leads Club (CC-BY-4.0)');
  assert.equal(tlc[0].contentHash, 'abc123');
  assert.ok(tlc[0].estDescTokens > 0);

  const addy = parseAddySkillsReadme('### Define - Clarify\n| [interview-me](skills/interview-me/SKILL.md) | One-question interview | Ask is vague |\n');
  assert.equal(addy.length, 1);
  assert.equal(addy[0].category, 'define');
  assert.match(addy[0].description, /One-question interview/);

  const samber = parseSamberGolangReadme([
    '| ⭐️ | ✅ `golang-safety` | ⚡ | -58% | 78 | 2,614 | 5,384 |',
    '|  | ❌ `golang-temporal` |  | — | 0 | 0 | 0 |',
    '#### `golang-safety`',
    'Defensive Go coding.',
  ].join('\n'));
  assert.equal(samber.length, 1);
  assert.equal(samber[0].slug, 'golang-safety');
  assert.equal(samber[0].estDescTokens, 78);
  assert.equal(samber[0].skillMdTokens, 2614);
  assert.equal(samber[0].dirTokens, 5384);
  assert.equal(samber[0].description, 'Defensive Go coding.');

  const illy = parseIllySeoReadme('| [`on-page`](seo/on-page/SKILL.md) | Technical + on-page SEO fixes | *"Run /on-page"* |');
  assert.equal(illy.length, 1);
  assert.equal(illy[0].category, 'seo');
  assert.equal(illy[0].source, 'Illyism/seo-skills');

  const bundles = parseAntigravityBundles({
    bundles: { 'core-dev': { description: 'Essentials', skills: ['api-design-principles', 'debugger'] } },
  });
  assert.equal(bundles.length, 1);
  assert.equal(bundles[0].count, 2);
});
