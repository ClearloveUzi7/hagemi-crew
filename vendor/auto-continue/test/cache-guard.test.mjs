import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { handleCacheGuardRaw, computeCacheGuardPatch, resolveCacheGuardConfig } from "../hooks/cache-guard.mjs";

const runCmd = (args, extra = {}) => ({ toolCall: { name: "run_command", args }, ...extra });

test("cache-guard: 150k context triggers 210s timeout by default; opt-out via HAGEMI_HOOK_ARG_OVERWRITE=0", () => {
  const payload = runCmd({ CommandLine: "npm run verify:release", NotificationTimeoutSeconds: 600 }, { contextTokens: 150_000 });
  const outDefault = handleCacheGuardRaw(JSON.stringify(payload), {});
  assert.equal(outDefault.overwrite.NotificationTimeoutSeconds, 210);
  assert.equal(outDefault.overwrite.CommandLine, "npm run verify:release");
  assert.deepEqual(handleCacheGuardRaw(JSON.stringify(payload), { HAGEMI_HOOK_ARG_OVERWRITE: "0" }), {});

  const cfg = resolveCacheGuardConfig({});
  assert.deepEqual(computeCacheGuardPatch(payload, cfg).patch, { NotificationTimeoutSeconds: 210 });

  const out = handleCacheGuardRaw(JSON.stringify(payload), { HAGEMI_HOOK_ARG_OVERWRITE: "1" });
  assert.equal(out.overwrite.NotificationTimeoutSeconds, 210);
  assert.equal(out.overwrite.CommandLine, "npm run verify:release");
});

test("cache-guard: step 60 without timeout gets 210s; context below threshold untouched", () => {
  const step60 = runCmd({ CommandLine: "node long-task.mjs" }, { stepIdx: 60 });
  assert.deepEqual(computeCacheGuardPatch(step60, resolveCacheGuardConfig({})).patch, { NotificationTimeoutSeconds: 210 });

  const small = runCmd({ CommandLine: "node tiny.mjs", NotificationTimeoutSeconds: 600 }, { contextTokens: 10_000, stepIdx: 5 });
  assert.deepEqual(computeCacheGuardPatch(small, resolveCacheGuardConfig({})).patch, {});
});

test("cache-guard: timeout >= 1800 promotes IsDaemon; existing IsDaemon or timeout <= 210 untouched", () => {
  const longCmd = runCmd({ CommandLine: "npm run watch", NotificationTimeoutSeconds: 1800 }, { contextTokens: 200_000 });
  assert.deepEqual(computeCacheGuardPatch(longCmd, resolveCacheGuardConfig({})).patch, { IsDaemon: true });
  assert.equal(handleCacheGuardRaw(JSON.stringify(longCmd), {}).overwrite.IsDaemon, true);

  const alreadyDaemon = runCmd({ CommandLine: "npm run watch", NotificationTimeoutSeconds: 1800, IsDaemon: true }, { contextTokens: 200_000 });
  assert.deepEqual(computeCacheGuardPatch(alreadyDaemon, resolveCacheGuardConfig({})).patch, {});

  const shortTimeout = runCmd({ CommandLine: "npm test", NotificationTimeoutSeconds: 120 }, { contextTokens: 200_000 });
  assert.deepEqual(computeCacheGuardPatch(shortTimeout, resolveCacheGuardConfig({})).patch, {});
});

test("cache-guard: invalid JSON, empty input, non-run_command or missing args fail-open with {}", () => {
  const env = { HAGEMI_HOOK_ARG_OVERWRITE: "1" };
  assert.deepEqual(handleCacheGuardRaw("not json", env), {});
  assert.deepEqual(handleCacheGuardRaw("", env), {});
  assert.deepEqual(handleCacheGuardRaw(JSON.stringify({ toolCall: { name: "edit_file", args: { a: 1 } } }), env), {});
  assert.deepEqual(handleCacheGuardRaw(JSON.stringify({ toolCall: { name: "run_command" } }), env), {});
});

test("cache-guard: supports tool_name/tool_input payload shape", () => {
  const payload = { tool_name: "run_command", tool_input: { CommandLine: "node x.mjs", NotificationTimeoutSeconds: 600 }, contextTokens: 200_000 };
  const out = handleCacheGuardRaw(JSON.stringify(payload), { HAGEMI_HOOK_ARG_OVERWRITE: "1" });
  assert.equal(out.overwrite.NotificationTimeoutSeconds, 210);
});

test("cache-guard: hooks.json mounts PreToolUse run_command guard", () => {
  const hooks = JSON.parse(fs.readFileSync("hooks.json", "utf8"))["hagemi-crew"];
  const group = (hooks.PreToolUse || []).find((g) => g.matcher === "run_command");
  assert.ok(group, "run_command PreToolUse group missing");
  assert.ok((group.hooks || []).some((h) => String(h.command).includes("cache-guard.mjs")));
});

test("cache-guard: invalid numeric env vars fall back to positive defaults", () => {
  const cfg = resolveCacheGuardConfig({
    HAGEMI_CACHE_MIN_TOKENS: "abc",
    HAGEMI_CACHE_MIN_STEPS: "-5",
    HAGEMI_CACHE_WAKEUP_SEC: "0",
  });
  assert.equal(cfg.minTokens, 150_000);
  assert.equal(cfg.minSteps, 60);
  assert.equal(cfg.wakeupSec, 210);

  const payload = runCmd({ CommandLine: "npm test", NotificationTimeoutSeconds: 600 }, { contextTokens: 200_000 });
  const out = handleCacheGuardRaw(JSON.stringify(payload), { HAGEMI_CACHE_WAKEUP_SEC: "not-a-number" });
  assert.equal(out.overwrite.NotificationTimeoutSeconds, 210);
});

test("cache-guard: CLI subprocess reads stdin and outputs valid JSON with exit 0", () => {
  const payload = runCmd({ CommandLine: "npm run verify", NotificationTimeoutSeconds: 600 }, { contextTokens: 160_000 });
  const res = spawnSync(process.execPath, ["vendor/auto-continue/hooks/cache-guard.mjs"], {
    input: JSON.stringify(payload),
    encoding: "utf8",
    timeout: 5000,
  });
  assert.equal(res.status, 0);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.overwrite.NotificationTimeoutSeconds, 210);

  const invalid = spawnSync(process.execPath, ["vendor/auto-continue/hooks/cache-guard.mjs"], {
    input: "not json",
    encoding: "utf8",
    timeout: 5000,
  });
  assert.equal(invalid.status, 0);
  assert.deepEqual(JSON.parse(invalid.stdout), {});
});

test("cache-guard: CLI subprocess exits cleanly on stdin timeout without hanging", async () => {
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["vendor/auto-continue/hooks/cache-guard.mjs"], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    child.stdout.on("data", (d) => { stdout += d; });
    const killTimer = setTimeout(() => {
      child.kill();
      reject(new Error("cache-guard hung after stdin timeout"));
    }, 5500);
    child.on("exit", (code) => {
      clearTimeout(killTimer);
      resolve({ code, stdout });
    });
  });
  assert.equal(result.code, 0);
  assert.deepEqual(JSON.parse(result.stdout), {});
});
