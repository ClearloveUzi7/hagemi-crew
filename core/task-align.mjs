/**
 * core/task-align.mjs
 * Matt Pocock 轻量工程工作流原语：
 * 1) Grill Me：硬卡最多 1 轮、3–5 道带默认推荐项的选择题（防 20+ 题劝退用户）
 * 2) ToSpec：把讨论/纪要导出为带目标、非目标、接口契约、验收清单的标准 Spec
 * 3) ToTicket：按垂直切片校验依赖并做拓扑排序（含循环依赖检测）
 */

export const MAX_GRILL_QUESTIONS = 5;
export const MIN_GRILL_QUESTIONS = 3;

/**
 * 构建 1 轮轻量 Grill Me 提示词（强制选择题 + 默认推荐项 + 上限 5 题）。
 */
export function buildGrillPrompt(task, { maxQuestions = MAX_GRILL_QUESTIONS } = {}) {
  const limit = Math.max(MIN_GRILL_QUESTIONS, Math.min(MAX_GRILL_QUESTIONS, Number(maxQuestions) || MAX_GRILL_QUESTIONS));
  return [
    `请针对以下任务提出最多 ${limit} 道最关键的需求对齐选择题（硬上限 ${limit} 题，禁止超过 1 轮）：`,
    `- 每题必须给出 2–4 个具体选项，并标注 1 个默认推荐项（recommended: true）。`,
    `- 只问会实质改变实现方案、兼容性或验收标准的隐含前提，跳过细枝末节。`,
    `- 输出 JSON 数组：[{ "id": "q1", "question": "...", "options": [{ "id": "a", "label": "...", "recommended": true }] }]`,
    "",
    "任务描述：",
    String(task || "").trim(),
  ].join("\n");
}

/**
 * 规整并硬截断 Grill Me 问题列表（最多 MAX_GRILL_QUESTIONS 题，每题确保存在默认推荐项）。
 */
export function normalizeGrillQuestions(rawQuestions) {
  const arr = Array.isArray(rawQuestions) ? rawQuestions : [];
  const out = [];
  for (let i = 0; i < arr.length && out.length < MAX_GRILL_QUESTIONS; i += 1) {
    const q = arr[i];
    if (!q || !String(q.question || "").trim()) continue;
    const rawOpts = Array.isArray(q.options) ? q.options : [];
    const options = rawOpts
      .filter((o) => o && String(o.label || "").trim())
      .slice(0, 4)
      .map((o, idx) => ({
        id: String(o.id || String.fromCharCode(97 + idx)).trim(),
        label: String(o.label).trim(),
        recommended: Boolean(o.recommended),
      }));
    if (options.length < 2) continue;
    if (!options.some((o) => o.recommended)) {
      options[0].recommended = true;
    }
    const defaultOptionId = options.find((o) => o.recommended).id;
    out.push({
      id: String(q.id || `q${i + 1}`).trim(),
      question: String(q.question).trim(),
      options,
      defaultOptionId,
    });
  }
  return out;
}

/**
 * 将用户选择（或一键采用默认推荐项）打包为可直接拼入派单上下文的精炼决策摘要。
 */
export function formatGrillAnswersToContext(task, questions = [], answers = {}) {
  const normalized = normalizeGrillQuestions(questions);
  const lines = ["[需求对齐决策（Grill Me · 1 轮确认）]", `任务：${String(task || "").trim()}`];
  for (const q of normalized) {
    const chosenId = answers && answers[q.id] ? String(answers[q.id]) : q.defaultOptionId;
    const chosen = q.options.find((o) => o.id === chosenId) || q.options.find((o) => o.id === q.defaultOptionId) || q.options[0];
    const usedDefault = chosen.id === q.defaultOptionId;
    lines.push(`- ${q.question} → ${chosen.label}${usedDefault ? "（默认推荐）" : ""}`);
  }
  return lines.join("\n");
}

/**
 * ToSpec：将讨论/纪要导出为可执行的结构化技术规格书 Markdown。
 */
export function formatDiscussionToSpec({
  title = "未命名规格",
  goals = [],
  nonGoals = [],
  contracts = [],
  edgeCases = [],
  acceptance = [],
} = {}) {
  const list = (arr, fallback) => {
    const clean = (Array.isArray(arr) ? arr : []).map((x) => String(x || "").trim()).filter(Boolean);
    return clean.length ? clean.map((x) => `- ${x}`) : [`- ${fallback}`];
  };
  return [
    `# Spec：${String(title || "未命名规格").trim()}`,
    "",
    "## 目标（Goals）",
    ...list(goals, "待补充"),
    "",
    "## 非目标（Non-Goals）",
    ...list(nonGoals, "不改动与本次目标无关的模块"),
    "",
    "## 接口与契约（Contracts）",
    ...list(contracts, "沿用现有接口签名"),
    "",
    "## 边界与失败模式（Edge Cases）",
    ...list(edgeCases, "空输入 / 权限拒绝 / 异常回退"),
    "",
    "## 可验证验收清单（Acceptance）",
    ...list(acceptance, "相关单测与语法检查通过（退出码 0）"),
  ].join("\n");
}

/**
 * ToTicket：按垂直切片校验依赖并输出并行批次（拓扑分层 + 循环依赖检测）。
 */
export function slicePlanToTickets(tickets = []) {
  const list = (Array.isArray(tickets) ? tickets : [])
    .filter((t) => t && String(t.id || "").trim())
    .map((t) => ({
      id: String(t.id).trim(),
      title: String(t.title || t.id).trim(),
      dependsOn: [...new Set((Array.isArray(t.dependsOn) ? t.dependsOn : []).map((d) => String(d || "").trim()).filter(Boolean))],
      verify: String(t.verify || "").trim(),
      parallelizable: true,
    }));

  const byId = new Map(list.map((t) => [t.id, t]));
  const missingDeps = [];
  for (const t of list) {
    for (const d of t.dependsOn) {
      if (!byId.has(d)) missingDeps.push({ ticket: t.id, missing: d });
    }
  }
  if (missingDeps.length > 0) {
    return { ok: false, error: "missing_dependencies", missingDeps, batches: [], order: [] };
  }

  const remaining = new Set(list.map((t) => t.id));
  const done = new Set();
  const batches = [];
  const order = [];

  while (remaining.size > 0) {
    const ready = [...remaining].filter((id) => byId.get(id).dependsOn.every((d) => done.has(d)));
    if (ready.length === 0) {
      return { ok: false, error: "cyclic_dependency", cycleNodes: [...remaining], batches, order };
    }
    batches.push(ready.map((id) => byId.get(id)));
    for (const id of ready) {
      remaining.delete(id);
      done.add(id);
      order.push(byId.get(id));
    }
  }

  return { ok: true, batches, order, total: order.length };
}
