import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXTERNAL_CATALOG_SOURCES,
  parseAnthropicMarketplace,
  parseCopilotSkillsPayload,
  parseOpenAiCuratedSkills,
  parseAshSkillsIndex,
  parseAgenticSkillsSitemap,
  parseClawHubSearchResults,
  validateCustomSourceInput,
  parseGenericSkillCatalog,
} from './skills-sources.mjs';

test('EXTERNAL_CATALOG_SOURCES includes tier 1 and tier 2 sources', () => {
  for (const id of ['antigravity', 'google', 'anthropic', 'copilot', 'openai', 'awesome', 'ash', 'agenticskills']) {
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
