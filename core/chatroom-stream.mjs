/**
 * core/chatroom-stream.mjs
 * 零侵入上游的聊天室逐字流式调用适配器（不修改 vendor/external-orchestrator）。
 * 支持 OpenAI 兼容 /chat/completions 与 Anthropic /messages 的 stream:true 解析，
 * 实时回调 onDelta(chunk)；若渠道协议特殊或不支持流式，自动回退 callSingleProvider。
 */

import {
  normalizeOpenAIEndpoint,
  normalizeAnthropicEndpoint,
  callSingleProvider
} from "../vendor/external-orchestrator/lib/llm-client.mjs";

function isAnthropicProvider(provider) {
  const api = String(provider?.api || provider?.protocol || "").toLowerCase();
  const base = String(provider?.baseUrl || "").toLowerCase();
  return api.includes("anthropic") || base.includes("anthropic");
}

function buildHeaders(provider, anthropic) {
  const key = String(provider?.apiKey || provider?.key || "").trim();
  const headers = { "Content-Type": "application/json", ...(provider?.headers || {}) };
  if (anthropic) {
    if (key) headers["x-api-key"] = key;
    if (!headers["anthropic-version"]) headers["anthropic-version"] = "2023-06-01";
  } else if (key) {
    headers["Authorization"] = `Bearer ${key}`;
  }
  return headers;
}

/**
 * 通用流式调用：优先流式 SSE，失败时自动降级到非流式 callSingleProvider。
 * @returns {Promise<{content: string, usage: {promptTokens:number, completionTokens:number, totalTokens:number}, streamed: boolean}>}
 */
export async function callProviderStreaming({
  provider,
  model,
  messages,
  temperature = 0.8,
  maxTokens = 2048,
  signal,
  onDelta
}) {
  if (!provider || typeof onDelta !== "function") {
    const res = await callSingleProvider({ provider, model, messages, temperature, maxTokens, signal });
    return { ...res, streamed: false };
  }

  const anthropic = isAnthropicProvider(provider);
  const url = anthropic
    ? normalizeAnthropicEndpoint(provider.baseUrl, "/messages")
    : normalizeOpenAIEndpoint(provider.baseUrl, "/chat/completions");
  const headers = buildHeaders(provider, anthropic);

  let bodyObj;
  if (anthropic) {
    const sysMsg = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
    const nonSys = messages.filter((m) => m.role !== "system").map((m) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: String(m.content || "")
    }));
    bodyObj = {
      model: model || provider.defaultModel,
      max_tokens: maxTokens,
      temperature,
      stream: true,
      ...(sysMsg ? { system: sysMsg } : {}),
      messages: nonSys
    };
  } else {
    bodyObj = {
      model: model || provider.defaultModel,
      messages,
      temperature,
      max_tokens: maxTokens,
      stream: true
    };
  }

  try {
    const resp = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(bodyObj),
      signal
    });
    const ct = String(resp.headers.get("content-type") || "").toLowerCase();
    if (!resp.ok || !resp.body || (!ct.includes("text/event-stream") && !ct.includes("application/x-ndjson"))) {
      // 非流式响应或状态异常：降级到上游统一容灾调用
      const fallbackRes = await callSingleProvider({ provider, model, messages, temperature, maxTokens, signal });
      return { ...fallbackRes, streamed: false };
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buf = "";
    let fullText = "";
    let promptTokens = 0;
    let completionTokens = 0;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nlIdx;
      while ((nlIdx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nlIdx).trim();
        buf = buf.slice(nlIdx + 1);
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let parsed = null;
        try { parsed = JSON.parse(payload); } catch { continue; }

        if (anthropic) {
          if (parsed?.type === "content_block_delta" && parsed?.delta?.text) {
            const delta = String(parsed.delta.text);
            fullText += delta;
            try { onDelta(delta, fullText); } catch {}
          }
          if (parsed?.usage) {
            promptTokens = Number(parsed.usage.input_tokens) || promptTokens;
            completionTokens = Number(parsed.usage.output_tokens) || completionTokens;
          }
        } else {
          const delta = parsed?.choices?.[0]?.delta?.content;
          if (typeof delta === "string" && delta.length > 0) {
            fullText += delta;
            try { onDelta(delta, fullText); } catch {}
          }
          if (parsed?.usage) {
            promptTokens = Number(parsed.usage.prompt_tokens) || promptTokens;
            completionTokens = Number(parsed.usage.completion_tokens) || completionTokens;
          }
        }
      }
    }

    if (!fullText.trim()) {
      // 若流式体未拿到正文（部分思考网关特殊格式），自动回退非流式再拉一次
      const fallbackRes = await callSingleProvider({ provider, model, messages, temperature, maxTokens, signal });
      return { ...fallbackRes, streamed: false };
    }

    return {
      content: fullText,
      usage: {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens
      },
      streamed: true
    };
  } catch (err) {
    if (err?.name === "AbortError" || signal?.aborted) throw err;
    const fallbackRes = await callSingleProvider({ provider, model, messages, temperature, maxTokens, signal });
    return { ...fallbackRes, streamed: false };
  }
}
