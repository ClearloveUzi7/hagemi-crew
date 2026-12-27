/**
 * core/chief-of-staff.mjs
 * Chief of Staff 静默停摆晨报生成器 + RELEASES.md 外部动作放行闸门解析器。
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const DEFAULT_STALL_MS = 20 * 60 * 1000; // 运行中任务 20 分钟无更新视作静默停摆
const DEFAULT_QUOTA_STALE_MS = 24 * 60 * 60 * 1000; // 24 小时未刷新额度视作过期

/**
 * 解析 RELEASES.md 放行闸门文件。
 * 支持格式：
 * - [x] release: v2.9.0 (approved)
 * - [ ] publish: npm package (pending)
 * - [!] deploy: prod (blocked)
 */
export function parseReleasesGate(filePath) {
  const abs = filePath ? resolve(String(filePath)) : "";
  if (!abs || !existsSync(abs)) {
    return { exists: false, filePath: abs, approved: [], pending: [], blocked: [], items: [] };
  }
  let raw = "";
  try {
    raw = readFileSync(abs, "utf8");
  } catch {
    return { exists: false, filePath: abs, approved: [], pending: [], blocked: [], items: [] };
  }

  const items = [];
  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim();
    const m = /^[-*]\s+\[([ xX!])\]\s+([a-zA-Z0-9_-]+)\s*:\s*(.+)$/.exec(line);
    if (!m) continue;
    const mark = m[1];
    const action = m[2].toLowerCase();
    const title = m[3].trim();
    let status = "pending";
    if (mark === "x" || mark === "X" || /\(approved\)|\(released\)/i.test(title)) {
      status = "approved";
    } else if (mark === "!" || /\(blocked\)/i.test(title)) {
      status = "blocked";
    }
    items.push({ action, title, status });
  }

  return {
    exists: true,
    filePath: abs,
    items,
    approved: items.filter((i) => i.status === "approved"),
    pending: items.filter((i) => i.status === "pending"),
    blocked: items.filter((i) => i.status === "blocked"),
  };
}

/**
 * 判断某外部动作是否已通过 RELEASES.md 放行闸门（fail-closed：无文件或无 approved 记录即拦截）。
 */
export function checkReleaseGateAction(gate, actionName) {
  const target = String(actionName || "").trim().toLowerCase();
  if (!gate || !gate.exists) {
    return { allowed: false, reason: "missing_releases_file" };
  }
  const matchedBlocked = (gate.blocked || []).find((i) => i.action === target);
  if (matchedBlocked) {
    return { allowed: false, reason: "explicitly_blocked", item: matchedBlocked };
  }
  const matchedApproved = (gate.approved || []).find((i) => i.action === target);
  if (matchedApproved) {
    return { allowed: true, reason: "approved", item: matchedApproved };
  }
  const matchedPending = (gate.pending || []).find((i) => i.action === target);
  return {
    allowed: false,
    reason: matchedPending ? "pending_approval" : "not_listed",
    item: matchedPending || null,
  };
}

/**
 * 生成 Chief of Staff 三段式晨报（Today / Waiting on you / Blocked & Silently Stalled）。
 */
export function buildChiefOfStaffBriefing(opts = {}) {
  const nowMs = Number(opts.nowMs) || Date.now();
  const stallMs = Math.max(60_000, Number(opts.stallThresholdMs) || DEFAULT_STALL_MS);
  const quotaStaleMs = Math.max(300_000, Number(opts.quotaStaleMs) || DEFAULT_QUOTA_STALE_MS);

  const today = [];
  const waitingOnYou = [];
  const blockedOrStalled = [];

  // 1) 运行记录扫描（今日完成 + 静默停摆）
  const runs = Array.isArray(opts.runs) ? opts.runs : [];
  const startOfDay = nowMs - 24 * 60 * 60 * 1000;
  let completedToday = 0;
  let failedToday = 0;
  let tokensToday = 0;

  for (const r of runs) {
    if (!r || typeof r !== "object") continue;
    const ts = Number(r.updatedAt || r.finishedAt || r.startedAt || r.createdAt || 0);
    const status = String(r.status || "").toLowerCase();
    if (status === "running" && !r.finishedAt && ts > 0 && (nowMs - ts) > stallMs) {
      blockedOrStalled.push({
        kind: "stalled_run",
        id: r.id || r.runId || "unknown",
        title: `任务静默停摆超过 ${Math.round((nowMs - ts) / 60000)} 分钟：${String(r.taskTitle || r.task || r.id || "").slice(0, 60)}`,
      });
    } else if (ts >= startOfDay) {
      if (status === "completed" || status === "ok" || r.ok) {
        completedToday += 1;
        tokensToday += Number(r.totalTokens ?? r.usage?.totalTokens ?? 0);
      } else if (status === "failed" || status === "error" || status === "stalled") {
        failedToday += 1;
      }
    }
  }
  today.push({
    kind: "runs_summary",
    title: `近 24h 完成 ${completedToday} 次任务，失败/停摆 ${failedToday} 次，消耗 ${tokensToday.toLocaleString()} Tokens`,
  });

  // 2) RELEASES.md 放行闸门
  const releasesPath = opts.releasesPath || (opts.cwd ? join(resolve(String(opts.cwd)), "RELEASES.md") : "");
  const gate = opts.releaseGate || (releasesPath ? parseReleasesGate(releasesPath) : { exists: false, pending: [], blocked: [], approved: [] });
  for (const p of gate.pending || []) {
    waitingOnYou.push({ kind: "release_gate_pending", action: p.action, title: `待审批外部动作 [${p.action}]：${p.title}` });
  }
  for (const b of gate.blocked || []) {
    blockedOrStalled.push({ kind: "release_gate_blocked", action: b.action, title: `已阻断外部动作 [${b.action}]：${b.title}` });
  }

  // 3) 凭据库明文提醒
  if (Number(opts.plaintextKeysCount) > 0) {
    waitingOnYou.push({
      kind: "plaintext_keys",
      title: `仍有 ${opts.plaintextKeysCount} 个渠道使用明文 API Key，建议一键迁入系统凭据库`,
    });
  }

  // 4) Skill 完整性锁异常
  if (opts.skillLockVerify && opts.skillLockVerify.ok === false) {
    const drifted = (opts.skillLockVerify.modified?.length || 0) + (opts.skillLockVerify.missing?.length || 0);
    blockedOrStalled.push({
      kind: "skill_lock_drift",
      title: `Skill 完整性锁检测到 ${drifted} 处漂移/缺失，请检查后再运行`,
    });
  }

  // 5) 宿主额度新鲜度
  if (Number(opts.quotaUpdatedAt) > 0 && (nowMs - Number(opts.quotaUpdatedAt)) > quotaStaleMs) {
    blockedOrStalled.push({
      kind: "quota_stale",
      title: `宿主额度缓存已超过 ${Math.round((nowMs - Number(opts.quotaUpdatedAt)) / 3600000)} 小时未刷新`,
    });
  }

  // 6) 僵尸写锁提醒
  if (Number(opts.cleanedZombieLocks) > 0) {
    today.push({
      kind: "zombie_locks_cleaned",
      title: `已自动清理 ${opts.cleanedZombieLocks} 个僵尸工作区写锁`,
    });
  }

  const mdLines = [
    `### Chief of Staff 巡检晨报`,
    ``,
    `#### 1. Today（今日进展）`,
    ...(today.length ? today.map((x) => `- ${x.title}`) : [`- 暂无记录`]),
    ``,
    `#### 2. Waiting on you（待你拍板）`,
    ...(waitingOnYou.length ? waitingOnYou.map((x) => `- ${x.title}`) : [`- 无待审批事项`]),
    ``,
    `#### 3. Blocked / Silently Stalled（阻塞与静默停摆）`,
    ...(blockedOrStalled.length ? blockedOrStalled.map((x) => `- ${x.title}`) : [`- 系统健康，无静默停摆项`]),
  ];

  return {
    ok: true,
    generatedAt: new Date(nowMs).toISOString(),
    today,
    waitingOnYou,
    blockedOrStalled,
    releaseGate: {
      exists: Boolean(gate.exists),
      approvedCount: (gate.approved || []).length,
      pendingCount: (gate.pending || []).length,
      blockedCount: (gate.blocked || []).length,
    },
    markdown: mdLines.join("\n"),
  };
}
