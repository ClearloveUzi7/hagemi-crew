/**
 * core/chatroom-engine.mjs
 * 多人格聊天室讨论引擎（盲答首轮 / 常规轮 / 0-LLM 选麦 / 异构模型分配 / 急停 / 结构化纪要）
 * 仅依赖 Node.js 内置模块；不改动 vendor/ 下任何文件。
 * 与 core/chatroom-store.mjs（ChatroomStore）配套，但在缺失该模块时自动降级为「自带最小存储」，
 * 保证单测与独立使用不受影响。
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { callSingleProvider } from "../vendor/external-orchestrator/lib/llm-client.mjs";
import { callProviderStreaming } from "./chatroom-stream.mjs";
import { recordExternalUsage } from "./usage-recorder.mjs";
import { matchLorebookEntries } from "./chatroom-lorebook.mjs";
import { collectGitDiffEvidence, collectStackTraceEvidence } from "./chatroom-evidence.mjs";
import { getActiveAgendaPhase, nextAgendaStep, DECISION_CARD_PROMPT, parseDecisionCard } from "./chatroom-agenda.mjs";
import { selectBossDispatchSpeakers } from "./chatroom-commands.mjs";

const MODEL_COOLDOWN_FAILS = 2;
const MODEL_COOLDOWN_MS = 3 * 60 * 1000;

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 单文件上下文默认截断长度 */
const DEFAULT_CONTEXT_MAX_CHARS = 16000;

/** 受保护的敏感文件名模式（相对路径的 basename 与整段路径都参与匹配） */
const BLOCKED_FILE_PATTERNS = [
  /^\.env/i,          // .env / .env.local / .env.production ...
  /secret/i,          // *secret*
  /credential/i,      // *credential*
  /^id_rsa(?:\..+)?$/i, // id_rsa / id_rsa.pub 之外的私钥变体
  /\.pem$/i,
  /\.key$/i
];

/** basename 精确匹配集合 */
const BLOCKED_FILE_NAMES = new Set([
  "id_rsa",
  "id_dsa",
  "id_ed25519",
  "id_ecdsa"
]);

/** 文本中的敏感令牌脱敏模式 */
const TEXT_MASK_PATTERNS = [
  /\bsk-[A-Za-z0-9_\-]{6,}/g,                 // sk-xxxx
  /\{\{SECRET_[A-Za-z0-9_\-]*\}\}[^\s}]*/g, // {{SECRET_xxx}}（凭据型注入令牌）
  /\bgho_[A-Za-z0-9_\-]+/g,                   // gho_...
  /\bBearer\s+[A-Za-z0-9._\-+/=]+/gi         // Bearer ...
];

const MASK = "[REDACTED]";

/** 默认成员超时（毫秒） */
const DEFAULT_MEMBER_TIMEOUT_MS = 45000;

// ---------------------------------------------------------------------------
// 脱敏 / 文件拦截
// ---------------------------------------------------------------------------

/**
 * 对文本做敏感令牌掩码脱敏：
 * - sk-...
 * - gho_...
 * - Bearer xxx
 * 幂等：已脱敏文本不会再变化。
 * @param {string} text
 * @returns {string}
 */
import { prefetchUrlsFromText } from "./chatroom-url-prefetch.mjs";

const MISSING_FACTS_RE = /\[缺事实\]|无法打开|点不开|看不到(?:仓库|链接|内容|代码)|缺乏(?:背景|材料|上下文|事实)|信息不足|请(?:先|老大|群主)补充|结论[：:]?\s*[「“]?待验证/i;
export function detectMissingFacts(roundMessages = []) {
  const valid = (Array.isArray(roundMessages) ? roundMessages : []).filter((m) => m && m.role === "assistant" && m.status !== "passed" && m.content);
  if (!valid.length) return { shouldPause: false, missingCount: 0, total: 0 };
  const missingCount = valid.filter((m) => MISSING_FACTS_RE.test(String(m.content))).length;
  const shouldPause = missingCount >= 2 || (valid.length >= 2 && missingCount / valid.length >= 0.5);
  return { shouldPause, missingCount, total: valid.length };
}

/**
 * 剥离模型输出的 <think>...</think>（含未闭合截断）思考块，绝不污染正文或历史上下文。
 */
export function splitThinkBlocks(raw) {
  const src = String(raw || "");
  const thoughts = [];
  const content = src.replace(/<think>([\s\S]*?)(?:<\/think>|$)/gi, (_, inner) => {
    const trimmed = String(inner || "").trim();
    if (trimmed) thoughts.push(trimmed);
    return "";
  }).trim();
  return { content, reasoning: thoughts.join("\n\n") };
}

export function sanitizeContextText(text) {
  if (text === null || text === undefined) return "";
  let out = String(text);
  for (const re of TEXT_MASK_PATTERNS) {
    out = out.replace(re, (m) => (m.includes(MASK) ? m : MASK));
  }
  return out;
}

/**
 * 判断给定文件路径是否属于隐私/凭据类文件，应被上下文加载拦截。
 * @param {string} filePath
 * @returns {boolean}
 */
export function isBlockedContextFile(filePath) {
  if (!filePath || typeof filePath !== "string") return true; // 无法判定即视为敏感
  const normalized = filePath.replace(/\\/g, "/");
  const base = normalized.split("/").filter(Boolean).pop() || "";
  if (!base) return true;
  if (BLOCKED_FILE_NAMES.has(base.toLowerCase())) return true;
  for (const re of BLOCKED_FILE_PATTERNS) {
    if (re.test(base)) return true;
    // secret/credential 可能出现在目录名中：如 configs/secret-backup.txt
    if (re.source === "secret" || re.source === "credential") {
      const asRegex = new RegExp(re.source, "i");
      if (asRegex.test(normalized)) return true;
    }
  }
  // 兜底：整段路径含 .env / secret / credential 词根
  if (/(^|[\\/])(\.env|secret|credential)([\\/.]|$)/i.test(normalized)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// 只读上下文加载
// ---------------------------------------------------------------------------

/**
 * 把 ref 解析为绝对路径（带路径穿越检查）。
 * @returns {string|null} 失败返回 null
 */
function resolveContextPath(ref, workspacePath) {
  const raw = typeof ref === "string" ? ref : String(ref?.path || ref?.file || "");
  if (!raw) return null;
  const ws = workspacePath || process.cwd();
  const abs = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(ws, raw);
  // 限制在 workspace 内（避免逃逸到任意盘符）
  const wsAbs = path.resolve(ws);
  const rel = path.relative(wsAbs, abs);
  if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
  return abs;
}

/**
 * 只读加载 warroom 挂载的文件摘要或 .agy/rules/rules.json。
 * - 逐个 ref：敏感文件拦截（isBlockedContextFile）→ 路径安全检查 → 读取 → 截断 → 脱敏。
 * - 默认若无 ref 且 workspace 存在 .agy/rules/rules.json，则加载它。
 * @param {Array<string|{path:string}>} contextRefs
 * @param {string} workspacePath
 * @param {number} maxChars 单文件截断上限
 * @returns {{ text: string, files: Array<{path,status,chars,masked}>, blocked: string[] }}
 */
export function loadReadOnlyContext(contextRefs, workspacePath, maxChars = DEFAULT_CONTEXT_MAX_CHARS) {
  const limit = Math.max(0, Number(maxChars) || DEFAULT_CONTEXT_MAX_CHARS);
  const files = [];
  const blocked = [];
  let refs = Array.isArray(contextRefs) ? contextRefs : [];
  if (refs.length === 0) {
    const defaultRules = path.join(workspacePath || process.cwd(), ".agy", "rules", "rules.json");
    if (fs.existsSync(defaultRules)) refs = [defaultRules];
  }
  const parts = [];
  for (const ref of refs) {
    const abs = resolveContextPath(ref, workspacePath);
    if (!abs) {
      blocked.push(String(ref));
      files.push({ path: String(ref), status: "rejected", chars: 0, masked: true });
      continue;
    }
    if (isBlockedContextFile(abs)) {
      blocked.push(abs);
      files.push({ path: abs, status: "blocked", chars: 0, masked: true });
      continue;
    }
    let stat = null;
    try {
      stat = fs.statSync(abs);
    } catch {
      files.push({ path: abs, status: "missing", chars: 0, masked: false });
      continue;
    }
    if (stat.isDirectory()) {
      files.push({ path: abs, status: "directory", chars: 0, masked: false });
      continue;
    }
    let content = "";
    try {
      content = fs.readFileSync(abs, "utf8");
    } catch {
      files.push({ path: abs, status: "unreadable", chars: 0, masked: false });
      continue;
    }
    const truncated = content.length > limit ? content.slice(0, limit) + "\n…[truncated]" : content;
    const masked = sanitizeContextText(truncated);
    files.push({ path: abs, status: "loaded", chars: masked.length, masked: masked !== truncated });
    parts.push(`----- ${path.basename(abs)} -----\n${masked}`);
  }
  const text = parts.join("\n\n");
  return { text, files, blocked };
}

// ---------------------------------------------------------------------------
// 0-LLM 发言调度器
// ---------------------------------------------------------------------------

function memberKey(m) {
  return String(m?.id || m?.memberId || "");
}

function isSpeakerEligible(m) {
  if (!m) return false;
  if (m.muted === true) return false;
  if (m.disabled === true) return false;
  if (m.role === "chair" || m.isChair === true) return false; // chair 由 summarize 承担
  return true;
}

function normalizeMentions(mentions) {
  if (!mentions) return [];
  const arr = Array.isArray(mentions) ? mentions : [mentions];
  return arr
    .map((x) => {
      if (typeof x === "string") return x.replace(/^@/, "").trim().toLowerCase();
      const id = x?.memberId || x?.id || x?.displayName || x?.name || "";
      return String(id).replace(/^@/, "").trim().toLowerCase();
    })
    .filter(Boolean);
}

const MENTION_ALL_TOKENS = new Set(["__all__", "all", "everyone", "所有人", "全体", "全体成员"]);

/** 从用户输入正文与显式 mentions 中解析并归一化所有被点名的成员（含 @所有人 支持） */
function resolveRoomMentions(room, explicitMentions, content) {
  const members = Array.isArray(room?.members) ? room.members.filter(Boolean) : [];
  const rawTokens = new Set(normalizeMentions(explicitMentions));
  const text = String(content || "");
  // 提取文本中的 @xxx（兼容中文/英文/数字/下划线/点/短横）
  const inlineMatches = text.match(/@([^\s@,，。！？!?:：;；]+)/g) || [];
  for (const m of inlineMatches) {
    rawTokens.add(m.slice(1).trim().toLowerCase());
  }
  // 检测 @所有人 / @all / __all__
  const mentionAll = [...rawTokens].some((tk) => MENTION_ALL_TOKENS.has(tk));
  if (mentionAll) {
    return {
      mentions: ["__all__"],
      mentionNames: ["所有人"],
      mentionAll: true
    };
  }
  const matchedIds = [];
  const matchedNames = [];
  const seen = new Set();
  for (const member of members) {
    const mid = memberKey(member);
    const dname = String(member.displayName || member.name || mid).trim();
    const candidates = [
      mid.toLowerCase(),
      String(member.memberId || "").toLowerCase(),
      dname.toLowerCase(),
      ...dname.toLowerCase().split(/[·\s/|]+/).filter((s) => s.length >= 2)
    ].filter(Boolean);
    const hit = candidates.some((c) => rawTokens.has(c) || [...rawTokens].some((tk) => tk.length >= 2 && dname.toLowerCase().includes(tk)));
    if (hit && !seen.has(mid)) {
      seen.add(mid);
      matchedIds.push(mid);
      matchedNames.push(dname);
    }
  }
  // 如果有未匹配到成员的显式 token，保留原始归一化值以兼容单测
  const finalMentions = matchedIds.length > 0 ? matchedIds : [...rawTokens];
  return { mentions: finalMentions, mentionNames: matchedNames, mentionAll: false };
}

/** 提取近 N 条消息的关键词（简单中文友好分词 + 小写化） */
function extractKeywords(messages, recentCount = 8) {
  const corpus = (Array.isArray(messages) ? messages : [])
    .slice(-recentCount)
    .map((m) => String(m?.content || m?.text || ""))
    .join(" ");
  if (!corpus) return [];
  const en = corpus.toLowerCase().match(/[a-z][a-z0-9_+#.\-]{1,}/g) || [];
  const zhRuns = corpus.match(/[\u4e00-\u9fff]{2,}/g) || [];
  const zh = [];
  for (const run of zhRuns) {
    zh.push(run);
    // 中文连续段额外切出 2 字滑动窗口，便于与成员简介做本地相关度匹配
    for (let i = 0; i + 2 <= run.length; i++) zh.push(run.slice(i, i + 2));
  }
  const stop = new Set([
    "the", "and", "for", "that", "this", "with", "you", "are", "not", "but", "have",
    "from", "was", "were", "has", "can", "will", "would", "should", "there", "their",
    "关于", "我们", "你们", "他们", "可以", "一个", "这个", "那个", "如果", "就是", "还是", "然后", "什么"
  ]);
  const all = [...en, ...zh].map((w) => w.trim()).filter((w) => w && !stop.has(w));
  const freq = new Map();
  for (const w of all) freq.set(w, (freq.get(w) || 0) + 1);
  return [...freq.entries()].sort((a, b) => b[1] - a[1]).map(([w]) => w);
}

function memberSearchBlob(member, personaStore) {
  const parts = [
    member?.displayName || member?.name || "",
    member?.expertSnapshot || member?.expert || "",
    member?.intro || member?.title || "",
  ];
  const persona = personaStore?.get?.(member?.personaId) || personaStore?.[member?.personaId];
  if (persona) {
    parts.push(String(persona?.name?.zh || persona?.name?.en || ""));
    parts.push(String(persona?.tagline?.zh || persona?.tagline?.en || ""));
    parts.push(String(persona?.prompt || ""));
    parts.push(Array.isArray(persona?.traits) ? persona.traits.join(" ") : "");
  } else if (member?.persona) {
    const p = member.persona;
    parts.push(String(p?.name?.zh || p?.name?.en || ""));
    parts.push(String(p?.tagline?.zh || p?.tagline?.en || ""));
    parts.push(String(p?.prompt || ""));
  }
  return parts.filter(Boolean).join(" ").toLowerCase();
}

/**
 * 0-LLM 发言调度器（无任何 LLM 调用）。
 * @param {object} room 房间对象（含 rules / speakerPolicy 等）
 * @param {Array} messages 已有消息（用于关键词打分）
 * @param {{mentions?:Array, isBlindRound1?:boolean, personaStore?:object}} opts
 * @returns {Array} 被选中发言的成员对象列表
 */
export function selectSpeakers(room, messages, { mentions, isBlindRound1, personaStore } = {}) {
  const members = Array.isArray(room?.members) ? room.members.filter(Boolean) : [];
  if (members.length === 0) return [];
  const rules = room?.rules || {};
  const mentionSet = normalizeMentions(mentions);

  // 1) @mentions 优先：支持 @所有人（全员未静音出战）以及定向点名未静音成员
  if (mentionSet.length > 0) {
    if (mentionSet.some((tk) => MENTION_ALL_TOKENS.has(tk))) {
      const allActive = members.filter((m) => m && m.muted !== true && m.disabled !== true);
      if (allActive.length > 0) return allActive.map((m) => ({ ...m, _triggerReason: "被 @点名" }));
    }
    const hit = members.filter((m) => {
      if (!m || m.muted === true || m.disabled === true) return false;
      const ids = [
        String(m.id || "").toLowerCase(),
        String(m.memberId || "").toLowerCase(),
        String(m.displayName || m.name || "").toLowerCase(),
      ].filter(Boolean);
      return ids.some((id) => mentionSet.includes(id));
    });
    if (hit.length > 0) return hit.map((m) => ({ ...m, _triggerReason: "被 @点名" }));
    // 点名全部落空（点名了静音成员）→ 继续走后续策略
  }

  // 2) 首轮盲答：所有非 chair 未静音成员并发（共识综合者后置到第 2 轮收束）
  if (isBlindRound1 === true) {
    const active = members.filter(isSpeakerEligible).map((m) => ({ ...m, _triggerReason: "首轮盲答" }));
    const nonSynth = active.filter((m) => m.personaId !== "persona-synthesizer");
    return nonSynth.length >= 2 ? nonSynth : active;
  }

  const policy = String(rules.speakerPolicy || room?.speakerPolicy || "round_robin");

  // 2.5) boss_dispatch：群管家按需精准点名（1–2 位），避免全员齐刷刷废话烧 Token
  if (policy === "boss_dispatch") {
    const keywords = extractKeywords(messages);
    return selectBossDispatchSpeakers(room, messages, {
      scoreMember: (m) => {
        const blob = memberSearchBlob(m, personaStore);
        let score = 0;
        for (const kw of keywords) {
          if (blob.includes(kw)) score += 1 + Math.min(2, kw.length / 4);
        }
        return score;
      },
    });
  }

  // 3) local_relevance：本地关键词打分；支持 rules.speakersPerRound（0 = 全员活跃，否则取前 N 位；缺省兼容旧行为 2 位）
  if (policy === "local_relevance") {
    const includeChair = room?.mode === "casual" || room?.mode === "brainstorm";
    const eligible = members.filter((m) => {
      if (!m || m.muted === true || m.disabled === true) return false;
      if (!includeChair && (m.role === "chair" || m.isChair === true)) return false;
      return true;
    });
    const keywords = extractKeywords(messages);
    const scored = eligible
      .map((m) => {
        const blob = memberSearchBlob(m, personaStore);
        let score = 0;
        for (const kw of keywords) {
          if (blob.includes(kw)) score += 1 + Math.min(2, kw.length / 4);
        }
        return { m, score };
      })
      .sort((a, b) => b.score - a.score);
    const limitRaw = rules.speakersPerRound;
    // limitRaw === 0 表示全员参与发言；未设置时保持兼容默认 2 位
    const limit = limitRaw === 0 ? scored.length : Math.max(1, Number(limitRaw) || 2);
    const withReason = (s) => ({ ...s.m, _triggerReason: s.score > 0 ? "命中话题关键词" : "轮值补位" });
    if (limit >= scored.length) {
      return scored.map(withReason);
    }
    const positive = scored.filter((s) => s.score > 0);
    const pool = positive.length > 0 ? positive : scored; // 保底：全员 0 分时仍按序取
    return pool.slice(0, limit).map(withReason);
  }

  // 4) round_robin：按房间内最近一次 AI 发言者轮换
  const eligible = members.filter(isSpeakerEligible);
  if (eligible.length === 0) return [];
  const lastSpeakerId = findLastSpeakerId(messages);
  let startIdx = 0;
  if (lastSpeakerId) {
    const idx = eligible.findIndex((m) => String(m.id) === String(lastSpeakerId));
    if (idx >= 0) startIdx = (idx + 1) % eligible.length;
  }
  return [{ ...eligible[startIdx], _triggerReason: "轮值补位" }];
}

function findLastSpeakerId(messages) {
  const list = Array.isArray(messages) ? messages : [];
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    if ((m?.role === "assistant" || m?.role === "member" || m?.speaker === true) && m?.memberId) {
      return String(m.memberId);
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 异构模型分配
// ---------------------------------------------------------------------------

/**
 * 从已启用渠道 / 模型中尽量为不同成员分配不同模型（渠道+模型组合去重，不足时轮转复用）。
 * @param {Array} members
 * @param {object} orchStore OrchestratorStore（可用 getPublicConfig / getProviderWithSecret）
 * @returns {Array} 新的成员数组（含 modelBinding），原地未定义 id 时自动补 id。
 */
export function autoAssignHeterogeneousModels(members, orchStore) {
  const list = (Array.isArray(members) ? members : []).filter(Boolean).map((m, i) => ({
    ...m,
    id: m.id || m.memberId || `member_${i + 1}`
  }));
  if (list.length === 0) return list;

  let providers = [];
  try {
    const cfg = orchStore?.getPublicConfig?.();
    providers = (cfg?.providers || []).filter((p) => p && p.enabled !== false);
  } catch {
    providers = [];
  }
  if (providers.length === 0) return list;

  // 候选池：渠道 × 模型（模型缺省取 defaultModel）
  const candidates = [];
  for (const p of providers) {
    const models = Array.isArray(p.models) && p.models.length > 0 ? p.models : [p.defaultModel].filter(Boolean);
    for (const model of models) {
      if (model) candidates.push({ providerId: p.id, model: String(model), stabilityTier: p.stabilityTier || "standard" });
    }
  }
  if (candidates.length === 0) return list;

  // 稳定渠道优先、同渠道内不重复选同一模型
  candidates.sort((a, b) => {
    const rank = { high: 0, standard: 1, low: 2 };
    return (rank[a.stabilityTier] ?? 1) - (rank[b.stabilityTier] ?? 1);
  });

  const used = new Set();
  const result = [];
  for (const member of list) {
    let pick = candidates.find((c) => !used.has(`${c.providerId}::${c.model}`));
    if (!pick) pick = candidates[0]; // 候选耗尽则轮转复用第一个
    used.add(`${pick.providerId}::${pick.model}`);
    result.push({
      ...member,
      modelBinding: {
        providerId: pick.providerId,
        model: pick.model,
        fallbackProviderId: findFallback(pick, candidates, used)?.providerId || "",
        fallbackModel: findFallback(pick, candidates, used)?.model || ""
      }
    });
  }
  return result;
}

function findFallback(primary, candidates, used) {
  // 备选优先取不同渠道（真容灾），再退到同渠道不同模型
  const alt =
    candidates.find((c) => c.providerId !== primary.providerId && !used.has(`${c.providerId}::${c.model}`)) ||
    candidates.find((c) => c.providerId === primary.providerId && c.model !== primary.model);
  return alt || null;
}

// ---------------------------------------------------------------------------
// 内置降级存储（当 core/chatroom-store.mjs 不可用时）
// ---------------------------------------------------------------------------

const MODE_PRESETS = {
  casual: { rules: { blindRound1: false, antiSycophancy: false, allowPass: true, speakerPolicy: "round_robin", maxRounds: 8, memberTimeoutMs: DEFAULT_MEMBER_TIMEOUT_MS }, billingMode: "direct" },
  debate: { rules: { blindRound1: true, antiSycophancy: true, allowPass: true, speakerPolicy: "local_relevance", maxRounds: 6, memberTimeoutMs: DEFAULT_MEMBER_TIMEOUT_MS }, billingMode: "offload" },
  warroom: { rules: { blindRound1: true, antiSycophancy: true, allowPass: true, speakerPolicy: "local_relevance", maxRounds: 10, memberTimeoutMs: 90000 }, billingMode: "offload" },
  brainstorm: { rules: { blindRound1: false, antiSycophancy: true, allowPass: true, speakerPolicy: "local_relevance", maxRounds: 12, memberTimeoutMs: DEFAULT_MEMBER_TIMEOUT_MS }, billingMode: "direct" },
  arena: { rules: { blindRound1: true, antiSycophancy: true, allowPass: false, speakerPolicy: "boss_dispatch", maxRounds: 4, memberTimeoutMs: 90000 }, billingMode: "offload" }
};

class FallbackStore {
  constructor(dataDir) {
    this.dataDir = dataDir || path.join(os.tmpdir(), "chatroom-engine-fallback-" + Date.now());
    fs.mkdirSync(path.join(this.dataDir, "rooms"), { recursive: true });
    this._rooms = new Map();
    this._messages = new Map();
    this._summaries = new Map();
  }
  getRoom(roomId) { return this._rooms.get(roomId) || null; }
  updateRoomMeta(roomId, fn) {
    const room = this._rooms.get(roomId);
    if (!room) throw new Error(`未找到房间：${roomId}`);
    const next = fn({ ...room });
    this._rooms.set(roomId, next);
    return next;
  }
  listMessages(roomId) { return this._messages.get(roomId) || []; }
  appendMessage(roomId, msg) {
    const arr = this._messages.get(roomId) || [];
    const record = { id: msg.id || `msg_${Date.now()}_${arr.length}`, createdAt: Date.now(), ...msg };
    arr.push(record);
    this._messages.set(roomId, arr);
    return record;
  }
  truncateMessagesFrom(roomId, msgId) {
    const arr = this._messages.get(roomId) || [];
    const idx = arr.findIndex((m) => m.id === msgId);
    if (idx >= 0) this._messages.set(roomId, arr.slice(0, idx));
    return this.listMessages(roomId);
  }
  listSummaries(roomId) { return this._summaries.get(roomId) || []; }
  appendSummary(roomId, summary) {
    const arr = this._summaries.get(roomId) || [];
    arr.push({ id: `sum_${Date.now()}_${arr.length}`, createdAt: Date.now(), ...summary });
    this._summaries.set(roomId, arr);
    return arr[arr.length - 1];
  }
  createRoom(input) {
    const roomId = input.id || `room_${Date.now()}`;
    const mode = input.mode || "casual";
    const preset = MODE_PRESETS[mode] || MODE_PRESETS.casual;
    const room = {
      id: roomId,
      title: input.title || "Fallback Room",
      mode,
      rules: { ...preset.rules, ...(input.rules || {}) },
      billingMode: preset.billingMode,
      members: input.members || [],
      contextRefs: input.contextRefs || [],
      workspacePath: input.workspacePath || process.cwd(),
      state: { round: 0, status: "idle", turnSeq: 0 },
      createdAt: Date.now()
    };
    this._rooms.set(roomId, room);
    return room;
  }
}

// ---------------------------------------------------------------------------
// ChatroomEngine
// ---------------------------------------------------------------------------

/**
 * 讨论引擎。构造参数：
 * @param {object} opts
 * @param {object} opts.store ChatroomStore（缺省时自动启用 FallbackStore）
 * @param {object|null} opts.orchStore OrchestratorStore（渠道配置 / 预算熔断）
 * @param {Function|null} opts.callLlm 自定义 LLM 调用器（单测注入 mock）；
 *   签名 ({ provider, model, messages, temperature, maxTokens, signal }) => Promise<{content, usage}>
 */
export class ChatroomEngine {
  constructor({ store, orchStore, callLlm, evalStore, memoryIndex } = {}) {
    this.store = store || new FallbackStore();
    this.orchStore = orchStore || null;
    this.callLlm = callLlm || null;
    this.evalStore = evalStore || null;
    this.memoryIndex = memoryIndex || null;
    this._listeners = new Map();   // roomId -> Set<listener>
    this._eventLog = new Map();   // roomId -> Array<event>（快照回放）
    this._eventLogLimit = 500;
    this._abortControllers = new Map(); // roomId -> AbortController
    this._runningTurns = new Map();     // roomId -> Promise
    this._pendingFollowUpTurns = new Map(); // roomId -> Array<{content, mentions, replyTo, attachments}>
    this._modelHealth = new Map();      // "providerId::model" -> { status: 'online'|'offline', latencyMs, error, checkedAt }
    this._kvMemoryCache = new Map();    // roomId -> { round, sharedBlock } KV-Safe 轮内前缀锁
    this._personaCache = null;
  }

  invalidateMemoryCache(roomId) {
    if (roomId) this._kvMemoryCache.delete(roomId);
    else this._kvMemoryCache.clear();
  }

  getModelHealthSnapshot() {
    const out = {};
    for (const [k, v] of this._modelHealth.entries()) out[k] = { ...v };
    return out;
  }

  _setModelHealth(providerId, model, status, latencyMs = 0, error = "") {
    if (!providerId && !model) return;
    const key = `${providerId || ""}::${model || ""}`;
    const prev = this._modelHealth.get(key) || { failStreak: 0, cooldownUntil: 0 };
    const isOk = status === "online";
    const failStreak = isOk ? 0 : (prev.failStreak || 0) + 1;
    const cooldownUntil = !isOk && failStreak >= MODEL_COOLDOWN_FAILS
      ? Date.now() + MODEL_COOLDOWN_MS
      : 0;
    this._modelHealth.set(key, {
      status,
      latencyMs,
      error: String(error || "").slice(0, 200),
      failStreak,
      cooldownUntil,
      checkedAt: Date.now()
    });
  }

  _isModelCoolingDown(providerId, model) {
    const key = `${providerId || ""}::${model || ""}`;
    const rec = this._modelHealth.get(key);
    return Boolean(rec && rec.cooldownUntil && rec.cooldownUntil > Date.now());
  }

  async checkRoomMembersHealth(roomId) {
    const room = this.store.getRoom(roomId);
    if (!room) throw new Error(`未找到房间：${roomId}`);
    const unique = new Map();
    for (const m of (room.members || [])) {
      const pid = m?.modelBinding?.providerId || "";
      const mod = m?.modelBinding?.model || "";
      if (pid || mod) unique.set(`${pid}::${mod}`, { providerId: pid, model: mod, member: m });
    }
    await Promise.all([...unique.values()].map(async ({ providerId, model, member }) => {
      const started = Date.now();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(new Error("health check timeout")), 12000);
      try {
        await this._callProvider(
          { rules: { maxTokensPerRoom: 64, replyLength: "short" } },
          member,
          { providerId, model },
          [{ role: "user", content: "ping" }],
          ctrl.signal
        );
        this._setModelHealth(providerId, model, "online", Date.now() - started, "");
      } catch (err) {
        this._setModelHealth(providerId, model, "offline", Date.now() - started, err?.message || String(err));
      } finally {
        clearTimeout(timer);
      }
    }));
    return this.getModelHealthSnapshot();
  }

  // ---------------- 事件订阅与快照 ----------------

  subscribeEvents(roomId, listener) {
    if (typeof listener !== "function") return () => {};
    if (!this._listeners.has(roomId)) this._listeners.set(roomId, new Set());
    this._listeners.get(roomId).add(listener);
    return () => this._listeners.get(roomId)?.delete(listener);
  }

  _emit(roomId, event) {
    const payload = { roomId, at: Date.now(), ...event };
    const log = this._eventLog.get(roomId) || [];
    log.push(payload);
    if (log.length > this._eventLogLimit) log.splice(0, log.length - this._eventLogLimit);
    this._eventLog.set(roomId, log);
    const set = this._listeners.get(roomId);
    if (set) {
      for (const fn of set) {
        try { fn(payload); } catch { /* listener 异常不影响主流程 */ }
      }
    }
  }

  /** 断线重连快照回放：返回该房间近期事件 + 当前消息列表 */
  getActiveSnapshot(roomId) {
    const room = this.store.getRoom(roomId);
    return {
      roomId,
      room: room ? { ...room } : null,
      messages: this.store.listMessages(roomId),
      events: (this._eventLog.get(roomId) || []).slice(),
      running: this._runningTurns.has(roomId),
      abortedAt: this._abortControllers.get(roomId)?.signal.aborted ? Date.now() : null
    };
  }

  // ---------------- 急停 ----------------

  abortRoom(roomId) {
    const ctrl = this._abortControllers.get(roomId);
    if (ctrl && !ctrl.signal.aborted) {
      ctrl.abort(new Error("room aborted by user"));
      this._emit(roomId, { type: "aborted", reason: "user" });
    }
    return { roomId, aborted: Boolean(ctrl) };
  }

  abortAllRooms() {
    const ids = [...this._abortControllers.keys()];
    for (const id of ids) this.abortRoom(id);
    return { aborted: ids };
  }

  // ---------------- LLM 调用（含 fallback 容灾） ----------------

  async _invokeMember(room, member, messages, controller, onDelta = null) {
    const timeoutMs = Math.max(1000, Number(room?.rules?.memberTimeoutMs) || DEFAULT_MEMBER_TIMEOUT_MS);
    const binding = member?.modelBinding || {};
    const rawAttempts = [
      { providerId: binding.providerId || "", model: binding.model || "" },
      { providerId: binding.fallbackProviderId || "", model: binding.fallbackModel || "" }
    ].filter((a) => a.providerId || a.model);

    // 冷却中的渠道降权排后，避免每轮硬撞超时墙；若全在冷却中则照常尝试兜底
    const healthy = rawAttempts.filter((a) => !this._isModelCoolingDown(a.providerId, a.model));
    const cooling = rawAttempts.filter((a) => this._isModelCoolingDown(a.providerId, a.model));
    const attempts = healthy.length > 0 ? [...healthy, ...cooling] : rawAttempts;

    let lastErr = null;
    for (let i = 0; i < attempts.length; i++) {
      const attempt = attempts[i];
      // 每次 attempt 独立 AbortController + timer，避免 primary 超时后 fallback 带着已中止 signal 瞬死
      const memberCtrl = new AbortController();
      const timer = setTimeout(
        () => memberCtrl.abort(new Error(`成员响应超时 (${Math.round(timeoutMs / 1000)}s)`)),
        timeoutMs
      );
      const signal = controller ? AbortSignal.any([controller.signal, memberCtrl.signal]) : memberCtrl.signal;
      const t0 = Date.now();
      try {
        const res = await this._callProvider(room, member, attempt, messages, signal, onDelta);
        const { content: visibleText } = splitThinkBlocks(res?.content);
        if (!visibleText.trim()) {
          // 推理模型思考耗尽配额或渠道返回空字符串时，触发 fallback 容灾，绝不渲染空气泡
          throw new Error("模型返回空内容（可能因推理思考耗尽 token 或上游抖动）");
        }
        this._setModelHealth(attempt.providerId, attempt.model, "online", Date.now() - t0, "");
        return res && typeof res === "object"
          ? { ...res, _providerId: attempt.providerId, _model: attempt.model }
          : res;
      } catch (err) {
        if (controller?.signal?.aborted) throw err; // 仅房间级急停立即终止
        this._setModelHealth(attempt.providerId, attempt.model, "offline", Date.now() - t0, err?.message || String(err));
        lastErr = err;
        const next = attempts[i + 1];
        if (next) {
          this._emit(room.id, {
            type: "member_fallback",
            memberId: memberKey(member),
            from: `${attempt.providerId}/${attempt.model}`,
            to: `${next.providerId}/${next.model}`,
            error: String(err?.message || err)
          });
        }
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastErr || new Error("no provider available");
  }

  async _callProvider(room, member, attempt, messages, signal, onDelta = null) {
    const temperature = Number(member?.persona?.traits?.temperature ?? member?.temperature ?? 0.8) || 0.8;
    const lenMode = String(room?.rules?.replyLength || "medium");
    // 拆分单次回复上限（maxTokensPerReply）与单房累计预算（roomBudgetTokens），兼容历史 maxTokensPerRoom
    // 预留思考模型缓冲空间；<think> 块会在落盘与拼装历史前彻底剥离，不造成上下文滚雪球
    const lenCap = lenMode === "short" ? 1024 : (lenMode === "medium" ? 2048 : 3072);
    const legacyPerReply = Number(room?.rules?.maxTokensPerRoom);
    const replyCap = Number(room?.rules?.maxTokensPerReply) || (legacyPerReply > 0 && legacyPerReply < 8192 ? legacyPerReply : 2048);
    const maxTokens = Math.min(Math.max(1024, replyCap), lenCap);
    const reasoningEffort = (room?.mode === "casual" || room?.mode === "brainstorm") ? "low" : "medium";
    if (typeof this.callLlm === "function") {
      const res = await this.callLlm({
        providerId: attempt.providerId,
        model: attempt.model,
        memberId: member?.id,
        messages,
        temperature,
        maxTokens,
        reasoningEffort,
        signal,
        onDelta
      });
      const content = String(res?.content ?? res?.text ?? "");
      return { content, usage: res?.usage || { promptTokens: 0, completionTokens: 0, totalTokens: 0 } };
    }
    if (!this.orchStore) throw new Error("未提供 orchStore 或 callLlm，无法调用 LLM");
    const provider = this.orchStore.getProviderWithSecret(attempt.providerId);
    if (!provider) throw new Error(`未找到渠道：${attempt.providerId}`);
    const result = await callProviderStreaming({
      provider,
      model: attempt.model || provider.defaultModel,
      messages,
      temperature,
      maxTokens,
      reasoningEffort,
      signal,
      onDelta
    });
    return {
      content: String(result?.content ?? ""),
      usage: result?.usage || { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
    };
  }

  // ---------------- 消息构造 ----------------

  _personaOf(member) {
    if (!member) return null;
    if (member.persona && typeof member.persona === "object") return member.persona;
    const pid = member.personaId;
    if (!pid) return null;
    if (typeof this.store?.getPersona === "function") {
      const found = this.store.getPersona(pid);
      if (found) return found;
    }
    if (typeof this.store?.listPersonas === "function") {
      const found = (this.store.listPersonas() || []).find((p) => p?.id === pid);
      if (found) return found;
    }
    return this._personaCache?.get?.(pid) || null;
  }

  _formatExpertSnapshot(snap) {
    if (!snap) return "";
    if (typeof snap === "string") return snap.trim();
    if (typeof snap === "object") {
      return [snap.name, snap.domain, snap.description].filter(Boolean).join(" · ");
    }
    return String(snap);
  }

  _getUserProfile() {
    if (typeof this.store?.getUserProfile === "function") {
      try { return this.store.getUserProfile(); } catch {}
    }
    return { name: "群主", avatar: "😎", avatarUrl: "", bio: "" };
  }

  _extractPersonaAnchor(prompt, maxChars = 220) {
    const raw = String(prompt || "").trim();
    if (!raw) return "";
    const m = raw.match(/<!--\s*anchor-start\s*-->([\s\S]*?)<!--\s*anchor-end\s*-->/i);
    if (m && m[1]) return m[1].trim().slice(0, maxChars);
    if (raw.length <= 300) return "";
    return raw.slice(0, maxChars).trim() + "…";
  }

  _formatTimeGapHint(messages = []) {
    if (!Array.isArray(messages) || messages.length < 2) return "";
    const prev = messages[messages.length - 2];
    const curr = messages[messages.length - 1];
    const tPrev = prev?.createdAt || (prev?.ts ? new Date(prev.ts).getTime() : 0);
    const tCurr = curr?.createdAt || (curr?.ts ? new Date(curr.ts).getTime() : Date.now());
    if (!tPrev || !tCurr || tCurr <= tPrev) return "";
    const gapHours = (tCurr - tPrev) / 3600000;
    if (gapHours < 4) return "";
    if (gapHours >= 24) {
      return `距离上次聊天已过去约 ${Math.round(gapHours / 24)} 天，可自然流露久别重逢的问候感。`;
    }
    return `距离上次聊天已过去约 ${Math.round(gapHours)} 小时，可自然接续上次话题。`;
  }

  _buildSystemPrompt(room, member, contextText, antiSycophancy, blind, { mentionedMe = false, hasPeerMessages = false, timeGapHint = "", recalledHistory = "" } = {}) {
    const persona = this._personaOf(member);
    const userProf = this._getUserProfile();
    const myId = memberKey(member);
    const myName = member?.displayName || member?.name || (persona?.name?.zh || persona?.name?.en) || myId || "成员";
    const personaMode = String(room?.rules?.personaMode || ((room?.mode === "casual" || room?.mode === "brainstorm") ? "immersive" : "companion"));
    const isIntimate = Boolean(room?.rules?.intimate);
    const lines = [];
    lines.push(`你是多成员讨论室「${room?.title || room?.id}」（模式：${room?.mode || "debate"}）中的固定成员，你必须始终以第一人称保持自己鲜明的专业视角与人格风格，禁止以通用 AI 助手口吻泛泛而谈。`);
    lines.push(`【你的身份】`);
    lines.push(`- 名字：${myName}`);
    const expertDesc = this._formatExpertSnapshot(member?.expertSnapshot);
    if (expertDesc) lines.push(`- 专业定位：${expertDesc}`);
    if (persona) {
      const pname = persona?.name?.zh || persona?.name?.en || "";
      const tag = persona?.tagline?.zh || persona?.tagline?.en || "";
      const traits = Array.isArray(persona?.traits) ? persona.traits.join(" / ") : "";
      if (pname) lines.push(`- 独立人格：${pname}${tag ? `（${tag}）` : ""}`);
      if (traits) lines.push(`- 性格特征：${traits}`);
      if (persona?.prompt) lines.push(`- 你的行为准则（务必严格遵守）：${persona.prompt}`);
    }
    if (member?.customPrompt) lines.push(`- 补充设定：${member.customPrompt}`);
    if (personaMode === "companion") {
      lines.push(`- 演绎模式（Companion 工作陪伴）：技术分析、代码与架构结论保持严谨清晰，仅在开场与收尾自然带出你的人格口吻，不让角色扮演喧宾夺主。`);
    } else {
      lines.push(`- 演绎模式（Immersive 全沉浸）：全程完全代入你的人格、口癖与情绪反应，不要跳出角色变成客服腔。`);
    }
    if (isIntimate) {
      lines.push(`- 🔒 当前为私密分区房间：所有对话严格保密，仅留存本房间，不外泄至其他工程房。`);
    }

    // 注入用户（群主）自定义身份与人设
    lines.push(`\n【发言人（群主）身份】`);
    lines.push(`- 称呼：${userProf.name || "群主"}（聊天时请自然称呼对方）`);
    if (userProf.bio) lines.push(`- 对方人设与背景：${userProf.bio}`);
    if (timeGapHint) lines.push(`- [时间感知] ${timeGapHint}`);

    // 注入在场其他成员名单，建立群体认知
    const peers = (room?.members || []).filter((m) => m && !m.muted && memberKey(m) !== myId);
    if (peers.length > 0) {
      lines.push(`\n【在场其他成员】`);
      for (const peer of peers) {
        const pp = this._personaOf(peer);
        const pTag = pp?.tagline?.zh || pp?.tagline?.en || "";
        const pName = peer.displayName || peer.name || memberKey(peer);
        lines.push(`- ${pName}${pTag ? `：${pTag}` : ""}`);
      }
    }

    lines.push(`\n【讨论与回复长度规则】`);
    const lenMode = String(room?.rules?.replyLength || "medium");
    if (lenMode === "short") {
      lines.push(`- 回复长度（简短群聊风）：控制在 1~2 句话（严禁超过 100 字），像真实微信群聊一样精炼自然、有梗有态度，禁止写长篇大论或列一二三四小作文！`);
    } else if (lenMode === "detailed") {
      lines.push(`- 回复长度（详尽深度）：直奔核心论据、边界条件与推演（约 250~500 字，禁止注水铺垫）。`);
    } else {
      lines.push(`- 回复长度（适中）：严禁超过 180 字，直接给结论与关键理由，不啰嗦。`);
    }
    lines.push(`- 对话记录中每条消息均以「[发言者]：内容」标明来源；你只需以「${myName}」本人的身份直接输出发言正文，严禁在开头输出 [群主] 或 [${myName}] 方括号标签，也严禁 @ 自己。`);
    const enforceMissingFacts =
      room?.mode === "debate" ||
      room?.mode === "warroom" ||
      /网页预读失败/.test(String(contextText || ""));
    if (enforceMissingFacts) {
      lines.push(`- 事实底线：若讨论的核心对象（链接/仓库/产品/数据）未提供实质内容且系统未附带预读事实卡，严禁凭空猜测或套模板下“打回/通过”结论！只允许在 80 字内写明需要群主补充的 2~3 项关键信息，并在开头标注 [缺事实]。`);
    }
    if (mentionedMe) {
      lines.push(`- 刚刚有人专门 @点名 了你（${myName}），请务必正面、具体地接住对方的话！`);
    }
    if (blind) {
      lines.push(`- 本轮为首轮盲答：你看不到其他成员本轮的回答，请从你「${myName}」的立场独立给出鲜明观点，不要等别人。`);
    } else if (hasPeerMessages) {
      lines.push(`- 你现在可以看到其他成员的发言。请直接针对某位或多位成员的具体论点展开回应、接梗、补充、质疑或反驳（可用 @对方名字 触发对方接话），推进真正的多人互动，不要各说各话！`);
    }
    if (antiSycophancy) {
      lines.push(`- 防附和铁律：严禁空泛地说“我同意楼上”“很有道理”；必须提出新的论据、反例、权衡维度或可验证质疑。`);
    }
    if (room?.rules?.allowPass !== false) {
      lines.push(`- 仅当你真的没有任何新观点、且认同当前讨论已收敛时，才单独回复 [PASS]。`);
    }
    const agendaPhase = getActiveAgendaPhase(room);
    if (agendaPhase) {
      lines.push(`\n${agendaPhase.prompt}`);
    }
    // 注入固定房间 L2/L3 长期记忆与角色个人小本本（含 KV-Safe 轮内快照锁 + 单卡记忆开关）
    const allowPersonaMem = persona?.memoryEnabled !== false;
    if (typeof this.store?.getRoomMemory === "function") {
      try {
        const curRound = Number(room?.state?.round || 0);
        let locked = this._kvMemoryCache.get(room?.id);
        if (!locked || locked.round !== curRound) {
          const mem = this.store.getRoomMemory(room?.id);
          const facts = (mem?.sharedFacts || []).slice(-12);
          const episodes = typeof this.store?.listEpisodes === "function"
            ? (this.store.listEpisodes(room?.id) || []).slice(-3)
            : [];
          const sharedLines = [];
          if (facts.length > 0) {
            sharedLines.push(`- 本房间共同约定与已知事实：`);
            for (const f of facts) sharedLines.push(`  · ${f.text}`);
          }
          if (episodes.length > 0) {
            sharedLines.push(`- 本房间往期讨论回顾：`);
            for (const ep of episodes) sharedLines.push(`  · [R${ep.round || 0}] ${ep.summary}`);
          }
          locked = { round: curRound, mem, sharedText: sharedLines.join("\n") };
          if (room?.id) this._kvMemoryCache.set(room.id, locked);
        }
        const notes = (locked.mem?.memberNotes?.[myId] || []).slice(-8);
        const globalKey = member?.personaId || member?.expertId || "";
        const globalNotes = (allowPersonaMem && !isIntimate && globalKey && typeof this.store?.getPersonaGlobalNotes === "function")
          ? (this.store.getPersonaGlobalNotes(globalKey) || []).slice(-8)
          : [];
        const starredJournals = (allowPersonaMem && !isIntimate && globalKey && typeof this.store?.listPersonaJournal === "function")
          ? (this.store.listPersonaJournal(globalKey) || []).filter((j) => j?.starred).slice(-5)
          : [];
        if (locked.sharedText || notes.length > 0 || globalNotes.length > 0 || starredJournals.length > 0) {
          lines.push(`\n【长期记忆（仅供背景参考）】`);
          if (locked.sharedText) lines.push(locked.sharedText);
          if (notes.length > 0) {
            lines.push(`- 你在本房间的个人小本本（仅你可见）：`);
            for (const n of notes) lines.push(`  · ${n.text}`);
          }
          if (globalNotes.length > 0) {
            lines.push(`- 你跨房间记住的长期记忆（来自你与对方之前在其他讨论组的经历）：`);
            for (const gn of globalNotes) lines.push(`  · ${gn.text}`);
          }
          if (starredJournals.length > 0) {
            lines.push(`- 你的星标重要手记：`);
            for (const sj of starredJournals) lines.push(`  · ★ ${sj.text}`);
          }
        }
      } catch {}
    }
    if (recalledHistory) lines.push(`\n【早期相关历史召回（FTS5）】\n${recalledHistory}`);
    if (contextText) lines.push(`\n[只读上下文（已脱敏）]\n${contextText}`);
    const anchor = this._extractPersonaAnchor(persona?.prompt || "");
    if (anchor) {
      lines.push(`\n[身份锚提醒（防 OOC）] 始终牢记你的核心人设：${anchor}`);
    }
    return lines.join("\n");
  }

  _buildChatMessages(room, messages, member, { blind, contextText, mentionedMe = false, goldfish = false }) {
    const myId = memberKey(member);
    let visible = [];
    for (const m of messages) {
      if (blind && m?.visibility === "blind" && m?.memberId && String(m.memberId) !== myId) {
        continue; // 同轮盲答互不可见
      }
      if (m?.status === "passed" || m?.status === "error") continue;
      if (m.role !== "user" && !splitThinkBlocks(m.content).content) continue;
      visible.push(m);
    }
    if (goldfish) {
      const lastUser = [...visible].reverse().find((m) => m.role === "user");
      visible = lastUser ? [lastUser] : [];
    }
    const hasPeerMessages = !goldfish && visible.some((m) => m.role !== "user" && m.memberId && String(m.memberId) !== myId);
    const timeGapHint = goldfish ? "" : this._formatTimeGapHint(visible);
    let recalledHistory = "";
    if (!goldfish && this.memoryIndex && visible.length > 30) {
      try {
        const lastUser = [...visible].reverse().find((m) => m.role === "user" && m.content);
        if (lastUser) {
          const hits = this.memoryIndex.search(lastUser.content, {
            source: "chatroom_msg",
            roomId: room?.id,
            strictRoom: true,
            includeIntimate: Boolean(room?.rules?.intimate),
            limit: 4
          });
          const recentIds = new Set(visible.slice(-30).map((m) => `room_msg:${room?.id}:${m.id}`));
          const older = hits.filter((h) => !recentIds.has(h.id));
          if (older.length > 0) {
            recalledHistory = older.map((h) => `- ${h.title}: ${String(h.content || "").slice(0, 220)}`).join("\n");
          }
        }
      } catch {}
    }
    const loreBlock = goldfish ? "" : matchLorebookEntries(room?.lorebook || [], messages);
    const goldfishBanner = goldfish
      ? "\n[🐟 金鱼盲审模式（Goldfish Blind Review）] 已清空所有前序讨论记录与立场包袱，请仅依据当前消息中的客观代码、Diff 与测试输出独立审查并指出真实风险。"
      : "";
    const sys = this._buildSystemPrompt(room, member, contextText, room?.rules?.antiSycophancy === true, blind, {
      mentionedMe,
      hasPeerMessages,
      timeGapHint,
      recalledHistory
    }) + loreBlock + goldfishBanner;
    const chat = visible.slice(-30).map((m) => {
      if (m.role === "user") {
        const uName = m.senderName || this._getUserProfile().name || "群主";
        const mNames = Array.isArray(m.mentionNames) && m.mentionNames.length
          ? m.mentionNames
          : (Array.isArray(m.mentions) ? m.mentions : []);
        const tag = mNames.length ? `（@点名：${mNames.map((n) => "@" + n).join(" ")}）` : "";
        let attText = "";
        const msgImages = [];
        if (Array.isArray(m.attachments) && m.attachments.length) {
          const textAtts = [];
          for (const a of m.attachments) {
            if (a && a.type === "image" && typeof a.dataUrl === "string" && a.dataUrl.startsWith("data:image/")) {
              if (msgImages.length < 3) msgImages.push({ name: a.name || "image.png", mimeType: a.mimeType || "image/png", dataUrl: a.dataUrl });
              textAtts.push(`[图片附件: ${a.name || "image.png"}]`);
            } else if (a) {
              textAtts.push(`[附件: ${a.name}]\n${String(a.content || "").slice(0, 6000)}`);
            }
          }
          if (textAtts.length) attText = "\n" + textAtts.join("\n\n");
        }
        const outMsg = {
          role: "user",
          content: `[${uName}]${tag}：${String(m.content || "")}${attText}`
        };
        if (msgImages.length) outMsg.images = msgImages;
        return outMsg;
      }
      const speakerName = m.memberName || m.senderName || m.memberId || "成员";
      const isSelf = m.memberId && String(m.memberId) === myId;
      if (m.hostFeedback === "skip") {
        return { role: "assistant", content: `[${speakerName}]：（群主已标记此条跑偏并折叠）` };
      }
      const cleanBody = splitThinkBlocks(m.content).content;
      const boostPrefix = m.hostFeedback === "boost" ? "[★群主重点深挖] " : "";
      return {
        role: "assistant",
        content: isSelf ? `${boostPrefix}${cleanBody}` : `${boostPrefix}[${speakerName}]：${cleanBody}`
      };
    });
    // 若最后一条是其他成员的发言，追加一条极简轮次提示，驱动大模型基于他人观点展开互动
    if (!blind && hasPeerMessages && chat.length > 0 && chat[chat.length - 1].role === "assistant") {
      const myName = member?.displayName || member?.name || myId;
      chat.push({
        role: "user",
        content: `[系统调度] 现在轮到「${myName}」发言。请立足你的身份与立场，直接回应或反驳上面其他成员的具体观点（可用 @对方名字 互动）。`
      });
    }
    return [{ role: "system", content: sys }, ...chat];
  }

  _extractPassStatus(content) {
    const text = String(content || "").trim();
    return text === "[PASS]" || /^(\[[^\]]*\]\s*)*[\s\n]*\[PASS\][\s\n]*$/i.test(text);
  }

  _usageOf(result) {
    const u = result?.usage || {};
    const promptTokens = Math.max(0, Math.floor(Number(u.promptTokens ?? u.inputTokens) || 0));
    const completionTokens = Math.max(0, Math.floor(Number(u.completionTokens ?? u.outputTokens) || 0));
    const totalTokens = Math.max(0, Math.floor(Number(u.totalTokens) || 0)) || (promptTokens + completionTokens);
    return {
      promptTokens,
      completionTokens,
      inputTokens: promptTokens,
      outputTokens: completionTokens,
      totalTokens
    };
  }

  _roomBudgetStatus(room) {
    const raw = room?.rules?.roomBudgetTokens;
    const budget = raw === undefined || raw === null ? 0 : Number(raw);
    const used = Math.max(0, (Number(room?.state?.totalInputTokens) || 0) + (Number(room?.state?.totalOutputTokens) || 0));
    if (!Number.isFinite(budget) || budget <= 0) return { exceeded: false, used, budget, capEnabled: false };
    return { exceeded: used >= budget, used, budget, capEnabled: true };
  }

  _checkRoomBudget(room, roomId) {
    if (!room) return;
    const st = this._roomBudgetStatus(room);
    if (st.exceeded) {
      this._emit(roomId, { type: "budget_exceeded", usedTokens: st.used, budgetTokens: st.budget });
      throw new Error(`本房间累计预算已用尽（${st.used} / ${st.budget} tokens），请在顶栏调高预算或重置计数`);
    }
  }

  _maybeAutoDigest(roomId) {
    try {
      const room = this.store.getRoom(roomId);
      if (!room || room?.rules?.intimate) return;
      const msgs = this.store.listMessages(roomId).filter((m) => m && m.status !== "passed" && m.status !== "error");
      if (msgs.length < 15 || msgs.length % 15 !== 0) return;
      const recent = msgs.slice(-15);
      const userLines = recent.filter((m) => m.role === "user").map((m) => String(m.content || "").trim()).filter(Boolean);
      const aiLines = recent.filter((m) => m.role === "assistant").map((m) => `${m.memberName || m.memberId}: ${String(m.content || "").replace(/\s+/g, " ").slice(0, 80)}`);
      const digest = userLines.length
        ? `阶段讨论（近15条）围绕「${userLines[userLines.length - 1].slice(0, 60)}」，要点：${aiLines.slice(-2).join("；")}`
        : `阶段讨论（近15条）要点：${aiLines.slice(-2).join("；")}`;
      if (typeof this.store?.appendEpisode === "function") {
        this.store.appendEpisode(roomId, { summary: digest.slice(0, 400), round: room?.state?.round || 0 });
      }
      if (this.memoryIndex) {
        this.memoryIndex.upsert({
          id: `auto_ep:${roomId}:${msgs.length}`,
          source: "chatroom_mem",
          roomId,
          layer: "episodic",
          importance: 0.55,
          intimate: false,
          title: `${room.title || roomId} · 自动沉淀`,
          content: digest.slice(0, 400)
        });
      }
    } catch {}
  }

  // ---------------- 用户回合 ----------------

  async runUserTurn(roomId, { content, mentions, replyTo, attachments, goldfish = false } = {}) {
    const room = this.store.getRoom(roomId);
    if (!room) throw new Error(`未找到房间：${roomId}`);

    // 预算熔断检查（全局 + 单房累计）
    if (this.orchStore && typeof this.orchStore.checkBudgetGuard === "function") {
      const guard = this.orchStore.checkBudgetGuard();
      if (guard?.open) {
        this._emit(roomId, { type: "budget_blocked", reason: guard.reason });
        throw new Error(`预算熔断开启，拒绝执行本回合：${guard.reason}`);
      }
    }
    this._checkRoomBudget(room, roomId);

    // 脱敏并清洗用户附件（支持多模态图片 dataUrl，拦截 .env / 私钥等敏感文件）
    const safeAttachments = [];
    for (const att of (Array.isArray(attachments) ? attachments.slice(0, 5) : [])) {
      const fname = String(att?.name || "file.txt").trim();
      if (isBlockedContextFile(fname)) continue;
      if (att?.type === "image" && typeof att?.dataUrl === "string" && /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(att.dataUrl)) {
        if (att.dataUrl.length <= 2 * 1024 * 1024) {
          safeAttachments.push({
            type: "image",
            name: fname,
            mimeType: String(att.mimeType || "image/png"),
            size: Number(att.size) || att.dataUrl.length,
            dataUrl: att.dataUrl
          });
        }
        continue;
      }
      const body = sanitizeContextText(String(att?.content || "").slice(0, 20000));
      safeAttachments.push({ type: "text", name: fname, size: Number(att?.size) || body.length, content: body });
    }

    // 无论成员当前是否在思考，先把用户消息立刻落盘并广播！绝不吞掉用户插话或 @所有人
    const turnSeq = (room?.state?.turnSeq || 0) + 1;
    const resolved = resolveRoomMentions(room, mentions, content);
    const userProf = this._getUserProfile();
    const userMsg = this.store.appendMessage(roomId, {
      role: "user",
      senderType: "user",
      senderName: userProf.name || "群主",
      avatar: userProf.avatar || "😎",
      avatarUrl: userProf.avatarUrl || "",
      content: sanitizeContextText(String(content || "")),
      mentions: resolved.mentions,
      mentionNames: resolved.mentionNames,
      attachments: safeAttachments,
      replyTo: replyTo || null,
      turn: turnSeq,
      createdAt: Date.now()
    });
    this._emit(roomId, { type: "user_message", message: userMsg });

    // 如果当前已有回合正在思考：排队等待其结束后紧接着自动回应用户刚发的消息，绝不丢弃！
    const pending = this._runningTurns.get(roomId);
    const work = pending
      ? pending.catch(() => {}).then(() => this._runAfterUserMsg(roomId, { turnSeq, resolved, goldfish }))
      : this._runAfterUserMsg(roomId, { turnSeq, resolved, goldfish });

    let tracked = null;
    tracked = work.finally(() => {
      if (this._runningTurns.get(roomId) === tracked) this._runningTurns.delete(roomId);
    });
    this._runningTurns.set(roomId, tracked);
    return tracked;
  }

  async _runAfterUserMsg(roomId, { turnSeq, resolved, goldfish = false }) {
    const room = this.store.getRoom(roomId);
    if (!room) throw new Error(`未找到房间：${roomId}`);

    const controller = new AbortController();
    this._abortControllers.set(roomId, controller);

    const blindRound1 = room?.rules?.blindRound1 === true && (room?.state?.round || 0) === 0 && resolved.mentions.length === 0;
    try {
      const evidenceBlocks = [];
      const allMsgs = this.store.listMessages(roomId) || [];
      const lastUser = [...allMsgs].reverse().find((m) => m.role === "user" && m.content);
      if (room?.rules?.autoFetchUrls !== false && !room?.rules?.intimate && lastUser) {
        const pf = await prefetchUrlsFromText(lastUser.content, { sanitize: sanitizeContextText });
        if (pf.items.length) {
          this._emit(roomId, { type: "url_prefetch", items: pf.items });
          if (pf.contextBlock) evidenceBlocks.push(pf.contextBlock);
        }
      }
      if (!room?.rules?.intimate && lastUser?.content) {
        const stackEv = collectStackTraceEvidence(lastUser.content, room?.workspacePath, {
          isBlockedFile: isBlockedContextFile,
          sanitize: sanitizeContextText
        });
        if (stackEv.ok) {
          evidenceBlocks.push(stackEv.block);
          this._emit(roomId, { type: "evidence_attached", kind: "stack_trace", count: stackEv.count });
        }
      }
      if (room?.rules?.gitDiffMode && !room?.rules?.intimate) {
        const diffEv = collectGitDiffEvidence(room?.workspacePath, {
          mode: room.rules.gitDiffMode,
          isBlockedFile: isBlockedContextFile,
          sanitize: sanitizeContextText
        });
        if (diffEv.ok) {
          evidenceBlocks.push(diffEv.block);
          this._emit(roomId, { type: "evidence_attached", kind: "git_diff", summary: diffEv.summary });
        }
      }
      const prefetchedContext = evidenceBlocks.join("\n\n");
      let result = await this._executeRound(roomId, {
        turnSeq,
        blind: blindRound1,
        mentions: resolved.mentions,
        contextRefs: room?.contextRefs,
        workspacePath: room?.workspacePath,
        extraContextText: prefetchedContext,
        goldfish
      });
      // 首轮结束后、进入 autoCrossDiscuss 第 2 轮前检查缺事实刹车
      const mf = detectMissingFacts(result.messages);
      if (
        blindRound1 &&
        room?.rules?.autoCrossDiscuss === true &&
        !controller.signal.aborted &&
        !result.converged &&
        (result.speakers || []).length >= 2 &&
        mf.shouldPause
      ) {
        this._emit(roomId, {
          type: "paused_missing_facts",
          missingCount: mf.missingCount,
          total: mf.total,
          hint: `首轮有 ${mf.missingCount}/${mf.total} 位成员反馈缺少关键事实，已自动暂停第 2 轮，避免空转。请补充背景或附件后再继续。`,
        });
        return { ...result, pausedForMissingFacts: true };
      }
      // 首轮盲答揭牌后，若开启 autoCrossDiscuss 且未急停、成员>=2，自动衔接一轮互相交锋讨论
      if (
        blindRound1 &&
        room?.rules?.autoCrossDiscuss === true &&
        !controller.signal.aborted &&
        !result.converged &&
        (result.speakers || []).length >= 2
      ) {
        result = await this._executeRound(roomId, {
          turnSeq,
          blind: false,
          mentions: [],
          contextRefs: room?.contextRefs,
          workspacePath: room?.workspacePath,
          extraContextText: prefetchedContext
        });
      }
      return result;
    } finally {
      if (this._abortControllers.get(roomId) === controller) this._abortControllers.delete(roomId);
    }
  }

  // ---------------- 下一轮 ----------------

  async runNextRound(roomId) {
    const room = this.store.getRoom(roomId);
    if (!room) throw new Error(`未找到房间：${roomId}`);
    if (this.orchStore && typeof this.orchStore.checkBudgetGuard === "function") {
      const guard = this.orchStore.checkBudgetGuard();
      if (guard?.open) throw new Error(`预算熔断开启：${guard.reason}`);
    }
    this._checkRoomBudget(room, roomId);
    const pending = this._runningTurns.get(roomId);
    if (pending) return pending;

    const turnSeq = (room?.state?.turnSeq || 0) + 1;
    const promise = this._executeRound(roomId, {
      turnSeq,
      blind: false,
      mentions: [],
      contextRefs: room?.contextRefs,
      workspacePath: room?.workspacePath
    });
    const tracked = promise.finally(() => {
      if (this._runningTurns.get(roomId) === tracked) this._runningTurns.delete(roomId);
    });
    this._runningTurns.set(roomId, tracked);
    return tracked;
  }

  // ---------------- 自主多轮群聊（哈基米自己聊 N 轮，随时可急停） ----------------

  async runAutoChat(roomId, { rounds = 3 } = {}) {
    const room = this.store.getRoom(roomId);
    if (!room) throw new Error(`未找到房间：${roomId}`);
    if (this.orchStore && typeof this.orchStore.checkBudgetGuard === "function") {
      const guard = this.orchStore.checkBudgetGuard();
      if (guard?.open) throw new Error(`预算熔断开启：${guard.reason}`);
    }
    // 与 runNextRound 使用同一套单房累计预算硬检查，避免"再来一轮耗尽、再来三轮却能答"
    this._checkRoomBudget(room, roomId);
    const maxR = Math.max(1, Math.min(6, Number(rounds) || 3));

    // 若本房已有进行中的轮次，排队等待其结束后再按本次 rounds 参数继续，避免丢弃本次入参
    const pending = this._runningTurns.get(roomId);
    const base = pending ? pending.catch(() => {}) : Promise.resolve();

    const run = base.then(async () => {
      const controller = new AbortController();
      this._abortControllers.set(roomId, controller);
      try {
        let lastRes = null;
        let stoppedByBudget = false;
        for (let i = 0; i < maxR; i++) {
          if (controller.signal.aborted) break;
          if (this.orchStore && typeof this.orchStore.checkBudgetGuard === "function") {
            const guard = this.orchStore.checkBudgetGuard();
            if (guard?.open) {
              this._emit(roomId, { type: "budget_blocked", reason: guard.reason });
              break;
            }
          }
          const curRoom = this.store.getRoom(roomId);
          const budgetState = this._roomBudgetStatus(curRoom);
          if (budgetState.exceeded) {
            stoppedByBudget = true;
            this._emit(roomId, { type: "budget_exceeded", usedTokens: budgetState.used, budgetTokens: budgetState.budget });
            break;
          }
          const turnSeq = (curRoom?.state?.turnSeq || 0) + 1;
          lastRes = await this._executeRound(roomId, {
            turnSeq,
            blind: false,
            mentions: [],
            contextRefs: curRoom?.contextRefs,
            workspacePath: curRoom?.workspacePath
          });
          if (lastRes?.stoppedByBudget) stoppedByBudget = true;
          if (lastRes?.converged || lastRes?.aborted || stoppedByBudget) break;
        }
        if (lastRes && typeof lastRes === "object") return { ...lastRes, stoppedByBudget };
        return { stoppedByBudget, messages: this.store.listMessages(roomId) };
      } finally {
        if (this._abortControllers.get(roomId) === controller) this._abortControllers.delete(roomId);
      }
    });

    const tracked = run.finally(() => {
      if (this._runningTurns.get(roomId) === tracked) this._runningTurns.delete(roomId);
    });
    this._runningTurns.set(roomId, tracked);
    return tracked;
  }

  // ---------------- 单轮执行核心 ----------------

  async _executeRound(roomId, { turnSeq, blind, mentions, contextRefs, workspacePath, extraContextText = "", goldfish = false }) {
    const room = this.store.getRoom(roomId);
    const round = (room?.state?.round || 0) + 1;
    const messages = this.store.listMessages(roomId);

    const ctx = loadReadOnlyContext(contextRefs, workspacePath || room?.workspacePath);
    if (extraContextText) {
      ctx.text = ctx.text ? `${ctx.text}\n\n${extraContextText}` : extraContextText;
    }
    if (ctx.blocked.length > 0) {
      this._emit(roomId, { type: "context_blocked", blocked: ctx.blocked });
    }

    const speakers = selectSpeakers(room, messages, { mentions, isBlindRound1: blind === true });
    this._emit(roomId, { type: "round_started", round, blind, speakers: speakers.map((s) => memberKey(s)) });
    if (speakers.length === 0) {
      this._storeRoomState(roomId, round, "idle", turnSeq);
      return { round, speakers: [], messages: this.store.listMessages(roomId), converged: false };
    }

    const controller = this._abortControllers.get(roomId) || new AbortController();
    this._abortControllers.set(roomId, controller);

    const mentionSet = new Set(normalizeMentions(mentions));
    const results = [];
    const errors = [];
    // 盲答并行并发；非盲答串行接力（concurrency = 1），让后发言的成员实时看到前面成员刚说的话并展开互相讨论
    const concurrency = blind ? 4 : 1;
    const queue = [...speakers];
    const followUpEnabled = !blind && room?.rules?.followUpMentions !== false;
    let followUpsUsed = 0;
    let budgetStopped = false;
    const spokenInRound = new Set();
    const MAX_FOLLOW_UPS = 2; // 防死循环：单轮最多触发 2 次哈基米互 @ 追麦，且每人每轮最多发言 1 次
    const worker = async () => {
      while (queue.length > 0 && !controller.signal.aborted && !budgetStopped) {
        const member = queue.shift();
        const mid = memberKey(member);
        const liveBudget = this._roomBudgetStatus(this.store.getRoom(roomId));
        if (liveBudget.exceeded) {
          budgetStopped = true;
          this._emit(roomId, { type: "budget_exceeded", usedTokens: liveBudget.used, budgetTokens: liveBudget.budget });
          break;
        }
        const mName = member.displayName || member.name || mid;
        const persona = this._personaOf(member);
        const pName = persona?.name?.zh || persona?.name?.en || "";
        const mentionedMe =
          member._followUpMentioned === true ||
          mentionSet.has("__all__") ||
          mentionSet.has("all") ||
          mentionSet.has("所有人") ||
          mentionSet.has(mid.toLowerCase()) ||
          mentionSet.has(mName.toLowerCase());
        try {
          this._emit(roomId, {
            type: "member_start",
            memberId: mid,
            senderName: mName,
            model: member.modelBinding?.model || ""
          });
          // 非盲答实时重读最新消息流，确保同轮后发言者立刻看到前发言者的观点
          const latestMessages = blind ? messages : this.store.listMessages(roomId);
          const chatMessages = this._buildChatMessages(room, latestMessages, member, {
            blind,
            contextText: ctx.text,
            mentionedMe,
            goldfish
          });
          const started = Date.now();
          let lastEmitAt = 0;
          const onDelta = blind ? null : (delta, fullText) => {
            const nowTs = Date.now();
            if (nowTs - lastEmitAt < 80) return;
            lastEmitAt = nowTs;
            this._emit(roomId, {
              type: "member_delta",
              memberId: mid,
              senderName: mName,
              avatar: member.avatar || persona?.avatar || "",
              color: member.color || persona?.color || "",
              round,
              content: splitThinkBlocks(fullText).content
            });
          };
          const res = await this._invokeMember(room, member, chatMessages, controller, onDelta);
          const { content: strippedRaw, reasoning: extractedReasoning } = splitThinkBlocks(res.content);
          const passed = room?.rules?.allowPass !== false && this._extractPassStatus(strippedRaw);
          if (!passed && !strippedRaw.trim()) {
            throw new Error("模型思考耗尽输出配额，正文为空");
          }
          const cleanContent = sanitizeContextText(strippedRaw);
          spokenInRound.add(mid);
          const record = this.store.appendMessage(roomId, {
            role: "assistant",
            senderType: "hagemi",
            memberId: mid,
            memberName: mName,
            senderName: mName,
            personaName: pName,
            avatar: member.avatar || persona?.avatar || "",
            avatarUrl: member.avatarUrl || "",
            color: member.color || persona?.color || "",
            content: cleanContent,
            ...(extractedReasoning ? { reasoning: sanitizeContextText(extractedReasoning).slice(0, 4000) } : {}),
            status: passed ? "passed" : "ok",
            visibility: blind ? "blind" : "public",
            triggerReason: member._triggerReason || "",
            round,
            turn: turnSeq,
            model: member.modelBinding?.model || "",
            providerId: member.modelBinding?.providerId || "",
            modelInfo: {
              providerId: member.modelBinding?.providerId || "",
              model: member.modelBinding?.model || ""
            },
            latencyMs: Date.now() - started,
            usage: this._usageOf(res),
            createdAt: Date.now()
          });
          results.push(record);
          // 二期：0-LLM 三层正交评测自动入账
          try {
            if (this.evalStore && typeof this.evalStore.recordMessageEval === "function") {
              this.evalStore.recordMessageEval({
                roomId,
                mode: room?.mode || "debate",
                slot: member.slot || undefined,
                member,
                message: record,
                prevMessages: latestMessages
              });
            }
          } catch {}
          this._emit(roomId, { type: "member_message", message: record });
          // 按 billingMode 记录用量并写入主节省账本
          this._recordUsage(roomId, member, res, record.status, { durationMs: record.latencyMs });
          // 每满 15 条非私密消息后台轻量自动沉淀
          this._maybeAutoDigest(roomId);
          // 哈基米互相 @ 自动追麦：若回复中 @ 了另一位未静音成员且尚未排队，立即追加其接话
          if (followUpEnabled && !passed && followUpsUsed < MAX_FOLLOW_UPS) {
            const peerMentions = resolveRoomMentions(room, [], record.content);
            if (!peerMentions.mentionAll && peerMentions.mentions.length > 0) {
              for (const targetId of peerMentions.mentions) {
                if (followUpsUsed >= MAX_FOLLOW_UPS) break;
                if (targetId === mid) continue; // 不自己 @ 自己
                const targetMember = (room.members || []).find((m) => memberKey(m) === targetId && !m.muted && !m.disabled);
                if (!targetMember) continue;
                const alreadyQueued = queue.some((q) => memberKey(q) === targetId);
                if (!alreadyQueued && !spokenInRound.has(targetId)) {
                  queue.push({ ...targetMember, _followUpMentioned: true, _triggerReason: "交叉反驳接力" });
                  followUpsUsed++;
                }
              }
            }
          }
        } catch (err) {
          const aborted = controller.signal.aborted;
          errors.push({ memberId: mid, error: String(err?.message || err), aborted });
          if (!aborted) {
            // 落盘一条清晰可读的错误气泡，绝不留空气泡
            const errRec = this.store.appendMessage(roomId, {
              role: "assistant",
              senderType: "hagemi",
              memberId: mid,
              memberName: mName,
              senderName: mName,
              personaName: pName,
              avatar: member.avatar || persona?.avatar || "",
              avatarUrl: member.avatarUrl || "",
              color: member.color || persona?.color || "",
              content: `⚠️ 本轮发言失败：${String(err?.message || err)}（可点下方「🔄 重说」重试或更换模型）`,
              status: "error",
              visibility: "public",
              triggerReason: member._triggerReason || "",
              round,
              turn: turnSeq,
              model: member.modelBinding?.model || "",
              providerId: member.modelBinding?.providerId || "",
              createdAt: Date.now()
            });
            this._emit(roomId, { type: "member_message", message: errRec });
          }
          this._emit(roomId, {
            type: aborted ? "member_aborted" : "member_error",
            memberId: mid,
            error: String(err?.message || err)
          });
          if (aborted) break;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, speakers.length) }, worker));

    // 盲答统一 reveal：原地把 blind 消息升级为 public，并持久化 state.blindRevealed
    let statePatch = null;
    if (blind) {
      const revealed = this._revealBlindMessages(roomId, turnSeq);
      statePatch = { blindRevealed: true };
      this._emit(roomId, { type: "blind_revealed", count: revealed });
    }

    // 收敛检测：本轮全员 [PASS]（且没有错误）
    const roundMessages = this.store.listMessages(roomId).filter((m) => m.round === round && m.role === "assistant");
    const allPassed = roundMessages.length > 0 && roundMessages.every((m) => m.status === "passed");
    const converged = allPassed && errors.length === 0;

    if (!controller.signal.aborted && room?.rules?.structuredAgenda === true && results.length > 0 && !detectMissingFacts(roundMessages).shouldPause) {
      const nextStep = nextAgendaStep(room);
      statePatch = { ...(statePatch || {}), agendaStep: nextStep };
      const nextPhase = getActiveAgendaPhase({ ...room, state: { ...(room.state || {}), agendaStep: nextStep } });
      if (nextPhase) this._emit(roomId, { type: "agenda_phase_changed", phase: nextPhase });
    }

    this._storeRoomState(roomId, round, controller.signal.aborted ? "aborted" : (converged ? "converged" : "discussing"), turnSeq, statePatch);

    if (converged) {
      this._emit(roomId, { type: "converged", round });
    }
    if (controller.signal.aborted) {
      this._emit(roomId, { type: "round_aborted", round });
    }
    this._emit(roomId, { type: "round_done", round, converged });

    return {
      round,
      speakers: speakers.map((s) => memberKey(s)),
      messages: this.store.listMessages(roomId),
      converged,
      aborted: controller.signal.aborted,
      stoppedByBudget: budgetStopped,
      errors
    };
  }

  _revealBlindMessages(roomId, turnSeq) {
    if (typeof this.store.revealBlindMessages === "function") {
      return this.store.revealBlindMessages(roomId, turnSeq);
    }
    const all = this.store.listMessages(roomId);
    let count = 0;
    for (const m of all) {
      if (m?.visibility === "blind" && m?.turn === turnSeq) {
        this.store.truncateMessagesFrom(roomId, m.id);
        this.store.appendMessage(roomId, { ...m, visibility: "public" });
        count++;
      }
    }
    return count;
  }

  _storeRoomState(roomId, round, status, turnSeq, extra = null) {
    try {
      this.store.updateRoomMeta(roomId, (room) => ({
        ...room,
        state: { ...(room.state || {}), round, status, turnSeq, ...(extra || {}) }
      }));
    } catch { /* 状态写入失败不阻塞主流程 */ }
  }

  _recordUsage(roomId, member, res, status, extra = {}) {
    try {
      const room = this.store.getRoom(roomId);
      const billingMode = room?.billingMode || "direct";
      const usage = this._usageOf(res);
      if (typeof this.store?.updateRoomMeta === "function") {
        this.store.updateRoomMeta(roomId, (r) => ({
          ...r,
          state: {
            ...(r.state || {}),
            totalInputTokens: (Number(r.state?.totalInputTokens) || 0) + usage.inputTokens,
            totalOutputTokens: (Number(r.state?.totalOutputTokens) || 0) + usage.outputTokens
          }
        }));
      }
      const providerId = extra.providerId || res?._providerId || member?.modelBinding?.providerId || "";
      const model = extra.model || res?._model || member?.modelBinding?.model || "";
      this._emit(roomId, {
        type: "usage",
        billingMode,
        memberId: member?.id,
        providerId,
        model,
        status,
        usage
      });
      if (billingMode === "offload" && this.orchStore && typeof this.orchStore.recordBudgetSample === "function") {
        this.orchStore.recordBudgetSample({ tokens: usage.totalTokens, failed: status === "error" });
      }
      if (this.orchStore) {
        recordExternalUsage(this.orchStore, {
          source: "chatroom",
          role: `chatroom:${room?.mode || "discuss"}`,
          providerId,
          model,
          usage,
          durationMs: extra.durationMs ?? res?.latencyMs ?? 0,
          summary: extra.summary || `${room?.title || roomId || "chatroom"} · ${member?.displayName || member?.name || member?.id || "member"}`,
          cwd: `chatroom/${room?.id || roomId || ""}`,
          status: status === "error" ? "failed" : "completed",
          recordBudget: false
        });
      }
    } catch { /* 用量记录失败不阻塞 */ }
  }

  // ---------------- 快速单成员调用（投票 / 短判定） ----------------

  async callSingleMemberQuick(room, member, prompt, { maxTokens = 160, signal } = {}) {
    const binding = member?.modelBinding || {};
    const attempts = [
      { providerId: binding.providerId || "", model: binding.model || "" },
      { providerId: binding.fallbackProviderId || "", model: binding.fallbackModel || "" }
    ].filter((a) => a.providerId || a.model);
    if (attempts.length === 0 && this.orchStore && typeof this.orchStore.getPublicConfig === "function") {
      const pub = this.orchStore.getPublicConfig();
      const p = (pub?.providers || []).find((x) => x && x.enabled !== false);
      if (p) attempts.push({ providerId: p.id || "", model: p.defaultModel || (Array.isArray(p.models) ? p.models[0] : "") || "" });
    }
    if (attempts.length === 0) throw new Error("未找到可用渠道");
    const messages = [{ role: "user", content: String(prompt || "") }];
    let lastErr = null;
    for (const attempt of attempts) {
      try {
        if (typeof this.callLlm === "function") {
          const res = await this.callLlm({
            providerId: attempt.providerId,
            model: attempt.model,
            memberId: member?.id || member?.memberId || "",
            messages,
            temperature: 0.2,
            maxTokens,
            signal
          });
          const content = String(res?.content ?? res?.text ?? "").trim();
          if (content) return content;
          throw new Error("模型返回空内容");
        }
        if (!this.orchStore) throw new Error("未提供 orchStore 或 callLlm");
        const provider = this.orchStore.getProviderWithSecret(attempt.providerId);
        if (!provider) throw new Error(`未找到渠道：${attempt.providerId}`);
        const res = await callSingleProvider({
          provider,
          model: attempt.model || provider.defaultModel,
          messages,
          temperature: 0.2,
          maxTokens,
          signal
        });
        const content = String(res?.content ?? res?.text ?? "").trim();
        if (content) return content;
        throw new Error("模型返回空内容");
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error("投票调用失败");
  }

  // ---------------- 单条重说 ----------------

  async regenerateMessage(roomId, msgId, { providerId, model } = {}) {
    const room = this.store.getRoom(roomId);
    if (!room) throw new Error(`未找到房间：${roomId}`);
    const messages = this.store.listMessages(roomId);
    const target = messages.find((m) => m.id === msgId);
    if (!target) throw new Error(`未找到消息：${msgId}`);

    const member = room.members?.find((m) => String(m.id) === String(target.memberId)) || null;
    const binding = member?.modelBinding || {};
    const attempt = {
      providerId: providerId || binding.providerId || binding.fallbackProviderId || "",
      model: model || binding.model || binding.fallbackModel || ""
    };

    const context = messages.filter((m) => m.id !== msgId);
    const chatMessages = this._buildChatMessages(room, context, member || { id: target.memberId }, { blind: false, contextText: "" });
    const t0 = Date.now();
    const res = await this._callProvider(room, member, attempt, chatMessages, null);
    const durationMs = Date.now() - t0;

    const passed = room?.rules?.allowPass !== false && this._extractPassStatus(res.content);
    this.store.truncateMessagesFrom(roomId, msgId);
    const record = this.store.appendMessage(roomId, {
      ...target,
      id: target.id,
      role: "assistant",
      memberId: target.memberId,
      memberName: target.memberName,
      content: (() => {
        const s = splitThinkBlocks(res.content);
        if (!passed && !s.content.trim()) throw new Error("模型思考耗尽输出配额，正文为空");
        return sanitizeContextText(s.content);
      })(),
      ...(splitThinkBlocks(res.content).reasoning ? { reasoning: sanitizeContextText(splitThinkBlocks(res.content).reasoning).slice(0, 4000) } : {}),
      status: passed ? "passed" : "regenerated",
      visibility: "public",
      round: target.round,
      turn: target.turn,
      model: attempt.model,
      providerId: attempt.providerId,
      usage: this._usageOf(res),
      regeneratedAt: Date.now(),
      createdAt: Date.now()
    });
    this._emit(roomId, { type: "message_regenerated", message: record });
    this._recordUsage(roomId, member, res, record.status, {
      providerId: attempt.providerId,
      model: attempt.model,
      durationMs,
      summary: `${room?.title || roomId} · regenerate`
    });
    return record;
  }

  // ---------------- 结构化纪要 ----------------

  async summarizeRoom(roomId, { chairMemberId } = {}) {
    const room = this.store.getRoom(roomId);
    if (!room) throw new Error(`未找到房间：${roomId}`);
    const messages = this.store.listMessages(roomId);
    if (messages.length === 0) throw new Error("房间暂无消息，无法总结");

    const chair =
      room.members?.find((m) => String(m.id) === String(chairMemberId)) ||
      room.members?.find((m) => m.role === "chair" || m.isChair === true) ||
      room.members?.find((m) => m.id) || null;

    const transcript = messages
      .map((m) => `[${m.role === "user" ? "用户" : (m.memberName || m.memberId || "成员")}] ${String(m.content || "").replace(/\s+/g, " ").slice(0, 400)}`)
      .join("\n");

    const system = room?.rules?.structuredAgenda === true
      ? DECISION_CARD_PROMPT
      : [
          "你是讨论室主席，负责输出结构化会议纪要。",
          "必须只输出一个 JSON 对象，字段如下：",
          "tldr (string) 一句话结论；",
          "consensus (array of string) 已达成共识；",
          "disagreements (array of string) 尚存分歧；",
          "actionItems (array of {owner,action}) 行动项；",
          "ruleCandidates (array of string) 可沉淀为避坑规则的建议。"
        ].join("\n");

    const attempt = {
      providerId: chair?.modelBinding?.providerId || "",
      model: chair?.modelBinding?.model || ""
    };
    const t0 = Date.now();
    const res = await this._callProvider(room, chair, attempt, [
      { role: "system", content: system },
      { role: "user", content: `请总结以下讨论记录：\n\n${transcript}` }
    ], null);
    this._recordUsage(roomId, chair, res, "completed", {
      providerId: attempt.providerId,
      model: attempt.model,
      durationMs: Date.now() - t0,
      summary: `${room?.title || roomId} · summarize`
    });

    const visibleSummaryRaw = splitThinkBlocks(res.content).content;
    const summary = this._parseSummary(visibleSummaryRaw, messages);
    const decisionCard = room?.rules?.structuredAgenda === true ? parseDecisionCard(visibleSummaryRaw) : null;
    const saved = this.store.appendSummary(roomId, {
      ...summary,
      ...(decisionCard ? { decisionCard } : {}),
      roomId,
      chairMemberId: chair?.id || chair?.memberId || null,
      round: room?.state?.round || 0,
      createdAt: Date.now()
    });
    // 自动沉淀 L2 往期片段与 L3 共识事实（私密分区房间绝不外泄规则候选或写入跨房索引）
    try {
      const isIntimate = Boolean(room?.rules?.intimate);
      if (typeof this.store?.appendEpisode === "function" && summary.tldr) {
        this.store.appendEpisode(roomId, { summary: summary.tldr, round: room?.state?.round || 0 });
      }
      if (!isIntimate && decisionCard?.adrNote && typeof this.store?.addSharedFact === "function") {
        this.store.addSharedFact(roomId, `[ADR] ${decisionCard.adrNote}`, "adr", { layer: "knowledge", importance: 0.85 });
      }
      if (typeof this.store?.addSharedFact === "function" && Array.isArray(summary.consensus)) {
        for (const c of summary.consensus.slice(0, 3)) {
          if (c && String(c).trim()) {
            this.store.addSharedFact(roomId, String(c).trim(), "summary", { layer: "knowledge", importance: 0.75 });
          }
        }
      }
      this.invalidateMemoryCache(roomId);
      if (this.memoryIndex && summary.tldr) {
        this.memoryIndex.upsert({
          id: `room_sum:${roomId}:${saved.id}`,
          source: "chatroom_mem",
          roomId,
          layer: "knowledge",
          importance: 0.8,
          intimate: isIntimate,
          title: `${room.title || roomId} · 纪要`,
          content: summary.tldr
        });
      }
    } catch {}
    this._emit(roomId, { type: "summary_created", summaryId: saved.id });
    return saved;
  }

  _parseSummary(content, messages) {
    let parsed = null;
    const text = String(content || "");
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      try { parsed = JSON.parse(jsonMatch[0]); } catch { parsed = null; }
    }
    if (!parsed) parsed = this._localSummary(messages);
    const asArr = (v) => (Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : JSON.stringify(x))) : []);
    const asActions = (v) => (Array.isArray(v)
      ? v.map((x) => (x && typeof x === "object" ? { owner: String(x.owner || ""), action: String(x.action || x.text || JSON.stringify(x)) } : { owner: "", action: String(x) }))
      : []);
    return {
      tldr: String(parsed.tldr || parsed.tlDr || "（无结论）").slice(0, 2000),
      consensus: asArr(parsed.consensus),
      disagreements: asArr(
        Array.isArray(parsed.disagreements) && parsed.disagreements.length > 0
          ? parsed.disagreements
          : (Array.isArray(parsed.openDisputes)
              ? parsed.openDisputes.map((d) => (typeof d === "string"
                  ? d
                  : `${d?.topic || ""}（正：${d?.pro || ""} / 反：${d?.con || ""} / 验：${d?.verifyAction || ""}）`))
              : [])
      ),
      actionItems: asActions(parsed.actionItems),
      ruleCandidates: asArr(parsed.ruleCandidates)
    };
  }

  /** LLM 输出不可解析时的 0-LLM 兜底纪要 */
  _localSummary(messages) {
    const userMsgs = messages.filter((m) => m.role === "user");
    const aiMsgs = messages.filter((m) => m.role === "assistant");
    const passed = aiMsgs.filter((m) => m.status === "passed");
    const tldr = userMsgs.length > 0
      ? `围绕「${String(userMsgs[0].content || "").slice(0, 60)}」等 ${userMsgs.length} 个议题，共 ${aiMsgs.length} 条成员发言${passed.length > 0 ? `，其中 ${passed.length} 条 [PASS] 收敛` : ""}。`
      : `共 ${aiMsgs.length} 条成员发言。`;
    return {
      tldr,
      consensus: passed.length === aiMsgs.length && aiMsgs.length > 0
        ? ["全员 [PASS]，讨论已收敛。"]
        : [],
      disagreements: aiMsgs.length > 1 ? ["各成员立场详见原文（自动兜底纪要，未启用 LLM 解析）。"] : [],
      actionItems: [],
      ruleCandidates: []
    };
  }
}

export default ChatroomEngine;
