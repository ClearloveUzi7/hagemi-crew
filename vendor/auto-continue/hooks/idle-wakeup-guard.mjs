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

export function saveIdleState(stateFile, state) {
  try {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    const tmp = `${stateFile}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmp, stateFile);
  } catch { /* 状态写入失败不阻断宿主 */ }
}

export function evaluateIdleWakeup(payload, { now = Date.now(), config = resolveIdleConfig() } = {}) {
  const promptText = String(payload?.lastUserInput ?? payload?.prompt ?? payload?.userMessage ?? payload?.lastUserText ?? "");
  const convId = String(payload?.conversationId || "global");
  const hasUndelivered = Boolean(payload?.hasUndeliveredMessages); // [Assumed]
  if (!IDLE_NOTICE_RE.test(promptText) || hasUndelivered) return { output: {}, recorded: false };

  const state = loadIdleState(config.stateFile);
  const prev = state[convId] || {};
  const lastAt = Number(prev.lastBlockedAt || 0);
  if (now - lastAt < config.cooldownMs) return { output: {}, recorded: false };

  state[convId] = { lastBlockedAt: now, count: Number(prev.count || 0) + 1 };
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
    let data = "";
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(data); } };
    const timer = setTimeout(finish, timeoutMs);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => { data += chunk; });
    process.stdin.on("end", () => { clearTimeout(timer); finish(); });
    process.stdin.on("error", () => { clearTimeout(timer); finish(); });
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
