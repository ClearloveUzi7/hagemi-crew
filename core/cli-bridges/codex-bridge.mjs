/**
 * core/cli-bridges/codex-bridge.mjs
 * 本机 Codex CLI 桥接器（shell: false、NDJSON 事件流解析、只读沙箱、写锁、Git 绊线、主账本记账）。
 */

import { execFileSync, spawn } from "node:child_process";
import { resolve } from "node:path";
import {
  attachStallWatchdog,
  buildGuardedCliPrompt,
  buildRelayResultV1,
  captureGitStatusSnapshot,
  diffGitStatusSnapshots,
  computeReadOnlyViolation,
  detectFakeExitZero,
  resolveCliExecutable,
  sanitizeEnvPath,
} from "./fleet-lanes.mjs";
import { acquireWriteLock, releaseWriteLock } from "./runtime-busy.mjs";
import { recordExternalUsage } from "../usage-recorder.mjs";

export function detectCodexCli(opts = {}) {
  const bin = opts.executablePath || resolveCliExecutable("codex", opts);
  if (!bin) return { available: false, path: null, version: null };
  try {
    const env = sanitizeEnvPath(opts.env || process.env);
    const out = execFileSync(bin, ["--version"], {
      env,
      encoding: "utf8",
      timeout: 4000,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { available: true, path: bin, version: String(out || "").trim().split(/\r?\n/)[0] || "unknown" };
  } catch {
    return { available: true, path: bin, version: "unknown" };
  }
}

/**
 * 解析 `codex exec --json` 的 NDJSON 输出流。
 */
export function parseCodexNdjson(rawStdout) {
  const lines = String(rawStdout || "").split(/\r?\n/).filter((l) => l.trim());
  const textParts = [];
  let promptTokens = 0;
  let completionTokens = 0;
  let cachedTokens = 0;
  let eventCount = 0;

  for (const line of lines) {
    let ev = null;
    try { ev = JSON.parse(line); } catch { continue; }
    if (!ev || typeof ev !== "object") continue;
    eventCount += 1;

    if (ev.type === "item.completed" && ev.item) {
      if (ev.item.type === "agent_message" && typeof ev.item.text === "string") {
        textParts.push(ev.item.text);
      } else if (typeof ev.item.content === "string") {
        textParts.push(ev.item.content);
      }
    } else if (ev.type === "message" && typeof ev.text === "string") {
      textParts.push(ev.text);
    } else if (typeof ev.result === "string") {
      textParts.push(ev.result);
    }

    const u = ev.usage || ev.response?.usage || ev.turn?.usage;
    if (u && typeof u === "object") {
      promptTokens += Number(u.input_tokens ?? u.prompt_tokens ?? u.promptTokens ?? 0) || 0;
      completionTokens += Number(u.output_tokens ?? u.completion_tokens ?? u.completionTokens ?? 0) || 0;
      cachedTokens += Number(u.cached_input_tokens ?? u.cached_tokens ?? u.cachedTokens ?? 0) || 0;
    }
  }

  const summary = textParts.length
    ? textParts.join("\n\n").trim()
    : String(rawStdout || "").trim().slice(0, 4000);

  return {
    summary,
    eventCount,
    usage: {
      promptTokens,
      completionTokens,
      cachedTokens,
      totalTokens: promptTokens + completionTokens,
    },
  };
}

export async function runCodexBridge(opts = {}) {
  const t0 = Date.now();
  const cwd = resolve(String(opts.cwd || process.cwd()));
  const readOnly = Boolean(opts.readOnly);
  const lane = String(opts.lane || "feature");
  const warnings = [];

  const bin = opts.executablePath || resolveCliExecutable("codex", opts);
  if (!bin) {
    return buildRelayResultV1({
      bridge: "codex",
      lane,
      status: "blocked",
      stopReason: "cli_not_found",
      readOnly,
      summary: "本机未检测到 codex CLI（已自动过滤 WindowsApps 假壳）",
      durationMs: Date.now() - t0,
    });
  }

  let lockHandle = null;
  if (!readOnly && opts.skipLock !== true) {
    const acquired = acquireWriteLock(cwd, {
      dataDir: opts.dataDir,
      bridge: "codex",
      lane,
      taskPreview: opts.prompt,
    });
    if (!acquired.ok) {
      return buildRelayResultV1({
        bridge: "codex",
        lane,
        status: "blocked",
        stopReason: "workspace_busy",
        readOnly,
        summary: `工作区正被另一写任务占用（PID ${acquired.holder?.pid || "?"} / ${acquired.holder?.bridge || "cli"}）`,
        durationMs: Date.now() - t0,
      });
    }
    lockHandle = acquired;
  }

  const beforeSnap = captureGitStatusSnapshot(cwd);
  const guardedPrompt = buildGuardedCliPrompt(opts.prompt, { readOnly, goldfish: Boolean(opts.goldfish) });

  const args = Array.isArray(opts.customArgs)
    ? [...opts.customArgs]
    : [
        "exec",
        "--json",
        "--skip-git-repo-check",
        ...(readOnly ? ["--sandbox", "read-only"] : ["--sandbox", "workspace-write"]),
        ...(opts.model ? ["--model", String(opts.model)] : []),
        guardedPrompt,
      ];

  const env = sanitizeEnvPath({ ...process.env, ...(opts.env || {}) });

  try {
    const spawnRes = await new Promise((resolvePromise) => {
      let stdout = "";
      let stderr = "";
      const child = spawn(bin, args, {
        cwd,
        env,
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });

      const watchdog = attachStallWatchdog(child, {
        stallTimeoutMs: opts.stallTimeoutMs,
        maxTimeoutMs: opts.maxTimeoutMs,
      });

      child.stdout?.on("data", (chunk) => {
        watchdog.touch();
        if (stdout.length < 2_000_000) stdout += chunk.toString("utf8");
      });
      child.stderr?.on("data", (chunk) => {
        watchdog.touch();
        if (stderr.length < 256_000) stderr += chunk.toString("utf8");
      });
      child.on("error", (err) => {
        watchdog.dispose();
        resolvePromise({ code: -1, stdout, stderr: `${stderr}\n${err.message}`, ...watchdog.getState() });
      });
      child.on("close", (code) => {
        watchdog.dispose();
        resolvePromise({ code: code ?? -1, stdout, stderr, ...watchdog.getState() });
      });
    });

    const afterSnap = captureGitStatusSnapshot(cwd);
    const gitDiff = diffGitStatusSnapshots(beforeSnap, afterSnap);
    const readOnlyViolation = computeReadOnlyViolation(readOnly, gitDiff);
    if (readOnlyViolation === true) {
      warnings.push(`只读绊线触发：检测到工作区文件变动 (${gitDiff.changedFiles.slice(0, 8).join(", ")})`);
    } else if (readOnlyViolation === null) {
      warnings.push("只读绊线覆盖不完整（非 Git 仓库），readOnlyViolation=null");
    }

    const parsed = parseCodexNdjson(spawnRes.stdout);
    const summaryText = parsed.summary || spawnRes.stderr.trim().slice(0, 1000);
    const fakeExit = detectFakeExitZero({
      code: spawnRes.code,
      stdout: spawnRes.stdout,
      stderr: spawnRes.stderr,
      summary: summaryText,
      changedFiles: gitDiff.changedFiles,
    });
    let status = "completed";
    let stopReason = null;
    if (spawnRes.stalled) {
      status = "stalled";
      stopReason = "stall_timeout";
      warnings.push(`静默停摆超时（${Math.round((opts.stallTimeoutMs || 120_000) / 1000)}s 无输出）`);
    } else if (spawnRes.timedOut) {
      status = "failed";
      stopReason = "max_timeout";
    } else if (spawnRes.code !== 0) {
      status = "failed";
      stopReason = `exit_${spawnRes.code}`;
    } else if (readOnlyViolation === true) {
      status = "failed";
      stopReason = "read_only_violation";
    } else if (fakeExit.fake) {
      status = "failed";
      stopReason = "fake_exit_zero";
      warnings.push(`检测到假 exit 0（原因：${fakeExit.reason}）`);
    }

    const result = buildRelayResultV1({
      bridge: "codex",
      lane,
      status,
      stopReason,
      exitCode: spawnRes.code,
      readOnly,
      readOnlyViolation,
      changedFiles: gitDiff.changedFiles,
      summary: summaryText,
      usage: parsed.usage,
      durationMs: Date.now() - t0,
      warnings,
    });

    if (opts.orchStore && result.usage.totalTokens > 0) {
      recordExternalUsage(opts.orchStore, {
        source: "cli-bridge-codex",
        role: `cli:${lane}`,
        profileLabel: `Codex CLI (${lane})`,
        providerId: "local-codex-cli",
        providerName: "Codex CLI",
        model: opts.model || "codex-cli",
        cwd,
        task: String(opts.prompt || "").slice(0, 300),
        summary: result.summary.slice(0, 500),
        status: result.status,
        durationMs: result.durationMs,
        usage: result.usage,
      });
    }

    return result;
  } finally {
    if (lockHandle) releaseWriteLock(lockHandle);
  }
}
