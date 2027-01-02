/**
 * scripts/verify-all.mjs
 * 一键全量回归门禁（跨 Windows / Linux 通用）。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const strictE2e = process.argv.includes("--strict-e2e");
const strictAgy = process.argv.includes("--strict-agy");

const IGNORED_TEST_DIRS = new Set(["node_modules", ".git", "scratch", ".versions", "plugins"]);
// 既有独立运行的 vendor 测试（长期不在根 39 项门禁清单中，保留白名单避免误杀，但新增未注册测试一律拦截）
const LEGACY_UNREGISTERED_VENDOR_TESTS = new Set([
  "vendor/auto-continue/test/compact-resume.test.mjs",
  "vendor/azure-orbit/tests/probe-tags-and-security.test.mjs",
  "vendor/azure-orbit/tests/wave1-p0.test.mjs",
  "vendor/azure-orbit/tests/wave2-p1.test.mjs",
  "vendor/azure-orbit/tests/wave3-p2.test.mjs",
  "vendor/external-orchestrator/test/background-runs.test.mjs",
  "vendor/external-orchestrator/test/citation-verify.test.mjs",
  "vendor/external-orchestrator/test/executor-e2e.test.mjs",
  "vendor/external-orchestrator/test/executor-guards.test.mjs",
  "vendor/external-orchestrator/test/findings-board.test.mjs",
  "vendor/external-orchestrator/test/fs-atomic.test.mjs",
  "vendor/external-orchestrator/test/guard-snapshot.test.mjs",
  "vendor/external-orchestrator/test/master-switch.test.mjs",
  "vendor/external-orchestrator/test/model-adapter.test.mjs",
  "vendor/external-orchestrator/test/progress-budget.test.mjs",
  "vendor/external-orchestrator/test/reasoning-effort.test.mjs",
  "vendor/external-orchestrator/test/response-guard-fallback.test.mjs",
  "vendor/external-orchestrator/test/session-cache.test.mjs",
  "vendor/external-orchestrator/test/sse-tool-calls.test.mjs",
  "vendor/external-orchestrator/test/stale-runs.test.mjs",
  "vendor/external-orchestrator/test/task-matcher.test.mjs",
]);

const steps = [
  ["syntax-check", ["scripts/syntax-check.mjs"]],
  ["agy-validate", ["scripts/check-agy-plugin.mjs", ...(strictAgy ? ["--strict-agy"] : [])]],
  ["audit-i18n", ["scripts/audit-en-chinese.mjs"]],
  ["assemble-dry", ["core/assemble.mjs", "--dry-run"]],
  ["plugin-sync", ["scripts/check-plugin-sync.mjs"]],
  ["site-sync", ["scripts/check-site-sync.mjs"]],
  ["prefix-budget", ["scripts/check-prefix-budget.mjs"]],
  [
    "unit-tests",
    [
      "--test",
      "core/mcp-tools-canonical.test.mjs",
      "core/memory-index.test.mjs",
      "core/chatroom-store.test.mjs",
      "core/chatroom-engine.test.mjs",
"core/chatroom-url-prefetch.test.mjs",
      "core/chatroom-evidence-agenda.test.mjs",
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
      "core/model-compare.test.mjs",
"core/skills-sources.test.mjs",
"core/mini-workbench.test.mjs",
"core/worker-memory-recall.test.mjs",
"core/context-xray.test.mjs",
"core/skill-audit.test.mjs",
"core/transcript-ledger.test.mjs",
"core/zero-quota-shortcut.test.mjs",
"core/credential-vault.test.mjs",
"core/proxy-manager.test.mjs",
"core/skill-lock.test.mjs",
"core/goldfish-premise.test.mjs",
"core/cli-bridges/cli-bridges.test.mjs",
"core/wave4-ops.test.mjs",
      "core/wave1-hardening.test.mjs",
      "core/wave2-workflow.test.mjs",
      "core/wave3-ecosystem.test.mjs",
      "core/chatroom-commands.test.mjs",
      "core/lens-mcp.test.mjs",
      "core/upstream-eo-sync.test.mjs",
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
      "vendor/external-orchestrator/test/protocols-gemini-responses.test.mjs",
      "vendor/external-orchestrator/test/search-and-pool-hardening.test.mjs",
      "vendor/azure-orbit/tests/native-slots.test.mjs",
      "vendor/azure-orbit/tests/subagent-routing-markers.test.mjs",
      "vendor/azure-orbit/tests/model-attribution.test.mjs",
      "scripts/audit-quota.test.mjs"
    ]
  ],
  [
    "e2e-console-smoke",
    ["scripts/e2e-console-smoke.mjs", ...(strictE2e ? ["--strict"] : [])]
  ]
];

function scanTestFiles(dir, relBase = "", out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isDirectory()) {
      if (IGNORED_TEST_DIRS.has(ent.name)) continue;
      scanTestFiles(path.join(dir, ent.name), relBase ? `${relBase}/${ent.name}` : ent.name, out);
    } else if (ent.isFile() && ent.name.endsWith(".test.mjs")) {
      out.push(relBase ? `${relBase}/${ent.name}` : ent.name);
    }
  }
  return out;
}

function verifyTestRegistry() {
  const unitStep = steps.find(([name]) => name === "unit-tests");
  const registered = (unitStep ? unitStep[1].slice(1) : []).map((p) => p.replace(/\\/g, "/"));
  const registeredSet = new Set(registered);
  const missingOnDisk = registered.filter((p) => !fs.existsSync(path.join(ROOT, p)));
  if (missingOnDisk.length) {
    console.error(`[verify-all] unit-tests 清单中存在缺失文件:\n  - ${missingOnDisk.join("\n  - ")}`);
    process.exit(1);
  }
  const discovered = scanTestFiles(ROOT).sort();
  const unregistered = discovered.filter((p) => !registeredSet.has(p) && !LEGACY_UNREGISTERED_VENDOR_TESTS.has(p));
  if (unregistered.length) {
    console.error(`[verify-all] 发现未登记到 unit-tests 清单的测试文件:\n  - ${unregistered.join("\n  - ")}`);
    process.exit(1);
  }
  console.log(`[test-discovery] ok (registered=${registered.length}, legacyVendorIgnored=${LEGACY_UNREGISTERED_VENDOR_TESTS.size})`);
}

verifyTestRegistry();

const childEnv = { ...process.env };
delete childEnv.HAGEMI_MAX_TURN0_TOKENS;
delete childEnv.HAGEMI_EXPECTED_TOOL_COUNT;

for (const [name, args] of steps) {
  console.log(`\n=== [${name}] ===`);
  const timeout = name === "unit-tests" || name === "e2e-console-smoke" ? 600_000 : 120_000;
  try {
    execFileSync(process.execPath, args, {
      cwd: ROOT,
      env: childEnv,
      stdio: "inherit",
      windowsHide: true,
      timeout,
    });
  } catch (err) {
    const reason = err?.code === "ETIMEDOUT" ? `timeout after ${timeout}ms` : (err?.message || String(err));
    console.error(`[verify-all] FAILED at step "${name}": ${reason}`);
    process.exit(typeof err?.status === "number" && err.status !== 0 ? err.status : 1);
  }
}
console.log("\nALL VERIFY GATES PASSED.");
