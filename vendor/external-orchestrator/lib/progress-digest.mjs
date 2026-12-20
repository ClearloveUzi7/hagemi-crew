// ---------------------------------------------------------------------------
// progress-digest.mjs — 0-LLM 进度摘要生成器（纯规则 / 确定性 / 零模型消耗）
// 输入：run 对象（stepsLog/trace/createdFiles/modifiedFiles/status/usage/step/maxSteps）
// 输出：结构化摘要（中文 digestZh + 英文 digestEn），两次相同输入产出完全一致
// ---------------------------------------------------------------------------

const STATUS_LABELS = new Map([
  ["budget_exhausted", { zh: "硬预算超限中止", en: "budget exhausted" }],
  ["running", { zh: "运行中", en: "running" }],
  ["completed", { zh: "已完成", en: "completed" }],
  ["error", { zh: "出错", en: "failed" }],
  ["failed", { zh: "出错", en: "failed" }],
  ["max_steps_reached", { zh: "已达步数上限", en: "step limit reached" }],
  ["loop_stopped", { zh: "循环已终止", en: "loop stopped" }],
  ["budget_stopped", { zh: "预算熔断停止", en: "budget circuit open" }],
  ["BUDGET_CIRCUIT_OPEN", { zh: "预算熔断停止", en: "budget circuit open" }],
  ["paused", { zh: "已暂停", en: "paused" }]
]);

function clampInt(n, min = 0) {
  const v = Math.floor(Number(n));
  return Number.isFinite(v) ? Math.max(min, v) : 0;
}

function fmtTokens(n) {
  const v = clampInt(n);
  if (v >= 10000) return `${(v / 1000).toFixed(1)}k`;
  return String(v);
}

function fmtList(arr, sep) {
  return (Array.isArray(arr) ? arr : []).slice(0, 3).join(sep);
}

function statusLabel(status) {
  const key = String(status || "").trim();
  if (STATUS_LABELS.has(key)) return STATUS_LABELS.get(key);
  return { zh: key || "未知", en: key || "unknown" };
}

function pickLastAction(run) {
  const stepsLog = Array.isArray(run.stepsLog) ? run.stepsLog : [];
  for (let i = stepsLog.length - 1; i >= 0; i--) {
    const s = stepsLog[i];
    if (!s || typeof s !== "object") continue;
    const action = String(s.action || "").trim();
    if (!action) continue;
    const failed = s.ok === false || s.phase === "error";
    return { text: action, failed };
  }
  const trace = Array.isArray(run.trace) ? run.trace : [];
  for (let i = trace.length - 1; i >= 0; i--) {
    const t = trace[i];
    if (!t || typeof t !== "object") continue;
    const tools = Array.isArray(t.tools) ? t.tools.filter(Boolean).map((x) => String(x.tool || "")).filter(Boolean) : [];
    if (tools.length > 0) {
      return { text: tools.join(", "), failed: t.tools.some((x) => x && x.ok === false) };
    }
    const thought = String(t.thoughtPreview || "").trim();
    if (thought) return { text: thought.slice(0, 40), failed: false };
  }
  return null;
}

function collectToolStats(run) {
  const counts = new Map();
  const trace = Array.isArray(run.trace) ? run.trace : [];
  for (const t of trace) {
    const tools = t && Array.isArray(t.tools) ? t.tools : [];
    for (const x of tools) {
      const name = String(x?.tool || "").trim();
      if (name) counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  if (counts.size === 0) {
    const stepsLog = Array.isArray(run.stepsLog) ? run.stepsLog : [];
    for (const s of stepsLog) {
      const action = String(s?.action || "").trim();
      if (!action || action === "模型思考") continue;
      for (const name of action.split(",").map((x) => x.trim()).filter(Boolean)) {
        counts.set(name, (counts.get(name) || 0) + 1);
      }
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, count]) => ({ tool: name, count }));
}

function safeStr(v, max = 80) {
  return String(v || "").replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * 纯规则生成进度摘要。无任何网络 / 模型调用；输出完全由 run 字段决定（确定性）。
 * @param {object} run 进度对象（兼容 full run 与 active-run 两种形态）
 * @param {{lang?: "zh"|"en"}} [options] 默认中文
 * @returns {object} { digest, digestZh, digestEn, status, ... 统计字段 }
 */
export function buildProgressDigest(run, options = {}) {
  const lang = options && options.lang === "en" ? "en" : "zh";
  const r = run && typeof run === "object" ? run : {};

  const status = String(r.status || "running").trim();
  const label = statusLabel(status);
  const step = clampInt(r.step !== undefined ? r.step : r.steps);
  const maxSteps = clampInt(r.maxSteps);
  const pct = maxSteps > 0 ? Math.min(100, Math.round((step / maxSteps) * 100)) : null;

  const createdFiles = Array.isArray(r.createdFiles) ? r.createdFiles.map((x) => safeStr(x, 120)).filter(Boolean) : [];
  const modifiedFiles = Array.isArray(r.modifiedFiles) ? r.modifiedFiles.map((x) => safeStr(x, 120)).filter(Boolean) : [];
  const usage = r.usage && typeof r.usage === "object" ? r.usage : {};
  const promptTokens = clampInt(usage.promptTokens);
  const completionTokens = clampInt(usage.completionTokens);
  const totalTokens = clampInt(usage.totalTokens) || promptTokens + completionTokens;
  const toolStats = collectToolStats(r);
  const lastAction = pickLastAction(r);
  const errorText = safeStr(r.error, 80);

  // ---- 中文摘要 ----
  const zhParts = [];
  zhParts.push(`状态：${label.zh}`);
  if (maxSteps > 0) {
    zhParts.push(`进度 ${step}/${maxSteps} 步（${pct}%）`);
  } else {
    zhParts.push(`已进行 ${step} 步`);
  }
  if (lastAction) {
    zhParts.push(`最近动作：${safeStr(lastAction.text, 40)}${lastAction.failed ? "（失败）" : ""}`);
  } else {
    zhParts.push("等待首个动作");
  }
  if (toolStats.length > 0) {
    zhParts.push(`工具调用 ${toolStats.reduce((s, x) => s + x.count, 0)} 次（${toolStats.slice(0, 3).map((x) => x.tool).join("、")}）`);
  }
  if (createdFiles.length > 0 || modifiedFiles.length > 0) {
    const seg = [];
    if (createdFiles.length > 0) seg.push(`新建 ${createdFiles.length} 个（${fmtList(createdFiles, "、")}）`);
    if (modifiedFiles.length > 0) seg.push(`修改 ${modifiedFiles.length} 个（${fmtList(modifiedFiles, "、")}）`);
    zhParts.push(`文件：${seg.join("，")}`);
  }
  if (totalTokens > 0) {
    zhParts.push(`累计 tokens ${fmtTokens(totalTokens)}（入 ${fmtTokens(promptTokens)} / 出 ${fmtTokens(completionTokens)}）`);
  }
  if (errorText) zhParts.push(`错误：${errorText}`);
  const digestZh = zhParts.join(" · ");

  // ---- 英文摘要 ----
  const enParts = [];
  enParts.push(`status: ${label.en}`);
  if (maxSteps > 0) {
    enParts.push(`progress ${step}/${maxSteps} steps (${pct}%)`);
  } else {
    enParts.push(`${step} steps done`);
  }
  if (lastAction) {
    enParts.push(`last action: ${safeStr(lastAction.text, 40)}${lastAction.failed ? " (failed)" : ""}`);
  } else {
    enParts.push("waiting for first action");
  }
  if (toolStats.length > 0) {
    enParts.push(`${toolStats.reduce((s, x) => s + x.count, 0)} tool calls (${toolStats.slice(0, 3).map((x) => x.tool).join(", ")})`);
  }
  if (createdFiles.length > 0 || modifiedFiles.length > 0) {
    const seg = [];
    if (createdFiles.length > 0) seg.push(`created ${createdFiles.length} (${fmtList(createdFiles, ", ")})`);
    if (modifiedFiles.length > 0) seg.push(`modified ${modifiedFiles.length} (${fmtList(modifiedFiles, ", ")})`);
    enParts.push(`files: ${seg.join("; ")}`);
  }
  if (totalTokens > 0) {
    enParts.push(`tokens ${fmtTokens(totalTokens)} (in ${fmtTokens(promptTokens)} / out ${fmtTokens(completionTokens)})`);
  }
  if (errorText) enParts.push(`error: ${errorText}`);
  const digestEn = enParts.join(" | ");

  return {
    lang,
    status,
    statusLabel: lang === "zh" ? label.zh : label.en,
    step,
    maxSteps,
    progressPct: pct,
    lastAction: lastAction ? lastAction.text : "",
    lastActionFailed: lastAction ? lastAction.failed : false,
    toolsUsed: toolStats.map((x) => x.tool).slice(0, 5),
    toolsCount: toolStats.reduce((s, x) => s + x.count, 0),
    createdCount: createdFiles.length,
    modifiedCount: modifiedFiles.length,
    createdFiles,
    modifiedFiles,
    promptTokens,
    completionTokens,
    totalTokens,
    error: errorText,
    digestZh,
    digestEn,
    digest: lang === "zh" ? digestZh : digestEn
  };
}
