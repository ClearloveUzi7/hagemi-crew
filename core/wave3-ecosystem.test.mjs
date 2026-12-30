import test from "node:test";
import assert from "node:assert/strict";

import {
  EXTERNAL_CATALOG_SOURCES,
  CURATED_SKILL_REPOS_EXTRA,
  EXTERNAL_CLI_MCP_ECOSYSTEM,
} from "./skills-sources.mjs";
import { auditSkillLifecycle } from "./skill-audit.mjs";
import { generateSkillMarkdown, generateExpertCardMarkdown } from "./skill-scaffold.mjs";

test("skills-sources: strictly separates SKILL.md repos from external CLI/MCP tools", () => {
  // 确保非 SKILL.md 工具未混入 EXTERNAL_CATALOG_SOURCES
  const catalogIds = Object.keys(EXTERNAL_CATALOG_SOURCES);
  for (const banned of ["markitdown", "spec-kit", "graphify", "understand-anything", "agent-reach", "rea", "rtk", "omniroute"]) {
    assert.equal(catalogIds.includes(banned), false, `${banned} must not be inside EXTERNAL_CATALOG_SOURCES`);
  }
  assert.ok(CURATED_SKILL_REPOS_EXTRA.some((r) => r.repo === "mattpocock/skills"));
  assert.ok(CURATED_SKILL_REPOS_EXTRA.some((r) => r.repo === "garrytan/gstack"));

  const ecoIds = EXTERNAL_CLI_MCP_ECOSYSTEM.map((e) => e.id);
  for (const id of ["rtk", "caveman", "markitdown", "spec-kit", "rea", "omniroute", "graphify", "understand-anything", "agent-reach"]) {
    assert.ok(ecoIds.includes(id), `missing ecosystem entry ${id}`);
  }
});

test("skill-audit: auditSkillLifecycle detects cold skills and duplicate pairs", () => {
  const now = 1_700_000_000_000;
  const items = [
    { slug: "sql-opt-a", name: "SQL Optimizer", description: "Optimize SQL queries and indexes for postgres" },
    { slug: "sql-opt-b", name: "SQL Optimizer", description: "Optimize SQL queries and indexes for postgres" },
    { slug: "never-hit", name: "Legacy Helper", description: "Old helper script" },
    { slug: "fresh-one", name: "Fresh Tool", description: "Used yesterday" },
  ];
  const usageMap = {
    "never-hit": { count: 0, lastUsedAt: 0 },
    "sql-opt-a": { count: 3, lastUsedAt: now - 45 * 24 * 3600 * 1000 },
    "fresh-one": { count: 5, lastUsedAt: now - 24 * 3600 * 1000 },
  };
  const res = auditSkillLifecycle(items, usageMap, { staleDays: 30, nowMs: now });
  assert.equal(res.cold.length, 2);
  assert.ok(res.cold.some((c) => c.slug === "never-hit" && c.reason === "never_used"));
  assert.ok(res.cold.some((c) => c.slug === "sql-opt-a" && c.reason === "stale"));
  assert.equal(res.duplicatePairs.length, 1);
  assert.equal(res.duplicatePairs[0].a, "sql-opt-a");
  assert.equal(res.duplicatePairs[0].b, "sql-opt-b");
});

test("skill-scaffold: generates pure Markdown SKILL.md and expert card passing deterministic checks", () => {
  const skill = generateSkillMarkdown({
    slug: "Fast Check!",
    name: "Fast Check",
    description: "Run targeted syntax and unit checks before landing a small change.",
    workflowStyle: "workflow:minimal",
    rules: ["Read only changed files first.", "Run the smallest covering test."],
  });
  assert.equal(skill.kind, "skill-markdown");
  assert.equal(skill.slug, "fast-check");
  assert.equal(skill.ok, true);
  assert.match(skill.markdown, /^---\nname: fast-check/);
  assert.match(skill.markdown, /workflow:minimal/);

  const expert = generateExpertCardMarkdown({
    id: "DB Auditor",
    name: "数据库审计员",
    role: "专注检查 SQL 索引、事务边界与慢查询。",
    specialty: ["PostgreSQL", "索引优化"],
  });
  assert.equal(expert.kind, "expert-markdown");
  assert.equal(expert.id, "db-auditor");
  assert.equal(expert.ok, true);
  assert.match(expert.markdown, /# 数据库审计员/);
});
