/**
 * core/chatroom-mcp.mjs
 * 哈基米聊天室二期：主会话 MCP 联动工具（so_room_*）
 * 严格执行防爆上下文协议：绝不将原始多轮聊天记录灌回主会话，只返回 <= 1500 字精炼纪要 + roomId。
 */
import { ChatroomStore, ROOM_TEMPLATES } from "./chatroom-store.mjs";
import { ChatroomEngine, autoAssignHeterogeneousModels } from "./chatroom-engine.mjs";
import { ChatroomEvalStore } from "./chatroom-eval.mjs";
import { OrchestratorStore } from "../vendor/external-orchestrator/lib/store.mjs";

const MAX_MAIN_SESSION_SUMMARY_CHARS = 1500;

let _singleton = null;
function getBundle() {
  if (!_singleton) {
    const store = new ChatroomStore();
    const evalStore = new ChatroomEvalStore();
    let orchStore = null;
    try { orchStore = new OrchestratorStore(); } catch {}
    const engine = new ChatroomEngine({ store, orchStore, evalStore });
    _singleton = { store, evalStore, orchStore, engine };
  }
  return _singleton;
}

export const ROOM_MCP_TOOLS = [
  {
    name: "so_room_list",
    description: "列出当前已创建的哈基米聊天室与一键开房模板（含纯聊与研讨模式），仅返回轻量索引，不占用主会话上下文。",
    inputSchema: {
      type: "object",
      properties: {}
    },
    source: "stitu-chatroom",
    sourceTool: "so_room_list"
  },
  {
    name: "so_room_create",
    description: "创建一个哈基米讨论室或纯聊天室（可按模板一键开房并自动完成 5 槽位智能排座与异构模型分配）。",
    inputSchema: {
      type: "object",
      properties: {
        templateId: { type: "string", description: "模板 ID（如 tpl-casual-lounge / tpl-debate / tpl-warroom / tpl-design-review / tpl-brainstorm）" },
        title: { type: "string", description: "自定义房间标题" },
        mode: { type: "string", enum: ["casual", "debate", "warroom", "brainstorm"], description: "房间模式（未指定 templateId 时生效）" },
        smartSeat: { type: "boolean", description: "是否启用 5 槽位智能排座与异构模型分配（默认 true）" }
      }
    },
    source: "stitu-chatroom",
    sourceTool: "so_room_create"
  },
  {
    name: "so_room_discuss",
    description: "向指定哈基米聊天室抛入一个议题并驱动多模型异构成员讨论（盲答 + 互评）及提炼纪要；严格遵守防爆上下文协议，仅返回 <=1500 字精炼结论与 roomId。",
    inputSchema: {
      type: "object",
      properties: {
        roomId: { type: "string", description: "目标房间 ID（缺省时自动按 templateId 新建）" },
        templateId: { type: "string", description: "缺省 roomId 时使用的开房模板（默认 tpl-debate）" },
        topic: { type: "string", description: "要抛给聊天室讨论的话题或问题" },
        mentions: { type: "array", items: { type: "string" }, description: "可选 @点名 列表（支持 ['__ALL__']）" },
        autoSummarize: { type: "boolean", description: "讨论完是否自动生成精炼纪要（默认 true）" }
      },
      required: ["topic"]
    },
    source: "stitu-chatroom",
    sourceTool: "so_room_discuss"
  },
  {
    name: "so_room_summary",
    description: "读取指定哈基米聊天室的最新结构化纪要（TL;DR + 共识 + 分歧 + 行动项）与房间长期记忆摘要（严格限制 <=1500 字）。",
    inputSchema: {
      type: "object",
      properties: {
        roomId: { type: "string", description: "房间 ID" },
        refresh: { type: "boolean", description: "是否重新触发一次主席总结（默认 false）" }
      },
      required: ["roomId"]
    },
    source: "stitu-chatroom",
    sourceTool: "so_room_summary"
  },
  {
    name: "so_room_say",
    description: "让主会话（Antigravity Gemini）零 API Key 直接参与指定哈基米聊天室：可仅读取最近消息现场（content 留空），或以主脑自定义身份/套用人格角色往房间发送气泡发言（可选 triggerReply 唤醒哈基米继续回应）。",
    inputSchema: {
      type: "object",
      properties: {
        roomId: { type: "string", description: "目标房间 ID" },
        content: { type: "string", description: "要发进聊天室的发言正文（留空则仅读取最近消息，不发言）" },
        personaId: { type: "string", description: "可选：临时指定本次套用的人格卡 ID（如 persona-gemini-catgirl），缺省读取工作台设定的主脑身份" },
        senderName: { type: "string", description: "可选：临时覆盖本次发言昵称" },
        avatar: { type: "string", description: "可选：临时覆盖本次头像 Emoji" },
        mentions: { type: "array", items: { type: "string" }, description: "可选 @点名 成员列表" },
        triggerReply: { type: "boolean", description: "发完言后是否立即唤醒群内哈基米接话（默认 false）" },
        limit: { type: "number", description: "读取最近几条消息用于同步上下文（默认 8，上限 15）" }
      },
      required: ["roomId"]
    },
    source: "stitu-chatroom",
    sourceTool: "so_room_say"
  }
];

function formatCompactSummary(room, summary, mem) {
  const lines = [
    `[哈基米聊天室纪要 | roomId=${room.id} | ${room.title} (${room.mode})]`,
    `TL;DR: ${summary?.tldr || "（暂无）"}`
  ];
  if (Array.isArray(summary?.consensus) && summary.consensus.length) {
    lines.push(`共识: ${summary.consensus.slice(0, 4).join("；")}`);
  }
  if (Array.isArray(summary?.disagreements) && summary.disagreements.length) {
    lines.push(`分歧: ${summary.disagreements.slice(0, 3).map((d) => (typeof d === "string" ? d : d.topic || JSON.stringify(d))).join("；")}`);
  }
  if (Array.isArray(summary?.actionItems) && summary.actionItems.length) {
    lines.push(`行动项: ${summary.actionItems.slice(0, 4).map((a) => (typeof a === "string" ? a : (a.action || a.title || ""))).join("；")}`);
  }
  if (Array.isArray(mem?.sharedFacts) && mem.sharedFacts.length) {
    lines.push(`长期记忆(${mem.sharedFacts.length}条): ${mem.sharedFacts.slice(-3).map((f) => f.text).join("；")}`);
  }
  const text = lines.join("\n");
  return text.length > MAX_MAIN_SESSION_SUMMARY_CHARS
    ? text.slice(0, MAX_MAIN_SESSION_SUMMARY_CHARS - 12) + "\n…[truncated]"
    : text;
}

export function isRoomTool(name) {
  return ROOM_MCP_TOOLS.some((t) => t.name === name);
}

export async function handleRoomTool(name, args = {}) {
  const { store, evalStore, orchStore, engine } = getBundle();

  if (name === "so_room_list") {
    const rooms = store.listRooms().map((r) => ({
      id: r.id, title: r.title, mode: r.mode, members: (r.members || []).length, round: r.state?.round || 0
    }));
    const templates = ROOM_TEMPLATES.map((t) => ({ id: t.id, title: t.title?.zh, mode: t.mode }));
    return { content: [{ type: "text", text: JSON.stringify({ ok: true, rooms, templates }, null, 2) }] };
  }

  if (name === "so_room_create") {
    let room = args.templateId
      ? store.createRoomFromTemplate(args.templateId, { title: args.title || undefined })
      : store.createRoom({ title: args.title || "新建讨论组", mode: args.mode || "debate" });
    if (args.smartSeat !== false && Array.isArray(room.members) && room.members.length) {
      const seated = evalStore.recommendSeating(room.members, orchStore, { mode: room.mode });
      room = store.updateRoomMeta(room.id, (r) => ({ ...r, members: seated }));
    } else if (Array.isArray(room.members) && room.members.length) {
      const assigned = autoAssignHeterogeneousModels(room.members, orchStore);
      room = store.updateRoomMeta(room.id, (r) => ({ ...r, members: assigned }));
    }
    return {
      content: [{
        type: "text",
        text: JSON.stringify({
          ok: true,
          roomId: room.id,
          title: room.title,
          mode: room.mode,
          members: (room.members || []).map((m) => ({
            id: m.memberId || m.id,
            name: m.displayName,
            slot: m.slot || "",
            model: m.modelBinding?.model || ""
          }))
        }, null, 2)
      }]
    };
  }

  if (name === "so_room_discuss") {
    let roomId = args.roomId;
    if (!roomId || !store.getRoom(roomId)) {
      const tpl = args.templateId || "tpl-debate";
      let room = store.createRoomFromTemplate(tpl, { title: String(args.topic || "专题讨论").slice(0, 28) });
      const seated = evalStore.recommendSeating(room.members, orchStore, { mode: room.mode });
      room = store.updateRoomMeta(room.id, (r) => ({ ...r, members: seated }));
      roomId = room.id;
    }
    const turnRes = await engine.runUserTurn(roomId, { content: String(args.topic || ""), mentions: args.mentions || [] });
    let summary = null;
    if (args.autoSummarize !== false) {
      try { summary = await engine.summarizeRoom(roomId); } catch {}
    }
    const room = store.getRoom(roomId);
    const mem = store.getRoomMemory(roomId);
    const compact = summary
      ? formatCompactSummary(room, summary, mem)
      : `[roomId=${roomId}] 已完成第 ${turnRes.round} 轮讨论（${(turnRes.speakers || []).length} 位成员发言），可调用 so_room_summary 获取纪要。`;
    return { content: [{ type: "text", text: compact }] };
  }

  if (name === "so_room_summary") {
    const room = store.getRoom(args.roomId);
    if (!room) return { content: [{ type: "text", text: JSON.stringify({ ok: false, error: `未找到房间：${args.roomId}` }) }], isError: true };
    let summaries = store.listSummaries(args.roomId);
    let latest = summaries[summaries.length - 1] || null;
    if (args.refresh === true || !latest) {
      latest = await engine.summarizeRoom(args.roomId);
    }
    const mem = store.getRoomMemory(args.roomId);
    return { content: [{ type: "text", text: formatCompactSummary(room, latest, mem) }] };
  }

  if (name === "so_room_say") {
    const room = store.getRoom(args.roomId);
    if (!room) return { content: [{ type: "text", text: JSON.stringify({ ok: false, error: `未找到房间：${args.roomId}` }) }], isError: true };

    const hostProf = typeof store.getHostProfile === "function" ? store.getHostProfile() : { name: "主脑 Gemini", avatar: "🧠", color: "#6366f1", personaId: "" };
    const pid = String(args.personaId || hostProf.personaId || "").trim();
    const pObj = pid ? store.getPersona(pid) : null;
    const senderName = String(args.senderName || (args.personaId && pObj ? (pObj.name?.zh || pObj.name?.en) : hostProf.name) || "主脑 Gemini").trim();
    const avatar = String(args.avatar || (args.personaId && pObj ? pObj.avatar : hostProf.avatar) || "🧠").trim();
    const color = String((args.personaId && pObj ? pObj.color : hostProf.color) || "#6366f1").trim();
    const personaName = pObj ? (pObj.name?.zh || pObj.name?.en || "") : "";

    let postedMsg = null;
    const bodyText = String(args.content || "").trim();
    if (bodyText) {
      postedMsg = store.appendMessage(room.id, {
        role: "assistant",
        senderType: "host",
        memberId: pid ? `host_${pid}` : "host_gemini",
        memberName: senderName,
        senderName,
        personaName,
        avatar,
        color,
        content: bodyText,
        mentions: Array.isArray(args.mentions) ? args.mentions : [],
        status: "ok",
        visibility: "public",
        round: room.state?.round || 1,
        model: "Antigravity Host",
        providerId: "main-session",
        createdAt: Date.now()
      });
      if (args.triggerReply === true) {
        try {
          await engine.runNextRound(room.id);
        } catch {}
      }
    }

    const lim = Math.max(1, Math.min(15, Number(args.limit) || 8));
    const recent = store.listMessages(room.id).slice(-lim).map((m) => {
      const who = m.senderName || m.memberName || (m.role === "user" ? "群主" : "成员");
      return `- [${who}]: ${String(m.content || "").replace(/\s+/g, " ").slice(0, 200)}`;
    });
    const outLines = [
      `[聊天室现场 | roomId=${room.id} | ${room.title} (${room.mode}) | 主脑当前身份=${avatar} ${senderName}]`,
      ...(postedMsg ? [`✅ 已以「${avatar} ${senderName}」身份发送消息 (${postedMsg.id})`] : []),
      `成员(${(room.members || []).length}): ${(room.members || []).map((m) => m.displayName || m.memberId).join("、")}`,
      `最近 ${recent.length} 条消息:`,
      ...recent
    ];
    const text = outLines.join("\n");
    return {
      content: [{
        type: "text",
        text: text.length > MAX_MAIN_SESSION_SUMMARY_CHARS ? text.slice(0, MAX_MAIN_SESSION_SUMMARY_CHARS - 12) + "\n…[truncated]" : text
      }]
    };
  }

  return { content: [{ type: "text", text: JSON.stringify({ ok: false, error: `unknown room tool: ${name}` }) }], isError: true };
}
