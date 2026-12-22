#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline";
import { OrchestratorStore } from "./lib/store.mjs";
import { testProvider } from "./lib/llm-client.mjs";
import { executeWorkerTask, generateOnce } from "./lib/executor.mjs";
import { applyCompactReturn } from "./lib/compact-return.mjs";
import {
  RUN_CARD_URI,
  buildInlineRunCardHtml
} from "./lib/progress-ui.mjs";
import { BackgroundRunManager } from "./lib/background-runs.mjs";
import {
  dispatchWorkerTaskBackground,
  dispatchGenerateBackground
} from "./lib/executor.mjs";
import {
  getSidebarToolDefinition,
  getSidebarResourceDefinition,
  getSidebarResourceUri,
  handleSidebarToolCall,
  buildSidebarResourceReadResult
} from "./lib/sidebar-nav.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
function readPluginVersion() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "plugin.json"), "utf8"));
    return String(raw?.version || "1.6.3");
  } catch {
    return "1.6.3";
  }
}
const PLUGIN_VERSION = readPluginVersion();
const store = new OrchestratorStore();
const bgRuns = new BackgroundRunManager();

// 同步调用宽限：快速任务保持同步返回完整结果，长任务超宽限后返回 runId 避免客户端超时状态撕裂
const SYNC_GRACE_MS = (() => {
  const n = Number(process.env.EXTERNAL_ORCHESTRATOR_SYNC_GRACE_MS);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 30000) : 15000;
})();

async function runWithSyncGrace(dispatchResult, store) {
  if (!dispatchResult || dispatchResult.background !== true || !dispatchResult.runId) {
    return applyCompactReturn(dispatchResult, store);
  }
  const runId = dispatchResult.runId;
  const job = bgRuns.jobs.get(runId);
  if (!job) return applyCompactReturn(dispatchResult, store);

  let timer = null;
  const timeoutPromise = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ __syncGraceTimeout: true }), SYNC_GRACE_MS);
    timer.unref?.();
  });
  let outcome;
  try {
    outcome = await Promise.race([
      job.donePromise.then(() => ({ __syncGraceDone: true })),
      timeoutPromise
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (outcome && outcome.__syncGraceDone) {
    const wt = job.result?.worktree || job.worktree || store?.getRun?.(runId)?.worktree || null;
    const result = job.result || {
      runId,
      status: job.status,
      error: job.error || "后台任务执行失败",
      ...(wt ? { worktree: wt } : {}),
      durationMs: job.finishedAt ? Math.max(0, job.finishedAt - job.startedAt) : 0
    };
    return applyCompactReturn({ ...result, runId: result.runId || runId }, store);
  }

  const progress = store.getProgressRunDetail?.(runId) || null;
  return applyCompactReturn({
    ...dispatchResult,
    runId,
    status: "running",
    background: true,
    step: Number(progress?.step || 0),
    maxSteps: Number(progress?.maxSteps || dispatchResult.maxSteps || 0),
    currentAction: String(progress?.currentAction || "后台执行中"),
    elapsedMs: Math.max(0, Date.now() - Number(dispatchResult.startedAt || Date.now())),
    message: `任务仍在后台执行 (${runId})，已返回 runId 避免状态撕裂；请调用 worker_wait / so_worker_wait(runIds: ["${runId}"]) 获取结果，或 worker_cancel / so_worker_cancel(runIds: ["${runId}"]) 取消。`
  }, store);
}

const TOOLS = [
  {
    name: "worker_list_models",
    description: "列出已配置的外部模型渠道（密钥已脱敏）、可用模型、角色路由配置、断路器实时状态以及控制台链接。",
    inputSchema: {
      type: "object",
      properties: {}
    }
  },
  {
    name: "worker_execute",
    description: "将多步代码编写、文件阅读/修改、文本批处理或命令检查任务委派给外部执行手模型（如 DeepSeek / OpenAI 兼容渠道），自动完成多步工具调用并返回改动摘要。长任务/并发任务建议传 background:true 立即后台派发并拿 runId，之后用 worker_wait / so_worker_wait 查询结果、worker_cancel / so_worker_cancel 取消；未开启 background 时短任务同步返回，超过宽限会自动转为后台运行并返回 runId。反委派边界：单文件 15 行以内的极小微调、强依赖当前对话隐式上下文的修改、或一步即可直接回答的小问题请由主规划手直接完成，勿过度外派。",
    inputSchema: {
      type: "object",
      required: ["task", "cwd"],
      properties: {
        task: { type: "string", description: "清晰具体的执行指令与完成标准（续聊时直接写追问或纠偏指令）" },
        cwd: { type: "string", description: "工作目录绝对路径，执行手工具被限制在此目录内（除非全局允许越界）" },
        background: { type: "boolean", description: "可选：true 时立即后台派发并返回 runId，长任务/并发任务建议开启；随后用 worker_wait(runIds) 或 so_worker_wait(runIds) 查询结果，用 worker_cancel(runIds) 或 so_worker_cancel(runIds) 取消" },
        profile: { type: "string", description: "路由角色名（如 default / coder / fast / reasoner），省略则用默认角色" },
        provider: { type: "string", description: "可选：显式指定渠道 ID（会优先尝试该渠道，失败再按路由 fallback）" },
        model: { type: "string", description: "可选：显式指定模型 ID" },
        mode: { type: "string", enum: ["readonly", "edit", "full"], description: "工具权限：readonly 仅只读探索；edit 可读写改文件；full 额外允许执行终端命令" },
        contextFiles: { type: "array", items: { type: "string" }, description: "可选：最多 5 个相对 cwd 的文件路径，预加载给执行手作为起始上下文" },
        maxSteps: { type: "number", description: "可选：最大工具循环步数（建议省略以自动使用控制台配置的 defaultMaxSteps，默认 100；上限受 config.worker.maxStepsLimit 限制，默认 500）" },
        maxTurns: { type: "number", description: "可选：硬预算轮数上限（仅显式传入 >0 时生效，与 maxSteps 取较小值；省略时不额外截断，直接遵循控制台配置的 maxSteps）。达到上限且模型仍请求工具调用时立即中止并返回 budget_exhausted" },
        maxTotalTokens: { type: "number", description: "可选：硬预算累计 Token 上限（>0 生效）。每轮 LLM 返回并累计 usage 后校验，达到/超过即中止并返回 budget_exhausted" },
        maxCostUsd: { type: "number", description: "可选：硬预算费用上限（美元，>0 生效）。按渠道 pricing 逐轮累计估算费用，超限即中止并返回 budget_exhausted" },
        review: { type: "boolean", description: "可选：只读复核模式（mode 需为 readonly）。开启后强制最终回复首行输出 APPROVED: / CHANGES_REQUESTED (P1): / CHANGES_REQUESTED (P2): 判词，并在返回中附带 reviewVerdict" },
        systemHint: { type: "string", description: "可选：主规划手给执行手的额外约束提示" },
        resumeRunId: { type: "string", description: "可选：传入近期派单的 runId（默认 15 分钟内有效）无缝续聊并保留上下文与缓存；严格继承原权限与写域，禁止提权" },
        allowedPaths: { type: "array", items: { type: "string" }, description: "可选：相对 cwd 的写域白名单 Glob（如 ['src/auth/**', 'tests/auth.test.js']），仅限制写操作、不限制读取" },
        verifyCommand: { type: "string", description: "可选：执行后自检门禁命令（如 'node --check index.js' 或 'npm test'），改完文件后由沙箱自动执行，失败则喂回报错让外部模型自修" },
        maxFixRounds: { type: "number", description: "可选：配合 verifyCommand 使用的最大自动修复轮次（默认 1，上限 3）" },
        useWorktree: { type: "boolean", description: "可选：true 时从仓库 HEAD 创建独立 Git worktree 隔离执行（默认 false）；完成后自动收集 patch 应用到主仓库，冲突/失败/中止时保留 worktree 供排查；当前仅支持 edit/full 模式" },
        dependsOn: {
          type: "array",
          items: { type: "string" },
          maxItems: 8,
          description: "可选：前置 runId 列表（最多 8 个）；所有前置完成后才派发，任一失败/自检未通过即拒绝并返回 DEPENDENCY_* 错误码"
        }
      }
    },
    _meta: {
      ui: { resourceUri: RUN_CARD_URI }
    }
  },
  {
    name: "worker_generate",
    description: "使用外部模型执行单轮快速文本/代码生成、总结、翻译或分析（不读写本地文件系统）。长耗时/并发任务建议传 background:true 立即后台派发并拿 runId，之后用 worker_wait / so_worker_wait 查询结果、worker_cancel / so_worker_cancel 取消；未开启 background 时超过宽限会自动转为后台运行并返回 runId。",
    inputSchema: {
      type: "object",
      required: ["prompt"],
      properties: {
        prompt: { type: "string", description: "用户输入内容" },
        system: { type: "string", description: "可选系统提示词" },
        profile: { type: "string", description: "可选路由角色名" },
        provider: { type: "string", description: "可选指定渠道 ID" },
        model: { type: "string", description: "可选指定模型 ID" },
        background: { type: "boolean", description: "可选：true 时立即后台派发并返回 runId；随后用 worker_wait(runIds) 或 so_worker_wait(runIds) 查询结果，用 worker_cancel(runIds) 或 so_worker_cancel(runIds) 取消" },
        temperature: { type: "number", description: "可选温度参数" },
        maxTokens: { type: "number", description: "可选最大输出 token 数" },
        maxTurns: { type: "number", description: "可选：硬预算轮数上限（单轮生成规范化为 >=1，不触发轮数中止）" },
        maxTotalTokens: { type: "number", description: "可选：硬预算 Token 上限（>0 生效）。单轮返回并累计 usage 后达到/超过即中止并返回 budget_exhausted" },
        maxCostUsd: { type: "number", description: "可选：硬预算费用上限（美元，>0 生效）。按渠道 pricing 估算本轮费用，超限即中止并返回 budget_exhausted" },
        useWorktree: { type: "boolean", description: "保留参数：worker_generate 不读写本地文件、也没有 cwd，不支持 worktree 隔离（传 true 会返回 WORKTREE_UNSUPPORTED）；文件隔离请用 worker_execute" }
      }
    },
    _meta: {
      ui: { resourceUri: RUN_CARD_URI }
    }
  },
  {
    name: "worker_test_provider",
    description: "测试指定外部模型渠道的连通性与响应延迟。",
    inputSchema: {
      type: "object",
      required: ["provider"],
      properties: {
        provider: { type: "string", description: "渠道 ID（如 deepseek / local-gateway）" },
        model: { type: "string", description: "可选：测试用的特定模型 ID" }
      }
    }
  },
  {
    name: "worker_history",
    description: "查看外部执行手的近期任务记录列表，或根据 runId 查看某次执行的完整工具调用轨迹与摘要。",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "返回最近几条记录（默认 15）" },
        runId: { type: "string", description: "可选：传入特定 runId 获取完整详细记录" }
      }
    }
  },
  {
    name: "worker_cancel",
    description: "主动中止后台派单，或清理已完成但不再需要收取的提醒。",
    inputSchema: {
      type: "object",
      required: ["runIds"],
      properties: {
        runIds: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          description: "需要中止或清理的后台任务 runId 列表（可传 1 个或多个）"
        },
        reason: { type: "string", description: "可选：中止原因说明" }
      },
      additionalProperties: false
    }
  },
  {
    name: "worker_wait",
    description: "等待并回收一个或多个后台派发任务（background: true）的执行结果。支持 mode='any'（任一完成即返回先验收）或 mode='all'（全部完成返回）；超时不报错，直接返回已完成结果与仍在跑任务的实时步数与进度。",
    inputSchema: {
      type: "object",
      required: ["runIds"],
      properties: {
        runIds: {
          type: "array",
          items: { type: "string" },
          description: "需要等待或查询的后台任务 runId 列表（可传 1 个或多个）"
        },
        mode: {
          type: "string",
          enum: ["all", "any"],
          description: "等待策略：all=等全部结束或超时（默认）；any=任意一个完成即刻返回，便于流式验收"
        },
        timeoutSec: {
          type: "number",
          description: "本次最多等待秒数（默认 30，范围 0~120，0 表示立即返回当前快照不阻塞）；超时不报错"
        },
        includeTrace: {
          type: "boolean",
          description: "可选：是否在结果中包含完整工具调用轨迹 trace（默认 false 以节省上下文）"
        }
      }
    }
  },
  {
    name: "worker_progress_api",
    description: "思图工作台实时进度 UI 内部接口（仅对 MCP App 可见）。",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["list", "detail"] },
        payload: { type: "object" }
      }
    },
    _meta: {
      ui: { visibility: ["app"] }
    }
  }
];

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

function sendResponse(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function sendError(id, code, message, data) {
  send({ jsonrpc: "2.0", id, error: { code, message, ...(data !== undefined ? { data } : {}) } });
}

async function dispatchTool(name, args = {}) {
  switch (name) {
    case "worker_list_models": {
      const cfg = store.getPublicConfig();
      const masterEnabled = cfg.worker?.enabled !== false;
      return {
        ...cfg,
        masterEnabled,
        status: masterEnabled ? "active" : "paused",
        ...(masterEnabled
          ? {}
          : {
              notice: "思图工作台总开关当前已关闭（休眠模式），外部执行手派单已暂停，请由主脑直接完成当前任务。"
            }),
        breakerStates: store.getBreakerStates(),
        configPath: store.configPath,
        sidecarLink: "[思图工作台](sidecar://external-orchestrator/console/)"
      };
    }
    case "worker_execute":
      if (args.background === true) {
        return applyCompactReturn(dispatchWorkerTaskBackground(store, bgRuns, { ...args, ignoreMasterSwitch: false }), store);
      }
      return await runWithSyncGrace(dispatchWorkerTaskBackground(store, bgRuns, { ...args, ignoreMasterSwitch: false }), store);
    case "worker_generate":
      if (args.background === true) {
        return applyCompactReturn(dispatchGenerateBackground(store, bgRuns, { ...args, ignoreMasterSwitch: false }), store);
      }
      return await runWithSyncGrace(dispatchGenerateBackground(store, bgRuns, { ...args, ignoreMasterSwitch: false }), store);
    case "worker_cancel":
      return bgRuns.cancel(store, args);
    case "worker_wait": {
      const waited = await bgRuns.wait(store, args);
      if (waited && Array.isArray(waited.results)) {
        return { ...waited, results: waited.results.map((r) => applyCompactReturn(r, store)) };
      }
      return waited;
    }
    case "worker_test_provider":
      return await testProvider(store, args.provider, args.model);
    case "worker_history":
      if (args.runId) {
        const run = store.getRun(args.runId);
        if (!run) throw new Error(`未找到运行记录：${args.runId}`);
        return run;
      }
      return {
        runs: store.listRuns(args.limit || 15)
      };
    case "worker_progress_api": {
      const action = args.action || "list";
      const payload = args.payload || {};
      if (action === "list") {
        return { runs: store.listProgressRuns(payload.limit || 20) };
      }
      if (action === "detail") {
        const runId = String(payload.runId || "");
        return {
          run: runId
            ? store.getProgressRunDetail(runId, {
                includeReasoning: Boolean(payload.includeReasoning),
                ...(payload.reasoningMaxBytes !== undefined ? { reasoningMaxBytes: payload.reasoningMaxBytes } : {})
              })
            : null
        };
      }
      throw new Error(`Unsupported worker_progress_api action: ${action}`);
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function handleLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }
  const { id, method, params } = req;
  if (id === undefined || id === null) {
    return;
  }
  try {
    switch (method) {
      case "initialize":
        sendResponse(id, {
          protocolVersion: params?.protocolVersion || "2024-11-05",
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: "stitu-o-workbench", version: PLUGIN_VERSION }
        });
        break;
      case "ping":
        sendResponse(id, {});
        break;
      case "tools/list": {
        const sbTool = getSidebarToolDefinition("external-orchestrator");
        sendResponse(id, { tools: sbTool ? [...TOOLS, sbTool] : TOOLS });
        break;
      }
      case "resources/list": {
        const sbRes = getSidebarResourceDefinition("external-orchestrator");
        sendResponse(id, {
          resources: [
            {
              uri: RUN_CARD_URI,
              name: "Azure Orchestrator Run Card",
              mimeType: "text/html;profile=mcp-app",
              _meta: { ui: { prefersBorder: false } }
            },
            ...(sbRes ? [sbRes] : [])
          ]
        });
        break;
      }
      case "resources/read": {
        const uri = params?.uri;
        if (uri === RUN_CARD_URI) {
          const snapshot = { runs: store.listProgressRuns(10) };
          sendResponse(id, {
            contents: [{ uri: RUN_CARD_URI, mimeType: "text/html;profile=mcp-app", text: buildInlineRunCardHtml(snapshot) }]
          });
        } else if (uri === getSidebarResourceUri("external-orchestrator")) {
          sendResponse(id, buildSidebarResourceReadResult("external-orchestrator"));
        } else {
          sendError(id, -32602, `Unknown resource: ${uri}`);
        }
        break;
      }
      case "tools/call": {
        const toolName = params?.name;
        if (toolName === "open_external_orchestrator_ui") {
          sendResponse(id, handleSidebarToolCall("external-orchestrator"));
          break;
        }
        const toolArgs = params?.arguments || {};
        try {
          const result = await dispatchTool(toolName, toolArgs);
          sendResponse(id, {
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
            structuredContent: result,
            isError: false
          });
        } catch (err) {
          const errCode = typeof err?.code === "string" && err.code ? err.code : "";
          const errBlockedBy = Array.isArray(err?.blockedBy) ? err.blockedBy : [];
          const errDetail = typeof err?.detail === "string" && err.detail ? err.detail : "";
          const errMessage = err?.message || String(err);
          const text = `Error (${toolName})${errCode ? ` [${errCode}]` : ""}: ${errMessage}${errDetail && !errMessage.includes(errDetail) ? ` (${errDetail})` : ""}`;
          sendResponse(id, {
            content: [{ type: "text", text }],
            ...(errCode || errBlockedBy.length
              ? {
                  structuredContent: {
                    ok: false,
                    ...(errCode ? { code: errCode } : {}),
                    ...(errBlockedBy.length ? { blockedBy: errBlockedBy } : {}),
                    ...(errDetail ? { detail: errDetail } : {}),
                    message: errMessage
                  }
                }
              : {}),
            isError: true
          });
        }
        break;
      }
      default:
        sendError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    sendError(id, -32603, "Internal error", String(err));
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  handleLine(line).catch((err) => {
    process.stderr.write(`[stitu-o-workbench mcp] unhandled error: ${err?.stack || err}\n`);
  });
});
