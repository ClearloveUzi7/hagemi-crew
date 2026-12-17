/**
 * core/chatroom-stream.test.mjs
 * 零侵入流式适配器单测（mock fetch 与 fallbackFn）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { callProviderStreaming } from "./chatroom-stream.mjs";

function makeSseStream(chunks) {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(ctrl) {
      for (const c of chunks) ctrl.enqueue(enc.encode(c));
      ctrl.close();
    }
  });
}

test("OpenAI reasoning_content + content 混流自动包裹 <think> 且顺序正确", async () => {
  const origFetch = globalThis.fetch;
  const deltas = [];
  let fallbackCalls = 0;
  globalThis.fetch = async () => new Response(makeSseStream([
    'data: {"choices":[{"delta":{"reasoning_content":"先想一下"}}]}\n',
    'data: {"choices":[{"delta":{"reasoning_content":"边界条件"}}]}\n',
    'data: {"choices":[{"delta":{"content":"最终结论"}}]}\n',
    'data: [DONE]\n'
  ]), { status: 200, headers: { "content-type": "text/event-stream" } });

  try {
    const res = await callProviderStreaming({
      provider: { baseUrl: "https://api.example.com/v1", apiKey: "sk-test" },
      model: "deepseek-r1",
      messages: [{ role: "user", content: "你好" }],
      onDelta: (d) => deltas.push(d),
      fallbackFn: async () => { fallbackCalls++; return { content: "fallback" }; }
    });
    assert.equal(fallbackCalls, 0);
    assert.equal(res.streamed, true);
    assert.equal(res.content, "<think>\n先想一下边界条件\n</think>\n最终结论");
    assert.equal(deltas.join(""), res.content);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("Anthropic thinking_delta + text_delta 混流与 usage 提取", async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(makeSseStream([
    'data: {"type":"message_start","message":{"usage":{"input_tokens":120}}}\n',
    'data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"推理中"}}\n',
    'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"答案"}}\n',
    'data: {"type":"message_delta","usage":{"output_tokens":35}}\n'
  ]), { status: 200, headers: { "content-type": "text/event-stream" } });

  try {
    const res = await callProviderStreaming({
      provider: { baseUrl: "https://api.anthropic.com", api: "anthropic", apiKey: "sk-ant" },
      model: "claude-sonnet",
      messages: [{ role: "user", content: "测试" }],
      onDelta: () => {}
    });
    assert.equal(res.content, "<think>\n推理中\n</think>\n答案");
    assert.equal(res.usage.promptTokens, 120);
    assert.equal(res.usage.completionTokens, 35);
    assert.equal(res.usage.totalTokens, 155);
    assert.equal(res.usage.estimated, false);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("无 usage 响应时启用本地 token 保底估算", async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(makeSseStream([
    'data: {"choices":[{"delta":{"content":"这是一段中文回复，用于验证保底估算"}}]}\n',
    'data: [DONE]\n'
  ]), { status: 200, headers: { "content-type": "text/event-stream" } });

  try {
    const res = await callProviderStreaming({
      provider: { baseUrl: "https://api.example.com/v1" },
      model: "gpt-test",
      messages: [{ role: "user", content: "请回答这个问题" }],
      onDelta: () => {}
    });
    assert.equal(res.usage.estimated, true);
    assert.ok(res.usage.promptTokens > 0);
    assert.ok(res.usage.completionTokens > 0);
    assert.equal(res.usage.totalTokens, res.usage.promptTokens + res.usage.completionTokens);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("401 / 429 鉴权或限流错误直接抛错，不触发 fallback 二次请求", async () => {
  const origFetch = globalThis.fetch;
  let fallbackCalls = 0;
  for (const code of [401, 429]) {
    globalThis.fetch = async () => new Response("rate limited or unauthorized", { status: code });
    await assert.rejects(
      () => callProviderStreaming({
        provider: { baseUrl: "https://api.example.com/v1" },
        model: "gpt-test",
        messages: [{ role: "user", content: "hi" }],
        onDelta: () => {},
        fallbackFn: async () => { fallbackCalls++; return { content: "bad" }; }
      }),
      (err) => err.status === code && err.noFallback === true
    );
  }
  assert.equal(fallbackCalls, 0);
  globalThis.fetch = origFetch;
});

test("流式半截断网且已输出正文时直接抛错，不重跑非流式避免双倍扣费", async () => {
  const origFetch = globalThis.fetch;
  const enc = new TextEncoder();
  let fallbackCalls = 0;
  let pullCount = 0;
  globalThis.fetch = async () => new Response(new ReadableStream({
    pull(ctrl) {
      pullCount++;
      if (pullCount === 1) {
        ctrl.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"已经输出了一半"}}]}\n'));
      } else {
        ctrl.error(new Error("network drop mid-stream"));
      }
    }
  }), { status: 200, headers: { "content-type": "text/event-stream" } });

  try {
    await assert.rejects(
      () => callProviderStreaming({
        provider: { baseUrl: "https://api.example.com/v1" },
        model: "gpt-test",
        messages: [{ role: "user", content: "hi" }],
        onDelta: () => {},
        fallbackFn: async () => { fallbackCalls++; return { content: "dup" }; }
      }),
      /network drop/
    );
    assert.equal(fallbackCalls, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});
