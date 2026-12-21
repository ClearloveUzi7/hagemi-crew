#!/usr/bin/env node
// scripts/check-prefix-budget.mjs
// 真实读取 mcp-server.mjs 的 tools/list（优先 --dump-tools），校验工具数、canonical 排序，
// 并统计 Turn-0（tools/list schema + 规则文本）估算 token 是否超预算。

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { estimateTokens, sortToolsCanonical } from "../core/mcp-tools-canonical.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function parsePositiveIntEnv(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

export const HARD_TURN0_BUDGET_TOKENS = 4000;
// Observed baseline（2026-12-21，26 工具 + 两份规则）：schemaTokens=5504 + ruleTokens=1299 = 6803
// （较上一版 6748 增加 55 tokens：worker_execute 新增 dependsOn schema 字段）
// 已超 4,000 硬预算，按路线图改为“不得超过已记录 baseline”；若需上调，必须同步更新此处与路线图。
export const RECORDED_BASELINE_TOKENS = 6803;
export const MAX_TURN0_TOKENS = parsePositiveIntEnv(
  process.env.HAGEMI_MAX_TURN0_TOKENS,
  Math.max(HARD_TURN0_BUDGET_TOKENS, RECORDED_BASELINE_TOKENS)
);
export const EXPECTED_TOOL_COUNT = parsePositiveIntEnv(process.env.HAGEMI_EXPECTED_TOOL_COUNT, 26);
export const RULE_FILES = [
  "vendor/external-orchestrator/rules/AGENTS.md",
  "vendor/azure-orbit/rules/AGENTS.md",
];

function scratchDataEnv(root) {
  const dataDir = process.env.STITUO_DATA_DIR || path.join(root, "scratch", "prefix-budget-data");
  try { fs.mkdirSync(dataDir, { recursive: true }); } catch { /* ignore */ }
  return { ...process.env, STITUO_DATA_DIR: dataDir };
}

function fetchToolsViaJsonRpc(root) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, "mcp-server.mjs")], {
      cwd: root,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: scratchDataEnv(root),
    });
    let buf = "";
    let stderrTail = "";
    const MAX_STDERR_CHARS = 4096;
    let settled = false;
    const finish = (err, tools) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        try { child.kill(); } catch { /* ignore */ }
        const tail = stderrTail.trim();
        const outErr = tail && !String(err.message || "").includes(tail)
          ? new Error(`${err.message} | stderr: ${tail}`)
          : err;
        reject(outErr);
        return;
      }
      try { child.stdin.end(); } catch { /* ignore */ }
      // stdin 关闭后 mcp-server 会走 gracefulShutdown 清理子进程树；这里仅留 2s 兜底强杀
      const killTimer = setTimeout(() => { try { child.kill(); } catch { /* ignore */ } }, 2000);
      if (typeof killTimer.unref === "function") killTimer.unref();
      resolve(tools);
    };
    const timer = setTimeout(() => finish(new Error("tools/list timeout")), 20000);
    if (child.stderr) {
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk) => {
        stderrTail += chunk;
        if (stderrTail.length > MAX_STDERR_CHARS) {
          stderrTail = stderrTail.slice(-MAX_STDERR_CHARS);
        }
      });
    }
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line) continue;
        let msg;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg.id === 1) {
          if (msg.error) {
            finish(new Error(msg.error.message || "initialize failed"));
            return;
          }
          // 严格 MCP 状态机：收到 initialize 响应后先发 notifications/initialized，再发 tools/list
          child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
          child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }) + "\n");
        } else if (msg.id === 2) {
          if (msg.error) {
            finish(new Error(msg.error.message || "tools/list failed"));
            return;
          }
          finish(null, msg.result?.tools || []);
        }
      }
    });
    child.on("error", (e) => finish(e));
    child.on("exit", (code) => { if (!settled) finish(new Error(`mcp-server exited early (code=${code})`)); });
    child.stdin.write(JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "prefix-budget", version: "1.0.0" },
      },
    }) + "\n");
  });
}

/** 优先走 mcp-server --dump-tools（不启动 SPA）；失败时回退真实 JSON-RPC 握手。 */
export async function fetchToolsFromMcpServer({ root = ROOT } = {}) {
  const dump = spawnSync(process.execPath, [path.join(root, "mcp-server.mjs"), "--dump-tools"], {
    cwd: root,
    encoding: "utf8",
    timeout: 30000,
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
    env: scratchDataEnv(root),
  });
  if (!dump.error && dump.status === 0) {
    try {
      const parsed = JSON.parse(String(dump.stdout || "").trim());
      if (Array.isArray(parsed) && parsed.length) return parsed;
    } catch { /* fall through to JSON-RPC */ }
  }
  const dumpStderr = String(dump.stderr || "").trim().slice(-2048);
  const dumpDiag = dump.error
    ? `dumpErr=${dump.error.message}`
    : `dumpStatus=${dump.status}${dumpStderr ? ` dumpStderr=${dumpStderr}` : ""}`;
  return fetchToolsViaJsonRpc(root).catch((err) => {
    throw new Error(`${err.message} [${dumpDiag}]`);
  });
}

export function isCanonicalTools(tools) {
  return JSON.stringify(tools) === JSON.stringify(sortToolsCanonical(tools));
}

export function estimateTurn0Budget(tools, rulesText, { maxTokens = MAX_TURN0_TOKENS } = {}) {
  const list = Array.isArray(tools) ? tools : [];
  const schemaText = JSON.stringify(sortToolsCanonical(list));
  const schemaBytes = Buffer.byteLength(schemaText, "utf8");
  const ruleBytes = Buffer.byteLength(String(rulesText || ""), "utf8");
  const schemaTokens = estimateTokens(schemaText);
  const ruleTokens = estimateTokens(rulesText);
  const totalTokens = schemaTokens + ruleTokens;
  return {
    ok: totalTokens <= maxTokens,
    maxTokens,
    toolCount: list.length,
    schemaBytes,
    ruleBytes,
    schemaTokens,
    ruleTokens,
    totalTokens,
  };
}

export async function collectPrefixBudgetReport({ root = ROOT } = {}) {
  const tools = await fetchToolsFromMcpServer({ root });
  if (!tools.length) throw new Error("tools/list returned 0 tools");

  const rulePaths = RULE_FILES.map((f) => path.join(root, f));
  const missingRules = RULE_FILES.filter((_, i) => !fs.existsSync(rulePaths[i]));
  if (missingRules.length) throw new Error(`missing rule file(s): ${missingRules.join(", ")}`);
  const rulesText = rulePaths.map((p) => fs.readFileSync(p, "utf8")).join("\n");
  if (!rulesText.trim()) throw new Error("rule files are empty");

  const canonical = isCanonicalTools(tools);
  const budget = estimateTurn0Budget(tools, rulesText);
  const toolCountOk = tools.length === EXPECTED_TOOL_COUNT;
  return {
    ...budget,
    ok: budget.ok && canonical && toolCountOk,
    canonical,
    expectedToolCount: EXPECTED_TOOL_COUNT,
    toolCountOk,
    hardBudgetTokens: HARD_TURN0_BUDGET_TOKENS,
    baselineTokens: RECORDED_BASELINE_TOKENS,
    overHardBudget: budget.totalTokens > HARD_TURN0_BUDGET_TOKENS,
    ruleFiles: RULE_FILES,
  };
}

export async function main() {
  const report = await collectPrefixBudgetReport();
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
