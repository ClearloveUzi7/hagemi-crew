// run-deps.mjs — P2-4b 派发时依赖门禁（v1：只拒绝未满足依赖，不自动排队）
// 依赖状态一律读完整 run JSON（store.getRun），不读索引；旧 run 缺 dependsOn 按 [] 处理。

export const MAX_DEPENDS_ON = 8;

export const DEPENDENCY_ERROR_CODES = Object.freeze({
  INVALID: "DEPENDENCY_INVALID",
  SELF: "DEPENDENCY_SELF",
  CYCLE: "DEPENDENCY_CYCLE",
  NOT_FOUND: "DEPENDENCY_NOT_FOUND",
  PENDING: "DEPENDENCY_PENDING",
  FAILED: "DEPENDENCY_FAILED",
  VERIFY_FAILED: "DEPENDENCY_VERIFY_FAILED"
});

const FAILED_STATUSES = new Set([
  "failed",
  "aborted",
  "cancelled",
  "canceled",
  "budget_stopped",
  "budget_exhausted",
  "max_steps_reached",
  "loop_stopped",
  "error"
]);

function invalid(detail) {
  return {
    ok: false,
    code: DEPENDENCY_ERROR_CODES.INVALID,
    blockedBy: [],
    detail
  };
}

/**
 * 归一化 dependsOn：
 * - 省略 / null / undefined -> { ok: true, dependsOn: [] }
 * - 非数组 / 含非字符串 / 空串 / 重复 / 超过 MAX_DEPENDS_ON -> DEPENDENCY_INVALID
 */
export function normalizeDependsOn(input) {
  if (input === undefined || input === null) {
    return { ok: true, dependsOn: [] };
  }
  if (!Array.isArray(input)) {
    return invalid("dependsOn 必须是 runId 字符串数组");
  }
  if (input.length > MAX_DEPENDS_ON) {
    return invalid(`dependsOn 最多允许 ${MAX_DEPENDS_ON} 个前置 runId（当前 ${input.length} 个）`);
  }
  const out = [];
  const seen = new Set();
  for (let i = 0; i < input.length; i++) {
    const raw = input[i];
    if (typeof raw !== "string") {
      return invalid(`dependsOn[${i}] 必须是字符串`);
    }
    const id = raw.trim();
    if (!id) {
      return invalid(`dependsOn[${i}] 不能为空字符串`);
    }
    if (id === "." || id === ".." || !/^[a-zA-Z0-9._-]+$/.test(id)) {
      return invalid(`dependsOn[${i}] 含非法字符：${id}`);
    }
    if (seen.has(id)) {
      return invalid(`dependsOn 含重复 runId：${id}`);
    }
    seen.add(id);
    out.push(id);
  }
  return { ok: true, dependsOn: out };
}

function computeVerifyOk(dep) {
  const vr = dep?.verifyResult;
  const hasVerifyResult = vr && typeof vr === "object";
  if (hasVerifyResult) {
    if (vr.ok === false) return false;
    if (vr.ok === true) return true;
  }
  const ev = Array.isArray(dep?.evidence)
    ? dep.evidence.filter((item) => item && typeof item === "object")
    : [];
  if (ev.length === 0) return null;
  let maxRound = -Infinity;
  for (const item of ev) {
    const r = Number.isFinite(Number(item.round)) ? Number(item.round) : 0;
    if (r > maxRound) maxRound = r;
  }
  const latestRound = ev.filter((item) => (Number.isFinite(Number(item.round)) ? Number(item.round) : 0) === maxRound);
  if (latestRound.some((item) => item.ok === false)) return false;
  if (latestRound.every((item) => item.ok === true)) return true;
  return null;
}

function detectCycle(ids, getCached) {
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map();
  const stack = [];

  const visit = (id) => {
    color.set(id, GRAY);
    stack.push(id);
    const dep = getCached(id);
    const deps = Array.isArray(dep?.dependsOn) ? dep.dependsOn : [];
    for (const raw of deps) {
      const next = typeof raw === "string" ? raw.trim() : "";
      if (!next) continue;
      const c = color.get(next) || WHITE;
      if (c === GRAY) {
        const idx = stack.indexOf(next);
        return stack.slice(idx >= 0 ? idx : 0);
      }
      if (c === WHITE) {
        const cyc = visit(next);
        if (cyc) return cyc;
      }
    }
    stack.pop();
    color.set(id, BLACK);
    return null;
  };

  for (const id of ids) {
    if ((color.get(id) || WHITE) === WHITE) {
      const cyc = visit(id);
      if (cyc) return cyc;
    }
  }
  return null;
}

/**
 * 校验 dependsOn 是否全部满足。判定顺序按评审 §B.5.2 短路：
 * INVALID -> SELF -> CYCLE -> NOT_FOUND -> PENDING -> FAILED -> VERIFY_FAILED -> 通过
 */
export function resolveRunDependencies({ store, dependsOn, selfRunId = "", resumeRunId = "" } = {}) {
  const norm = normalizeDependsOn(dependsOn);
  if (!norm.ok) return norm;
  const ids = norm.dependsOn;
  if (ids.length === 0) {
    return { ok: true, dependsOn: [], deps: [] };
  }

  const self = String(selfRunId || "").trim();
  const resume = String(resumeRunId || "").trim();
  const selfBlocked = [];
  if (self && ids.includes(self)) selfBlocked.push(self);
  if (resume && resume !== self && ids.includes(resume)) selfBlocked.push(resume);
  if (selfBlocked.length > 0) {
    return {
      ok: false,
      code: DEPENDENCY_ERROR_CODES.SELF,
      blockedBy: selfBlocked,
      detail: `dependsOn 不能包含自身或续聊源 runId：${selfBlocked.join(", ")}`
    };
  }

  const cache = new Map();
  const getCached = (id) => {
    if (cache.has(id)) return cache.get(id);
    let run = null;
    try {
      run = typeof store?.getRun === "function" ? store.getRun(id) : null;
    } catch {
      run = null;
    }
    cache.set(id, run || null);
    return run || null;
  };

  const cycle = detectCycle(ids, getCached);
  if (cycle && cycle.length > 0) {
    return {
      ok: false,
      code: DEPENDENCY_ERROR_CODES.CYCLE,
      blockedBy: cycle,
      detail: `依赖图存在循环依赖：${cycle.join(" -> ")} -> ${cycle[0]}`
    };
  }

  const missing = [];
  for (const id of ids) {
    if (!getCached(id)) missing.push(id);
  }
  if (missing.length > 0) {
    return {
      ok: false,
      code: DEPENDENCY_ERROR_CODES.NOT_FOUND,
      blockedBy: missing,
      detail: `前置 run 不存在：${missing.join(", ")}`
    };
  }

  const pending = [];
  const failed = [];
  const verifyFailed = [];
  const deps = [];
  for (const id of ids) {
    const dep = getCached(id);
    const status = String(dep?.status || "").trim().toLowerCase();
    const verifyOk = computeVerifyOk(dep);
    deps.push({ runId: id, status, verifyOk });
    if (status === "completed") {
      if (verifyOk === false) verifyFailed.push(id);
    } else if (FAILED_STATUSES.has(status)) {
      failed.push(id);
    } else {
      // running / blocked 以及其它未终态状态统一按 pending 处理，避免误放行
      pending.push(id);
    }
  }

  if (pending.length > 0) {
    return {
      ok: false,
      code: DEPENDENCY_ERROR_CODES.PENDING,
      blockedBy: pending,
      detail: `前置 run 尚未完成：${pending.join(", ")}（v1 仅派发时门禁，请先 worker_wait 回收）`
    };
  }
  if (failed.length > 0) {
    return {
      ok: false,
      code: DEPENDENCY_ERROR_CODES.FAILED,
      blockedBy: failed,
      detail: `前置 run 执行失败：${failed.join(", ")}`
    };
  }
  if (verifyFailed.length > 0) {
    return {
      ok: false,
      code: DEPENDENCY_ERROR_CODES.VERIFY_FAILED,
      blockedBy: verifyFailed,
      detail: `前置 run 自检未通过：${verifyFailed.join(", ")}`
    };
  }

  return { ok: true, dependsOn: ids, deps };
}
