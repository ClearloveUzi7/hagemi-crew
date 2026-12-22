import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXTERNAL_CATALOG_SOURCES,
  safeRelativeSkillPath,
  extractRawSkillPath,
  parseGoogleSkillsIndex,
  parseAasSkillsIndex,
  matchCatalogSkills,
  buildCatalogSkillRawUrls,
} from './skills-sources.mjs';

test('EXTERNAL_CATALOG_SOURCES defines antigravity, google, and awesome with 6h TTL', () => {
  for (const id of ['antigravity', 'google', 'awesome']) {
    const src = EXTERNAL_CATALOG_SOURCES[id];
    assert.ok(src, `missing source ${id}`);
    assert.equal(src.ttlMs, 6 * 3600 * 1000);
    assert.ok(src.urls.length >= 2);
  }
});

test('safeRelativeSkillPath rejects traversal and non-SKILL.md paths', () => {
  assert.equal(safeRelativeSkillPath('skills/cloud/audit/SKILL.md'), 'skills/cloud/audit/SKILL.md');
  assert.equal(safeRelativeSkillPath('../secret/SKILL.md'), '');
  assert.equal(safeRelativeSkillPath('skills/foo/README.md'), '');
  assert.equal(safeRelativeSkillPath('skills/foo/bar/SKILL.md?x=1'), '');
});

test('parseGoogleSkillsIndex parses nested cloud entrypoint cleanly', () => {
  const out = parseGoogleSkillsIndex({
    skills: [
      {
        name: 'agent-platform-access-audit',
        description: 'Audits AI agent data access in Google Cloud.',
        entrypoint: 'https://raw.githubusercontent.com/google/skills/main/skills/cloud/agent-platform-access-audit/SKILL.md',
      },
    ],
  });
  assert.equal(out.length, 1);
  assert.equal(out[0].source, 'google/skills');
  assert.equal(out[0].tier, 'A');
  assert.equal(out[0].category, 'cloud');
  assert.equal(out[0].skillPath, 'skills/cloud/agent-platform-access-audit/SKILL.md');
  assert.equal(out[0].url, 'https://github.com/google/skills/tree/main/skills/cloud/agent-platform-access-audit');
});

test('parseAasSkillsIndex preserves risk tag and builds raw urls', () => {
  const out = parseAasSkillsIndex([
    {
      id: '00-andruia-consultant',
      path: 'skills/00-andruia-consultant',
      category: 'andruia',
      name: '00-andruia-consultant',
      description: 'Plan de implementacion en espanol.',
      risk: 'caution',
      source: 'personal',
    },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].source, 'sickn33/agentic-awesome-skills');
  assert.equal(out[0].risk, 'caution');
  assert.equal(out[0].skillPath, 'skills/00-andruia-consultant/SKILL.md');
  const urls = buildCatalogSkillRawUrls('sickn33/agentic-awesome-skills', out[0].skillPath);
  assert.equal(urls.length, 2);
  assert.match(urls[0], /cdn\.jsdelivr\.net/);
  assert.match(urls[1], /raw\.githubusercontent\.com/);
});

test('extractRawSkillPath rejects wrong repo', () => {
  assert.equal(extractRawSkillPath('https://raw.githubusercontent.com/evil/repo/main/skills/a/SKILL.md', 'google/skills'), '');
  assert.equal(extractRawSkillPath('https://raw.githubusercontent.com/google/skills/main/skills/cloud/a/SKILL.md', 'google/skills'), 'skills/cloud/a/SKILL.md');
});

test('matchCatalogSkills ranks exact multi-token hits before partial hits', () => {
  const items = [
    { slug: 'a', name: 'Cloud Storage', description: 'GCP buckets' },
    { slug: 'b', name: 'Security Audit', description: 'Google Cloud IAM audit' },
    { slug: 'c', name: 'Frontend', description: 'CSS animations' },
  ];
  const matched = matchCatalogSkills(items, { tokens: ['cloud', 'audit'], limit: 10 });
  assert.deepEqual(matched.map(x => x.slug), ['b', 'a']);
});
