import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  processReadGuard,
  inspectReadGate,
  fileFingerprint,
  resolveReadPath,
  saveReadState,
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

test("read-dedup-guard: supports view_file AbsolutePath, TargetFile/targetFile and payload.cwd", () => {
  const dir = makeTmpDir();
  try {
    fs.writeFileSync(path.join(dir, "sample.txt"), "hello\n", "utf8");
    const env = { STITUO_DATA_DIR: dir };

    assert.equal(resolveReadPath({ AbsolutePath: "sample.txt" }, dir), path.join(dir, "sample.txt"));
    assert.equal(resolveReadPath({ TargetFile: "sample.txt" }, dir), path.join(dir, "sample.txt"));
    assert.equal(resolveReadPath({ targetFile: "sample.txt" }, dir), path.join(dir, "sample.txt"));

    const viewPayload = JSON.stringify({
      conversationId: "conv-cwd",
      cwd: dir,
      toolCall: { name: "view_file", args: { AbsolutePath: "sample.txt", StartLine: 1, EndLine: 5 } },
    });
    assert.deepEqual(processReadGuard(viewPayload, { env, now: 1_000 }), {});
    assert.equal(processReadGuard(viewPayload, { env, now: 2_000 }).decision, "deny");

    const postReplace = JSON.stringify({
      conversationId: "conv-cwd",
      workingDirectory: dir,
      toolCall: { name: "replace_file_content", args: { TargetFile: "sample.txt" } },
    });
    assert.deepEqual(processReadGuard(postReplace, { env, now: 3_000, isPost: true }), {});
    assert.deepEqual(processReadGuard(viewPayload, { env, now: 4_000 }), {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("read-dedup-guard: Windows path case differences dedup and unlock consistently", { skip: process.platform !== "win32" }, () => {
  const dir = makeTmpDir();
  try {
    const file = path.join(dir, "SampleCase.txt");
    fs.writeFileSync(file, "case-test\n", "utf8");
    const env = { STITUO_DATA_DIR: dir };
    const upperPath = file.replace(/^[a-z]:/i, (m) => m.toUpperCase());
    const lowerPath = file.toLowerCase();

    assert.deepEqual(processReadGuard(payload(upperPath), { env, cwd: dir, now: 1_000 }), {});
    assert.equal(processReadGuard(payload(lowerPath), { env, cwd: dir, now: 2_000 }).decision, "deny");

    const postEdit = JSON.stringify({
      conversationId: "conv-1",
      toolCall: { name: "write_to_file", args: { TargetFile: upperPath.toUpperCase() } },
    });
    assert.deepEqual(processReadGuard(postEdit, { env, cwd: dir, now: 3_000, isPost: true }), {});
    assert.deepEqual(processReadGuard(payload(lowerPath), { env, cwd: dir, now: 4_000 }), {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("read-dedup-guard: saveReadState cleans up tmp file on failure", () => {
  const dir = makeTmpDir();
  try {
    const blockingDir = path.join(dir, "state-dir");
    fs.mkdirSync(blockingDir, { recursive: true });
    saveReadState(blockingDir, { sessions: {} });
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith(".tmp")), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("read-dedup-guard: CLI subprocess dedups and unlocks via stdin/stdout", () => {
  const dir = makeTmpDir();
  try {
    fs.writeFileSync(path.join(dir, "cli.txt"), "abc\n", "utf8");
    const env = { ...process.env, STITUO_DATA_DIR: dir };
    const hook = "vendor/external-orchestrator/hooks/read-dedup-guard.mjs";
    const readInput = JSON.stringify({
      conversationId: "conv-cli",
      cwd: dir,
      toolCall: { name: "view_file", args: { AbsolutePath: "cli.txt" } },
    });

    const r1 = spawnSync(process.execPath, [hook], { input: readInput, env, encoding: "utf8", timeout: 5000 });
    assert.equal(r1.status, 0);
    assert.deepEqual(JSON.parse(r1.stdout), {});

    const r2 = spawnSync(process.execPath, [hook], { input: readInput, env, encoding: "utf8", timeout: 5000 });
    assert.equal(r2.status, 0);
    assert.equal(JSON.parse(r2.stdout).decision, "deny");

    const postInput = JSON.stringify({
      conversationId: "conv-cli",
      cwd: dir,
      toolCall: { name: "replace_file_content", args: { TargetFile: "cli.txt" } },
    });
    const rPost = spawnSync(process.execPath, [hook, "--post"], { input: postInput, env, encoding: "utf8", timeout: 5000 });
    assert.equal(rPost.status, 0);
    assert.deepEqual(JSON.parse(rPost.stdout), {});

    const r3 = spawnSync(process.execPath, [hook], { input: readInput, env, encoding: "utf8", timeout: 5000 });
    assert.equal(r3.status, 0);
    assert.deepEqual(JSON.parse(r3.stdout), {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
