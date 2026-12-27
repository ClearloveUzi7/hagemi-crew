/**
 * core/skill-lock.mjs — Wave 2 (v2.7.0): Skill SHA-256 完整性锁文件与防篡改巡检
 * 纯 fs + crypto 实现，无进程执行依赖。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const SKILL_LOCK_SCHEMA = "hagemi.skills-lock/v1";

const SKIP_NAMES = new Set([".git", "node_modules", ".DS_Store", "Thumbs.db"]);

function collectFilesSorted(rootDir, relBase = "", out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    if (SKIP_NAMES.has(ent.name)) continue;
    const full = path.join(rootDir, ent.name);
    const rel = relBase ? `${relBase}/${ent.name}` : ent.name;
    if (ent.isDirectory()) {
      collectFilesSorted(full, rel, out);
    } else if (ent.isFile()) {
      out.push({ full, rel });
    }
  }
  return out;
}

/**
 * 对单个 Skill 目录计算确定性 SHA-256 内容哈希。
 */
export function computeSkillDirHash(skillDir) {
  if (!skillDir || !fs.existsSync(skillDir)) {
    return { ok: false, sha256: "", fileCount: 0, totalBytes: 0 };
  }
  const files = collectFilesSorted(skillDir);
  const hash = crypto.createHash("sha256");
  let totalBytes = 0;
  for (const f of files) {
    const buf = fs.readFileSync(f.full);
    totalBytes += buf.length;
    hash.update(f.rel, "utf8");
    hash.update("\0");
    hash.update(buf);
    hash.update("\0");
  }
  return {
    ok: true,
    sha256: hash.digest("hex"),
    fileCount: files.length,
    totalBytes,
  };
}

export function readSkillLock(lockPath) {
  const empty = { schema: SKILL_LOCK_SCHEMA, updatedAt: null, entries: {} };
  if (!lockPath || !fs.existsSync(lockPath)) return empty;
  try {
    const obj = JSON.parse(fs.readFileSync(lockPath, "utf8"));
    if (obj && typeof obj === "object" && obj.entries && typeof obj.entries === "object") {
      return {
        schema: SKILL_LOCK_SCHEMA,
        updatedAt: obj.updatedAt || null,
        entries: { ...obj.entries },
      };
    }
  } catch { /* fall through */ }
  return empty;
}

export function writeSkillLock(lockPath, lockData) {
  const payload = {
    schema: SKILL_LOCK_SCHEMA,
    updatedAt: new Date().toISOString(),
    entries: lockData?.entries && typeof lockData.entries === "object" ? lockData.entries : {},
  };
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const tmp = `${lockPath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf8");
    fs.renameSync(tmp, lockPath);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw err;
  }
  return payload;
}

export function recordSkillLockEntry(lockPath, { slug, dir, source = "", attribution = "", license = "" } = {}) {
  const safeSlug = String(slug || "").trim();
  if (!safeSlug) throw new Error("slug is required");
  const digest = computeSkillDirHash(dir);
  if (!digest.ok) throw new Error(`skill directory not found: ${dir}`);
  const lock = readSkillLock(lockPath);
  lock.entries[safeSlug] = {
    slug: safeSlug,
    sha256: digest.sha256,
    fileCount: digest.fileCount,
    totalBytes: digest.totalBytes,
    source: String(source || ""),
    attribution: String(attribution || ""),
    license: String(license || ""),
    lockedAt: new Date().toISOString(),
  };
  writeSkillLock(lockPath, lock);
  return lock.entries[safeSlug];
}

function listInstalledSkillDirs(skillsRoot) {
  const map = new Map();
  if (!skillsRoot || !fs.existsSync(skillsRoot)) return map;
  let entries = [];
  try {
    entries = fs.readdirSync(skillsRoot, { withFileTypes: true });
  } catch {
    return map;
  }
  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith(".")) continue;
    const dir = path.join(skillsRoot, ent.name);
    if (fs.existsSync(path.join(dir, "SKILL.md"))) {
      map.set(ent.name, dir);
    }
  }
  return map;
}

export function syncSkillLock(lockPath, skillsRoot) {
  const prev = readSkillLock(lockPath);
  const dirs = listInstalledSkillDirs(skillsRoot);
  const nextEntries = {};
  for (const [slug, dir] of dirs.entries()) {
    const digest = computeSkillDirHash(dir);
    const old = prev.entries[slug] || {};
    nextEntries[slug] = {
      slug,
      sha256: digest.sha256,
      fileCount: digest.fileCount,
      totalBytes: digest.totalBytes,
      source: old.source || "",
      attribution: old.attribution || "",
      license: old.license || "",
      lockedAt: new Date().toISOString(),
    };
  }
  const saved = writeSkillLock(lockPath, { entries: nextEntries });
  return { ok: true, count: Object.keys(nextEntries).length, updatedAt: saved.updatedAt };
}

export function verifySkillLock(lockPath, skillsRoot) {
  const lock = readSkillLock(lockPath);
  const dirs = listInstalledSkillDirs(skillsRoot);
  const intact = [];
  const drifted = [];
  const missing = [];
  const unlocked = [];

  for (const [slug, entry] of Object.entries(lock.entries)) {
    const dir = dirs.get(slug);
    if (!dir) {
      missing.push({ slug, expectedSha256: entry.sha256 });
      continue;
    }
    const cur = computeSkillDirHash(dir);
    if (cur.sha256 === entry.sha256) {
      intact.push(slug);
    } else {
      drifted.push({
        slug,
        expectedSha256: entry.sha256,
        actualSha256: cur.sha256,
        fileCount: cur.fileCount,
      });
    }
  }
  for (const slug of dirs.keys()) {
    if (!lock.entries[slug]) unlocked.push(slug);
  }
  return {
    ok: drifted.length === 0 && missing.length === 0,
    total: Object.keys(lock.entries).length,
    intactCount: intact.length,
    drifted,
    missing,
    unlocked,
  };
}
