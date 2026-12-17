import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FindingsBoard } from "../lib/findings-board.mjs";
import { buildCrossFixPrompt, buildChallengerVerifyPrompt } from "../lib/adversarial-review.mjs";

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "eo-findings-board-"));
}

test("FindingsBoard: ±5 行去重拦截与不同文件放行", () => {
  const dir = makeTempDir();
  try {
    const board = new FindingsBoard(dir);
    const r1 = board.registerFinding({
      boardId: "duel-1",
      finder: "hakimi-a",
      file: "core/spa-proxy.mjs",
      line: 120,
      severity: "high",
      title: "Null deref on req.body",
      description: "req.body may be undefined when JSON parse fails"
    });
    assert.equal(r1.accepted, true);
    assert.equal(r1.finding.id, "F-001");

    const dup = board.registerFinding({
      boardId: "duel-1",
      finder: "hakimi-b",
      file: "./core/spa-proxy.mjs",
      line: 124,
      severity: "high",
      title: "Another title",
      description: "Within 5 lines of 120"
    });
    assert.equal(dup.accepted, false);
    assert.equal(dup.duplicate, true);
    assert.equal(dup.existingId, "F-001");

    const far = board.registerFinding({
      boardId: "duel-1",
      finder: "hakimi-b",
      file: "core/spa-proxy.mjs",
      line: 200,
      severity: "medium",
      title: "Missing timeout",
      description: "fetch lacks AbortSignal timeout"
    });
    assert.equal(far.accepted, true);
    assert.equal(far.finding.id, "F-002");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("FindingsBoard: 文件软锁防踩踏与释放", () => {
  const dir = makeTempDir();
  try {
    const board = new FindingsBoard(dir);
    const c1 = board.claimFiles({ boardId: "duel-2", owner: "hakimi-a", files: ["core/spa-proxy.mjs", "stitu_console.html"] });
    assert.equal(c1.ok, true);

    const c2 = board.claimFiles({ boardId: "duel-2", owner: "hakimi-b", files: ["stitu_console.html"] });
    assert.equal(c2.ok, false);
    assert.equal(c2.conflicts.length, 1);
    assert.equal(c2.conflicts[0].owner, "hakimi-a");

    board.releaseFiles({ boardId: "duel-2", owner: "hakimi-a", files: ["stitu_console.html"] });
    const c3 = board.claimFiles({ boardId: "duel-2", owner: "hakimi-b", files: ["stitu_console.html"] });
    assert.equal(c3.ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("FindingsBoard: 强制交叉修复与原发现者互验（含 REJECT_WITH_HISS 打回）", () => {
  const dir = makeTempDir();
  try {
    const board = new FindingsBoard(dir);
    board.registerFinding({ boardId: "duel-3", finder: "hakimi-a", file: "a.mjs", line: 10, title: "Bug A" });

    const selfFix = board.markFixed({ boardId: "duel-3", findingId: "F-001", fixer: "hakimi-a", summary: "self fix" });
    assert.equal(selfFix.ok, false);
    assert.match(selfFix.error, /CROSS_FIX_REQUIRED/);

    const crossFix = board.markFixed({
      boardId: "duel-3",
      findingId: "F-001",
      fixer: "hakimi-b",
      summary: "Fixed null check",
      verifyCmd: "node --test",
      verifyPassed: true
    });
    assert.equal(crossFix.ok, true);
    assert.equal(crossFix.finding.status, "fixed");

    const wrongVerifier = board.verifyFix({ boardId: "duel-3", findingId: "F-001", verifier: "hakimi-b", verdict: "PASS" });
    assert.equal(wrongVerifier.ok, false);
    assert.match(wrongVerifier.error, /ORIGINAL_FINDER_REQUIRED/);

    const hiss = board.verifyFix({ boardId: "duel-3", findingId: "F-001", verifier: "hakimi-a", verdict: "REJECT_WITH_HISS", notes: "Edge case missed" });
    assert.equal(hiss.ok, true);
    assert.equal(hiss.finding.status, "open");
    assert.equal(hiss.finding.hissTag, true);
    assert.equal(hiss.finding.hissCount, 1);

    const pass = board.verifyFix({ boardId: "duel-3", findingId: "F-001", verifier: "hakimi-a", verdict: "PERFECT", notes: "Verified" });
    assert.equal(pass.ok, true);
    assert.equal(pass.finding.status, "verified");
    assert.equal(pass.finding.hissTag, false);

    const p1 = buildCrossFixPrompt({ finding: pass.finding, fixerRole: "hakimi-b" });
    const p2 = buildChallengerVerifyPrompt({ finding: pass.finding, verifyOutput: "all pass" });
    assert.match(p1, /交叉修复剧本/);
    assert.match(p2, /原发现者互验剧本/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
