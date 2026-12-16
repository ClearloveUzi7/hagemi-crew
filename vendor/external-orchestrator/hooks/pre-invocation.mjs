#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { OrchestratorStore } from "../lib/store.mjs";
import { readUncollectedRuns } from "../lib/background-runs.mjs";
import { isExternalModel } from "../lib/external-model-guard.mjs";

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

    // 未收割后台任务提醒：仅当存在已完成未收取的派单时注入，且仅面向原生模型会话
    const pending = readUncollectedRuns(path.join(DATA_DIR, "bg-uncollected.json"));
    const injectSteps = [];
    const inject = (systemMessage) => injectSteps.push({ systemMessage: { systemMessage } });
    const emit = () => process.stdout.write(JSON.stringify(injectSteps.length ? { injectSteps } : {}) + "\n");

    if (pending.length) {
      const labels = pending.map((r) => `${r.runId} (${r.status})`).join(", ");
      const ids = JSON.stringify(pending.map((r) => r.runId));
      inject(
        `[苍蓝协奏台 · 待收割后台任务] 有 ${pending.length} 条后台派单已完成尚未回收：${labels}。` +
        `请尽快调用 worker_wait(runIds: ${ids}) 收取结果，或调用 worker_cancel 清理不再需要的记录。`
      );
    }

    if (cfg.worker?.enabled === false) {
      process.stdout.write("{}\n");
      return;
    }

    if (!isExternalModel(input)) return emit();

    const mode = ["off", "smart", "always", "dual", "invincible", "supreme"].includes(cfg.worker?.reinforceMode)
      ? cfg.worker.reinforceMode
      : (cfg.worker?.perTurnReinforce === false ? "off" : "smart");
    if (mode === "off") {
      return emit();
    }

    const userText = String(input.lastUserInput || input.prompt || "").trim();
    if (/^\s*\/(compact|learn|auto-continue|plan|grill-me|swarm|bro)\b/i.test(userText)) {
      return emit();
    }

    if (mode === "smart") {
      const isTrivial = !userText
        || /^(ok|好|好的|行|收到|谢谢|thanks|thank you|继续|continue|1|2|3|a|b|c|yes|no|是|否)$/i.test(userText)
        || (userText.length < 12 && !/(改|修|查|测|写|删|加|搜|分析|重构|审计|部署|fix|edit|add|test|audit|check|build)/i.test(userText));
      const hasComplexIntent = userText.length >= 28
        || (userText.length > 0 && /(实现|重构|排查|调试|审计|修复|优化|改造|批量|对比|验证|测试|写入|脚本|接口|页面|模块|协作|哈基米|refactor|debug|audit|fix|implement|verify|test|build|search|script)/i.test(userText));
      if (isTrivial || !hasComplexIntent) {
        return emit();
      }
    }

    const enabledProviders = (cfg.providers || []).filter((p) => p && p.enabled !== false);
    if (!enabledProviders.length) {
      return emit();
    }

    if (shouldSkipSameTurn(input)) {
      return emit();
    }

    const names = enabledProviders
      .slice(0, 4)
      .map((p) => p.name || p.id)
      .join(" / ");
    const extra = enabledProviders.length > 4 ? ` 等 ${enabledProviders.length} 个` : "";

    let msg = "";
    if (mode === "supreme") {
      msg =
        `[哈基米工程队 · 极核零耗（主脑只统筹验收）] 本机已启用外部高性价比协作渠道（${names}${extra}）。` +
        `最高零耗铁律：主会话只负责统筹拆解、任务分配与最终验收决断！严禁主模型直接调用 edit_file/write_file 或内置耗额子代理（纯 browser 交互除外），严禁自己通读多文件；` +
        `所有检索（>1文件）、编码、文档与修复（哪怕只改 1 行）必须先由哈基米定方案、全部通过 so_worker_execute / so_worker_generate 分片派发外接渠道执行，并先派异构外部模型/哈基米完成交叉初审后，再呈报摘要与测试结果由主脑拍板验收。` +
        `验收纪律（不可豁免）：以对抗性挑刺姿态复核交付——先假设交付是错的；汇报中所有「文件:行号」引用必须真实存在（文件在 cwd 内、行号≤总行数），严禁编造；出现「FAIL/未通过」与「全部通过」并存即打回。`;
    } else if (mode === "invincible") {
      msg =
        `[哈基米工程队 · 无敌约束（主脑只调度）] 本机已启用外部高性价比协作渠道（${names}${extra}）。` +
        `除纯确认/问答外，禁止主模型直接大段写代码或包办分析！必须先由哈基米定方案，再将编码、检索、文档与脚本生成全部通过 so_worker_execute / so_worker_generate 派发给外接渠道执行，主会话只负责调度协调与最终抽查验收。`;
    } else if (mode === "dual") {
      msg =
        `[哈基米工程队 · 双轨交叉协作] 本机已启用外部高性价比协作渠道（${names}${extra}）。` +
        `本轮涉及代码、配置或方案改动时，必须至少拆出一步调用 so_worker_execute / so_worker_generate 派发执行，完成后再派另一路异构模型或 so_agency_summon_expert 进行独立交叉审计。`;
    } else if (mode === "always") {
      msg =
        `[哈基米工程队 · 每轮强制协作] 本机已启用外部高性价比协作渠道（${names}${extra}）。` +
        `只要本轮涉及读代码、改文件、写脚本或生成方案，必须至少拆出一步调用 so_worker_execute / so_worker_generate 派发给外接渠道执行或交叉复核，不得全部由主模型包办。`;
    } else {
      msg =
        `[哈基米工程队 · 智能协作提醒] 本机已启用外部高性价比协作渠道（${names}${extra}）。` +
        `涉及多文件修改、代码重构、日志排查、安全/质量审计或长文本生成时，优先调用 so_worker_execute / so_worker_generate 派发外接模型或 so_agency_summon_expert 协同，再由主会话抽查验收。`;
    }

    process.stdout.write(JSON.stringify({ injectSteps }) + "\n");
  } catch {
    process.stdout.write("{}\n");
  }
}

main();
