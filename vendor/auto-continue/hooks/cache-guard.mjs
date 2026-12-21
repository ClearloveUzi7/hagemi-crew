#!/usr/bin/env node
// vendor/auto-continue/hooks/cache-guard.mjs
// PreToolUse(run_command) 长命令缓存保鲜：
//   - 会话 >= 150k tokens 或 step >= 60 且非 daemon 长命令：把 NotificationTimeoutSeconds 压到 210s；
//   - 调用方已传 >= 1800s：提升 IsDaemon: true。
// 宿主实测（Observed，2026-12-21，Run 2/7/8）：overwrite 支持改写 CommandLine / NotificationTimeoutSeconds / IsDaemon。
// 默认打开；设 HAGEMI_HOOK_ARG_OVERWRITE=0 可关闭（关闭时只输出 {}）。
// 任何异常 fail-open：输出 {}（与现有 pre-tool-use.mjs 放行契约一致）。

import path from "node:path";
import { pathToFileURL } from "node:url";

const DAEMON_PROMOTE_SEC = 1800;

function readStdin(timeoutMs = 4000) {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve("");
    let data = "";
    let done = false;
    const onData = (chunk) => { data += chunk; };
    const onEnd = () => finish(false);
    const onError = () => finish(false);
    const finish = (timedOut) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      process.stdin.off("data", onData);
      process.stdin.off("end", onEnd);
      process.stdin.off("error", onError);
      try { process.stdin.pause(); } catch { /* ignore */ }
      try { process.stdin.unref?.(); } catch { /* ignore */ }
      if (timedOut) {
        process.stdin.once("error", () => {});
        try { process.stdin.destroy(); } catch { /* ignore */ }
      }
      resolve(data);
    };
    const timer = setTimeout(() => finish(true), timeoutMs);
    if (typeof timer.unref === "function") timer.unref();
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", onData);
    process.stdin.on("end", onEnd);
    process.stdin.on("error", onError);
  });
}

function positiveNumberOr(raw, fallback) {
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function resolveCacheGuardConfig(env = process.env) {
  const raw = env.HAGEMI_HOOK_ARG_OVERWRITE;
  const allowOverwrite = raw === undefined || raw === ""
    ? true
    : ["1", "true", "on"].includes(String(raw).toLowerCase());
  return {
    minTokens: positiveNumberOr(env.HAGEMI_CACHE_MIN_TOKENS, 150_000),
    minSteps: positiveNumberOr(env.HAGEMI_CACHE_MIN_STEPS, 60),
    wakeupSec: positiveNumberOr(env.HAGEMI_CACHE_WAKEUP_SEC, 210),
    daemonPromoteSec: DAEMON_PROMOTE_SEC,
    allowOverwrite,
  };
}

export function pickRunCommandArgs(payload) {
  if (!payload || typeof payload !== "object") return { toolName: "", args: null };
  const tc = payload.toolCall ?? payload.tool_call;
  const toolName = String(tc?.name ?? payload.toolName ?? payload.tool_name ?? payload.name ?? "");
  if (toolName !== "run_command") return { toolName, args: null };
  const args = (tc && tc.args && typeof tc.args === "object" ? tc.args : null)
    || payload.toolInput || payload.tool_input || payload.args || null;
  return { toolName, args: args && typeof args === "object" ? args : null };
}

export function computeCacheGuardPatch(payload, config = resolveCacheGuardConfig()) {
  const { toolName, args } = pickRunCommandArgs(payload);
  if (toolName !== "run_command" || !args) return { matched: false, patch: {}, args: null };
  const contextTokens = Number(payload.contextTokens ?? payload.estimatedContextTokens ?? 0);
  const stepIdx = Number(payload.stepIdx ?? payload.step ?? 0);
  const isDaemon = Boolean(args.IsDaemon);
  const currentTimeout = Number(args.NotificationTimeoutSeconds);
  const hasTimeout = Number.isFinite(currentTimeout) && currentTimeout > 0;

  const patch = {};
  if (!isDaemon && hasTimeout && currentTimeout >= config.daemonPromoteSec) {
    patch.IsDaemon = true;
  } else if (!isDaemon && (contextTokens >= config.minTokens || stepIdx >= config.minSteps)) {
    if (!hasTimeout || currentTimeout > config.wakeupSec) patch.NotificationTimeoutSeconds = config.wakeupSec;
  }
  return { matched: true, patch, args };
}

export function handleCacheGuardRaw(raw, env = process.env) {
  const text = String(raw || "").trim();
  if (!text) return {};
  let payload;
  try { payload = JSON.parse(text); } catch { return {}; }
  const config = resolveCacheGuardConfig(env);
  const { args, patch } = computeCacheGuardPatch(payload, config);
  if (!args || Object.keys(patch).length === 0) return {};
  if (config.allowOverwrite) return { overwrite: { ...args, ...patch } };
  return {};
}

async function main() {
  try {
    const raw = await readStdin();
    process.stdout.write(JSON.stringify(handleCacheGuardRaw(raw)));
  } catch {
    process.stdout.write("{}");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
