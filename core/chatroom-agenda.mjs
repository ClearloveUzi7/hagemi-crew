// core/chatroom-agenda.mjs — 结构化分阶段议程状态机 & 决策矩阵卡解析
export const AGENDA_PHASES = {
  debate: [
    { id: "blind_stance", label: "① 立场盲答", prompt: "【当前议程：① 立场盲答】请独立亮明你的核心判断、关键前提与主要风险，不迎合他人。" },
    { id: "redteam_cross", label: "② 红队交叉质询", prompt: "【当前议程：② 红队交叉质询】禁止复述你第一轮的完整观点！必须点名挑出楼上 1 个最脆弱的假设，给出反例或失败场景。" },
    { id: "converge_vote", label: "③ 收敛与表决", prompt: "【当前议程：③ 收敛与表决】请在第一行明确表态「支持 / 反对 / 有条件支持」，并用 2~3 条给出最终落地前提或最低验证动作。" }
  ],
  warroom: [
    { id: "triage", label: "① 止血定级", prompt: "【当前议程：① 止血定级】先给立刻可执行的止血顺序与现场保留动作，再给定位分叉判据。" },
    { id: "verify_plan", label: "② 5分钟验证", prompt: "【当前议程：② 5分钟验证】针对上一轮最可疑的根因，给低成本无损验证步骤与明确不等式判据，指出他人的误判风险。" },
    { id: "action_lock", label: "③ 动作锁定", prompt: "【当前议程：③ 动作锁定】只输出最终的「止血 + 根治 + 监控」三条动作与触发前提，不展开新支线。" }
  ]
};

export function getActiveAgendaPhase(room) {
  if (!room?.rules?.structuredAgenda) return null;
  const flow = AGENDA_PHASES[room?.mode] || AGENDA_PHASES.debate;
  const idx = Math.min(flow.length - 1, Math.max(0, Number(room?.state?.agendaStep || 0)));
  return { ...flow[idx], step: idx, total: flow.length, isLast: idx >= flow.length - 1 };
}

export function nextAgendaStep(room) {
  const flow = AGENDA_PHASES[room?.mode] || AGENDA_PHASES.debate;
  const cur = Math.max(0, Number(room?.state?.agendaStep || 0));
  return Math.min(flow.length - 1, cur + 1);
}

/**
 * 主席总结结构化决策卡提示词（可挂到 summary.decisionCard 并沉淀房间 ADR）
 */
export const DECISION_CARD_PROMPT = `请严格按以下 JSON 格式输出本次圆桌的结构化决策卡（不要输出多余解释）：
{
  "tldr": "一句话最终拍板结论（<=60字）",
  "consensus": ["已达成共识的条目1", "条目2"],
  "openDisputes": [
    { "topic": "分歧点", "pro": "正方核心论据", "con": "反方核心担忧", "verifyAction": "最小验证动作" }
  ],
  "actionItems": ["可执行动作1（含边界/验收标准）", "动作2"],
  "adrNote": "一句话沉淀到房间长期记忆的架构决策记录（ADR）"
}`;

export function parseDecisionCard(rawText) {
  const s = String(rawText || "");
  const m = s.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const obj = JSON.parse(m[0]);
    if (!obj || typeof obj !== "object" || !obj.tldr) return null;
    return {
      tldr: String(obj.tldr || "").slice(0, 160),
      consensus: Array.isArray(obj.consensus) ? obj.consensus.map(String).slice(0, 6) : [],
      openDisputes: Array.isArray(obj.openDisputes) ? obj.openDisputes.slice(0, 4) : [],
      actionItems: Array.isArray(obj.actionItems) ? obj.actionItems.map(String).slice(0, 6) : [],
      adrNote: String(obj.adrNote || "").slice(0, 240)
    };
  } catch {
    return null;
  }
}
