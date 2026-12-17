/**
 * core/usage-recorder.mjs
 * 统一将外部 LLM 调用（聊天室 / 评测 / 自动流水线 / 试跑 / Prompt Optimizer 等）
 * 的 Token 消耗与耗时写入主节省账本（OrchestratorStore runs/index.json & budget.json）。
 */

function toNonNegInt(val) {
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/**
 * 归一化各渠道/协议返回的 usage 对象。
 * 兼容 OpenAI (prompt_tokens / completion_tokens)、Anthropic (input_tokens / output_tokens)
 * 及内部 camelCase (promptTokens / completionTokens / cachedTokens / totalTokens) 格式。
 */
export function normalizeUsage(usage) {
  const u = usage && typeof usage === "object" ? usage : {};
  const promptTokens = toNonNegInt(u.promptTokens ?? u.prompt_tokens ?? u.inputTokens ?? u.input_tokens ?? 0);
  const completionTokens = toNonNegInt(u.completionTokens ?? u.completion_tokens ?? u.outputTokens ?? u.output_tokens ?? 0);
  const cachedTokens = toNonNegInt(
    u.cachedTokens ??
    u.cached_tokens ??
    u.prompt_tokens_details?.cached_tokens ??
    u.prompt_cache_hit_tokens ??
    u.cache_read_input_tokens ??
    0
  );
  const explicitTotal = toNonNegInt(u.totalTokens ?? u.total_tokens ?? u.tokens ?? 0);
  const totalTokens = explicitTotal > 0 ? explicitTotal : (promptTokens + completionTokens);
  return {
    promptTokens,
    completionTokens,
    totalTokens,
    cachedTokens
  };
}

function normalizeRunStatus(status) {
  const raw = String(status || "completed").trim();
  if (!raw || raw === "done" || raw === "ok" || raw === "success") return "completed";
  return raw;
}

/**
 * 将单次外部 LLM 调用写入 orchStore 主账本（runs/index.json + runs/<id>.json + 可选 budget 样本）。
 * 当 totalTokens <= 0 或 orchStore 不可用时安全返回 null；任何异常均被捕获，绝不阻塞主调用方。
 */
export function recordExternalUsage(orchStore, opts = {}) {
  try {
    if (!orchStore || typeof orchStore !== "object") return null;
    if (typeof orchStore.createRun !== "function" || typeof orchStore.updateRun !== "function") {
      return null;
    }

    const opt = opts && typeof opts === "object" ? opts : {};
    const usage = normalizeUsage(opt.usage);
    if (usage.totalTokens <= 0) return null;

    const source = String(opt.source || "external").trim() || "external";
    const role = String(opt.role || source).trim() || source;
    const providerId = String(opt.providerId || "").trim();
    const providerName = String(opt.providerName || "").trim();
    const model = String(opt.model || "").trim();
    const cwd = String(opt.cwd || source).trim() || source;
    const summary = String(opt.summary || "");
    const task = String(opt.task || summary || source);
    const status = normalizeRunStatus(opt.status);
    const durationMs = Math.max(0, Math.round(Number(opt.durationMs) || 0));

    const run = orchStore.createRun({
      kind: opt.kind || "generate",
      role,
      profile: role,
      profileLabel: String(opt.profileLabel || role),
      providerId,
      ...(providerName ? { providerName } : {}),
      model,
      cwd,
      task
    });

    let updated = run;
    if (run && run.id) {
      updated = orchStore.updateRun(run.id, {
        status,
        durationMs,
        usage,
        summary,
        finishedAt: Date.now()
      }) || run;
    }

    const isFailed = status === "failed" || status === "error";
    if (opt.recordBudget !== false && typeof orchStore.recordBudgetSample === "function") {
      orchStore.recordBudgetSample({
        tokens: usage.totalTokens,
        failed: isFailed
      });
    }

    return updated;
  } catch {
    return null;
  }
}

export default recordExternalUsage;
