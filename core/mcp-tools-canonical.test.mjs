import test from "node:test";
import assert from "node:assert/strict";
import { stableSortObject, sortToolsCanonical, estimateTokens } from "./mcp-tools-canonical.mjs";
import { isCanonicalTools, estimateTurn0Budget } from "../scripts/check-prefix-budget.mjs";

test("stableSortObject sorts keys recursively without reordering arrays", () => {
  const input = {
    z: 1,
    a: { y: 2, b: [{ d: 1, c: 2 }, "keep-order"] },
  };
  const out = stableSortObject(input);
  assert.deepEqual(Object.keys(out), ["a", "z"]);
  assert.deepEqual(Object.keys(out.a), ["b", "y"]);
  assert.deepEqual(Object.keys(out.a.b[0]), ["c", "d"]);
  assert.equal(out.a.b[1], "keep-order");
  assert.deepEqual(Object.keys(input), ["z", "a"]); // not mutated
});

test("sortToolsCanonical orders by name deterministically and ignores key order", () => {
  const a = [
    { name: "so_b", inputSchema: { b: 1, a: 2 } },
    { name: "so_a", description: "x" },
    { name: "so_c", sourceTool: "c", source: "s" },
  ];
  const b = [
    { source: "s", sourceTool: "c", name: "so_c" },
    { name: "so_a", description: "x" },
    { inputSchema: { a: 2, b: 1 }, name: "so_b" },
  ];
  const outA = sortToolsCanonical(a);
  const outB = sortToolsCanonical(b);
  assert.deepEqual(outA.map((t) => t.name), ["so_a", "so_b", "so_c"]);
  assert.deepEqual(outA, outB);
  assert.equal(JSON.stringify(outA), JSON.stringify(outB));
  assert.equal(isCanonicalTools(outA), true);
  assert.equal(isCanonicalTools(a), false);
});

test("estimateTokens separates CJK and ASCII and stays positive", () => {
  assert.ok(estimateTokens("") === 0);
  assert.ok(estimateTokens("hello world") > 0);
  assert.ok(estimateTokens("汉".repeat(150)) === 100);
  assert.ok(estimateTokens("汉".repeat(300)) > estimateTokens("a".repeat(300)));
});

test("estimateTurn0Budget reports schema/rule tokens and enforces maxTokens", () => {
  const tools = [{ name: "b", description: "工具" }, { name: "a", description: "abc" }];
  const report = estimateTurn0Budget(tools, "规则文本", { maxTokens: 100000 });
  assert.equal(report.ok, true);
  assert.equal(report.toolCount, 2);
  assert.ok(report.schemaBytes > 0 && report.ruleBytes > 0);
  assert.equal(report.totalTokens, report.schemaTokens + report.ruleTokens);

  const tight = estimateTurn0Budget(tools, "规则文本", { maxTokens: 1 });
  assert.equal(tight.ok, false);
});
