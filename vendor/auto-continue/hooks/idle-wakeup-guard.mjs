#!/usr/bin/env node
// vendor/auto-continue/hooks/idle-wakeup-guard.mjs
// PreInvocation：识别宿主的后台空转唤醒 notice；默认只记录命中并零注入（输出 {}）。
// [Assumed] 宿主是否接受 PreInvocation decision:"block" 未验证；
//   仅在 HAGEMI_IDLE_BLOCK_VERIFIED=1 时输出 block。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const IDLE_NOTICE_RE = /\[Notice\]\s*The conversation has been idle for\s+\d+[smhd]\s+with background tasks or subagents still running/i;

export function resolveIdleConfig(env = process.env) {
  const dataDir = env.STITUO_DATA_DIR || path.join(os.homedir(), ".gemini", "stitu-o-studio");
  const rawCooldown = Number(env.HAGEMI_IDLE_COOLDOWN_SEC || 300);
  const cooldownSec = Number.isFinite(rawCooldown) ? Math.max(60, Math.min(1800, rawCooldown)) : 300;
  return {
    cooldownMs: cooldownSec * 1000,
    stateFile: path.join(dataDir, "idle-wakeup-state.json"),
    blockEnabled: env.HAGEMI_IDLE_BLOCK_VERIFIED === "1",
  };
}

export function loadIdleState(stateFile) {
  try {
    const parsed = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

const IDLE_STATE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const IDLE_STATE_MAX_CONVS = 200;

export function saveIdleState(stateFile, state) {
  let tmp = "";
  try {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    tmp = `${stateFile}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmp, stateFile);
  } catch {
    if (tmp) {
      try { fs.unlinkSync(tmp); } catch { /* ignore */ }
    }
  }
}

function pruneIdleState(state, now = Date.now()) {
  for (const [id, entry] of Object.entries(state)) {
    if (!entry || typeof entry !== "object" || now - Number(entry.lastBlockedAt || 0) > IDLE_STATE_TTL_MS) {
      delete state[id];
    }
  }
  const ids = Object.keys(state);
  if (ids.length > IDLE_STATE_MAX_CONVS) {
    ids.sort((a, b) => Number(state[a]?.lastBlockedAt || 0) - Number(state[b]?.lastBlockedAt || 0));
    for (const id of ids.slice(0, ids.length - IDLE_STATE_MAX_CONVS)) delete state[id];
  }
}

export function evaluateIdleWakeup(payload, { now = Date.now(), config = resolveIdleConfig() } = {}) {
  const promptText = String(payload?.lastUserInput ?? payload?.prompt ?? payload?.userMessage ?? payload?.lastUserText ?? "");
  const convId = String(payload?.conversationId || "global");
  const hasUndelivered = Boolean(payload?.hasUndeliveredMessages); // [Assumed]
  if (!IDLE_NOTICE_RE.test(promptText) || hasUndelivered) return { output: {}, recorded: false };

  const state = loadIdleState(config.stateFile);
  pruneIdleState(state, now);
  const prev = state[convId] || {};
  const lastAt = Number(prev.lastBlockedAt || 0);
  if (now - lastAt < config.cooldownMs) return { output: {}, recorded: false };

  state[convId] = { lastBlockedAt: now, count: Number(prev.count || 0) + 1 };
  pruneIdleState(state, now);
  saveIdleState(config.stateFile, state);

  if (config.blockEnabled) {
    return {
      output: { decision: "block", reason: "empty_idle_wakeup_suppressed", systemMessage: "" },
      recorded: true,
    };
  }
  return { output: {}, recorded: true };
}

export function handleIdleWakeupRaw(raw, { env = process.env, now = Date.now(), stateFile } = {}) {
  const text = String(raw || "").trim();
  if (!text) return {};
  let payload;
  try { payload = JSON.parse(text); } catch { return {}; }
  const config = resolveIdleConfig(env);
  if (stateFile) config.stateFile = stateFile;
  return evaluateIdleWakeup(payload, { now, config }).output;
}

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

async function main() {
  try {
    const raw = await readStdin();
    process.stdout.write(JSON.stringify(handleIdleWakeupRaw(raw)));
  } catch {
    process.stdout.write("{}");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
