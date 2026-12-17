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

  return { content: [{ type: "text", text: JSON.stringify({ ok: false, error: `unknown room tool: ${name}` }) }], isError: true };
}
