import test from "node:test";
import assert from "node:assert/strict";

import { classifyTaskTier } from "../vendor/external-orchestrator/lib/task-matcher.mjs";
import {
  MAX_GRILL_QUESTIONS,
  buildGrillPrompt,
  normalizeGrillQuestions,
  formatGrillAnswersToContext,
  formatDiscussionToSpec,
  slicePlanToTickets,
} from "./task-align.mjs";
import { evaluateSkillAB } from "./replay-bench.mjs";
import { buildGuardedCliPrompt } from "./cli-bridges/fleet-lanes.mjs";

test("task-matcher: classifyTaskTier routes tasks to free / cheap / strong upfront", () => {
  assert.equal(classifyTaskTier({ task: "把这段更新日志翻译成中文摘要" }).tier, "free");
  assert.equal(classifyTaskTier({ task: "做一轮 Grill Me 选择题需求对齐" }).tier, "free");
  assert.equal(classifyTaskTier({ task: "修复登录按钮的空指针 bug 并补单测", mode: "edit" }).tier, "cheap");
  assert.equal(classifyTaskTier({ task: "跨文件架构重构与并发死锁排查", mode: "edit" }).tier, "strong");
  assert.equal(classifyTaskTier({ task: "常规检查", review: true }).tier, "strong");
  assert.equal(classifyTaskTier({ task: "常规检查", goldfish: true }).tier, "strong");
});

test("task-align: Grill Me enforces max 5 questions and supports one-click defaults", () => {
  const prompt = buildGrillPrompt("重构计费模块", { maxQuestions: 25 });
  assert.match(prompt, /最多 5 道/);

  const raw = Array.from({ length: 8 }, (_, i) => ({
    id: `q${i + 1}`,
    question: `问题 ${i + 1}`,
    options: [
      { id: "a", label: "选项 A" },
      { id: "b", label: "选项 B", recommended: i === 0 },
    ],
  }));
  const normalized = normalizeGrillQuestions(raw);
  assert.equal(normalized.length, MAX_GRILL_QUESTIONS);
  assert.equal(normalized[0].defaultOptionId, "b");
  assert.equal(normalized[1].defaultOptionId, "a");

  const ctx = formatGrillAnswersToContext("重构计费模块", raw, { q1: "a" });
  assert.match(ctx, /问题 1 → 选项 A/);
  assert.match(ctx, /问题 2 → 选项 A（默认推荐）/);
});

test("task-align: ToSpec and ToTicket topological sort + cycle/missing detection", () => {
  const spec = formatDiscussionToSpec({
    title: "渠道原位改名",
    goals: ["不新建重复渠道"],
    acceptance: ["单测通过"],
  });
  assert.match(spec, /# Spec：渠道原位改名/);
  assert.match(spec, /不新建重复渠道/);
  assert.match(spec, /单测通过/);

  const ok = slicePlanToTickets([
    { id: "t1", title: "后端改名", dependsOn: [] },
    { id: "t2", title: "前端透传", dependsOn: [] },
    { id: "t3", title: "集成测试", dependsOn: ["t1", "t2"] },
  ]);
  assert.equal(ok.ok, true);
  assert.equal(ok.batches.length, 2);
  assert.equal(ok.batches[0].length, 2);
  assert.equal(ok.batches[1][0].id, "t3");

  const missing = slicePlanToTickets([{ id: "t1", dependsOn: ["ghost"] }]);
  assert.equal(missing.ok, false);
  assert.equal(missing.error, "missing_dependencies");

  const cycle = slicePlanToTickets([
    { id: "a", dependsOn: ["b"] },
    { id: "b", dependsOn: ["a"] },
  ]);
  assert.equal(cycle.ok, false);
  assert.equal(cycle.error, "cyclic_dependency");
});

test("replay-bench: evaluateSkillAB recommends keep / neutral / retire cleanly", () => {
  const empty = evaluateSkillAB([], [{ passed: true, tokens: 100 }]);
  assert.equal(empty.ok, false);
  assert.equal(empty.verdict, "insufficient_data");

  const retireDrop = evaluateSkillAB(
    [{ passed: true, tokens: 100 }, { passed: true, tokens: 100 }],
    [{ passed: true, tokens: 100 }, { passed: false, tokens: 100 }]
  );
  assert.equal(retireDrop.verdict, "retire");

  const retireBloat = evaluateSkillAB(
    [{ passed: true, tokens: 1000 }],
    [{ passed: true, tokens: 1500 }]
  );
  assert.equal(retireBloat.verdict, "retire");

  const keepGain = evaluateSkillAB(
    [{ passed: false, tokens: 1000 }, { passed: true, tokens: 1000 }],
    [{ passed: true, tokens: 1100 }, { passed: true, tokens: 1100 }]
  );
  assert.equal(keepGain.verdict, "keep");

  const keepSave = evaluateSkillAB(
    [{ passed: true, tokens: 1000 }],
    [{ passed: true, tokens: 800 }]
  );
  assert.equal(keepSave.verdict, "keep");
});

test("fleet-lanes: goldfish prompt includes Plan ENG Review checklist", () => {
  const p = buildGuardedCliPrompt("Review diff", { readOnly: true, goldfish: true });
  assert.match(p, /GOLDFISH BLIND REVIEW/);
  assert.match(p, /data flow, boundary conditions, failure modes/i);
});
