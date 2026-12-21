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

  const indented = JSON.stringify(items, null, 2);
  assert.deepEqual(expandFromRaw(indented, crushed), items);
  assert.throws(
    () => expandFromRaw(indented.replace('"id": 0', '"id": 99'), crushed),
    (err) => err && err.code === "RAW_HASH_MISMATCH"
  );
});

test("json-crusher: key-aware anomaly detection handles positive/negative/status keys accurately", () => {
  // 负向键正例
  assert.equal(hasAnomaly({ failed: true }), true);
  assert.equal(hasAnomaly({ timeout: true }), true);
  assert.equal(hasAnomaly({ failed: 3 }), true);
  assert.equal(hasAnomaly({ error: "Connection refused" }), true);
  assert.equal(hasAnomaly({ failure: "disk full" }), true);
  assert.equal(hasAnomaly({ exception: { message: "boom" } }), true);

  // 负向键反例
  assert.equal(hasAnomaly({ failed: false }), false);
  assert.equal(hasAnomaly({ timeout: false }), false);
  assert.equal(hasAnomaly({ failed: 0 }), false);
  assert.equal(hasAnomaly({ error: "" }), false);
  assert.equal(hasAnomaly({ error: "0" }), false);
  assert.equal(hasAnomaly({ error: "none" }), false);
  assert.equal(hasAnomaly({ error: "false" }), false);
  assert.equal(hasAnomaly({ errors: [] }), false);
  assert.equal(hasAnomaly({ error: {} }), false);

  // 正向键正反例
  assert.equal(hasAnomaly({ ok: false }), true);
  assert.equal(hasAnomaly({ ok: "false" }), true);
  assert.equal(hasAnomaly({ success: false }), true);
  assert.equal(hasAnomaly({ success: "false" }), true);
  assert.equal(hasAnomaly({ passed: false }), true);
  assert.equal(hasAnomaly({ passed: "false" }), true);
  assert.equal(hasAnomaly({ ok: true, success: true, passed: true }), false);

  // status / code 键（含数字边界，避免无边界 4xx 误判）
  assert.equal(hasAnomaly({ status: 500 }), true);
  assert.equal(hasAnomaly({ code: 404 }), true);
  assert.equal(hasAnomaly({ status: "404" }), true);
  assert.equal(hasAnomaly({ code: "503" }), true);
  assert.equal(hasAnomaly({ status: "timeout" }), true);
  assert.equal(hasAnomaly({ status: 200, code: "200" }), false);
  assert.equal(hasAnomaly({ status: "400ms" }), false);
  assert.equal(hasAnomaly({ status: "404 items" }), false);
  assert.equal(hasAnomaly({ status: "ok" }), false);
});

test("json-crusher: returns null when maxBytes cannot fit skeleton and compresses oversized small arrays", () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ id: i, status: "ok" }));
  assert.equal(crushJsonArray(many, { maxBytes: 1 }), null);

  const bigSmall = [
    { id: 1, detail: "a".repeat(500) },
    { id: 2, detail: "b".repeat(500) },
  ];
  const compressed = crushJsonArray(bigSmall, { maxBytes: 300, maxItemBytes: 80 });
  assert.equal(compressed.crushed, true);
  assert.ok(bytes(JSON.stringify(compressed)) <= 300);
  assert.equal(crushJsonArray(bigSmall, { maxBytes: 1 }), null);
});

test("json-crusher: crushJsonl ignores non-object JSON lines and counts them in badLines", () => {
  const objs = Array.from({ length: 10 }, (_, i) => ({ id: i, status: i === 5 ? "failed" : "ok" }));
  const input = [
    ...objs.map((o) => JSON.stringify(o)),
    "123",
    "null",
    "true",
    "[1,2,3]",
    '"just-a-string"',
    "{broken",
  ].join("\n");
  const res = crushJsonl(input, { head: 2, tail: 1, maxBytes: 4000 });
  assert.equal(res.crushed, true);
  assert.equal(res.totalItems, 10);
  assert.equal(res.badLines, 6);
  assert.equal(crushJsonl(input, { maxBytes: 1 }), null);
});

test("json-crusher: circular references and BigInt never throw in crushJsonArray or findAnomaly", () => {
  const cyc = { name: "loop" };
  cyc.self = cyc;
  assert.equal(findAnomaly(cyc), null);

  const smallCyc = crushJsonArray([cyc]);
  assert.equal(smallCyc, null);
  assert.doesNotThrow(() => JSON.stringify(smallCyc));

  const largeWithCyc = Array.from({ length: 15 }, (_, i) => (i === 7 ? cyc : { id: i }));
  const largeRes = crushJsonArray(largeWithCyc);
  assert.equal(largeRes, null);
  assert.doesNotThrow(() => JSON.stringify(largeRes));

  const bigIntRes = crushJsonArray([{ id: 1n }]);
  assert.equal(bigIntRes, null);
  assert.doesNotThrow(() => JSON.stringify(bigIntRes));
});

test("json-crusher: crushJsonl keeps badLines suffix inside maxBytes and small arrays include wrapper bytes", () => {
  const objs = Array.from({ length: 12 }, (_, i) => ({ id: i, status: i === 4 ? "failed" : "ok" }));
  const input = [...objs.map((o) => JSON.stringify(o)), "{bad"].join("\n");
  for (const maxBytes of [150, 180, 185, 192, 200, 220, 260, 400]) {
    const res = crushJsonl(input, { maxBytes });
    if (res) {
      assert.ok(bytes(JSON.stringify(res)) <= maxBytes, `crushJsonl over maxBytes=${maxBytes}`);
    }
  }
  assert.equal(crushJsonl(input, { maxBytes: 1 }), null);

  const tiny = [{ id: 1 }];
  assert.equal(crushJsonArray(tiny, { maxBytes: 20 }), null);
  const small = crushJsonArray(tiny, { maxBytes: 60 });
  assert.equal(small.crushed, false);
  assert.ok(bytes(JSON.stringify(small)) <= 60);
});
