import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  MAX_INLINE_UTF8_BYTES,
  clampUtf8Bytes,
  allocateDynamicBudget,
  applyCompactReturn,
} from "../lib/compact-return.mjs";

const BAD_CHAR = String.fromCharCode(0xfffd);
const FOLD_MARKER_TEXT = "中间输出已按字节帽折叠";

function assertCleanUtf8(text, label = "text") {
  assert.ok(!String(text).includes(BAD_CHAR), `${label} contains U+FFFD replacement char`);
  assert.equal(Buffer.from(String(text), "utf8").toString("utf8"), String(text), `${label} utf8 round-trip mismatch`);
}

function makeTmpDir() {
  const root = process.env.HAGEMI_TEST_TMP || path.join(process.cwd(), "scratch");
  fs.mkdirSync(root, { recursive: true });
  return fs.mkdtempSync(path.join(root, "hg-compact-"));
}

function collabStore(dir) {
  return {
    dataDir: dir,
    getPublicConfig: () => ({ worker: { reinforceMode: "collab" } }),
  };
}

test("clampUtf8Bytes folds pure Chinese within 8,800 bytes and keeps note", () => {
  const src = "汉".repeat(5000);
  const note = "\n[note]";
  const out = clampUtf8Bytes(src, 8800, note);
  assert.ok(Buffer.byteLength(out, "utf8") <= 8800);
  assertCleanUtf8(out);
  assert.ok(out.includes(FOLD_MARKER_TEXT));
  assert.ok(out.endsWith(note));
  assert.ok(out.startsWith("汉"));
});

test("clampUtf8Bytes folds emoji/surrogate pairs at UTF-8 boundaries", () => {
  const src = "😀𠀀".repeat(3000);
  const out = clampUtf8Bytes(src, 500, "N");
  assert.ok(Buffer.byteLength(out, "utf8") <= 500);
  assertCleanUtf8(out);
  assert.ok(out.includes(FOLD_MARKER_TEXT));
  assert.ok(out.endsWith("N"));
});

test("clampUtf8Bytes keeps short text untouched and survives tiny budgets", () => {
  assert.equal(clampUtf8Bytes("短文本", 8800, "NOTE"), "短文本");
  assert.equal(clampUtf8Bytes("", 8800, "NOTE"), "");

  const tiny = clampUtf8Bytes("汉字测试".repeat(20), 10, "NOTE");
  assert.ok(Buffer.byteLength(tiny, "utf8") <= 10);
  assertCleanUtf8(tiny);

  const zero = clampUtf8Bytes("汉字测试".repeat(20), 0, "NOTE");
  assert.equal(zero, "");
});

test("clampUtf8Bytes handles JSON-heavy text without corruption", () => {
  const src = '{"a":"\\n\\"值\\""}'.repeat(500);
  const out = clampUtf8Bytes(src, 1000, "\nNOTE");
  assert.ok(Buffer.byteLength(out, "utf8") <= 1000);
  assertCleanUtf8(out);
  assert.ok(out.includes(FOLD_MARKER_TEXT));
});

test("allocateDynamicBudget never exceeds totalBytes (mixed / all-pass / all-fail / empty)", () => {
  const items = [
    { id: "p1", ok: true, text: "a".repeat(1000) },
    { id: "f1", ok: false, text: "b".repeat(5000) },
    { id: "p2", ok: true, text: "c".repeat(10) },
    { id: "f2", text: "d".repeat(5000) },
  ];
  const alloc = allocateDynamicBudget(items, 8800, { passCap: 240 });
  assert.equal(alloc.length, 4);
  const sum = alloc.reduce((a, x) => a + x.maxBytes, 0);
  assert.ok(sum <= 8800, `sum=${sum}`);
  assert.equal(alloc[0].maxBytes, 240);
  assert.equal(alloc[2].maxBytes, 10);
  assert.equal(alloc[1].maxBytes, alloc[3].maxBytes);

  const allPass = allocateDynamicBudget(
    [{ ok: true, text: "x".repeat(500) }, { ok: true, text: "y".repeat(500) }],
    100
  );
  assert.ok(allPass.reduce((a, x) => a + x.maxBytes, 0) <= 100);

  const allFail = allocateDynamicBudget([{ ok: false, text: "" }, { ok: false, text: "" }], 101);
  assert.equal(allFail[0].maxBytes, 50);
  assert.equal(allFail[1].maxBytes, 50);

  assert.deepEqual(allocateDynamicBudget([], 8800), []);
  assert.deepEqual(allocateDynamicBudget(null, 8800), []);

  const cjk = allocateDynamicBudget([{ ok: true, text: "汉".repeat(100) }], 8800);
  assert.equal(cjk[0].maxBytes, 240); // 300 UTF-8 bytes capped to passCap
});

test("applyCompactReturn caps whole JSON to 8,800 bytes and persists raw log", () => {
  const dir = makeTmpDir();
  try {
    const big = '中英混排😀{"k":"' + "汉".repeat(2000) + '"}\n';
    const raw = big.repeat(3);
    const res = { runId: "run-compact-1", status: "ok", summary: raw, trace: [{ x: 1 }, { x: 2 }] };
    const out = applyCompactReturn(res, collabStore(dir));

    assert.equal(out.compactedByTier, "collab");
    assert.equal(out.traceOmitted, 2);
    assert.equal(out.originalChars, raw.length);
    assert.ok(out.fullLogPath && fs.existsSync(out.fullLogPath));

    const bytes = Buffer.byteLength(JSON.stringify(out), "utf8");
    assert.ok(bytes <= MAX_INLINE_UTF8_BYTES, `json bytes=${bytes}`);
    assertCleanUtf8(out.summary, "summary");
    assert.ok(out.summary.length > 0);

    const logged = JSON.parse(fs.readFileSync(out.fullLogPath, "utf8"));
    assert.equal(logged.summary, raw);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("applyCompactReturn accounts for wrapper fields when enforcing the byte cap", () => {
  const dir = makeTmpDir();
  try {
    const big = "😀汉".repeat(800); // 1600 UTF-16 chars > collab maxChars, 5600 UTF-8 bytes
    const res = { runId: "run-wrapper-1", status: "ok", summary: big, extra: "x".repeat(6000) };
    const out = applyCompactReturn(res, collabStore(dir));

    assert.equal(out.compactedByTier, "collab");
    assert.equal(out.extra.length, 6000);
    const bytes = Buffer.byteLength(JSON.stringify(out), "utf8");
    assert.ok(bytes <= MAX_INLINE_UTF8_BYTES, `json bytes=${bytes}`);
    assert.ok(Buffer.byteLength(out.summary, "utf8") < Buffer.byteLength(big, "utf8"));
    assertCleanUtf8(out.summary, "summary");
    assert.ok(out.summary.includes(FOLD_MARKER_TEXT) || out.summary.length === 0);

    const logged = JSON.parse(fs.readFileSync(out.fullLogPath, "utf8"));
    assert.equal(logged.summary, big);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("applyCompactReturn stays within cap when JSON escaping expands the summary", () => {
  const dir = makeTmpDir();
  try {
    const line = '{"k":"\\"值\\"\\n"}';
    const raw = `${line}\n`.repeat(300); // > 1400 chars and > 20 lines
    const res = { runId: "run-json-1", status: "ok", summary: raw, extra: "y".repeat(7600) };
    const out = applyCompactReturn(res, collabStore(dir));

    assert.equal(out.compactedByTier, "collab");
    const bytes = Buffer.byteLength(JSON.stringify(out), "utf8");
    assert.ok(bytes <= MAX_INLINE_UTF8_BYTES, `json bytes=${bytes}`);
    assertCleanUtf8(out.summary, "summary");

    const logged = JSON.parse(fs.readFileSync(out.fullLogPath, "utf8"));
    assert.equal(logged.summary, raw);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("applyCompactReturn leaves non-enabled tier and log-write-failure results uncompressed", () => {
  const dir = makeTmpDir();
  try {
    const raw = "汉".repeat(5000);
    const res = { runId: "run-smart-1", summary: raw };
    const smartStore = { dataDir: dir, getPublicConfig: () => ({ worker: { reinforceMode: "smart" } }) };
    assert.equal(applyCompactReturn(res, smartStore), res);

    const blocker = path.join(dir, "blocker-file");
    fs.writeFileSync(blocker, "x", "utf8");
    const brokenStore = { dataDir: path.join(blocker, "nested"), getPublicConfig: () => ({ worker: { reinforceMode: "collab" } }) };
    const out = applyCompactReturn(res, brokenStore);
    assert.equal(out.compactSkipped, "log-write-failed");
    assert.equal(out.summary, raw);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
