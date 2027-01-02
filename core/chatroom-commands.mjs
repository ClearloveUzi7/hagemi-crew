/**
 * core/chatroom-commands.mjs
 * 聊天室 Bot 化与 Orca/Arena 升级纯逻辑模块：
 * 1) 斜杠指令解析：/grill /spec /ticket /verify /arena /dispatch
 * 2) Arena 异厂商裁判挑选（优先选非候选主厂商模型）
 * 3) Boss Dispatcher（boss_dispatch）按需点名策略（防全员齐刷刷烧 Token）
 */

import { buildGrillPrompt, formatDiscussionToSpec } from "./task-align.mjs";

export const SLASH_COMMANDS = Object.freeze([
  Object.freeze({ name: "grill", usage: "/grill <需求>", label: "选择题对齐（3–5 题）" }),
  Object.freeze({ name: "spec", usage: "/spec [标题]", label: "导出技术规格书" }),
  Object.freeze({ name: "ticket", usage: "/ticket [范围]", label: "拆垂直切片任务单" }),
  Object.freeze({ name: "verify", usage: "/verify [测试摘要]", label: "金鱼红队盲审 Diff" }),
  Object.freeze({ name: "arena", usage: "/arena <任务>", label: "异构盲写打擂台" }),
  Object.freeze({ name: "dispatch", usage: "/dispatch <任务>", label: "派去 Worktree 执行" }),
]);

const SLASH_RE = /^\/(grill|spec|ticket|verify|arena|dispatch)(?:\s+([\s\S]*))?$/i;

/**
 * 解析聊天室消息是否为受支持的斜杠指令。
 */
export function parseSlashCommand(content) {
  const raw = String(content || "").trim();
  const m = SLASH_RE.exec(raw);
  if (!m) return null;
  return {
    command: m[1].toLowerCase(),
    args: String(m[2] || "").trim(),
    raw,
  };
}

/**
 * 推导模型所属厂商族（用于 Arena 跨厂商裁判校验）。
 */
export function inferModelVendor(member) {
  const provider = String(member?.modelBinding?.providerId || "").toLowerCase();
  const model = String(member?.modelBinding?.model || "").toLowerCase();
  const hay = `${provider} ${model}`;
  if (/claude|anthropic|sonnet|opus|haiku/.test(hay)) return "anthropic";
  if (/gemini|google|neon|helium/.test(hay)) return "google";
  if (/gpt|o1|o3|o4|codex|openai/.test(hay)) return "openai";
  if (/deepseek/.test(hay)) return "deepseek";
  if (/kimi|moonshot/.test(hay)) return "moonshot";
  if (/qwen|alibaba|dashscope/.test(hay)) return "alibaba";
  if (/glm|zhipu/.test(hay)) return "zhipu";
  return provider || "unknown";
}

/**
 * 为 Arena 模式挑选裁判席位：
 * 优先选标为 chair / synthesizer 且与候选厂商不同的成员；其次任意不同厂商成员；
 * 若全员同厂商则诚实返回 sameVendorFallback: true。
 */
export function pickArenaJudge(members = []) {
  const active = (Array.isArray(members) ? members : []).filter((m) => m && !m.muted && !m.disabled);
  if (active.length < 2) {
    return { judge: null, candidates: active, crossVendor: false, sameVendorFallback: false };
  }
  const preferredJudge = active.find((m) => m.role === "chair" || m.isChair === true || m.personaId === "persona-synthesizer");
  const candidates = preferredJudge
    ? active.filter((m) => m !== preferredJudge)
    : active.slice(0, active.length - 1);
  const candVendors = new Set(candidates.map(inferModelVendor));

  if (preferredJudge && !candVendors.has(inferModelVendor(preferredJudge))) {
    return { judge: preferredJudge, candidates, crossVendor: true, sameVendorFallback: false };
  }
  const diffVendorMember = active.find((m) => {
    const others = active.filter((o) => o !== m);
    const otherVendors = new Set(others.map(inferModelVendor));
    return !otherVendors.has(inferModelVendor(m));
  });
  if (diffVendorMember) {
    return {
      judge: diffVendorMember,
      candidates: active.filter((m) => m !== diffVendorMember),
      crossVendor: true,
      sameVendorFallback: false,
    };
  }
  const fallbackJudge = preferredJudge || active[active.length - 1];
  return {
    judge: fallbackJudge,
    candidates: active.filter((m) => m !== fallbackJudge),
    crossVendor: false,
    sameVendorFallback: true,
  };
}

/**
 * 为斜杠指令构建发给聊天室引擎的标准化提示词。
 */
export function buildSlashPrompt(parsed, { roomTitle = "", recentMessages = [] } = {}) {
  if (!parsed) return null;
  const { command, args } = parsed;
  if (command === "grill") {
    const target = args || roomTitle || "当前讨论的需求";
    return {
      mode: "turn",
      prompt: buildGrillPrompt(target, { maxQuestions: 5 }),
      maxSpeakers: 1,
    };
  }
  if (command === "ticket") {
    const target = args || "当前圆桌共识方案";
    return {
      mode: "turn",
      prompt: [
        `【/ticket 垂直切片拆解】针对「${target}」，请拆分为 2–5 个可独立端到端验证的垂直切片任务单。`,
        `每个切片必须包含：id、title、dependsOn（前置切片 ID 数组）、allowedPaths（改动范围）、verify（可证伪验证命令）。`,
        `无依赖的切片将被并行派发到独立 Worktree 执行，请尽量减少跨切片文件重叠。`,
      ].join("\n"),
      maxSpeakers: 1,
    };
  }
  if (command === "arena") {
    const target = args || roomTitle || "当前议题";
    return {
      mode: "arena",
      prompt: [
        `【⚔️ /arena 盲写打擂台】任务：${target}`,
        `请各位候选人独立给出完整、可落地的最优方案与关键改动边界（禁止照搬他人观点，先各自独立交卷）。`,
        `交卷后将由裁判按可维护性、边界完整性与最小改动原则逐项评分，并挑选底座 + 嫁接落选者 1–2 个亮点。`,
      ].join("\n"),
    };
  }
  if (command === "spec") {
    const title = args || roomTitle || "圆桌技术规格";
    const msgs = Array.isArray(recentMessages) ? recentMessages : [];
    const goals = [];
    const edgeCases = [];
    for (const m of msgs.slice(-12)) {
      const txt = String(m?.content || "").trim();
      if (!txt) continue;
      if (m.role === "user" && goals.length < 3) {
        goals.push(txt.replace(/\s+/g, " ").slice(0, 140));
      } else if (m.role !== "user" && /风险|边界|异常|失败|并发|兼容|漏|回滚/.test(txt) && edgeCases.length < 4) {
        edgeCases.push(`${m.senderName || "成员"}：${txt.replace(/\s+/g, " ").slice(0, 140)}`);
      }
    }
    return {
      mode: "local_spec",
      markdown: formatDiscussionToSpec({
        title,
        goals,
        edgeCases,
      }),
    };
  }
  if (command === "verify") {
    return { mode: "verify", testSummary: args, goldfish: true };
  }
  if (command === "dispatch") {
    return { mode: "dispatch", task: args };
  }
  return null;
}

const COMPLEX_TOPIC_RE = /(架构|重构|并发|死锁|安全|漏洞|迁移|线上|事故|性能|压测|对比|评审|review|audit|refactor|architecture|design)/i;

/**
 * 群管家（boss_dispatch）按需点名策略：
 * - 不全员齐刷刷发言，按消息意图与关键词精准挑选 1–2 位最相关成员；
 * - 简单问题只点 1 人，复杂/评审类最多点 2 人，省 Token 且减少群聊噪音。
 */
export function selectBossDispatchSpeakers(room, messages = [], { scoreMember } = {}) {
  const members = Array.isArray(room?.members) ? room.members : [];
  const eligible = members.filter((m) => m && m.muted !== true && m.disabled !== true && m.role !== "chair" && m.isChair !== true);
  if (eligible.length === 0) return [];

  const lastUser = [...(Array.isArray(messages) ? messages : [])].reverse().find((m) => m?.role === "user" && m?.content);
  const text = String(lastUser?.content || "");
  const isComplex = COMPLEX_TOPIC_RE.test(text) || text.length >= 160;
  const maxPick = Math.min(eligible.length, isComplex ? 2 : 1);

  const scored = eligible.map((m, idx) => {
    let score = typeof scoreMember === "function" ? Number(scoreMember(m, text)) || 0 : 0;
    const tagBlob = `${m.displayName || ""} ${m.personaId || ""} ${m.slot || ""} ${m.role || ""}`.toLowerCase();
    if (/架构|设计|design|arch/i.test(text) && /architect|架构/.test(tagBlob)) score += 4;
    if (/线上|运维|日志|超时|crash|ops/i.test(text) && /operator|ops|运维/.test(tagBlob)) score += 4;
    if (/成本|token|预算|费用|cost/i.test(text) && /economist|成本/.test(tagBlob)) score += 4;
    if (/测试|审查|风险|漏洞|bug|diff|review/i.test(text) && /skeptic|devil|红队|审/.test(tagBlob)) score += 4;
    if (/实现|改码|落地|代码|fix|implement/i.test(text) && /pragmatist|交付|coder/.test(tagBlob)) score += 4;
    return { m, score, idx };
  });

  scored.sort((a, b) => (b.score - a.score) || (a.idx - b.idx));
  return scored.slice(0, maxPick).map((item) => ({
    ...item.m,
    _triggerReason: item.score > 0 ? "群管家精准点名" : "群管家按序调度",
  }));
}
