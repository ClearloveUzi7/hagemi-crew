import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { OrchestratorStore } from "../lib/store.mjs";
import { BackgroundRunManager } from "../lib/background-runs.mjs";
import { executeWorkerTask, dispatchWorkerTaskBackground } from "../lib/executor.mjs";
import { git } from "../lib/worktree-sandbox.mjs";
import { applyCompactReturn } from "../lib/compact-return.mjs";
import {
  EVIDENCE_LOG_SCHEMA,
  buildEvidenceId,
  resolveEvidenceLogPath,
  verifyEvidenceEntry,
  summarizeEvidence,
  normalizeEvidenceEntry,
  createEvidenceLogWriter,
  emptyEvidenceSummary
} from "../lib/evidence.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const TEST_BASE = process.env.HAGEMI_TEST_TMP || path.join(REPO_ROOT, "scratch");

function sha256File(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function makeTempRepo() {
  fs.mkdirSync(TEST_BASE, { recursive: true });
  const tmpRoot = fs.mkdtempSync(path.join(TEST_BASE, "hg-evidence-"));
  const repo = path.join(tmpRoot, "repo");
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  git(repo, ["init"]);
  git(repo, ["config", "user.name", "Hagemi Test"]);
  git(repo, ["config", "user.email", "hagemi-test@example.com"]);
  git(repo, ["config", "commit.gpgsign", "false"]);
  git(repo, ["config", "core.autocrlf", "false"]);
  fs.writeFileSync(path.join(repo, "README.md"), "hello\n", "utf8");
  fs.writeFileSync(path.join(repo, "src", "app.js"), "export const v = 1;\n", "utf8");
  fs.writeFileSync(path.join(repo, ".gitignore"), "node_modules/\n", "utf8");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-m", "init"]);
  return { tmpRoot, repo };
}

function cleanupTmp(tmpRoot) {
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  } catch {
    // 临时目录位于 gitignored scratch，Windows 句柄未释放时尽力而为。
  }
}

let server;
let baseUrl;

before(async () => {
  process.env.GIT_CEILING_DIRECTORIES = TEST_BASE;
  server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    let payload = {};
    try {
      payload = JSON.parse(body || "{}");
    } catch {
      payload = {};
    }
    const messages = payload.messages || [];
    const hasTool = messages.some((m) => m.role === "tool");
    const message = hasTool
      ? { role: "assistant", content: "done" }
      : {
          role: "assistant",
          content: "",
          tool_calls: [
            {
              id: `call_${Date.now()}`,
              type: "function",
              function: {
                name: "write_file",
                arguments: JSON.stringify({ path: "src/app.js", content: "export const v = 2;\n" })
              }
            }
          ]
        };
    res.setHeader("Connection", "close");
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ index: 0, message, finish_reason: hasTool ? "stop" : "tool_calls" }],
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 }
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

function buildOpts(repo, { verifyCommand, maxFixRounds = 0, extra = {} } = {}) {
  return {
    task: "修改 src/app.js 常量",
    cwd: repo,
    mode: "edit",
    allowedPaths: ["src/**"],
    maxFixRounds,
    ignoreMasterSwitch: true,
    ...(verifyCommand !== undefined ? { verifyCommand } : {}),
    ...extra
  };
}

test("evidence chain 1: verify success persists verifiable evidence log, hash, summary, and index", async () => {
  const { tmpRoot, repo } = makeTempRepo();
  const dataDir = path.join(tmpRoot, "data");
  const verifyCommand = `node -e "console.log('VERIFY_OK')"`;
  try {
    const store = makeStore(dataDir);
    const res = await executeWorkerTask(store, buildOpts(repo, { verifyCommand }));

    assert.equal(res.status, "completed");
    assert.equal(res.verifyResult.ok, true);
    assert.equal(res.verifyResult.exitCode, 0);
    assert.equal(res.verifyResult.timedOut, false);
    assert.equal(res.verifyResult.evidenceError, undefined);

    assert.ok(Array.isArray(res.evidence));
    assert.equal(res.evidence.length, 1);
    const ev = res.evidence[0];
    assert.equal(ev.kind, "verify");
    assert.equal(ev.round, 1);
    assert.equal(ev.ok, true);
    assert.equal(ev.exitCode, 0);
    assert.equal(ev.timedOut, false);
    assert.equal(ev.command, verifyCommand);
    assert.equal(ev.originalCommand, undefined);
    assert.equal(path.resolve(ev.cwd), path.resolve(repo));
    assert.equal(ev.redacted, true);
    assert.equal(ev.logTruncated, false);
    assert.equal(ev.id, buildEvidenceId(1, ev.outputSha256));
    assert.match(ev.outputSha256, /^[0-9a-f]{64}$/);

    const expectedDir = path.join(dataDir, "run-logs", "evidence", res.runId);
    assert.equal(path.resolve(path.dirname(ev.logPath)), path.resolve(expectedDir));
    assert.equal(path.basename(ev.logPath), "r1-1.log");
    assert.equal(fs.statSync(ev.logPath).size, ev.logBytes);
    assert.equal(sha256File(ev.logPath), ev.outputSha256);
    assert.equal(res.verifyResult.evidenceId, ev.id);
    assert.equal(res.verifyResult.logPath, ev.logPath);
    assert.equal(res.verifyResult.outputSha256, ev.outputSha256);

    assert.equal(res.evidenceSummary.total, 1);
    assert.equal(res.evidenceSummary.passed, 1);
    assert.equal(res.evidenceSummary.failed, 0);
    assert.equal(res.evidenceSummary.ok, true);
    assert.equal(res.evidenceSummary.verifiedAt, ev.verifiedAt);

    const logText = fs.readFileSync(ev.logPath, "utf8");
    const [headerLine] = logText.split("\n");
    const header = JSON.parse(headerLine);
    assert.deepEqual(header, {
      schema: EVIDENCE_LOG_SCHEMA,
      runId: res.runId,
      kind: "verify",
      round: 1,
      command: verifyCommand
    });
    assert.ok(logText.includes("\n=== stdout ===\n"));
    assert.ok(logText.includes("VERIFY_OK"));
    assert.ok(logText.includes("=== stderr ==="));

    assert.deepEqual(resolveEvidenceLogPath(dataDir, res.runId, ev.logPath).ok, true);
    assert.deepEqual(verifyEvidenceEntry(dataDir, res.runId, ev), { ok: true, recomputedOk: true });
    assert.equal(summarizeEvidence([ev], { dataDir, runId: res.runId }).ok, true);

    const run = store.getRun(res.runId);
    assert.equal(run.evidence.length, 1);
    assert.equal(run.evidenceSummary.ok, true);
    const indexed = store.listRuns(10).find((r) => r.id === res.runId);
    assert.equal(indexed.evidenceCount, 1);
    assert.equal(indexed.evidenceOk, true);
    assert.equal(indexed.verifyOk, true);
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("evidence chain 2: verify failure (exit 1) keeps log and marks summary failed", async () => {
  const { tmpRoot, repo } = makeTempRepo();
  const dataDir = path.join(tmpRoot, "data");
  const verifyCommand = `node -e "console.error('VERIFY_FAIL_DETAIL'); process.exit(1)"`;
  try {
    const store = makeStore(dataDir);
    const res = await executeWorkerTask(store, buildOpts(repo, { verifyCommand, maxFixRounds: 0 }));

    assert.equal(res.status, "completed");
    assert.equal(res.verifyResult.ok, false);
    assert.equal(res.verifyResult.exitCode, 1);
    assert.equal(res.verifyResult.timedOut, false);

    assert.equal(res.evidence.length, 1);
    const ev = res.evidence[0];
    assert.equal(ev.ok, false);
    assert.equal(ev.exitCode, 1);
    assert.equal(ev.round, 1);
    assert.ok(fs.existsSync(ev.logPath));
    assert.equal(fs.statSync(ev.logPath).size, ev.logBytes);
    assert.equal(sha256File(ev.logPath), ev.outputSha256);
    assert.ok(fs.readFileSync(ev.logPath, "utf8").includes("VERIFY_FAIL_DETAIL"));

    assert.equal(res.evidenceSummary.total, 1);
    assert.equal(res.evidenceSummary.passed, 0);
    assert.equal(res.evidenceSummary.failed, 1);
    assert.equal(res.evidenceSummary.ok, false);
    assert.deepEqual(verifyEvidenceEntry(dataDir, res.runId, ev), { ok: true, recomputedOk: false });

    const indexed = store.listRuns(10).find((r) => r.id === res.runId);
    assert.equal(indexed.evidenceCount, 1);
    assert.equal(indexed.evidenceOk, false);
    assert.equal(indexed.verifyOk, false);
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("evidence chain 3: verify timeout records timedOut evidence with verifiable log", async () => {
  const { tmpRoot, repo } = makeTempRepo();
  const dataDir = path.join(tmpRoot, "data");
  const verifyCommand = `node -e "setTimeout(function(){console.log('late')}, 8000)"`;
  try {
    const store = makeStore(dataDir);
    const cfg = store.readRawConfig();
    cfg.worker = { ...(cfg.worker || {}), commandTimeoutMs: 2000 };
    store.saveRawConfig(cfg);

    const started = Date.now();
    const res = await executeWorkerTask(store, buildOpts(repo, { verifyCommand, maxFixRounds: 0 }));
    const elapsed = Date.now() - started;

    assert.equal(res.status, "completed");
    assert.equal(res.verifyResult.ok, false);
    assert.equal(res.verifyResult.timedOut, true);
    assert.equal(res.verifyResult.exitCode, -1);
    assert.ok(elapsed >= 1900, `expected timeout wait >= ~2s, got ${elapsed}ms`);

    assert.equal(res.evidence.length, 1);
    const ev = res.evidence[0];
    assert.equal(ev.timedOut, true);
    assert.equal(ev.ok, false);
    assert.equal(ev.exitCode, -1);
    assert.ok(fs.existsSync(ev.logPath));
    assert.equal(fs.statSync(ev.logPath).size, ev.logBytes);
    assert.equal(sha256File(ev.logPath), ev.outputSha256);
    assert.equal(res.evidenceSummary.failed, 1);
    assert.equal(res.evidenceSummary.ok, false);
    assert.deepEqual(verifyEvidenceEntry(dataDir, res.runId, ev), { ok: true, recomputedOk: false });
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("evidence chain 4: long output keeps verifyResult truncated but evidence log complete", async () => {
  const { tmpRoot, repo } = makeTempRepo();
  const dataDir = path.join(tmpRoot, "data");
  const verifyCommand = `node -e "console.log('A'.repeat(30000))"`;
  try {
    const store = makeStore(dataDir);
    const res = await executeWorkerTask(store, buildOpts(repo, { verifyCommand }));

    assert.equal(res.verifyResult.ok, true);
    assert.ok(res.verifyResult.stdout.length < 5000, `verifyResult.stdout should stay truncated, got ${res.verifyResult.stdout.length}`);
    assert.ok(res.verifyResult.stdout.includes("省略"));

    assert.equal(res.evidence.length, 1);
    const ev = res.evidence[0];
    assert.equal(ev.logTruncated, false);
    assert.ok(ev.logBytes > 30000, `logBytes=${ev.logBytes}`);
    const logText = fs.readFileSync(ev.logPath, "utf8");
    assert.ok(logText.includes("A".repeat(30000)), "evidence log should keep the full stdout");
    assert.equal(fs.statSync(ev.logPath).size, ev.logBytes);
    assert.equal(sha256File(ev.logPath), ev.outputSha256);
    assert.deepEqual(verifyEvidenceEntry(dataDir, res.runId, ev), { ok: true, recomputedOk: true });
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("evidence chain 5: tamper detection rejects outside/missing/size/hash/ok mutations", () => {
  fs.mkdirSync(TEST_BASE, { recursive: true });
  const tmpRoot = fs.mkdtempSync(path.join(TEST_BASE, "hg-evidence-tamper-"));
  const dataDir = path.join(tmpRoot, "data");
  const runId = "run_tamper_1";
  try {
    const filePath = path.join(dataDir, "run-logs", "evidence", runId, "r1-1.log");
    const header = { schema: EVIDENCE_LOG_SCHEMA, runId, kind: "verify", round: 1, command: "npm test" };
    const writer = createEvidenceLogWriter({ filePath, header });
    writer.push("stdout", Buffer.from("line-1\nline-2\n", "utf8"));
    writer.push("stderr", Buffer.from("warn-1\n", "utf8"));
    const info = writer.finish();

    assert.equal(info.path, path.resolve(filePath));
    assert.equal(info.bytes, fs.statSync(filePath).size);
    assert.equal(info.sha256, sha256File(filePath));
    assert.equal(info.truncated, false);
    const logText = fs.readFileSync(filePath, "utf8");
    assert.ok(logText.startsWith(JSON.stringify(header) + "\n=== stdout ===\nline-1\nline-2\n=== stderr ===\nwarn-1\n"));

    const ev = normalizeEvidenceEntry({
      id: buildEvidenceId(1, info.sha256),
      kind: "verify",
      round: 1,
      command: "npm test",
      cwd: tmpRoot,
      exitCode: 0,
      timedOut: false,
      ok: true,
      startedAt: 1,
      finishedAt: 2,
      durationMs: 1,
      logPath: info.path,
      logBytes: info.bytes,
      logTruncated: info.truncated,
      outputSha256: info.sha256,
      redacted: true,
      verifiedAt: 2,
      injectedField: "should-be-stripped"
    });
    assert.equal("injectedField" in ev, false);
    assert.deepEqual(verifyEvidenceEntry(dataDir, runId, ev), { ok: true, recomputedOk: true });
    assert.deepEqual(summarizeEvidence([ev], { dataDir, runId }), {
      total: 1,
      passed: 1,
      failed: 0,
      ok: true,
      verifiedAt: 2
    });

    const outside = path.join(tmpRoot, "outside.log");
    fs.writeFileSync(outside, "x", "utf8");
    assert.equal(verifyEvidenceEntry(dataDir, runId, { ...ev, logPath: outside }).code, "EVIDENCE_PATH_OUTSIDE");
    assert.equal(
      verifyEvidenceEntry(dataDir, runId, { ...ev, logPath: path.join(dataDir, "run-logs", "evidence", runId, "..", "..", "outside.log") }).code,
      "EVIDENCE_PATH_OUTSIDE"
    );
    assert.equal(
      verifyEvidenceEntry(dataDir, runId, { ...ev, logPath: path.join(dataDir, "run-logs", "evidence", runId) }).code,
      "EVIDENCE_PATH_OUTSIDE"
    );

    assert.equal(verifyEvidenceEntry(dataDir, runId, { ...ev, logBytes: ev.logBytes + 1 }).code, "EVIDENCE_SIZE_MISMATCH");
    assert.equal(verifyEvidenceEntry(dataDir, runId, { ...ev, ok: false }).code, "EVIDENCE_OK_TAMPERED");

    const original = fs.readFileSync(filePath);
    const mutated = Buffer.from(original.toString("utf8").replace("line-1", "LINE-1"), "utf8");
    assert.equal(mutated.length, original.length);
    fs.writeFileSync(filePath, mutated);
    assert.equal(verifyEvidenceEntry(dataDir, runId, ev).code, "EVIDENCE_HASH_MISMATCH");
    const tamperedSummary = summarizeEvidence([ev], { dataDir, runId });
    assert.equal(tamperedSummary.ok, false);
    assert.equal(tamperedSummary.failed, 1);

    fs.unlinkSync(filePath);
    assert.equal(verifyEvidenceEntry(dataDir, runId, ev).code, "EVIDENCE_LOG_MISSING");

    assert.deepEqual(emptyEvidenceSummary(), { total: 0, passed: 0, failed: 0, ok: null, verifiedAt: null });
    assert.deepEqual(summarizeEvidence([]), { total: 0, passed: 0, failed: 0, ok: null, verifiedAt: null });
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("evidence chain 6: secrets in stdout/stderr are redacted in log and verifyResult before hashing", async () => {
  const { tmpRoot, repo } = makeTempRepo();
  const dataDir = path.join(tmpRoot, "data");
  const secret = "sk-abcdefghijklmnopqrstuvwx123456";
  const verifyCommand = `node -e "console.log('token ${secret} end'); console.error('err ${secret}')"`;
  try {
    const store = makeStore(dataDir);
    const res = await executeWorkerTask(store, buildOpts(repo, { verifyCommand }));

    assert.equal(res.verifyResult.ok, true);
    assert.equal(res.verifyResult.stdout.includes(secret), false);
    assert.ok(res.verifyResult.stdout.includes("sk-[REDACTED]"));
    assert.equal(res.verifyResult.stderr.includes(secret), false);
    assert.ok(res.verifyResult.stderr.includes("sk-[REDACTED]"));

    assert.equal(res.evidence.length, 1);
    const ev = res.evidence[0];
    const logText = fs.readFileSync(ev.logPath, "utf8");
    assert.equal(logText.includes(secret), false);
    assert.ok(logText.includes("sk-[REDACTED]"));
    assert.equal(ev.outputSha256, sha256File(ev.logPath));
    assert.deepEqual(verifyEvidenceEntry(dataDir, res.runId, ev), { ok: true, recomputedOk: true });

    const run = store.getRun(res.runId);
    assert.equal(run.evidence.length, 1);
    assert.equal(run.evidence[0].command.includes(secret), false);
    assert.equal(run.evidenceSummary.ok, true);
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("evidence chain 7: task without verifyCommand keeps evidence empty and old behavior intact", async () => {
  const { tmpRoot, repo } = makeTempRepo();
  const dataDir = path.join(tmpRoot, "data");
  try {
    const store = makeStore(dataDir);
    const res = await executeWorkerTask(store, buildOpts(repo, { maxFixRounds: 0 }));

    assert.equal(res.status, "completed");
    assert.equal(res.verifyResult, undefined);
    assert.deepEqual(res.evidence, []);
    assert.deepEqual(res.evidenceSummary, { total: 0, passed: 0, failed: 0, ok: null, verifiedAt: null });

    const run = store.getRun(res.runId);
    assert.deepEqual(run.evidence, []);
    assert.deepEqual(run.evidenceSummary, { total: 0, passed: 0, failed: 0, ok: null, verifiedAt: null });
    assert.equal(fs.existsSync(path.join(dataDir, "run-logs", "evidence")), false);

    const indexed = store.listRuns(10).find((r) => r.id === res.runId);
    assert.equal(indexed.evidenceCount, 0);
    assert.equal(indexed.evidenceOk, null);
    assert.equal(indexed.verifyOk, null);

    const detail = store.getProgressRunDetail(res.runId);
    assert.deepEqual(detail.evidence, []);
    assert.equal(detail.evidenceSummary.ok, null);
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("evidence chain 8: worker_wait projects compact evidence + summary, full run keeps details, compact-return preserves fields", async () => {
  const { tmpRoot, repo } = makeTempRepo();
  const dataDir = path.join(tmpRoot, "data");
  const verifyCommand = `node -e "console.log('BG_VERIFY_OK')"`;
  try {
    const store = makeStore(dataDir);
    const bg = new BackgroundRunManager({ maxConcurrent: 4 });
    const dispatched = dispatchWorkerTaskBackground(store, bg, {
      task: "修改 src/app.js 常量",
      cwd: repo,
      mode: "edit",
      allowedPaths: ["src/**"],
      verifyCommand,
      maxFixRounds: 0,
      ignoreMasterSwitch: true
    });
    const waited = await bg.wait(store, { runIds: [dispatched.runId], mode: "all", timeoutSec: 20 });
    assert.equal(waited.done, true);
    assert.equal(waited.completedCount, 1);
    const projected = waited.results[0];

    assert.equal(projected.status, "completed");
    assert.equal(projected.verifyResult.ok, true);
    assert.equal(projected.evidenceSummary.ok, true);
    assert.equal(projected.evidenceSummary.total, 1);
    assert.equal(projected.evidence.length, 1);
    assert.deepEqual(Object.keys(projected.evidence[0]).sort(), [
      "command",
      "exitCode",
      "id",
      "logPath",
      "ok",
      "outputSha256"
    ]);
    assert.equal(projected.evidence[0].ok, true);
    assert.equal(projected.evidence[0].exitCode, 0);
    assert.equal(projected.evidence[0].command, verifyCommand);

    const full = store.getRun(dispatched.runId);
    assert.equal(full.evidence.length, 1);
    assert.equal(full.evidence[0].cwd, repo);
    assert.equal(full.evidence[0].logPath, projected.evidence[0].logPath);
    const detail = store.getProgressRunDetail(dispatched.runId);
    assert.equal(detail.evidence.length, 1);
    assert.equal(detail.evidence[0].cwd, repo);

    const compactStore = { dataDir, getPublicConfig: () => ({ worker: { reinforceMode: "collab" } }) };
    const bigResult = {
      ...projected,
      summary: "验".repeat(6000),
      dependsOn: ["run_prev_1"],
      blockedBy: []
    };
    const compacted = applyCompactReturn(bigResult, compactStore);
    assert.equal(compacted.compactedByTier, "collab");
    assert.ok(Buffer.byteLength(JSON.stringify(compacted), "utf8") <= 8800);
    assert.deepEqual(compacted.evidence, projected.evidence);
    assert.deepEqual(compacted.evidenceSummary, projected.evidenceSummary);
    assert.deepEqual(compacted.dependsOn, ["run_prev_1"]);
    assert.deepEqual(compacted.blockedBy, []);
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("evidence chain 9: exitCode coercion guard rejects null/empty/false/array in verify and summarize", () => {
  fs.mkdirSync(TEST_BASE, { recursive: true });
  const tmpRoot = fs.mkdtempSync(path.join(TEST_BASE, "hg-evidence-exit-"));
  const dataDir = path.join(tmpRoot, "data");
  const runId = "run_exit_guard";
  try {
    const filePath = path.join(dataDir, "run-logs", "evidence", runId, "r1-1.log");
    const header = { schema: EVIDENCE_LOG_SCHEMA, runId, kind: "verify", round: 1, command: "npm test" };
    const writer = createEvidenceLogWriter({ filePath, header });
    writer.push("stdout", "ok\n");
    const info = writer.finish();

    for (const badExit of [null, "", false, [], undefined, 0.5]) {
      const forged = {
        id: buildEvidenceId(1, info.sha256),
        kind: "verify",
        round: 1,
        command: "npm test",
        exitCode: badExit,
        timedOut: false,
        ok: true,
        logPath: info.path,
        logBytes: info.bytes,
        outputSha256: info.sha256
      };
      const v = verifyEvidenceEntry(dataDir, runId, forged);
      assert.equal(v.ok, false);
      assert.equal(v.code, "EVIDENCE_OK_TAMPERED");
      assert.equal(v.recomputedOk, false);

      const sum = summarizeEvidence([forged]);
      assert.equal(sum.ok, false);
      assert.equal(sum.passed, 0);
      assert.equal(sum.failed, 1);
    }
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("evidence chain 10: verifyEvidenceEntry rejects cross-run, cross-entry, invalid, and wrong-schema headers", () => {
  fs.mkdirSync(TEST_BASE, { recursive: true });
  const tmpRoot = fs.mkdtempSync(path.join(TEST_BASE, "hg-evidence-hdr-"));
  const dataDir = path.join(tmpRoot, "data");
  const runId = "run_hdr_1";
  try {
    const dir = path.join(dataDir, "run-logs", "evidence", runId);

    // 1. 同目录不同轮次/命令日志错引
    const log2Path = path.join(dir, "r2-2.log");
    const w2 = createEvidenceLogWriter({
      filePath: log2Path,
      header: { schema: EVIDENCE_LOG_SCHEMA, runId, kind: "verify", round: 2, command: "cmd-2" }
    });
    w2.push("stdout", "round2\n");
    const info2 = w2.finish();
    const mismatchRoundEv = normalizeEvidenceEntry({
      id: buildEvidenceId(1, info2.sha256),
      kind: "verify",
      round: 1,
      command: "cmd-1",
      exitCode: 0,
      timedOut: false,
      ok: true,
      logPath: info2.path,
      logBytes: info2.bytes,
      outputSha256: info2.sha256
    });
    assert.equal(verifyEvidenceEntry(dataDir, runId, mismatchRoundEv).code, "EVIDENCE_HEADER_MISMATCH");

    // 2. 跨 runId 日志放入当前目录
    const crossPath = path.join(dir, "cross.log");
    const wCross = createEvidenceLogWriter({
      filePath: crossPath,
      header: { schema: EVIDENCE_LOG_SCHEMA, runId: "run_other", kind: "verify", round: 1, command: "npm test" }
    });
    wCross.push("stdout", "other\n");
    const infoCross = wCross.finish();
    assert.equal(
      verifyEvidenceEntry(dataDir, runId, normalizeEvidenceEntry({
        id: buildEvidenceId(1, infoCross.sha256),
        kind: "verify",
        round: 1,
        command: "npm test",
        exitCode: 0,
        timedOut: false,
        ok: true,
        logPath: infoCross.path,
        logBytes: infoCross.bytes,
        outputSha256: infoCross.sha256
      })).code,
      "EVIDENCE_HEADER_MISMATCH"
    );

    // 3. 首行非 JSON header
    const noJsonPath = path.join(dir, "nojson.log");
    const wNoJson = createEvidenceLogWriter({ filePath: noJsonPath, header: null });
    wNoJson.push("stdout", "plain\n");
    const infoNoJson = wNoJson.finish();
    assert.equal(
      verifyEvidenceEntry(dataDir, runId, normalizeEvidenceEntry({
        id: buildEvidenceId(1, infoNoJson.sha256),
        kind: "verify",
        round: 1,
        command: "npm test",
        exitCode: 0,
        timedOut: false,
        ok: true,
        logPath: infoNoJson.path,
        logBytes: infoNoJson.bytes,
        outputSha256: infoNoJson.sha256
      })).code,
      "EVIDENCE_HEADER_INVALID"
    );

    // 4. 错误 schema
    const badSchemaPath = path.join(dir, "badschema.log");
    const wBadSchema = createEvidenceLogWriter({
      filePath: badSchemaPath,
      header: { schema: "wrong.schema/v0", runId, kind: "verify", round: 1, command: "npm test" }
    });
    wBadSchema.push("stdout", "bad\n");
    const infoBadSchema = wBadSchema.finish();
    assert.equal(
      verifyEvidenceEntry(dataDir, runId, normalizeEvidenceEntry({
        id: buildEvidenceId(1, infoBadSchema.sha256),
        kind: "verify",
        round: 1,
        command: "npm test",
        exitCode: 0,
        timedOut: false,
        ok: true,
        logPath: infoBadSchema.path,
        logBytes: infoBadSchema.bytes,
        outputSha256: infoBadSchema.sha256
      })).code,
      "EVIDENCE_HEADER_MISMATCH"
    );
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("evidence chain 11: log writer keeps full header, avoids fd leak on init error, and trims UTF-8 on truncation", () => {
  fs.mkdirSync(TEST_BASE, { recursive: true });
  const tmpRoot = fs.mkdtempSync(path.join(TEST_BASE, "hg-evidence-writer-"));
  const dataDir = path.join(tmpRoot, "data");
  const runId = "run_writer_edge";
  try {
    // 1. header 初始化抛错时不泄漏 fd（Windows 下若未关闭会阻塞删除）
    const leakTestPath = path.join(dataDir, "run-logs", "evidence", runId, "leak.log");
    const cyclic = {};
    cyclic.self = cyclic;
    assert.throws(() => createEvidenceLogWriter({ filePath: leakTestPath, header: cyclic }));
    fs.unlinkSync(leakTestPath);

    // 2. 小 maxBytes 下 header 行完整写入，不被截断
    const hdrPath = path.join(dataDir, "run-logs", "evidence", runId, "longhdr.log");
    const longCmd = "echo " + "x".repeat(120);
    const hdr = { schema: EVIDENCE_LOG_SCHEMA, runId, kind: "verify", round: 1, command: longCmd };
    const wHdr = createEvidenceLogWriter({ filePath: hdrPath, header: hdr, maxBytes: 64 });
    wHdr.push("stdout", "body\n");
    const hdrInfo = wHdr.finish();
    assert.equal(hdrInfo.truncated, true);
    const firstLine = fs.readFileSync(hdrPath, "utf8").split("\n")[0];
    assert.deepEqual(JSON.parse(firstLine), hdr);
    assert.equal(
      verifyEvidenceEntry(dataDir, runId, normalizeEvidenceEntry({
        id: buildEvidenceId(1, hdrInfo.sha256),
        kind: "verify",
        round: 1,
        command: longCmd,
        exitCode: 0,
        timedOut: false,
        ok: true,
        logPath: hdrInfo.path,
        logBytes: hdrInfo.bytes,
        logTruncated: hdrInfo.truncated,
        outputSha256: hdrInfo.sha256
      })).ok,
      true
    );

    // 3. stderr 按 UTF-8 边界截断，不产生 U+FFFD
    const errPath = path.join(dataDir, "run-logs", "evidence", runId, "stderr-utf8.log");
    const wErr = createEvidenceLogWriter({
      filePath: errPath,
      header: { schema: EVIDENCE_LOG_SCHEMA, runId, kind: "verify", round: 1, command: "test" },
      maxBytes: 120
    });
    wErr.push("stderr", Buffer.from("中".repeat(60), "utf8"));
    wErr.push("stderr", Buffer.from("尾\n", "utf8"));
    const errInfo = wErr.finish();
    assert.equal(errInfo.truncated, true);
    const errText = fs.readFileSync(errPath, "utf8");
    assert.equal(errText.includes("\uFFFD"), false, "stderr truncation must preserve UTF-8 character boundaries");

    // 4. stdout 超长无换行输出在 push 阶段即触发截断且不切碎 UTF-8
    const outPath = path.join(dataDir, "run-logs", "evidence", runId, "stdout-longline.log");
    const wOut = createEvidenceLogWriter({
      filePath: outPath,
      header: { schema: EVIDENCE_LOG_SCHEMA, runId, kind: "verify", round: 1, command: "test" },
      maxBytes: 160
    });
    const chunk = Buffer.from("汉".repeat(100), "utf8");
    wOut.push("stdout", chunk);
    wOut.push("stdout", chunk);
    const outInfo = wOut.finish();
    assert.equal(outInfo.truncated, true);
    const outText = fs.readFileSync(outPath, "utf8");
    assert.equal(outText.includes("\uFFFD"), false, "stdout truncation must preserve UTF-8 character boundaries");
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("evidence chain 12: resolveEvidenceLogPath rejects symlinks and handles realpath normalization", () => {
  fs.mkdirSync(TEST_BASE, { recursive: true });
  const tmpRoot = fs.mkdtempSync(path.join(TEST_BASE, "hg-evidence-path-"));
  const longBase = path.join(tmpRoot, "very_long_directory_name_segment");
  const dataDir = path.join(longBase, "data");
  const runId = "run_path_1";
  try {
    const logPath = path.join(dataDir, "run-logs", "evidence", runId, "r1-1.log");
    const w = createEvidenceLogWriter({
      filePath: logPath,
      header: { schema: EVIDENCE_LOG_SCHEMA, runId, kind: "verify", round: 1, command: "test" }
    });
    w.push("stdout", "ok\n");
    w.finish();

    assert.equal(resolveEvidenceLogPath(dataDir, runId, logPath).ok, true);
    assert.equal(resolveEvidenceLogPath(dataDir, runId, "r1-1.log").ok, true);

    // 若系统允许创建符号链接，验证文件/目录符号链接均被拒绝
    const outsideFile = path.join(tmpRoot, "outside-target.log");
    fs.writeFileSync(outsideFile, "secret\n", "utf8");
    const symFile = path.join(dataDir, "run-logs", "evidence", runId, "sym.log");
    let createdSym = false;
    try {
      fs.symlinkSync(outsideFile, symFile);
      createdSym = true;
    } catch {
      createdSym = false;
    }
    if (createdSym) {
      assert.equal(resolveEvidenceLogPath(dataDir, runId, symFile).code, "EVIDENCE_PATH_OUTSIDE");
    }

    // 即使传入与磁盘大小写不同的路径（Windows 下），也应通过；若为非 Windows 则大小写不同自然找不到
    if (process.platform === "win32") {
      assert.equal(resolveEvidenceLogPath(dataDir.toUpperCase(), runId, logPath.toLowerCase()).ok, true);
    }
  } finally {
    cleanupTmp(tmpRoot);
  }
});
