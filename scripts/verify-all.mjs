/**
 * scripts/verify-all.mjs
 * 一键全量回归门禁（跨 Windows / Linux 通用）。
 */
import { execFileSync } from "node:child_process";

const steps = [
  ["syntax-check", ["scripts/syntax-check.mjs"]],
  ["audit-i18n", ["scripts/audit-en-chinese.mjs"]],
  ["assemble-dry", ["core/assemble.mjs", "--dry-run"]],
  ["plugin-sync", ["scripts/check-plugin-sync.mjs"]],
  [
    "unit-tests",
    [
      "--test",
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
      "vendor/auto-continue/test/fake-green.test.mjs",
      "vendor/external-orchestrator/test/reinforce-4tier.test.mjs",
      "vendor/azure-orbit/tests/native-slots.test.mjs"
    ]
  ]
];

for (const [name, args] of steps) {
  console.log(`\n=== [${name}] ===`);
  execFileSync(process.execPath, args, { stdio: "inherit" });
}
console.log("\nALL VERIFY GATES PASSED.");
