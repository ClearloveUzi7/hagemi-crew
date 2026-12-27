import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const srcPath = path.resolve(__dirname, '../runtime/dist/proxy/customRequest.js');
const src = fs.readFileSync(srcPath, 'utf8');

function loadAttributionHelpers() {
  const start = src.indexOf('function formatModelAttribution(');
  const end = src.indexOf('/** The sole retry/fallback owner;');
  assert.ok(start > 0 && end > start, 'attribution helpers must exist in customRequest.js');
  const snippet = src.slice(start, end);
  return vm.runInNewContext(`${snippet}\n;({ formatModelAttribution, prependModelAttribution });`, {});
}

const { formatModelAttribution, prependModelAttribution } = loadAttributionHelpers();

test('customRequest.js wires attribution prefix into both stream and non-stream responses', () => {
  assert.ok(src.includes('exports.formatModelAttribution = formatModelAttribution;'));
  assert.ok(src.includes('exports.prependModelAttribution = prependModelAttribution;'));
  assert.ok(src.includes('const attributed = prependModelAttribution(candidate, attributionPrefix(), attributionState);'));
  assert.ok(src.includes('const attributedMapped = {'));
  assert.ok(src.includes('effectiveFellBack = modelIndex > 0;'));
});

test('formatModelAttribution labels primary and fallback models cleanly', () => {
  const primary = { name: 'models/1111/claude-sonnet--high', displayName: 'Claude Sonnet (High)' };
  const backup = { name: 'models/magpie/deepseek-v4.1-flash', externalModelName: 'deepseek-v4.1-flash' };

  assert.equal(formatModelAttribution(primary, primary, false), '[本轮由 Claude Sonnet (High) 回答]\n\n');
  assert.equal(
    formatModelAttribution(primary, backup, true),
    '[本轮由 deepseek-v4.1-flash 回答 · 已从 Claude Sonnet (High) 回退]\n\n'
  );
});

test('prependModelAttribution skips thoughts/tool calls and injects exactly once on first text part', () => {
  const state = { injected: false };
  const prefix = '[本轮由 demo 回答]\n\n';

  const thoughtOnly = { content: { parts: [{ thought: true, text: 'thinking...' }] } };
  assert.equal(prependModelAttribution(thoughtOnly, prefix, state).content.parts[0].text, 'thinking...');
  assert.equal(state.injected, false);

  const toolOnly = { content: { parts: [{ functionCall: { name: 'read_file', args: {} } }] } };
  assert.equal(prependModelAttribution(toolOnly, prefix, state), toolOnly);
  assert.equal(state.injected, false);

  const firstText = { content: { parts: [{ thought: true, text: 'hmm' }, { text: '你好' }] } };
  const patched = prependModelAttribution(firstText, prefix, state);
  assert.equal(patched.content.parts[0].text, 'hmm');
  assert.equal(patched.content.parts[1].text, prefix + '你好');
  assert.equal(state.injected, true);

  const secondText = { content: { parts: [{ text: '世界' }] } };
  assert.equal(prependModelAttribution(secondText, prefix, state).content.parts[0].text, '世界');
});
