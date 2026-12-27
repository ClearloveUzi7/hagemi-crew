import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseReleasesGate, checkReleaseGateAction, buildChiefOfStaffBriefing } from "./chief-of-staff.mjs";
import { discoverCompanionMods, MAX_MANIFEST_BYTES } from "./companion-mods.mjs";
import { readUpdateChannel, saveUpdateChannel, selectReleaseForChannel } from "./update-channels.mjs";
import {
  buildSanitizedSyncSnapshot,
  exportSnapshotToDirectory,
  importSnapshotsFromDirectory,
  pushSnapshotWebDav,
  pullSnapshotWebDav,
  SYNC_SNAPSHOT_SCHEMA,
} from "./usage-sync.mjs";

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

test("chief-of-staff: parses RELEASES.md gate and generates 3-section silent-stall briefing", () => {
  const dir = makeTempDir("hagemi-cos-");
  try {
    const relFile = join(dir, "RELEASES.md");
    writeFileSync(
      relFile,
      [
        "# Release Gate",
        "- [x] release: v2.9.0 tag push (approved)",
        "- [ ] publish: marketplace listing",
        "- [!] deploy: production cluster (blocked)",
      ].join("\n"),
      "utf8"
    );

    const gate = parseReleasesGate(relFile);
    assert.equal(gate.exists, true);
    assert.equal(gate.approved.length, 1);
    assert.equal(gate.pending.length, 1);
    assert.equal(gate.blocked.length, 1);

    assert.equal(checkReleaseGateAction(gate, "release").allowed, true);
    assert.equal(checkReleaseGateAction(gate, "publish").allowed, false);
    assert.equal(checkReleaseGateAction(gate, "deploy").reason, "explicitly_blocked");

    const now = Date.now();
    const briefing = buildChiefOfStaffBriefing({
      nowMs: now,
      cwd: dir,
      plaintextKeysCount: 2,
      quotaUpdatedAt: now - 30 * 3600 * 1000,
      skillLockVerify: { ok: false, modified: ["a"], missing: [] },
      runs: [
        { id: "ok-1", status: "completed", finishedAt: now - 1000, totalTokens: 1500 },
        { id: "stalled-1", status: "running", updatedAt: now - 45 * 60 * 1000, taskTitle: "Long hanging task" },
      ],
    });
    assert.equal(briefing.ok, true);
    assert.ok(briefing.today.length >= 1);
    assert.ok(briefing.waitingOnYou.some((x) => x.kind === "plaintext_keys"));
    assert.ok(briefing.waitingOnYou.some((x) => x.kind === "release_gate_pending"));
    assert.ok(briefing.blockedOrStalled.some((x) => x.kind === "stalled_run"));
    assert.ok(briefing.blockedOrStalled.some((x) => x.kind === "skill_lock_drift"));
    assert.ok(briefing.blockedOrStalled.some((x) => x.kind === "quota_stale"));
    assert.match(briefing.markdown, /Chief of Staff/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("companion-mods: discovers valid mods, rejects >32KiB manifest and symlinks", () => {
  const dir = makeTempDir("hagemi-mods-");
  try {
    // 合法伴生插件
    const goodDir = join(dir, "hagemi-crew-mods-theme-pack");
    mkdirSync(goodDir, { recursive: true });
    writeFileSync(
      join(goodDir, "plugin.json"),
      JSON.stringify({ name: "Theme Pack", version: "1.0.0", description: "Neon theme", capabilities: ["theme"] }),
      "utf8"
    );

    // 超出 32KiB 限制
    const bigDir = join(dir, "hagemi-crew-mods-oversized");
    mkdirSync(bigDir, { recursive: true });
    writeFileSync(
      join(bigDir, "plugin.json"),
      JSON.stringify({ name: "Big", version: "1.0.0", pad: "x".repeat(MAX_MANIFEST_BYTES + 200) }),
      "utf8"
    );

    // 符号链接目录（若当前 Windows 环境允许创建 symlink 则测，不支持则跳过该子断言）
    const linkTarget = join(dir, "external-target");
    mkdirSync(linkTarget, { recursive: true });
    let symlinkCreated = false;
    try {
      symlinkSync(linkTarget, join(dir, "hagemi-crew-mods-symlinked"), "junction");
      symlinkCreated = true;
    } catch { /* ignore on restricted Windows */ }

    const res = discoverCompanionMods(dir);
    assert.equal(res.ok, true);
    assert.equal(res.companions.length, 1);
    assert.equal(res.companions[0].slug, "theme-pack");
    assert.ok(res.rejected.some((r) => r.id === "hagemi-crew-mods-oversized" && r.reason === "manifest_exceeds_32kib"));
    if (symlinkCreated) {
      assert.ok(res.rejected.some((r) => r.id === "hagemi-crew-mods-symlinked" && r.reason === "symlink_dir_rejected"));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("update-channels: persists stable/beta and filters prerelease/draft accurately", () => {
  const dir = makeTempDir("hagemi-ch-");
  try {
    assert.equal(readUpdateChannel(dir).channel, "stable");
    saveUpdateChannel("beta", dir);
    assert.equal(readUpdateChannel(dir).channel, "beta");

    const releases = [
      { tag_name: "v3.0.0-draft", draft: true, prerelease: true },
      { tag_name: "v2.10.0-beta.1", draft: false, prerelease: true },
      { tag_name: "v2.9.0", draft: false, prerelease: false },
    ];
    assert.equal(selectReleaseForChannel(releases, "stable")?.tag_name, "v2.9.0");
    assert.equal(selectReleaseForChannel(releases, "beta")?.tag_name, "v2.10.0-beta.1");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("usage-sync: redacts all API keys, round-trips shared directory merge and WebDAV mock", async () => {
  const dir = makeTempDir("hagemi-sync-");
  try {
    const snapA = buildSanitizedSyncSnapshot({
      deviceId: "Workstation-A",
      usage: { totalRuns: 10, totalTokens: 50000, promptTokens: 40000, completionTokens: 10000, cachedTokens: 12000 },
      providers: [{ id: "p1", name: "MyAPI", protocol: "openai", baseUrl: "https://api.example.com", apiKey: "sk-proj-secret1234567890abcdefghij", defaultModel: "gpt-5" }],
      extra: { note: "Bearer sk-1234567890abcdefghij1234567890", apiKey: "should-strip" },
    });
    const rawStr = JSON.stringify(snapA);
    assert.equal(snapA.schema, SYNC_SNAPSHOT_SCHEMA);
    assert.doesNotMatch(rawStr, /sk-proj-secret/);
    assert.doesNotMatch(rawStr, /should-strip/);

    const snapB = buildSanitizedSyncSnapshot({
      deviceId: "Laptop-B",
      usage: { totalRuns: 5, totalTokens: 20000, promptTokens: 15000, completionTokens: 5000, cachedTokens: 3000 },
    });

    assert.equal(exportSnapshotToDirectory(snapA, dir).ok, true);
    assert.equal(exportSnapshotToDirectory(snapB, dir).ok, true);

    const merged = importSnapshotsFromDirectory(dir);
    assert.equal(merged.ok, true);
    assert.equal(merged.deviceCount, 2);
    assert.equal(merged.mergedUsage.totalRuns, 15);
    assert.equal(merged.mergedUsage.totalTokens, 70000);

    // WebDAV mock PUT & GET
    let stored = "";
    const mockFetch = async (_url, init) => {
      if (init.method === "PUT") {
        stored = init.body;
        return { ok: true, status: 201 };
      }
      return { ok: true, status: 200, json: async () => JSON.parse(stored) };
    };
    const pushed = await pushSnapshotWebDav(snapA, { url: "https://dav.example.com/hagemi.json", username: "u", password: "p", fetchImpl: mockFetch });
    assert.equal(pushed.ok, true);
    const pulled = await pullSnapshotWebDav({ url: "https://dav.example.com/hagemi.json", username: "u", password: "p", fetchImpl: mockFetch });
    assert.equal(pulled.ok, true);
    assert.equal(pulled.snapshot.deviceId, "workstation-a");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
