/**
 * core/skill-pool.mjs — 项目级插件池（P2-3）
 *
 * 数据目录布局（<STITUO_DATA_DIR>/skill-pool/）：
 *   index.json                     池索引（schema: hagemi.skill-pool/v1）
 *   skills/<slug>/SKILL.md         规范化后的 Antigravity Skill（挂载目标）
 *   mounts.json                    挂载记录（schema: hagemi.skill-mounts/v1）
 *   backups/<timestamp>-<slug>/    显式 replace 覆盖前的旧目录备份
 *   tmp/                           原子写临时文件
 *
 * 核心安全约束：
 * - 池目录不进 plugin/ 镜像；不引入进程执行模块，不执行任何输入内容；
 * - 挂载以 per-skill Windows junction 到 <project>/.agy/skills/<slug>，先写 pending journal 再挂载；
 * - .git/info/exclude 只追加/精确删除单行 /.agy/skills/<slug>/（兼容 .git 文件/worktree commondir）；
 * - 任何一步失败回滚 junction 与 exclude 行并清掉 pending 记录；
 * - 卸载只对 lstat 为 symlink 且 readlink 指向记录 targetPath 的节点执行 unlink/rmdir，绝不 recursive 跟随。
 */
import {
  readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, lstatSync, readlinkSync,
  symlinkSync, unlinkSync, rmdirSync, cpSync, renameSync, realpathSync, statSync,
} from "node:fs";
import { join, resolve, dirname, basename, isAbsolute, sep } from "node:path";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { convertSkillSource, isValidSkillSlug } from "./skill-convert.mjs";

export const SKILL_POOL_SCHEMA = "hagemi.skill-pool/v1";
export const SKILL_MOUNTS_SCHEMA = "hagemi.skill-mounts/v1";

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function displayPath(p) {
  return String(p ?? "").replace(/\\/g, "/");
}

function fail(code, error, extra = {}) {
  return { ok: false, code, error, ...extra };
}

function taggedError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

export function resolveStudioDataDir(env = process.env) {
  const override = env && typeof env.STITUO_DATA_DIR === "string" ? env.STITUO_DATA_DIR.trim() : "";
  if (override) return resolve(override);
  const home = (env && (env.HOME || env.USERPROFILE)) || homedir() || ".";
  return resolve(join(home, ".gemini", "stitu-o-studio"));
}

/** 归一化 symlink/junction readlink 结果：去掉 Windows \\?\ 前缀、统一斜杠、去尾斜杠，win32 下小写比较。 */
export function normalizeLinkTarget(p) {
  let s = String(p ?? "").trim();
  if (s.startsWith("\\\\?\\UNC\\")) s = "\\\\" + s.slice(8);
  else if (s.startsWith("\\\\?\\")) s = s.slice(4);
  s = s.replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? s.toLowerCase() : s;
}

/** 解析项目的 git exclude 文件路径；兼容 .git 目录、.git 文件（gitdir:）与 worktree 的 commondir。 */
export function resolveGitExcludeFile(projectRoot) {
  const root = resolve(projectRoot);
  const dotGit = join(root, ".git");
  let st = null;
  try { st = statSync(dotGit); } catch { return null; }
  let gitDir = null;
  if (st.isDirectory()) {
    gitDir = dotGit;
  } else if (st.isFile()) {
    let txt = "";
    try { txt = readFileSync(dotGit, "utf8"); } catch { return null; }
    const m = txt.match(/^\s*gitdir:\s*(.+?)\s*$/m);
    if (!m) return null;
    const raw = m[1].trim().replace(/^"(.*)"$/, "$1");
    gitDir = isAbsolute(raw) ? raw : resolve(root, raw);
  } else {
    return null;
  }
  let commonDir = gitDir;
  try {
    const commondirFile = join(gitDir, "commondir");
    if (existsSync(commondirFile)) {
      const raw = readFileSync(commondirFile, "utf8").trim();
      if (raw) commonDir = isAbsolute(raw) ? raw : resolve(gitDir, raw);
    }
  } catch { /* 用 gitDir 兜底 */ }
  try {
    if (!statSync(commonDir).isDirectory()) return null;
  } catch { return null; }
  return join(commonDir, "info", "exclude");
}

function linePresent(raw, line) {
  return raw.split(/\r?\n/).some((l) => l.replace(/\r$/, "") === line);
}

function appendExcludeLine(excludeFile, line) {
  mkdirSync(dirname(excludeFile), { recursive: true });
  let raw = "";
  try { raw = readFileSync(excludeFile, "utf8"); } catch (e) {
    if (e && e.code !== "ENOENT") throw e;
  }
  if (linePresent(raw, line)) return false;
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  let next = raw;
  if (next.length > 0 && !next.endsWith("\n")) next += eol;
  next += line + eol;
  writeFileSync(excludeFile, next, "utf8");
  return true;
}

function removeExcludeLine(excludeFile, line) {
  if (!excludeFile || !line) return false;
  let raw;
  try { raw = readFileSync(excludeFile, "utf8"); } catch { return false; }
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  const target = line.replace(/\r$/, "");
  const kept = lines.filter((l) => l.replace(/\r$/, "") !== target);
  if (kept.length === lines.length) return false;
  writeFileSync(excludeFile, kept.join(eol), "utf8");
  return true;
}

function realProjectRoot(projectRoot) {
  if (!projectRoot || typeof projectRoot !== "string") return null;
  const abs = resolve(projectRoot);
  let st = null;
  try { st = statSync(abs); } catch { return null; }
  if (!st.isDirectory()) return null;
  return realpathSync(abs);
}

/** 归一化项目根键：优先 realpath（映射盘/symlink 项目与 mount 记录一致），不存在时退回 resolve。 */
function canonicalProjectKey(projectRoot) {
  if (!projectRoot || typeof projectRoot !== "string") return null;
  return normalizeLinkTarget(realProjectRoot(projectRoot) || resolve(projectRoot));
}

function isInsideReal(childReal, rootReal) {
  const norm = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
  const c = norm(childReal);
  const r = norm(rootReal);
  return c === r || c.startsWith(r.endsWith(sep) ? r : r + sep);
}

export function createSkillPool({ dataDir = resolveStudioDataDir(), now = Date.now } = {}) {
  const rootDir = join(resolve(dataDir), "skill-pool");
  const skillsDir = join(rootDir, "skills");
  const backupsDir = join(rootDir, "backups");
  const tmpDir = join(rootDir, "tmp");
  const indexFile = join(rootDir, "index.json");
  const mountsFile = join(rootDir, "mounts.json");
  let tmpSeq = 0;

  function writeJsonAtomic(filePath, obj) {
    mkdirSync(dirname(filePath), { recursive: true });
    mkdirSync(tmpDir, { recursive: true });
    tmpSeq += 1;
    const tmp = join(tmpDir, `${basename(filePath)}.${process.pid}.${tmpSeq}.tmp`);
    const text = JSON.stringify(obj, null, 2) + "\n";
    writeFileSync(tmp, text, "utf8");
    try {
      renameSync(tmp, filePath);
    } catch (e) {
      try {
        writeFileSync(filePath, text, "utf8");
      } finally {
        try { rmSync(tmp, { force: true }); } catch { /* 清理临时文件失败不影响结果 */ }
      }
      if (!existsSync(filePath)) throw e;
    }
  }

  function loadIndex() {
    if (!existsSync(indexFile)) return { schema: SKILL_POOL_SCHEMA, updatedAt: null, entries: [] };
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(indexFile, "utf8"));
    } catch (e) {
      throw taggedError("POOL_INDEX_CORRUPT", `cannot parse pool index: ${e.message}`);
    }
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.entries)) {
      throw taggedError("POOL_INDEX_CORRUPT", "pool index has invalid shape");
    }
    return { ...parsed, schema: SKILL_POOL_SCHEMA, entries: parsed.entries.slice() };
  }

  function saveIndex(index) {
    writeJsonAtomic(indexFile, { ...index, schema: SKILL_POOL_SCHEMA, updatedAt: now() });
  }

  function loadMounts() {
    if (!existsSync(mountsFile)) return { schema: SKILL_MOUNTS_SCHEMA, mounts: [] };
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(mountsFile, "utf8"));
    } catch (e) {
      throw taggedError("MOUNTS_CORRUPT", `cannot parse mounts journal: ${e.message}`);
    }
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.mounts)) {
      throw taggedError("MOUNTS_CORRUPT", "mounts journal has invalid shape");
    }
    return { ...parsed, schema: SKILL_MOUNTS_SCHEMA, mounts: parsed.mounts.slice() };
  }

  function saveMounts(obj) {
    writeJsonAtomic(mountsFile, { ...obj, schema: SKILL_MOUNTS_SCHEMA });
  }

  function findEntry(index, idOrSlug) {
    if (!idOrSlug || typeof idOrSlug !== "string") return null;
    const key = idOrSlug.trim();
    if (!key) return null;
    return index.entries.find((e) => e && (e.id === key || e.slug === key)) || null;
  }

  function removeTempJunction(linkPath) {
    try {
      unlinkSync(linkPath);
      return true;
    } catch {
      try {
        rmdirSync(linkPath);
        return true;
      } catch {
        return false;
      }
    }
  }

  function uniqueBackupDir(slug) {
    mkdirSync(backupsDir, { recursive: true });
    const ts = new Date(now()).toISOString().replace(/[:.]/g, "-");
    let candidate = join(backupsDir, `${ts}-${slug}`);
    let n = 2;
    while (existsSync(candidate)) {
      candidate = join(backupsDir, `${ts}-${slug}-${n}`);
      n += 1;
    }
    return candidate;
  }

  function assertSafeSlugDir(slug, { mustExist = false } = {}) {
    if (!isValidSkillSlug(slug)) {
      return fail("SKILL_NAME_INVALID", `invalid skill slug: ${String(slug)}`);
    }
    let skillsStat = null;
    try { skillsStat = lstatSync(skillsDir); } catch (e) {
      if (e && e.code !== "ENOENT") throw e;
    }
    if (skillsStat) {
      if (skillsStat.isSymbolicLink()) {
        return fail("POOL_DIR_SYMLINK", `pool skills root must not be a symlink: ${displayPath(skillsDir)}`);
      }
      if (!skillsStat.isDirectory()) {
        return fail("POOL_OUTSIDE", `pool skills root is not a directory: ${displayPath(skillsDir)}`);
      }
    }
    const slugDir = join(skillsDir, slug);
    let dirStat = null;
    try { dirStat = lstatSync(slugDir); } catch (e) {
      if (e && e.code !== "ENOENT") throw e;
    }
    if (!dirStat) {
      return mustExist
        ? fail("POOL_FILE_MISSING", `skill directory missing: ${displayPath(slugDir)}`)
        : { ok: true, slugDir, exists: false };
    }
    if (dirStat.isSymbolicLink()) {
      return fail("POOL_DIR_SYMLINK", `pool skill directory must not be a symlink: ${displayPath(slugDir)}`);
    }
    if (!dirStat.isDirectory()) {
      return fail("POOL_TARGET_CORRUPT", `pool skill path is not a directory: ${displayPath(slugDir)}`);
    }
    const skillsReal = realpathSync(skillsDir);
    const dirReal = realpathSync(slugDir);
    if (!isInsideReal(dirReal, skillsReal) || normalizeLinkTarget(dirReal) === normalizeLinkTarget(skillsReal)) {
      return fail("POOL_OUTSIDE", `pool skill directory escapes pool skills dir: ${displayPath(slugDir)}`);
    }
    return { ok: true, slugDir, exists: true };
  }

  function samePendingMount(m, rec) {
    return Boolean(
      m && rec
      && m.id === rec.id
      && m.slug === rec.slug
      && canonicalProjectKey(m.projectRoot) === canonicalProjectKey(rec.projectRoot)
    );
  }

  function list() {
    try {
      const index = loadIndex();
      return { schema: SKILL_POOL_SCHEMA, entries: index.entries };
    } catch (e) {
      return { schema: SKILL_POOL_SCHEMA, entries: [], error: e.code || "POOL_INDEX_CORRUPT" };
    }
  }

  function get(idOrSlug) {
    try {
      const entry = findEntry(loadIndex(), idOrSlug);
      return entry ? { ...entry } : null;
    } catch {
      return null;
    }
  }

  function verify(id) {
    try {
      const entry = findEntry(loadIndex(), id);
      if (!entry) return fail("NOT_FOUND", `skill not found in pool: ${String(id)}`);
      const dirCheck = assertSafeSlugDir(entry.slug, { mustExist: true });
      if (!dirCheck.ok) return dirCheck;
      const slugDir = dirCheck.slugDir;
      const skillFile = join(slugDir, "SKILL.md");
      let lst = null;
      try { lst = lstatSync(skillFile); } catch { return fail("POOL_FILE_MISSING", `SKILL.md missing: ${skillFile}`); }
      if (lst.isSymbolicLink()) return fail("POOL_FILE_SYMLINK", `SKILL.md must not be a symlink: ${skillFile}`);
      const skillsReal = realpathSync(skillsDir);
      const fileReal = realpathSync(skillFile);
      if (!isInsideReal(fileReal, skillsReal)) {
        return fail("POOL_OUTSIDE", `pool SKILL.md realpath escapes pool skills dir: ${skillFile}`);
      }
      const buf = readFileSync(skillFile);
      const actual = sha256(buf);
      const expected = entry.source && entry.source.outputSha256 ? entry.source.outputSha256 : null;
      if (!expected || actual !== expected) {
        return fail("POOL_HASH_MISMATCH", `pool SKILL.md hash mismatch for ${entry.slug}`, { id: entry.id, expected, actual });
      }
      return { ok: true, id: entry.id, slug: entry.slug, sha256: actual };
    } catch (e) {
      return fail(e.code || "POOL_VERIFY_FAILED", e.message || String(e));
    }
  }

  function importFromLocal({ inputPath, ecosystem, slug, sourceUrl, commit, replace = false } = {}) {
    let backupDir = null;
    let oldEntry = null;
    let createdSlug = null;
    let skillDirPrepared = false;
    let hadSlugDirBefore = false;
    let wroteSkillFile = false;
    try {
      const conv = convertSkillSource({
        inputPath,
        ecosystem,
        slug,
        sourceMeta: { url: sourceUrl, commit },
      });
      if (!conv.ok) return conv;

      const outSha = conv.source.outputSha256;
      const eco = conv.source.ecosystem;
      const id = "sk_" + sha256(`${eco}:${conv.slug}:${outSha}`).slice(0, 16);
      const index = loadIndex();
      const existingById = index.entries.find((e) => e && e.id === id);
      if (existingById) {
        const verified = verify(existingById.id);
        if (verified.ok) {
          return { ok: true, entry: existingById, deduped: true, warnings: conv.warnings };
        }
        if (!replace) {
          return fail(
            "POOL_TARGET_CORRUPT",
            `existing pool entry "${existingById.slug}" (${existingById.id}) failed integrity check (${verified.code}): ${verified.error}`,
            { existingId: existingById.id, verifyCode: verified.code },
          );
        }
      }
      const conflict = index.entries.find((e) => e && e.slug === conv.slug);
      if (conflict && !replace) {
        return fail("SLUG_CONFLICT", `slug "${conv.slug}" already exists with different content (${conflict.id}); pass replace: true to back up and replace`, { existingId: conflict.id });
      }
      if (conflict && replace) {
        const mounts = loadMounts();
        const mounted = mounts.mounts.some((m) => m && (m.id === conflict.id || m.slug === conflict.slug));
        if (mounted) {
          return fail("MOUNTED_REFUSE", `slug "${conv.slug}" is mounted; unmount it before replacing`);
        }
      }

      const dirCheck = assertSafeSlugDir(conv.slug);
      if (!dirCheck.ok) return dirCheck;
      const slugDir = dirCheck.slugDir;
      const skillFile = join(slugDir, "SKILL.md");
      let skillFileStat = null;
      try { skillFileStat = lstatSync(skillFile); } catch (e) {
        if (e && e.code !== "ENOENT") throw e;
      }
      if (skillFileStat && skillFileStat.isSymbolicLink() && !replace) {
        return fail("POOL_FILE_SYMLINK", `SKILL.md must not be a symlink: ${displayPath(skillFile)}`);
      }
      hadSlugDirBefore = dirCheck.exists;
      if (conflict && replace) {
        oldEntry = conflict;
        if (dirCheck.exists) {
          backupDir = uniqueBackupDir(conv.slug);
          cpSync(slugDir, backupDir, { recursive: true, verbatimSymlinks: true });
          rmSync(slugDir, { recursive: true, force: true });
        }
      }
      createdSlug = conv.slug;

      mkdirSync(slugDir, { recursive: true });
      skillDirPrepared = true;
      mkdirSync(tmpDir, { recursive: true });
      tmpSeq += 1;
      const tmpSkill = join(tmpDir, `SKILL.md.${process.pid}.${tmpSeq}.tmp`);
      writeFileSync(tmpSkill, conv.skillMd, "utf8");
      try {
        renameSync(tmpSkill, skillFile);
      } catch (e) {
        try { rmSync(tmpSkill, { force: true }); } catch { /* 清理临时文件失败不影响错误返回 */ }
        throw e;
      }
      wroteSkillFile = true;

      const entry = {
        id,
        slug: conv.slug,
        name: conv.slug,
        description: conv.description,
        source: {
          ecosystem: eco,
          inputFile: conv.source.inputFile,
          url: conv.source.url,
          commit: conv.source.commit,
          inputSha256: conv.source.inputSha256,
          outputSha256: outSha,
          convertedAt: now(),
        },
        warnings: conv.warnings,
        createdAt: oldEntry && oldEntry.createdAt ? oldEntry.createdAt : now(),
        updatedAt: now(),
      };
      index.entries = index.entries.filter((e) => e && e.id !== id && !(conflict && e.slug === conv.slug));
      index.entries.push(entry);
      saveIndex(index);
      skillDirPrepared = false;
      return {
        ok: true,
        entry,
        deduped: false,
        replaced: !!conflict,
        backupDir: backupDir ? displayPath(backupDir) : null,
        warnings: conv.warnings,
      };
    } catch (e) {
      if (skillDirPrepared) {
        try {
          if (oldEntry) {
            const targetDir = join(skillsDir, oldEntry.slug);
            rmSync(targetDir, { recursive: true, force: true });
            if (backupDir && existsSync(backupDir)) cpSync(backupDir, targetDir, { recursive: true, verbatimSymlinks: true });
          } else if (createdSlug && !hadSlugDirBefore) {
            rmSync(join(skillsDir, createdSlug), { recursive: true, force: true });
          } else if (createdSlug && wroteSkillFile) {
            rmSync(join(skillsDir, createdSlug, "SKILL.md"), { force: true });
          }
        } catch { /* 回滚失败不掩盖原始错误 */ }
      }
      return fail(e.code || "IMPORT_FAILED", e.message || String(e));
    }
  }

  function remove(id) {
    try {
      const index = loadIndex();
      const entry = findEntry(index, id);
      if (!entry) return fail("NOT_FOUND", `skill not found in pool: ${String(id)}`);
      const mounts = loadMounts();
      if (mounts.mounts.some((m) => m && (m.id === entry.id || m.slug === entry.slug))) {
        return fail("MOUNTED_REFUSE", `skill "${entry.slug}" is still mounted; unmount it first`);
      }
      const dirCheck = assertSafeSlugDir(entry.slug);
      if (!dirCheck.ok) return dirCheck;
      if (dirCheck.exists) {
        rmSync(dirCheck.slugDir, { recursive: true, force: true });
      }
      index.entries = index.entries.filter((e) => e && e.id !== entry.id);
      saveIndex(index);
      return { ok: true, removed: entry.id, slug: entry.slug };
    } catch (e) {
      return fail(e.code || "REMOVE_FAILED", e.message || String(e));
    }
  }

  function mount(id, { projectRoot } = {}) {
    let linkPath = null;
    let excludeFile = null;
    let excludeLine = null;
    let createdLink = false;
    let addedExclude = false;
    let pendingRecord = null;
    let pendingSaved = false;
    try {
      const index = loadIndex();
      const entry = findEntry(index, id);
      if (!entry) return fail("NOT_FOUND", `skill not found in pool: ${String(id)}`);
      const verified = verify(entry.id);
      if (!verified.ok) return verified;
      const projectReal = realProjectRoot(projectRoot);
      if (!projectReal) return fail("INVALID_PROJECT_ROOT", `projectRoot must be an existing directory: ${String(projectRoot)}`);

      const targetPath = realpathSync(join(skillsDir, entry.slug));
      if (!isInsideReal(targetPath, realpathSync(skillsDir))) {
        return fail("POOL_OUTSIDE", `pool skill target escapes pool skills dir: ${targetPath}`);
      }
      const agyDir = join(projectReal, ".agy");
      const projSkillsDir = join(agyDir, "skills");
      linkPath = join(projSkillsDir, entry.slug);
      for (const p of [agyDir, projSkillsDir]) {
        let st = null;
        try { st = lstatSync(p); } catch { st = null; }
        if (st && st.isSymbolicLink()) {
          return fail("PROJECT_SKILLS_LINKED", `refuse to mount into symlinked project skills dir: ${displayPath(p)}`);
        }
      }

      excludeFile = resolveGitExcludeFile(projectReal);
      excludeLine = `/.agy/skills/${entry.slug}/`;
      const projectKey = canonicalProjectKey(projectRoot);
      const targetKey = normalizeLinkTarget(targetPath);

      let lst = null;
      try { lst = lstatSync(linkPath); } catch { lst = null; }
      if (lst) {
        if (lst.isSymbolicLink()) {
          let current = null;
          try { current = readlinkSync(linkPath); } catch { current = null; }
          if (current != null && normalizeLinkTarget(current) === targetKey) {
            const mounts = loadMounts();
            let rec = mounts.mounts.find((m) => m && m.slug === entry.slug && canonicalProjectKey(m.projectRoot) === projectKey);
            if (!rec) {
              rec = {
                id: entry.id,
                slug: entry.slug,
                projectRoot: displayPath(projectReal),
                linkPath: displayPath(linkPath),
                targetPath: displayPath(targetPath),
                linkType: process.platform === "win32" ? "junction" : "dir",
                excludeFile: excludeFile ? displayPath(excludeFile) : null,
                excludeLine,
                excludeAdded: false,
                state: "mounted",
                mountedAt: now(),
              };
              mounts.mounts.push(rec);
              saveMounts(mounts);
            } else if (rec.id !== entry.id) {
              rec.id = entry.id;
              saveMounts(mounts);
            }
            return {
              ok: true, id: entry.id, slug: entry.slug,
              linkPath: displayPath(linkPath), targetPath: displayPath(targetPath),
              linkType: rec.linkType, alreadyMounted: true, excludeAdded: !!rec.excludeAdded,
            };
          }
          return fail("MOUNT_TARGET_EXISTS", `link path exists and points elsewhere: ${displayPath(linkPath)} -> ${displayPath(current || "")}`);
        }
        return fail("MOUNT_TARGET_EXISTS", `mount target already exists and is not a pool junction: ${displayPath(linkPath)}`);
      }

      mkdirSync(projSkillsDir, { recursive: true });
      const projReal = realpathSync(projectReal);
      const skillsReal = realpathSync(projSkillsDir);
      if (!(skillsReal === projReal || skillsReal.startsWith(projReal.endsWith(sep) ? projReal : projReal + sep))) {
        return fail("PROJECT_OUTSIDE", `project skills dir escapes project root: ${displayPath(skillsReal)}`);
      }

      const mounts = loadMounts();
      const linkType = process.platform === "win32" ? "junction" : "dir";
      const record = {
        id: entry.id,
        slug: entry.slug,
        projectRoot: displayPath(projectReal),
        linkPath: displayPath(linkPath),
        targetPath: displayPath(targetPath),
        linkType,
        excludeFile: excludeFile ? displayPath(excludeFile) : null,
        excludeLine,
        excludeAdded: false,
        state: "pending",
        mountedAt: now(),
      };
      pendingRecord = record;
      // lst 为 null 说明该槽位物理链接不存在：先清掉同 slug+projectRoot 的陈旧记录，避免重复记录导致 unmount 永久 MOUNT_AMBIGUOUS
      mounts.mounts = mounts.mounts.filter(
        (m) => !(m && m.slug === entry.slug && canonicalProjectKey(m.projectRoot) === projectKey)
      );
      mounts.mounts.push(record);
      saveMounts(mounts);
      pendingSaved = true;

      try {
        symlinkSync(targetPath, linkPath, linkType);
        createdLink = true;
      } catch (e) {
        return fail("MOUNT_FAILED", e.message || String(e), { rolledBack: cleanupPending(false) });
      }

      if (excludeFile) {
        try {
          addedExclude = appendExcludeLine(excludeFile, excludeLine);
        } catch (e) {
          return fail("EXCLUDE_WRITE_FAILED", e.message || String(e), { rolledBack: cleanupPending(true) });
        }
      }

      record.excludeAdded = addedExclude;
      record.state = "mounted";
      try {
        saveMounts(mounts);
      } catch (e) {
        return fail("MOUNT_JOURNAL_FAILED", e.message || String(e), { rolledBack: cleanupPending(true) });
      }
      pendingSaved = false;
      const result = {
        ok: true, id: entry.id, slug: entry.slug,
        linkPath: displayPath(linkPath), targetPath: displayPath(targetPath),
        linkType, alreadyMounted: false, excludeAdded: addedExclude,
      };
      createdLink = false;
      return result;

      function cleanupPending(removeExcludeToo) {
        let ok = true;
        if (createdLink && linkPath) {
          if (removeTempJunction(linkPath)) createdLink = false;
          else ok = false;
        }
        if (removeExcludeToo && addedExclude && excludeFile && excludeLine) {
          try { removeExcludeLine(excludeFile, excludeLine); addedExclude = false; } catch { ok = false; }
        }
        if (pendingSaved && pendingRecord) {
          try {
            const fresh = loadMounts();
            fresh.mounts = fresh.mounts.filter((m) => !samePendingMount(m, pendingRecord));
            saveMounts(fresh);
            pendingSaved = false;
          } catch { ok = false; }
        }
        return ok;
      }
    } catch (e) {
      let rolledBack = true;
      try {
        if (createdLink && linkPath) {
          if (removeTempJunction(linkPath)) createdLink = false;
          else rolledBack = false;
        }
        if (addedExclude && excludeFile && excludeLine) {
          if (removeExcludeLine(excludeFile, excludeLine)) addedExclude = false;
          else rolledBack = false;
        }
        if (pendingSaved && pendingRecord) {
          const fresh = loadMounts();
          fresh.mounts = fresh.mounts.filter((m) => !samePendingMount(m, pendingRecord));
          saveMounts(fresh);
        }
      } catch { rolledBack = false; }
      return fail(e.code || "MOUNT_FAILED", e.message || String(e), { rolledBack });
    }
  }

  function unmount(id, { projectRoot } = {}) {
    try {
      const index = loadIndex();
      const entry = findEntry(index, id);
      const key = entry ? entry.id : String(id ?? "").trim();
      const slug = entry ? entry.slug : key;
      const mounts = loadMounts();
      const matches = mounts.mounts.filter((m) => m && (m.id === key || m.slug === slug || m.slug === key));
      const projectFilter = projectRoot ? canonicalProjectKey(projectRoot) : null;
      const filtered = projectFilter
        ? matches.filter((m) => canonicalProjectKey(m.projectRoot) === projectFilter)
        : matches;
      if (!filtered.length) {
        return fail("MOUNT_NOT_FOUND", `no mount record for ${String(id)}${projectRoot ? ` in ${String(projectRoot)}` : ""}`);
      }
      if (filtered.length > 1) {
        return fail("MOUNT_AMBIGUOUS", `multiple mounts for ${String(id)}; specify projectRoot`);
      }
      const record = filtered[0];
      const linkPath = resolve(record.linkPath);
      let lst = null;
      try { lst = lstatSync(linkPath); } catch { lst = null; }

      if (!lst) {
        let excludeRemoved = false;
        if (record.excludeFile) {
          try { excludeRemoved = removeExcludeLine(resolve(record.excludeFile), record.excludeLine); } catch { excludeRemoved = false; }
        }
        mounts.mounts = mounts.mounts.filter((m) => m !== record);
        saveMounts(mounts);
        return {
          ok: true, slug: record.slug, removedLink: false, excludeRemoved,
          alreadyGone: true, linkPath: displayPath(linkPath),
        };
      }
      if (!lst.isSymbolicLink()) {
        return fail("MOUNT_LINK_CHANGED", `mount link was replaced by a real file/directory; refuse to delete: ${displayPath(linkPath)}`);
      }
      let current = null;
      try { current = readlinkSync(linkPath); } catch { current = null; }
      if (current == null || normalizeLinkTarget(current) !== normalizeLinkTarget(record.targetPath)) {
        return fail("MOUNT_LINK_CHANGED", `mount link no longer points to pool target (${displayPath(current || "")}); refuse to delete`);
      }

      let removedLink = false;
      try {
        unlinkSync(linkPath);
        removedLink = true;
      } catch {
        try {
          rmdirSync(linkPath);
          removedLink = true;
        } catch (e) {
          return fail("UNMOUNT_FAILED", e.message || String(e));
        }
      }

      let excludeRemoved = false;
      if (record.excludeFile) {
        try {
          excludeRemoved = removeExcludeLine(resolve(record.excludeFile), record.excludeLine);
        } catch (e) {
          try {
            mounts.mounts = mounts.mounts.filter((m) => m !== record);
            saveMounts(mounts);
          } catch { /* 不掩盖原始 EXCLUDE_REMOVE_FAILED 错误 */ }
          return fail("EXCLUDE_REMOVE_FAILED", e.message || String(e), { removedLink: true });
        }
      }
      mounts.mounts = mounts.mounts.filter((m) => m !== record);
      saveMounts(mounts);
      return {
        ok: true, slug: record.slug, removedLink, excludeRemoved,
        alreadyGone: false, linkPath: displayPath(linkPath),
      };
    } catch (e) {
      return fail(e.code || "UNMOUNT_FAILED", e.message || String(e));
    }
  }

  function listMounts({ projectRoot } = {}) {
    try {
      const mounts = loadMounts();
      let out = mounts.mounts;
      if (projectRoot) {
        const projectFilter = canonicalProjectKey(projectRoot);
        out = out.filter((m) => m && canonicalProjectKey(m.projectRoot) === projectFilter);
      }
      return { schema: SKILL_MOUNTS_SCHEMA, mounts: out };
    } catch (e) {
      return { schema: SKILL_MOUNTS_SCHEMA, mounts: [], error: e.code || "MOUNTS_CORRUPT" };
    }
  }

  return {
    dataDir: resolve(dataDir),
    poolDir: rootDir,
    list,
    get,
    importFromLocal,
    remove,
    verify,
    mount,
    unmount,
    listMounts,
  };
}
