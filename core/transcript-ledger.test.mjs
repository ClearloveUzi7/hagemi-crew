import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  classifyTranscriptModel,
  scanTranscriptEvents,
  readUnifiedTranscriptLedger,
  filterRequestEvents,
} from "./transcript-ledger.mjs";

test("classifyTranscriptModel separates host-native and host-proxy models", () => {
  const nat = classifyTranscriptModel("gemini-4-hydrogen-tiered-high");
  assert.equal(nat.isExternal, false);
  assert.equal(nat.source, "host-native");
  assert.equal(nat.providerId, "host:gemini");

  const ext = classifyTranscriptModel("models/11/deepseek-v4.1-flash-1214--low");
  assert.equal(ext.isExternal, true);
  assert.equal(ext.source, "host-proxy");
  assert.equal(ext.providerId, "11");

  const custom = classifyTranscriptModel("custom-qwen-coder");
  assert.equal(custom.isExternal, true);
  assert.equal(custom.source, "host-proxy");
});

test("scanTranscriptEvents detects shortIntervalCacheDrop, compactionBefore, modelChanged, lowCache, and highContext", () => {
  const t0 = Date.parse("2026-12-27T01:00:00Z");
  const rows = [
    {
      step_index: 1,
      type: "PLANNER_RESPONSE",
      created_at: new Date(t0).toISOString(),
      model: "gemini-4-hydrogen-tiered-high",
      input_tokens: 1000,
      cache_read_tokens: 9000,
      output_tokens: 200,
    },
    {
      step_index: 2,
      type: "CHECKPOINT",
      content: "compaction",
    },
    {
      step_index: 3,
      type: "PLANNER_RESPONSE",
      created_at: new Date(t0 + 60_000).toISOString(),
      model: "models/11/deepseek-v4.1",
      input_tokens: 150_000,
      cache_read_tokens: 10_000,
      output_tokens: 500,
    },
  ];
  const evs = scanTranscriptEvents(rows, { convId: "conv-1" });
  assert.equal(evs.length, 2);
  assert.equal(evs[0].flags.shortIntervalCacheDrop, false);
  assert.equal(evs[0].flags.compactionBefore, false);
  assert.equal(evs[0].flags.modelChanged, false);

  assert.equal(evs[1].flags.shortIntervalCacheDrop, true);
  assert.equal(evs[1].flags.compactionBefore, true);
  assert.equal(evs[1].flags.modelChanged, true);
  assert.equal(evs[1].prevModel, "gemini-4-hydrogen-tiered-high");
  assert.equal(evs[1].flags.lowCache, true);
  assert.equal(evs[1].flags.highContext, true);
  assert.equal(evs[1].isExternal, true);
  assert.ok(evs[1].savedMainTokens > 0);
});

test("readUnifiedTranscriptLedger uses incremental cache, deduplicates proxy entries, and filterRequestEvents filters cleanly", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hc-tledger-"));
  try {
    const brainDir = path.join(root, "brain");
    const dataDir = path.join(root, "data");
    const logDir = path.join(brainDir, "conv-abc", ".system_generated", "logs");
    fs.mkdirSync(logDir, { recursive: true });
    const t0 = Date.parse("2026-12-27T02:00:00Z");
    fs.writeFileSync(
      path.join(logDir, "transcript.jsonl"),
      [
        JSON.stringify({
          step_index: 1,
          type: "PLANNER_RESPONSE",
          created_at: new Date(t0).toISOString(),
          model: "models/p1/deepseek-v4",
          input_tokens: 2000,
          cache_read_tokens: 8000,
          output_tokens: 500,
        }),
        JSON.stringify({
          step_index: 2,
          type: "PLANNER_RESPONSE",
          created_at: new Date(t0 + 30_000).toISOString(),
          model: "gemini-4-hydrogen",
          input_tokens: 1000,
          cache_read_tokens: 9000,
          output_tokens: 300,
        }),
      ].join("\n") + "\n",
      "utf8"
    );

    const proxyEntries = [
      {
        ts: t0 + 1500,
        ok: true,
        providerId: "p1",
        model: "deepseek-v4",
        promptTokens: 10000,
        cachedTokens: 8000,
        totalTokens: 10500,
        durationMs: 32_000,
        savedMainTokens: 7875,
      },
    ];

    const u1 = readUnifiedTranscriptLedger({ brainDir, dataDir, proxyEntries, ttlMs: 0 });
    assert.equal(u1.mode, "transcript+proxy");
    assert.equal(u1.patchFreeReady, true);
    assert.equal(u1.externalSummary.count, 1, "proxy entry within 8s must enrich without double counting");
    assert.equal(u1.nativeSummary.count, 1);
    assert.equal(u1.anomalyCounts.slowLatency, 1);
    assert.equal(u1.anomalyCounts.modelChanged, 1);
    assert.equal(fs.existsSync(path.join(dataDir, "transcript-ledger-cache.json")), true);

    const filtered = filterRequestEvents(u1.requests, { anomaly: "slowLatency" });
    assert.equal(filtered.total, 1);
    assert.equal(filtered.requests[0].latencyMs, 32_000);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
