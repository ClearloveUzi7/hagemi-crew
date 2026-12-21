import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { OrchestratorStore } from "../lib/store.mjs";
import { BackgroundRunManager } from "../lib/background-runs.mjs";
import { executeWorkerTask, dispatchWorkerTaskBackground } from "../lib/executor.mjs";
import {
  MAX_DEPENDS_ON,
  normalizeDependsOn,
  resolveRunDependencies
} from "../lib/run-deps.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const TEST_BASE = process.env.HAGEMI_TEST_TMP || path.join(REPO_ROOT, "scratch");
const MCP_SERVER_PATH = path.resolve(__dirname, "..", "mcp-server.mjs");

function mkTmp(prefix) {
  fs.mkdirSync(TEST_BASE, { recursive: true });
  const tmpRoot = fs.mkdtempSync(path.join(TEST_BASE, prefix));
  const workDir = path.join(tmpRoot, "work");
  fs.mkdirSync(workDir, { recursive: true });
  fs.writeFileSync(path.join(workDir, "README.md"), "hello\n", "utf8");
  return { tmpRoot, workDir, dataDir: path.join(tmpRoot, "data") };
}

function cleanupTmp(tmpRoot) {
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  } catch {
    // scratch 为 gitignored 目录，Windows 句柄未释放时尽力而为。
  }
}

let server;
let baseUrl;

before(async () => {
  server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    let payload = {};
    try {
      payload = JSON.parse(body || "{}");
    } catch {
      payload = {};
    }
    const messages = Array.isArray(payload.messages) ? payload.messages : [];
    const hasTool = messages.some((m) => m.role === "tool");
    const message = hasTool
      ? { role: "assistant", content: "done" }
      : { role: "assistant", content: "DONE_NO_TOOLS" };
    res.setHeader("Connection", "close");
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ index: 0, message, finish_reason: "stop" }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
      })
    );
  });
  server.keepAliveTimeout = 60000;
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
});

after(async () => {
  if (server?.closeAllConnections) server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

function makeStore(dataDir) {
  const store = new OrchestratorStore(dataDir);
  store.upsertProvider({
    id: "mock",
    name: "Mock",
    protocol: "openai",
    baseUrl,
    apiKey: "",
    enabled: true,
    models: ["m-test"],
    defaultModel: "m-test"
  });
  store.upsertRoutingProfile({
    key: "default",
    label: "默认",
    primary: "mock:m-test",
    fallbacks: []
  });
  return store;
}

function makeRun(store, workDir, patch = {}, meta = {}) {
  const run = store.createRun({
    kind: "execute",
    task: meta.task || "dep run",
    cwd: workDir,
    mode: "readonly",
    ...meta
  });
  if (Object.keys(patch).length > 0) {
    store.updateRun(run.id, { finishedAt: Date.now(), ...patch });
  }
  return run.id;
}

function spawnMcp(dataDir) {
  const child = spawn(process.execPath, [MCP_SERVER_PATH], {
    env: {
      ...process.env,
      EXTERNAL_ORCHESTRATOR_DATA_DIR: dataDir,
      EXTERNAL_ORCHESTRATOR_SYNC_GRACE_MS: "1000"
    },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true
  });
  const pending = new Map();
  let buf = "";
  let seq = 0;
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.id !== undefined && pending.has(msg.id)) {
        const resolve = pending.get(msg.id);
        pending.delete(msg.id);
        resolve(msg);
      }
    }
  });
  const rpc = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`RPC timeout for ${method}`));
      }, 15000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  const close = async () => {
    try {
      child.stdin.end();
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
    try {
      child.kill();
    } catch {}
  };
  return { child, rpc, close };
}

test("run-deps 1: completed dependency with verify ok allows dispatch, records dependsOn/blockedBy, and projects to wait/progress", async () => {
  const { tmpRoot, workDir, dataDir } = mkTmp("hg-deps-");
  try {
    const store = makeStore(dataDir);
    const depId = makeRun(
      store,
      workDir,
      {
        status: "completed",
        verifyResult: { ok: true },
        evidence: [{ id: "ev1", ok: true, exitCode: 0 }]
      },
      { task: "upstream" }
    );

    const resolved = resolveRunDependencies({ store, dependsOn: [depId] });
    assert.equal(resolved.ok, true);
    assert.deepEqual(resolved.dependsOn, [depId]);
    assert.deepEqual(resolved.deps, [{ runId: depId, status: "completed", verifyOk: true }]);

    const bg = new BackgroundRunManager({ maxConcurrent: 4 });
    const dispatched = dispatchWorkerTaskBackground(store, bg, {
      task: "downstream",
      cwd: workDir,
      mode: "readonly",
      dependsOn: [depId],
      ignoreMasterSwitch: true
    });
    assert.deepEqual(dispatched.dependsOn, [depId]);
    assert.deepEqual(dispatched.blockedBy, []);

    const waited = await bg.wait(store, { runIds: [dispatched.runId], mode: "all", timeoutSec: 20 });
    assert.equal(waited.done, true);
    const projected = waited.results[0];
    assert.equal(projected.status, "completed");
    assert.deepEqual(projected.dependsOn, [depId]);
    assert.deepEqual(projected.blockedBy, []);

    const full = store.getRun(dispatched.runId);
    assert.deepEqual(full.dependsOn, [depId]);
    assert.deepEqual(full.blockedBy, []);
    assert.equal(full.resumedFrom, "");

    const indexed = store.listRuns(20).find((r) => r.id === dispatched.runId);
    assert.equal(indexed.dependsOnCount, 1);
    assert.deepEqual(indexed.blockedBy, []);
    assert.equal(indexed.blockedByCount, 0);

    const detail = store.getProgressRunDetail(dispatched.runId);
    assert.deepEqual(detail.dependsOn, [depId]);
    assert.deepEqual(detail.blockedBy, []);
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("run-deps 2: invalid dependsOn shapes and missing runs are rejected with structured codes", () => {
  const { tmpRoot, workDir, dataDir } = mkTmp("hg-deps-");
  try {
    assert.deepEqual(normalizeDependsOn(undefined), { ok: true, dependsOn: [] });
    assert.deepEqual(normalizeDependsOn(null), { ok: true, dependsOn: [] });
    assert.equal(normalizeDependsOn("run_1").code, "DEPENDENCY_INVALID");
    assert.equal(normalizeDependsOn([""]).code, "DEPENDENCY_INVALID");
    assert.equal(normalizeDependsOn(["  "]).code, "DEPENDENCY_INVALID");
    assert.equal(normalizeDependsOn([123]).code, "DEPENDENCY_INVALID");
    assert.equal(normalizeDependsOn(["run_1", " run_1 "]).code, "DEPENDENCY_INVALID");
    assert.equal(
      normalizeDependsOn(Array.from({ length: MAX_DEPENDS_ON + 1 }, (_, i) => `run_${i}`)).code,
      "DEPENDENCY_INVALID"
    );

    const store = makeStore(dataDir);
    const missing = resolveRunDependencies({ store, dependsOn: ["run_missing_1", "run_missing_2"] });
    assert.equal(missing.ok, false);
    assert.equal(missing.code, "DEPENDENCY_NOT_FOUND");
    assert.deepEqual(missing.blockedBy, ["run_missing_1", "run_missing_2"]);

    const depOk = makeRun(store, workDir, { status: "completed", verifyResult: { ok: true } });
    const trimmed = resolveRunDependencies({ store, dependsOn: [`  ${depOk}  `] });
    assert.equal(trimmed.ok, true);
    assert.deepEqual(trimmed.dependsOn, [depOk]);
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("run-deps 3: failed / aborted / budget_stopped dependencies are rejected as DEPENDENCY_FAILED", () => {
  const { tmpRoot, workDir, dataDir } = mkTmp("hg-deps-");
  try {
    const store = makeStore(dataDir);
    const statuses = ["failed", "aborted", "budget_stopped", "budget_exhausted", "max_steps_reached", "loop_stopped", "cancelled"];
    const ids = statuses.map((status) => makeRun(store, workDir, { status }, { task: `dep-${status}` }));
    const res = resolveRunDependencies({ store, dependsOn: ids });
    assert.equal(res.ok, false);
    assert.equal(res.code, "DEPENDENCY_FAILED");
    assert.deepEqual(res.blockedBy, ids);
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("run-deps 4: completed dependency failing verifyResult or evidence is rejected as DEPENDENCY_VERIFY_FAILED (no verify passes by default)", () => {
  const { tmpRoot, workDir, dataDir } = mkTmp("hg-deps-");
  try {
    const store = makeStore(dataDir);
    const depVerifyFalse = makeRun(store, workDir, {
      status: "completed",
      verifyResult: { ok: false },
      evidence: [{ id: "ev1", ok: true }]
    });
    const depEvidenceFalse = makeRun(store, workDir, {
      status: "completed",
      evidence: [{ id: "ev1", ok: true }, { id: "ev2", ok: false }]
    });
    const depNoVerify = makeRun(store, workDir, { status: "completed" });

    const res = resolveRunDependencies({ store, dependsOn: [depVerifyFalse, depEvidenceFalse] });
    assert.equal(res.ok, false);
    assert.equal(res.code, "DEPENDENCY_VERIFY_FAILED");
    assert.deepEqual(res.blockedBy, [depVerifyFalse, depEvidenceFalse]);

    const noVerifyRes = resolveRunDependencies({ store, dependsOn: [depNoVerify] });
    assert.equal(noVerifyRes.ok, true);
    assert.deepEqual(noVerifyRes.deps, [{ runId: depNoVerify, status: "completed", verifyOk: null }]);
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("run-deps 4b: multi-round self-fix (fail round 1 -> pass round 2) passes, while final fail rejects", () => {
  const { tmpRoot, workDir, dataDir } = mkTmp("hg-deps-");
  try {
    const store = makeStore(dataDir);
    const depFixedWithVr = makeRun(store, workDir, {
      status: "completed",
      verifyResult: { ok: true, rounds: 2 },
      evidence: [
        { id: "ev1", round: 1, ok: false, exitCode: 1 },
        { id: "ev2", round: 2, ok: true, exitCode: 0 }
      ]
    });
    const depFixedEvOnly = makeRun(store, workDir, {
      status: "completed",
      evidence: [
        { id: "ev1", round: 1, ok: false, exitCode: 1 },
        { id: "ev2", round: 2, ok: true, exitCode: 0 }
      ]
    });
    const depStillFailWithVr = makeRun(store, workDir, {
      status: "completed",
      verifyResult: { ok: false, rounds: 2 },
      evidence: [
        { id: "ev1", round: 1, ok: false, exitCode: 1 },
        { id: "ev2", round: 2, ok: false, exitCode: 1 }
      ]
    });
    const depStillFailEvOnly = makeRun(store, workDir, {
      status: "completed",
      evidence: [
        { id: "ev1", round: 1, ok: true, exitCode: 0 },
        { id: "ev2", round: 2, ok: false, exitCode: 1 }
      ]
    });

    const passRes = resolveRunDependencies({ store, dependsOn: [depFixedWithVr, depFixedEvOnly] });
    assert.equal(passRes.ok, true);
    assert.deepEqual(passRes.deps, [
      { runId: depFixedWithVr, status: "completed", verifyOk: true },
      { runId: depFixedEvOnly, status: "completed", verifyOk: true }
    ]);

    const failRes = resolveRunDependencies({ store, dependsOn: [depStillFailWithVr, depStillFailEvOnly] });
    assert.equal(failRes.ok, false);
    assert.equal(failRes.code, "DEPENDENCY_VERIFY_FAILED");
    assert.deepEqual(failRes.blockedBy, [depStillFailWithVr, depStillFailEvOnly]);
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("run-deps 4c: normalizeDependsOn rejects dot segments and invalid runId characters", () => {
  for (const bad of [".", "..", "../x", "a/b", "a\\b", "run 1", "run:1"]) {
    assert.equal(normalizeDependsOn([bad]).code, "DEPENDENCY_INVALID", `expected invalid for ${bad}`);
  }
  assert.deepEqual(normalizeDependsOn([" run_1.v2-a "]), { ok: true, dependsOn: ["run_1.v2-a"] });
});

test("run-deps 5: running and blocked dependencies are rejected as DEPENDENCY_PENDING", () => {
  const { tmpRoot, workDir, dataDir } = mkTmp("hg-deps-");
  try {
    const store = makeStore(dataDir);
    const depRunning = makeRun(store, workDir, { status: "running" });
    const depBlocked = makeRun(store, workDir, { status: "blocked" });
    const res = resolveRunDependencies({ store, dependsOn: [depRunning, depBlocked] });
    assert.equal(res.ok, false);
    assert.equal(res.code, "DEPENDENCY_PENDING");
    assert.deepEqual(res.blockedBy, [depRunning, depBlocked]);
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("run-deps 6: self dependency (selfRunId / resumeRunId) and two-node cycles are rejected", () => {
  const { tmpRoot, workDir, dataDir } = mkTmp("hg-deps-");
  try {
    const store = makeStore(dataDir);
    const a = makeRun(store, workDir, { status: "completed", verifyResult: { ok: true } }, { task: "A" });
    const b = makeRun(store, workDir, { status: "completed", verifyResult: { ok: true } }, { task: "B" });

    const selfRes = resolveRunDependencies({ store, dependsOn: [a], selfRunId: a });
    assert.equal(selfRes.ok, false);
    assert.equal(selfRes.code, "DEPENDENCY_SELF");
    assert.deepEqual(selfRes.blockedBy, [a]);

    const resumeRes = resolveRunDependencies({ store, dependsOn: [a], resumeRunId: a });
    assert.equal(resumeRes.ok, false);
    assert.equal(resumeRes.code, "DEPENDENCY_SELF");
    assert.deepEqual(resumeRes.blockedBy, [a]);

    store.updateRun(a, { dependsOn: [b] });
    store.updateRun(b, { dependsOn: [a] });
    const cycleRes = resolveRunDependencies({ store, dependsOn: [a] });
    assert.equal(cycleRes.ok, false);
    assert.equal(cycleRes.code, "DEPENDENCY_CYCLE");
    assert.deepEqual(cycleRes.blockedBy.slice().sort(), [a, b].sort());
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("run-deps 7: omitted dependsOn defaults to empty arrays and legacy runs normalize on read/list", async () => {
  const { tmpRoot, workDir, dataDir } = mkTmp("hg-deps-");
  try {
    const store = makeStore(dataDir);
    const res = await executeWorkerTask(store, {
      task: "plain task without deps",
      cwd: workDir,
      mode: "readonly",
      ignoreMasterSwitch: true
    });
    assert.equal(res.status, "completed");
    assert.deepEqual(res.dependsOn, []);
    assert.deepEqual(res.blockedBy, []);

    const run = store.getRun(res.runId);
    assert.deepEqual(run.dependsOn, []);
    assert.deepEqual(run.blockedBy, []);
    assert.deepEqual(run.evidence, []);
    const indexed = store.listRuns(20).find((r) => r.id === res.runId);
    assert.equal(indexed.dependsOnCount, 0);
    assert.deepEqual(indexed.blockedBy, []);
    assert.equal(indexed.blockedByCount, 0);
    assert.equal(indexed.evidenceOk, null);

    const legacyData = path.join(tmpRoot, "legacy-data");
    const legacyStore = new OrchestratorStore(legacyData);
    fs.mkdirSync(legacyStore.runsDir, { recursive: true });
    fs.mkdirSync(path.dirname(legacyStore.runsIndexPath), { recursive: true });
    const now = Date.now();
    const legacy = {
      id: "run_legacy_1",
      kind: "execute",
      status: "completed",
      task: "legacy",
      cwd: workDir,
      mode: "readonly",
      startedAt: now,
      finishedAt: now + 10,
      trace: [],
      createdFiles: [],
      modifiedFiles: [],
      blockedWrites: []
    };
    fs.writeFileSync(path.join(legacyStore.runsDir, "run_legacy_1.json"), JSON.stringify(legacy), "utf8");
    fs.writeFileSync(
      legacyStore.runsIndexPath,
      JSON.stringify([{ id: "run_legacy_1", kind: "execute", status: "completed", startedAt: now, finishedAt: now + 10 }]),
      "utf8"
    );
    const legacyRun = legacyStore.getRun("run_legacy_1");
    assert.deepEqual(legacyRun.dependsOn, []);
    assert.deepEqual(legacyRun.blockedBy, []);
    assert.deepEqual(legacyRun.evidence, []);
    const legacyIndexed = legacyStore.listRuns(10).find((r) => r.id === "run_legacy_1");
    assert.equal(legacyIndexed.dependsOnCount, 0);
    assert.deepEqual(legacyIndexed.blockedBy, []);
    assert.equal(legacyIndexed.blockedByCount, 0);
    assert.equal(legacyIndexed.evidenceOk, null);
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("run-deps 8: integration rejects failed dependency without creating a run (dispatch, execute, and MCP worker_execute)", async () => {
  const { tmpRoot, workDir, dataDir } = mkTmp("hg-deps-");
  try {
    const store = makeStore(dataDir);
    const failedDep = makeRun(store, workDir, { status: "failed", error: "boom" }, { task: "failed dep" });
    const runFilesBefore = fs
      .readdirSync(store.runsDir)
      .filter((f) => f.endsWith(".json") && f !== "index.json")
      .sort();

    const bg = new BackgroundRunManager({ maxConcurrent: 4 });
    assert.throws(
      () =>
        dispatchWorkerTaskBackground(store, bg, {
          task: "blocked by failed dep",
          cwd: workDir,
          mode: "readonly",
          dependsOn: [failedDep],
          ignoreMasterSwitch: true
        }),
      (err) => {
        assert.equal(err.code, "DEPENDENCY_FAILED");
        assert.deepEqual(err.blockedBy, [failedDep]);
        assert.ok(String(err.message).includes(failedDep));
        return true;
      }
    );

    await assert.rejects(
      async () =>
        executeWorkerTask(store, {
          task: "blocked by failed dep",
          cwd: workDir,
          mode: "readonly",
          dependsOn: [failedDep],
          ignoreMasterSwitch: true
        }),
      (err) => {
        assert.equal(err.code, "DEPENDENCY_FAILED");
        assert.deepEqual(err.blockedBy, [failedDep]);
        return true;
      }
    );

    const afterDirect = fs
      .readdirSync(store.runsDir)
      .filter((f) => f.endsWith(".json") && f !== "index.json")
      .sort();
    assert.deepEqual(afterDirect, runFilesBefore);

    const client = spawnMcp(dataDir);
    try {
      const toolsResp = await client.rpc("tools/list", {});
      assert.equal(toolsResp.error, undefined);
      const tool = (toolsResp.result?.tools || []).find((t) => t.name === "worker_execute");
      assert.ok(tool, "worker_execute should exist");
      assert.equal(tool.inputSchema.properties.dependsOn?.type, "array");
      assert.equal(tool.inputSchema.properties.dependsOn?.items?.type, "string");
      assert.equal(tool.inputSchema.properties.dependsOn?.maxItems, 8);

      const callResp = await client.rpc("tools/call", {
        name: "worker_execute",
        arguments: {
          task: "blocked by failed dep",
          cwd: workDir,
          mode: "readonly",
          dependsOn: [failedDep]
        }
      });
      assert.equal(callResp.result?.isError, true);
      assert.equal(callResp.result?.structuredContent?.code, "DEPENDENCY_FAILED");
      assert.deepEqual(callResp.result?.structuredContent?.blockedBy, [failedDep]);
      assert.ok(callResp.result?.content?.[0]?.text?.includes("[DEPENDENCY_FAILED]"));
    } finally {
      await client.close();
    }

    const afterMcp = fs
      .readdirSync(store.runsDir)
      .filter((f) => f.endsWith(".json") && f !== "index.json")
      .sort();
    assert.deepEqual(afterMcp, runFilesBefore);
    assert.equal(store.listRuns(50).filter((r) => r.id !== failedDep).length, 0);
  } finally {
    cleanupTmp(tmpRoot);
  }
});
