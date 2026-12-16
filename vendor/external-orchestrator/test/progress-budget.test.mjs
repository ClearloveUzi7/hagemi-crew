// progress-budget.test.mjs — 覆盖 progress-digest.mjs (buildProgressDigest)
// 与 store.mjs (checkBudgetGuard / recordBudgetSample / resetBudgetGuard)
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildProgressDigest } from "../lib/progress-digest.mjs";
import { OrchestratorStore } from "../lib/store.mjs";
import { mkTmp, rmTmp } from "./helpers.mjs";

// ---------------------------------------------------------------- digest 基线
const BASE_RUN = {
  status: "running",
  step: 3,
  maxSteps: 10,
  stepsLog: [{ action: "read_file a.mjs", ok: true }, { action: "write_file b.mjs", ok: true }],
  trace: [
    { thoughtPreview: "thinking...", tools: [{ tool: "read_file", ok: true }, { tool: "read_file", ok: true }, { tool: "write_file", ok: true }] }
  ],
  createdFiles: ["a.mjs"],
  modifiedFiles: ["b.mjs", "c.mjs"],
  usage: { promptTokens: 12000, completionTokens: 8000, totalTokens: 20000 }
};

test("buildProgressDigest: 中/英摘要结构与确定性（两次输入完全一致）", () => {
  const d1 = buildProgressDigest(BASE_RUN);
  const d2 = buildProgressDigest(BASE_RUN);
  assert.deepEqual(d1, d2); // 纯规则、确定性输出

  assert.equal(d1.lang, "zh");
  assert.equal(d1.status, "running");
  assert.equal(d1.statusLabel, "运行中");
  assert.equal(d1.step, 3);
  assert.equal(d1.maxSteps, 10);
  assert.equal(d1.progressPct, 30);
  assert.equal(d1.lastAction, "write_file b.mjs");
  assert.equal(d1.lastActionFailed, false);
  assert.equal(d1.toolsCount, 3);
  assert.deepEqual(d1.toolsUsed, ["read_file", "write_file"]);
  assert.equal(d1.createdCount, 1);
  assert.equal(d1.modifiedCount, 2);
  assert.equal(d1.totalTokens, 20000);

  assert.ok(d1.digestZh.includes("状态：运行中"));
  assert.ok(d1.digestZh.includes("进度 3/10 步（30%）"));
  assert.ok(d1.digestZh.includes("最近动作：write_file b.mjs"));
  assert.ok(d1.digestZh.includes("工具调用 3 次"));
  assert.ok(d1.digestZh.includes("新建 1 个"));
  assert.ok(d1.digestZh.includes("修改 2 个"));
  assert.ok(d1.digestZh.includes("累计 tokens 20.0k"));
  assert.equal(d1.digest, d1.digestZh); // lang=zh 时 digest 指向中文

  const en = buildProgressDigest(BASE_RUN, { lang: "en" });
  assert.equal(en.lang, "en");
  assert.equal(en.digest, en.digestEn);
  assert.ok(en.digestEn.includes("status: running"));
  assert.ok(en.digestEn.includes("progress 3/10 steps (30%)"));
  assert.ok(en.digestEn.includes("last action: write_file b.mjs"));
  assert.ok(en.digestEn.includes("3 tool calls"));
});

test("buildProgressDigest: 空输入兜底、状态标签、失败动作与错误文本", () => {
  const d = buildProgressDigest(null);
  assert.equal(d.status, "running");
  assert.equal(d.step, 0);
  assert.equal(d.maxSteps, 0);
  assert.equal(d.progressPct, null);
  assert.equal(d.lastAction, "");
  assert.equal(d.toolsCount, 0);
  assert.ok(d.digestZh.includes("等待首个动作"));

  const labels = [
    ["completed", "已完成", "completed"],
    ["failed", "出错", "failed"],
    ["max_steps_reached", "已达步数上限", "step limit reached"],
    ["budget_stopped", "预算熔断停止", "budget circuit open"],
    ["BUDGET_CIRCUIT_OPEN", "预算熔断停止", "budget circuit open"],
    ["custom_status", "custom_status", "custom_status"] // 未知状态原样透出
  ];
  for (const [st, zh, en] of labels) {
    const r = buildProgressDigest({ status: st });
    assert.equal(r.statusLabel, zh);
    assert.ok(r.digestEn.includes(`status: ${en}`));
  }

  const fail = buildProgressDigest({
    status: "error",
    stepsLog: [{ action: "run_tests", ok: false, phase: "error" }],
    error: "boom",
    usage: { promptTokens: 5, completionTokens: 0 }
  });
  assert.equal(fail.lastAction, "run_tests");
  assert.equal(fail.lastActionFailed, true);
  assert.ok(fail.digestZh.includes("（失败）"));
  assert.ok(fail.digestZh.includes("错误：boom"));

  // maxSteps 缺省 → 「已进行 N 步」；文件超 3 个只列前 3
  const many = buildProgressDigest({
    step: 2,
    createdFiles: ["f1.mjs", "f2.mjs", "f3.mjs", "f4.mjs"],
    trace: [{ tools: [{ tool: "a" }] }]
  });
  assert.ok(many.digestZh.includes("已进行 2 步"));
  assert.equal(many.createdCount, 4);
  assert.ok(many.digestZh.includes("f1.mjs、f2.mjs、f3.mjs"));
  assert.ok(!many.digestZh.includes("f4.mjs）"));
  // 进度百分比封顶 100
  assert.equal(buildProgressDigest({ step: 99, maxSteps: 10 }).progressPct, 100);
});

// ------------------------------------------- store.mjs 预算熔断三件套（真实实例）
// 状态落盘于 <dataDir>/budget.json，跨实例共享；resetBudgetGuard() 清空账本恢复放行。
test("store: checkBudgetGuard / recordBudgetSample / resetBudgetGuard", async (t) => {
  const tmpDir = mkTmp("eo-budget-");
  t.after(() => rmTmp(tmpDir));

  await t.test("实例方法齐备、默认放行、reset 后仍放行", () => {
    const store = new OrchestratorStore(tmpDir);
    assert.equal(typeof store.checkBudgetGuard, "function");
    assert.equal(typeof store.recordBudgetSample, "function");
    assert.equal(typeof store.resetBudgetGuard, "function");

    // 默认配置 budgetMaxTokensPerHour=0（不限）→ 永远放行
    const closed = store.checkBudgetGuard();
    assert.equal(closed.open, false);
    assert.equal(closed.reason, "");
    assert.equal(closed.tokensLastHour, 0);
    assert.equal(closed.consecutiveFailures, 0);

    const reset = store.resetBudgetGuard();
    assert.deepEqual(reset.samples, []);
    assert.equal(reset.consecutiveFailures, 0);
    assert.equal(reset.tokensLastHour, 0);
    const afterReset = store.checkBudgetGuard();
    assert.equal(afterReset.open, false);
  });

  await t.test("超小时 Token 上限触发熔断 open === true", () => {
    const dir = `${tmpDir}-tokens`;
    const store = new OrchestratorStore(dir);
    // 上限 1000 tokens/小时，收窄失败熔断阈值避免误触
    store.updateRoutingAndSettings({
      worker: { budgetMaxTokensPerHour: 1000, budgetMaxConsecutiveFailures: 50 }
    });

    const r1 = store.recordBudgetSample({ tokens: 600, failed: false });
    assert.equal(r1.tokensLastHour, 600);
    assert.equal(r1.consecutiveFailures, 0);
    assert.equal(store.checkBudgetGuard().open, false); // 未达上限不熔断

    const r2 = store.recordBudgetSample({ tokens: 600, failed: false });
    assert.equal(r2.tokensLastHour, 1200); // 1 小时滑动窗口累计超限
    const guard = store.checkBudgetGuard();
    assert.equal(guard.open, true);
    assert.equal(guard.tokensLastHour, 1200);
    assert.ok(guard.reason.includes("budgetMaxTokensPerHour"), guard.reason);
    // 熔断态跨实例共享（同 dataDir 重新构造一个 store 仍读到同一份账本）
    const store2 = new OrchestratorStore(dir);
    assert.equal(store2.checkBudgetGuard().open, true);
    rmTmp(dir);
  });

  await t.test("超连续失败上限触发熔断 open === true", () => {
    const dir = `${tmpDir}-failures`;
    const store = new OrchestratorStore(dir);
    // 失败上限 3 次，token 上限 0（不限）避免误触
    store.updateRoutingAndSettings({
      worker: { budgetMaxTokensPerHour: 0, budgetMaxConsecutiveFailures: 3 }
    });

    store.recordBudgetSample({ tokens: 10, failed: true });
    store.recordBudgetSample({ tokens: 10, failed: true });
    assert.equal(store.checkBudgetGuard().open, false); // 2/3 未达上限
    assert.equal(store.checkBudgetGuard().consecutiveFailures, 2);

    store.recordBudgetSample({ tokens: 10, failed: true }); // 第 3 次连续失败
    const guard = store.checkBudgetGuard();
    assert.equal(guard.open, true);
    assert.equal(guard.consecutiveFailures, 3);
    assert.ok(guard.reason.includes("budgetMaxConsecutiveFailures"), guard.reason);

    // 成功一次即清零连续失败计数，熔断关闭
    store.recordBudgetSample({ tokens: 10, failed: false });
    assert.equal(store.checkBudgetGuard().open, false);
    assert.equal(store.checkBudgetGuard().consecutiveFailures, 0);
    rmTmp(dir);
  });

  await t.test("resetBudgetGuard() 后恢复 open === false", () => {
    const dir = `${tmpDir}-reset`;
    const store = new OrchestratorStore(dir);
    store.updateRoutingAndSettings({
      worker: { budgetMaxTokensPerHour: 500, budgetMaxConsecutiveFailures: 2 }
    });

    // 同时灌满两个阈值，双熔断
    store.recordBudgetSample({ tokens: 300, failed: true });
    store.recordBudgetSample({ tokens: 300, failed: true });
    assert.equal(store.checkBudgetGuard().open, true);

    // reset 清空账本：samples 空、连续失败归零、恢复放行
    const reset = store.resetBudgetGuard();
    assert.deepEqual(reset.samples, []);
    assert.equal(reset.consecutiveFailures, 0);
    assert.equal(reset.tokensLastHour, 0);

    const after = store.checkBudgetGuard();
    assert.equal(after.open, false, `reset 后应放行：${JSON.stringify(after)}`);
    assert.equal(after.reason, "");
    assert.equal(after.tokensLastHour, 0);
    assert.equal(after.consecutiveFailures, 0);

    // 落盘文件内容核对（budget.json 被重置为空账本）
    const state = JSON.parse(fs.readFileSync(`${dir}/budget.json`, "utf8"));
    assert.deepEqual(state.samples, []);
    assert.equal(state.consecutiveFailures, 0);
    assert.ok(Number.isFinite(state.resetAt));
    rmTmp(dir);
  });

  await t.test("record 返回值结构与脏输入兜底不抛异常", () => {
    const store = new OrchestratorStore(`${tmpDir}-dirty`);
    const r = store.recordBudgetSample({ tokens: 42 });
    assert.ok(Array.isArray(r.samples) && r.samples.length === 1);
    assert.equal(r.samples[0].tokens, 42);
    assert.equal(r.consecutiveFailures, 0);
    assert.equal(r.tokensLastHour, 42);

    assert.doesNotThrow(() => store.recordBudgetSample(undefined));
    assert.doesNotThrow(() => store.checkBudgetGuard());
    assert.doesNotThrow(() => store.resetBudgetGuard());
    rmTmp(`${tmpDir}-dirty`);
  });
});
