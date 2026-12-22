import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { OrchestratorStore } from "../lib/store.mjs";
import { normalizeReinforceMode } from "../lib/reinforce-mode.mjs";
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
      conversationId: "c1", initialNumSteps: 2, modelName: "models/deepseek/r1",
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

test("路线 B 提示：三档均禁用外接模型原生 invoke_subagent 并引导 worker_execute", () => {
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
      assert.match(txt, /so_worker_execute/, mode);
      assert.match(txt, /409\/SubagentRoutingError/, mode);
      assert.match(txt, /不在原生子代理面板/, mode);
      assert.match(txt, /串行或拆分文件/, mode);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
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
