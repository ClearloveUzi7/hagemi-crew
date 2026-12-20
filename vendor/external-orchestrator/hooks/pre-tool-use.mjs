#!/usr/bin/env node
/**
 * PreToolUse 硬闸门（工具级拦截，配合「极核零耗 / supreme」档位）。
 *
 * 背景：回合级 PreInvocation 提示只能「劝」主脑别自己动手，无法阻止它真的
 * 调用 edit_file / write_file。本 Hook 在工具调用前执行：
 *   - 档位为 supreme 且目标工具属于「主脑禁用写工具」→ 输出 deny 硬拦截，
 *     并附改走 so_worker_execute 的指引；
 *   - 其余情况输出 {} 放行（fail-open，任何异常都不阻塞正常工具调用）。
 *
 * 逃生门：环境变量 EXTERNAL_ORCHESTRATOR_PRETOOL_GUARD=off 可临时关闭闸门。
 * 违规记录：DATA_DIR/tool-guard-violations.jsonl（追加，供控制台审计）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeReinforceMode } from "../lib/reinforce-mode.mjs";
import { isExternalModel } from "../lib/external-model-guard.mjs";

const DATA_DIR = process.env.EXTERNAL_ORCHESTRATOR_DATA_DIR
  ? path.resolve(process.env.EXTERNAL_ORCHESTRATOR_DATA_DIR)
  : path.join(process.env.USERPROFILE || os.homedir(), ".gemini", "external-orchestrator");

/** supreme 档位下主脑禁用的写工具（外派 worker 经独立 CLI 进程执行，不经此 Hook）。 */
const BLOCKED_TOOLS = new Set([
  "edit_file",
  "write_file",
  "write_to_file",
  "multi_edit",
  "multi_edit_file",
  "multi_replace_file_content",
  "replace_file_content",
  "create_file"
]);

function emit(obj) {
  process.stdout.write(JSON.stringify(obj || {}));
}

function readStdin(timeoutMs = 4000) {
  return new Promise((resolve) => {
    let buf = "";
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(buf); } };
    const timer = setTimeout(finish, timeoutMs);
    process.stdin.on("data", (c) => { buf += c; });
    process.stdin.on("end", () => { clearTimeout(timer); finish(); });
    process.stdin.on("error", () => { clearTimeout(timer); finish(); });
  });
}

function pickToolName(payload) {
  if (!payload || typeof payload !== "object") return "";
  // Antigravity PreToolUse 载荷：{ toolCall: { name, args }, modelName, ... }
  const tc = payload.toolCall ?? payload.tool_call;
  if (tc && typeof tc === "object" && typeof tc.name === "string") return tc.name;
  const direct = payload.tool_name ?? payload.toolName ?? payload.name ?? payload.tool;
  if (typeof direct === "string") return direct;
  if (direct && typeof direct === "object" && typeof direct.name === "string") return direct.name;
  return "";
}

function logViolation(toolName) {
  try {
    const line = JSON.stringify({ at: new Date().toISOString(), tool: toolName, tier: "supreme", action: "deny" }) + "\n";
    fs.appendFileSync(path.join(DATA_DIR, "tool-guard-violations.jsonl"), line, "utf8");
  } catch { /* 日志失败不影响拦截 */ }
}

async function main() {
  // fail-open：任何环节出错都放行，绝不让 Hook 本身成为工具调用的故障点
  try {
    if (String(process.env.EXTERNAL_ORCHESTRATOR_PRETOOL_GUARD || "").toLowerCase() === "off") return emit({});
    let cfg = {};
    try { cfg = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "config.json"), "utf8")); } catch { return emit({}); }
    // 与 pre-invocation.mjs 对齐：外派总开关关闭时不设闸
    if (cfg.worker?.enabled === false) return emit({});
    const mode = normalizeReinforceMode(cfg.worker?.reinforceMode, cfg.worker?.perTurnReinforce);
    if (mode !== "supreme") return emit({});

    const raw = await readStdin();
    let payload = {};
    try { payload = JSON.parse(raw || "{}"); } catch { return emit({}); }
    // 与 pre-invocation.mjs 对齐：主会话为外接自定义模型时不设闸
    if (isExternalModel(payload)) return emit({});
    const toolName = pickToolName(payload);
    if (!BLOCKED_TOOLS.has(toolName)) return emit({});

    logViolation(toolName);
    emit({
      decision: "deny",
      reason: `[极核零耗硬闸门] 当前为第三档（supreme），主脑禁止直接调用 ${toolName}。` +
        `请改为派单：编码任务走 so_worker_execute / so_worker_generate（background:true），` +
        `你只负责定方案、≤80 行抽查与对抗性终审。` +
        `若外接渠道全部不可用，立即停下向用户报障，禁止私自改文件兜底。` +
        `（临时关闭：EXTERNAL_ORCHESTRATOR_PRETOOL_GUARD=off）`
    });
  } catch {
    emit({});
  }
}

main();
