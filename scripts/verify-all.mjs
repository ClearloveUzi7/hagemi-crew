/**
 * scripts/verify-all.mjs
 * 一键全量回归门禁（跨 Windows / Linux 通用）。
 */
import { execFileSync } from "node:child_process";

const strictE2e = process.argv.includes("--strict-e2e");
const strictAgy = process.argv.includes("--strict-agy");

const steps = [
  ["syntax-check", ["scripts/syntax-check.mjs"]],
  ["agy-validate", ["scripts/check-agy-plugin.mjs", ...(strictAgy ? ["--strict-agy"] : [])]],
  ["audit-i18n", ["scripts/audit-en-chinese.mjs"]],
  ["assemble-dry", ["core/assemble.mjs", "--dry-run"]],
  ["plugin-sync", ["scripts/check-plugin-sync.mjs"]],
  ["prefix-budget", ["scripts/check-prefix-budget.mjs"]],
  [
    "unit-tests",
    [
      "--test",
      "core/mcp-tools-canonical.test.mjs",
      "core/memory-index.test.mjs",
      "core/chatroom-store.test.mjs",
      "core/chatroom-engine.test.mjs",
      "core/chatroom-eval.test.mjs",
      "core/chatroom-stream.test.mjs",
      "core/roi-engine.test.mjs",
      "core/character-card.test.mjs",
      "core/auto-pipeline.test.mjs",
      "core/usage-recorder.test.mjs",
      "core/spa-proxy.smoke.test.mjs",
      "core/model-probe.test.mjs",
      "core/lang-detect.test.mjs",
      "core/chatroom-expansion.test.mjs",
      "core/provider-health.test.mjs",
      "core/skills-session-inject.test.mjs",
      "core/skill-convert.test.mjs",
      "core/skill-pool.test.mjs",
      "core/skill-pool-routes.test.mjs",
      "core/host-quota.test.mjs",
      "vendor/auto-continue/test/fake-green.test.mjs",
      "vendor/auto-continue/test/cache-guard.test.mjs",
      "vendor/auto-continue/test/idle-wakeup-guard.test.mjs",
      "vendor/auto-continue/test/task-notify.test.mjs",
      "vendor/external-orchestrator/test/read-dedup-guard.test.mjs",
      "vendor/external-orchestrator/test/worktree-sandbox.test.mjs",
      "vendor/external-orchestrator/test/worktree-integration.test.mjs",
      "vendor/external-orchestrator/test/evidence-chain.test.mjs",
      "vendor/external-orchestrator/test/run-dependencies.test.mjs",
      "vendor/external-orchestrator/test/progress-ui.test.mjs",
      "vendor/external-orchestrator/test/json-crusher.test.mjs",
      "vendor/external-orchestrator/test/compact-return.test.mjs",
      "vendor/external-orchestrator/test/reinforce-4tier.test.mjs",
      "vendor/external-orchestrator/test/worker-budget.test.mjs",
      "vendor/external-orchestrator/test/early-stop-status.test.mjs",
      "vendor/external-orchestrator/test/review-verdict.test.mjs",
      "vendor/external-orchestrator/test/search-and-pool-hardening.test.mjs",
      "vendor/azure-orbit/tests/native-slots.test.mjs",
      "scripts/audit-quota.test.mjs"
    ]
  ],
  [
    "e2e-console-smoke",
    ["scripts/e2e-console-smoke.mjs", ...(strictE2e ? ["--strict"] : [])]
  ]
];

for (const [name, args] of steps) {
  console.log(`\n=== [${name}] ===`);
  execFileSync(process.execPath, args, { stdio: "inherit" });
}
console.log("\nALL VERIFY GATES PASSED.");
