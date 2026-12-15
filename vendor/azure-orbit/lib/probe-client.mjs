// 苍蓝星轨 · 零依赖通道与模型连通性探活（支持空回复/内容过滤/过度保守拒答质量诊断）
const FILTER_FINISH_REASONS = new Set([
  "content_filter",
  "safety",
  "recitation",
  "blocklist",
  "prohibited_content",
  "spii"
]);

const PROBE_REFUSAL_PATTERNS = [
  /\b(?:i'?m sorry|i apologize),?\s+but\s+i\s+(?:cannot|can't|am unable to)\s+(?:assist|help|fulfill|comply|provide|generate)\b/i,
  /\bas an ai(?:\s+language\s+model)?,?\s+i\s+(?:cannot|can't|do not|am unable to)\b/i,
  /\bthis\s+request\s+violates\s+(?:our\s+)?(?:safety|content|usage)\s+polic/i,
  /(?:很?抱歉|对不起)[，,、\s]*(?:我)?(?:无法|不能)(?:协助|帮助|提供|满足|回答|生成|执行){1,2}(?:此|该|这个|您的)?(?:请求|内容|操作|要求)/,
  /(?:作为(?:一个)?\s*(?:AI|人工智能|语言模型))[，,、\s]*(?:我)?(?:无法|不能)/i
];

export function classifyProbeResponse(parsed, isAnthropic = false, { hasReasoning = false } = {}) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      degraded: true,
      anomalyCode: "invalid_json",
      anomalyReason: "探活返回 HTTP 200 但响应体不是合法 JSON",
      recommendedComplianceTag: "balanced"
    };
  }
  const finishReason = String(
    isAnthropic ? (parsed.stop_reason || "") : (parsed?.choices?.[0]?.finish_reason || "")
  ).trim().toLowerCase();

  let contentText = "";
  if (isAnthropic) {
    if (Array.isArray(parsed.content)) {
      contentText = parsed.content
        .filter((b) => b?.type === "text" && typeof b.text === "string")
        .map((b) => b.text)
        .join("");
    }
  } else {
    const msg = parsed?.choices?.[0]?.message;
    if (typeof msg?.content === "string") contentText = msg.content;
    else if (Array.isArray(msg?.content)) {
      contentText = msg.content.map((p) => (typeof p?.text === "string" ? p.text : "")).join("");
    }
  }
  const trimmed = contentText.trim();

  if (FILTER_FINISH_REASONS.has(finishReason)) {
    return {
      degraded: true,
      anomalyCode: "content_filter",
      anomalyReason: `探活触发上游内容过滤 (finish_reason=${finishReason})`,
      recommendedComplianceTag: "strict"
    };
  }
  if (!trimmed) {
    // 推理模型在低 max_tokens 下可能仅产出思考块而正文被截断，不应误判为故障空回复
    if (hasReasoning && (finishReason === "length" || finishReason === "max_tokens")) {
      return {
        degraded: false,
        anomalyCode: "",
        anomalyReason: "",
        recommendedComplianceTag: "balanced"
      };
    }
    return {
      degraded: true,
      anomalyCode: "empty_response",
      anomalyReason: hasReasoning
        ? "探活仅返回思考过程但未输出正文"
        : "探活 HTTP 200 但返回空正文",
      recommendedComplianceTag: "balanced"
    };
  }
  if (trimmed.length < 400 && PROBE_REFUSAL_PATTERNS.some((re) => re.test(trimmed))) {
    return {
      degraded: true,
      anomalyCode: "overly_conservative_refusal",
      anomalyReason: "探活返回过度保守拒答模板",
      recommendedComplianceTag: "strict"
    };
  }
  return { degraded: false, anomalyCode: "", anomalyReason: "", recommendedComplianceTag: "balanced" };
}

export async function probeModelEndpoint(model, { timeoutMs = 15000 } = {}) {
  const apiUrl = String(model?.apiUrl || "").trim();
  const apiKey = String(model?.apiKey || "").trim();
  const apiFormat = String(model?.apiFormat || model?.provider || "openai").toLowerCase();
  const modelId = String(model?.externalModelName || model?.model || model?.name || "").trim();
  if (!apiUrl || !modelId) {
    return { ok: false, status: 0, latencyMs: 0, error: "缺少 apiUrl 或模型 ID" };
  }
  try {
    const parsedUrl = new URL(apiUrl);
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      return { ok: false, status: 0, latencyMs: 0, error: "apiUrl 必须为 http:// 或 https:// 协议" };
    }
  } catch {
    return { ok: false, status: 0, latencyMs: 0, error: "无效的 apiUrl 地址" };
  }

  const isAnthropic = apiFormat.includes("anthropic");
  const headers = {
    "Content-Type": "application/json",
    ...(model?.customHeaders && typeof model.customHeaders === "object" ? model.customHeaders : {})
  };
  if (apiKey && !/^(enc:|local-gcm:)/.test(apiKey)) {
    if (isAnthropic) {
      headers["x-api-key"] = apiKey;
      headers["anthropic-version"] = headers["anthropic-version"] || "2023-06-01";
    } else {
      headers["Authorization"] = `Bearer ${apiKey}`;
    }
  }

  const body = isAnthropic
    ? { model: modelId, max_tokens: 128, messages: [{ role: "user", content: "Reply with OK." }] }
    : { model: modelId, max_tokens: 128, messages: [{ role: "user", content: "Reply with OK." }] };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(2000, Number(timeoutMs) || 15000));
  const startedAt = Date.now();
  try {
    const resp = await fetch(apiUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
    const latencyMs = Date.now() - startedAt;
    const text = await resp.text().catch(() => "");
    let parsed = null;
    try { parsed = JSON.parse(text); } catch {}
    const hasReasoning = Boolean(
      parsed?.choices?.[0]?.message?.reasoning_content ||
      (Array.isArray(parsed?.content) && parsed.content.some((b) => b?.type === "thinking"))
    );
    const quality = resp.ok
      ? classifyProbeResponse(parsed, isAnthropic, { hasReasoning })
      : { degraded: false, anomalyCode: "", anomalyReason: "", recommendedComplianceTag: "balanced" };
    return {
      ok: resp.ok,
      degraded: quality.degraded,
      anomalyCode: quality.anomalyCode,
      anomalyReason: quality.anomalyReason,
      recommendedComplianceTag: quality.recommendedComplianceTag,
      status: resp.status,
      latencyMs,
      hasReasoning,
      message: resp.ok
        ? (quality.degraded
          ? `探活连通但响应异常 (${quality.anomalyCode}, ${latencyMs} ms)`
          : `探活成功 (HTTP ${resp.status}, ${latencyMs} ms)`)
        : `探活失败 (HTTP ${resp.status})`,
      error: resp.ok ? "" : (parsed?.error?.message || text.slice(0, 200))
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - startedAt,
      error: String(err?.message || err)
    };
  } finally {
    clearTimeout(timer);
  }
}
