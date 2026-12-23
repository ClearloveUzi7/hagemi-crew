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

const NON_RETRYABLE_STATUS = new Set([401, 402, 403, 429]);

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

export function estimateTokens(text) {
  const s = String(text || "");
  if (!s) return 0;
  // 中文字符约 1.5 字/tok，其余 ASCII 约 4 字符/tok
  const zh = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  const other = s.length - zh;
  return Math.max(1, Math.ceil(zh / 1.5 + other / 4));
}

export function estimateMessagesTokens(messages) {
  return (Array.isArray(messages) ? messages : [])
    .reduce((sum, m) => sum + 4 + estimateTokens(m?.content || "") + (Array.isArray(m?.images) ? m.images.length * 256 : 0), 0);
}

function stripImagesForFallback(messages) {
  return (Array.isArray(messages) ? messages : []).map((m) => ({
    role: m?.role,
    content: String(m?.content || "")
  }));
}

/**
 * 通用流式调用：优先流式 SSE，失败时自动降级到非流式 callSingleProvider。
 * @returns {Promise<{content: string, usage: {promptTokens:number, completionTokens:number, totalTokens:number, estimated?:boolean}, streamed: boolean}>}
 */
export async function callProviderStreaming({
  provider,
  model,
  messages,
  temperature = 0.8,
  maxTokens = 2048,
  reasoningEffort = "",
  signal,
  onDelta,
  fallbackFn = callSingleProvider
}) {
  if (!provider || typeof onDelta !== "function") {
    const res = await fallbackFn({ provider, model, messages: stripImagesForFallback(messages), temperature, maxTokens, signal });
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
    const nonSys = messages.filter((m) => m.role !== "system").map((m) => {
      const role = m.role === "assistant" ? "assistant" : "user";
      if (Array.isArray(m.images) && m.images.length > 0 && role === "user") {
        const blocks = [];
        for (const img of m.images) {
          const match = String(img?.dataUrl || "").match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
          if (match) {
            blocks.push({ type: "image", source: { type: "base64", media_type: match[1], data: match[2] } });
          }
        }
        blocks.push({ type: "text", text: String(m.content || "") });
        return { role, content: blocks };
      }
      return { role, content: String(m.content || "") };
    });
    bodyObj = {
      model: model || provider.defaultModel,
      max_tokens: maxTokens,
      temperature,
      stream: true,
      ...(sysMsg ? { system: sysMsg } : {}),
      messages: nonSys
    };
  } else {
    const oaiMessages = messages.map((m) => {
      if (Array.isArray(m.images) && m.images.length > 0 && m.role === "user") {
        const parts = [{ type: "text", text: String(m.content || "") }];
        for (const img of m.images) {
          if (img?.dataUrl) parts.push({ type: "image_url", image_url: { url: img.dataUrl } });
        }
        return { role: m.role, content: parts };
      }
      return { role: m.role, content: String(m.content || "") };
    });
    bodyObj = {
      model: model || provider.defaultModel,
      messages: oaiMessages,
      temperature,
      max_tokens: maxTokens,
      stream: true,
      stream_options: { include_usage: true }
    };
    const REASONING_MODEL_RE = /(o1|o3|o4|r1|reasoner|qwen4|glm-5|thinking)/i;
    if (reasoningEffort && REASONING_MODEL_RE.test(String(model || provider.defaultModel || ""))) {
      bodyObj.reasoning_effort = reasoningEffort;
    }
  }

  let fullText = "";
  try {
    const resp = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(bodyObj),
      signal
    });
    const ct = String(resp.headers.get("content-type") || "").toLowerCase();
    if (!resp.ok) {
      if (NON_RETRYABLE_STATUS.has(resp.status)) {
        const errText = await resp.text().catch(() => "");
        const e = new Error(`HTTP ${resp.status}: ${errText.slice(0, 200) || resp.statusText}`);
        e.status = resp.status;
        e.noFallback = true;
        throw e;
      }
      // 400/404/405/5xx 等可能是网关不兼容 stream_options 或流式协议 → 降级非流式
      const fallbackRes = await fallbackFn({ provider, model, messages: stripImagesForFallback(messages), temperature, maxTokens, signal });
      return { ...fallbackRes, streamed: false };
    }
    if (!resp.body || (!ct.includes("text/event-stream") && !ct.includes("application/x-ndjson"))) {
      const fallbackRes = await fallbackFn({ provider, model, messages: stripImagesForFallback(messages), temperature, maxTokens, signal });
      return { ...fallbackRes, streamed: false };
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder("utf-8");
    let buf = "";
    let answerText = "";
    let inReasoning = false;
    let promptTokens = 0;
    let completionTokens = 0;

    const emitChunk = (chunk) => {
      if (!chunk) return;
      fullText += chunk;
      try { onDelta(chunk, fullText); } catch {}
    };

    const pushReasoning = (chunk) => {
      if (!chunk) return;
      if (!inReasoning) {
        inReasoning = true;
        emitChunk("<think>\n");
      }
      emitChunk(chunk);
    };

    const pushContent = (chunk) => {
      if (!chunk) return;
      if (inReasoning) {
        inReasoning = false;
        emitChunk("\n</think>\n");
      }
      answerText += chunk;
      emitChunk(chunk);
    };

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
          if (parsed?.type === "content_block_delta") {
            if (parsed?.delta?.type === "thinking_delta" && parsed?.delta?.thinking) {
              pushReasoning(String(parsed.delta.thinking));
            } else if (parsed?.delta?.text) {
              pushContent(String(parsed.delta.text));
            }
          }
          if (parsed?.type === "message_start" && parsed?.message?.usage) {
            promptTokens = Number(parsed.message.usage.input_tokens) || promptTokens;
          }
          if (parsed?.usage) {
            promptTokens = Number(parsed.usage.input_tokens) || promptTokens;
            completionTokens = Number(parsed.usage.output_tokens) || completionTokens;
          }
        } else {
          const deltaObj = parsed?.choices?.[0]?.delta;
          const rDelta = deltaObj?.reasoning_content ?? deltaObj?.reasoning;
          if (typeof rDelta === "string" && rDelta.length > 0) {
            pushReasoning(rDelta);
          }
          const cDelta = deltaObj?.content;
          if (typeof cDelta === "string" && cDelta.length > 0) {
            pushContent(cDelta);
          }
          if (parsed?.usage) {
            promptTokens = Number(parsed.usage.prompt_tokens) || promptTokens;
            completionTokens = Number(parsed.usage.completion_tokens) || completionTokens;
          }
        }
      }
    }

    if (inReasoning) {
      inReasoning = false;
      emitChunk("\n</think>");
    }

    if (!fullText.trim()) {
      const fallbackRes = await fallbackFn({ provider, model, messages, temperature, maxTokens, signal });
      return { ...fallbackRes, streamed: false };
    }

    const finalPromptTokens = promptTokens > 0 ? promptTokens : estimateMessagesTokens(messages);
    const finalCompletionTokens = completionTokens > 0 ? completionTokens : estimateTokens(fullText);

    return {
      content: fullText,
      usage: {
        promptTokens: finalPromptTokens,
        completionTokens: finalCompletionTokens,
        totalTokens: finalPromptTokens + finalCompletionTokens,
        estimated: promptTokens === 0 && completionTokens === 0
      },
      streamed: true
    };
  } catch (err) {
    if (err?.name === "AbortError" || signal?.aborted || err?.noFallback) throw err;
    // 若已经流式输出了正文，不再重跑非流式（避免双倍扣费和前端气泡突变）
    if (typeof fullText === "string" && fullText.trim().length > 0) {
      throw err;
    }
    const fallbackRes = await fallbackFn({ provider, model, messages, temperature, maxTokens, signal });
    return { ...fallbackRes, streamed: false };
  }
}
