import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

function runHook(stdinObj, envOverrides = {}) {
  const res = spawnSync(process.execPath, ["core/zero-quota-shortcut.mjs"], {
    cwd: process.cwd(),
    input: JSON.stringify(stdinObj),
    encoding: "utf8",
    env: { ...process.env, ...envOverrides },
    windowsHide: true,
    timeout: 10_000,
  });
  assert.equal(res.status, 0, `hook exited with ${res.status}: ${res.stderr}`);
  return JSON.parse(String(res.stdout || "{}").trim());
}

test("zero-quota-shortcut ignores normal prompts and invocationNum > 0", () => {
  const normal = runHook({ invocationNum: 0, lastUserInput: "帮我修一下这个 bug" });
  assert.deepEqual(normal, {});

  const followUp = runHook({ invocationNum: 1, lastUserInput: "#ledger" });
  assert.deepEqual(followUp, {});
});

test("zero-quota-shortcut handles #ledger, #quota, and #usage 7d with zero model call", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hc-zqs-"));
  try {
    const orchDir = path.join(root, "orch");
    const stituoDir = path.join(root, "stituo");
    const brainDir = path.join(root, "brain");
    fs.mkdirSync(orchDir, { recursive: true });
    fs.mkdirSync(stituoDir, { recursive: true });
    fs.mkdirSync(path.join(brainDir, "c1", ".system_generated", "logs"), { recursive: true });

    fs.writeFileSync(
      path.join(orchDir, "analytics-ledger.json"),
      JSON.stringify({ totals: { totalRuns: 3, estimatedSavedMainTokens: 12000 } }),
      "utf8"
    );
    fs.writeFileSync(
      path.join(stituoDir, "host-quota.json"),
      JSON.stringify({
        schema: "hagemi.host-quota/v1",
        fetchedAtMs: Date.now(),
        groups: [
          {
            name: "Gemini Models",
            buckets: [
              { id: "g-weekly", window: "weekly", remainingFraction: 0.85, remainingPct: 85, resetTime: new Date(Date.now() + 3 * 86400_000).toISOString() },
            ],
          },
        ],
      }),
      "utf8"
    );

    const env = {
      EXTERNAL_ORCHESTRATOR_DATA_DIR: orchDir,
      STITUO_DATA_DIR: stituoDir,
      HAGEMI_BRAIN_DIR: brainDir,
    };

    for (const cmd of ["#ledger", "#quota", "<USER_REQUEST>\n#usage 7d\n</USER_REQUEST>"]) {
      const out = runHook({ invocationNum: 0, lastUserInput: cmd }, env);
      assert.equal(out.terminationBehavior, "terminate");
      assert.equal(Array.isArray(out.injectSteps), true);
      assert.equal(out.injectSteps.length, 1);
      const md = out.injectSteps[0]?.systemMessage?.metadata?.user_markdown || "";
      assert.match(md, /零额度速查/);
      assert.match(md, /12\.0k/);
      assert.match(md, /85%/);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
