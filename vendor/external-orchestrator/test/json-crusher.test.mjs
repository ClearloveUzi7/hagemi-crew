import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  isAnomalyValue,
  hasAnomaly,
  findAnomaly,
  crushJsonArray,
  crushJsonl,
  expandFromRaw,
  truncateUtf8,
} from "../lib/json-crusher.mjs";

function bytes(text) {
  return Buffer.byteLength(text, "utf8");
}

test("json-crusher: healthy status/code/ok and empty containers are not anomalies", () => {
  assert.equal(isAnomalyValue("ok"), false);
  assert.equal(isAnomalyValue("completed"), false);
  assert.equal(isAnomalyValue("running"), false);
  assert.equal(isAnomalyValue(200), false);
  assert.equal(isAnomalyValue(true), false);
  assert.equal(isAnomalyValue([]), false);
  assert.equal(isAnomalyValue({}), false);
  assert.equal(hasAnomaly({ status: "ok", code: 200, ok: true, errors: [], error: {}, results: "completed" }), false);

  assert.equal(isAnomalyValue("failed"), true);
  assert.equal(isAnomalyValue("timeout"), true);
  assert.equal(isAnomalyValue(500), true);
  assert.equal(isAnomalyValue(false), true);
  assert.equal(isAnomalyValue(["boom"]), true);
  assert.equal(hasAnomaly({ status: "failed" }), true);
  assert.equal(hasAnomaly({ code: 503 }), true);
  assert.equal(hasAnomaly({ ok: false }), true);
  assert.equal(hasAnomaly({ errors: ["disk full"] }), true);
  assert.equal(hasAnomaly({ payload: { nested: { error: "EACCES" } } }), true);
  assert.equal(findAnomaly({ payload: { nested: { error: "timeout" } } }).path, "payload.nested.error");
});

test("json-crusher: small arrays return original items uncrushed and reversible", () => {
  const items = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const res = crushJsonArray(items);
  assert.equal(res.crushed, false);
  assert.equal(res.reversible, true);
  assert.deepEqual(res.items, items);
  assert.equal(crushJsonArray({ not: "array" }), null);
});

test("json-crusher: large arrays keep head/anomalies/tail with hash and bounded samples", () => {
  const items = [];
  for (let i = 0; i < 40; i++) {
    items.push({ id: i, status: "ok", code: 200, payload: `row-${i}` });
  }
  items[7] = { id: 7, status: "failed", code: 503, error: "timeout after 30s" };
  items[25] = { id: 25, error: "EACCES", detail: "中文异常" };

  const raw = JSON.stringify(items);
  const res = crushJsonArray(items, { head: 3, tail: 2, maxAnomalies: 10, maxBytes: 8000 });
  assert.equal(res.crushed, true);
  assert.equal(res.reversible, false);
  assert.equal(res.totalItems, 40);
  assert.equal(res.rawBytes, bytes(raw));
  assert.equal(res.rawSha256, crypto.createHash("sha256").update(raw).digest("hex"));
  assert.equal(res.head.length, 3);
  assert.equal(res.tail.length, 2);
  assert.equal(res.tail[1].id, 39);
  assert.ok(res.anomalies.length >= 2);
  assert.deepEqual(res.anomalies.map((a) => a.index).slice(0, 2), [7, 25]);
  for (const a of res.anomalies) {
    assert.ok(bytes(a.sample) <= 500);
    assert.match(a.sample, /status|error/);
  }
  assert.ok(bytes(JSON.stringify(res)) <= 8000);
});

test("json-crusher: maxAnomalies caps anomaly list and clean arrays have none", () => {
  const items = [];
  for (let i = 0; i < 30; i++) items.push({ id: i, status: i % 2 ? "failed" : "ok" });
  const capped = crushJsonArray(items, { maxAnomalies: 3, head: 1, tail: 1 });
  assert.equal(capped.anomalies.length, 3);
  assert.deepEqual(capped.anomalies.map((a) => a.index), [1, 3, 5]);

  const cleanItems = Array.from({ length: 20 }, (_, i) => ({ id: i, status: "ok", code: 200 }));
  const clean = crushJsonArray(cleanItems);
  assert.equal(clean.anomalies.length, 0);
  assert.equal(clean.crushed, true);
});

test("json-crusher: maxBytes budget trims tail/head/anomalies and huge items are bounded", () => {
  const huge = "中".repeat(3000);
  const items = [];
  for (let i = 0; i < 12; i++) {
    items.push(i === 4 ? { id: i, status: "failed", detail: huge } : { id: i, status: "ok", detail: huge });
  }
  const res = crushJsonArray(items, { head: 3, tail: 2, maxAnomalies: 10, maxBytes: 1500, maxItemBytes: 300 });
  assert.equal(res.crushed, true);
  const outBytes = bytes(JSON.stringify(res));
  assert.ok(outBytes <= 1500, `output ${outBytes} bytes exceeds 1500`);
  assert.ok(res.anomalies.length >= 1, "anomaly should be kept preferentially");
  assert.equal(res.anomalies[0].sample.includes("\uFFFD"), false);
  assert.ok(bytes(res.anomalies[0].sample) <= 500);

  const veryTight = crushJsonArray(items, { head: 3, tail: 2, maxBytes: 600 });
  assert.ok(bytes(JSON.stringify(veryTight)) <= 600);
});

test("json-crusher: truncateUtf8 never splits multibyte code points", () => {
  const s = "汉字😀abc";
  for (let max = 0; max <= bytes(s) + 2; max++) {
    const out = truncateUtf8(s, max);
    assert.ok(bytes(out) <= max, `max=${max} out=${out}`);
    assert.equal(out.includes("\uFFFD"), false);
  }
  assert.equal(truncateUtf8("short", 100), "short");
});

test("json-crusher: crushJsonl parses lines, counts bad lines, and hashes only parsed rows", () => {
  const rows = Array.from({ length: 15 }, (_, i) => ({ id: i, msg: `line-${i}`, status: "ok" }));
  rows[6] = { id: 6, status: "error", error: "fatal crash" };
  const rawText = rows.map((r) => JSON.stringify(r)).join("\n");
  const res = crushJsonl(`${rawText}\nnot-json\n{"broken":\n`, { head: 2, tail: 1, maxBytes: 4000 });
  assert.equal(res.badLines, 2);
  assert.equal(res.crushed, true);
  assert.equal(res.totalItems, 15);
  const expectedRaw = JSON.stringify(rows);
  assert.equal(res.rawSha256, crypto.createHash("sha256").update(expectedRaw).digest("hex"));
  assert.equal(res.anomalies[0].index, 6);
  assert.ok(bytes(JSON.stringify(res)) <= 4000);
});

test("json-crusher: expandFromRaw restores parsed raw only when sha256 matches", () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ id: i, error: i === 10 ? "failed" : null }));
  const raw = JSON.stringify(items);
  const crushed = crushJsonArray(items, { maxBytes: 2000 });
  assert.deepEqual(expandFromRaw(raw, crushed), items);
  assert.throws(
    () => expandFromRaw(raw.replace('"id":0', '"id":99'), crushed),
    (err) => err && err.code === "RAW_HASH_MISMATCH"
  );

  const small = crushJsonArray([{ id: 1 }]);
  assert.deepEqual(expandFromRaw("[{\"id\":1}]", small), [{ id: 1 }]);
});
