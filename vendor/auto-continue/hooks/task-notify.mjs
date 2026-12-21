// vendor/auto-continue/hooks/task-notify.mjs
// 仅导出函数；由 vendor/auto-continue/hooks/stop.mjs 在输出 res.output 之前调用。
// 空上下文长任务完成/异常提醒；任何失败都不影响 Stop 输出。
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DEFAULT_MIN_DURATION_MS = 45_000;

export function resolveNotifyConfig(env = process.env) {
  const dataDir = env.STITUO_DATA_DIR || path.join(os.homedir(), ".gemini", "stitu-o-studio");
  const rawMin = Number(env.HAGEMI_NOTIFY_MIN_MS || DEFAULT_MIN_DURATION_MS);
  return {
    off: env.HAGEMI_NOTIFY_OFF === "1",
    minDurationMs: Math.max(5_000, Number.isFinite(rawMin) ? rawMin : DEFAULT_MIN_DURATION_MS),
    muteFile: path.join(dataDir, "notify-mute.json"),
  };
}

export function isNotifyMuted(convId, env = process.env) {
  try {
    const m = JSON.parse(fs.readFileSync(resolveNotifyConfig(env).muteFile, "utf8"));
    return Boolean(m?.global || (convId && m?.sessions?.[convId]));
  } catch {
    return false;
  }
}

export function isCanceledStopPayload(payload) {
  if (!payload || typeof payload !== "object") return false;
  if (payload.cancelled === true || payload.canceled === true || payload.aborted === true) return true;
  const reason = String(payload.terminationReason || "");
  const stopReason = String(payload.stopReason || payload.stop_reason || "");
  const respReason = String(payload.response?.terminationReason || payload.response?.stopReason || "");
  return /cancel|abort|interrupt|USER_CANCELED|TERMINAL_CUSTOM_HOOK|TERMINAL_STEP_TYPE|INJECTED_RESPONSE|MAX_FORCED_INVOCATIONS/i.test(
    `${reason} ${stopReason} ${respReason}`
  );
}

export function evaluateStopNotify(payload, env = process.env) {
  const cfg = resolveNotifyConfig(env);
  if (cfg.off) return { notify: false, reason: "off" };

  if (isCanceledStopPayload(payload)) return { notify: false, reason: "canceled" };

  const convId = String(payload?.conversationId || "");
  if (isNotifyMuted(convId, env)) return { notify: false, reason: "muted" };
  if (payload?.fullyIdle === false) return { notify: false, reason: "not-idle" }; // [Assumed]

  const durationMs = Number(payload?.durationMs || 0); // [Assumed]
  const reason = String(payload?.terminationReason || ""); // [Assumed]
  const isError = reason === "ERROR";
  if (!isError && !(Number.isFinite(durationMs) && durationMs >= cfg.minDurationMs)) {
    return { notify: false, reason: "short" };
  }
  const safeDuration = Number.isFinite(durationMs) ? Math.max(0, durationMs) : 0;
  return {
    notify: true,
    isError,
    title: isError ? "HaGemi Crew · 任务异常" : "HaGemi Crew · 任务完成",
    body: isError ? "检测到执行异常中断，请查看控制台。" : `耗时 ${Math.round(safeDuration / 1000)}s，已回到空闲状态。`,
  };
}

export function notifyOs(title, body, { env = process.env, platform = process.platform, spawnFn = spawn } = {}) {
  const t = String(title || "HaGemi Crew").slice(0, 60);
  const b = String(body || "任务已完成").slice(0, 120);
  try {
    if (platform === "win32") {
      const ps = [
        "Add-Type -AssemblyName System.Windows.Forms;",
        "Add-Type -AssemblyName System.Drawing;",
        "$n = New-Object System.Windows.Forms.NotifyIcon;",
        "$n.Icon = [System.Drawing.SystemIcons]::Information;",
        "$n.Visible = $true;",
        "$n.ShowBalloonTip(3000, $env:HAGEMI_NOTIFY_TITLE, $env:HAGEMI_NOTIFY_BODY, [System.Windows.Forms.ToolTipIcon]::Info);",
        "Start-Sleep -Milliseconds 5000;",
        "$n.Dispose()",
      ].join(" ");
      const child = spawnFn("powershell", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
        env: { ...env, HAGEMI_NOTIFY_TITLE: t, HAGEMI_NOTIFY_BODY: b },
      });
      if (child && typeof child.on === "function") child.on("error", () => {});
      if (child && typeof child.unref === "function") child.unref();
    } else if (platform === "darwin") {
      const child = spawnFn("osascript", [
        "-e",
        'display notification (system attribute "HAGEMI_NOTIFY_BODY") with title (system attribute "HAGEMI_NOTIFY_TITLE") sound name "Glass"',
      ], {
        detached: true,
        stdio: "ignore",
        env: { ...env, HAGEMI_NOTIFY_TITLE: t, HAGEMI_NOTIFY_BODY: b },
      });
      if (child && typeof child.on === "function") child.on("error", () => {});
      if (child && typeof child.unref === "function") child.unref();
    } else {
      const child = spawnFn("notify-send", [t, b], { detached: true, stdio: "ignore" });
      if (child && typeof child.on === "function") child.on("error", () => {});
      if (child && typeof child.unref === "function") child.unref();
    }
  } catch { /* 通知失败绝不影响 Stop 输出 */ }
}

export function maybeNotifyStop(payload, opts = {}) {
  try {
    const env = opts.env || process.env;
    const decision = evaluateStopNotify(payload, env);
    if (!decision.notify) return decision;
    notifyOs(decision.title, decision.body, { ...opts, env });
    return decision;
  } catch {
    return { notify: false, reason: "error" };
  }
}
