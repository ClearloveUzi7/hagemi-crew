import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  aggregateTranscriptModels,
  buildModelComparison,
  computeEstCost,
  readHostTranscriptModels,
} from './model-compare.mjs';

test('aggregateTranscriptModels uses input_tokens + cache_read_tokens and groups Gemini/Claude', () => {
  const agg = aggregateTranscriptModels([
    { type: 'PLANNER_RESPONSE', model: 'gemini-helium-medium', input_tokens: 100, cache_read_tokens: 300, output_tokens: 50 },
    { type: 'PLANNER_RESPONSE', model: 'claude-sonnet-4-6', input_tokens: 200, cache_read_tokens: 200, output_tokens: 100 },
    { type: 'PLANNER_RESPONSE', model: 'gemini-helium-medium' },
    { type: 'USER_INPUT', text: 'ignore me' },
  ]);

  assert.equal(agg.plannerRows, 3);
  assert.equal(agg.tokenRows, 2);
  const gem = agg.models.find((m) => m.providerId === 'host:gemini');
  const cla = agg.models.find((m) => m.providerId === 'host:claude');
  assert.ok(gem);
  assert.ok(cla);
  assert.equal(gem.promptTokens, 400);
  assert.equal(gem.cachedTokens, 300);
  assert.equal(gem.completionTokens, 50);
  assert.equal(gem.totalTokens, 450);
  assert.equal(cla.promptTokens, 400);
  assert.equal(cla.cachedTokens, 200);
  assert.equal(cla.completionTokens, 100);
});

test('computeEstCost accounts for cachedInputPer1M and returns null without pricing', () => {
  assert.equal(computeEstCost({ promptTokens: 1000 }, null), null);
  const cost = computeEstCost(
    { promptTokens: 1_000_000, cachedTokens: 600_000, completionTokens: 200_000 },
    { currency: 'CNY', inputPer1M: 2, cachedInputPer1M: 0.5, outputPer1M: 8 }
  );
  // uncached 0.4M * 2 = 0.8, cached 0.6M * 0.5 = 0.3, out 0.2M * 8 = 1.6 => 2.7
  assert.deepEqual(cost, { amount: 2.7, currency: 'CNY' });
});

test('buildModelComparison keeps host savedMainTokens=0, computes p95Ms/avgTps, and leaves missing ttftMs null', () => {
  const rows = buildModelComparison({
    externalRuns: [
      {
        providerId: 'deepseek',
        model: 'deepseek-chat',
        status: 'completed',
        durationMs: 1000,
        promptTokens: 1000,
        cachedTokens: 500,
        completionTokens: 100,
        totalTokens: 1100,
      },
      {
        providerId: 'deepseek',
        model: 'deepseek-chat',
        status: 'completed',
        durationMs: 2000,
        promptTokens: 1000,
        cachedTokens: 500,
        completionTokens: 200,
        totalTokens: 1200,
      },
    ],
    hostModels: [
      {
        key: 'host:gemini / gemini-helium-medium',
        providerId: 'host:gemini',
        model: 'gemini-helium-medium',
        count: 3,
        ok: 3,
        promptTokens: 2000,
        cachedTokens: 1000,
        completionTokens: 300,
        totalTokens: 2300,
      },
    ],
    pricingByProvider: {
      deepseek: { currency: 'USD', inputPer1M: 1, cachedInputPer1M: 0.1, outputPer1M: 2 },
    },
  });

  const ext = rows.find((r) => r.source === 'external');
  const host = rows.find((r) => r.source === 'host');
  assert.ok(ext);
  assert.ok(host);
  assert.equal(ext.avgTtftMs, null);
  assert.equal(ext.p95Ms, 2000);
  assert.equal(ext.avgMs, 1500);
  assert.equal(ext.avgTps, 100);
  assert.equal(ext.cacheHitRatePct, 50);
  assert.ok(ext.savedMainTokens > 0);
  assert.ok(ext.estCost && ext.estCost.currency === 'USD' && ext.estCost.amount > 0);
  assert.equal(host.savedMainTokens, 0);
  assert.equal(host.avgTtftMs, null);
  assert.equal(host.cacheHitRatePct, 50);
});

test('readHostTranscriptModels caches unchanged files and survives missing dir', () => {
  assert.deepEqual(
    readHostTranscriptModels({ brainDir: join(tmpdir(), 'non-existent-brain-' + Date.now()) }),
    { coverage: { plannerRows: 0, tokenRows: 0, filesScanned: 0 }, dateRange: { minTs: 0, maxTs: 0 }, models: [] }
  );

  const root = mkdtempSync(join(tmpdir(), 'mc-cache-'));
  try {
    const convLogDir = join(root, 'conv-1', '.system_generated', 'logs');
    mkdirSync(convLogDir, { recursive: true });
    const fp = join(convLogDir, 'transcript.jsonl');
    const cacheFile = join(root, 'host-model-cache.json');
    writeFileSync(
      fp,
      JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'gemini-helium-medium', input_tokens: 50, cache_read_tokens: 50, output_tokens: 10 }) + '\n',
      'utf8'
    );

    const first = readHostTranscriptModels({ brainDir: root, cacheFile });
    assert.equal(first.coverage.plannerRows, 1);
    assert.equal(first.coverage.tokenRows, 1);
    assert.equal(first.models.length, 1);

    const cacheObj = JSON.parse(readFileSync(cacheFile, 'utf8'));
    assert.ok(cacheObj[fp]);

    const second = readHostTranscriptModels({ brainDir: root, cacheFile });
    assert.equal(second.coverage.tokenRows, 1);
    assert.equal(second.models[0].totalTokens, 110);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('readHostTranscriptModels and buildModelComparison filter by sinceMs/untilMs and track dateRange', () => {
  const root = mkdtempSync(join(tmpdir(), 'mc-range-'));
  try {
    const convLogDir = join(root, 'conv-r', '.system_generated', 'logs');
    mkdirSync(convLogDir, { recursive: true });
    const fp = join(convLogDir, 'transcript.jsonl');
    const oldTs = '2026-12-01T10:00:00Z';
    const newTs = '2026-12-22T10:00:00Z';
    writeFileSync(
      fp,
      [
        JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'gemini-helium-medium', created_at: oldTs, input_tokens: 100, cache_read_tokens: 0, output_tokens: 10 }),
        JSON.stringify({ type: 'PLANNER_RESPONSE', model: 'gemini-helium-medium', created_at: newTs, input_tokens: 200, cache_read_tokens: 50, output_tokens: 20 }),
      ].join('\n') + '\n',
      'utf8'
    );
    const sinceMs = Date.parse('2026-12-20T00:00:00Z');
    const res = readHostTranscriptModels({ brainDir: root, sinceMs });
    assert.equal(res.models.length, 1);
    assert.equal(res.models[0].count, 1);
    assert.equal(res.models[0].totalTokens, 270);
    assert.ok(res.dateRange.minTs >= Date.parse('2026-12-22T10:00:00Z'));

    const rows = buildModelComparison({
      externalRuns: [
        { providerId: 'p1', model: 'm1', status: 'completed', createdAt: oldTs, promptTokens: 10, completionTokens: 5, durationMs: 100 },
        { providerId: 'p1', model: 'm1', status: 'completed', createdAt: newTs, promptTokens: 30, completionTokens: 10, durationMs: 200 },
      ],
      hostModels: res.models,
      sinceMs,
    });
    const ext = rows.find((r) => r.source === 'external');
    assert.equal(ext.count, 1);
    assert.equal(ext.totalTokens, 40);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
