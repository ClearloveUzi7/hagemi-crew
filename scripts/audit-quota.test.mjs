/**
 * scripts/audit-quota.test.mjs — P1-4 离线 transcript.jsonl 审计单测
 * 覆盖：真实 Antigravity schema（created_at ISO + 顶层 input/cache_read/output_tokens + thinking 文本）、
 * roadmap 原假设 schema（timestamp 秒/毫秒 + usage.* camelCase + thinkingTokens 燃烧告警）、
 * 零 promptTokens 除零保护、CLI --json 退出码 0、自动发现最新 transcript 与缺失文件报错。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import {
  auditTranscriptLines,
  auditTranscriptText,
  auditTranscriptFile,
  findLatestTranscript,
  defaultTranscriptRoot,
  parseTimestamp,
  extractUsage,
  THINKING_BURN_MIN_TOK,
  THINKING_BURN_MIN_SHARE,
  GAP_WARN_MS,
} from "./audit-quota.mjs";

const ROOT = process.cwd();
const SCRATCH = path.join(ROOT, "scratch");
const SCRIPT = path.join(ROOT, "scripts", "audit-quota.mjs");

function mkTmp(prefix) {
  fs.mkdirSync(SCRATCH, { recursive: true });
  return fs.mkdtempSync(path.join(SCRATCH, prefix));
}

test("真实 schema：created_at ISO + 顶层 input/cache_read/output_tokens，thinking 文本不伪造 token", () => {
  const lines = [
    JSON.stringify({
      step_index: 1,
      type: "PLANNER_RESPONSE",
      created_at: "2026-12-12T00:00:00Z",
      model: "m1",
      input_tokens: 100,
      cache_read_tokens: 900,
      output_tokens: 50,
      thinking: "abcdef",
    }),
    // 非 token 行（工具输出）夹在中间：5 分钟后，但不得计入 gap
    JSON.stringify({ step_index: 2, type: "GENERIC", created_at: "2026-12-12T00:05:00Z", content: "tool output" }),
    '{"step_index":3, broken',
    JSON.stringify({
      step_index: 4,
      type: "PLANNER_RESPONSE",
      created_at: "2026-12-12T00:00:30Z",
      model: "m1",
      input_tokens: 200,
      cache_read_tokens: 800,
      output_tokens: 20,
    }),
    JSON.stringify({
      step_index: 5,
      type: "CHECKPOINT",
      created_at: "2026-12-12T00:02:00Z",
      model: "m2",
      input_tokens: 50,
      cache_read_tokens: 50,
      output_tokens: 10,
    }),
  ];
  const r = auditTranscriptLines(lines, { file: "fixture.jsonl" });

  assert.equal(GAP_WARN_MS, 60_000);
  assert.equal(r.rowsTotal, 5);
  assert.equal(r.malformedRows, 1);
  assert.equal(r.tokenRows, 3);
  assert.equal(r.promptTok, 2100); // (100+900)+(200+800)+(50+50)
  assert.equal(r.cachedTok, 1750);
  assert.equal(r.uncachedTok, 350);
  assert.equal(r.outputTok, 80);
  assert.equal(r.cacheHitRatePct, 83.3);
  assert.equal(r.gapsOver60s, 1); // 00:00:30 -> 00:02:00 = 90s；5 分钟非 token 行不计
  assert.equal(r.maxGapSec, 90);
  assert.equal(r.thinkingTextRows, 1);
  assert.equal(r.thinkingChars, 6);
  assert.equal(r.thinkingTok, 0);
  assert.equal(r.thinkingBurnAlerts, 0);
  assert.deepEqual(r.tokenRowsByType, { PLANNER_RESPONSE: 2, CHECKPOINT: 1 });
  assert.deepEqual(r.schema.tokenShapes, ["top-level"]);
  assert.deepEqual(r.schema.timeFields, ["created_at"]);
  assert.equal(r.schema.thinkingTokensAvailable, false);
  assert.ok(r.warnings.includes("THINKING_TOKENS_ABSENT"));
  assert.ok(r.warnings.includes("MALFORMED_ROWS_SKIPPED"));
  assert.equal(r.sampleRows.length, 3);
  assert.equal(r.sampleRows[0].thinkingChars, 6);
  assert.equal(r.firstAt, "2026-12-12T00:00:00.000Z");
  assert.equal(r.lastAt, "2026-12-12T00:02:00.000Z");
});

test("假设 schema：timestamp 秒/毫秒 + usage.* 触发 thinking burn 告警并保护除零", () => {
  const lines = [
    JSON.stringify({
      type: "PLANNER_RESPONSE",
      timestamp: 1700000000, // 秒
      usage: { promptTokens: 1000, cachedTokens: 800, thinkingTokens: 30000, completionTokens: 20000 },
    }),
    JSON.stringify({
      type: "PLANNER_RESPONSE",
      timestamp: 1700000065000, // 毫秒，+65s
      usage: { promptTokens: 0, cachedTokens: 0, thinkingTokens: 0, completionTokens: 5 },
    }),
    JSON.stringify({
      type: "PLANNER_RESPONSE",
      timestamp: 1700000200000, // +135s
      usage: { promptTokens: 500, cachedTokens: 100, thinkingTokens: 1000, completionTokens: 1000 },
    }),
  ];
  const r = auditTranscriptLines(lines, { file: "assumed.jsonl" });

  assert.equal(THINKING_BURN_MIN_TOK, 30_000);
  assert.equal(THINKING_BURN_MIN_SHARE, 0.6);
  assert.equal(r.tokenRows, 3);
  assert.equal(r.promptTok, 1500);
  assert.equal(r.cachedTok, 900);
  assert.equal(r.cacheHitRatePct, 60);
  assert.equal(r.outputTok, 21005);
  assert.equal(r.thinkingTok, 31000);
  assert.equal(r.thinkingBurnAlerts, 1); // 行 1: 30000/(30000+20000)=0.6 达阈值；行 3 占 0.5 不告警
  assert.equal(r.gapsOver60s, 2);
  assert.equal(r.maxGapSec, 135);
  assert.deepEqual(r.schema.tokenShapes, ["usage"]);
  assert.deepEqual(r.schema.timeFields, ["timestamp"]);
  assert.equal(r.schema.thinkingTokensAvailable, true);
  assert.ok(!r.warnings.includes("THINKING_TOKENS_ABSENT"));
  assert.equal(r.firstAt, "2023-11-14T22:13:20.000Z");

  const zero = auditTranscriptLines([JSON.stringify({ usage: { promptTokens: 0, completionTokens: 10 } })]);
  assert.equal(zero.tokenRows, 1);
  assert.equal(zero.promptTok, 0);
  assert.equal(zero.cacheHitRatePct, 0); // 除零保护
  assert.equal(zero.gapsOver60s, 0);
});

test("CLI --json 与人类摘要均退出码 0，文件路径解析正确", () => {
  const dir = mkTmp("hc-audit-quota-cli-");
  try {
    const file = path.join(dir, "sample.jsonl");
    fs.writeFileSync(
      file,
      [
        JSON.stringify({
          type: "PLANNER_RESPONSE",
          created_at: "2026-12-12T00:00:00Z",
          input_tokens: 10,
          cache_read_tokens: 90,
          output_tokens: 5,
        }),
        "not-json",
      ].join("\n") + "\n",
      "utf8",
    );

    const jsonRes = spawnSync(process.execPath, [SCRIPT, file, "--json"], { encoding: "utf8" });
    assert.equal(jsonRes.status, 0, jsonRes.stderr);
    assert.equal(jsonRes.stderr, "");
    const report = JSON.parse(jsonRes.stdout);
    assert.equal(report.file, path.resolve(file));
    assert.equal(report.tokenRows, 1);
    assert.equal(report.malformedRows, 1);
    assert.equal(report.cacheHitRatePct, 90);
    assert.ok(report.warnings.includes("THINKING_FIELD_ABSENT"));

    const humanRes = spawnSync(process.execPath, [SCRIPT, file], { encoding: "utf8" });
    assert.equal(humanRes.status, 0, humanRes.stderr);
    assert.match(humanRes.stdout, /cacheHitRatePct: 90/);
    assert.match(humanRes.stdout, /rows: 2 \(tokenRows=1, malformed=1\)/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("自动发现最新 transcript（--root）与缺失文件退出码 1", () => {
  const dir = mkTmp("hc-audit-quota-root-");
  try {
    const mk = (conv, mtimeMs, inputTok) => {
      const p = path.join(dir, conv, ".system_generated", "logs", "transcript.jsonl");
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(
        p,
        JSON.stringify({ type: "PLANNER_RESPONSE", created_at: "2026-12-12T00:00:00Z", input_tokens: inputTok, output_tokens: 1 }) + "\n",
        "utf8",
      );
      fs.utimesSync(p, new Date(mtimeMs), new Date(mtimeMs));
      return p;
    };
    mk("conv-a", 1700000000000, 10);
    const newer = mk("conv-b", 1700000100000, 20);

    assert.equal(defaultTranscriptRoot(), path.join(os.homedir(), ".gemini", "antigravity", "brain"));
    assert.equal(findLatestTranscript(dir), path.resolve(newer));

    const res = spawnSync(process.execPath, [SCRIPT, "--root", dir, "--json"], { encoding: "utf8" });
    assert.equal(res.status, 0, res.stderr);
    const report = JSON.parse(res.stdout);
    assert.equal(report.file, path.resolve(newer));
    assert.equal(report.promptTok, 20);

    const missing = spawnSync(process.execPath, [SCRIPT, path.join(dir, "does-not-exist.jsonl")], { encoding: "utf8" });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /无法读取 transcript 文件/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("parseTimestamp 超大/异常时间戳不抛 RangeError，输出 null 且报告正常", () => {
  assert.equal(parseTimestamp(1e20), null);
  assert.equal(parseTimestamp(9e15), null);
  assert.equal(parseTimestamp(1.7e18), null); // 微秒级超大数
  assert.equal(parseTimestamp("1e20"), null);
  assert.equal(parseTimestamp("9999999999999999"), null);
  assert.equal(parseTimestamp(-100), null);
  assert.equal(parseTimestamp(0), null);

  const lines = [
    JSON.stringify({ type: "PLANNER_RESPONSE", timestamp: 1e20, input_tokens: 10, output_tokens: 2 }),
    JSON.stringify({ type: "PLANNER_RESPONSE", timestamp: 9e15, input_tokens: 20, output_tokens: 3 }),
    JSON.stringify({ type: "PLANNER_RESPONSE", timestamp: 1.7e18, input_tokens: 30, output_tokens: 4 }),
  ];
  const r = auditTranscriptLines(lines, { file: "bad-ts.jsonl" });
  assert.equal(r.tokenRows, 3);
  assert.equal(r.promptTok, 60);
  assert.equal(r.firstAt, null);
  assert.equal(r.lastAt, null);
  assert.equal(r.sampleRows[0].at, null);
  assert.equal(r.sampleRows[1].at, null);
  assert.equal(r.sampleRows[2].at, null);
  assert.ok(r.warnings.includes("THINKING_FIELD_ABSENT"));
});

test("extractUsage 区分 usage.input_tokens 与 usage.promptTokens 并钳制 cacheHitRatePct <= 100", () => {
  const claudeUsage = extractUsage({ usage: { input_tokens: 100, cache_read_input_tokens: 900, output_tokens: 20 } });
  assert.deepEqual(claudeUsage, {
    promptTok: 1000,
    cachedTok: 900,
    uncachedTok: 100,
    thinkingTok: 0,
    outputTok: 20,
    shape: "usage",
    promptIncludesCached: false,
  });

  const claudeReport = auditTranscriptLines([
    JSON.stringify({ type: "PLANNER_RESPONSE", created_at: "2026-12-12T00:00:00Z", usage: { input_tokens: 100, cache_read_input_tokens: 900 } }),
  ]);
  assert.equal(claudeReport.promptTok, 1000);
  assert.equal(claudeReport.uncachedTok, 100);
  assert.equal(claudeReport.cachedTok, 900);
  assert.equal(claudeReport.cacheHitRatePct, 90);
  assert.ok(!claudeReport.warnings.includes("CACHE_EXCEEDS_PROMPT"));

  const promptReport = auditTranscriptLines([
    JSON.stringify({ type: "PLANNER_RESPONSE", created_at: "2026-12-12T00:00:00Z", usage: { promptTokens: 1000, cachedTokens: 800 } }),
  ]);
  assert.equal(promptReport.promptTok, 1000);
  assert.equal(promptReport.uncachedTok, 200);
  assert.equal(promptReport.cachedTok, 800);
  assert.equal(promptReport.cacheHitRatePct, 80);
  assert.ok(!promptReport.warnings.includes("CACHE_EXCEEDS_PROMPT"));

  const overCache = auditTranscriptLines([
    JSON.stringify({ type: "PLANNER_RESPONSE", usage: { promptTokens: 100, cachedTokens: 900 } }),
  ]);
  assert.equal(overCache.cacheHitRatePct, 100);
  assert.ok(overCache.warnings.includes("CACHE_EXCEEDS_PROMPT"));
});

test("UTF-8 BOM 剥离与 --root 缺参/非法参数退出码 1", () => {
  const bomText = "\uFEFF" + JSON.stringify({ type: "PLANNER_RESPONSE", input_tokens: 42, output_tokens: 8 }) + "\n";
  const r = auditTranscriptText(bomText, { file: "bom.jsonl" });
  assert.equal(r.malformedRows, 0);
  assert.equal(r.tokenRows, 1);
  assert.equal(r.promptTok, 42);

  for (const args of [["--root"], ["--root", "--json"], ["--root="]]) {
    const res = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
    assert.equal(res.status, 1, `args=${JSON.stringify(args)} should fail`);
    assert.match(res.stderr, /--root/);
  }
});
