import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { handleIdleWakeupRaw, resolveIdleConfig, saveIdleState, IDLE_NOTICE_RE } from "../hooks/idle-wakeup-guard.mjs";

const NOTICE = "[Notice] The conversation has been idle for 5m with background tasks or subagents still running";

function makeTmpDir() {
  const root = process.env.HAGEMI_TEST_TMP || path.join(process.cwd(), "scratch");
  fs.mkdirSync(root, { recursive: true });
  return fs.mkdtempSync(path.join(root, "hg-idle-guard-"));
}

test("idle-wakeup-guard: matched notice records hit and outputs zero injection by default", () => {
  const dir = makeTmpDir();
  try {
    assert.ok(IDLE_NOTICE_RE.test(NOTICE));
    const payload = { lastUserInput: NOTICE, conversationId: "conv-1" };
    const out = handleIdleWakeupRaw(JSON.stringify(payload), {
      env: { STITUO_DATA_DIR: dir, HAGEMI_IDLE_COOLDOWN_SEC: "300" },
      now: 1_000_000,
    });
    assert.deepEqual(out, {});
    const state = JSON.parse(fs.readFileSync(path.join(dir, "idle-wakeup-state.json"), "utf8"));
    assert.equal(state["conv-1"].count, 1);
    assert.equal(state["conv-1"].lastBlockedAt, 1_000_000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("idle-wakeup-guard: non-notice, undelivered messages, or invalid JSON do nothing", () => {
  const dir = makeTmpDir();
  try {
    const env = { STITUO_DATA_DIR: dir };
    assert.deepEqual(handleIdleWakeupRaw(JSON.stringify({ lastUserInput: "普通消息", conversationId: "c" }), { env }), {});
    assert.deepEqual(handleIdleWakeupRaw(JSON.stringify({ lastUserInput: NOTICE, conversationId: "c", hasUndeliveredMessages: true }), { env }), {});
    assert.deepEqual(handleIdleWakeupRaw("not json", { env }), {});
    assert.equal(fs.existsSync(path.join(dir, "idle-wakeup-state.json")), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("idle-wakeup-guard: cooldown prevents duplicate recording then allows again", () => {
  const dir = makeTmpDir();
  try {
    const env = { STITUO_DATA_DIR: dir, HAGEMI_IDLE_COOLDOWN_SEC: "60" };
    const raw = JSON.stringify({ lastUserInput: NOTICE, conversationId: "conv-cd" });
    const stateFile = path.join(dir, "idle-wakeup-state.json");

    handleIdleWakeupRaw(raw, { env, now: 2_000_000 });
    handleIdleWakeupRaw(raw, { env, now: 2_059_999 });
    assert.equal(JSON.parse(fs.readFileSync(stateFile, "utf8"))["conv-cd"].count, 1);

    handleIdleWakeupRaw(raw, { env, now: 2_060_000 });
    assert.equal(JSON.parse(fs.readFileSync(stateFile, "utf8"))["conv-cd"].count, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("idle-wakeup-guard: block decision only when HAGEMI_IDLE_BLOCK_VERIFIED=1", () => {
  const dir = makeTmpDir();
  try {
    const env = { STITUO_DATA_DIR: dir, HAGEMI_IDLE_COOLDOWN_SEC: "300", HAGEMI_IDLE_BLOCK_VERIFIED: "1" };
    const raw = JSON.stringify({ lastUserInput: NOTICE, conversationId: "conv-blk" });

    const first = handleIdleWakeupRaw(raw, { env, now: 3_000_000 });
    assert.deepEqual(first, { decision: "block", reason: "empty_idle_wakeup_suppressed", systemMessage: "" });

    const second = handleIdleWakeupRaw(raw, { env, now: 3_001_000 });
    assert.deepEqual(second, {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("idle-wakeup-guard: prompt fallback field is recognized", () => {
  const dir = makeTmpDir();
  try {
    const env = { STITUO_DATA_DIR: dir };
    handleIdleWakeupRaw(JSON.stringify({ prompt: NOTICE, conversationId: "conv-prompt" }), { env, now: 4_000_000 });
    const state = JSON.parse(fs.readFileSync(path.join(dir, "idle-wakeup-state.json"), "utf8"));
    assert.equal(state["conv-prompt"].count, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("idle-wakeup-guard: hooks.json mounts PreInvocation guard", () => {
  const hooks = JSON.parse(fs.readFileSync("hooks.json", "utf8"))["hagemi-crew"];
  assert.ok((hooks.PreInvocation || []).some((h) => String(h.command).includes("idle-wakeup-guard.mjs")));
});

test("idle-wakeup-guard: invalid cooldown falls back/clamps and failed save cleans tmp", () => {
  const dir = makeTmpDir();
  try {
    assert.equal(resolveIdleConfig({ HAGEMI_IDLE_COOLDOWN_SEC: "abc" }).cooldownMs, 300_000);
    assert.equal(resolveIdleConfig({ HAGEMI_IDLE_COOLDOWN_SEC: "0" }).cooldownMs, 60_000);

    const blockingDir = path.join(dir, "state-as-dir");
    fs.mkdirSync(blockingDir, { recursive: true });
    saveIdleState(blockingDir, { c: { lastBlockedAt: 1, count: 1 } });
    const leftovers = fs.readdirSync(dir).filter((name) => name.endsWith(".tmp"));
    assert.deepEqual(leftovers, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("idle-wakeup-guard: CLI subprocess handles stdin and writes state cleanly", () => {
  const dir = makeTmpDir();
  try {
    const res = spawnSync(process.execPath, ["vendor/auto-continue/hooks/idle-wakeup-guard.mjs"], {
      input: JSON.stringify({ lastUserInput: NOTICE, conversationId: "cli-conv" }),
      env: { ...process.env, STITUO_DATA_DIR: dir, HAGEMI_IDLE_BLOCK_VERIFIED: "1" },
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(res.status, 0);
    assert.deepEqual(JSON.parse(res.stdout), { decision: "block", reason: "empty_idle_wakeup_suppressed", systemMessage: "" });
    const state = JSON.parse(fs.readFileSync(path.join(dir, "idle-wakeup-state.json"), "utf8"));
    assert.equal(state["cli-conv"].count, 1);
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith(".tmp")), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
