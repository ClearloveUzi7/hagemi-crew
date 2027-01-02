// core/upstream-eo-sync.test.mjs — 验证从 external-orchestrator v1.10.x 嫁接的工具解包、别名对齐、安全门与上下文水位计算
import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeWorkerToolCall, runWorkerTool } from '../vendor/external-orchestrator/lib/worker-tools.mjs';
import { estimateModelContextWindow, computeContextMetrics } from '../vendor/external-orchestrator/lib/context-window.mjs';

test('normalizeWorkerToolCall 解包多层代理包装并映射 IDE 工具别名与参数', () => {
  const r1 = normalizeWorkerToolCall('DeferExecuteTool', {
    toolName: 'mcp_openai_tools_Read',
    params: JSON.stringify({ file_path: '<no value>/src/app.js', offset: 10, limit: 20 }),
  });
  assert.equal(r1.name, 'read_file');
  assert.equal(r1.unwrapped, true);
  assert.equal(r1.aliased, true);
  assert.equal(r1.args.path, 'src/app.js');
  assert.equal(r1.args.start_line, 10);
  assert.equal(r1.args.end_line, 29);

  const r2 = normalizeWorkerToolCall('functions.Edit', {
    file_path: 'a.txt',
    old_string: 'foo',
    new_string: 'bar',
    replaceAll: true,
  });
  assert.equal(r2.name, 'edit_file');
  assert.equal(r2.args.target, 'foo');
  assert.equal(r2.args.replacement, 'bar');
  assert.equal(r2.args.replace_all, true);

  const r3 = normalizeWorkerToolCall('Glob', { query: '**/*.mjs', directory: '<no value>' });
  assert.equal(r3.name, 'list_dir');
  assert.equal(r3.args.path, '.');
  assert.equal(r3.args.pattern, '**/*.mjs');
});

test('runWorkerTool 解包别名后依然严格遵守 readonly 安全门', async () => {
  await assert.rejects(
    () => runWorkerTool({
      name: 'DeferExecuteTool',
      args: { toolName: 'Edit', params: { file_path: 'a.txt', old_string: 'x', new_string: 'y' } },
      cwd: process.cwd(),
      mode: 'readonly',
      workerConfig: {},
    }),
    /当前模式 \(readonly\) 未开放工具 "edit_file"/
  );
});

test('context-window 按模型族估算窗口并计算水位百分比', () => {
  assert.equal(estimateModelContextWindow('gemini-2.5-pro'), 1000000);
  assert.equal(estimateModelContextWindow('claude-sonnet-4-5'), 200000);
  assert.equal(estimateModelContextWindow('gpt-5-codex'), 272000);
  assert.equal(estimateModelContextWindow('deepseek-chat'), 128000);

  const m = computeContextMetrics({ promptTokens: 100000, completionTokens: 20000, model: 'claude-sonnet-4-5' });
  assert.equal(m.contextTokens, 120000);
  assert.equal(m.contextWindow, 200000);
  assert.equal(m.contextPercent, 60);
});
