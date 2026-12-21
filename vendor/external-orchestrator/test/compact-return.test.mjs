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
import { expandFromRaw } from "../lib/json-crusher.mjs";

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
    const line = 'log: {"k":"\\"值\\"\\n"}';
    const raw = `${line}\n`.repeat(300); // > 1400 chars and > 20 lines（非 JSONL，走普通折叠）
    const res = { runId: "run-json-1", status: "ok", summary: raw, extra: "y".repeat(7600) };
    const out = applyCompactReturn(res, collabStore(dir));

    assert.equal(out.compactedByTier, "collab");
    assert.equal(out.jsonCrushed, undefined);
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

test("applyCompactReturn crushes large JSON array, keeps anomalies, and retains fullLogPath raw log", () => {
  const dir = makeTmpDir();
  try {
    const items = [];
    for (let i = 0; i < 120; i++) {
      items.push({
        id: i,
        status: i === 57 ? "error" : "ok",
        message: `row-${i}-` + "x".repeat(20),
        ...(i === 57 ? { error: "boom-E57" } : {}),
      });
    }
    const raw = JSON.stringify(items, null, 2);
    const res = { runId: "run-crush-arr-1", status: "ok", summary: raw };
    const out = applyCompactReturn(res, collabStore(dir));

    assert.equal(out.compactedByTier, "collab");
    assert.equal(out.jsonCrushed.format, "json-array");
    assert.equal(out.jsonCrushed.totalItems, 120);
    assert.equal(out.jsonCrushed.rawTextPath, out.fullLogPath);
    assert.equal(out.jsonCrushed.rawSha256Basis, "JSON.stringify(items)");
    assert.ok(out.fullLogPath && fs.existsSync(out.fullLogPath));
    assert.ok(Buffer.byteLength(JSON.stringify(out), "utf8") <= MAX_INLINE_UTF8_BYTES);
    assertCleanUtf8(out.summary, "summary");

    const crushed = JSON.parse(out.summary);
    assert.equal(crushed.crushed, true);
    assert.equal(crushed.reversible, false);
    assert.equal(crushed.totalItems, 120);
    assert.equal(crushed.rawSha256, out.jsonCrushed.rawSha256);
    assert.ok(crushed.anomalies.some((a) => a.index === 57 && a.sample.includes("boom-E57")));
    assert.equal(expandFromRaw(JSON.stringify(items), crushed).length, 120);

    const logged = JSON.parse(fs.readFileSync(out.fullLogPath, "utf8"));
    assert.equal(logged.summary, raw);
    assert.equal(expandFromRaw(logged.summary, crushed).length, 120);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("applyCompactReturn crushes large JSONL with bad-line tolerance and records fullLogPath + hash basis", () => {
  const dir = makeTmpDir();
  try {
    const lines = [];
    for (let i = 0; i < 60; i++) {
      if (i === 13) lines.push("not-json-{broken");
      lines.push(JSON.stringify({
        i,
        status: i === 44 ? "failed" : "ok",
        detail: "d".repeat(40),
        ...(i === 44 ? { error: "E44-timeout" } : {}),
      }));
    }
    const raw = lines.join("\n") + "\n";
    const res = { runId: "run-crush-jsonl-1", status: "ok", summary: raw };
    const out = applyCompactReturn(res, collabStore(dir));

    assert.equal(out.compactedByTier, "collab");
    assert.equal(out.jsonCrushed.format, "jsonl");
    assert.equal(out.jsonCrushed.badLines, 1);
    assert.equal(out.jsonCrushed.rawTextPath, out.fullLogPath);
    assert.equal(out.jsonCrushed.rawSha256Basis, "JSON.stringify(rows)");
    assert.ok(out.fullLogPath && fs.existsSync(out.fullLogPath));
    assert.ok(Buffer.byteLength(JSON.stringify(out), "utf8") <= MAX_INLINE_UTF8_BYTES);

    const crushed = JSON.parse(out.summary);
    assert.equal(crushed.crushed, true);
    assert.equal(crushed.badLines, 1);
    assert.equal(crushed.totalItems, 60);
    assert.ok(crushed.anomalies.some((a) => a.sample.includes("E44-timeout")));

    const loggedText = JSON.parse(fs.readFileSync(out.fullLogPath, "utf8")).summary;
    assert.equal(loggedText, raw);
    const rows = loggedText.split(/\r?\n/).filter((l) => l.trim()).flatMap((l) => {
      try { return [JSON.parse(l)]; } catch { return []; }
    });
    assert.equal(rows.length, 60);
    assert.equal(expandFromRaw(JSON.stringify(rows), crushed).length, 60);
    // 文档约定：不可直接把原始 JSONL 文本喂给 expandFromRaw
    assert.throws(() => expandFromRaw(raw, crushed), (err) => err.code === "RAW_HASH_MISMATCH");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("applyCompactReturn keeps plain text, Markdown, and code on the existing folding path", () => {
  const dir = makeTmpDir();
  try {
    const raw = Array.from({ length: 120 }, (_, i) => `## Section ${i}\nplain line ${i} with 中文 and \`code\` {"not":"jsonl"}`).join("\n");
    const res = { runId: "run-plain-1", status: "ok", summary: raw };
    const out = applyCompactReturn(res, collabStore(dir));

    assert.equal(out.compactedByTier, "collab");
    assert.equal(out.jsonCrushed, undefined);
    assert.ok(out.fullLogPath && fs.existsSync(out.fullLogPath));
    assert.ok(Buffer.byteLength(JSON.stringify(out), "utf8") <= MAX_INLINE_UTF8_BYTES);
    assert.ok(out.summary.includes("已按 collab 档硬压缩"), "expected legacy folding note");
    assertCleanUtf8(out.summary, "summary");

    const logged = JSON.parse(fs.readFileSync(out.fullLogPath, "utf8"));
    assert.equal(logged.summary, raw);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("applyCompactReturn preserves evidence, evidenceSummary, and dependency fields", () => {
  const dir = makeTmpDir();
  try {
    const evidence = [
      {
        id: "ev_1_abcd1234",
        kind: "verify",
        round: 1,
        command: "npm test",
        cwd: "E:/AGY-Office/AGY-Tools",
        exitCode: 0,
        timedOut: false,
        ok: true,
        startedAt: 1766300100000,
        finishedAt: 1766300104500,
        durationMs: 4500,
        logPath: "E:/tmp/data/run-logs/evidence/run-ev-1/r1-1.log",
        logBytes: 18432,
        logTruncated: false,
        outputSha256: "a".repeat(64),
        redacted: true,
        verifiedAt: 1766300104500,
      },
    ];
    const evidenceSummary = { total: 1, passed: 1, failed: 0, ok: true, verifiedAt: 1766300104500 };
    const res = {
      runId: "run-evidence-compact-1",
      status: "completed",
      summary: "汉".repeat(6000),
      evidence,
      evidenceSummary,
      dependsOn: ["run_prev_1"],
      blockedBy: [],
    };
    const out = applyCompactReturn(res, collabStore(dir));

    assert.equal(out.compactedByTier, "collab");
    assert.deepEqual(out.evidence, evidence);
    assert.deepEqual(out.evidenceSummary, evidenceSummary);
    assert.deepEqual(out.dependsOn, ["run_prev_1"]);
    assert.deepEqual(out.blockedBy, []);
    assert.ok(Buffer.byteLength(JSON.stringify(out), "utf8") <= MAX_INLINE_UTF8_BYTES);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("applyCompactReturn falls back cleanly without jsonCrushed when wrapper leaves no room for crushed JSON", () => {
  const dir = makeTmpDir();
  try {
    const items = Array.from({ length: 80 }, (_, i) => ({
      id: i,
      status: i === 10 ? "failed" : "ok",
      detail: `item-${i}-` + "z".repeat(40),
    }));
    const raw = JSON.stringify(items);

    // 场景 A：超大 extra 包装导致剩余预算不足以放下 json-crusher 骨架，必须清除 jsonCrushed 并走普通折叠
    const resHugeExtra = {
      runId: "run-crush-fallback-1",
      status: "ok",
      summary: raw,
      extra: "x".repeat(8200),
    };
    const outA = applyCompactReturn(resHugeExtra, collabStore(dir));
    assert.equal(outA.jsonCrushed, undefined);
    assert.ok(Buffer.byteLength(JSON.stringify(outA), "utf8") <= MAX_INLINE_UTF8_BYTES);
    assertCleanUtf8(outA.summary, "outA.summary");

    // 场景 B：大 evidence 包装 + 大量引号/反斜杠转义膨胀导致重试后仍超帽（或无法容纳），必须清除 jsonCrushed 并回退第 4 步
    const quotePayload = '"\\'.repeat(110);
    const heavyItems = Array.from({ length: 60 }, (_, i) => ({
      id: i,
      status: i === 5 ? "error" : "ok",
      msg: quotePayload,
    }));
    const evidence = [
      {
        id: "ev_big_1",
        command: "node test",
        detail: "e".repeat(7950),
      },
    ];
    const outB = applyCompactReturn(
      { runId: "run-crush-fallback-2", status: "ok", summary: JSON.stringify(heavyItems), evidence },
      collabStore(dir)
    );
    assert.ok(Buffer.byteLength(JSON.stringify(outB), "utf8") <= MAX_INLINE_UTF8_BYTES);
    assert.equal(outB.jsonCrushed, undefined);
    assert.ok(outB.summary.includes("已按 collab 档硬压缩"));
    assertCleanUtf8(outB.summary, "outB.summary");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
