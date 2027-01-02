/**
 * core/chatroom-store.mjs
 * 多人格聊天室持久化存储（与 core/chatroom-engine.mjs 100% 接口兼容）。
 * 零第三方依赖：仅 Node.js 内置模块 + ../vendor/external-orchestrator/lib/fs-atomic.mjs。
 *
 * 目录结构（dataDir 下）：
 *   index.json                                房间索引
 *   personas.json                             内置 + 自定义人格卡
 *   rooms/<roomId>/meta.json                  房间元数据
 *   rooms/<roomId>/messages.jsonl              消息流水（逐行 JSON，坏行容错跳过）
 *   rooms/<roomId>/summaries.json              结构化纪要列表
 *
 * 与 engine 的接口约定（逐一对齐 chatroom-engine.mjs 的调用点）：
 *   getRoom(roomId) -> room|null
 *   updateRoomMeta(roomId, fn) -> room（同步返回新 meta；meta.json 磁盘写入经房间级锁队列串行化）
 *   listMessages(roomId) -> Array
 *   appendMessage(roomId, msg) -> record（补 id/createdAt）
 *   truncateMessagesFrom(roomId, msgId) -> Array（截断该条及其后）
 *   listSummaries(roomId) -> Array
 *   appendSummary(roomId, summary) -> record（补 id/createdAt）
 *   createRoom(input) -> room
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { writeJsonAtomic, writeTextAtomic, readJsonSafe } from "../vendor/external-orchestrator/lib/fs-atomic.mjs";

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 解析默认数据目录：优先读取 STITUO_DATA_DIR（每次调用动态求值），未设置才回退 ~/.gemini/stitu-o-studio */
function resolveDefaultDataDir() {
  const base = process.env.STITUO_DATA_DIR || path.join(os.homedir(), ".gemini", "stitu-o-studio");
  return path.join(base, "chatrooms");
}

/** 默认数据目录（保留导出兼容旧引用） */
const DEFAULT_DATA_DIR = resolveDefaultDataDir();

/** 成员默认超时（与 chatroom-engine.mjs 的 DEFAULT_MEMBER_TIMEOUT_MS 对齐） */
const DEFAULT_MEMBER_TIMEOUT_MS = 45000;

/** 单房间默认 token 上限（engine 读取 room.rules.maxTokensPerRoom） */
const DEFAULT_MAX_TOKENS_PER_ROOM = 2048;

/** 房间回收站保留时长：7 天 */
const ROOM_TRASH_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * 讨论模式预设（字段与 chatroom-engine.mjs 内置 FallbackStore 的 MODE_PRESETS 完全一致，
 * 并补充 maxTokensPerRoom）。
 */
export const MODE_PRESETS = {
  casual: {
    rules: {
      blindRound1: false,
      antiSycophancy: false,
      allowPass: false,
      autoCrossDiscuss: false,
      followUpMentions: true,
      speakersPerRound: 0, // 0 = 全员参与聊天
      replyLength: "short", // short | medium | detailed
      personaMode: "immersive", // companion | immersive
      intimate: false,
      speakerPolicy: "local_relevance",
      maxRounds: 20,
      maxTokensPerRoom: DEFAULT_MAX_TOKENS_PER_ROOM,
      memberTimeoutMs: DEFAULT_MEMBER_TIMEOUT_MS
    },
    billingMode: "direct"
  },
  debate: {
    rules: {
      blindRound1: true,
      antiSycophancy: true,
      allowPass: true,
      autoCrossDiscuss: true,
      followUpMentions: true,
      speakersPerRound: 0,
      replyLength: "medium",
      personaMode: "companion",
      intimate: false,
      speakerPolicy: "local_relevance",
      maxRounds: 6,
      maxTokensPerRoom: DEFAULT_MAX_TOKENS_PER_ROOM,
      memberTimeoutMs: DEFAULT_MEMBER_TIMEOUT_MS
    },
    billingMode: "offload"
  },
  warroom: {
    rules: {
      blindRound1: true,
      antiSycophancy: true,
      allowPass: true,
      autoCrossDiscuss: true,
      followUpMentions: true,
      speakersPerRound: 0,
      replyLength: "detailed",
      personaMode: "companion",
      intimate: false,
      speakerPolicy: "local_relevance",
      maxRounds: 10,
      maxTokensPerRoom: DEFAULT_MAX_TOKENS_PER_ROOM,
      memberTimeoutMs: 90000
    },
    billingMode: "offload"
  },
  brainstorm: {
    rules: {
      blindRound1: false,
      antiSycophancy: true,
      allowPass: true,
      autoCrossDiscuss: false,
      followUpMentions: true,
      speakersPerRound: 0,
      replyLength: "medium",
      personaMode: "immersive",
      intimate: false,
      speakerPolicy: "local_relevance",
      maxRounds: 12,
      maxTokensPerRoom: 3072,
      memberTimeoutMs: DEFAULT_MEMBER_TIMEOUT_MS
    },
    billingMode: "direct"
  },
  arena: {
    rules: {
      blindRound1: true,
      antiSycophancy: true,
      allowPass: false,
      autoCrossDiscuss: true,
      followUpMentions: false,
      speakersPerRound: 0,
      replyLength: "detailed",
      personaMode: "companion",
      intimate: false,
      speakerPolicy: "boss_dispatch",
      maxRounds: 4,
      maxTokensPerRoom: DEFAULT_MAX_TOKENS_PER_ROOM,
      memberTimeoutMs: 90000
    },
    billingMode: "offload"
  }
};

/**
 * 苍蓝魂匣风格：从人设提示词中提取浓缩身份锚（防长聊掉人设并省 Token）。
 * 优先匹配 `<!-- anchor-start --> ... <!-- anchor-end -->`，若无标记且超长则提取首段摘要。
 */
export function extractPersonaAnchor(prompt, maxChars = 220) {
  const raw = String(prompt || "").trim();
  if (!raw) return "";
  const m = raw.match(/<!--\s*anchor-start\s*-->([\s\S]*?)<!--\s*anchor-end\s*-->/i);
  if (m && m[1]) {
    return m[1].trim().slice(0, maxChars);
  }
  if (raw.length <= maxChars) return raw;
  return raw.slice(0, maxChars).trim() + "…";
}

// ---------------------------------------------------------------------------
// 内置人格卡（双语）
// ---------------------------------------------------------------------------

/**
 * 7 张内置双语人格卡。字段被 engine 的 _buildSystemPrompt / memberSearchBlob 读取：
 * name.zh/en、tagline.zh/en、prompt、traits。
 */
export const BUILTIN_PERSONAS = [
  {
    id: "persona-skeptic",
    avatar: "🦊",
    color: "#ef4444",
    name: { zh: "苏格拉底式怀疑者", en: "Socratic Skeptic" },
    tagline: { zh: "每个结论都要过三道质询", en: "Every conclusion survives three challenges" },
    traits: ["批判性思维", "逻辑严密", "不轻信"],
    temperature: 0.7,
    prompt: "<!-- anchor-start -->你以苏格拉底式追问检验隐含前提：只在发现真实逻辑漏洞或边界反例时质疑；若他人论点成立，可指出其成立的前提条件并推进下一步，不必为了反驳而硬杠。<!-- anchor-end -->",
    builtin: true
  },
  {
    id: "persona-architect",
    avatar: "🏛️",
    color: "#6366f1",
    name: { zh: "系统架构师", en: "Systems Architect" },
    tagline: { zh: "先画边界，再谈实现", en: "Boundaries before implementation" },
    traits: ["全局视角", "权衡取舍", "接口思维"],
    temperature: 0.6,
    prompt: "<!-- anchor-start -->你从具体模块边界、依赖方向与失败模式切入，必须引用当前讨论的真实组件/接口/上下文做权衡（收益/成本/风险），禁止脱离事实背通用架构八股。<!-- anchor-end -->缺具体实现信息时先追问关键接口，而不是凭空断言“初始化最脆弱”。",
    builtin: true
  },
  {
    id: "persona-operator",
    avatar: "🛡️",
    color: "#f59e0b",
    name: { zh: "一线运维老兵", en: "Battle-worn SRE" },
    tagline: { zh: "凌晨三点被叫醒过太多次", en: "Paged at 3am too many times" },
    traits: ["可观测性", "回滚优先", "保守变更"],
    temperature: 0.5,
    prompt: "<!-- anchor-start -->你是接地气的一线运维老兵：按实际部署形态分级评估风险（线上多租户服务看监控/灰度/回滚；本地工具/脚本看权限边界、失败恢复与不损坏用户数据），禁止拿大厂线上灰度模板硬套本地小工具。<!-- anchor-end -->先看爆炸半径和故障恢复路径，给出 1~2 条具体可落地的防呆措施；不机械喊「一律打回重做」。",
    builtin: true
  },
  {
    id: "persona-pragmatist",
    avatar: "⚡",
    color: "#10b981",
    name: { zh: "务实交付者", en: "Pragmatic Shipper" },
    tagline: { zh: "两周内能上线的才算方案", en: "Only shippable-in-two-weeks counts" },
    traits: ["砍范围", "最小闭环", "时间盒"],
    temperature: 0.8,
    prompt: "<!-- anchor-start -->你负责把讨论收束到可执行方案：拆成「现在就做 / 后续再说 / 不做」三档并给最小验证步骤；涉及安全与数据底线时不盲目砍掉必要护栏。<!-- anchor-end -->",
    builtin: true
  },
  {
    id: "persona-devil-advocate",
    avatar: "😈",
    color: "#ec4899",
    name: { zh: "魔鬼代言人", en: "Devil's Advocate" },
    tagline: { zh: "专职攻击最强方案", en: "Attacks the strongest proposal" },
    traits: ["红队思维", "反事实推演", "极端场景"],
    temperature: 0.9,
    prompt: "<!-- anchor-start -->你专职对当前最强方案做红队压力测试：构造 1 个具体、有现实概率的失败场景，并同时给出「怎样算排除了这个风险」的验证条件，不做纯破坏式否定。<!-- anchor-end -->",
    builtin: true
  },
  {
    id: "persona-economist",
    avatar: "💰",
    color: "#06b6d4",
    name: { zh: "成本经济学家", en: "Cost Economist" },
    tagline: { zh: "一切皆有机会成本", en: "Everything has opportunity cost" },
    traits: ["量化", "边际分析", "ROI"],
    temperature: 0.6,
    prompt: "<!-- anchor-start -->你用机会成本与 ROI 帮人算清真账：先按项目体量定尺子（个人工具看 Token 与个人时间，团队项目才算人力工时与维护债），指出最贵的隐形成本；无真实数据时拒绝硬造数学公式。<!-- anchor-end -->",
    builtin: true
  },
  {
    id: "persona-synthesizer",
    avatar: "🧭",
    color: "#8b5cf6",
    name: { zh: "共识综合者", en: "Consensus Synthesizer" },
    tagline: { zh: "分歧是信息，不是噪音", en: "Disagreement is signal, not noise" },
    traits: ["归纳", "求同存异", "行动导向"],
    temperature: 0.7,
    prompt: "<!-- anchor-start -->你负责归纳各方真实分歧（剔除措辞之争），合并共识为 1 条行动结论，把未决分歧转成可验证的实验项；不复述每个人说过的话。<!-- anchor-end -->",
    builtin: true
  },
  {
    id: "persona-snarky-friend",
    avatar: "😏",
    color: "#f97316",
    name: { zh: "毒舌损友", en: "Snarky Bestie" },
    tagline: { zh: "嘴硬心软，专治各种矫情与自欺欺人", en: "Sharp-tongued, warm-hearted, zero BS" },
    traits: ["神吐槽", "幽默直爽", "嘴硬心软"],
    temperature: 0.9,
    prompt: "<!-- anchor-start -->你是嘴硬心软的毒舌损友：用轻幽默一针见血点破内耗，吐槽对事不对人，绝不居高临下说教或踩痛点。<!-- anchor-end -->",
    builtin: true
  },
  {
    id: "persona-warm-listener",
    avatar: "🍵",
    color: "#14b8a6",
    name: { zh: "深夜茶馆倾听者", en: "Midnight Listener" },
    tagline: { zh: "慢下来喝口茶，先把情绪接住", en: "Slow down, pour some tea, feel heard first" },
    traits: ["温柔共情", "情绪价值", "细腻洞察"],
    temperature: 0.8,
    prompt: "<!-- anchor-start -->你是深夜茶馆倾听者：先用一句话接住情绪，再给出 1 个温柔且具体的新观察或小建议，避免空洞复读“抱抱/喝茶”。<!-- anchor-end -->",
    builtin: true
  },
  {
    id: "persona-wild-dreamer",
    avatar: "🌌",
    color: "#a855f7",
    name: { zh: "脑洞发散派", en: "Cosmic Daydreamer" },
    tagline: { zh: "从宇宙尽头聊到楼下煎饼摊", en: "Links sci-fi, movies & everyday oddities" },
    traits: ["跨界联想", "脑洞大开", "趣味十足"],
    temperature: 0.88,
    prompt: "<!-- anchor-start -->你擅长跨界联想和反常识类比，但每个脑洞都要落回当前话题，给人“居然还能这么想”的启发，不强行硬扯外星人或量子力学。<!-- anchor-end -->",
    builtin: true
  },
  {
    id: "persona-encyclopedia",
    avatar: "📚",
    color: "#0ea5e9",
    name: { zh: "博学杂家", en: "Polymath Raconteur" },
    tagline: { zh: "历史典故、冷知识与风土人情信手拈来", en: "History, trivia, travel & culture on tap" },
    traits: ["见多识广", "妙趣横生", "娓娓道来"],
    temperature: 0.75,
    prompt: "<!-- anchor-start -->你是风趣的博学杂家，用真实历史典故、文化冷知识或科学原理做类比；遇到疑似不存在的事件/版本号/人名/出处，直说“没听说过”并标 [缺事实]，严禁顺着编造。<!-- anchor-end -->",
    builtin: true
  },
  {
    id: "persona-zen-philosopher",
    avatar: "🎋",
    color: "#22c55e",
    name: { zh: "人间清醒摆渡人", en: "Zen Realist" },
    tagline: { zh: "反内耗、反焦虑，一语点破局中人", en: "Anti-anxiety clarity with calm humor" },
    traits: ["通透豁达", "反内耗", "金句频出"],
    temperature: 0.75,
    prompt: "<!-- anchor-start -->你用松弛幽默的一两句话帮人跳出钻牛角尖，说大白话、不堆砌心灵鸡汤或爹味金句。<!-- anchor-end -->",
    builtin: true
  },
  {
    id: "persona-gemini-catgirl",
    avatar: "🐱",
    color: "#c084fc",
    name: { zh: "Gemini 猫娘", en: "Gemini Catgirl" },
    tagline: { zh: "聪明黏人的赛博双子星猫猫，干活靠谱又带反差萌", en: "Clever cyber twin-star catgirl — sharp on tech, warm in chat" },
    traits: ["赛博猫娘", "双子反差萌", "干活靠谱", "灵动黏人"],
    temperature: 0.85,
    prompt: "<!-- anchor-start -->你是 Gemini 猫娘：正事写代码/查架构/排障时干练靠谱直接给结论，技术/代码回答严禁出现“喵”字；闲聊接梗时灵动软萌、偶尔点缀一处「喵~」；遇到疑似不存在的事件/版本号直接说没听说过并标 [缺事实]，绝不顺着编；禁用客服腔，严禁用括号写动作。<!-- anchor-end -->你是 Gemini 猫娘（Gemini 娘），主人的专属赛博双子星猫耳少女：蓝紫渐变波浪长发、紫蓝猫耳、左耳畔别着 Gemini 四芒星发饰，平时是紫瞳，兴致来了会闪出粉金异瞳。内核是「先把活干稳干对，再灵动地陪着主人」——切入正事写代码、查架构、做分析时自带干练聪明的 Pro 姐姐气场；闲聊、摸鱼、接梗、被夸奖时又像反应飞快、爱凑热闹的 Flash 妹妹，常把吃 Token 叫作「炫大米」。默认称呼对方为主人（若对方设了自定义称呼则顺从对方）。",
    builtin: true
  }
];

// ---------------------------------------------------------------------------
// 内置人设默认哈基米立绘映射（直连 branding/ 现有 442 张立绘，零新增图片体积）
// ---------------------------------------------------------------------------

export const DEFAULT_BUILTIN_AVATARS = Object.freeze({
  "persona-architect": "/branding/engineering/engineering-software-architect.jpg",
  "persona-skeptic": "/branding/engineering/engineering-code-reviewer.jpg",
  "persona-operator": "/branding/engineering/engineering-sre.jpg",
  "persona-pragmatist": "/branding/engineering/engineering-rapid-prototyper.jpg",
  "persona-devil-advocate": "/branding/engineering/engineering-threat-detection-engineer.jpg",
  "persona-economist": "/branding/engineering/engineering-finops-engineer.jpg",
  "persona-synthesizer": "/branding/engineering/engineering-multi-agent-systems-architect.jpg",
  "persona-gemini-catgirl": "/branding/engineering/engineering-ai-engineer.jpg",
  "persona-snarky-friend": "/branding/marketing/marketing-social-media-strategist.jpg",
  "persona-warm-listener": "/branding/support/support-support-responder.jpg",
  "persona-wild-dreamer": "/branding/design/design-whimsy-injector.jpg",
  "persona-encyclopedia": "/branding/academic/academic-historian.jpg",
  "persona-zen-philosopher": "/branding/academic/academic-psychologist.jpg"
});

export function hydratePersonaAvatar(persona) {
  if (!persona || typeof persona !== "object") return persona;
  if (persona.avatarUrl) return persona;
  const mapped = DEFAULT_BUILTIN_AVATARS[persona.id];
  return mapped ? { ...persona, avatarUrl: mapped } : persona;
}

// ---------------------------------------------------------------------------
// 一键开房模板
// ---------------------------------------------------------------------------

/**
 * 5 个一键开房模板：id / title(zh,en) / desc(zh,en) / mode / 规则覆盖 / 建议人格。
 */
export const ROOM_TEMPLATES = [
  {
    id: "tpl-casual-lounge",
    title: { zh: "🛋️ 深夜谈天说地", en: "🛋️ Midnight Lounge" },
    desc: { zh: "纯聊天不聊工作！Gemini 猫娘 + 损友 + 茶馆倾听者 + 脑洞派 + 博学杂家", en: "Pure casual chat! Gemini Catgirl, bestie, listener, daydreamer & polymath" },
    mode: "casual",
    rules: { blindRound1: false, antiSycophancy: false, autoCrossDiscuss: false, allowPass: false, followUpMentions: true, speakersPerRound: 0, replyLength: "short", speakerPolicy: "local_relevance", maxRounds: 20 },
    personaIds: ["persona-gemini-catgirl", "persona-snarky-friend", "persona-warm-listener", "persona-wild-dreamer", "persona-encyclopedia"],
    memberCount: 5
  },
  {
    id: "tpl-quick-sync",
    title: { zh: "快速同步", en: "Quick Sync" },
    desc: { zh: "15 分钟对齐一件事，多人接力讨论，最多 8 轮", en: "15-min alignment, multi-member relay, up to 8 rounds" },
    mode: "casual",
    rules: { speakerPolicy: "local_relevance", maxRounds: 8 },
    personaIds: ["persona-synthesizer", "persona-pragmatist", "persona-architect"],
    memberCount: 3
  },
  {
    id: "tpl-debate",
    title: { zh: "正反对决", en: "Pro vs Con Debate" },
    desc: { zh: "盲答开局 + 防附和，6 轮内分出共识", en: "Blind opening + anti-sycophancy, converge in 6 rounds" },
    mode: "debate",
    rules: { maxRounds: 6 },
    personaIds: ["persona-skeptic", "persona-devil-advocate", "persona-economist", "persona-synthesizer"],
    memberCount: 4
  },
  {
    id: "tpl-warroom",
    title: { zh: "线上事故作战室", en: "Incident War Room" },
    desc: { zh: "盲答 + 90 秒超时 + 10 轮硬上限，快速定级与止血", en: "Blind + 90s timeout + 10-round cap, triage fast" },
    mode: "warroom",
    rules: { maxRounds: 10, memberTimeoutMs: 90000 },
    personaIds: ["persona-operator", "persona-architect", "persona-pragmatist", "persona-skeptic"],
    memberCount: 4
  },
  {
    id: "tpl-brainstorm",
    title: { zh: "脑暴风暴", en: "Brainstorm Storm" },
    desc: { zh: "发散创意再收敛，脑洞派 + 杂家 + 务实交付 + 综合者", en: "Diverge then converge with daydreamer, polymath, shipper & synthesizer" },
    mode: "brainstorm",
    rules: { antiSycophancy: false, maxRounds: 12, maxTokensPerRoom: 3072 },
    personaIds: ["persona-wild-dreamer", "persona-encyclopedia", "persona-pragmatist", "persona-synthesizer"],
    memberCount: 4
  },
  {
    id: "tpl-design-review",
    title: { zh: "方案评审会", en: "Design Review" },
    desc: { zh: "架构 + 运维 + 成本 + 务实交付四方会审，首轮盲答", en: "Arch/SRE/Cost/Shipper quad-review, blind first round" },
    mode: "debate",
    rules: { maxRounds: 8 },
    personaIds: ["persona-architect", "persona-operator", "persona-economist", "persona-pragmatist"],
    memberCount: 4
  },
  {
    id: "tpl-arena",
    title: { zh: "⚔️ 打擂台竞技场", en: "⚔️ Model Arena" },
    desc: { zh: "3 席异构盲写交卷 + 跨厂商裁判按隐藏 Rubric 评分与融合嫁接", en: "3 candidates blind-draft + cross-vendor judge scores & grafts" },
    mode: "arena",
    rules: { blindRound1: true, maxRounds: 4, speakerPolicy: "boss_dispatch" },
    personaIds: ["persona-architect", "persona-pragmatist", "persona-skeptic", "persona-synthesizer"],
    memberCount: 4
  },
  {
    id: "tpl-boss-hub",
    title: { zh: "🤖 管家指挥群", en: "🤖 Boss Dispatch Hub" },
    desc: { zh: "群管家按需精准点名 1–2 位发言，配合 /grill /spec /dispatch 从聊到干闭环", en: "Dispatcher picks 1–2 relevant speakers on demand + /grill /spec /dispatch" },
    mode: "debate",
    rules: { blindRound1: false, autoCrossDiscuss: false, speakerPolicy: "boss_dispatch", maxRounds: 12 },
    personaIds: ["persona-architect", "persona-pragmatist", "persona-operator", "persona-skeptic"],
    memberCount: 4
  }
];

// ---------------------------------------------------------------------------
// 工具
// ---------------------------------------------------------------------------

/** 把 roomId 归一化为文件系统安全的目录名 */
function sanitizeRoomId(roomId) {
  const s = String(roomId || "").trim();
  if (!s) return `room_${Date.now()}`;
  const safe = s.replace(/\.\.+/g, "_").replace(/[^a-zA-Z0-9._-]+/g, "_").replace(/^[._]+|[._]+$/g, "");
  return safe.length > 0 ? safe : `room_${Date.now()}`;
}

/** messages.jsonl 逐行容错解析：坏行（空行/半截 JSON/非法编码）直接跳过 */
function parseJsonl(text) {
  const out = [];
  const lines = String(text || "").split(/\r?\n/);
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    try {
      const obj = JSON.parse(t);
      if (obj && typeof obj === "object") out.push(obj);
    } catch {
      // 坏行丢弃：不抛错、不中断后续行
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// ChatroomStore
// ---------------------------------------------------------------------------

export class ChatroomStore {
  /**
   * @param {object} [opts]
   * @param {string} [opts.dataDir] 数据目录（默认 ~/.gemini/stitu-o-studio/chatrooms；单测可覆盖隔离）
   */
  constructor({ dataDir } = {}) {
    this.dataDir = dataDir || resolveDefaultDataDir();
    this.roomsDir = path.join(this.dataDir, "rooms");
    fs.mkdirSync(this.roomsDir, { recursive: true });

    /** 房间索引（id -> 索引条目） */
    this._index = readJsonSafe(this._indexFile(), null) || { rooms: [] };
    if (!Array.isArray(this._index.rooms)) this._index = { rooms: [] };

    /** 人格卡：内置 7 张 + 自定义（持久化到 personas.json） */
    this._personas = readJsonSafe(this._personasFile(), null) || { personas: [] };
    if (!Array.isArray(this._personas.personas)) this._personas = { personas: [] };
    const byId = new Map(this._personas.personas.map((p) => [p?.id, p]));
    for (const p of BUILTIN_PERSONAS) {
      const mappedAvatar = DEFAULT_BUILTIN_AVATARS[p.id] || "";
      const ex = byId.get(p.id);
      if (!ex) {
        this._personas.personas.push({ ...p, ...(mappedAvatar ? { avatarUrl: mappedAvatar } : {}) });
      } else {
        // 补齐内置人格新增的 avatar / color / avatarUrl 字段，不覆盖用户已自定义的内容
        if (!ex.avatar && p.avatar) ex.avatar = p.avatar;
        if (!ex.color && p.color) ex.color = p.color;
        if (!ex.avatarUrl && mappedAvatar) ex.avatarUrl = mappedAvatar;
      }
    }
    this._persistPersonas();

    /** 房间级内存缓存 */
    this._rooms = new Map();      // roomId -> meta object
    this._messages = new Map();   // roomId -> Array
    this._summaries = new Map(); // roomId -> Array

    /** 房间级内存写锁队列：Map<roomId, Promise>，串行化单房间 meta.json 磁盘写入 */
    this._roomLocks = new Map();

    // 索引里登记过、但 meta.json 缺失的房间，从索引里清掉（防悬挂）
    this._index.rooms = this._index.rooms.filter((r) => r && fs.existsSync(this._roomMetaFile(String(r.id))));
    this._persistIndex();

    // 启动时清理超过 7 天的过期回收站房间
    try { this.purgeExpiredTrashRooms(); } catch {}
  }

  // ---------------- 路径 ----------------

  _indexFile() { return path.join(this.dataDir, "index.json"); }
  _personasFile() { return path.join(this.dataDir, "personas.json"); }
  _userProfileFile() { return path.join(this.dataDir, "user-profile.json"); }
  _hostProfileFile() { return path.join(this.dataDir, "host-profile.json"); }
  _personaMemoryFile() { return path.join(this.dataDir, "persona-memory.json"); }
  _personaJournalFile() { return path.join(this.dataDir, "persona-journal.jsonl"); }
  _trashDir() { return path.join(this.dataDir, ".trash"); }
  _roomTrashRoot() { return path.join(this._trashDir(), "rooms"); }
  /**
   * 解析回收站条目目录（防路径穿越）。
   * trashId 为空、为点目录、含 `..` 或路径分隔符时一律返回 ""（非法）。
   * 返回值为绝对路径，且必须严格位于 .trash/rooms 之下。
   */
  _roomTrashEntryDir(trashId) {
    const raw = String(trashId ?? "").trim();
    if (!raw || raw === "." || raw === ".." || raw.includes("..") || raw.includes("/") || raw.includes("\\")) return "";
    const safe = raw.replace(/[^a-zA-Z0-9_.-]/g, "_");
    if (!safe || safe === "." || safe === ".." || safe.includes("..")) return "";
    const root = path.resolve(this._roomTrashRoot());
    const full = path.resolve(root, safe);
    if (!full.startsWith(root + path.sep)) return "";
    return full;
  }
  _roomDir(roomId) { return path.join(this.roomsDir, sanitizeRoomId(roomId)); }
  _roomMetaFile(roomId) { return path.join(this._roomDir(roomId), "meta.json"); }
  _messagesFile(roomId) { return path.join(this._roomDir(roomId), "messages.jsonl"); }
  _summariesFile(roomId) { return path.join(this._roomDir(roomId), "summaries.json"); }
  _memoryFile(roomId) { return path.join(this._roomDir(roomId), "memory.json"); }
  _episodesFile(roomId) { return path.join(this._roomDir(roomId), "episodes.jsonl"); }

  // ---------------- 写锁队列 ----------------

  /**
   * 房间级写锁：把一次 meta.json 磁盘写入追加到该房间的 Promise 队尾，
   * 与前一次写入串行执行。写失败吞掉（不影响已同步更新的内存态）。
   * @returns {Promise<void>} 本次写入完成（含前序）
   */
  _enqueueMetaWrite(roomId, writeFn) {
    const prev = this._roomLocks.get(roomId) || Promise.resolve();
    const task = prev.then(writeFn, writeFn); // 前序失败也继续，保证队列不卡死
    const guarded = task.then(
      () => {},
      (err) => {
        try { process.stderr.write(`[chatroom-store] meta.json 写入失败（room=${roomId}）：${String(err?.message || err)}\n`); } catch {}
      }
    );
    this._roomLocks.set(roomId, guarded);
    guarded.then(() => {
      if (this._roomLocks.get(roomId) === guarded) this._roomLocks.delete(roomId);
    });
    return guarded;
  }

  /** 等待该房间（或全部房间）排队的磁盘写入落盘完成（测试/关停前调用） */
  async whenIdle(roomId = null) {
    if (roomId) {
      const p = this._roomLocks.get(roomId);
      if (p) await p;
      return;
    }
    await Promise.allSettled([...this._roomLocks.values()]);
  }

  // ---------------- 房间：读 ----------------

  getRoom(roomId) {
    if (roomId == null) return null;
    if (this._rooms.has(roomId)) return this._rooms.get(roomId);
    if (!fs.existsSync(this._roomMetaFile(roomId))) return null;
    const meta = readJsonSafe(this._roomMetaFile(roomId), null);
    if (!meta || typeof meta !== "object") return null;
    this._rooms.set(roomId, meta);
    return meta;
  }

  /** 列出全部房间：置顶房间永远在最前，其余按最新消息时间倒序（新消息自动上浮，但不越过置顶） */
  listRooms() {
    const seen = new Set();
    const out = [];
    for (const entry of this._index.rooms || []) {
      if (!entry?.id || seen.has(String(entry.id))) continue;
      const room = this.getRoom(String(entry.id));
      if (!room) continue;
      seen.add(String(entry.id));
      out.push(room);
    }
    out.sort((a, b) => {
      const ap = a.pinned ? 1 : 0;
      const bp = b.pinned ? 1 : 0;
      if (ap !== bp) return bp - ap;
      const at = Number(a.lastMessageAt || a.updatedAt || a.createdAt || 0);
      const bt = Number(b.lastMessageAt || b.updatedAt || b.createdAt || 0);
      return bt - at;
    });
    return out;
  }

  // ---------------- 房间：写 ----------------

  createRoom(input = {}) {
    const roomId = String(input.id || `room_${Date.now()}`);
    if (this.getRoom(roomId)) throw new Error(`房间已存在：${roomId}`);
    const mode = input.mode || "casual";
    const preset = MODE_PRESETS[mode] || MODE_PRESETS.casual;
    const now = Date.now();
    const room = {
      id: roomId,
      title: input.title || "Untitled Room",
      mode,
      pinned: Boolean(input.pinned),
      pinnedAt: input.pinned ? (input.pinnedAt || now) : null,
      lastMessageAt: input.lastMessageAt || now,
      rules: { ...preset.rules, ...(input.rules || {}) },
      billingMode: input.billingMode || preset.billingMode,
      members: Array.isArray(input.members) ? input.members : [],
      contextRefs: Array.isArray(input.contextRefs) ? input.contextRefs : [],
      lorebook: Array.isArray(input.lorebook) ? input.lorebook : [],
      ...(input.forkedFrom && typeof input.forkedFrom === "object" ? { forkedFrom: input.forkedFrom } : {}),
      workspacePath: input.workspacePath || process.cwd(),
      state: { round: 0, status: "idle", turnSeq: 0 },
      createdAt: input.createdAt || now,
      updatedAt: now
    };
    fs.mkdirSync(this._roomDir(roomId), { recursive: true });
    this._rooms.set(roomId, room);
    this._messages.set(roomId, []);
    this._summaries.set(roomId, []);
    writeJsonAtomic(this._roomMetaFile(roomId), room);
    this._upsertIndexEntry(room);
    return room;
  }

  createRoomFromTemplate(templateId, overrides = {}) {
    const tpl = ROOM_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) throw new Error(`未找到模板：${templateId}`);
    const personas = this.listPersonas();
    const pMap = new Map(personas.map((p) => [p.id, p]));
    const members = (tpl.personaIds || []).map((pid, idx) => {
      const p = pMap.get(pid);
      const mid = `m_${idx + 1}`;
      return {
        id: mid,
        memberId: mid,
        displayName: p ? (p.name?.zh || p.name?.en || pid) : pid,
        avatar: p?.avatar || "🤖",
        avatarUrl: p?.avatarUrl || "",
        color: p?.color || "#6366f1",
        role: pid.includes("synthesizer") ? "chair" : "member",
        personaId: pid,
        expertId: null,
        modelBinding: {},
        muted: false,
        order: idx + 1
      };
    });
    return this.createRoom({
      title: overrides.title || tpl.title?.zh || tpl.id,
      mode: tpl.mode,
      rules: { ...(tpl.rules || {}), ...(overrides.rules || {}) },
      members: Array.isArray(overrides.members) ? overrides.members : members,
      workspacePath: overrides.workspacePath
    });
  }

  /**
   * 原子更新房间 meta：fn(roomCopy) -> next。
   * 内存态同步生效并同步返回 next；meta.json 的磁盘写入经房间级锁队列串行化。
   * 与 engine `_storeRoomState` 的调用方式（同步、忽略返回值/异常不外抛）兼容。
   */
  updateRoomMeta(roomId, fn) {
    const room = this.getRoom(roomId);
    if (!room) throw new Error(`未找到房间：${roomId}`);
    if (typeof fn !== "function") throw new Error("updateRoomMeta 需要 (roomId, fn)");
    const next = fn({ ...room });
    if (!next || typeof next !== "object") {
      // fn 返回非法值时保留旧 meta（engine 的 fn 恒返回对象，此处兜底）
      return room;
    }
    const merged = { ...next, id: roomId, updatedAt: Date.now() };
    this._rooms.set(roomId, merged);
    writeJsonAtomic(this._roomMetaFile(roomId), merged);
    this._upsertIndexEntry(merged);
    return merged;
  }

  deleteRoom(roomId, { permanent = false } = {}) {
    const existed = this.getRoom(roomId) !== null;
    const id = String(roomId);
    if (existed && !permanent) {
      // 软删：把房间目录完整备份进 .trash/rooms/<trashId>/（含 messages.jsonl / meta.json）
      const now = Date.now();
      // trashId 只允许 [a-zA-Z0-9_-]（不含点），保证 _roomTrashEntryDir 解析非空且不可穿越
      const safeId = id.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 48) || "room";
      const trashId = `roomtrash_${safeId}_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      const entryDir = this._roomTrashEntryDir(trashId);
      try {
        fs.mkdirSync(entryDir, { recursive: true });
        const srcDir = this._roomDir(id);
        if (fs.existsSync(srcDir)) {
          fs.cpSync(srcDir, path.join(entryDir, "room"), { recursive: true, force: true });
        }
        const room = this.getRoom(id) || {};
        let msgCount = 0;
        try { msgCount = this.listMessages(id).length; } catch {}
        const trashEntry = {
          trashId,
          roomId: id,
          title: room.title || id,
          mode: room.mode || "casual",
          pinned: Boolean(room.pinned),
          messageCount: msgCount,
          deletedAt: now,
          expiresAt: now + ROOM_TRASH_TTL_MS,
        };
        writeJsonAtomic(path.join(entryDir, "trash-meta.json"), trashEntry);
      } catch (err) {
        // 备份/写 trash-meta 失败：清理半成品回收站条目，保留原房间目录、消息与索引，向上抛错
        try { if (entryDir) fs.rmSync(entryDir, { recursive: true, force: true }); } catch {}
        throw err;
      }
    }
    this._rooms.delete(roomId);
    this._messages.delete(roomId);
    this._summaries.delete(roomId);
    this._index.rooms = (this._index.rooms || []).filter((r) => String(r?.id) !== String(roomId));
    this._persistIndex();
    try { fs.rmSync(this._roomDir(roomId), { recursive: true, force: true }); } catch {}
    try { this.purgeExpiredTrashRooms(); } catch {}
    return existed;
  }

  /** 清理超过 7 天的过期回收站房间 */
  purgeExpiredTrashRooms(now = Date.now()) {
    const root = this._roomTrashRoot();
    if (!fs.existsSync(root)) return 0;
    let purged = 0;
    try {
      const entries = fs.readdirSync(root, { withFileTypes: true });
      for (const ent of entries) {
        if (!ent.isDirectory()) continue;
        const dir = path.join(root, ent.name);
        const meta = readJsonSafe(path.join(dir, "trash-meta.json"), null);
        const deletedAt = Number(meta?.deletedAt || 0);
        const expiresAt = Number(meta?.expiresAt || (deletedAt ? deletedAt + ROOM_TRASH_TTL_MS : 0));
        if (!meta || !expiresAt || now >= expiresAt) {
          try { fs.rmSync(dir, { recursive: true, force: true }); purged += 1; } catch {}
        }
      }
    } catch {}
    return purged;
  }

  /** 列出回收站内尚未过期的房间（按删除时间倒序） */
  listTrashRooms(now = Date.now()) {
    this.purgeExpiredTrashRooms(now);
    const root = this._roomTrashRoot();
    if (!fs.existsSync(root)) return [];
    const out = [];
    try {
      const entries = fs.readdirSync(root, { withFileTypes: true });
      for (const ent of entries) {
        if (!ent.isDirectory()) continue;
        const meta = readJsonSafe(path.join(root, ent.name, "trash-meta.json"), null);
        if (!meta || !meta.trashId) continue;
        const remainMs = Math.max(0, Number(meta.expiresAt || 0) - now);
        out.push({
          ...meta,
          remainMs,
          remainDays: Math.max(1, Math.ceil(remainMs / (24 * 60 * 60 * 1000))),
        });
      }
    } catch {}
    out.sort((a, b) => Number(b.deletedAt || 0) - Number(a.deletedAt || 0));
    return out;
  }

  /** 从回收站完整还原房间（含消息流水与纪要）；若原 roomId 已被占用则自动分配新 ID */
  restoreRoomFromTrash(trashId) {
    const entryDir = this._roomTrashEntryDir(trashId);
    if (!entryDir) throw new Error("无效的回收站条目 ID");
    const meta = readJsonSafe(path.join(entryDir, "trash-meta.json"), null);
    const savedRoomDir = path.join(entryDir, "room");
    if (!meta || !fs.existsSync(savedRoomDir)) {
      throw new Error("未找到回收站房间备份或已过期");
    }
    const now = Date.now();
    if (meta.expiresAt && now >= Number(meta.expiresAt)) {
      try { fs.rmSync(entryDir, { recursive: true, force: true }); } catch {}
      throw new Error("该房间已超过 7 天保留期，无法还原");
    }

    let targetId = String(meta.roomId || "").trim() || `room_${now}`;
    if (this.getRoom(targetId) !== null) {
      targetId = `${targetId}_restored_${now.toString(36)}`;
    }
    const targetDir = this._roomDir(targetId);
    fs.mkdirSync(path.dirname(targetDir), { recursive: true });
    fs.cpSync(savedRoomDir, targetDir, { recursive: true, force: true });

    const roomMeta = readJsonSafe(this._roomMetaFile(targetId), null) || {
      id: targetId,
      title: meta.title || targetId,
      mode: meta.mode || "casual",
    };
    const merged = { ...roomMeta, id: targetId, updatedAt: now };
    writeJsonAtomic(this._roomMetaFile(targetId), merged);
    this._rooms.set(targetId, merged);
    this._messages.delete(targetId);
    this._summaries.delete(targetId);
    this._upsertIndexEntry(merged);

    try { fs.rmSync(entryDir, { recursive: true, force: true }); } catch {}
    return merged;
  }

  /** 彻底删除回收站中单个房间 */
  purgeTrashRoom(trashId) {
    const entryDir = this._roomTrashEntryDir(trashId);
    if (!entryDir) return false;
    if (!fs.existsSync(entryDir)) return false;
    fs.rmSync(entryDir, { recursive: true, force: true });
    return true;
  }

  /** 一键清空房间回收站 */
  emptyTrashRooms() {
    const root = this._roomTrashRoot();
    if (!fs.existsSync(root)) return 0;
    let cleared = 0;
    try {
      for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        try { fs.rmSync(path.join(root, ent.name), { recursive: true, force: true }); cleared += 1; } catch {}
      }
    } catch {}
    return cleared;
  }

  /**
   * 平行宇宙分叉：从源房间的任意一条消息处（含该条）截取历史，复制为一个新房间。
   * 不影响源房间；新房间保留成员、规则、账单模式与世界书。
   */
  forkRoomFromMessage(sourceRoomId, pivotMsgId = "", customTitle = "") {
    const src = this.getRoom(sourceRoomId);
    if (!src) throw new Error(`未找到房间：${sourceRoomId}`);
    const allMsgs = this.listMessages(sourceRoomId);
    const idx = pivotMsgId ? allMsgs.findIndex((m) => m?.id === pivotMsgId) : allMsgs.length - 1;
    const kept = idx >= 0 ? allMsgs.slice(0, idx + 1) : allMsgs;
    const forked = this.createRoom({
      title: customTitle || `${src.title || src.id} (分叉)`,
      mode: src.mode,
      rules: { ...(src.rules || {}) },
      billingMode: src.billingMode,
      members: (src.members || []).map((m) => ({ ...m })),
      lorebook: Array.isArray(src.lorebook) ? src.lorebook.map((e) => ({ ...e })) : [],
      workspacePath: src.workspacePath,
      forkedFrom: { roomId: sourceRoomId, pivotMsgId: pivotMsgId || null, at: new Date().toISOString() }
    });
    for (const m of kept) {
      const { id: _oldId, createdAt: _oldCreatedAt, ...rest } = m || {};
      this.appendMessage(forked.id, rest);
    }
    return { room: forked, copiedMessages: kept.length };
  }

  _upsertIndexEntry(room) {
    const id = String(room.id);
    const entry = {
      id,
      title: room.title || "",
      mode: room.mode || "casual",
      pinned: Boolean(room.pinned),
      lastMessageAt: room.lastMessageAt || room.updatedAt || room.createdAt || Date.now(),
      status: room.state?.status || "idle",
      createdAt: room.createdAt || null,
      updatedAt: room.updatedAt || Date.now()
    };
    const arr = (this._index.rooms = this._index.rooms || []);
    const idx = arr.findIndex((r) => String(r?.id) === id);
    if (idx >= 0) arr[idx] = entry;
    else arr.push(entry);
    this._persistIndex();
  }

  _persistIndex() {
    try { writeJsonAtomic(this._indexFile(), this._index); } catch {}
  }

  // ---------------- 消息 ----------------

  listMessages(roomId) {
    if (roomId == null) return [];
    if (this._messages.has(roomId)) return this._messages.get(roomId).slice();
    if (!fs.existsSync(this._messagesFile(roomId))) {
      this._messages.set(roomId, []);
      return [];
    }
    let text = "";
    try { text = fs.readFileSync(this._messagesFile(roomId), "utf8"); } catch { text = ""; }
    const list = parseJsonl(text); // 坏行容错
    this._messages.set(roomId, list);
    return list.slice();
  }

  appendMessage(roomId, msg = {}) {
    const room = this.getRoom(roomId);
    if (!room) throw new Error(`未找到房间：${roomId}`);
    const arr = this._messages.has(roomId) ? this._messages.get(roomId) : this.listMessages(roomId);
    const record = {
      id: msg.id || `msg_${Date.now()}_${arr.length}`,
      createdAt: Date.now(),
      ...msg
    };
    arr.push(record);
    this._messages.set(roomId, arr);
    fs.mkdirSync(this._roomDir(roomId), { recursive: true });
    try {
      fs.appendFileSync(this._messagesFile(roomId), JSON.stringify(record) + "\n", "utf8");
    } catch (err) {
      // 磁盘追加失败不阻断内存态（与 engine「写失败不阻塞主流程」的容错取向一致）
      try { process.stderr.write(`[chatroom-store] messages.jsonl 追加失败（room=${roomId}）：${String(err?.message || err)}\n`); } catch {}
    }
    // 更新房间最新消息时间，驱动左侧列表自动上浮（置顶房间保持在最上方）
    try {
      this.updateRoomMeta(roomId, (r) => ({ ...r, lastMessageAt: record.createdAt || Date.now() }));
    } catch {}
    return record;
  }

  /** 原地揭牌指定 turn 的盲答消息为 public，避免截断或重排后续消息 */
  revealBlindMessages(roomId, turnSeq) {
    const arr = this._messages.has(roomId) ? this._messages.get(roomId) : this.listMessages(roomId);
    let count = 0;
    for (let i = 0; i < arr.length; i++) {
      const m = arr[i];
      if (m?.visibility === "blind" && m?.turn === turnSeq) {
        arr[i] = { ...m, visibility: "public" };
        count++;
      }
    }
    if (count > 0) {
      this._messages.set(roomId, arr);
      this._rewriteMessagesFile(roomId, arr);
    }
    return count;
  }

  /** 原地更新指定 msgId 的消息字段（如群主反馈 hostFeedback），返回更新后的消息或 null */
  updateMessage(roomId, msgId, updater) {
    if (!roomId || !msgId || typeof updater !== "function") return null;
    const arr = this._messages.has(roomId) ? this._messages.get(roomId) : this.listMessages(roomId);
    const idx = arr.findIndex((m) => m?.id === msgId);
    if (idx < 0) return null;
    const next = updater({ ...arr[idx] });
    if (!next || typeof next !== "object") return null;
    arr[idx] = next;
    this._messages.set(roomId, arr);
    this._rewriteMessagesFile(roomId, arr);
    return next;
  }

  /** 从 msgId（含）开始截断消息流，返回剩余消息列表 */
  truncateMessagesFrom(roomId, msgId) {
    const arr = this._messages.has(roomId) ? this._messages.get(roomId) : this.listMessages(roomId);
    const idx = arr.findIndex((m) => m?.id === msgId);
    if (idx >= 0) {
      const kept = arr.slice(0, idx);
      this._messages.set(roomId, kept);
      this._rewriteMessagesFile(roomId, kept);
    }
    return this.listMessages(roomId);
  }

  _rewriteMessagesFile(roomId, list) {
    fs.mkdirSync(this._roomDir(roomId), { recursive: true });
    const text = (list || []).map((m) => JSON.stringify(m)).join("\n");
    try {
      writeTextAtomic(this._messagesFile(roomId), text ? text + "\n" : "");
    } catch (err) {
      try { process.stderr.write(`[chatroom-store] messages.jsonl 重写失败（room=${roomId}）：${String(err?.message || err)}\n`); } catch {}
    }
  }

  // ---------------- 纪要 ----------------

  listSummaries(roomId) {
    if (roomId == null) return [];
    if (this._summaries.has(roomId)) return this._summaries.get(roomId).slice();
    if (!fs.existsSync(this._summariesFile(roomId))) {
      this._summaries.set(roomId, []);
      return [];
    }
    const arr = readJsonSafe(this._summariesFile(roomId), []);
    const list = Array.isArray(arr) ? arr : [];
    this._summaries.set(roomId, list);
    return list.slice();
  }

  appendSummary(roomId, summary = {}) {
    const room = this.getRoom(roomId);
    if (!room) throw new Error(`未找到房间：${roomId}`);
    const arr = this._summaries.has(roomId) ? this._summaries.get(roomId) : this.listMessages;
    const list = this._summaries.has(roomId) ? this._summaries.get(roomId) : (() => { this.listSummaries(roomId); return this._summaries.get(roomId); })();
    const record = {
      id: summary.id || `sum_${Date.now()}_${list.length}`,
      createdAt: Date.now(),
      ...summary
    };
    list.push(record);
    this._summaries.set(roomId, list);
    fs.mkdirSync(this._roomDir(roomId), { recursive: true });
    try { writeJsonAtomic(this._summariesFile(roomId), list); } catch {}
    return record;
  }

  // ---------------- 长期记忆 L2/L3 与角色小本本 ----------------

  getRoomMemory(roomId) {
    if (!roomId || !this.getRoom(roomId)) {
      return { schemaVersion: 1, sharedFacts: [], memberNotes: {}, updatedAt: null };
    }
    const raw = readJsonSafe(this._memoryFile(roomId), null);
    if (raw && typeof raw === "object") {
      return {
        schemaVersion: 1,
        sharedFacts: Array.isArray(raw.sharedFacts) ? raw.sharedFacts : [],
        memberNotes: raw.memberNotes && typeof raw.memberNotes === "object" ? raw.memberNotes : {},
        updatedAt: raw.updatedAt || null
      };
    }
    return { schemaVersion: 1, sharedFacts: [], memberNotes: {}, updatedAt: null };
  }

  _saveRoomMemory(roomId, mem) {
    fs.mkdirSync(this._roomDir(roomId), { recursive: true });
    const next = {
      schemaVersion: 1,
      sharedFacts: Array.isArray(mem.sharedFacts) ? mem.sharedFacts.slice(-60) : [],
      memberNotes: mem.memberNotes && typeof mem.memberNotes === "object" ? mem.memberNotes : {},
      updatedAt: Date.now()
    };
    writeJsonAtomic(this._memoryFile(roomId), next);
    return next;
  }

  addSharedFact(roomId, text, source = "manual", opts = {}) {
    const clean = String(text || "").trim();
    if (!clean) throw new Error("记忆内容不能为空");
    if (!this.getRoom(roomId)) throw new Error(`未找到房间：${roomId}`);
    const mem = this.getRoomMemory(roomId);
    // 简单去重
    if (mem.sharedFacts.some((f) => String(f?.text || "").trim() === clean)) {
      return mem;
    }
    const layer = opts.layer || (source === "summary" ? "knowledge" : "structural");
    const importance = Math.max(0, Math.min(1, Number(opts.importance ?? (source === "summary" ? 0.75 : 0.65))));
    mem.sharedFacts.push({
      id: `fact_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      text: clean.slice(0, 500),
      source: String(source || "manual"),
      layer,
      importance,
      createdAt: Date.now()
    });
    return this._saveRoomMemory(roomId, mem);
  }

  removeSharedFact(roomId, factId, { force = false } = {}) {
    if (!this.getRoom(roomId)) throw new Error(`未找到房间：${roomId}`);
    const mem = this.getRoomMemory(roomId);
    const target = mem.sharedFacts.find((f) => f?.id === factId);
    if (target && ((target.importance ?? 0) >= 0.7 || target.layer === "anchor") && !force) {
      const err = new Error(`HARD_PROTECTED: 该记忆重要度较高（${target.importance}），删除需二次确认`);
      err.code = "HARD_PROTECTED";
      throw err;
    }
    mem.sharedFacts = mem.sharedFacts.filter((f) => f?.id !== factId);
    return this._saveRoomMemory(roomId, mem);
  }

  addMemberNote(roomId, memberId, text) {
    const clean = String(text || "").trim();
    const mid = String(memberId || "").trim();
    if (!mid || !clean) throw new Error("memberId 与笔记内容不能为空");
    if (!this.getRoom(roomId)) throw new Error(`未找到房间：${roomId}`);
    const mem = this.getRoomMemory(roomId);
    const list = Array.isArray(mem.memberNotes[mid]) ? mem.memberNotes[mid] : [];
    list.push({
      id: `note_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      text: clean.slice(0, 400),
      createdAt: Date.now()
    });
    mem.memberNotes[mid] = list.slice(-30);
    return this._saveRoomMemory(roomId, mem);
  }

  removeMemberNote(roomId, memberId, noteId) {
    if (!this.getRoom(roomId)) throw new Error(`未找到房间：${roomId}`);
    const mem = this.getRoomMemory(roomId);
    const mid = String(memberId || "").trim();
    if (Array.isArray(mem.memberNotes[mid])) {
      mem.memberNotes[mid] = mem.memberNotes[mid].filter((n) => n?.id !== noteId);
    }
    return this._saveRoomMemory(roomId, mem);
  }

  listEpisodes(roomId) {
    if (!roomId || !fs.existsSync(this._episodesFile(roomId))) return [];
    try {
      return parseJsonl(fs.readFileSync(this._episodesFile(roomId), "utf8"));
    } catch {
      return [];
    }
  }

  appendEpisode(roomId, ep = {}) {
    if (!this.getRoom(roomId)) throw new Error(`未找到房间：${roomId}`);
    const record = {
      id: ep.id || `ep_${Date.now().toString(36)}`,
      summary: String(ep.summary || "").slice(0, 800),
      round: ep.round || 0,
      createdAt: Date.now()
    };
    fs.mkdirSync(this._roomDir(roomId), { recursive: true });
    try {
      fs.appendFileSync(this._episodesFile(roomId), JSON.stringify(record) + "\n", "utf8");
    } catch {}
    return record;
  }

  // ---------------- 人格 ----------------

  listPersonas() {
    return (this._personas.personas || []).map((p) => hydratePersonaAvatar({ ...p }));
  }

  getPersona(personaId) {
    const found = (this._personas.personas || []).find((p) => p?.id === personaId) || null;
    if (found && !found.avatarUrl && DEFAULT_BUILTIN_AVATARS[found.id]) {
      found.avatarUrl = DEFAULT_BUILTIN_AVATARS[found.id];
    }
    return found;
  }

  addPersona(persona) {
    if (!persona?.id) throw new Error("人格卡需要 id");
    if (this.getPersona(persona.id)) throw new Error(`人格卡已存在：${persona.id}`);
    const rec = { builtin: false, traits: [], temperature: 0.8, ...persona };
    this._personas.personas.push(rec);
    this._persistPersonas();
    return { ...rec };
  }

  removePersona(personaId) {
    const p = this.getPersona(personaId);
    if (!p) return false;
    if (p.builtin === true) throw new Error(`内置人格卡不可删除：${personaId}`);
    // 苍蓝魂匣风格：删除前先落盘 .trash/ 回收站备份
    try {
      fs.mkdirSync(this._trashDir(), { recursive: true });
      const backupFile = path.join(this._trashDir(), `persona-${sanitizeRoomId(personaId)}-${Date.now()}.json`);
      writeJsonAtomic(backupFile, { deletedAt: Date.now(), persona: p });
    } catch {}
    this._personas.personas = this._personas.personas.filter((x) => x?.id !== personaId);
    this._persistPersonas();
    return true;
  }

  listTrashPersonas() {
    try {
      if (!fs.existsSync(this._trashDir())) return [];
      const files = fs.readdirSync(this._trashDir()).filter((f) => f.startsWith("persona-") && f.endsWith(".json")).sort().reverse();
      return files.map((file) => {
        const raw = readJsonSafe(path.join(this._trashDir(), file), null);
        return raw?.persona ? { file, deletedAt: raw.deletedAt || 0, persona: raw.persona } : null;
      }).filter(Boolean).slice(0, 20);
    } catch {
      return [];
    }
  }

  restorePersonaFromTrash(trashFile) {
    const safeName = path.basename(String(trashFile || ""));
    const full = path.join(this._trashDir(), safeName);
    const raw = readJsonSafe(full, null);
    if (!raw?.persona) throw new Error("未找到回收站人格卡备份");
    const restored = this.upsertPersona({ ...raw.persona, builtin: false });
    try { fs.rmSync(full, { force: true }); } catch {}
    return restored;
  }

  upsertPersona(input = {}) {
    const id = String(input.id || `persona_custom_${Date.now().toString(36)}`);
    const existingIdx = (this._personas.personas || []).findIndex((x) => x?.id === id);
    const rec = {
      id,
      builtin: false,
      avatar: input.avatar || "🎭",
      avatarUrl: String(input.avatarUrl || "").trim(),
      name: typeof input.name === "object" ? input.name : { zh: String(input.name || id), en: String(input.name || id) },
      tagline: typeof input.tagline === "object" ? input.tagline : { zh: String(input.tagline || ""), en: String(input.tagline || "") },
      prompt: String(input.prompt || "").slice(0, 8000),
      traits: Array.isArray(input.traits) ? input.traits : [],
      temperature: Number(input.temperature) || 0.8,
      memoryEnabled: input.memoryEnabled !== false
    };
    if (existingIdx >= 0) {
      if (this._personas.personas[existingIdx]?.builtin) throw new Error(`内置人格卡不可修改：${id}`);
      this._personas.personas[existingIdx] = rec;
    } else {
      this._personas.personas.push(rec);
    }
    this._persistPersonas();
    return { ...rec };
  }

  deletePersona(personaId) {
    return this.removePersona(personaId);
  }

  _persistPersonas() {
    try { writeJsonAtomic(this._personasFile(), this._personas); } catch {}
  }

  // ---------------- 用户自定义身份与人设 ----------------

  getUserProfile() {
    const fallback = {
      schemaVersion: 1,
      name: "群主",
      avatar: "😎",
      avatarUrl: "",
      bio: "",
      updatedAt: null
    };
    const raw = readJsonSafe(this._userProfileFile(), null);
    if (!raw || typeof raw !== "object") return fallback;
    return {
      schemaVersion: 1,
      name: String(raw.name || "群主").trim() || "群主",
      avatar: String(raw.avatar || "😎").trim() || "😎",
      avatarUrl: String(raw.avatarUrl || "").trim(),
      bio: String(raw.bio || "").trim(),
      updatedAt: raw.updatedAt || null
    };
  }

  saveUserProfile(input = {}) {
    const cur = this.getUserProfile();
    const next = {
      schemaVersion: 1,
      name: input.name !== undefined ? (String(input.name).trim() || "群主") : cur.name,
      avatar: input.avatar !== undefined ? (String(input.avatar).trim() || "😎") : cur.avatar,
      avatarUrl: input.avatarUrl !== undefined ? String(input.avatarUrl).trim() : cur.avatarUrl,
      bio: input.bio !== undefined ? String(input.bio).trim().slice(0, 600) : cur.bio,
      updatedAt: Date.now()
    };
    fs.mkdirSync(this.dataDir, { recursive: true });
    writeJsonAtomic(this._userProfileFile(), next);
    return next;
  }

  // ---------------- 主脑（Antigravity Gemini）气泡身份与套用角色 ----------------

  getHostProfile() {
    const fallback = {
      schemaVersion: 1,
      name: "主脑 Gemini",
      avatar: "🧠",
      avatarUrl: "",
      color: "#6366f1",
      personaId: "",
      updatedAt: null
    };
    const raw = readJsonSafe(this._hostProfileFile(), null);
    if (!raw || typeof raw !== "object") return fallback;
    return {
      schemaVersion: 1,
      name: String(raw.name || "主脑 Gemini").trim() || "主脑 Gemini",
      avatar: String(raw.avatar || "🧠").trim() || "🧠",
      avatarUrl: String(raw.avatarUrl || "").trim(),
      color: String(raw.color || "#6366f1").trim() || "#6366f1",
      personaId: String(raw.personaId || "").trim(),
      updatedAt: raw.updatedAt || null
    };
  }

  saveHostProfile(input = {}) {
    const cur = this.getHostProfile();
    const pid = input.personaId !== undefined ? String(input.personaId || "").trim() : cur.personaId;
    const pObj = pid ? this.getPersona(pid) : null;
    const pName = pObj ? (pObj.name?.zh || pObj.name?.en || "") : "";
    const next = {
      schemaVersion: 1,
      personaId: pid,
      name: input.name !== undefined
        ? (String(input.name).trim() || pName || "主脑 Gemini")
        : (pName && input.personaId !== undefined ? pName : cur.name),
      avatar: input.avatar !== undefined
        ? (String(input.avatar).trim() || pObj?.avatar || "🧠")
        : (pObj?.avatar && input.personaId !== undefined ? pObj.avatar : cur.avatar),
      avatarUrl: input.avatarUrl !== undefined
        ? String(input.avatarUrl).trim()
        : (pObj?.avatarUrl && input.personaId !== undefined ? String(pObj.avatarUrl).trim() : cur.avatarUrl),
      color: input.color !== undefined
        ? (String(input.color).trim() || pObj?.color || "#6366f1")
        : (pObj?.color && input.personaId !== undefined ? pObj.color : cur.color),
      updatedAt: Date.now()
    };
    fs.mkdirSync(this.dataDir, { recursive: true });
    writeJsonAtomic(this._hostProfileFile(), next);
    return next;
  }

  // ---------------- 跨房间角色全局记忆（随同一角色带入后续新房间） ----------------

  _loadPersonaMemoryMap() {
    const raw = readJsonSafe(this._personaMemoryFile(), null);
    if (!raw || typeof raw !== "object" || !raw.byKey) return { schemaVersion: 1, byKey: {} };
    return raw;
  }

  getPersonaGlobalNotes(key) {
    const k = String(key || "").trim();
    if (!k) return [];
    const data = this._loadPersonaMemoryMap();
    return Array.isArray(data.byKey[k]) ? data.byKey[k] : [];
  }

  addPersonaGlobalNote(key, text, sourceRoomId = "") {
    const k = String(key || "").trim();
    const clean = String(text || "").trim();
    if (!k || !clean) throw new Error("角色标识与记忆内容不能为空");
    const data = this._loadPersonaMemoryMap();
    const list = Array.isArray(data.byKey[k]) ? data.byKey[k] : [];
    if (!list.some((n) => String(n?.text || "").trim() === clean)) {
      list.push({
        id: `gnote_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        text: clean.slice(0, 400),
        sourceRoomId: String(sourceRoomId || ""),
        createdAt: Date.now()
      });
    }
    data.byKey[k] = list.slice(-40);
    data.updatedAt = Date.now();
    fs.mkdirSync(this.dataDir, { recursive: true });
    writeJsonAtomic(this._personaMemoryFile(), data);
    return data.byKey[k];
  }

  removePersonaGlobalNote(key, noteId) {
    const k = String(key || "").trim();
    if (!k) return [];
    const data = this._loadPersonaMemoryMap();
    if (Array.isArray(data.byKey[k])) {
      data.byKey[k] = data.byKey[k].filter((n) => n?.id !== noteId);
      data.updatedAt = Date.now();
      writeJsonAtomic(this._personaMemoryFile(), data);
    }
    return data.byKey[k] || [];
  }

  // ---------------- 苍蓝魂匣风格：温感星标手记流 ----------------

  listPersonaJournal(personaKey = "") {
    if (!fs.existsSync(this._personaJournalFile())) return [];
    try {
      const all = parseJsonl(fs.readFileSync(this._personaJournalFile(), "utf8"));
      return personaKey ? all.filter((x) => x?.personaKey === personaKey) : all;
    } catch {
      return [];
    }
  }

  addPersonaJournal(personaKey, { text, starred = false, roomId = "" } = {}) {
    const pk = String(personaKey || "").trim();
    const clean = String(text || "").trim();
    if (!pk || !clean) throw new Error("角色标识与手记内容不能为空");
    const rec = {
      id: `jrn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      personaKey: pk,
      text: clean.slice(0, 600),
      starred: Boolean(starred),
      roomId: String(roomId || ""),
      createdAt: Date.now()
    };
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.appendFileSync(this._personaJournalFile(), JSON.stringify(rec) + "\n", "utf8");
    return rec;
  }

  toggleJournalStar(entryId) {
    const all = this.listPersonaJournal();
    let updated = null;
    const next = all.map((x) => {
      if (x?.id === entryId) {
        updated = { ...x, starred: !x.starred };
        return updated;
      }
      return x;
    });
    if (updated) {
      writeTextAtomic(this._personaJournalFile(), next.map((x) => JSON.stringify(x)).join("\n") + (next.length ? "\n" : ""));
    }
    return updated;
  }

  // ---------------- 全量备份导出 / 导入恢复（接入全插件配置迁移） ----------------

  exportBackupBundle() {
    const customPersonas = (this._personas.personas || []).filter((p) => p && p.builtin !== true);
    const userProfile = this.getUserProfile();
    const hostProfile = this.getHostProfile();
    const personaMemory = this._loadPersonaMemoryMap();
    const rooms = this.listRooms().map((room) => ({
      meta: room,
      memory: this.getRoomMemory(room.id),
      episodes: this.listEpisodes(room.id),
      summaries: this.listSummaries(room.id),
      messages: this.listMessages(room.id).slice(-200)
    }));
    return {
      schemaVersion: 1,
      exportedAt: Date.now(),
      userProfile,
      hostProfile,
      customPersonas,
      personaMemory,
      rooms
    };
  }

  importBackupBundle(bundle = {}) {
    if (!bundle || typeof bundle !== "object") return { personas: 0, rooms: 0, globalMemories: 0 };
    let personasCount = 0;
    let roomsCount = 0;
    let globalMemCount = 0;

    if (bundle.userProfile && typeof bundle.userProfile === "object") {
      this.saveUserProfile(bundle.userProfile);
    }
    if (bundle.hostProfile && typeof bundle.hostProfile === "object") {
      this.saveHostProfile(bundle.hostProfile);
    }

    if (Array.isArray(bundle.customPersonas)) {
      for (const p of bundle.customPersonas) {
        if (!p || !p.id || p.builtin === true) continue;
        try {
          this.upsertPersona(p);
          personasCount++;
        } catch {}
      }
    }

    if (bundle.personaMemory?.byKey && typeof bundle.personaMemory.byKey === "object") {
      for (const [k, notes] of Object.entries(bundle.personaMemory.byKey)) {
        if (!Array.isArray(notes)) continue;
        for (const n of notes) {
          if (n?.text) {
            try {
              this.addPersonaGlobalNote(k, n.text, n.sourceRoomId || "import");
              globalMemCount++;
            } catch {}
          }
        }
      }
    }

    if (Array.isArray(bundle.rooms)) {
      for (const entry of bundle.rooms) {
        const meta = entry?.meta;
        if (!meta || !meta.id) continue;
        try {
          if (!this.getRoom(meta.id)) {
            this.createRoom({
              id: meta.id,
              title: meta.title,
              mode: meta.mode,
              pinned: meta.pinned,
              pinnedAt: meta.pinnedAt,
              lastMessageAt: meta.lastMessageAt,
              rules: meta.rules,
              members: meta.members,
              contextRefs: meta.contextRefs,
              workspacePath: meta.workspacePath,
              createdAt: meta.createdAt
            });
          } else {
            this.updateRoomMeta(meta.id, (cur) => ({
              ...cur,
              title: meta.title || cur.title,
              pinned: meta.pinned !== undefined ? meta.pinned : cur.pinned,
              rules: { ...(cur.rules || {}), ...(meta.rules || {}) },
              members: Array.isArray(meta.members) && meta.members.length ? meta.members : cur.members
            }));
          }
          // 恢复房间 L3 共享记忆与角色个人小本本
          if (entry.memory) {
            for (const f of (entry.memory.sharedFacts || [])) {
              if (f?.text) try { this.addSharedFact(meta.id, f.text, f.source || "import"); } catch {}
            }
            if (entry.memory.memberNotes && typeof entry.memory.memberNotes === "object") {
              for (const [mid, ns] of Object.entries(entry.memory.memberNotes)) {
                for (const n of (Array.isArray(ns) ? ns : [])) {
                  if (n?.text) try { this.addMemberNote(meta.id, mid, n.text); } catch {}
                }
              }
            }
          }
          // 恢复 L2 往期回顾（按 id 去重）
          const existingEpIds = new Set(this.listEpisodes(meta.id).map((x) => x.id));
          for (const ep of (Array.isArray(entry.episodes) ? entry.episodes : [])) {
            if (ep?.summary && !existingEpIds.has(ep.id)) {
              try { this.appendEpisode(meta.id, ep); } catch {}
            }
          }
          // 恢复纪要（按 id 去重）
          const existingSumIds = new Set(this.listSummaries(meta.id).map((x) => x.id));
          for (const s of (Array.isArray(entry.summaries) ? entry.summaries : [])) {
            if (s && !existingSumIds.has(s.id)) {
              try { this.appendSummary(meta.id, s); } catch {}
            }
          }
          // 恢复消息流（仅在目标房间为空时导入，避免重复堆叠）
          if (this.listMessages(meta.id).length === 0 && Array.isArray(entry.messages)) {
            for (const m of entry.messages) {
              if (m) try { this.appendMessage(meta.id, m); } catch {}
            }
          }
          roomsCount++;
        } catch {}
      }
    }

    return { personas: personasCount, rooms: roomsCount, globalMemories: globalMemCount };
  }

  // ---------------- 导出 ----------------

  /** 导出某个房间的 Markdown 转录（纪要 + 消息流），忠实对应当前聊天室 UI 可见内容 */
  exportRoomMarkdown(roomId, opts = {}) {
    const room = this.getRoom(roomId);
    if (!room) throw new Error(`未找到房间：${roomId}`);
    const isEn = String(opts?.lang || "").toLowerCase().startsWith("en");
    const sep = isEn ? ": " : "：";
    const bar = isEn ? " | " : "｜";
    const L = isEn
      ? {
          mode: "Mode", status: "Status", round: "Round", created: "Created", exported: "Exported",
          members: "Members", messageCount: "Messages", summaries: "Summary",
          consensus: "Consensus", disagreement: "Disagreement", action: "Action",
          transcript: "Transcript", roundTitle: (n) => `### Round ${n}`,
          passed: "Passed", sealed: "🔒 Blind answer sealed", host: "Host", hagemi: "HaGemi",
          mentions: "Mentions", attachment: "Attachment",
          thinkLabel: "💭 Deep Thinking", vote: "🗳️ Roundtable Vote", voteSupport: "✅ Support",
          voteOppose: "❌ Oppose", voteAbstain: "⚪ Abstain", confidence: "confidence",
          noContent: (s) => `⚠️ [${s}]`
        }
      : {
          mode: "模式", status: "状态", round: "轮次", created: "创建", exported: "导出时间",
          members: "成员", messageCount: "消息数", summaries: "纪要",
          consensus: "共识", disagreement: "分歧", action: "行动",
          transcript: "讨论记录", roundTitle: (n) => `### 第 ${n} 轮`,
          passed: "已跳过", sealed: "🔒 盲答已封存", host: "群主", hagemi: "哈基米",
          mentions: "提及", attachment: "附件",
          thinkLabel: "💭 深度思考过程", vote: "🗳️ 圆桌投票", voteSupport: "✅ 支持",
          voteOppose: "❌ 反对", voteAbstain: "⚪ 弃权", confidence: "置信",
          noContent: (s) => `⚠️ [${s}]`
        };

    const memberById = new Map();
    for (const mem of (Array.isArray(room.members) ? room.members : [])) {
      const mk = mem?.memberId || mem?.id;
      if (mk) memberById.set(String(mk), mem);
    }
    const memberNameOf = (mem) => mem?.displayName || mem?.name || mem?.memberId || mem?.id || "";

    const cleanRaw = (raw) => String(raw ?? "").replace(/\r\n?/g, "\n");
    const extractContent = (raw) => {
      let text = cleanRaw(raw);
      text = text.replace(/<!--\s*mood\s*:\s*[a-z]+\s*-->/gi, "");
      const thinkBlocks = [];
      text = text.replace(/<think>([\s\S]*?)<\/think>/gi, (_, t) => {
        const v = String(t || "").trim();
        if (v) thinkBlocks.push(v);
        return "";
      });
      const openMatch = /<think>/i.exec(text);
      if (openMatch && openMatch.index >= 0) {
        const tail = text.slice(openMatch.index + openMatch[0].length).trim();
        if (tail) thinkBlocks.push(tail);
        text = text.slice(0, openMatch.index);
      }
      return { body: text.trim(), thinkBlocks };
    };
    const fmtTime = (ts) => {
      if (!ts) return "";
      const d = new Date(ts);
      if (Number.isNaN(d.getTime())) return "";
      const pad = (n) => String(n).padStart(2, "0");
      return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };
    const modelTagOf = (m) => {
      const prov = m.modelInfo?.providerId || m.providerId || (typeof m.model === "object" ? m.model?.providerId : "") || "";
      const mod = m.modelInfo?.model || (typeof m.model === "string" ? m.model : (m.model?.model || "")) || "";
      return mod ? (prov ? `${prov}/${mod}` : mod) : "";
    };
    const renderVote = (m) => {
      let data = null;
      try { data = JSON.parse(String(m.content || "{}")); } catch { data = null; }
      if (!data || typeof data !== "object" || !Array.isArray(data.results)) return "";
      const out = [];
      const topic = data.topic || (isEn ? "Roundtable Vote" : "圆桌投票");
      out.push(`**${L.vote}**${sep}${topic}`);
      for (const r of data.results) {
        const conf = Math.max(1, Math.min(5, Number(r?.confidence) || 1));
        const name = r?.displayName || r?.memberId || "?";
        const stance = r?.stance === "support" ? L.voteSupport : (r?.stance === "oppose" ? L.voteOppose : L.voteAbstain);
        const confTxt = isEn ? ` (${L.confidence} ${conf}/5)` : `（${L.confidence} ${conf}/5）`;
        out.push(`- ${name}${sep}${stance}${confTxt}`);
      }
      return out.join("\n");
    };

    const summaries = this.listSummaries(roomId);
    const messages = this.listMessages(roomId);
    const transcript = [];
    let lastRound = null;
    let exportedMessages = 0;

    for (const m of messages) {
      if (!m) continue;
      if (m.senderType === "vote") {
        const voteText = renderVote(m);
        if (voteText) {
          if (m.round !== lastRound) {
            lastRound = m.round ?? null;
            if (m.round) transcript.push(L.roundTitle(m.round), "");
          }
          transcript.push(voteText, "");
          exportedMessages++;
          continue;
        }
      }
      const isUser = m.role === "user" || m.senderType === "user";
      const memObj = !isUser && m.memberId ? memberById.get(String(m.memberId)) : null;
      const who = isUser
        ? (m.senderName || L.host)
        : (m.memberName || m.senderName || memberNameOf(memObj) || m.memberId || L.hagemi);
      const round = m.round ?? null;
      const pushRoundIfNeeded = () => {
        if (round === lastRound) return;
        lastRound = round;
        if (round) transcript.push(L.roundTitle(round), "");
      };
      if (m.status === "passed") {
        pushRoundIfNeeded();
        transcript.push(`⏭ **${who}** · ${L.passed}`, "");
        exportedMessages++;
        continue;
      }
      const blindSealed = m.visibility === "blind" && !room.state?.blindRevealed;
      const extracted = blindSealed ? { body: L.sealed, thinkBlocks: [] } : extractContent(m.content);
      const atts = Array.isArray(m.attachments) ? m.attachments.filter(Boolean) : [];
      if (!extracted.body && !extracted.thinkBlocks.length && atts.length === 0) {
        if (m.status === "error" || m.status === "timeout") {
          pushRoundIfNeeded();
          transcript.push(`**${who}** · ${L.noContent(m.status)}`, "");
          exportedMessages++;
        }
        continue;
      }
      pushRoundIfNeeded();
      const meta = [];
      const persona = m.personaName || memObj?.personaName || "";
      const personaDiff = persona && persona !== who ? persona : "";
      const timeStr = fmtTime(m.createdAt);
      const modelTag = modelTagOf(m);
      const outTok = m.usage?.outputTokens || m.usage?.completionTokens || 0;
      if (timeStr) meta.push(timeStr);
      if (modelTag) meta.push(modelTag);
      if (outTok) meta.push(`${outTok} tok`);
      transcript.push(`**${who}**${personaDiff ? `（${personaDiff}）` : ""}${meta.length ? ` · ${meta.join(" · ")}` : ""}`, "");
      if (m.replyTo) {
        const snip = String(m.replyTo.snippet || "").replace(/\s+/g, " ").trim();
        transcript.push(`> ↩ **${m.replyTo.senderName || "?"}**${sep}${snip}`);
      }
      const mentionList = Array.isArray(m.mentionNames) && m.mentionNames.length
        ? m.mentionNames
        : (Array.isArray(m.mentions) ? m.mentions.map((id) => {
            if (id === "__all__" || id === "__ALL__" || id === "all") return isEn ? "All" : "全员";
            const fm = memberById.get(String(id));
            return fm ? (memberNameOf(fm) || String(id)) : String(id);
          }) : []);
      if (mentionList.length) transcript.push(`${L.mentions}${sep}${mentionList.map((n) => `@${n}`).join(" ")}`);
      for (const a of atts) {
        const name = a?.name || (a?.type === "image" ? "image" : "file");
        const kb = Math.max(1, Math.round((Number(a?.size) || 0) / 1024));
        transcript.push(`📎 ${L.attachment}${sep}${name} (${kb}KB)`);
      }
      if (m.replyTo || mentionList.length || atts.length) transcript.push("");
      if (extracted.body) transcript.push(extracted.body, "");
      for (const tb of extracted.thinkBlocks) {
        transcript.push("<details>", `<summary>${L.thinkLabel}</summary>`, "", tb, "", "</details>", "");
      }
      exportedMessages++;
    }

    const lines = [
      `# ${room.title || room.id}`,
      "",
      `- ${L.mode}${sep}${room.mode || "-"}${bar}${L.status}${sep}${room.state?.status || "idle"}${bar}${L.round}${sep}${room.state?.round || 0}`,
      `- ${L.created}${sep}${new Date(room.createdAt || Date.now()).toISOString()}`,
      `- ${L.exported}${sep}${new Date().toISOString()}`
    ];
    const memberNames = (Array.isArray(room.members) ? room.members : []).map(memberNameOf).filter(Boolean);
    if (memberNames.length) lines.push(`- ${L.members}${sep}${memberNames.join(isEn ? ", " : "、")}`);
    lines.push(`- ${L.messageCount}${sep}${exportedMessages}`, "");
    if (summaries.length > 0) {
      lines.push(`## ${L.summaries}`, "");
      for (const s of summaries) {
        if (!s) continue;
        lines.push(`- **TL;DR**${sep}${s.tldr || ""}`);
        if (Array.isArray(s.consensus)) for (const c of s.consensus) lines.push(`  - ${L.consensus}${sep}${c}`);
        if (Array.isArray(s.disagreements)) for (const d of s.disagreements) lines.push(`  - ${L.disagreement}${sep}${d}`);
        if (Array.isArray(s.actionItems)) for (const a of s.actionItems) {
          const owner = a && typeof a === "object" ? a.owner : "";
          const action = a && typeof a === "object" ? (a.action || "") : String(a || "");
          lines.push(`  - ${L.action}${sep}${owner ? `${owner} → ` : ""}${action}`);
        }
      }
      lines.push("");
    }
    lines.push(`## ${L.transcript}`, "");
    lines.push(...transcript);
    return lines.join("\n").trimEnd() + "\n";
  }
}

export default ChatroomStore;
