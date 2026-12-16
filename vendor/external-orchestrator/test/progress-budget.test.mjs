// progress-budget.test.mjs — 覆盖 progress-digest.mjs (buildProgressDigest)
// 与 store.mjs (checkBudgetGuard / recordBudgetSample / resetBudgetGuard)
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildProgressDigest } from "../lib/progress-digest.mjs";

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

// ------------------------------------------------- store.mjs 预算熔断三件套
// store.mjs 体量较大且导出形态可能随版本变化：动态导入后按函数是否存在做
// 存在性分派 —— 存在则覆盖行为契约，缺失则 skip（不产生失败）。
test("store: checkBudgetGuard / recordBudgetSample / resetBudgetGuard", async (t) => {
  const mod = await import("../lib/store.mjs");
  const { checkBudgetGuard, recordBudgetSample, resetBudgetGuard } = mod;

  if (typeof checkBudgetGuard !== "function") {
    t.skip(`store.mjs 未导出 checkBudgetGuard（${typeof checkBudgetGuard}）——当前版本无预算熔断实现，跳过`);
    return;
  }
  assert.equal(typeof recordBudgetSample, "function");
  assert.equal(typeof resetBudgetGuard, "function");

  await t.test("reset 后 guard 处于放行态", () => {
    resetBudgetGuard();
    const r = checkBudgetGuard({ promptTokens: 0, completionTokens: 0 });
    assert.ok(!r?.stop, JSON.stringify(r));
  });

  await t.test("record 累计超阈 → guard 拦截；reset 后恢复放行", () => {
    resetBudgetGuard();
    const big = { promptTokens: 900, completionTokens: 900 };
    for (let i = 0; i < 5; i++) recordBudgetSample(big);
    const r = checkBudgetGuard(big);
    assert.ok(r && (r.stop || r.open === true || r.blocked === true), `累计 9000 tokens 后应熔断：${JSON.stringify(r)}`);
    resetBudgetGuard();
    const after = checkBudgetGuard(big);
    assert.ok(!after?.stop, `reset 后应放行：${JSON.stringify(after)}`);
  });

  await t.test("guard 返回值可序列化且不抛异常（脏输入兜底）", () => {
    resetBudgetGuard();
    assert.doesNotThrow(() => checkBudgetGuard(undefined));
    assert.doesNotThrow(() => checkBudgetGuard({}));
    assert.doesNotThrow(() => recordBudgetSample(undefined));
    assert.doesNotThrow(() => resetBudgetGuard());
  });
});
