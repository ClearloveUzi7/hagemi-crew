import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { OrchestratorStore } from "../lib/store.mjs";
import { executeWorkerTask, computeUsageCostUsd, normalizeBudgetParams } from "../lib/executor.mjs";
import { mkTmp, rmTmp } from "./helpers.mjs";

let server;
let baseUrl;
let requestCount = 0;

function parseDirective(messages) {
  const user = messages.find((m) => m.role === "user");
  const m = String(user?.content || "").match(/DIRECTIVE (\{.*\})/);
  return m ? JSON.parse(m[1]) : {};
}

before(async () => {
  server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const payload = JSON.parse(body || "{}");
    const d = parseDirective(payload.messages || []);
    requestCount += 1;
    const isFinal = d.final === true;
    const message = isFinal
      ? { role: "assistant", content: "FINAL_OK 任务已完成" }
      : {
        role: "assistant",
        content: "",
        tool_calls: [{ id: `call_${requestCount}`, type: "function", function: { name: "read_file", arguments: JSON.stringify({ path: `f${requestCount}.txt` }) } }]
      };
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      choices: [{ index: 0, message, finish_reason: isFinal ? "stop" : "tool_calls" }],
      usage: { prompt_tokens: 1000, completion_tokens: 50, total_tokens: 1050, prompt_tokens_details: { cached_tokens: 600 } }
    }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
});

after(() => new Promise((r) => server.close(r)));

function makeEnv(t) {
  const dataDir = mkTmp("eo-budget-data-");
  const workDir = mkTmp("eo-budget-work-");
  fs.writeFileSync(path.join(workDir, "a.txt"), "hello budget\n", "utf8");
  // 每次请求读取不同文件：避免触及防死循环早停阈值，使步数能稳定走到 maxSteps
  for (let i = 1; i <= 80; i++) {
    fs.writeFileSync(path.join(workDir, `f${i}.txt`), `hello budget ${i}\n`, "utf8");
  }
  t.after(() => { rmTmp(dataDir); rmTmp(workDir); });
  const store = new OrchestratorStore(dataDir);
  const provider = store.upsertProvider({
    name: "MockBudget",
    protocol: "openai",
    baseUrl,
    apiKey: "",
    models: ["mock-model"],
    defaultModel: "mock-model",
    pricing: { currency: "CNY", inputPer1M: 2, outputPer1M: 8, cachedInputPer1M: 0.5 }
  });
  return { store, dataDir, workDir, providerId: provider.id };
}

test("budget: maxTurns 超限中止（模型仍请求工具调用）", async (t) => {
  const { store, workDir, providerId } = makeEnv(t);
  const res = await executeWorkerTask(store, {
    task: 'DIRECTIVE {"final":false} 请持续读取文件',
    cwd: workDir,
    mode: "readonly",
    provider: providerId,
    model: "mock-model",
    maxTurns: 2
  });
  assert.equal(res.status, "budget_exhausted");
  assert.ok(res.summary.startsWith("[BUDGET_EXHAUSTED] "), "summary 需以 [BUDGET_EXHAUSTED] 开头");
  assert.equal(res.budget.exhausted, true);
  assert.equal(res.budget.reason, "maxTurns");
  assert.equal(res.budget.turns, 2);
  assert.ok(res.budget.totalTokens >= 2100);
  assert.ok(typeof res.budget.estCostUsd === "number" && res.budget.estCostUsd > 0);
  assert.ok(Array.isArray(res.trace));
  assert.equal(res.runId && typeof res.runId, "string");
  const run = store.getRun(res.runId);
  assert.equal(run.status, "budget_exhausted");
  assert.equal(run.budget.reason, "maxTurns");
});

test("budget: maxTotalTokens 超限中止", async (t) => {
  const { store, workDir, providerId } = makeEnv(t);
  const res = await executeWorkerTask(store, {
    task: 'DIRECTIVE {"final":false} 请持续读取文件',
    cwd: workDir,
    mode: "readonly",
    provider: providerId,
    model: "mock-model",
    maxTurns: 10,
    maxTotalTokens: 1500
  });
  assert.equal(res.status, "budget_exhausted");
  assert.ok(res.summary.startsWith("[BUDGET_EXHAUSTED] "));
  assert.equal(res.budget.reason, "maxTotalTokens");
  assert.equal(res.budget.turns, 2);
  assert.ok(res.budget.totalTokens >= 1500);
  assert.equal(store.getRun(res.runId).status, "budget_exhausted");
});

test("budget: maxCostUsd 超限中止（CNY pricing 折算 USD）", async (t) => {
  const { store, workDir, providerId } = makeEnv(t);
  // 单轮成本：CNY (400/1e6*2 + 600/1e6*0.5 + 50/1e6*8) = 0.0015 CNY -> /7.2 ≈ 0.00020833 USD
  const res = await executeWorkerTask(store, {
    task: 'DIRECTIVE {"final":false} 请持续读取文件',
    cwd: workDir,
    mode: "readonly",
    provider: providerId,
    model: "mock-model",
    maxTurns: 10,
    maxCostUsd: 0.0003
  });
  assert.equal(res.status, "budget_exhausted");
  assert.ok(res.summary.startsWith("[BUDGET_EXHAUSTED] "));
  assert.equal(res.budget.reason, "maxCostUsd");
  assert.equal(res.budget.turns, 2);
  assert.ok(res.budget.estCostUsd >= 0.0003);
  assert.equal(store.getRun(res.runId).status, "budget_exhausted");
});

test("budget: 未超限时正常 completed（最后一轮给出最终文本）", async (t) => {
  const { store, workDir, providerId } = makeEnv(t);
  const res = await executeWorkerTask(store, {
    task: 'DIRECTIVE {"final":true} 直接给出最终答复',
    cwd: workDir,
    mode: "readonly",
    provider: providerId,
    model: "mock-model",
    maxTurns: 5,
    maxTotalTokens: 100000,
    maxCostUsd: 1
  });
  assert.equal(res.status, "completed");
  assert.ok(String(res.summary).includes("FINAL_OK"));
  assert.equal(res.budget, undefined);
  assert.equal(store.getRun(res.runId).status, "completed");
});

test("budget: 未传 maxTurns 时遵循 maxSteps（readonly maxSteps=25 超过旧默认 20 不提前 budget_exhausted）", async (t) => {
  const { store, workDir, providerId } = makeEnv(t);
  const res = await executeWorkerTask(store, {
    task: 'DIRECTIVE {"final":false} 请持续读取文件',
    cwd: workDir,
    mode: "readonly",
    provider: providerId,
    model: "mock-model",
    maxSteps: 25
  });
  assert.equal(res.budget, undefined, "未显式传 maxTurns 不应返回 budget 对象");
  assert.notEqual(res.status, "budget_exhausted", "未传 maxTurns 不应被旧默认 20 轮提前截断");
  assert.equal(res.status, "max_steps_reached");
  assert.equal(res.steps, 25);
  assert.ok(res.steps > 20, "实际执行步数应超过旧默认 20");
  assert.equal(store.getRun(res.runId).status, "max_steps_reached");
  assert.equal(store.getRun(res.runId).maxSteps, 25);
  assert.equal(store.getRun(res.runId).budget, undefined);
});

test("budget: 纯函数 normalizeBudgetParams 默认值与下限", () => {
  assert.equal(normalizeBudgetParams({}, {}, "edit").maxTurns, 40);
  assert.equal(normalizeBudgetParams({}, {}, "full").maxTurns, 40);
  assert.equal(normalizeBudgetParams({}, {}, "readonly").maxTurns, 20);
  assert.equal(normalizeBudgetParams({ maxTurns: 0 }, {}, "edit").maxTurns, 40);
  assert.equal(normalizeBudgetParams({ maxTurns: -5 }, {}, "edit").maxTurns, 40);
  assert.equal(normalizeBudgetParams({ maxTurns: 7 }, {}, "edit").maxTurns, 7);
  assert.equal(normalizeBudgetParams({ maxTotalTokens: 0, maxCostUsd: -1 }, {}, "edit").maxTotalTokens, 0);
  assert.equal(normalizeBudgetParams({ maxTotalTokens: 0, maxCostUsd: -1 }, {}, "edit").maxCostUsd, 0);
  const cost = computeUsageCostUsd({ pricing: { currency: "USD", inputPer1M: 1, outputPer1M: 2, cachedInputPer1M: 0.1 } }, { promptTokens: 1000000, completionTokens: 1000000, cachedTokens: 0 });
  assert.ok(Math.abs(cost - 3) < 1e-9);
  assert.equal(computeUsageCostUsd({}, { promptTokens: 1000 }), 0);
});
