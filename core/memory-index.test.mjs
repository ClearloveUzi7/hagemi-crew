/**
 * core/memory-index.test.mjs
 * 蓝汐认知图谱 FTS5 统一检索引擎单测（零外部依赖）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { MemoryIndex, tokenizeCjk } from "./memory-index.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("MemoryIndex: 默认 dbPath 动态读取 STITUO_DATA_DIR", () => {
  const prev = process.env.STITUO_DATA_DIR;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "memory-index-env-"));
  let idx = null;
  try {
    process.env.STITUO_DATA_DIR = tmp;
    idx = new MemoryIndex();
    assert.equal(idx.dbPath, path.join(tmp, "memory-index.sqlite"));
  } finally {
    try { idx?.close?.(); } catch {}
    if (prev === undefined) delete process.env.STITUO_DATA_DIR;
    else process.env.STITUO_DATA_DIR = prev;
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
});

test("tokenizeCjk slices Chinese bigrams and preserves English tokens", () => {
  const tok = tokenizeCjk("防附和盲答 Chatroom FTS5");
  assert.match(tok, /防附/);
  assert.match(tok, /附和/);
  assert.match(tok, /盲答/);
  assert.match(tok, /chatroom/);
  assert.match(tok, /fts5/);
});

test("MemoryIndex FTS5 search hits Chinese and English memories", () => {
  const idx = new MemoryIndex(":memory:");
  idx.upsert({
    id: "m1",
    source: "project_rule",
    layer: "anchor",
    importance: 0.95,
    title: "上游红线",
    content: "禁止向 vendor/uncontrolled 目录写入自研业务模块"
  });
  idx.upsert({
    id: "m2",
    source: "chatroom_mem",
    layer: "episodic",
    importance: 0.4,
    title: "闲聊",
    content: "昨晚猫娘在深夜茶馆聊起了冰美式"
  });

  const hits = idx.search("自研业务模块");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, "m1");
  assert.equal(hits[0].layer, "anchor");
  idx.close();
});

test("MemoryIndex enforces hard protection for anchor and importance >= 0.7", () => {
  const idx = new MemoryIndex(":memory:");
  idx.upsert({ id: "hp1", layer: "knowledge", importance: 0.8, content: "重要架构决策" });
  assert.throws(() => idx.remove("hp1"), (err) => err.code === "HARD_PROTECTED");
  assert.equal(idx.remove("hp1", { force: true }), true);
  assert.equal(idx.get("hp1"), null);
  idx.close();
});

test("MemoryIndex supports bitemporal supersedes evolution", () => {
  const idx = new MemoryIndex(":memory:");
  idx.upsert({ id: "old_1", layer: "knowledge", importance: 0.75, content: "缓存层选型使用独立 Redis 进程" });
  idx.upsert({ id: "new_1", layer: "knowledge", importance: 0.85, supersedes: "old_1", content: "缓存层选型改用本地 SQLite 零依赖" });

  const active = idx.search("缓存层选型");
  assert.equal(active.length, 1);
  assert.equal(active[0].id, "new_1");

  const withHistory = idx.search("缓存层选型", { includeSuperseded: true });
  assert.equal(withHistory.length, 2);
  idx.close();
});

test("MemoryIndex isolates intimate private partitions from normal searches", () => {
  const idx = new MemoryIndex(":memory:");
  idx.upsert({ id: "priv_1", roomId: "room_secret", intimate: true, content: "今天心情低落不想写代码" });
  idx.upsert({ id: "pub_1", roomId: "room_work", intimate: false, content: "今天心情不错继续写代码" });

  const pubHits = idx.search("写代码");
  assert.equal(pubHits.length, 1);
  assert.equal(pubHits[0].id, "pub_1");

  const privHits = idx.search("写代码", { roomId: "room_secret", includeIntimate: true });
  assert.equal(privHits.some((x) => x.id === "priv_1"), true);
  idx.close();
});

test("MemoryIndex search increments hit_count only on real FTS hits and supports touch:false", () => {
  const idx = new MemoryIndex(":memory:");
  idx.upsert({ id: "tide_1", layer: "knowledge", importance: 0.8, title: "潮汐记忆", content: "命中一次就涨潮一次" });

  assert.equal(idx.get("tide_1").hitCount, 0);
  const first = idx.search("涨潮");
  assert.equal(first.length, 1);
  assert.equal(idx.get("tide_1").hitCount, 1);

  // touch:false 可用于预览/统计，不应改变权重
  idx.search("涨潮", { touch: false });
  assert.equal(idx.get("tide_1").hitCount, 1);

  // 空查询走最近高重要度列表，不算 FTS 命中
  idx.search("");
  assert.equal(idx.get("tide_1").hitCount, 1);

  idx.search("涨潮");
  assert.equal(idx.get("tide_1").hitCount, 2);
  idx.close();
});

test("MemoryIndex safely escapes FTS5 syntax characters without throwing", () => {
  const idx = new MemoryIndex(":memory:");
  idx.upsert({ id: "safe_1", layer: "knowledge", importance: 0.8, content: "检索查询包含引号与布尔运算符也不能崩" });
  for (const q of ['"', 'foo OR "bar"', 'NOT -bad * (x)', 'AND OR NOT', "'''", 'a:b^c']) {
    assert.doesNotThrow(() => idx.search(q));
  }
  const hits = idx.search('"检索" OR "布尔"');
  assert.equal(hits.some((h) => h.id === "safe_1"), true);
  idx.close();
});

test("MemoryIndex tidal sweep preserves hard-protected memories and sweeps old transient ones", () => {
  const idx = new MemoryIndex(":memory:");
  const oldTs = Date.now() - 45 * 86400000;
  idx.upsert({ id: "keep_anchor", layer: "anchor", importance: 0.9, content: "永久铁律", createdAt: oldTs });
  // 手动把 updated_at 拨回 45 天前模拟陈旧数据
  idx.db.prepare("UPDATE memories SET updated_at = ? WHERE id = ?").run(oldTs, "keep_anchor");

  idx.upsert({ id: "drop_ep", layer: "episodic", importance: 0.3, content: "45天前的闲聊碎片", createdAt: oldTs });
  idx.db.prepare("UPDATE memories SET updated_at = ? WHERE id = ?").run(oldTs, "drop_ep");

  const res = idx.sweepDecayed({ maxAgeDays: 30 });
  assert.equal(res.swept, 1);
  assert.ok(idx.get("keep_anchor"));
  assert.equal(idx.get("drop_ep"), null);
  idx.close();
});
