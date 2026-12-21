import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  processReadGuard,
  inspectReadGate,
  fileFingerprint,
  resolveReadPath,
} from "../hooks/read-dedup-guard.mjs";

function makeTmpDir() {
  const root = process.env.HAGEMI_TEST_TMP || path.join(process.cwd(), "scratch");
  fs.mkdirSync(root, { recursive: true });
  return fs.mkdtempSync(path.join(root, "hg-read-guard-"));
}

function payload(file, args = {}, extra = {}) {
  return JSON.stringify({
    conversationId: "conv-1",
    contextTokens: 100_000,
    toolCall: { name: "read_file", args: { Path: file, ...args } },
    ...extra,
  });
}

test("read-dedup-guard: same range denied, then allowed after 3 denies", () => {
  const dir = makeTmpDir();
  try {
    fs.writeFileSync(path.join(dir, "sample.txt"), "line1\nline2\n", "utf8");
    const env = { STITUO_DATA_DIR: dir };
    const raw = payload("sample.txt");

    assert.deepEqual(processReadGuard(raw, { env, cwd: dir, now: 1_000 }), {});
    const d1 = processReadGuard(raw, { env, cwd: dir, now: 2_000 });
    assert.equal(d1.decision, "deny");
    assert.match(d1.reason, /读去重守卫/);
    assert.match(d1.reason, /暂停：创建 .*read-guard\.pause/);
    assert.equal(processReadGuard(raw, { env, cwd: dir, now: 3_000 }).decision, "deny");
    assert.equal(processReadGuard(raw, { env, cwd: dir, now: 4_000 }).decision, "deny");
    assert.deepEqual(processReadGuard(raw, { env, cwd: dir, now: 5_000 }), {});
    // 上限放行后记录已清空，下一轮重新计数
    assert.deepEqual(processReadGuard(raw, { env, cwd: dir, now: 6_000 }), {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("read-dedup-guard: different ByteOffset or line range is not deduped", () => {
  const dir = makeTmpDir();
  try {
    fs.writeFileSync(path.join(dir, "sample.txt"), "line1\nline2\nline3\n", "utf8");
    const env = { STITUO_DATA_DIR: dir };

    assert.deepEqual(processReadGuard(payload("sample.txt"), { env, cwd: dir, now: 1_000 }), {});
    assert.deepEqual(processReadGuard(payload("sample.txt", { ByteOffset: 100 }), { env, cwd: dir, now: 2_000 }), {});
    assert.deepEqual(processReadGuard(payload("sample.txt", { StartLine: 1, EndLine: 5 }), { env, cwd: dir, now: 3_000 }), {});
    assert.equal(processReadGuard(payload("sample.txt"), { env, cwd: dir, now: 4_000 }).decision, "deny");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("read-dedup-guard: file modification allows re-read", () => {
  const dir = makeTmpDir();
  try {
    const file = path.join(dir, "sample.txt");
    fs.writeFileSync(file, "old", "utf8");
    const env = { STITUO_DATA_DIR: dir };

    assert.deepEqual(processReadGuard(payload("sample.txt"), { env, cwd: dir, now: 1_000 }), {});
    assert.equal(processReadGuard(payload("sample.txt"), { env, cwd: dir, now: 2_000 }).decision, "deny");

    fs.writeFileSync(file, "new content is longer", "utf8");
    assert.deepEqual(processReadGuard(payload("sample.txt"), { env, cwd: dir, now: 3_000 }), {});
    assert.equal(processReadGuard(payload("sample.txt"), { env, cwd: dir, now: 4_000 }).decision, "deny");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("read-dedup-guard: compact approximate token drop resets session reads", () => {
  const dir = makeTmpDir();
  try {
    fs.writeFileSync(path.join(dir, "sample.txt"), "line1\n", "utf8");
    const env = { STITUO_DATA_DIR: dir };

    assert.deepEqual(processReadGuard(payload("sample.txt", {}, { contextTokens: 100_000 }), { env, cwd: dir, now: 1_000 }), {});
    assert.equal(processReadGuard(payload("sample.txt", {}, { contextTokens: 100_000 }), { env, cwd: dir, now: 2_000 }).decision, "deny");

    // token 显著回落（100k → 50k）视为 compact，清空 reads 后放行
    assert.deepEqual(processReadGuard(payload("sample.txt", {}, { contextTokens: 50_000 }), { env, cwd: dir, now: 3_000 }), {});
    assert.equal(processReadGuard(payload("sample.txt", {}, { contextTokens: 50_000 }), { env, cwd: dir, now: 4_000 }).decision, "deny");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("read-dedup-guard: PostToolUse edit (even failed) unlocks path reads", () => {
  const dir = makeTmpDir();
  try {
    fs.writeFileSync(path.join(dir, "sample.txt"), "line1\n", "utf8");
    const env = { STITUO_DATA_DIR: dir };

    assert.deepEqual(processReadGuard(payload("sample.txt"), { env, cwd: dir, now: 1_000 }), {});
    assert.equal(processReadGuard(payload("sample.txt"), { env, cwd: dir, now: 2_000 }).decision, "deny");

    const postEditFailed = JSON.stringify({
      conversationId: "conv-1",
      toolCall: { name: "edit_file", args: { Path: "sample.txt" } },
      error: "edit failed",
    });
    assert.deepEqual(processReadGuard(postEditFailed, { env, cwd: dir, now: 3_000, isPost: true }), {});
    assert.deepEqual(processReadGuard(payload("sample.txt"), { env, cwd: dir, now: 4_000 }), {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("read-dedup-guard: pause file and HAGEMI_READ_GUARD=off allow immediately; observe logs only", () => {
  const dir = makeTmpDir();
  try {
    fs.writeFileSync(path.join(dir, "sample.txt"), "line1\n", "utf8");
    const env = { STITUO_DATA_DIR: dir };
    const raw = payload("sample.txt");

    assert.deepEqual(processReadGuard(raw, { env, cwd: dir, now: 1_000 }), {});
    assert.equal(processReadGuard(raw, { env, cwd: dir, now: 2_000 }).decision, "deny");

    fs.writeFileSync(path.join(dir, "read-guard.pause"), "pause", "utf8");
    assert.deepEqual(processReadGuard(raw, { env, cwd: dir, now: 3_000 }), {});
    fs.rmSync(path.join(dir, "read-guard.pause"));
    assert.equal(processReadGuard(raw, { env, cwd: dir, now: 4_000 }).decision, "deny");

    assert.deepEqual(processReadGuard(raw, { env: { ...env, HAGEMI_READ_GUARD: "off" }, cwd: dir, now: 5_000 }), {});
    assert.deepEqual(processReadGuard(raw, { env: { ...env, HAGEMI_READ_GUARD: "observe" }, cwd: dir, now: 6_000 }), {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("read-dedup-guard: image fingerprint includes content hash for same size/mtime rewrite", () => {
  const dir = makeTmpDir();
  try {
    const file = path.join(dir, "pic.png");
    fs.writeFileSync(file, Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]));
    const env = { STITUO_DATA_DIR: dir };
    const raw = payload("pic.png");

    assert.deepEqual(processReadGuard(raw, { env, cwd: dir, now: 1_000 }), {});
    assert.equal(processReadGuard(raw, { env, cwd: dir, now: 2_000 }).decision, "deny");

    const st = fs.statSync(file);
    const fpBefore = fileFingerprint(file);
    fs.writeFileSync(file, Buffer.from([8, 7, 6, 5, 4, 3, 2, 1]));
    fs.utimesSync(file, st.atime, st.mtime);
    const fpAfter = fileFingerprint(file);
    assert.notEqual(fpBefore, fpAfter);

    assert.deepEqual(processReadGuard(raw, { env, cwd: dir, now: 3_000 }), {});
    assert.equal(processReadGuard(raw, { env, cwd: dir, now: 4_000 }).decision, "deny");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("read-dedup-guard: invalid input, non-read tool, missing path and empty prev fail-open", () => {
  const dir = makeTmpDir();
  try {
    fs.writeFileSync(path.join(dir, "sample.txt"), "line1\n", "utf8");
    const env = { STITUO_DATA_DIR: dir };
    assert.deepEqual(processReadGuard("not json", { env, cwd: dir }), {});
    assert.deepEqual(processReadGuard(payload("sample.txt", {}, { toolCall: { name: "write_file", args: { Path: "sample.txt" } } }), { env, cwd: dir }), {});
    assert.deepEqual(processReadGuard(payload(""), { env, cwd: dir }), {});

    const sess = { reads: {} };
    const gate = inspectReadGate({ args: { StartLine: 1 }, prev: null, sess, tokens: 0, absPath: path.join(dir, "sample.txt") });
    assert.equal(gate.decision, "allow");
    assert.equal(resolveReadPath({ Path: "sample.txt" }, dir), path.join(dir, "sample.txt"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("read-dedup-guard: hooks.json mounts PreToolUse read_file|view_file and PostToolUse edit guard", () => {
  const hooks = JSON.parse(fs.readFileSync("hooks.json", "utf8"))["hagemi-crew"];
  const preGroup = (hooks.PreToolUse || []).find((g) => {
    const matcher = String(g.matcher || "");
    return matcher.includes("read_file") && matcher.includes("view_file");
  });
  assert.ok(preGroup, "read_file|view_file PreToolUse group missing");
  assert.ok((preGroup.hooks || []).some((h) => String(h.command).includes("read-dedup-guard.mjs")));

  const post = hooks.PostToolUse || [];
  const mounted = post.some((g) => (g.hooks || []).some((h) => String(h.command).includes("read-dedup-guard.mjs") && String(h.command).includes("--post")));
  assert.equal(mounted, true);
});
