import { test } from "node:test";
import assert from "node:assert/strict";
import { parseReviewVerdict, isReviewMode } from "../lib/executor.mjs";

test("review: APPROVED 干净通过", () => {
  const v = parseReviewVerdict("APPROVED: 变更符合预期，无阻断问题。\n\n- 已核对写域白名单\n- 已核对单测覆盖");
  assert.equal(v.verdict, "approved");
  assert.equal(v.severity, null);
  assert.equal(v.contradictory, false);
  assert.ok(v.firstLine.startsWith("APPROVED:"));
});

test("review: CHANGES_REQUESTED (P1)", () => {
  const v = parseReviewVerdict("CHANGES_REQUESTED (P1): 存在阻断性缺陷，禁止合入。\n- 缺少写域校验");
  assert.equal(v.verdict, "changes_requested");
  assert.equal(v.severity, "P1");
  assert.equal(v.contradictory, false);
  assert.ok(v.firstLine.includes("CHANGES_REQUESTED (P1):"));
});

test("review: CHANGES_REQUESTED (P2)", () => {
  const v = parseReviewVerdict("CHANGES_REQUESTED (P2): 仅有非阻断改进建议。\n- 建议补充日志");
  assert.equal(v.verdict, "changes_requested");
  assert.equal(v.severity, "P2");
  assert.equal(v.contradictory, false);
});

test("review: 首行 APPROVED 但正文含 FAIL/P1 阻断项 -> 强制改判 + contradictory", () => {
  const v1 = parseReviewVerdict("APPROVED: 看起来没问题\n\nFAIL: 单测未通过\n其余正常");
  assert.equal(v1.verdict, "changes_requested");
  assert.equal(v1.severity, "P1");
  assert.equal(v1.contradictory, true);

  const v2 = parseReviewVerdict("APPROVED: 总体可以\n- P1 阻断项：未校验 allowedPaths");
  assert.equal(v2.verdict, "changes_requested");
  assert.equal(v2.severity, "P1");
  assert.equal(v2.contradictory, true);
});

test("review: 非协议文本返回 unknown 且不抛错", () => {
  const v = parseReviewVerdict("这是一段普通的复核说明，没有首行判词协议。");
  assert.equal(v.verdict, "unknown");
  assert.equal(v.severity, null);
  assert.equal(v.contradictory, false);
  assert.equal(v.matched, false);
  assert.equal(parseReviewVerdict("").verdict, "unknown");
  assert.equal(parseReviewVerdict(undefined).verdict, "unknown");
});

test("review: isReviewMode 仅 readonly 且显式 review 或 profile 命中", () => {
  assert.equal(isReviewMode("readonly", { review: true }, "default"), true);
  assert.equal(isReviewMode("readonly", {}, "code-review"), true);
  assert.equal(isReviewMode("readonly", {}, "security-audit"), true);
  assert.equal(isReviewMode("edit", { review: true }, "default"), false);
  assert.equal(isReviewMode("readonly", {}, "default"), false);
});
