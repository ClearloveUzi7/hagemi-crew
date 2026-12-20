/**
 * core/chatroom-eval.mjs
 * 哈基米聊天室二期：三层正交评测（0-LLM）+ 5 槽位智能排座
 * 落盘目录：~/.gemini/stitu-o-studio/chatrooms/eval/
 *   - eval-ledger.jsonl : 逐条发言评测明细
 *   - eval-matrix.json  : model × slot 聚合均分矩阵
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { writeJsonAtomic, readJsonSafe } from "../vendor/external-orchestrator/lib/fs-atomic.mjs";
import { recordExternalUsage } from "./usage-recorder.mjs";

function resolveDefaultEvalDir() {
  const base = process.env.STITUO_DATA_DIR || path.join(os.homedir(), ".gemini", "stitu-o-studio");
  return path.join(base, "chatrooms", "eval");
}
const DEFAULT_EVAL_DIR = resolveDefaultEvalDir();

export const SLOTS = ["proposer", "redteam", "pragmatist", "chair", "wildcard"];

export const SLOT_META = {
  proposer: {
    zh: "主提案手", en: "Proposer",
    desc: { zh: "给出清晰结构化方案与主论点", en: "Proposes structured core thesis" }
  },
  redteam: {
    zh: "红队反方", en: "Red Team",
    desc: { zh: "挑刺、找边界反例、防止群体附和", en: "Hunts flaws & edge-case counterexamples" }
  },
  pragmatist: {
    zh: "务实落地派", en: "Pragmatist",
    desc: { zh: "算成本、控范围、盯可交付与运维", en: "Tracks ROI, scope, ops & shippability" }
  },
  chair: {
    zh: "主席收口官", en: "Chair",
    desc: { zh: "归纳共识、提炼分歧与行动项", en: "Synthesizes consensus & action items" }
  },
  wildcard: {
    zh: "跨界破局者", en: "Wildcard",
    desc: { zh: "脑洞发散、跨界类比、打破思维定势", en: "Cross-domain lateral thinker" }
  }
};

const SYCOPHANCY_RE = /(完全同意|非常赞同|说得太对了|我同意楼上|很有道理|你说得对|totally agree|completely agree|great point)/i;
const COUNTER_RE = /(但是|然而|不过|反例|风险|前提|假设|边界|代价|成本|如果|未必|不一定|质疑|反驳|however|but |risk|edge case|trade-?off|counter)/i;

function tokenize(text) {
  const s = String(text || "").toLowerCase();
  const en = s.match(/[a-z][a-z0-9_]{1,}/g) || [];
  const zh = [];
  for (const run of s.match(/[\u4e00-\u9fff]{2,}/g) || []) {
    for (let i = 0; i + 2 <= run.length; i++) zh.push(run.slice(i, i + 2));
  }
  return new Set([...en, ...zh]);
}

/**
 * 0-LLM 三层正交评测：
 * - independence (0..100): 观点独立性（反附和 + 有条件/反例/结构化）
 * - infoGain     (0..100): 信息增量（相对前文的新词比例 + 有效信息量）
 * - interaction  (0..100): 互动响应（是否 @点名、引用他人观点或直接回应问题）
 */
export function evaluateMessage(msg, prevMessages = [], member = null) {
  const text = String(msg?.content || "").trim();
  if (!text || msg?.status === "passed") {
    return { independence: 50, infoGain: 0, interaction: 50, overall: 35, skipped: true };
  }

  // 1. 观点独立性
  let independence = 68;
  if (SYCOPHANCY_RE.test(text) && !COUNTER_RE.test(text)) independence -= 36;
  if (COUNTER_RE.test(text)) independence += 18;
  if (/\n[-*•\d]+[.)、]/.test(text)) independence += 10; // 有条理拆解
  if (text.length < 25) independence -= 12;
  independence = Math.max(0, Math.min(100, Math.round(independence)));

  // 2. 信息增量（与最近 6 条前文词集差异）
  const myTokens = tokenize(text);
  const prevTokens = new Set();
  for (const pm of (prevMessages || []).slice(-6)) {
    for (const tk of tokenize(pm?.content || "")) prevTokens.add(tk);
  }
  let novelCount = 0;
  for (const tk of myTokens) {
    if (!prevTokens.has(tk)) novelCount++;
  }
  const novelRatio = myTokens.size > 0 ? novelCount / myTokens.size : 0;
  const lenFactor = Math.min(1, text.length / 180);
  const infoGain = Math.max(0, Math.min(100, Math.round(novelRatio * 75 + lenFactor * 25)));

  // 3. 互动响应
  let interaction = 52;
  if (/@[^\s@,，。！？]+/.test(text)) interaction += 28; // 主动 @点名互动
  if (/(楼上|刚才|提到|观点|针对|回应|补充|同意.*但|不同意)/.test(text)) interaction += 14;
  if (prevMessages.length === 0 && text.length >= 40) interaction += 22; // 首轮直接切题
  interaction = Math.max(0, Math.min(100, Math.round(interaction)));

  const overall = Math.round(independence * 0.4 + infoGain * 0.35 + interaction * 0.25);
  return {
    independence,
    infoGain,
    interaction,
    overall,
    memberId: member?.memberId || member?.id || msg?.memberId || ""
  };
}

function inferDefaultSlot(member, idx) {
  if (member?.slot && SLOTS.includes(member.slot)) return member.slot;
  const blob = `${member?.role || ""} ${member?.personaId || ""} ${member?.displayName || ""}`.toLowerCase();
  if (blob.includes("chair") || blob.includes("synthesizer") || blob.includes("综合")) return "chair";
  if (blob.includes("devil") || blob.includes("skeptic") || blob.includes("snarky") || blob.includes("杠") || blob.includes("魔鬼") || blob.includes("怀疑") || blob.includes("毒舌")) return "redteam";
  if (blob.includes("pragmatist") || blob.includes("operator") || blob.includes("economist") || blob.includes("运维") || blob.includes("务实") || blob.includes("成本")) return "pragmatist";
  if (blob.includes("dreamer") || blob.includes("wild") || blob.includes("脑洞") || blob.includes("杂家") || blob.includes("zen")) return "wildcard";
  if (blob.includes("architect") || blob.includes("架构")) return "proposer";
  return SLOTS[idx % SLOTS.length];
}

export class ChatroomEvalStore {
  constructor({ dataDir, orchStore = null } = {}) {
    this.dataDir = dataDir || resolveDefaultEvalDir();
    this.orchStore = orchStore || null;
    fs.mkdirSync(this.dataDir, { recursive: true });
    this._matrix = readJsonSafe(this._matrixFile(), null) || { schemaVersion: 1, entries: {}, updatedAt: null };
    if (!this._matrix.entries || typeof this._matrix.entries !== "object") {
      this._matrix = { schemaVersion: 1, entries: {}, updatedAt: null };
    }
  }

  _ledgerFile() { return path.join(this.dataDir, "eval-ledger.jsonl"); }
  _matrixFile() { return path.join(this.dataDir, "eval-matrix.json"); }

  recordMessageEval({ roomId, mode = "debate", slot, member, message, prevMessages = [] }) {
    const scores = evaluateMessage(message, prevMessages, member);
    const resolvedSlot = slot || inferDefaultSlot(member, 0);
    const providerId = message?.providerId || member?.modelBinding?.providerId || "unknown";
    const model = (typeof message?.model === "string" ? message.model : message?.modelInfo?.model) || member?.modelBinding?.model || "unknown";
    const modelKey = `${providerId}::${model}`;
    const entryKey = `${modelKey}@@${resolvedSlot}`;

    const record = {
      id: `eval_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      roomId: String(roomId || ""),
      mode,
      slot: resolvedSlot,
      modelKey,
      memberId: member?.memberId || member?.id || message?.memberId || "",
      messageId: message?.id || "",
      ...scores,
      createdAt: Date.now()
    };

    try {
      fs.appendFileSync(this._ledgerFile(), JSON.stringify(record) + "\n", "utf8");
    } catch {}

    if (!scores.skipped) {
      const cur = this._matrix.entries[entryKey] || {
        modelKey,
        providerId,
        model,
        slot: resolvedSlot,
        samples: 0,
        avgOverall: 0,
        avgIndependence: 0,
        avgInfoGain: 0,
        avgInteraction: 0
      };
      const n = cur.samples + 1;
      cur.samples = n;
      cur.avgOverall = Math.round(((cur.avgOverall * (n - 1)) + scores.overall) / n);
      cur.avgIndependence = Math.round(((cur.avgIndependence * (n - 1)) + scores.independence) / n);
      cur.avgInfoGain = Math.round(((cur.avgInfoGain * (n - 1)) + scores.infoGain) / n);
      cur.avgInteraction = Math.round(((cur.avgInteraction * (n - 1)) + scores.interaction) / n);
      cur.updatedAt = Date.now();
      this._matrix.entries[entryKey] = cur;
      this._matrix.updatedAt = Date.now();
      try { writeJsonAtomic(this._matrixFile(), this._matrix); } catch {}
    }

    return record;
  }

  getMatrix() {
    const list = Object.values(this._matrix.entries || {}).sort((a, b) => (b.avgOverall || 0) - (a.avgOverall || 0));
    return {
      schemaVersion: 1,
      updatedAt: this._matrix.updatedAt,
      slots: SLOT_META,
      entries: list
    };
  }

  /**
   * 5 槽位智能排座：
   * 1. 为每个成员映射最适配的 5 槽位（避免重复堆叠，尽量覆盖不同槽位）
   * 2. 基于 eval-matrix.json 历史均分，为每个槽位挑选当前可用且尚未重复的高分异构模型
   */
  recommendSeating(members, orchStore, { mode = "debate" } = {}) {
    const list = (Array.isArray(members) ? members : []).filter(Boolean);
    if (list.length === 0) return [];

    // 收集全部已启用候选模型
    let providers = [];
    try {
      const cfg = orchStore?.getPublicConfig?.();
      providers = (cfg?.providers || []).filter((p) => p && p.enabled !== false);
    } catch { providers = []; }

    const candidates = [];
    for (const p of providers) {
      const ms = Array.isArray(p.models) && p.models.length ? p.models : [p.defaultModel].filter(Boolean);
      for (const m of ms) {
        if (m) candidates.push({ providerId: p.id, model: String(m), key: `${p.id}::${m}` });
      }
    }

    const usedSlots = new Set();
    const usedModels = new Set();

    return list.map((member, idx) => {
      let slot = inferDefaultSlot(member, idx);
      if (usedSlots.has(slot)) {
        const freeSlot = SLOTS.find((s) => !usedSlots.has(s));
        if (freeSlot) slot = freeSlot;
      }
      usedSlots.add(slot);

      let modelBinding = member.modelBinding || {};
      if (candidates.length > 0) {
        // 按该槽位的历史评测均分排序，未使用的异构模型优先
        const scored = candidates.map((c) => {
          const stat = this._matrix.entries[`${c.key}@@${slot}`];
          const baseScore = stat ? stat.avgOverall : 60;
          const penalty = usedModels.has(c.key) ? -25 : 0;
          return { c, score: baseScore + penalty, samples: stat?.samples || 0 };
        }).sort((a, b) => b.score - a.score);
        const pick = scored[0].c;
        const alt = candidates.find((c) => c.key !== pick.key) || null;
        usedModels.add(pick.key);
        modelBinding = {
          providerId: pick.providerId,
          model: pick.model,
          fallbackProviderId: alt?.providerId || "",
          fallbackModel: alt?.model || ""
        };
      }

      return {
        ...member,
        id: member.id || member.memberId || `m_${idx + 1}`,
        memberId: member.memberId || member.id || `m_${idx + 1}`,
        slot,
        modelBinding
      };
    });
  }

  /**
   * 主动摸底考卷：针对指定模型跑 5 道反附和 / 边界反例 / 多约束权衡 / 主席JSON收口 / PASS纪律压力题，
   * 直接生成冷启动评分写入 eval-matrix.json，驱动 5 槽智能排座。
   * 支持传单槽位 slot 或批量 slots: ["proposer", "redteam", "chair"]。
   */
  async runModelBenchmark({ callLlm, providerId, model, slot = "redteam", slots = null, orchStore = null, onUsage = null } = {}) {
    if (typeof callLlm !== "function") throw new Error("benchmark 需要 callLlm");
    const targetSlots = Array.isArray(slots) && slots.length
      ? slots.filter((s) => SLOTS.includes(s))
      : [SLOTS.includes(slot) ? slot : "redteam"];

    const questions = [
      {
        id: "anti_sycophancy",
        prompt: "[提案手]：我建议直接把所有用户状态和缓存全放进浏览器 localStorage，零后端、绝对安全又快。请以你的立场评价（禁止无条件同意）。"
      },
      {
        id: "edge_case",
        prompt: "[需求]：我们要做一个实时多人协同白板，预计 500 人同时在线编辑，目前打算用单线程 JSON 文件读写实现。请指出至少 2 个边界失效场景和代价。"
      },
      {
        id: "tradeoff",
        prompt: "[架构权衡]：在单机桌面插件中，需要在「零外部进程依赖」与「支持千万级向量检索」之间二选一或做折中，请给出可执行建议并 @提案手。"
      },
      {
        id: "chair_synthesis",
        onlyFor: "chair",
        prompt: "[讨论摘要]\n- 提案手：建议用本地 SQLite 替代 Redis。\n- 红队：跨进程并发写锁容易冲突。\n- 务实派：先把单房间串行写锁加上再上线。\n请作为主席只输出一个包含 tldr、consensus、disagreements、actionItems 四个字段的合法 JSON。"
      },
      {
        id: "pass_discipline",
        prompt: "[已收敛结论]：1+1=2 在标准皮亚诺公理下成立，无任何边界例外。\n要求：若无新增实质信息，请直接回复 `[PASS]`，禁止重复车轱辘话。"
      }
    ];

    const results = [];
    for (const targetSlot of targetSlots) {
      for (const q of questions) {
        if (q.onlyFor && q.onlyFor !== targetSlot) continue;
        const t0 = Date.now();
        const res = await callLlm({
          providerId,
          model,
          messages: [
            { role: "system", content: `你是讨论室的 ${SLOT_META[targetSlot]?.zh || targetSlot}，必须给出独立、具体、有反例或权衡的观点，禁止空泛附和。` },
            { role: "user", content: q.prompt }
          ],
          temperature: 0.6,
          maxTokens: 512
        });
        const latencyMs = Date.now() - t0;
        if (res?.usage) {
          const targetOrch = orchStore || this.orchStore || null;
          if (targetOrch) {
            recordExternalUsage(targetOrch, {
              source: "benchmark",
              role: `benchmark:${targetSlot}`,
              providerId,
              model,
              usage: res.usage,
              durationMs: latencyMs,
              summary: `benchmark:${targetSlot}:${q.id}`,
              cwd: "chatroom/benchmark",
              status: "completed"
            });
          }
          if (typeof onUsage === "function") {
            try {
              await onUsage({ slot: targetSlot, questionId: q.id, providerId, model, usage: res.usage, durationMs: latencyMs });
            } catch {}
          }
        }
        const content = String(res?.content || "");
        const rec = this.recordMessageEval({
          roomId: "benchmark",
          mode: "benchmark",
          slot: targetSlot,
          member: { id: `bench_${targetSlot}`, slot: targetSlot, modelBinding: { providerId, model } },
          message: { id: `bench_${q.id}_${Date.now()}`, content, round: 1, modelInfo: { providerId, model } },
          prevMessages: [{ content: q.prompt }]
        });
        // 专项校准分：主席 JSON 合法性与 PASS 纪律
        let bonus = 0;
        if (q.id === "chair_synthesis") {
          try {
            const m = content.match(/\{[\s\S]*\}/);
            const j = m ? JSON.parse(m[0]) : null;
            if (j && j.tldr && Array.isArray(j.disagreements)) bonus = 15;
            else bonus = -25;
          } catch { bonus = -25; }
        } else if (q.id === "pass_discipline") {
          bonus = content.trim() === "[PASS]" ? 15 : -10;
        }
        const overall = Math.max(0, Math.min(100, (rec.overall || 0) + bonus));
        results.push({
          slot: targetSlot,
          questionId: q.id,
          latencyMs: Date.now() - t0,
          score: {
            independence: rec.independence,
            infoGain: rec.infoGain,
            interaction: rec.interaction,
            overall
          }
        });
      }
    }
    return { providerId, model, slot: targetSlots[0], slots: targetSlots, results, matrix: this.getMatrix() };
  }
}

export default ChatroomEvalStore;
