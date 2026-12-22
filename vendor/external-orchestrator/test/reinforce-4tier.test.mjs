import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { OrchestratorStore } from "../lib/store.mjs";
import { normalizeReinforceMode, normalizeSubagentRoute } from "../lib/reinforce-mode.mjs";
import { applyCompactReturn } from "../lib/compact-return.mjs";

const HOOK = path.resolve("vendor/external-orchestrator/hooks/pre-invocation.mjs");

function runHook(dataDir, payload) {
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    env: { ...process.env, EXTERNAL_ORCHESTRATOR_DATA_DIR: dataDir, STITUO_DATA_DIR: path.join(dataDir, "studio-empty") }
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.trim() || "{}");
}

function setupStore(mode) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hg-4tier-"));
  const store = new OrchestratorStore(dir);
  store.upsertProvider({
    id: "mock", name: "DeepSeek", protocol: "openai",
    baseUrl: "http://127.0.0.1:1/v1", enabled: true, models: ["r1"], defaultModel: "r1"
  });
  store.updateRoutingAndSettings({ worker: { reinforceMode: mode } });
  return { dir, store };
}

test("旧 6 档枚举自动平滑归一化为新 4 档", () => {
  assert.equal(normalizeReinforceMode("always"), "collab");
  assert.equal(normalizeReinforceMode("dual"), "collab");
  assert.equal(normalizeReinforceMode("invincible"), "supreme");
  assert.equal(normalizeReinforceMode("zero-burn"), "supreme");
  assert.equal(normalizeReinforceMode("off"), "off");
  assert.equal(normalizeReinforceMode("smart"), "smart");
});

test("3 档 supreme：原生模型与外接模型均注入（含主脑定案/终审与硬截断铁律）；短确认跳过", () => {
  const { dir } = setupStore("supreme");
  try {
    const nativeRes = runHook(dir, {
      conversationId: "c1", initialNumSteps: 1, modelName: "auto",
      lastUserInput: "修复聊天室样式错位"
    });
    assert.equal(nativeRes.injectSteps?.length, 1);
    const txt = nativeRes.injectSteps[0].systemMessage.systemMessage;
    assert.match(txt, /极核零耗/);
    assert.match(txt, /主脑只负责定方案/);
    assert.match(txt, /硬限 ≤20 行/);

    // 外接模型不再跳过：supreme 档下同样注入（移除 isExternalModel 放行分支）
    const extRes = runHook(dir, {
      conversationId: "c1-ext", initialNumSteps: 2, modelName: "models/deepseek/r1",
      lastUserInput: "修复聊天室样式错位"
    });
    assert.equal(extRes.injectSteps?.length, 1);
    assert.match(extRes.injectSteps[0].systemMessage.systemMessage, /极核零耗/);

    // 纯确认短句跳过
    const trivialRes = runHook(dir, {
      conversationId: "c1", initialNumSteps: 3, modelName: "auto",
      lastUserInput: "好的"
    });
    assert.deepEqual(trivialRes, {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("子代理派单策略：normalizeSubagentRoute 白名单校验与默认回落", () => {
  assert.equal(normalizeSubagentRoute("worker"), "worker");
  assert.equal(normalizeSubagentRoute("auto"), "auto");
  assert.equal(normalizeSubagentRoute("native"), "native");
  assert.equal(normalizeSubagentRoute("  AUTO "), "auto");
  assert.equal(normalizeSubagentRoute("invalid"), "worker");
  assert.equal(normalizeSubagentRoute(""), "worker");
  assert.equal(normalizeSubagentRoute(undefined), "worker");
  assert.equal(normalizeSubagentRoute("invalid", "native"), "native");
});

test("路线 B 提示：默认 worker 三档禁用原生 invoke_subagent 并引导 worker_execute（已瘦身）", () => {
  for (const mode of ["supreme", "collab", "smart"]) {
    const { dir } = setupStore(mode);
    try {
      const res = runHook(dir, {
        conversationId: `c-${mode}`, initialNumSteps: 1, modelName: "auto",
        lastUserInput: "修复聊天室样式错位并跑测试"
      });
      assert.equal(res.injectSteps?.length, 1, mode);
      const txt = res.injectSteps[0].systemMessage.systemMessage;
      assert.match(txt, /禁用原生 invoke_subagent/, mode);
      assert.match(txt, /静默回落成宿主自带模型/, mode);
      assert.match(txt, /so_worker_execute/, mode);
      assert.doesNotMatch(txt, /不在原生子代理面板/, mode);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("subagentRoute：auto / native 在 collab 与 smart 生效，supreme 强制 worker", () => {
  const cases = [
    { mode: "collab", route: "auto", mustMatch: /按任务分流/, mustNotMatch: /禁用原生 invoke_subagent/ },
    { mode: "smart", route: "native", mustMatch: /允许按需使用原生 invoke_subagent/, mustNotMatch: /禁用原生 invoke_subagent/ },
    { mode: "collab", route: "native", mustMatch: /409\/SubagentRoutingError/, mustNotMatch: /禁用原生 invoke_subagent/ },
    { mode: "supreme", route: "native", mustMatch: /禁用原生 invoke_subagent/, mustNotMatch: /允许按需使用原生 invoke_subagent/ },
    { mode: "supreme", route: "auto", mustMatch: /禁用原生 invoke_subagent/, mustNotMatch: /按任务分流/ },
  ];
  for (const c of cases) {
    const { dir, store } = setupStore(c.mode);
    try {
      store.updateRoutingAndSettings({ worker: { subagentRoute: c.route } });
      assert.equal(store.getPublicConfig().worker.subagentRoute, c.route);
      const res = runHook(dir, {
        conversationId: `c-${c.mode}-${c.route}`, initialNumSteps: 1, modelName: "auto",
        lastUserInput: "修复聊天室样式错位并跑测试"
      });
      assert.equal(res.injectSteps?.length, 1);
      const txt = res.injectSteps[0].systemMessage.systemMessage;
      assert.match(txt, c.mustMatch, `${c.mode}/${c.route}`);
      assert.doesNotMatch(txt, c.mustNotMatch, `${c.mode}/${c.route}`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("store 归一化：非法 subagentRoute 自动回落 worker", () => {
  const { dir, store } = setupStore("collab");
  try {
    store.updateRoutingAndSettings({ worker: { subagentRoute: "bogus" } });
    assert.equal(store.getPublicConfig().worker.subagentRoute, "worker");
    store.updateRoutingAndSettings({ worker: { subagentRoute: "auto" } });
    store.updateRoutingAndSettings({ worker: { subagentRoute: "weird" } });
    assert.equal(store.getPublicConfig().worker.subagentRoute, "auto");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Compact Return：supreme 档自动截断超长输出并落盘完整日志", () => {
  const { dir, store } = setupStore("supreme");
  try {
    const big = Array.from({ length: 80 }, (_, i) => `line ${i + 1}: verbose build output`).join("\n");
    const out = applyCompactReturn({ runId: "r_test_1", status: "ok", ok: true, summary: big }, store);
    assert.equal(out.compactedByTier, "supreme");
    assert.ok(out.summary.length < 1100);
    assert.ok(out.fullLogPath && fs.existsSync(out.fullLogPath));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Compact Return：含后缀不超预算、长副字段被裁剪、落盘失败不截断原文", () => {
  const { dir, store } = setupStore("supreme");
  try {
    const big = Array.from({ length: 60 }, (_, i) => `line ${i + 1}: xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`).join("\n");
    const out = applyCompactReturn({ runId: "r_test_2", status: "ok", summary: big, text: "y".repeat(4000), trace: [{ step: 1 }] }, store);
    assert.ok(out.text.length <= 900, `text should fit budget, got ${out.text.length}`);
    assert.ok(out.text.split("\n").length <= 20, `lines should fit budget, got ${out.text.split("\n").length}`);
    assert.ok(!("summary" in out), "long secondary text field should be dropped");
    assert.ok(!("trace" in out) && out.traceOmitted === 1);
    const logged = JSON.parse(fs.readFileSync(out.fullLogPath, "utf8"));
    assert.equal(logged.summary, big);

    const blocker = path.join(dir, "blocker");
    fs.writeFileSync(blocker, "x", "utf8");
    const badStore = { dataDir: blocker, getPublicConfig: () => ({ worker: { reinforceMode: "supreme" } }) };
    const fail = applyCompactReturn({ runId: "r_test_3", status: "ok", summary: big }, badStore);
    assert.equal(fail.summary, big, "failed log write must not truncate original text");
    assert.equal(fail.compactSkipped, "log-write-failed");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("按会话节流：首轮完整版 + 每 7 步短锚点 + 28 步补完整 + 变更立刻补发 + 后台结果永不节流", () => {
  const { dir, store } = setupStore("collab");
  try {
    const prompt = "修复聊天室样式错位并跑测试";
    // Step 1: 首轮完整版
    const s1 = runHook(dir, { conversationId: "th-1", initialNumSteps: 1, lastUserInput: prompt });
    assert.match(s1.injectSteps[0].systemMessage.systemMessage, /强力协作/);
    // Step 1 重复 & Step 2..7: 静默跳过
    assert.deepEqual(runHook(dir, { conversationId: "th-1", initialNumSteps: 1, lastUserInput: prompt }), {});
    assert.deepEqual(runHook(dir, { conversationId: "th-1", initialNumSteps: 2, lastUserInput: prompt }), {});
    assert.deepEqual(runHook(dir, { conversationId: "th-1", initialNumSteps: 7, lastUserInput: prompt }), {});
    // Step 8 (+7): ≤50 字短锚点
    const s8 = runHook(dir, { conversationId: "th-1", initialNumSteps: 8, lastUserInput: prompt });
    const anchor = s8.injectSteps[0].systemMessage.systemMessage;
    assert.match(anchor, /哈基米·协作/);
    assert.ok(anchor.length <= 50, `anchor too long: ${anchor.length}`);
    // 另一会话互不覆盖
    const other = runHook(dir, { conversationId: "th-2", initialNumSteps: 2, lastUserInput: prompt });
    assert.match(other.injectSteps[0].systemMessage.systemMessage, /强力协作/);
    // Step 29 (+28): 重新补发完整版（抗压缩失忆）
    const s29 = runHook(dir, { conversationId: "th-1", initialNumSteps: 29, lastUserInput: prompt });
    assert.match(s29.injectSteps[0].systemMessage.systemMessage, /强力协作/);
    // 未收割后台任务永不节流（即使在静默步 step 30）
    fs.writeFileSync(
      path.join(dir, "bg-uncollected.json"),
      JSON.stringify({ runs: [{ runId: "run_bg_1", status: "completed", finishedAt: Date.now() }] }),
      "utf8"
    );
    const s30 = runHook(dir, { conversationId: "th-1", initialNumSteps: 30, lastUserInput: prompt });
    assert.equal(s30.injectSteps?.length, 1);
    assert.match(s30.injectSteps[0].systemMessage.systemMessage, /待收割后台任务/);
    fs.unlinkSync(path.join(dir, "bg-uncollected.json"));
    // 渠道/档位变更立即补发完整版
    store.updateRoutingAndSettings({ worker: { reinforceMode: "smart" } });
    const s31 = runHook(dir, { conversationId: "th-1", initialNumSteps: 31, lastUserInput: prompt });
    assert.match(s31.injectSteps[0].systemMessage.systemMessage, /智能按需/);
    // 审查协议同轮仅发一次
    const revPrompt = "请审查并审计 core/router.mjs 的安全性并输出完整报告";
    const r1 = runHook(dir, { conversationId: "th-rev", initialNumSteps: 1, lastUserInput: revPrompt });
    assert.equal(r1.injectSteps?.length, 2);
    assert.match(r1.injectSteps[0].systemMessage.systemMessage, /异构复核判词协议/);
    const r2 = runHook(dir, { conversationId: "th-rev", initialNumSteps: 2, lastUserInput: revPrompt });
    assert.deepEqual(r2, {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
