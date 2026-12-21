/**
 * core/spa-proxy.smoke.test.mjs
 * 核心 HTTP 路由与静态资源冒烟测试（port: 0 随机端口，验证完干净退出）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSpaProxy } from "./spa-proxy.mjs";

// 隔离数据目录：禁止冒烟测试读取或改写真实用户 ~/.gemini 下的协奏台/健康分/探活缓存
const TEST_TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "spa-proxy-smoke-"));
process.env.EXTERNAL_ORCHESTRATOR_DATA_DIR = path.join(TEST_TMP_DIR, "external-orchestrator");
process.env.STITUO_DATA_DIR = path.join(TEST_TMP_DIR, "stitu-o-studio");
process.env.STITUO_PROVIDER_HEALTH_PATH = path.join(TEST_TMP_DIR, "provider-health.json");
process.env.STITUO_MODEL_PROBE_CACHE_PATH = path.join(TEST_TMP_DIR, "model-probe-cache.json");
process.on("exit", () => { try { fs.rmSync(TEST_TMP_DIR, { recursive: true, force: true }); } catch {} });

test("spa-proxy smoke: core static assets and read-only APIs return 200", async () => {
  const runtimePath = path.join(process.cwd(), "runtime.json");
  const beforeRuntime = fs.existsSync(runtimePath) ? fs.readFileSync(runtimePath, "utf8") : null;
  const mockAdapter = {
    getHealth: () => ({ ok: true, mode: "smoke" }),
    listTools: () => [{ name: "so_room_list" }],
    listRules: () => [],
    callTool: async () => ({ result: { content: [{ text: "{}" }] } })
  };
  const proxy = createSpaProxy({ spaDir: process.cwd(), port: 0, indexFile: "stitu_console.html", adapter: mockAdapter, writeRuntime: false });
  const srv = await proxy.start();
  const base = `http://127.0.0.1:${srv.port}`;

  try {
    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes("persp-chatroom"));

    for (const p of [
      "/assets/console.css",
      "/assets/visuals.css",
      "/assets/modules/app-core.js",
      "/assets/modules/i18n.js",
      "/assets/modules/models-ledger.js",
      "/assets/modules/experts.js",
      "/assets/modules/cockpit.js",
      "/assets/modules/skills.js",
      "/assets/modules/guard.js",
      "/assets/modules/system-ops.js",
      "/assets/modules/roi-viz.js",
      "/assets/modules/pipeline-ui.js",
      "/assets/modules/chatroom-visuals.js",
      "/assets/modules/health-sparkline.js",
      "/assets/modules/cockpit-swimlane.js",
      "/assets/modules/weekly-poster.js",
      "/assets/modules/cmd-palette.js",
      "/assets/modules/onboarding-wizard.js",
      "/assets/modules/host-quota.js",
      "/assets/chatroom.js",
      "/assets/chatroom.css",
      "/api/chatrooms",
      "/api/chatrooms/memory/search?q=test",
      "/api/agency/eval-index",
      "/api/roi/summary",
      "/api/pipelines",
      "/api/projects",
      "/api/skills/installed",
      "/api/skills/pool",
      "/api/host-quota",
      "/api/system/context-hud"
    ]) {
      const r = await fetch(`${base}${p}`);
      assert.equal(r.status, 200, `Expected 200 for ${p}, got ${r.status}`);
    }
    for (const p of ["/api/health", "/api/tools", "/api/rules"]) {
      const r = await fetch(`${base}${p}`);
      assert.ok(r.status === 200 || r.status === 503, `Expected 200/503 for ${p}, got ${r.status}`);
    }

    const evalIdx = await (await fetch(`${base}/api/agency/eval-index`)).json();
    assert.equal(typeof evalIdx, "object");

    const ctxHud = await (await fetch(`${base}/api/system/context-hud`)).json();
    assert.equal(typeof ctxHud, "object");
    assert.equal(ctxHud.ok, true);
    assert.equal(typeof ctxHud.available, "boolean");

    const hostQuota = await (await fetch(`${base}/api/host-quota`)).json();
    assert.equal(hostQuota.ok, true);
    assert.equal(typeof hostQuota.available, "boolean");
    assert.equal(typeof hostQuota.stale, "boolean");

    const healthRes = await fetch(`${base}/api/orch/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);
    assert.equal(typeof healthJson.health, "object");

    // 畸形 JSON 不得静默清空全量健康分
    const postJson = (payload) => fetch(`${base}/api/orch/health/reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    });
    const badReset = await postJson("{invalid");
    assert.equal(badReset.status, 400);
    assert.equal((await badReset.json()).ok, false);
    const arrayReset = await postJson({ providerId: [] });
    assert.equal(arrayReset.status, 400);
    const emptyReset = await postJson({});
    assert.equal(emptyReset.status, 400);
    const singleReset = await postJson({ providerId: "p1" });
    assert.equal(singleReset.status, 200);
    const singleJson = await singleReset.json();
    assert.equal(singleJson.ok, true);
    assert.equal(typeof singleJson.health, "object");
    const allReset = await postJson({ all: true });
    assert.equal(allReset.status, 200);
    assert.equal((await allReset.json()).ok, true);

    // 隔离断言：/api/chatrooms 已请求过后，chatroom bundle 必须落在 STITUO_DATA_DIR 下而非真实 ~/.gemini
    const envDataDir = process.env.STITUO_DATA_DIR;
    assert.ok(envDataDir, "STITUO_DATA_DIR 未设置");
    assert.ok(fs.existsSync(path.join(envDataDir, "chatrooms", "rooms")), "隔离目录下缺少 chatrooms/rooms");
    assert.ok(fs.existsSync(path.join(envDataDir, "memory-index.sqlite")), "隔离目录下缺少 memory-index.sqlite");

    // 路由参数校验与错误响应契约（ok:false）
    const pgNoPrompt = await fetch(`${base}/api/orch/playground`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: "missing" }) });
    assert.equal(pgNoPrompt.status, 400);
    const pgNoPromptJson = await pgNoPrompt.json();
    assert.equal(pgNoPromptJson.ok, false);
    assert.match(String(pgNoPromptJson.error), /prompt required/);
    const pgMissingProv = await fetch(`${base}/api/orch/playground`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: "does-not-exist-xyz", prompt: "hi" }) });
    assert.equal(pgMissingProv.status, 404);
    assert.equal((await pgMissingProv.json()).ok, false);
    const testMissing = await fetch(`${base}/api/orch/provider/test`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: "does-not-exist-xyz" }) });
    assert.equal(testMissing.status, 404);
    assert.equal((await testMissing.json()).ok, false);
    const testModelsNoPid = await fetch(`${base}/api/orch/provider/test-models`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(testModelsNoPid.status, 400);
    assert.equal((await testModelsNoPid.json()).ok, false);
  } finally {
    proxy.stop();
  }
  // 回归守卫：冒烟测试不得覆写工作区真实 runtime.json
  const afterRuntime = fs.existsSync(runtimePath) ? fs.readFileSync(runtimePath, "utf8") : null;
  assert.equal(afterRuntime, beforeRuntime, "smoke test must not overwrite runtime.json");
});

test("spa-proxy contract: prompt optimize accepts rawPrompt alias and rules accept rule alias", async () => {
  const addedRules = [];
  const mockBus = {
    getRules: () => [],
    getActiveRules: () => [],
    getActivePreset: () => null,
    addRule: (payload) => {
      addedRules.push(payload);
      return { ok: true, rule: { id: "rule-test", ...payload } };
    },
    healthbar: () => ({ ok: true, state: "healthy" }),
    getTraceStore: () => new Map(),
    traceNode: () => {},
  };
  const mockRouter = {
    callTool: async () => ({
      ok: true,
      result: { content: [{ text: JSON.stringify({ optimizedPrompt: "<role>test</role>", changelog: ["ok"] }) }] },
    }),
  };
  const proxy = createSpaProxy({
    spaDir: process.cwd(),
    port: 0,
    indexFile: "stitu_console.html",
    bus: mockBus,
    router: mockRouter,
    writeRuntime: false,
  });
  const srv = await proxy.start();
  const base = `http://127.0.0.1:${srv.port}`;

  try {
    const optRes = await fetch(`${base}/api/prompt/optimize`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawPrompt: "帮我检查代码安全问题", template: "gemini-agy-agent", enableDspy: true, enableEval: true }),
    });
    assert.equal(optRes.status, 200);
    const optData = await optRes.json();
    assert.equal(optData.ok, true);
    assert.ok(optData.optimizedPrompt);
    assert.equal(typeof optData.evaluation?.after?.total, "number");

    const ruleRes = await fetch(`${base}/api/rules`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rule: "沉淀的避坑规则", scope: "project", source: "chatroom:test" }),
    });
    assert.equal(ruleRes.status, 200);
    const ruleData = await ruleRes.json();
    assert.equal(ruleData.ok, true);
    assert.equal(addedRules.length, 1);
    assert.equal(addedRules[0].content, "沉淀的避坑规则");
    assert.deepEqual(addedRules[0].scope, ["*"]);
  } finally {
    proxy.stop();
  }
});
