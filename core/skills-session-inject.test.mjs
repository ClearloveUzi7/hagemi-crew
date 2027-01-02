/**
 * core/skills-session-inject.test.mjs
 * 覆盖：Skill「注入会话」真实落盘 / 本地 SKILL.md 读取 / 幂等 upsert / workspaceId 修复 /
 * 读取完整 SKILL.md / 规则删除路由 / PreInvocation Hook 自动注入主会话。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createBus } from "./bus.mjs";
import { createSkillsRoutes } from "./routes/skills.mjs";
import { createCoreApiRoutes } from "./routes/core-api.mjs";
import { OrchestratorStore } from "../vendor/external-orchestrator/lib/store.mjs";

const HOOK = path.resolve("vendor/external-orchestrator/hooks/pre-invocation.mjs");

function mkTmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function callRoute(handle, { method = "GET", url = "/", body = null } = {}) {
  const pathOnly = url.split("?")[0];
  let result = null;
  const req = { method, on() {} };
  const res = {};
  const send = (status, payload) => { result = { status, payload }; };
  const readBody = async () => body;
  const handled = await handle({
    req,
    res,
    path: pathOnly,
    url: url.startsWith("/") ? url : "/" + url,
    send,
    readBody,
  });
  return { handled, status: result?.status ?? null, body: result?.payload ?? null };
}

function runHook(dataDir, studioDir, payload) {
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    env: {
      ...process.env,
      EXTERNAL_ORCHESTRATOR_DATA_DIR: dataDir,
      STITUO_DATA_DIR: studioDir,
    },
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim() || "{}");
}

test("bus.addRule 同 id 幂等 upsert、自动补 workspaceId、通配规则不被场景预设裁剪、可删除", () => {
  const tmp = mkTmp("hc-bus-rules-");
  try {
    const dataDir = path.join(tmp, "data");
    const bus = createBus({ workspaceId: "ws-demo", dataDir });
    const r1 = bus.addRule({ id: "skill-demo", scope: ["*"], content: "v1", storage: "project" });
    assert.equal(r1.ok, true);
    assert.equal(r1.updated, false);
    assert.equal(r1.rule.workspaceId, "ws-demo");

    const r2 = bus.addRule({ id: "skill-demo", scope: ["*"], content: "v2", storage: "project" });
    assert.equal(r2.ok, true);
    assert.equal(r2.updated, true);
    assert.equal(bus.getRules().filter(r => r.id === "skill-demo").length, 1);
    assert.equal(bus.getRules().find(r => r.id === "skill-demo").content, "v2");

    bus.activatePreset("quick-fix");
    assert.ok(bus.getActiveRules().some(r => r.id === "skill-demo"), "通配技能规则不应被场景预设裁掉");

    const del = bus.deleteRule("skill-demo");
    assert.equal(del.ok, true);
    assert.ok(!bus.getRules().some(r => r.id === "skill-demo"));
    const persisted = JSON.parse(fs.readFileSync(path.join(dataDir, ".agy", "rules", "rules.json"), "utf8"));
    assert.ok(!persisted.some(r => r.id === "skill-demo"));
    assert.equal(bus.deleteRule("skill-demo").ok, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("bus 加载历史规则：同 id 去重保留真实正文，补齐缺失 workspaceId 并回写磁盘", () => {
  const tmp = mkTmp("hc-bus-load-");
  try {
    const dataDir = path.join(tmp, "data");
    const rulesFile = path.join(dataDir, ".agy", "rules", "rules.json");
    fs.mkdirSync(path.dirname(rulesFile), { recursive: true });
    fs.writeFileSync(rulesFile, JSON.stringify([
      { id: "skill-legacy", scope: ["*"], content: "启用 Agent Skill [legacy] (owner/repo)，遵循其标准工作流规范执行任务。", storage: "project", workspaceId: null },
      { id: "skill-legacy", scope: ["*"], content: "[Skill:legacy] 真实正文\n## 步骤\n1. step", storage: "project", workspaceId: null },
      { id: "my-note", scope: ["*"], content: "项目注意项", storage: "project" },
    ]), "utf8");

    const bus = createBus({ workspaceId: "ws-fix", dataDir });
    const legacy = bus.getRules().filter(r => r.id === "skill-legacy");
    assert.equal(legacy.length, 1);
    assert.match(legacy[0].content, /真实正文/);
    assert.equal(legacy[0].workspaceId, "ws-fix");
    const note = bus.getRules().find(r => r.id === "my-note");
    assert.equal(note.workspaceId, "ws-fix");
    assert.ok(bus.getActiveRules().some(r => r.id === "skill-legacy"));
    assert.ok(bus.getActiveRules().some(r => r.id === "my-note"));

    const persisted = JSON.parse(fs.readFileSync(rulesFile, "utf8"));
    assert.equal(persisted.filter(r => r.id === "skill-legacy").length, 1);
    assert.equal(persisted.find(r => r.id === "my-note").workspaceId, "ws-fix");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("注入会话（本地已装）：读取完整 SKILL.md 保留换行与 >600 字正文，二次注入幂等更新，readme 可读", async () => {
  const tmp = mkTmp("hc-skill-inject-");
  const prevStudio = process.env.STITUO_DATA_DIR;
  try {
    process.env.STITUO_DATA_DIR = path.join(tmp, "studio");
    const projectDir = path.join(tmp, "proj");
    const skillDir = path.join(projectDir, ".agy", "skills", "local-demo");
    fs.mkdirSync(skillDir, { recursive: true });
    const md = "---\nname: local-demo\ndescription: demo skill\n---\n\n# Local Demo\n\n## 步骤\n\n1. 先读代码\n2. 再跑测试\n\n" + "长文本内容 line\n".repeat(80);
    fs.writeFileSync(path.join(skillDir, "SKILL.md"), md, "utf8");

    const bus = createBus({ workspaceId: "ws-inject", dataDir: path.join(tmp, "data") });
    const handle = createSkillsRoutes({ spaDir: projectDir, bus, router: null, isWithinDir: () => true });

    const res = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/install",
      body: { slug: "local-demo", source: "local", mode: "session-inject", cwd: projectDir },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.local, true);
    assert.equal(res.body.updated, false);
    assert.ok(res.body.chars > 600, `expected full markdown chars, got ${res.body.chars}`);

    const rule = bus.getRules().find(r => r.id === "skill-local-demo");
    assert.ok(rule, "skill rule should be persisted in bus");
    assert.equal(rule.workspaceId, "ws-inject");
    assert.match(rule.content, /## 步骤/);
    assert.match(rule.content, /1\. 先读代码\n2\. 再跑测试/);
    assert.ok(rule.content.length > 700, "rule content must keep useful markdown, not 600-char stub");

    const res2 = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/install",
      body: { slug: "local-demo", source: "local", mode: "session-inject", cwd: projectDir },
    });
    assert.equal(res2.status, 200);
    assert.equal(res2.body.updated, true);
    assert.equal(bus.getRules().filter(r => r.id === "skill-local-demo").length, 1);

    bus.activatePreset("quick-fix");
    assert.ok(bus.getActiveRules().some(r => r.id === "skill-local-demo"));

    const rd = await callRoute(handle, {
      method: "GET",
      url: `/api/skills/readme?source=local&slug=local-demo&cwd=${encodeURIComponent(projectDir)}`,
    });
    assert.equal(rd.status, 200);
    assert.equal(rd.body.ok, true);
    assert.equal(rd.body.local, true);
    assert.equal(rd.body.content, md);

    // 核心 API 删除路由
    const handleCore = createCoreApiRoutes({
      spaDir: projectDir,
      bus,
      router: {},
      adapter: {},
      acBase: "http://127.0.0.1:1",
    });
    const del = await callRoute(handleCore, { method: "POST", url: "/api/rules/delete", body: { id: "skill-local-demo" } });
    assert.equal(del.status, 200);
    assert.equal(del.body.ok, true);
    assert.ok(!bus.getRules().some(r => r.id === "skill-local-demo"));
    const delAgain = await callRoute(handleCore, { method: "POST", url: "/api/rules/delete", body: { id: "skill-local-demo" } });
    assert.equal(delAgain.status, 404);
  } finally {
    if (prevStudio === undefined) delete process.env.STITUO_DATA_DIR;
    else process.env.STITUO_DATA_DIR = prevStudio;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("注入会话 / 读取 SKILL.md：本地缺失时诚实返回 404，不写入占位规则", async () => {
  const tmp = mkTmp("hc-skill-missing-");
  const prevStudio = process.env.STITUO_DATA_DIR;
  try {
    process.env.STITUO_DATA_DIR = path.join(tmp, "studio");
    const projectDir = path.join(tmp, "proj");
    fs.mkdirSync(projectDir, { recursive: true });
    const bus = createBus({ workspaceId: "ws-miss", dataDir: path.join(tmp, "data") });
    const handle = createSkillsRoutes({ spaDir: projectDir, bus, router: null, isWithinDir: () => true });
    const slug = "no-such-skill-9f8e7d";

    const inject = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/install",
      body: { slug, source: "local", mode: "session-inject", cwd: projectDir },
    });
    assert.equal(inject.status, 404);
    assert.equal(inject.body.ok, false);
    assert.ok(!bus.getRules().some(r => r.id === `skill-${slug}`));

    const rd = await callRoute(handle, {
      method: "GET",
      url: `/api/skills/readme?source=local&slug=${slug}&cwd=${encodeURIComponent(projectDir)}`,
    });
    assert.equal(rd.status, 404);
    assert.equal(rd.body.ok, false);
  } finally {
    if (prevStudio === undefined) delete process.env.STITUO_DATA_DIR;
    else process.env.STITUO_DATA_DIR = prevStudio;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("PreInvocation Hook：主会话自动注入已写入的 Skill/项目规则，不受外接调度开关影响", () => {
  const tmp = mkTmp("hc-hook-rules-");
  try {
    const dataDir = path.join(tmp, "orch");
    const studioDir = path.join(tmp, "studio");
    const rulesFile = path.join(studioDir, ".agy", "rules", "rules.json");
    fs.mkdirSync(path.dirname(rulesFile), { recursive: true });
    fs.writeFileSync(rulesFile, JSON.stringify([
      { id: "rule-001", scope: ["*.ts"], content: "通用默认规则不应注入", storage: "general" },
      { id: "skill-e2e", scope: ["*"], content: "[Skill:e2e]（来源 local:x）\n## 步骤\n1. 先写测试\n2. 再实现", storage: "project", workspaceId: "default" },
      { id: "my-project-rule", scope: ["*"], content: "项目自定义规则：禁止 console.log", storage: "project", workspaceId: "default" },
    ]), "utf8");

    const store = new OrchestratorStore(dataDir);
    store.upsertProvider({
      id: "mock", name: "DeepSeek", protocol: "openai",
      baseUrl: "http://127.0.0.1:1/v1", enabled: true, models: ["r1"], defaultModel: "r1",
    });
    store.updateRoutingAndSettings({ worker: { reinforceMode: "off" } });
    const offRes = runHook(dataDir, studioDir, { conversationId: "c-off", initialNumSteps: 1, modelName: "auto", lastUserInput: "好的" });
    assert.equal(offRes.injectSteps?.length, 1);
    const offText = offRes.injectSteps[0].systemMessage.systemMessage;
    assert.match(offText, /已注入会话规则/);
    assert.match(offText, /\[Skill:e2e\]/);
    assert.match(offText, /2\. 再实现/);
    assert.match(offText, /my-project-rule/);
    assert.doesNotMatch(offText, /通用默认规则不应注入/);

    // 同一会话后续步骤不重复注入；规则变化后自动重新注入
    const offAgain = runHook(dataDir, studioDir, { conversationId: "c-off", initialNumSteps: 2, modelName: "auto", lastUserInput: "好的" });
    assert.equal(offAgain.injectSteps?.length || 0, 0);
    fs.writeFileSync(rulesFile, JSON.stringify([
      { id: "rule-001", scope: ["*.ts"], content: "通用默认规则不应注入", storage: "general" },
      { id: "skill-e2e", scope: ["*"], content: "[Skill:e2e]（来源 local:x）\n## 步骤\n1. 先写测试\n2. 再实现\n3. 新增规则", storage: "project", workspaceId: "default", updatedAt: new Date().toISOString() },
    ]), "utf8");
    const offChanged = runHook(dataDir, studioDir, { conversationId: "c-off", initialNumSteps: 3, modelName: "auto", lastUserInput: "好的" });
    const changedText = (offChanged.injectSteps || []).map(s => s.systemMessage.systemMessage).join("\n");
    assert.match(changedText, /3\. 新增规则/);
    assert.doesNotMatch(changedText, /通用默认规则不应注入/);

    store.updateRoutingAndSettings({ worker: { reinforceMode: "supreme" } });
    const supRes = runHook(dataDir, studioDir, { conversationId: "c-sup", initialNumSteps: 1, modelName: "auto", lastUserInput: "修复登录超时问题并补测试" });
    assert.equal(supRes.injectSteps?.length, 2);
    const joined = supRes.injectSteps.map(s => s.systemMessage.systemMessage).join("\n");
    assert.match(joined, /\[Skill:e2e\]/);
    assert.match(joined, /极核零耗/);
    assert.doesNotMatch(joined, /通用默认规则不应注入/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("已安装扫描：解析 SKILL.md frontmatter 的 github/url/id（含 Markdown 链接写法）", async () => {
  const tmp = mkTmp("hc-skill-installed-");
  try {
    const projectDir = path.join(tmp, "proj");
    const skillDir = path.join(projectDir, ".agy", "skills", "ponytail");
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, "SKILL.md"), [
      "---",
      "name: ponytail",
      "description: demo",
      "url: [https://skills.yangsir.net/skill/gh-ponytail](https://skills.yangsir.net/skill/gh-ponytail)",
      "id: gh-ponytail",
      "github: [https://github.com/dietrichgebert/ponytail/tree/main/.openclaw/skills/ponytail](https://github.com/dietrichgebert/ponytail/tree/main/.openclaw/skills/ponytail)",
      "---",
      "",
      "# Ponytail",
    ].join("\n"), "utf8");
    const plainDir = path.join(projectDir, ".agy", "skills", "plain-skill");
    fs.mkdirSync(plainDir, { recursive: true });
    fs.writeFileSync(path.join(plainDir, "SKILL.md"), "---\nname: plain\ngithub: https://github.com/owner/repo\n---\n# Plain\n", "utf8");

    const handle = createSkillsRoutes({ spaDir: projectDir, bus: null, router: null, isWithinDir: () => true });
    const res = await callRoute(handle, { method: "GET", url: `/api/skills/installed?cwd=${encodeURIComponent(projectDir)}` });
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    const pt = res.body.project.find(s => s.slug === "ponytail");
    assert.ok(pt, "ponytail should be scanned");
    assert.equal(pt.githubUrl, "https://github.com/dietrichgebert/ponytail/tree/main/.openclaw/skills/ponytail");
    assert.equal(pt.url, "https://skills.yangsir.net/skill/gh-ponytail");
    assert.equal(pt.sfId, "gh-ponytail");
    const pl = res.body.project.find(s => s.slug === "plain-skill");
    assert.ok(pl, "plain-skill should be scanned");
    assert.equal(pl.githubUrl, "https://github.com/owner/repo");
    assert.equal(pl.url, "");
    assert.equal(pl.sfId, "");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("GET /api/skills/descs/stream：缓存命中首帧 SSE batch 秒返 + 附带中文译文 + done 结束", async () => {
  const tmp = mkTmp("hc-skill-descs-stream-");
  const prevStudio = process.env.STITUO_DATA_DIR;
  try {
    const studioDir = path.join(tmp, "studio");
    fs.mkdirSync(studioDir, { recursive: true });
    process.env.STITUO_DATA_DIR = studioDir;
    const now = Date.now();
    fs.writeFileSync(path.join(studioDir, "skill-descs.json"), JSON.stringify({
      "owner/repo/cached-a": { d: "Fast streaming description for cached skill A.", ts: now },
    }), "utf8");
    fs.writeFileSync(path.join(studioDir, "skill-zh.json"), JSON.stringify({
      "owner/repo/cached-a": { en: "Fast streaming description for cached skill A.", zh: "已缓存技能 A 的极速流式简介。", v: 2, ts: now },
    }), "utf8");

    const handle = createSkillsRoutes({ spaDir: tmp, bus: null, router: null, isWithinDir: () => true });
    const chunks = [];
    let statusCode = 0;
    let headers = {};
    const res = {
      writableEnded: false,
      writeHead(code, hdrs) { statusCode = code; headers = hdrs || {}; },
      write(chunk) { chunks.push(String(chunk)); },
      end() { this.writableEnded = true; },
    };
    const handled = await handle({
      req: { method: "GET", on() {} },
      res,
      path: "/api/skills/descs/stream",
      url: "/api/skills/descs/stream?ids=" + encodeURIComponent("owner/repo/cached-a"),
      send() {},
      readBody: async () => ({}),
    });
    assert.equal(handled, true);
    assert.equal(statusCode, 200);
    assert.match(String(headers["Content-Type"] || ""), /text\/event-stream/);
    assert.equal(res.writableEnded, true);
    const body = chunks.join("");
    assert.match(body, /event: batch/);
    assert.match(body, /Fast streaming description for cached skill A\./);
    assert.match(body, /已缓存技能 A 的极速流式简介。/);
    assert.match(body, /event: done/);
  } finally {
    if (prevStudio === undefined) delete process.env.STITUO_DATA_DIR;
    else process.env.STITUO_DATA_DIR = prevStudio;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("技能使用状态与更新时间：usage 落盘、activeSlugs 识别正在用、installed/stars 返回 updatedAt", async () => {
  const tmp = mkTmp("hc-skill-usage-upd-");
  const prevStudio = process.env.STITUO_DATA_DIR;
  try {
    const studioDir = path.join(tmp, "studio");
    const projectDir = path.join(tmp, "proj");
    fs.mkdirSync(studioDir, { recursive: true });
    process.env.STITUO_DATA_DIR = studioDir;

    // 预置 stars + updatedAt 缓存
    fs.writeFileSync(path.join(studioDir, "repo-stars.json"), JSON.stringify({
      "owner/demo-repo": { stars: 420, updatedAt: "2025-02-14", ts: Date.now() },
    }), "utf8");

    // 建两个本地已装技能：一个带 frontmatter updatedAt，一个兜底文件 mtime
    const s1 = path.join(projectDir, ".agy", "skills", "used-demo");
    const s2 = path.join(projectDir, ".agy", "skills", "mtime-demo");
    fs.mkdirSync(s1, { recursive: true });
    fs.mkdirSync(s2, { recursive: true });
    fs.writeFileSync(path.join(s1, "SKILL.md"), "---\nname: used-demo\nupdatedAt: 2026-06-01\n---\n# Used\n", "utf8");
    fs.writeFileSync(path.join(s2, "SKILL.md"), "---\nname: mtime-demo\n---\n# Mtime\n", "utf8");

    const bus = createBus({ workspaceId: "ws-usage", dataDir: path.join(tmp, "bus") });
    bus.addRule({ id: "skill-used-demo", scope: ["*"], content: "active skill", storage: "project" });

    const handle = createSkillsRoutes({ spaDir: projectDir, bus, router: null, isWithinDir: () => true });

    // 1) POST /api/skills/usage 记录使用
    const postU = await callRoute(handle, { method: "POST", url: "/api/skills/usage", body: { slug: "mtime-demo" } });
    assert.equal(postU.status, 200);
    assert.equal(postU.body.ok, true);
    assert.ok(postU.body.entry.lastUsedAt > 0);

    // 2) GET /api/skills/usage 返回 activeSlugs 与 usage
    const getU = await callRoute(handle, { method: "GET", url: "/api/skills/usage" });
    assert.equal(getU.status, 200);
    assert.ok(getU.body.activeSlugs.includes("used-demo"));
    assert.ok(getU.body.usage["mtime-demo"]?.lastUsedAt > 0);

    // 3) GET /api/skills/installed 返回 inUse / lastUsedAt / updatedAt
    const inst = await callRoute(handle, { method: "GET", url: `/api/skills/installed?cwd=${encodeURIComponent(projectDir)}` });
    assert.equal(inst.status, 200);
    const p1 = inst.body.project.find(x => x.slug === "used-demo");
    const p2 = inst.body.project.find(x => x.slug === "mtime-demo");
    assert.equal(p1.inUse, true);
    assert.equal(p1.updatedAt, "2026-06-01");
    assert.equal(p2.inUse, false);
    assert.ok(p2.lastUsedAt > 0);
    assert.match(p2.updatedAt, /^\d{4}-\d{2}-\d{2}$/);

    // 4) GET /api/skills/stars 返回 stars 与 updatedAt
    const st = await callRoute(handle, { method: "GET", url: "/api/skills/stars?repos=owner/demo-repo" });
    assert.equal(st.status, 200);
    assert.equal(st.body.stars["owner/demo-repo"], 420);
    assert.equal(st.body.updatedAt["owner/demo-repo"], "2025-02-14");
  } finally {
    if (prevStudio === undefined) delete process.env.STITUO_DATA_DIR;
    else process.env.STITUO_DATA_DIR = prevStudio;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
