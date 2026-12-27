import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  computeSkillDirHash,
  recordSkillLockEntry,
  syncSkillLock,
  verifySkillLock,
} from "./skill-lock.mjs";

test("skill-lock detects intact, drifted (tampered), and missing skills deterministically", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hc-sklock-"));
  try {
    const skillsRoot = path.join(root, "skills");
    const skillA = path.join(skillsRoot, "alpha-skill");
    fs.mkdirSync(skillA, { recursive: true });
    fs.writeFileSync(path.join(skillA, "SKILL.md"), "---\nname: alpha-skill\n---\nhello\n", "utf8");
    const lockPath = path.join(root, "skills-lock.json");

    const h1 = computeSkillDirHash(skillA);
    const h2 = computeSkillDirHash(skillA);
    assert.equal(h1.ok, true);
    assert.equal(h1.sha256, h2.sha256);

    recordSkillLockEntry(lockPath, { slug: "alpha-skill", dir: skillA, source: "tlc", license: "CC-BY-4.0" });
    const v1 = verifySkillLock(lockPath, skillsRoot);
    assert.equal(v1.ok, true);
    assert.equal(v1.intactCount, 1);
    assert.equal(v1.drifted.length, 0);

    // Tamper with SKILL.md -> must be detected as drifted
    fs.writeFileSync(path.join(skillA, "SKILL.md"), "---\nname: alpha-skill\n---\ntampered!\n", "utf8");
    const v2 = verifySkillLock(lockPath, skillsRoot);
    assert.equal(v2.ok, false);
    assert.equal(v2.drifted.length, 1);
    assert.equal(v2.drifted[0].slug, "alpha-skill");

    // Re-sync updates lockfile; deleting skill dir triggers missing
    syncSkillLock(lockPath, skillsRoot);
    assert.equal(verifySkillLock(lockPath, skillsRoot).ok, true);
    fs.rmSync(skillA, { recursive: true, force: true });
    const v3 = verifySkillLock(lockPath, skillsRoot);
    assert.equal(v3.ok, false);
    assert.equal(v3.missing.length, 1);

    // Security invariant: skill-lock.mjs must not import child_process
    const src = fs.readFileSync(path.join(process.cwd(), "core", "skill-lock.mjs"), "utf8");
    assert.doesNotMatch(src, /\bchild_process\b/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
