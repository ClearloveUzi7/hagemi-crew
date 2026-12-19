import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  ProviderHealthTracker,
  classifyErrorKind,
  COOLDOWN_MS,
  WINDOW_SIZE,
} from "./provider-health.mjs";

function tmpHealthFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "provider-health-test-"));
  return path.join(dir, "provider-health.json");
}

test("ProviderHealthTracker: 无记录默认健康 100 分权重 1", () => {
  const tracker = new ProviderHealthTracker(tmpHealthFile());
  const st = tracker.getStatus("p-new");
  assert.equal(st.score, 100);
  assert.equal(st.state, "healthy");
  assert.equal(st.weight, 1);
  assert.equal(st.successRate, 100);
  assert.deepEqual(st.latencies, []);
});

test("ProviderHealthTracker: 成功记录累积延迟并保持健康", () => {
  const tracker = new ProviderHealthTracker(tmpHealthFile());
  for (const ms of [420, 510, 380, 610]) {
    tracker.record("p1", { ok: true, latencyMs: ms });
  }
  const st = tracker.getStatus("p1");
  assert.equal(st.score, 100);
  assert.equal(st.state, "healthy");
  assert.equal(st.weight, 1);
  assert.equal(st.successRate, 100);
  assert.equal(st.avgLatencyMs, 480);
  assert.deepEqual(st.latencies, [420, 510, 380, 610]);
});

test("ProviderHealthTracker: 连续 3 次失败进入隔离并 90s 冷却", () => {
  const tracker = new ProviderHealthTracker(tmpHealthFile());
  const t0 = Date.now();
  tracker.record("p1", { ok: false, latencyMs: 900, errorKind: "rate_limit" });
  tracker.record("p1", { ok: false, latencyMs: 800, errorKind: "rate_limit" });
  assert.equal(tracker.getStatus("p1").state, "degraded");
  tracker.record("p1", { ok: false, latencyMs: 700, errorKind: "rate_limit" });
  const st = tracker.getStatus("p1");
  assert.equal(st.state, "quarantined");
  assert.equal(st.weight, 0);
  assert.equal(st.consecutiveFails, 3);
  assert.ok(st.quarantinedUntil >= t0 + COOLDOWN_MS - 1000 && st.quarantinedUntil <= t0 + COOLDOWN_MS + 5000);
  assert.equal(st.lastErrorKind, "rate_limit");
});

test("ProviderHealthTracker: 冷却到期后转为灰度降权而非永久隔离", () => {
  const tracker = new ProviderHealthTracker(tmpHealthFile());
  tracker.record("p1", { ok: false, latencyMs: 500 });
  tracker.record("p1", { ok: false, latencyMs: 500 });
  tracker.record("p1", { ok: false, latencyMs: 500 });
  const entry = tracker.map.get("p1");
  entry.quarantinedUntil = Date.now() - 10;
  const st = tracker.getStatus("p1");
  assert.equal(st.state, "degraded");
  assert.equal(st.weight, 0.25);
});

test("ProviderHealthTracker: 成功一次可解除连续失败与隔离", () => {
  const tracker = new ProviderHealthTracker(tmpHealthFile());
  tracker.record("p1", { ok: false, latencyMs: 500 });
  tracker.record("p1", { ok: false, latencyMs: 500 });
  tracker.record("p1", { ok: false, latencyMs: 500 });
  tracker.record("p1", { ok: true, latencyMs: 200 });
  const st = tracker.getStatus("p1");
  assert.equal(st.consecutiveFails, 0);
  assert.equal(st.quarantinedUntil, 0);
  assert.notEqual(st.state, "quarantined");
});

test("ProviderHealthTracker: 滑动窗口只保留最近 20 条", () => {
  const tracker = new ProviderHealthTracker(tmpHealthFile());
  for (let i = 0; i < WINDOW_SIZE + 5; i++) {
    tracker.record("p1", { ok: true, latencyMs: 200 + i });
  }
  const entry = tracker.map.get("p1");
  assert.equal(entry.samples.length, WINDOW_SIZE);
  assert.equal(entry.samples[0].latencyMs, 205);
  assert.equal(entry.samples[WINDOW_SIZE - 1].latencyMs, 224);
});

test("ProviderHealthTracker: 持久化与重建加载一致", () => {
  const file = tmpHealthFile();
  const tracker = new ProviderHealthTracker(file);
  tracker.record("p1", { ok: true, latencyMs: 300 });
  tracker.record("p2", { ok: false, latencyMs: 1000, errorKind: "timeout" });
  assert.ok(fs.existsSync(file));

  const reloaded = new ProviderHealthTracker(file);
  assert.equal(reloaded.getStatus("p1").avgLatencyMs, 300);
  assert.equal(reloaded.getStatus("p2").consecutiveFails, 1);
  assert.equal(reloaded.getStatus("p2").lastErrorKind, "timeout");
});

test("ProviderHealthTracker: reset 单个与全部", () => {
  const tracker = new ProviderHealthTracker(tmpHealthFile());
  tracker.record("p1", { ok: false, latencyMs: 500 });
  tracker.record("p2", { ok: false, latencyMs: 500 });
  tracker.reset("p1");
  assert.equal(tracker.getStatus("p1").score, 100);
  assert.equal(tracker.getStatus("p2").consecutiveFails, 1);
  tracker.reset();
  assert.deepEqual(tracker.getAll(), {});
});

test("ProviderHealthTracker: pickCandidate 优先健康渠道，全隔离时兜底高分", () => {
  const tracker = new ProviderHealthTracker(tmpHealthFile());
  for (let i = 0; i < 3; i++) tracker.record("bad", { ok: false, latencyMs: 500 });
  tracker.record("good", { ok: true, latencyMs: 250 });
  const cands = [{ providerId: "bad" }, { providerId: "good" }];
  for (const r of [0, 0.25, 0.5, 0.99]) {
    assert.equal(tracker.pickCandidate(cands, r).providerId, "good");
  }
  // 让 good 也进入隔离：bad 全败 score=0，good 17 成功 + 3 连败 score 更高
  for (let i = 0; i < 16; i++) tracker.record("good", { ok: true, latencyMs: 200 });
  for (let i = 0; i < 3; i++) tracker.record("good", { ok: false, latencyMs: 500 });
  for (let i = 0; i < 17; i++) tracker.record("bad", { ok: false, latencyMs: 500 });
  const badSt = tracker.getStatus("bad");
  const goodSt = tracker.getStatus("good");
  assert.equal(badSt.state, "quarantined");
  assert.equal(goodSt.state, "quarantined");
  assert.ok(goodSt.score > badSt.score);
  assert.equal(tracker.pickCandidate(cands, 0.5).providerId, "good");
  let goodWins = 0;
  for (let i = 0; i < 100; i++) if (tracker.pickCandidate(cands, (i + 0.5) / 100).providerId === "good") goodWins++;
  assert.ok(goodWins >= 70, `expected good to dominate, got ${goodWins}/100`);
});

test("ProviderHealthTracker: 全失败渠道分数归零而非白送 30 延迟分", () => {
  const tracker = new ProviderHealthTracker(tmpHealthFile());
  for (let i = 0; i < 20; i++) tracker.record("p1", { ok: false, latencyMs: 200 });
  const st = tracker.getStatus("p1");
  assert.equal(st.score, 0);
  assert.equal(st.avgLatencyMs, 0);
  assert.equal(st.state, "quarantined");
});

test("ProviderHealthTracker: 冷却到期且连败未清空时保持半开灰度", () => {
  const tracker = new ProviderHealthTracker(tmpHealthFile());
  for (let i = 0; i < 17; i++) tracker.record("p1", { ok: true, latencyMs: 200 });
  for (let i = 0; i < 3; i++) tracker.record("p1", { ok: false, latencyMs: 500 });
  const entry = tracker.map.get("p1");
  assert.ok(tracker.getStatus("p1").score >= 75);
  assert.equal(tracker.getStatus("p1").state, "quarantined");
  entry.quarantinedUntil = Date.now() - 10;
  const st = tracker.getStatus("p1");
  assert.equal(st.state, "degraded");
  assert.equal(st.weight, 0.25);
});

test("ProviderHealthTracker: 空样本但带隔离元数据不虚报健康", () => {
  const file = tmpHealthFile();
  fs.writeFileSync(file, JSON.stringify({ p1: { samples: [], consecutiveFails: 3, quarantinedUntil: Date.now() + 60000 } }), "utf8");
  const tracker = new ProviderHealthTracker(file);
  const st = tracker.getStatus("p1");
  assert.equal(st.state, "quarantined");
  assert.equal(st.weight, 0);
  assert.equal(st.score, 0);
});

test("ProviderHealthTracker: 损坏 JSON 自动重建并可正常写入", () => {
  const file = tmpHealthFile();
  fs.writeFileSync(file, "{corrupt", "utf8");
  const tracker = new ProviderHealthTracker(file);
  assert.equal(tracker.getStatus("p1").score, 100);
  tracker.record("p1", { ok: true, latencyMs: 120 });
  const disk = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(disk.p1.samples.length, 1);
});

test("ProviderHealthTracker: 多实例写入合并而非互相覆盖", () => {
  const file = tmpHealthFile();
  const a = new ProviderHealthTracker(file);
  const b = new ProviderHealthTracker(file);
  a.record("provA", { ok: true, latencyMs: 300 });
  b.record("provB", { ok: true, latencyMs: 400 });
  a.record("provA", { ok: true, latencyMs: 350 });
  const disk = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.ok(disk.provA && disk.provB, "both providers should be kept on disk");
  assert.equal(disk.provA.samples.length, 2);
  // 两个独立实例各自心跳后都保留
  const c = new ProviderHealthTracker(file);
  assert.equal(c.getStatus("provA").successRate, 100);
  assert.equal(c.getStatus("provB").avgLatencyMs, 400);
});

test("ProviderHealthTracker: pickCandidate 兼容 provider 字段与字符串候选", () => {
  const tracker = new ProviderHealthTracker(tmpHealthFile());
  for (let i = 0; i < 3; i++) tracker.record("bad", { ok: false, latencyMs: 500 });
  const picked = tracker.pickCandidate([{ provider: "bad" }, { provider: "good" }], 0.5);
  assert.equal(picked.provider, "good");
  const pickedStr = tracker.pickCandidate(["bad", "good"], 0.5);
  assert.equal(pickedStr, "good");
});

test("classifyErrorKind: 区分限流/超时/鉴权/网络/服务端错误", () => {
  assert.equal(classifyErrorKind("HTTP 429 Too Many Requests"), "rate_limit");
  assert.equal(classifyErrorKind("request timeout after 30s"), "timeout");
  assert.equal(classifyErrorKind("401 Unauthorized"), "auth");
  assert.equal(classifyErrorKind("502 Bad Gateway"), "server");
  assert.equal(classifyErrorKind("fetch failed: ECONNRESET"), "network");
  assert.equal(classifyErrorKind(""), "");
  assert.equal(classifyErrorKind("something odd"), "error");
});
