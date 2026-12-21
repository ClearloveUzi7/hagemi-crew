import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { evaluateStopNotify, maybeNotifyStop } from "../hooks/task-notify.mjs";

function makeTmpDir() {
  const root = process.env.HAGEMI_TEST_TMP || path.join(process.cwd(), "scratch");
  fs.mkdirSync(root, { recursive: true });
  return fs.mkdtempSync(path.join(root, "hg-task-notify-"));
}

const envFor = (dir, extra = {}) => ({ STITUO_DATA_DIR: dir, ...extra });

test("task-notify: short runs and off switch do not notify; long runs and errors do", () => {
  const dir = makeTmpDir();
  try {
    const env = envFor(dir);
    assert.equal(evaluateStopNotify({ durationMs: 10_000 }, env).notify, false);
    assert.equal(evaluateStopNotify({ durationMs: 10_000 }, env).reason, "short");

    const longRun = evaluateStopNotify({ durationMs: 60_000 }, env);
    assert.equal(longRun.notify, true);
    assert.equal(longRun.isError, false);
    assert.match(longRun.title, /任务完成/);
    assert.match(longRun.body, /60s/);

    const errored = evaluateStopNotify({ durationMs: 0, terminationReason: "ERROR" }, env);
    assert.equal(errored.notify, true);
    assert.equal(errored.isError, true);
    assert.match(errored.title, /任务异常/);

    assert.equal(evaluateStopNotify({ durationMs: 60_000 }, envFor(dir, { HAGEMI_NOTIFY_OFF: "1" })).notify, false);
    assert.equal(evaluateStopNotify({ durationMs: 60_000, fullyIdle: false }, env).notify, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("task-notify: global and per-session mute files are honored", () => {
  const dir = makeTmpDir();
  try {
    const muteFile = path.join(dir, "notify-mute.json");
    const env = envFor(dir);

    fs.writeFileSync(muteFile, JSON.stringify({ global: true }), "utf8");
    assert.equal(evaluateStopNotify({ durationMs: 60_000, conversationId: "c1" }, env).reason, "muted");

    fs.writeFileSync(muteFile, JSON.stringify({ sessions: { c1: true } }), "utf8");
    assert.equal(evaluateStopNotify({ durationMs: 60_000, conversationId: "c1" }, env).notify, false);
    assert.equal(evaluateStopNotify({ durationMs: 60_000, conversationId: "c2" }, env).notify, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("task-notify: maybeNotifyStop spawns win32 notifier with error listener and unref", () => {
  const dir = makeTmpDir();
  try {
    let called = null;
    const fakeChild = {
      listeners: {},
      on(event, fn) { this.listeners[event] = fn; return this; },
      unref() { this.unrefed = true; },
    };
    const spawnFn = (...args) => { called = args; return fakeChild; };

    const decision = maybeNotifyStop(
      { durationMs: 60_000, conversationId: "c1" },
      { env: envFor(dir), platform: "win32", spawnFn }
    );
    assert.equal(decision.notify, true);
    assert.ok(called, "spawn should be called");
    assert.equal(called[0], "powershell");
    assert.equal(typeof fakeChild.listeners.error, "function");
    assert.equal(fakeChild.unrefed, true);
    assert.match(called[2].env.HAGEMI_NOTIFY_TITLE, /任务完成/);
    assert.match(called[2].env.HAGEMI_NOTIFY_BODY, /60s/);

    called = null;
    maybeNotifyStop({ durationMs: 1_000, conversationId: "c1" }, { env: envFor(dir), platform: "win32", spawnFn });
    assert.equal(called, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("task-notify: spawn failure never throws out of maybeNotifyStop", () => {
  const dir = makeTmpDir();
  try {
    const spawnFn = () => { throw new Error("spawn failed"); };
    const decision = maybeNotifyStop({ durationMs: 60_000 }, { env: envFor(dir), platform: "linux", spawnFn });
    assert.equal(decision.notify, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("task-notify: stop.mjs integrates maybeNotifyStop", () => {
  const src = fs.readFileSync("vendor/auto-continue/hooks/stop.mjs", "utf8");
  assert.match(src, /maybeNotifyStop/);
});
