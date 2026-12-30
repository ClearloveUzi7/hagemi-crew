import test from "node:test";
import assert from "node:assert/strict";

import {
  computeReadOnlyViolation,
  detectFakeExitZero,
  buildRelayResultV1,
  diffGitStatusSnapshots,
} from "./cli-bridges/fleet-lanes.mjs";
import {
  classifyWorkflowStyle,
  detectSkillConflicts,
  scanDeterministicQuality,
} from "./skill-audit.mjs";
import { compressCommandOutput } from "../vendor/external-orchestrator/lib/command-compress.mjs";

test("fleet-lanes: tri-state readOnlyViolation and buildRelayResultV1 preserve null", () => {
  assert.equal(computeReadOnlyViolation(false, { changed: true, coverageComplete: true }), false);
  assert.equal(computeReadOnlyViolation(true, { changed: true, coverageComplete: true }), true);
  assert.equal(computeReadOnlyViolation(true, { changed: false, coverageComplete: true }), false);
  assert.equal(computeReadOnlyViolation(true, { changed: false, coverageComplete: false }), null);

  const nonGitDiff = diffGitStatusSnapshots({ isGitRepo: false, entries: [] }, { isGitRepo: false, entries: [] });
  assert.equal(nonGitDiff.coverageComplete, false);
  assert.equal(computeReadOnlyViolation(true, nonGitDiff), null);

  const resNull = buildRelayResultV1({ readOnly: true, readOnlyViolation: null });
  assert.equal(resNull.readOnlyViolation, null);
  const resTrue = buildRelayResultV1({ readOnly: true, readOnlyViolation: true });
  assert.equal(resTrue.readOnlyViolation, true);
  const resFalse = buildRelayResultV1({ readOnly: true, readOnlyViolation: false });
  assert.equal(resFalse.readOnlyViolation, false);
});

test("fleet-lanes: detectFakeExitZero catches empty output and permission denied", () => {
  assert.equal(detectFakeExitZero({ code: 1, stdout: "", stderr: "" }).fake, false);
  assert.equal(detectFakeExitZero({ code: 0, stdout: "", stderr: "", summary: "", changedFiles: [] }).fake, true);
  assert.equal(detectFakeExitZero({ code: 0, stdout: "", stderr: "", summary: "", changedFiles: ["a.js"] }).fake, false);
  assert.equal(detectFakeExitZero({ code: 0, stdout: "ok", stderr: "permission denied", summary: "ok", changedFiles: [] }).fake, true);
  assert.equal(detectFakeExitZero({ code: 0, stdout: "all tests passed", stderr: "", summary: "all tests passed", changedFiles: [] }).fake, false);
});

test("skill-audit: workflow conflict matrix detects heavy vs minimal clash", () => {
  assert.equal(classifyWorkflowStyle({ slug: "superpowers", description: "Mandatory TDD and multi-round review" }), "workflow:heavy");
  assert.equal(classifyWorkflowStyle({ slug: "ponytail", description: "Keep it simple with least work" }), "workflow:minimal");
  assert.equal(classifyWorkflowStyle({ slug: "sql-helper", description: "Format SQL queries" }), null);

  const conflicts = detectSkillConflicts([
    { slug: "spec-kit", description: "Spec-driven development" },
    { slug: "karpathy-rules", description: "简单至上，外科手术式修改" },
  ]);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].id, "workflow-style-conflict");
  assert.deepEqual(conflicts[0].heavy, ["spec-kit"]);
  assert.deepEqual(conflicts[0].minimal, ["karpathy-rules"]);

  assert.equal(detectSkillConflicts([{ slug: "sql-helper", description: "SQL" }, { slug: "ponytail", description: "least work" }]).length, 0);
});

test("skill-audit: zero-token deterministic quality scan catches slop and budget", () => {
  const dirty = [
    "You are an expert assistant",
    "Always be helpful",
    "Think step by step",
    "Run cmd || true",
    "background: linear-gradient(90deg, #7c3aed, #6366f1);",
    "// TODO: finish this later",
  ].join("\n");
  const res = scanDeterministicQuality(dirty, { slug: "demo", maxChars: 100 });
  assert.equal(res.ok, false);
  const ids = res.findings.map(f => f.id);
  assert.ok(ids.includes("char-budget-exceeded"));
  assert.ok(ids.includes("high-fluff-ratio"));
  assert.ok(ids.includes("fake-green-or-true"));
  assert.ok(ids.includes("ui-purple-gradient"));
  assert.ok(ids.includes("todo-placeholder"));
});

test("command-compress: folds lockfiles/pass/repeats while preserving diff hunk anchors and failure stacks", () => {
  const lockDiff = [
    "diff --git a/package-lock.json b/package-lock.json",
    ...Array.from({ length: 20 }, (_, i) => `+  "line${i}": true,`),
    "diff --git a/src/app.js b/src/app.js",
    "@@ -10,4 +10,5 @@ export function run() {",
    "-  return 1;",
    "+  return 2;",
  ].join("\n");

  const passLines = Array.from({ length: 18 }, (_, i) => `✔ test case ${i + 1} (1.2ms)`);
  const failure = [
    "✖ failing assertion",
    "AssertionError [ERR_ASSERTION]: expected 2 to equal 3",
    "    at run (src/app.js:12:5)",
  ];
  const repeats = Array.from({ length: 6 }, () => "info: waiting for socket...");

  const raw = [lockDiff, ...passLines, ...failure, ...repeats].join("\n");
  const out = compressCommandOutput(raw, { rawLogPath: "scratch/raw.log" });

  assert.equal(out.compressed, true);
  assert.ok(out.savedChars > 0);
  assert.equal(out.stats.foldedFiles, 1);
  assert.ok(out.stats.foldedPass > 0);
  assert.equal(out.stats.collapsedRepeats, 5);
  assert.match(out.text, /@@ -10,4 \+10,5 @@/);
  assert.match(out.text, /AssertionError/);
  assert.match(out.text, /at run \(src\/app\.js:12:5\)/);
  assert.match(out.text, /scratch\/raw\.log/);
});
