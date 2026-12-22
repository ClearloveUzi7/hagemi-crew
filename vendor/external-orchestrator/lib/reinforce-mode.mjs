/**
 * 四档协作强度统一归一化与预算参数（0–3）
 * 0: off     — 协作关闭
 * 1: smart   — 智能按需（默认）
 * 2: collab  — 强力协作（兼容旧 always / dual）
 * 3: supreme — 极核零耗（兼容旧 invincible / zero-burn）
 */
export const VALID_REINFORCE_MODES = Object.freeze(["off", "smart", "collab", "supreme"]);

const LEGACY_MAP = Object.freeze({
  off: "off",
  smart: "smart",
  always: "collab",
  dual: "collab",
  collab: "collab",
  invincible: "supreme",
  "zero-burn": "supreme",
  supreme: "supreme"
});

export function normalizeReinforceMode(raw, perTurnReinforceFallback = true) {
  const key = String(raw || "").trim().toLowerCase();
  if (key && Object.prototype.hasOwnProperty.call(LEGACY_MAP, key)) {
    return LEGACY_MAP[key];
  }
  return perTurnReinforceFallback === false ? "off" : "smart";
}

/** 各档位对应的后端回传硬截断配置（供 Compact Return Mode 使用） */
export const TIER_RETURN_BUDGET = Object.freeze({
  off: { enabled: false, maxLines: 0, maxChars: 0 },
  smart: { enabled: false, maxLines: 0, maxChars: 0 },
  collab: { enabled: true, maxLines: 25, maxChars: 1400 },
  supreme: { enabled: true, maxLines: 20, maxChars: 900 }
});

/**
 * 外接模型主会话的子代理派单策略：
 * - worker: 优先外接执行器（默认，极核零耗档位强制）
 * - auto:   按任务自动分流（批量活走外接，强依赖前文/宿主工具可走原生）
 * - native: 允许原生子代理（遇 409 立即改走外接执行器）
 */
export const VALID_SUBAGENT_ROUTES = Object.freeze(["worker", "auto", "native"]);

export function normalizeSubagentRoute(raw, fallback = "worker") {
  const key = String(raw || "").trim().toLowerCase();
  if (VALID_SUBAGENT_ROUTES.includes(key)) return key;
  const fb = String(fallback || "worker").trim().toLowerCase();
  return VALID_SUBAGENT_ROUTES.includes(fb) ? fb : "worker";
}
