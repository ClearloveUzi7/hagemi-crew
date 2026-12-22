import test from 'node:test';
import assert from 'node:assert/strict';
import {
  estimateModelCostIndex,
  computePricingUsdPer1M,
  computeDynamicRouteScore,
  buildRoiSummary,
  computeRoiRoutingPlan,
} from './roi-engine.mjs';

test('computePricingUsdPer1M normalizes CNY and USD to comparable USD/1M', () => {
  const cny = computePricingUsdPer1M({ inputPer1M: 7.2, outputPer1M: 14.4, currency: 'CNY' });
  const usd = computePricingUsdPer1M({ inputPer1M: 1, outputPer1M: 2, currency: 'USD' });
  assert.equal(cny, usd);
  assert.equal(computePricingUsdPer1M(null), null);
});

test('computeDynamicRouteScore applies Bayesian smoothing and profile weights', () => {
  const freshFail = computeDynamicRouteScore({ calls: 1, okCalls: 0, model: 'deepseek-chat', healthState: 'healthy', profile: 'edit' });
  const provenBad = computeDynamicRouteScore({ calls: 20, okCalls: 2, model: 'deepseek-chat', healthState: 'healthy', profile: 'edit' });
  assert.ok(freshFail > provenBad, `freshFail (${freshFail}) should beat provenBad (${provenBad})`);

  const cheap = computeDynamicRouteScore({ calls: 10, okCalls: 9, costUsdPer1M: 0.1, avgLatencyMs: 800, profile: 'readonly' });
  const pricey = computeDynamicRouteScore({ calls: 10, okCalls: 9, costUsdPer1M: 4.5, avgLatencyMs: 6000, profile: 'readonly' });
  assert.ok(cheap > pricey);
});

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
