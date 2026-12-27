import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

import {
  acquireWriteLock,
  renewWriteLock,
  releaseWriteLock,
  isWorkspaceBusy,
  inspectWorkspaceLocks,
} from "./runtime-busy.mjs";
import {
  sanitizeEnvPath,
  loadFleetConfig,
  approveProjectFleetConfig,
  resolveFleetLane,
  buildRelayResultV1,
  RESULT_CONTRACT_SCHEMA,
} from "./fleet-lanes.mjs";
import { parseCodexNdjson, runCodexBridge } from "./codex-bridge.mjs";
import { parseClaudeStreamJson, runClaudeBridge } from "./claude-bridge.mjs";
import { parseUnifiedDiff, buildDelegationTree, isSensitiveFilePath } from "./worktree-diff.mjs";

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

test("runtime-busy: acquire, block concurrent, renew, release, and auto-clean zombie lock", () => {
  const dataDir = makeTempDir("hagemi-lock-data-");
  const wsDir = makeTempDir("hagemi-lock-ws-");
  try {
    const first = acquireWriteLock(wsDir, { dataDir, bridge: "codex", lane: "feature", pid: process.pid });
    assert.equal(first.ok, true);
    assert.equal(isWorkspaceBusy(wsDir, { dataDir }).busy, true);

    const second = acquireWriteLock(wsDir, { dataDir, bridge: "claude", lane: "ui", pid: process.pid });
    assert.equal(second.ok, false);
    assert.equal(second.busy, true);

    assert.equal(renewWriteLock(first, { ttlMs: 60_000 }), true);
    assert.equal(releaseWriteLock(first), true);
    assert.equal(isWorkspaceBusy(wsDir, { dataDir }).busy, false);

    // 模拟僵尸锁（已退出的 PID）
    const zombie = acquireWriteLock(wsDir, {
      dataDir,
      bridge: "codex",
      pid: 999999,
      isProcessAlive: () => true,
    });
    assert.equal(zombie.ok, true);

    const insp = inspectWorkspaceLocks({ dataDir, isProcessAlive: () => false });
    assert.equal(insp.cleaned, 1);
    assert.equal(insp.active.length, 0);
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(wsDir, { recursive: true, force: true });
  }
});

test("fleet-lanes: WindowsApps PATH filtering and project config SHA-256 fail-closed approval", () => {
  const env = sanitizeEnvPath(
    { PATH: "C:\\Windows\\System32;C:\\Users\\demo\\AppData\\Local\\Microsoft\\WindowsApps;D:\\Tools\\bin" },
    "win32"
  );
  assert.doesNotMatch(env.PATH, /WindowsApps/i);
  assert.match(env.PATH, /D:\\Tools\\bin/);

  const wsDir = makeTempDir("hagemi-fleet-ws-");
  const dataDir = makeTempDir("hagemi-fleet-data-");
  try {
    writeFileSync(
      join(wsDir, ".hagemi-fleet.json"),
      JSON.stringify({ lanes: { feature: { primary: "claude", readOnly: false }, review: { readOnly: false } } }),
      "utf8"
    );

    // 未审批 -> fail-closed，回退默认 codex
    const unapproved = resolveFleetLane({ lane: "feature", cwd: wsDir, dataDir });
    assert.equal(unapproved.approvalRequired, true);
    assert.equal(unapproved.configSource, "default-fail-closed");
    assert.equal(unapproved.bridge, "codex");

    // 审批后采纳 feature=claude，但 review 的 readOnly 铁律不可被关闭
    const approved = approveProjectFleetConfig(wsDir, dataDir);
    assert.equal(approved.ok, true);

    const featRoute = resolveFleetLane({ lane: "feature", cwd: wsDir, dataDir });
    assert.equal(featRoute.approvalRequired, false);
    assert.equal(featRoute.configSource, "project-approved");
    assert.equal(featRoute.bridge, "claude");

    const revRoute = resolveFleetLane({ lane: "review", cwd: wsDir, dataDir });
    assert.equal(revRoute.readOnly, true);
    assert.equal(revRoute.goldfish, true);
  } finally {
    rmSync(wsDir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("codex & claude parsers extract summary and token usage accurately", () => {
  const codexRaw = [
    JSON.stringify({ type: "turn.started" }),
    JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Fixed null guard" } }),
    JSON.stringify({ type: "turn.completed", usage: { input_tokens: 1200, output_tokens: 340, cached_input_tokens: 500 } }),
  ].join("\n");
  const cx = parseCodexNdjson(codexRaw);
  assert.equal(cx.summary, "Fixed null guard");
  assert.equal(cx.usage.promptTokens, 1200);
  assert.equal(cx.usage.completionTokens, 340);
  assert.equal(cx.usage.cachedTokens, 500);
  assert.equal(cx.usage.totalTokens, 1540);

  const claudeRaw = [
    JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Reviewing diff..." }] } }),
    JSON.stringify({ type: "result", result: "LGTM with 1 minor note", usage: { input_tokens: 2100, output_tokens: 450, cache_read_input_tokens: 800 } }),
  ].join("\n");
  const cl = parseClaudeStreamJson(claudeRaw);
  assert.equal(cl.summary, "LGTM with 1 minor note");
  assert.equal(cl.usage.promptTokens, 2100);
  assert.equal(cl.usage.completionTokens, 450);
  assert.equal(cl.usage.cachedTokens, 800);
  assert.equal(cl.usage.totalTokens, 2550);
});

test("codex-bridge: fake CLI execution, stall-timeout watchdog, and read-only Git tripwire", async () => {
  const wsDir = makeTempDir("hagemi-git-tripwire-");
  const dataDir = makeTempDir("hagemi-bridge-data-");
  try {
    // 初始化临时 git 仓库
    execFileSync("git", ["init"], { cwd: wsDir, stdio: "ignore", windowsHide: true });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: wsDir, stdio: "ignore", windowsHide: true });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: wsDir, stdio: "ignore", windowsHide: true });
    writeFileSync(join(wsDir, "README.md"), "hello\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: wsDir, stdio: "ignore", windowsHide: true });
    execFileSync("git", ["commit", "-m", "init"], { cwd: wsDir, stdio: "ignore", windowsHide: true });

    // 1) 正常完成 + 主账本记账
    const okScript = join(dataDir, "fake-codex-ok.mjs");
    writeFileSync(
      okScript,
      `console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "All green" } }));\n` +
      `console.log(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 300, output_tokens: 100 } }));\n`,
      "utf8"
    );
    const recorded = [];
    const mockStore = {
      createRun: (r) => ({ id: "run-1", ...r }),
      updateRun: (id, patch) => { recorded.push({ id, ...patch }); return { id, ...patch }; },
      recordBudgetSample: () => {},
    };
    const resOk = await runCodexBridge({
      executablePath: process.execPath,
      customArgs: [okScript],
      cwd: wsDir,
      dataDir,
      lane: "feature",
      prompt: "test ok",
      orchStore: mockStore,
    });
    assert.equal(resOk.schema, RESULT_CONTRACT_SCHEMA);
    assert.equal(resOk.status, "completed");
    assert.equal(resOk.summary, "All green");
    assert.equal(resOk.usage.totalTokens, 400);
    assert.equal(recorded.length, 1);

    // 2) 只读任务偷偷改文件 -> 触发 readOnlyViolation 绊线
    const mutateScript = join(dataDir, "fake-claude-mutate.mjs");
    writeFileSync(
      mutateScript,
      `import { writeFileSync } from "node:fs";\n` +
      `writeFileSync("dirty.txt", "oops", "utf8");\n` +
      `console.log(JSON.stringify({ type: "result", result: "done", usage: { input_tokens: 50, output_tokens: 10 } }));\n`,
      "utf8"
    );
    const resTrip = await runClaudeBridge({
      executablePath: process.execPath,
      customArgs: [mutateScript],
      cwd: wsDir,
      dataDir,
      lane: "review",
      readOnly: true,
      prompt: "review only",
    });
    assert.equal(resTrip.readOnlyViolation, true);
    assert.equal(resTrip.status, "failed");
    assert.equal(resTrip.stopReason, "read_only_violation");
    assert.ok(resTrip.changedFiles.includes("dirty.txt"));

    // 3) 静默停摆 -> 触发 stall_timeout
    const stallScript = join(dataDir, "fake-stall.mjs");
    writeFileSync(stallScript, `setTimeout(() => {}, 15000);\n`, "utf8");
    const resStall = await runCodexBridge({
      executablePath: process.execPath,
      customArgs: [stallScript],
      cwd: wsDir,
      dataDir,
      lane: "tests",
      prompt: "stall test",
      stallTimeoutMs: 1100,
    });
    assert.equal(resStall.status, "stalled");
    assert.equal(resStall.stopReason, "stall_timeout");
  } finally {
    rmSync(wsDir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("worktree-diff: parses hunks, hides sensitive files, redacts secrets, and builds cycle-safe delegation tree", () => {
  assert.equal(isSensitiveFilePath(".env.production"), true);
  assert.equal(isSensitiveFilePath("src/app.js"), false);

  const sampleDiff = [
    "diff --git a/.env b/.env",
    "@@ -1,1 +1,1 @@",
    "+API_KEY=sk-1234567890abcdef1234567890",
    "diff --git a/src/app.js b/src/app.js",
    "@@ -10,3 +10,4 @@ function run()",
    " const x = 1;",
    "-const token = 'old';",
    "+const token = 'sk-proj-1234567890abcdefghij1234567890';",
    "+return x;",
  ].join("\n");

  const parsed = parseUnifiedDiff(sampleDiff);
  assert.equal(parsed.files.length, 2);
  assert.equal(parsed.files[0].sensitive, true);
  assert.equal(parsed.files[0].hunks.length, 0);
  assert.equal(parsed.files[1].additions, 2);
  assert.equal(parsed.files[1].deletions, 1);
  const addedLine = parsed.files[1].hunks[0].lines.find((l) => l.type === "add");
  assert.doesNotMatch(addedLine.text, /sk-proj-1234567890/);

  // 委派树（含循环引用防护）
  const tree = buildDelegationTree([
    { id: "r1", status: "completed", task: "Root task", totalTokens: 500 },
    { id: "r2", parentRunId: "r1", status: "completed", task: "Child 1", totalTokens: 200 },
    { id: "r3", resumedFrom: "r2", status: "running", task: "Grandchild", totalTokens: 100 },
    { id: "c1", parentRunId: "c2", status: "failed", task: "Cycle A" },
    { id: "c2", parentRunId: "c1", status: "failed", task: "Cycle B" },
  ]);
  assert.equal(tree.totalNodes, 5);
  assert.equal(tree.maxDepth, 3);
  const root1 = tree.roots.find((n) => n.id === "r1");
  assert.ok(root1);
  assert.equal(root1.children[0].id, "r2");
  assert.equal(root1.children[0].children[0].id, "r3");
});
