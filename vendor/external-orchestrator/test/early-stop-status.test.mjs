import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { normalizeActiveRun, OrchestratorStore } from "../lib/store.mjs";
import { mkTmp, rmTmp } from "./helpers.mjs";

const baseRun = (status) => ({
  runId: "run-early-stop-check",
  kind: "execute",
  status,
  step: 3,
  maxSteps: 50,
  startedAt: Date.now() - 1000,
  updatedAt: Date.now()
});

test("early-stop statuses are preserved without folding into max_steps_reached", () => {
  for (const st of ["loop_stopped", "budget_stopped", "max_steps_reached"]) {
    const norm = normalizeActiveRun(baseRun(st));
    assert.ok(norm, `normalizeActiveRun(${st}) should not return null`);
    assert.equal(norm.status, st);
    assert.notEqual(norm.status, st === "max_steps_reached" ? "loop_stopped" : "max_steps_reached");
  }
});

test("budget_exhausted status is still preserved", () => {
  const norm = normalizeActiveRun(baseRun("budget_exhausted"));
  assert.equal(norm.status, "budget_exhausted");
});

test("failed still aliases to error", () => {
  const norm = normalizeActiveRun(baseRun("failed"));
  assert.equal(norm.status, "error");
});

test("maxSteps is carried through normalization", () => {
  const norm = normalizeActiveRun(baseRun("budget_stopped"));
  assert.equal(norm.maxSteps, 50);
});

test("run index summary and listProgressRuns keep maxSteps / stopReason", () => {
  const dataDir = mkTmp("eo-early-stop-data-");
  try {
    const store = new OrchestratorStore(dataDir);
    const created = store.createRun({
      kind: "execute",
      task: "预算耗尽验证任务",
      cwd: dataDir,
      mode: "edit"
    });
    const stopReason = "已达到单次任务 Token 预算上限 (1000/1000)，自动提前收尾";
    store.updateRun(created.id, {
      status: "max_steps_reached",
      steps: 12,
      maxSteps: 40,
      stopReason,
      finishedAt: Date.now()
    });

    const index = JSON.parse(fs.readFileSync(store.runsIndexPath, "utf8"));
    const entry = index.find((item) => item && item.id === created.id);
    assert.ok(entry, "runs/index.json should contain the summary entry");
    assert.equal(entry.maxSteps, 40, "summary entry should persist maxSteps");
    assert.equal(entry.stopReason, stopReason, "summary entry should persist stopReason");

    const listed = store.listProgressRuns(50);
    const hit = listed.find((item) => item.runId === created.id);
    assert.ok(hit, "listProgressRuns should return the history run");
    assert.equal(hit.source, "history");
    assert.equal(hit.maxSteps, 40, "history item should expose maxSteps");
    assert.equal(hit.stopReason, stopReason, "history item should expose stopReason");
  } finally {
    rmTmp(dataDir);
  }
});

test("UI surfaces expose budget_exhausted label", () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const ledgerSrc = fs.readFileSync(path.join(repoRoot, "assets/modules/models-ledger.js"), "utf8");
  const progressUiSrc = fs.readFileSync(path.join(repoRoot, "vendor/external-orchestrator/lib/progress-ui.mjs"), "utf8");
  const consoleHtml = fs.readFileSync(path.join(repoRoot, "vendor/external-orchestrator/sidecars/console/index.html"), "utf8");
  const i18nSrc = fs.readFileSync(path.join(repoRoot, "assets/modules/i18n.js"), "utf8");

  assert.match(ledgerSrc, /r\.status === 'budget_exhausted'[^\n]*预算耗尽/, "models-ledger should render 预算耗尽 badge");
  assert.match(progressUiSrc, /st === "budget_exhausted"[^\n]*预算耗尽/, "progress-ui statusMeta should map budget_exhausted to 预算耗尽");
  assert.match(consoleHtml, /st === "budget_exhausted"[^\n]*预算耗尽/, "console formatRunStatusLabel should map budget_exhausted to 预算耗尽");
  assert.match(i18nSrc, /\["预算耗尽",\s*"Budget Exhausted"\]/, "i18n should translate 预算耗尽");
});
