import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateModelCostIndex, buildRoiSummary, computeRoiRoutingPlan } from './roi-engine.mjs';

test('estimateModelCostIndex orders flash/mini cheaper than flagship models', () => {
  const cheap = estimateModelCostIndex('gemini-2.5-flash');
  const mid = estimateModelCostIndex('deepseek-chat');
  const flagship = estimateModelCostIndex('claude-opus-4');
  assert.ok(cheap > 0);
  assert.ok(mid > 0);
  assert.ok(flagship > cheap, `expected flagship (${flagship}) > cheap (${cheap})`);
});

test('buildRoiSummary aggregates providers, eval matrix, runs and generates routing plan', () => {
  const cfg = {
    providers: [
      { id: 'p-fast', enabled: true, defaultModel: 'deepseek-chat', models: ['deepseek-chat'] },
      { id: 'p-bad', enabled: true, defaultModel: 'flaky-xl', models: ['flaky-xl'] }
    ],
    routing: {
      coder: {
        primary: { providerId: 'p-fast', model: 'deepseek-chat' },
        fallbacks: [{ providerId: 'p-bad', model: 'flaky-xl' }]
      }
    }
  };
  const runs = [
    { providerId: 'p-fast', model: 'deepseek-chat', ok: true, durationMs: 900, totalTokens: 1200 },
    { providerId: 'p-fast', model: 'deepseek-chat', ok: true, durationMs: 1000, totalTokens: 1500 },
    { providerId: 'p-bad', model: 'flaky-xl', ok: false, durationMs: 7000, totalTokens: 500 },
    { providerId: 'p-bad', model: 'flaky-xl', ok: false, durationMs: 6800, totalTokens: 400 }
  ];
  const orchStore = {
    getPublicConfig: () => cfg,
    getBreakerStates: () => ({ 'p-bad': { open: true } }),
    listRuns: (_limit, opts) => (opts?.archived ? [] : runs)
  };
  const evalStore = {
    getMatrix: () => ({
      entries: [
        { providerId: 'p-fast', model: 'deepseek-chat', samples: 6, avgOverall: 88, slot: 'coder' },
        { providerId: 'p-bad', model: 'flaky-xl', samples: 4, avgOverall: 32, slot: 'coder' }
      ]
    })
  };

  const summary = buildRoiSummary({ orchStore, evalStore });
  assert.equal(summary.totals.modelCount, 2);
  assert.equal(summary.routingChains.length, 1);
  assert.equal(summary.routingChains[0].chain.length, 2);
  assert.equal(summary.routingChains[0].chain[1].circuitOpen, true);
  assert.ok(summary.recommendations.length >= 1);

  const plan = computeRoiRoutingPlan(summary);
  assert.equal(plan.ok, true);
  assert.ok(Array.isArray(plan.plan));
});
