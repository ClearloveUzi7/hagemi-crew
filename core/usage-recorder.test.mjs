import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import { normalizeUsage, recordExternalUsage } from "./usage-recorder.mjs";
import { OrchestratorStore } from "../vendor/external-orchestrator/lib/store.mjs";
import { ChatroomEngine } from "./chatroom-engine.mjs";
import { ChatroomEvalStore } from "./chatroom-eval.mjs";
import { AutoPipelineEngine } from "./auto-pipeline.mjs";
import { createPromptRoutes } from "./routes/prompt.mjs";

function tmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("normalizeUsage: 兼容 OpenAI / Anthropic / camelCase 格式并兜底计算 totalTokens", () => {
  assert.deepEqual(
    normalizeUsage({ prompt_tokens: 120, completion_tokens: 30, prompt_tokens_details: { cached_tokens: 40 } }),
    { promptTokens: 120, completionTokens: 30, totalTokens: 150, cachedTokens: 40 }
  );
  assert.deepEqual(
    normalizeUsage({ input_tokens: 200, output_tokens: 50, cache_read_input_tokens: 60 }),
    { promptTokens: 200, completionTokens: 50, totalTokens: 250, cachedTokens: 60 }
  );
  assert.deepEqual(
    normalizeUsage({ promptTokens: 80, completionTokens: 20, totalTokens: 0, cachedTokens: 10 }),
    { promptTokens: 80, completionTokens: 20, totalTokens: 100, cachedTokens: 10 }
  );
  assert.deepEqual(
    normalizeUsage(null),
    { promptTokens: 0, completionTokens: 0, totalTokens: 0, cachedTokens: 0 }
  );
});

test("recordExternalUsage: totalTokens <= 0 时跳过写盘", () => {
  let called = 0;
  const mockStore = {
    createRun: () => { called++; return { id: "r1" }; },
    updateRun: () => { called++; return {}; },
    recordBudgetSample: () => { called++; return {}; }
  };

  assert.equal(recordExternalUsage(mockStore, { source: "test", usage: {} }), null);
  assert.equal(recordExternalUsage(mockStore, { source: "test", usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 } }), null);
  assert.equal(recordExternalUsage(mockStore, { source: "test", usage: { totalTokens: -5 } }), null);
  assert.equal(called, 0);
});

test("recordExternalUsage: 有效 usage 真实写入 OrchestratorStore runs/index.json、budget 与 analytics", () => {
  const dir = tmpDir("usage-rec-store-");
  try {
    const store = new OrchestratorStore(dir);
    const run = recordExternalUsage(store, {
      source: "playground",
      role: "playground",
      providerId: "prov-1",
      model: "deepseek-chat",
      usage: { prompt_tokens: 300, completion_tokens: 100, total_tokens: 400, cached_tokens: 50 },
      durationMs: 1234,
      summary: "测试试跑任务",
      cwd: "playground"
    });

    assert.ok(run && run.id);
    assert.equal(run.status, "completed");
    assert.equal(run.durationMs, 1234);
    assert.deepEqual(run.usage, { promptTokens: 300, completionTokens: 100, totalTokens: 400, cachedTokens: 50 });

    const runs = store.listRuns(10);
    assert.equal(runs.length, 1);
    assert.equal(runs[0].id, run.id);
    assert.equal(runs[0].cwd, "playground");
    assert.equal(runs[0].profile, "playground");

    const analytics = store.getAnalytics();
    assert.equal(analytics.totals.completedRuns, 1);
    assert.equal(analytics.totals.totalTokens, 400);
    assert.equal(analytics.totals.cachedTokensTotal, 50);

    // 验证 recordBudget: false 不写 budget，failed 状态记录 failed: true
    const budgetCalls = [];
    const mockBudgetStore = {
      createRun: (m) => ({ id: "r_mock", ...m }),
      updateRun: (id, p) => ({ id, ...p }),
      recordBudgetSample: (s) => { budgetCalls.push(s); }
    };
    recordExternalUsage(mockBudgetStore, {
      source: "chatroom",
      usage: { totalTokens: 80 },
      recordBudget: false
    });
    assert.equal(budgetCalls.length, 0);

    recordExternalUsage(mockBudgetStore, {
      source: "prompt-optimizer",
      usage: { totalTokens: 90 },
      status: "failed"
    });
    assert.deepEqual(budgetCalls, [{ tokens: 90, failed: true }]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("recordExternalUsage: 缺失或异常 orchStore 绝不抛错", () => {
  assert.equal(recordExternalUsage(null, { usage: { totalTokens: 10 } }), null);
  assert.equal(recordExternalUsage(undefined, { usage: { totalTokens: 10 } }), null);
  assert.equal(recordExternalUsage({}, { usage: { totalTokens: 10 } }), null);
  assert.equal(
    recordExternalUsage({
      createRun: () => { throw new Error("disk error"); },
      updateRun: () => {}
    }, { usage: { totalTokens: 10 } }),
    null
  );
  assert.equal(
    recordExternalUsage({
      createRun: () => ({ id: "r1" }),
      updateRun: () => { throw new Error("write fail"); }
    }, { usage: { totalTokens: 10 } }),
    null
  );
});

test("集成接线: ChatroomEngine / ChatroomEvalStore / AutoPipelineEngine 均记录用量到 orchStore", async () => {
  const dir = tmpDir("usage-rec-int-");
  const evalDir = path.join(dir, "eval");
  const pipeDir = path.join(dir, "pipe");
  try {
    const store = new OrchestratorStore(dir);

    // 1. ChatroomEngine: runUserTurn + regenerateMessage + summarizeRoom
    const rooms = new Map([["r-int", {
      id: "r-int",
      title: "集成测试室",
      mode: "warroom",
      billingMode: "offload",
      rules: { blindRound1: false, speakersPerRound: 1, speakerPolicy: "local_relevance", allowPass: true },
      members: [{ id: "m1", displayName: "架构师", role: "member", modelBinding: { providerId: "p1", model: "m-1" } }],
      contextRefs: [],
      workspacePath: dir,
      state: { round: 0, status: "idle", turnSeq: 0 }
    }]]);
    const msgs = [];
    const sums = [];
    const crStore = {
      getRoom: (id) => rooms.get(id) || null,
      updateRoomMeta: (id, fn) => { const n = fn({ ...rooms.get(id) }); rooms.set(id, n); return n; },
      listMessages: () => msgs.slice(),
      appendMessage: (_id, m) => { const r = { id: `msg_${msgs.length + 1}`, createdAt: Date.now(), ...m }; msgs.push(r); return r; },
      truncateMessagesFrom: (_id, mid) => { const idx = msgs.findIndex((x) => x.id === mid); if (idx >= 0) msgs.length = idx; return msgs.slice(); },
      listSummaries: () => sums.slice(),
      appendSummary: (_id, s) => { const r = { id: `sum_${sums.length + 1}`, createdAt: Date.now(), ...s }; sums.push(r); return r; }
    };
    const engine = new ChatroomEngine({
      store: crStore,
      orchStore: store,
      callLlm: async () => ({
        content: JSON.stringify({ tldr: "结论", consensus: [], disagreements: [], actionItems: [], ruleCandidates: [] }),
        usage: { promptTokens: 30, completionTokens: 20, totalTokens: 50 }
      })
    });
    await engine.runUserTurn("r-int", { content: "测试" });
    const aiMsg = msgs.find((m) => m.role === "assistant");
    await engine.regenerateMessage("r-int", aiMsg.id);
    await engine.summarizeRoom("r-int");

    // 2. ChatroomEvalStore.runModelBenchmark
    const evalStore = new ChatroomEvalStore({ dataDir: evalDir });
    await evalStore.runModelBenchmark({
      providerId: "p1",
      model: "m-1",
      slot: "redteam",
      orchStore: store,
      callLlm: async () => ({ content: "反例：单点风险", usage: { promptTokens: 15, completionTokens: 10, totalTokens: 25 } })
    });

    // 3. AutoPipelineEngine._invokeModel
    const pipe = new AutoPipelineEngine({
      dataDir: pipeDir,
      spaDir: dir,
      orchStore: store,
      callLlm: async () => ({ content: "ok", usage: { promptTokens: 40, completionTokens: 10, totalTokens: 50 } })
    });
    await pipe._invokeModel({ providerId: "p1", model: "m-1" }, [{ role: "user", content: "hi" }], { stage: "dispatch" });

    const allRuns = store.listRuns(50);
    // 3 chatroom calls (50*3) + 4 redteam benchmark questions (25*4) + 1 pipeline call (50) = 8 runs, 300 tokens
    assert.equal(allRuns.length, 8);
    const analytics = store.getAnalytics();
    assert.equal(analytics.totals.completedRuns, 8);
    assert.equal(analytics.totals.totalTokens, 300);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("createPromptRoutes: /api/prompt-optimizer 非流式 JSON 与流式 SSE 均捕获 usage 入账", async () => {
  const dir = tmpDir("usage-rec-prompt-");
  const prevUserProfile = process.env.USERPROFILE;
  const prevHome = process.env.HOME;
  let upstream = null;
  let proxySrv = null;
  try {
    const store = new OrchestratorStore(path.join(dir, ".gemini", "external-orchestrator"));

    upstream = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
        if (body.stream) {
          res.writeHead(200, { "Content-Type": "text/event-stream" });
          res.write('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n');
          res.write('data: {"choices":[],"usage":{"prompt_tokens":40,"completion_tokens":15,"total_tokens":55}}\n\n');
          res.write("data: [DONE]\n\n");
          res.end();
        } else {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({
            choices: [{ message: { role: "assistant", content: "ok" } }],
            usage: { prompt_tokens: 100, completion_tokens: 25, total_tokens: 125 }
          }));
        }
      });
    });
    await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
    const upPort = upstream.address().port;

    store.upsertProvider({
      id: "mock-up",
      name: "MockUp",
      protocol: "openai",
      baseUrl: `http://127.0.0.1:${upPort}/v1`,
      models: ["mock-m"],
      defaultModel: "mock-m",
      enabled: true
    });

    process.env.USERPROFILE = dir;
    process.env.HOME = dir;

    const handlePrompt = createPromptRoutes({ orchStore: store });
    proxySrv = http.createServer(async (req, res) => {
      const urlPath = req.url.split("?")[0];
      const send = (code, obj) => {
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(JSON.stringify(obj));
      };
      const readBody = () => new Promise((resolve, reject) => {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
          try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); } catch (e) { reject(e); }
        });
      });
      await handlePrompt({ req, res, path: urlPath, send, readBody });
    });
    await new Promise((r) => proxySrv.listen(0, "127.0.0.1", r));
    const proxyBase = `http://127.0.0.1:${proxySrv.address().port}`;

    // 1. 非流式 JSON
    const r1 = await fetch(`${proxyBase}/api/prompt-optimizer/p/mock-up/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "mock-m", messages: [{ role: "user", content: "hello" }] })
    });
    assert.equal(r1.status, 200);
    await r1.json();

    // 2. 流式 SSE
    const r2 = await fetch(`${proxyBase}/api/prompt-optimizer/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "mock-m", stream: true, messages: [{ role: "user", content: "hello" }] })
    });
    assert.equal(r2.status, 200);
    await r2.text();

    const runs = store.listRuns(10);
    assert.equal(runs.length, 2);
    assert.equal(store.getAnalytics().totals.totalTokens, 180);
    assert.equal(store.getAnalytics().totals.completedRuns, 2);
  } finally {
    if (prevUserProfile === undefined) delete process.env.USERPROFILE;
    else process.env.USERPROFILE = prevUserProfile;
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    try { proxySrv?.close(); } catch {}
    try { upstream?.close(); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
