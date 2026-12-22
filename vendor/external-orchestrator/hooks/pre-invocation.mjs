#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { OrchestratorStore } from "../lib/store.mjs";
import { readUncollectedRuns } from "../lib/background-runs.mjs";
import { normalizeReinforceMode, normalizeSubagentRoute } from "../lib/reinforce-mode.mjs";

const DATA_DIR = process.env.EXTERNAL_ORCHESTRATOR_DATA_DIR
  ? path.resolve(process.env.EXTERNAL_ORCHESTRATOR_DATA_DIR)
  : path.join(process.env.USERPROFILE || os.homedir(), ".gemini", "external-orchestrator");
const DEDUP_FILE = path.join(DATA_DIR, "reinforce-dedup.json");
const STUDIO_INJECT_STATE_FILE = path.join(DATA_DIR, "studio-rules-inject.json");
const STUDIO_DATA_DIR = process.env.STITUO_DATA_DIR
  ? path.resolve(process.env.STITUO_DATA_DIR)
  : path.join(process.env.USERPROFILE || os.homedir(), ".gemini", "stitu-o-studio");
const STUDIO_RULES_FILE = path.join(STUDIO_DATA_DIR, ".agy", "rules", "rules.json");

/**
 * 读取工作台「注入会话」写入的 Skill / 项目规则（.agy/rules/rules.json）。
 * 与外接调度总开关解耦：只要用户显式注入了技能，主会话每一轮都应收到约束。
 */
function readInjectedStudioRules() {
  try {
    if (!fs.existsSync(STUDIO_RULES_FILE)) return [];
    const arr = JSON.parse(fs.readFileSync(STUDIO_RULES_FILE, "utf8"));
    if (!Array.isArray(arr)) return [];
    const isStub = (c) => /启用 Agent Skill \[[^\]]+\] \([^)]*\)，遵循其标准工作流规范执行任务。?\s*$/.test(String(c || ""));
    const byId = new Map();
    for (const r of arr) {
      if (!r || !r.id || !r.content) continue;
      const id = String(r.id);
      const isSkill = id.startsWith("skill-");
      if (!isSkill && r.storage !== "project") continue;
      const prev = byId.get(id);
      if (!prev) { byId.set(id, r); continue; }
      if (isStub(prev.content) && !isStub(r.content)) byId.set(id, r);
      else if (!isStub(prev.content) && isStub(r.content)) continue;
      else byId.set(id, r);
    }
    const ts = (r) => {
      const n = Date.parse(r.updatedAt || r.createdAt || "");
      return Number.isFinite(n) ? n : 0;
    };
    return [...byId.values()].sort((a, b) => ts(b) - ts(a));
  } catch {
    return [];
  }
}

function studioRulesSignature(rules) {
  const h = crypto.createHash("sha1");
  for (const r of rules) {
    h.update(String(r.id || ""));
    h.update("\0");
    h.update(String(r.updatedAt || r.createdAt || ""));
    h.update("\0");
    h.update(String(r.content || ""));
    h.update("\0");
  }
  return h.digest("hex");
}

/**
 * 同一会话同一份规则只注入一次（规则变更后自动重新注入），避免每个步骤重复灌入大段上下文。
 */
function shouldInjectStudioRules(input, rules) {
  const cid = String(input?.conversationId || input?.conversation_id || "").trim();
  if (!cid || !rules.length) return true;
  const sig = studioRulesSignature(rules);
  try {
    let state = {};
    if (fs.existsSync(STUDIO_INJECT_STATE_FILE)) {
      state = JSON.parse(fs.readFileSync(STUDIO_INJECT_STATE_FILE, "utf8")) || {};
    }
    if (state[cid] && state[cid].sig === sig) return false;
    const now = Date.now();
    state[cid] = { sig, ts: now };
    for (const k of Object.keys(state)) {
      if (now - (state[k]?.ts || 0) > 7 * 86400000) delete state[k];
    }
    const keys = Object.keys(state);
    if (keys.length > 200) {
      keys.sort((a, b) => (state[a]?.ts || 0) - (state[b]?.ts || 0))
        .slice(0, keys.length - 200)
        .forEach((k) => delete state[k]);
    }
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${STUDIO_INJECT_STATE_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state), "utf8");
    fs.renameSync(tmp, STUDIO_INJECT_STATE_FILE);
    return true;
  } catch {
    return true;
  }
}

function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", () => resolve(data.trim()));
    process.stdin.on("error", () => resolve(""));
  });
}

const FULL_EVERY_STEPS = 28;
const ANCHOR_EVERY_STEPS = 7;

function buildProviderSignature(enabledProviders) {
  const h = crypto.createHash("sha1");
  for (const p of enabledProviders) {
    h.update(String(p?.id || ""));
    h.update("\0");
    h.update(String(p?.name || ""));
    h.update("\0");
  }
  return `${enabledProviders.length}:${h.digest("hex").slice(0, 10)}`;
}

function loadDedupState() {
  try {
    if (!fs.existsSync(DEDUP_FILE)) return { byCid: {} };
    const parsed = JSON.parse(fs.readFileSync(DEDUP_FILE, "utf8")) || {};
    if (parsed.byCid && typeof parsed.byCid === "object") return parsed;
    return { byCid: {} };
  } catch {
    return { byCid: {} };
  }
}

function saveDedupState(state) {
  const now = Date.now();
  const byCid = state.byCid || {};
  for (const k of Object.keys(byCid)) {
    if (now - (byCid[k]?.ts || 0) > 7 * 86400000) delete byCid[k];
  }
  const keys = Object.keys(byCid);
  if (keys.length > 200) {
    keys.sort((a, b) => (byCid[a]?.ts || 0) - (byCid[b]?.ts || 0))
      .slice(0, keys.length - 200)
      .forEach((k) => delete byCid[k]);
  }
  fs.mkdirSync(path.dirname(DEDUP_FILE), { recursive: true });
  const tmp = `${DEDUP_FILE}.${process.pid}.${now}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ byCid }), "utf8");
  fs.renameSync(tmp, DEDUP_FILE);
}

/**
 * 按会话节流纯重复的分档话术：
 * - 首轮 / 档位或渠道或路线变更 / 距上次完整注入 ≥28 步：发完整版
 * - 距上次提醒 ≥7 步：发 ≤50 字短锚点
 * - 同一步重复调用或中间步：静默跳过（不节流待收割后台任务与工作台规则）
 */
function decideTierInject(input, sig, isReview, userText) {
  const cid = String(input.conversationId || input.conversation_id || "").trim();
  const rawStep = input.initialNumSteps ?? input.initial_num_steps;
  const step = rawStep !== undefined && rawStep !== null && Number.isFinite(Number(rawStep))
    ? Number(rawStep)
    : null;
  if (!cid || step === null) return { tier: "full", review: isReview };
  const reviewSig = isReview ? crypto.createHash("sha1").update(userText).digest("hex").slice(0, 12) : "";
  try {
    const state = loadDedupState();
    const prev = state.byCid[cid];
    if (prev && prev.lastStep === step) {
      return { tier: "skip", review: false };
    }
    const needFull = !prev
      || prev.sig !== sig
      || !Number.isFinite(prev.lastFullStep)
      || step < prev.lastFullStep
      || (step - prev.lastFullStep) >= FULL_EVERY_STEPS;
    const needAnchor = !needFull && (
      !Number.isFinite(prev.lastAnchorStep)
      || step < prev.lastAnchorStep
      || (step - prev.lastAnchorStep) >= ANCHOR_EVERY_STEPS
    );
    const tier = needFull ? "full" : (needAnchor ? "anchor" : "skip");
    const emitReview = Boolean(isReview && (needFull || prev?.lastReviewSig !== reviewSig));
    state.byCid[cid] = {
      sig,
      lastStep: step,
      lastFullStep: needFull ? step : prev.lastFullStep,
      lastAnchorStep: (needFull || needAnchor) ? step : prev.lastAnchorStep,
      lastReviewSig: isReview ? reviewSig : (prev?.lastReviewSig || ""),
      ts: Date.now(),
    };
    saveDedupState(state);
    return { tier, review: emitReview };
  } catch {
    return { tier: "full", review: isReview };
  }
}

function buildAnchorMessage(mode) {
  if (mode === "supreme") return "[哈基米·极核] 禁直改/通读；外派回传≤20行。";
  if (mode === "collab") return "[哈基米·协作] 大改/通读走外派；回传≤25行摘要。";
  return "[哈基米·智能] 多文件/重构/审计优先外派执行。";
}

/** 纯礼貌/单字确认：1–3 档全部跳过，防止空转派单 */
function isHardTrivial(userText) {
  if (!userText) return true;
  return /^(ok|okay|好|好的|行|可以|收到|谢谢|感谢|thanks|thank you|thx|继续|continue|1|2|3|a|b|c|yes|no|是|否|嗯|哦|知道了)[!！。.~～]*$/i.test(userText);
}

/** 轻量闲聊过滤：仅 1 档 smart 额外跳过 */
function isSoftTrivialForSmart(userText) {
  const shortNoAction = userText.length < 12 &&
    !/(改|修|查|测|写|删|加|搜|分析|重构|审计|部署|跑|优化|fix|edit|add|test|audit|check|build|run)/i.test(userText);
  const hasComplexIntent = userText.length >= 28 ||
    /(实现|重构|排查|调试|审计|修复|优化|改造|批量|对比|验证|测试|写入|脚本|接口|页面|模块|协作|哈基米|refactor|debug|audit|fix|implement|verify|test|build|search|script)/i.test(userText);
  return shortNoAction || !hasComplexIntent;
}

function buildSubagentRouteHint(route, mode) {
  const effective = mode === "supreme" ? "worker" : normalizeSubagentRoute(route, "worker");
  if (effective === "native") {
    return `允许按需使用原生 invoke_subagent（若遇 409/SubagentRoutingError 立即改走 so_worker_execute，禁止重试循环）。`;
  }
  if (effective === "auto") {
    return (
      `子代理按任务分流：批量检索、翻译、跑测试、范围明确的独立改码优先走 so_worker_execute（改码带 useWorktree:true）；` +
      `强依赖前文或需宿主独占工具的任务允许原生 invoke_subagent（多钩子环境下可能静默回落成宿主自带模型、消耗宿主额度）；` +
      `遇 409/SubagentRoutingError 立即改走 so_worker_execute，禁止重试循环。`
    );
  }
  return (
    `外接模型主会话禁用原生 invoke_subagent（多钩子环境下可能静默回落成宿主自带模型、消耗宿主额度；遇 409 亦立即切走）；` +
    `并发/审计/改码/依赖链统一走 so_worker_execute（并发 background:true、只读审计 mode:"readonly"+review:true、改码 useWorktree:true+mode:"edit"、依赖 dependsOn、自检 verifyCommand），禁止重试循环。`
  );
}

function buildTierMessage(mode, names, extra, subagentRoute = "worker") {
  const ch = `${names}${extra}`;
  const routeHint = buildSubagentRouteHint(subagentRoute, mode);
  if (mode === "supreme") {
    return (
      `[哈基米 · 极核零耗] 外接渠道：${ch}。` +
      `① 主脑只负责定方案、精准派单与对抗性终审：严禁 edit/write（哪怕1行）、禁通读 >150 行单文件/多文件/长日志、禁自跑构建单测或调耗额内置子代理；` +
      `② 陌生代码先派 bulk-scan 呈报地图，整包派发「编码+自测+异构初审」两轮闭环（大任务 background:true 防超时）；` +
      `③ 回传硬限 ≤20 行（文件/diff要点/退出码/真实行号，禁贴全文），主脑可定向抽查 ≤80 行复核，FAIL 与通过并存即打回；` +
      `④ 扫描/文档类优先低价或免费外接模型，编码/评审才用高阶外接；` +
      `⑤ 死红线：内置子代理或外派受阻时严禁静默降级为主脑自改，必须改走 so_worker_execute/so_worker_generate；外接渠道全挂则立即停下向用户报障，禁止私自调编辑工具兜底（本档已挂 PreToolUse 硬闸门，edit/write 会被直接拦截）；` +
      `⑥ ${routeHint}`
    );
  }
  if (mode === "collab") {
    return (
      `[哈基米 · 强力协作] 外接渠道：${ch}。` +
      `禁主脑大段写代码或通读多文件/>150行单文件！由主脑定方案拆解目标，通过 so_worker_execute / so_worker_generate 全量外派检索、修改、测试并派异构模型交叉审计；` +
      `要求外派回传 ≤25 行摘要（文件清单+diff要点+退出码），主脑精准抽查拍板验收。` +
      routeHint
    );
  }
  // mode === "smart"
  return (
    `[哈基米 · 智能按需] 外接渠道：${ch}。` +
    `涉及多文件读写、重构、排错、审计或长文时，优先用 so_worker_execute / so_worker_generate 外派执行，主脑抽查验收。` +
    routeHint
  );
}

async function main() {
  try {
    const raw = await readStdin();
    let input = {};
    if (raw) {
      try {
        input = JSON.parse(raw) || {};
      } catch {
        input = {};
      }
    }

    const store = new OrchestratorStore();
    const cfg = store.getPublicConfig();

    const injectSteps = [];
    const inject = (systemMessage) => injectSteps.push({ systemMessage: { systemMessage } });
    const emit = () => process.stdout.write(JSON.stringify(injectSteps.length ? { injectSteps } : {}) + "\n");

    // 0. 注入会话规则：工作台「注入会话」写入的 Skill / 项目规则，不受外接调度开关限制
    //    最新更新的规则排在最前，保证刚注入的 Skill 不会被旧规则挤出上下文预算；同会话同规则只注入一次。
    const injectedRules = readInjectedStudioRules();
    if (injectedRules.length && shouldInjectStudioRules(input, injectedRules)) {
      const MAX_PER_RULE = 8000;
      const MAX_TOTAL = 12000;
      const MAX_SECTIONS = 8;
      const sections = [];
      let used = 0;
      for (const r of injectedRules) {
        if (sections.length >= MAX_SECTIONS) break;
        const rawBody = String(r.content || "").trim();
        const body = rawBody.length > MAX_PER_RULE ? rawBody.slice(0, MAX_PER_RULE) + "\n…（已截断）" : rawBody;
        let sec = `### ${r.id}\n${body}`;
        if (sections.length && used + sec.length + 2 > MAX_TOTAL) continue;
        if (!sections.length && sec.length > MAX_TOTAL) sec = sec.slice(0, MAX_TOTAL) + "\n…（已截断）";
        sections.push(sec);
        used += sec.length + 2;
      }
      const title = sections.length < injectedRules.length
        ? `[哈基米 · 已注入会话规则（已载入 ${sections.length}/${injectedRules.length} 条）]`
        : `[哈基米 · 已注入会话规则（${sections.length} 条）]`;
      inject(
        `${title}\n` +
        `以下规则由工作台「注入会话」写入 .agy/rules/rules.json，请在本会话后续工作中持续遵循：\n\n${sections.join("\n\n")}`
      );
    }

    // 1. 调度总开关休眠时直接静默退出
    if (cfg.worker?.enabled === false) {
      return emit();
    }

    // 2. 归一化四档模式（自动兼容旧 6 档配置）；关闭档不算作任何提醒
    const mode = normalizeReinforceMode(cfg.worker?.reinforceMode, cfg.worker?.perTurnReinforce);
    if (mode === "off") return emit();

    // 3. 跳过斜杠命令与明确短确认句（"好的"/"收到"等不应被后台任务提醒打扰）
    const userText = String(input.lastUserInput || input.prompt || "").trim();
    if (/^\s*\/(compact|learn|auto-continue|plan|grill-me|swarm|bro)\b/i.test(userText)) {
      return emit();
    }
    if (userText && isHardTrivial(userText)) return emit();

    // 4. 未收割后台任务提醒（仅面向协作开启的原生主模型会话）
    const pending = readUncollectedRuns(path.join(DATA_DIR, "bg-uncollected.json"));
    if (pending.length) {
      const labels = pending.map((r) => `${r.runId} (${r.status})`).join(", ");
      const ids = JSON.stringify(pending.map((r) => r.runId));
      inject(
        `[哈基米 · 待收割后台任务] 有 ${pending.length} 条后台派单已完成尚未回收：${labels}。` +
        `请尽快调用 worker_wait(runIds: ${ids}) 收取结果，或调用 worker_cancel 清理。`
      );
    }

    // 缺失用户输入时仅保留待收割提醒，不再注入档位约束
    if (!userText) return emit();
    if (mode === "smart" && isSoftTrivialForSmart(userText)) return emit();

    // 5. 检查是否有可用外接渠道 + 按会话节流纯重复分档话术
    const enabledProviders = (cfg.providers || []).filter((p) => p && p.enabled !== false);
    if (!enabledProviders.length) return emit();
    const subagentRoute = normalizeSubagentRoute(cfg.worker?.subagentRoute, "worker");
    const sig = `${mode}|${subagentRoute}|${buildProviderSignature(enabledProviders)}`;
    const isReview = /(复核|审查|audit|review)/i.test(userText);
    const { tier, review } = decideTierInject(input, sig, isReview, userText);
    if (tier === "skip" && !review) return emit();

    const names = enabledProviders.slice(0, 3).map((p) => p.name || p.id).join(" / ");
    const extra = enabledProviders.length > 3 ? ` 等 ${enabledProviders.length} 个` : "";

    // 6. 真正把协作约束推入 injectSteps
    // 异构复核首行判词协议提醒（同轮仅发一次，不随每个工具步重复注入）
    if (review) {
      inject("[哈基米 · 异构复核判词协议] 本次请求涉及复核/审查，派发只读复核任务时请在任务描述中要求最终回复首行以 APPROVED: / CHANGES_REQUESTED (P1): / CHANGES_REQUESTED (P2): 开头；建议 worker_execute 传 mode:\"readonly\"、review:true，并设置 maxTurns/maxTotalTokens/maxCostUsd 硬预算上限，超限会返回 budget_exhausted。");
    }
    if (tier === "full") {
      inject(buildTierMessage(mode, names, extra, subagentRoute));
    } else if (tier === "anchor") {
      inject(buildAnchorMessage(mode));
    }
    return emit();
  } catch {
    process.stdout.write("{}\n");
  }
}

main();
