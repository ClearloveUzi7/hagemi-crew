import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { isTransientFailure } from "../../auto-continue/lib/engine.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const routingPath = path.resolve(__dirname, "../runtime/dist/proxy/subagentRouting.js");
const require = createRequire(import.meta.url);

function loadSubagentRouting() {
  const code = fs.readFileSync(routingPath, "utf8");
  const mod = { exports: {} };
  const wrapper = vm.runInThisContext(
    `(function(exports, require, module, __filename, __dirname) {\n${code}\n})`,
    { filename: routingPath },
  );
  wrapper(mod.exports, require, mod, routingPath, path.dirname(routingPath));
  return mod.exports;
}

const { SubagentRoutingBridge } = loadSubagentRouting();

const UUID1 = "11111111-1111-1111-1111-111111111111";
const UUID2 = "22222222-2222-2222-2222-222222222222";
const UUID3 = "33333333-3333-3333-3333-333333333333";

test("quoted marker in middle of initial user message is stripped without 409", () => {
  const b = new SubagentRoutingBridge();
  const r = b.prepareRequest(
    { contents: [{ role: "user", parts: [{ text: `分析：包含字面量 [antigravity-subagent-route:${UUID1}] 结尾` }] }] },
    () => undefined,
  );
  assert.equal(r.modelName, undefined);
  assert.equal(r.body.contents[0].parts[0].text, "分析：包含字面量  结尾");
});

test("marker in non-initial user message is stripped as history without 409", () => {
  const b = new SubagentRoutingBridge();
  const r = b.prepareRequest(
    {
      contents: [
        { role: "user", parts: [{ text: "第一轮正常" }] },
        { role: "model", parts: [{ text: "回复" }] },
        { role: "user", parts: [{ text: `历史 [antigravity-subagent-route:${UUID1}]` }] },
      ],
    },
    () => undefined,
  );
  assert.equal(r.modelName, undefined);
  assert.equal(r.body.contents[2].parts[0].text, "历史 ");
});

test("multiple markers in initial user message are stripped without 409", () => {
  const b = new SubagentRoutingBridge();
  const r = b.prepareRequest(
    {
      contents: [
        { role: "user", parts: [{ text: `a [antigravity-subagent-route:${UUID1}] b [antigravity-subagent-route:${UUID2}] c` }] },
      ],
    },
    () => undefined,
  );
  assert.equal(r.modelName, undefined);
  assert.equal(r.body.contents[0].parts[0].text, "a  b  c");
});

test("unknown tail marker on initial child prompt still fails closed with 409", () => {
  const b = new SubagentRoutingBridge();
  assert.throws(
    () =>
      b.prepareRequest(
        { contents: [{ role: "user", parts: [{ text: `prompt\n\n[antigravity-subagent-route:${UUID1}]` }] }] },
        () => undefined,
      ),
    (err) => err?.name === "SubagentRoutingError" && err?.status === 409,
  );
});

test("live tail marker routes child conversation and strips marker", () => {
  const b = new SubagentRoutingBridge();
  b.markers.set(UUID3, { scope: "conversation:parent", toolId: "t1", selector: "pro", modelName: "my-pro", touched: Date.now() });
  const r = b.prepareRequest(
    { conversationId: "child1", contents: [{ role: "user", parts: [{ text: `do work\n\n[antigravity-subagent-route:${UUID3}]` }] }] },
    () => "my-pro",
  );
  assert.equal(r.modelName, "my-pro");
  assert.equal(r.body.contents[0].parts[0].text, "do work");
});

test("same-scope tail marker is treated as quoted text and stripped", () => {
  const b = new SubagentRoutingBridge();
  b.markers.set(UUID3, { scope: "conversation:parent", toolId: "t1", selector: "pro", modelName: "my-pro", touched: Date.now() });
  const r = b.prepareRequest(
    { conversationId: "parent", contents: [{ role: "user", parts: [{ text: `quoted\n\n[antigravity-subagent-route:${UUID3}]` }] }] },
    () => "my-pro",
  );
  assert.equal(r.modelName, undefined);
  assert.equal(r.body.contents[0].parts[0].text, "quoted");
});

test("auto-continue treats subagent routing 409 as permanent error", () => {
  assert.equal(
    isTransientFailure({ code: "409", status: 409, message: "transport error (Aborted, HTTP 409): Subagent model routing has expired or is unknown." }),
    false,
  );
  assert.equal(
    isTransientFailure({ code: "409", status: 409, message: "Multiple subagent model routes were found in one child prompt." }),
    false,
  );
  assert.equal(isTransientFailure({ code: "503", status: 503, message: "service unavailable" }), true);
  assert.equal(isTransientFailure({ code: "429", status: 429, message: "rate limit" }), true);
});
