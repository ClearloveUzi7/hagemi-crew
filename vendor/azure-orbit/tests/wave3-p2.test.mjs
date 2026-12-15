import test from "node:test";
import assert from "node:assert/strict";
import { applyThinkZhSystemDirective } from "../lib/think-zh-bridge.mjs";

test("Wave3: orbit applies think-zh system directive idempotently and respects off override", () => {
  const bridge = { thinkingLanguage: "zh", modelOverrides: { "claude": "off" }, systemDirective: "全程中文思考" };
  const s1 = applyThinkZhSystemDirective("You are a coder.", "deepseek-reasoner", bridge);
  assert.ok(s1.includes("[think-zh-bridge]"));
  assert.ok(s1.includes("全程中文思考"));
  assert.equal(applyThinkZhSystemDirective(s1, "deepseek-reasoner", bridge), s1);
  assert.equal(applyThinkZhSystemDirective("You are a coder.", "claude-sonnet-4", bridge), "You are a coder.");
});
