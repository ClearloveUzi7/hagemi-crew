#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { OrchestratorStore } from "../lib/store.mjs";
import { readUncollectedRuns } from "../lib/background-runs.mjs";
import { isExternalModel } from "../lib/external-model-guard.mjs";
import { normalizeReinforceMode } from "../lib/reinforce-mode.mjs";

const DATA_DIR = process.env.EXTERNAL_ORCHESTRATOR_DATA_DIR
  ? path.resolve(process.env.EXTERNAL_ORCHESTRATOR_DATA_DIR)
  : path.join(process.env.USERPROFILE || os.homedir(), ".gemini", "external-orchestrator");
const DEDUP_FILE = path.join(DATA_DIR, "reinforce-dedup.json");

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

function shouldSkipSameTurn(input) {
  try {
    const cid = String(input.conversationId || input.conversation_id || "").trim();
    const step = input.initialNumSteps ?? input.initial_num_steps;
    if (!cid || step === undefined || step === null) return false;
    const key = `${cid}:${step}`;
    let state = {};
    if (fs.existsSync(DEDUP_FILE)) {
      state = JSON.parse(fs.readFileSync(DEDUP_FILE, "utf8")) || {};
    }
    if (state.lastKey === key) return true;
    fs.mkdirSync(path.dirname(DEDUP_FILE), { recursive: true });
    const tmp = `${DEDUP_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ lastKey: key, updatedAt: Date.now() }), "utf8");
    fs.renameSync(tmp, DEDUP_FILE);
    return false;
  } catch {
    return false;
  }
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

function buildTierMessage(mode, names, extra) {
  const ch = `${names}${extra}`;
  if (mode === "supreme") {
    return (
      `[哈基米 · 极核零耗] 外接渠道：${ch}。` +
      `① 主脑只负责定方案、精准派单与对抗性终审：严禁 edit/write（哪怕1行）、禁通读 >150 行单文件/多文件/长日志、禁自跑构建单测或调耗额内置子代理；` +
      `② 陌生代码先派 bulk-scan 呈报地图，整包派发「编码+自测+异构初审」两轮闭环（大任务 background:true 防超时）；` +
      `③ 回传硬限 ≤20 行（文件/diff要点/退出码/真实行号，禁贴全文），主脑可定向抽查 ≤80 行复核，FAIL 与通过并存即打回；` +
      `④ 扫描/文档类优先低价或免费外接模型，编码/评审才用高阶外接。`
    );
  }
  if (mode === "collab") {
    return (
      `[哈基米 · 强力协作] 外接渠道：${ch}。` +
      `禁主脑大段写代码或通读多文件/>150行单文件！由主脑定方案拆解目标，通过 so_worker_execute / so_worker_generate 全量外派检索、修改、测试并派异构模型交叉审计；` +
      `要求外派回传 ≤25 行摘要（文件清单+diff要点+退出码），主脑精准抽查拍板验收。`
    );
  }
  // mode === "smart"
  return (
    `[哈基米 · 智能按需] 外接渠道：${ch}。` +
    `涉及多文件读写、重构、排错、审计或长文时，优先用 so_worker_execute / so_worker_generate 外派执行，主脑抽查验收。`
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

    // 1. 调度总开关休眠时直接静默退出
    if (cfg.worker?.enabled === false) {
      return emit();
    }

    // 2. 仅保护原生主模型额度；当前会话已切到外接自定义模型时直接跳过
    if (isExternalModel(input)) {
      return emit();
    }

    // 3. 归一化四档模式（自动兼容旧 6 档配置）；关闭档不算作任何提醒
    const mode = normalizeReinforceMode(cfg.worker?.reinforceMode, cfg.worker?.perTurnReinforce);
    if (mode === "off") return emit();

    // 4. 跳过斜杠命令与明确短确认句（"好的"/"收到"等不应被后台任务提醒打扰）
    const userText = String(input.lastUserInput || input.prompt || "").trim();
    if (/^\s*\/(compact|learn|auto-continue|plan|grill-me|swarm|bro)\b/i.test(userText)) {
      return emit();
    }
    if (userText && isHardTrivial(userText)) return emit();

    // 5. 未收割后台任务提醒（仅面向协作开启的原生主模型会话）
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

    // 6. 检查是否有可用外接渠道 + 同轮去重
    const enabledProviders = (cfg.providers || []).filter((p) => p && p.enabled !== false);
    if (!enabledProviders.length) return emit();
    if (shouldSkipSameTurn(input)) return emit();

    const names = enabledProviders.slice(0, 3).map((p) => p.name || p.id).join(" / ");
    const extra = enabledProviders.length > 3 ? ` 等 ${enabledProviders.length} 个` : "";

    // 7. 真正把协作约束推入 injectSteps
    inject(buildTierMessage(mode, names, extra));
    return emit();
  } catch {
    process.stdout.write("{}\n");
  }
}

main();
