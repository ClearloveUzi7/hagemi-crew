import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OrchestratorStore, PROVIDER_PRESETS } from '../lib/store.mjs';
import {
  normalizeResponsesEndpoint,
  toResponsesInput,
  parseResponsesData,
  parseResponsesSseText,
  normalizeGeminiEndpoint,
  normalizeGeminiModelsEndpoint,
  toGeminiRequest,
  parseGeminiData,
  parseGeminiSseText,
} from '../lib/llm-client.mjs';

test('PROVIDER_PRESETS includes gemini and openai-responses presets', () => {
  const protocols = new Set(PROVIDER_PRESETS.map((p) => p.protocol));
  assert.ok(protocols.has('openai'));
  assert.ok(protocols.has('responses'));
  assert.ok(protocols.has('anthropic'));
  assert.ok(protocols.has('gemini'));
});

test('store.upsertProvider accepts openai, responses, anthropic, gemini and rejects invalid', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eo-proto-test-'));
  try {
    const store = new OrchestratorStore(tmp);
    for (const proto of ['openai', 'responses', 'anthropic', 'gemini']) {
      const p = store.upsertProvider({
        id: `p-${proto}`,
        name: `Test ${proto}`,
        protocol: proto,
        baseUrl: 'http://127.0.0.1:9999/v1',
        models: ['m1'],
      });
      assert.equal(p.protocol, proto);
    }
    assert.throws(
      () => store.upsertProvider({ id: 'p-bad', name: 'Bad', protocol: 'system-one', baseUrl: 'http://127.0.0.1:9999/v1' }),
      /协议类型必须为 openai、responses、anthropic 或 gemini/
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Responses endpoint normalization, input conversion, and response/SSE parsing', () => {
  assert.equal(normalizeResponsesEndpoint('https://api.openai.com'), 'https://api.openai.com/v1/responses');
  assert.equal(normalizeResponsesEndpoint('https://api.openai.com/v1'), 'https://api.openai.com/v1/responses');
  assert.equal(normalizeResponsesEndpoint('https://api.openai.com/v1/responses'), 'https://api.openai.com/v1/responses');
  assert.equal(normalizeResponsesEndpoint('https://api.openai.com/v1/chat/completions'), 'https://api.openai.com/v1/responses');

  const conv = toResponsesInput([
    { role: 'system', content: 'be concise' },
    { role: 'user', content: 'hi' },
    { role: 'assistant', content: 'checking', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'ls', arguments: '{"p":"."}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: 'ok' },
  ]);
  assert.equal(conv.instructions, 'be concise');
  assert.equal(conv.input.length, 4);
  assert.equal(conv.input[2].type, 'function_call');
  assert.equal(conv.input[3].type, 'function_call_output');

  const parsed = parseResponsesData({
    status: 'completed',
    output: [
      { type: 'reasoning', summary: [{ text: 'thought' }] },
      { type: 'message', content: [{ type: 'output_text', text: 'hello world' }] },
      { type: 'function_call', call_id: 'fc1', name: 'read', arguments: '{"path":"a.js"}' },
    ],
    usage: { input_tokens: 10, output_tokens: 5, total_tokens: 15, input_tokens_details: { cached_tokens: 3 } },
  });
  assert.equal(parsed.content, 'hello world');
  assert.equal(parsed.reasoningContent, 'thought');
  assert.equal(parsed.toolCalls.length, 1);
  assert.equal(parsed.toolCalls[0].function.name, 'read');
  assert.equal(parsed.usage.cachedTokens, 3);

  const sse = [
    'data: {"type":"response.output_text.delta","delta":"Hel"}',
    'data: {"type":"response.output_text.delta","delta":"lo"}',
    'data: {"type":"response.completed","response":{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"Hello"}]}],"usage":{"input_tokens":4,"output_tokens":2}}}',
    'data: [DONE]',
  ].join('\n');
  const sseParsed = parseResponsesSseText(sse);
  assert.equal(sseParsed.content, 'Hello');
  assert.equal(sseParsed.usage.totalTokens, 6);
});

test('Gemini endpoint normalization, request conversion, and response/SSE parsing', () => {
  assert.equal(
    normalizeGeminiEndpoint('https://generativelanguage.googleapis.com', 'gemini-2.5-flash'),
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent'
  );
  assert.equal(
    normalizeGeminiEndpoint('https://generativelanguage.googleapis.com/v1beta', 'models/gemini-2.5-pro', 'streamGenerateContent'),
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse'
  );
  assert.equal(
    normalizeGeminiModelsEndpoint('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent'),
    'https://generativelanguage.googleapis.com/v1beta/models'
  );

  const req = toGeminiRequest([
    { role: 'system', content: 'sys' },
    { role: 'user', content: 'ping' },
    { role: 'assistant', content: '', tool_calls: [{ id: 't1', type: 'function', function: { name: 'stat', arguments: '{"f":"x"}' } }] },
    { role: 'tool', tool_call_id: 't1', content: '{"size":12}' },
  ], [{ type: 'function', function: { name: 'stat', description: 'get stat', parameters: { type: 'object', properties: {} } } }]);
  assert.equal(req.systemInstruction.parts[0].text, 'sys');
  assert.equal(req.contents[1].role, 'model');
  assert.equal(req.contents[2].parts[0].functionResponse.name, 'stat');
  assert.equal(req.contents[2].parts[0].functionResponse.response.size, 12);
  assert.equal(req.tools[0].functionDeclarations[0].name, 'stat');

  const parsed = parseGeminiData({
    candidates: [{
      content: { parts: [{ thought: true, text: 'hmm' }, { text: 'pong' }, { functionCall: { name: 'stat', args: { f: 'y' } } }] },
      finishReason: 'STOP',
    }],
    usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 4, thoughtsTokenCount: 2, cachedContentTokenCount: 1, totalTokenCount: 14 },
  });
  assert.equal(parsed.content, 'pong');
  assert.equal(parsed.reasoningContent, 'hmm');
  assert.equal(parsed.toolCalls[0].function.name, 'stat');
  assert.equal(parsed.usage.completionTokens, 6);
  assert.equal(parsed.usage.cachedTokens, 1);

  const sse = [
    'data: {"candidates":[{"content":{"parts":[{"text":"A"}]}}]}',
    'data: {"candidates":[{"content":{"parts":[{"text":"B"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":2,"candidatesTokenCount":3}}',
  ].join('\n');
  const sseParsed = parseGeminiSseText(sse);
  assert.equal(sseParsed.content, 'AB');
  assert.equal(sseParsed.usage.totalTokens, 5);
});
