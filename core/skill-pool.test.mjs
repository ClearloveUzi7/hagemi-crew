/**
 * core/skill-pool.test.mjs — P2-3 项目级插件池真实 Windows junction 挂载/卸载单测
 * 覆盖：入池+校验、幂等去重与冲突/replace 备份、git exclude 精确行与 git status 干净、
 * 重复挂载幂等、目标冲突、卸载防误删（MOUNT_LINK_CHANGED/alreadyGone）、非 git 项目、
 * exclude 写失败回滚无 pending、verify 篡改/remove 拒绝已挂载、现有 /api/skills/* 路由兼容、
 * git worktree(.git 文件 + commondir) 场景。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  createSkillPool,
  resolveGitExcludeFile,
  normalizeLinkTarget,
  SKILL_POOL_SCHEMA,
  SKILL_MOUNTS_SCHEMA,
} from "./skill-pool.mjs";
import { createSkillsRoutes } from "./routes/skills.mjs";

const SCRATCH_ROOT = path.join(process.cwd(), "scratch");
const NOW = 1766300000000;

function mkTmp(prefix = "hc-skill-pool-") {
  fs.mkdirSync(SCRATCH_ROOT, { recursive: true });
  return fs.mkdtempSync(path.join(SCRATCH_ROOT, prefix));
}

function safeRm(dir) {
  let st = null;
  try { st = fs.lstatSync(dir); } catch { return; }
  if (st.isSymbolicLink()) {
    try { fs.unlinkSync(dir); } catch { try { fs.rmdirSync(dir); } catch { /* gone */ } }
    return;
  }
  if (st.isDirectory()) {
    for (const name of fs.readdirSync(dir)) safeRm(path.join(dir, name));
    try { fs.rmdirSync(dir); } catch { /* gone */ }
    return;
  }
  try { fs.unlinkSync(dir); } catch { /* gone */ }
}

function writeRule(dir, name, description, body) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.mdc`);
  fs.writeFileSync(file, `---\ndescription: ${description}\n---\n\n${body}\n`, "utf8");
  return file;
}

function makeDirLink(target, link) {
  fs.symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
}

function slash(p) {
  return p.replace(/\\/g, "/");
}

function lstatOrNull(p) {
  try { return fs.lstatSync(p); } catch { return null; }
}

function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")} failed: ${r.stderr || r.stdout}`);
  return r.stdout || "";
}

function excludeLines(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split(/\r?\n/).map((l) => l.replace(/\r$/, ""));
}

function newPool(tmp) {
  return createSkillPool({ dataDir: path.join(tmp, "data"), now: () => NOW });
}

function newGitProject(dir) {
  fs.mkdirSync(dir, { recursive: true });
  git(dir, ["init", "-q"]);
  fs.writeFileSync(path.join(dir, "README.md"), "# demo\n", "utf8");
  return dir;
}

async function callRoute(handle, { method = "GET", url = "/", body = null } = {}) {
  const pathOnly = url.split("?")[0];
  let result = null;
  const req = { method, on() {} };
  const res = {};
  const send = (status, payload) => { result = { status, payload }; };
  const handled = await handle({
    req,
    res,
    path: pathOnly,
    url: url.startsWith("/") ? url : "/" + url,
    send,
    readBody: async () => body,
  });
  return { handled, status: result?.status ?? null, body: result?.payload ?? null };
}

test("importFromLocal：落盘 index + skills/<slug>/SKILL.md，hash 与 verify 一致，列表/查询可用", () => {
  const tmp = mkTmp();
  try {
    const pool = newPool(tmp);
    const file = writeRule(path.join(tmp, "src"), "alpha-skill", "甲说明", "# Alpha\n\n正文步骤。");
    const r = pool.importFromLocal({
      inputPath: file,
      ecosystem: "cursor",
      sourceUrl: "https://github.com/owner/repo",
      commit: "0123456789abcdef0123456789abcdef01234567",
    });
    assert.equal(r.ok, true);
    assert.equal(r.deduped, false);
    assert.equal(r.replaced, false);
    const e = r.entry;
    assert.match(e.id, /^sk_[0-9a-f]{16}$/);
    assert.equal(e.slug, "alpha-skill");
    assert.equal(e.name, "alpha-skill");
    assert.equal(e.description, "甲说明");
    assert.equal(e.source.ecosystem, "cursor");
    assert.equal(e.source.inputFile, slash(file));
    assert.equal(e.source.url, "https://github.com/owner/repo");
    assert.equal(e.source.commit, "0123456789abcdef0123456789abcdef01234567");
    assert.equal(e.source.inputSha256.length, 64);
    assert.equal(e.source.outputSha256.length, 64);
    assert.equal(e.source.convertedAt, NOW);
    assert.equal(e.createdAt, NOW);
    assert.equal(e.updatedAt, NOW);

    const index = JSON.parse(fs.readFileSync(path.join(tmp, "data", "skill-pool", "index.json"), "utf8"));
    assert.equal(index.schema, SKILL_POOL_SCHEMA);
    assert.equal(index.updatedAt, NOW);
    assert.equal(index.entries.length, 1);
    assert.equal(index.entries[0].id, e.id);

    const skillFile = path.join(tmp, "data", "skill-pool", "skills", "alpha-skill", "SKILL.md");
    assert.equal(fs.existsSync(skillFile), true);
    assert.deepEqual(fs.readdirSync(path.dirname(skillFile)), ["SKILL.md"]);
    const v = pool.verify(e.id);
    assert.equal(v.ok, true);
    assert.equal(v.sha256, e.source.outputSha256);

    const listed = pool.list();
    assert.equal(listed.schema, SKILL_POOL_SCHEMA);
    assert.equal(listed.entries.length, 1);
    assert.equal(pool.get(e.id).id, e.id);
    assert.equal(pool.get("alpha-skill").id, e.id);
    assert.equal(pool.get("nope"), null);
  } finally {
    safeRm(tmp);
  }
});

test("幂等去重、同 slug 不同内容 SLUG_CONFLICT、replace 备份旧目录并替换、remove 清理", () => {
  const tmp = mkTmp();
  try {
    const pool = newPool(tmp);
    const file = writeRule(path.join(tmp, "src"), "alpha-skill", "第一版", "# Alpha\n\n第一版正文。");
    const r1 = pool.importFromLocal({ inputPath: file, ecosystem: "cursor" });
    assert.equal(r1.ok, true);
    const r2 = pool.importFromLocal({ inputPath: file, ecosystem: "cursor" });
    assert.equal(r2.ok, true);
    assert.equal(r2.deduped, true);
    assert.equal(r2.entry.id, r1.entry.id);
    assert.equal(pool.list().entries.length, 1);

    writeRule(path.join(tmp, "src"), "alpha-skill", "第二版", "# Alpha\n\n第二版正文。");
    const conflict = pool.importFromLocal({ inputPath: file, ecosystem: "cursor" });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.code, "SLUG_CONFLICT");
    assert.equal(conflict.existingId, r1.entry.id);
    assert.equal(pool.verify(r1.entry.id).ok, true);
    assert.equal(pool.list().entries.length, 1);

    const poolSkillFile = path.join(tmp, "data", "skill-pool", "skills", "alpha-skill", "SKILL.md");
    const oldContent = fs.readFileSync(poolSkillFile, "utf8");
    const rep = pool.importFromLocal({ inputPath: file, ecosystem: "cursor", replace: true });
    assert.equal(rep.ok, true);
    assert.equal(rep.replaced, true);
    assert.notEqual(rep.entry.id, r1.entry.id);
    assert.ok(rep.backupDir, "replace must back up the old pool directory");
    const backupFile = path.join(rep.backupDir, "SKILL.md");
    assert.equal(fs.readFileSync(backupFile, "utf8"), oldContent);
    assert.match(fs.readFileSync(poolSkillFile, "utf8"), /第二版正文/);
    assert.equal(pool.list().entries.length, 1);
    assert.equal(pool.verify(rep.entry.id).ok, true);
    assert.equal(pool.verify(r1.entry.id).code, "NOT_FOUND");

    const rem = pool.remove(rep.entry.id);
    assert.equal(rem.ok, true);
    assert.equal(rem.removed, rep.entry.id);
    assert.equal(pool.list().entries.length, 0);
    assert.equal(fs.existsSync(path.dirname(poolSkillFile)), false);
    assert.equal(pool.verify(rep.entry.id).code, "NOT_FOUND");
  } finally {
    safeRm(tmp);
  }
});

test("git 项目 mount：真 junction、.git/info/exclude 精确行、git status 不出现挂载项；unmount 后池原文保留", () => {
  const tmp = mkTmp();
  try {
    const pool = newPool(tmp);
    const file = writeRule(path.join(tmp, "src"), "alpha-skill", "甲说明", "# Alpha\n\n正文。");
    const { entry } = pool.importFromLocal({ inputPath: file, ecosystem: "cursor" });
    const project = newGitProject(path.join(tmp, "proj"));

    const m = pool.mount(entry.id, { projectRoot: project });
    assert.equal(m.ok, true);
    assert.equal(m.slug, "alpha-skill");
    assert.equal(m.alreadyMounted, false);
    assert.equal(m.excludeAdded, true);
    assert.equal(m.linkType, process.platform === "win32" ? "junction" : "dir");

    const linkPath = path.join(project, ".agy", "skills", "alpha-skill");
    const targetPath = path.join(tmp, "data", "skill-pool", "skills", "alpha-skill");
    const lst = fs.lstatSync(linkPath);
    assert.equal(lst.isSymbolicLink(), true);
    assert.equal(normalizeLinkTarget(fs.readlinkSync(linkPath)), normalizeLinkTarget(targetPath));

    const excludeFile = path.join(project, ".git", "info", "exclude");
    assert.equal(resolveGitExcludeFile(project), excludeFile);
    const line = "/.agy/skills/alpha-skill/";
    const lines = excludeLines(excludeFile);
    assert.equal(lines.filter((l) => l === line).length, 1);

    const mountsJson = JSON.parse(fs.readFileSync(path.join(tmp, "data", "skill-pool", "mounts.json"), "utf8"));
    assert.equal(mountsJson.schema, SKILL_MOUNTS_SCHEMA);
    assert.equal(mountsJson.mounts.length, 1);
    assert.equal(mountsJson.mounts[0].state, "mounted");
    assert.equal(mountsJson.mounts[0].excludeAdded, true);
    assert.equal(mountsJson.mounts[0].excludeLine, line);
    assert.equal(mountsJson.mounts[0].excludeFile, slash(excludeFile));
    assert.equal(mountsJson.mounts[0].id, entry.id);
    assert.equal(mountsJson.mounts[0].linkType, process.platform === "win32" ? "junction" : "dir");

    assert.equal(pool.listMounts().mounts.length, 1);
    assert.equal(pool.listMounts({ projectRoot: project }).mounts.length, 1);
    assert.equal(pool.listMounts({ projectRoot: path.join(tmp, "other-proj") }).mounts.length, 0);

    const st = git(project, ["status", "--porcelain"]);
    assert.equal(st.includes(".agy"), false, `git status should not list .agy: ${st}`);
    assert.equal(st.includes("alpha-skill"), false, `git status should not list mounted skill: ${st}`);

    const u = pool.unmount(entry.id, { projectRoot: project });
    assert.equal(u.ok, true);
    assert.equal(u.removedLink, true);
    assert.equal(u.excludeRemoved, true);
    assert.equal(u.alreadyGone, false);
    assert.equal(lstatOrNull(linkPath), null);
    assert.equal(excludeLines(excludeFile).includes(line), false);
    assert.equal(pool.listMounts().mounts.length, 0);
    assert.equal(pool.verify(entry.id).ok, true);
    assert.equal(fs.existsSync(path.join(targetPath, "SKILL.md")), true);
  } finally {
    safeRm(tmp);
  }
});

test("重复 mount 幂等 alreadyMounted；真实目录或指向别处的链接占位报 MOUNT_TARGET_EXISTS 且不破坏", () => {
  const tmp = mkTmp();
  try {
    const pool = newPool(tmp);
    const file = writeRule(path.join(tmp, "src"), "alpha-skill", "甲说明", "# Alpha\n\n正文。");
    const { entry } = pool.importFromLocal({ inputPath: file, ecosystem: "cursor" });

    const project = newGitProject(path.join(tmp, "proj"));
    const m1 = pool.mount(entry.id, { projectRoot: project });
    assert.equal(m1.ok, true);
    const m2 = pool.mount(entry.id, { projectRoot: project });
    assert.equal(m2.ok, true);
    assert.equal(m2.alreadyMounted, true);
    assert.equal(m2.excludeAdded, true);
    assert.equal(pool.listMounts().mounts.length, 1);
    const line = "/.agy/skills/alpha-skill/";
    const excludeFile = path.join(project, ".git", "info", "exclude");
    assert.equal(excludeLines(excludeFile).filter((l) => l === line).length, 1);

    const proj2 = newGitProject(path.join(tmp, "proj2"));
    const realDir = path.join(proj2, ".agy", "skills", "alpha-skill");
    fs.mkdirSync(realDir, { recursive: true });
    fs.writeFileSync(path.join(realDir, "marker.txt"), "keep\n", "utf8");
    const c1 = pool.mount(entry.id, { projectRoot: proj2 });
    assert.equal(c1.ok, false);
    assert.equal(c1.code, "MOUNT_TARGET_EXISTS");
    assert.equal(fs.readFileSync(path.join(realDir, "marker.txt"), "utf8"), "keep\n");
    assert.equal(fs.lstatSync(realDir).isDirectory(), true);
    assert.equal(pool.listMounts({ projectRoot: proj2 }).mounts.length, 0);

    const proj3 = newGitProject(path.join(tmp, "proj3"));
    const otherDir = path.join(tmp, "other-real");
    fs.mkdirSync(otherDir, { recursive: true });
    fs.writeFileSync(path.join(otherDir, "other.txt"), "other\n", "utf8");
    fs.mkdirSync(path.join(proj3, ".agy", "skills"), { recursive: true });
    const wrongLink = path.join(proj3, ".agy", "skills", "alpha-skill");
    makeDirLink(otherDir, wrongLink);
    const c2 = pool.mount(entry.id, { projectRoot: proj3 });
    assert.equal(c2.ok, false);
    assert.equal(c2.code, "MOUNT_TARGET_EXISTS");
    assert.equal(fs.lstatSync(wrongLink).isSymbolicLink(), true);
    assert.equal(normalizeLinkTarget(fs.readlinkSync(wrongLink)), normalizeLinkTarget(otherDir));
    assert.equal(fs.existsSync(path.join(otherDir, "other.txt")), true);
    assert.equal(pool.listMounts({ projectRoot: proj3 }).mounts.length, 0);
  } finally {
    safeRm(tmp);
  }
});

test("unmount 防护：链接被换成真实目录或指向别处 → MOUNT_LINK_CHANGED 不删除；链接已消失 → alreadyGone 清记录", () => {
  const tmp = mkTmp();
  try {
    const pool = newPool(tmp);
    const file = writeRule(path.join(tmp, "src"), "alpha-skill", "甲说明", "# Alpha\n\n正文。");
    const { entry } = pool.importFromLocal({ inputPath: file, ecosystem: "cursor" });
    const project = newGitProject(path.join(tmp, "proj"));
    assert.equal(pool.mount(entry.id, { projectRoot: project }).ok, true);
    const linkPath = path.join(project, ".agy", "skills", "alpha-skill");
    const excludeFile = path.join(project, ".git", "info", "exclude");
    const line = "/.agy/skills/alpha-skill/";

    // 1) 链接被替换为真实目录
    fs.unlinkSync(linkPath);
    fs.mkdirSync(linkPath, { recursive: true });
    fs.writeFileSync(path.join(linkPath, "user-file.txt"), "user\n", "utf8");
    const u1 = pool.unmount(entry.id, { projectRoot: project });
    assert.equal(u1.ok, false);
    assert.equal(u1.code, "MOUNT_LINK_CHANGED");
    assert.equal(fs.readFileSync(path.join(linkPath, "user-file.txt"), "utf8"), "user\n");
    assert.equal(pool.listMounts().mounts.length, 1);

    // 2) 链接指向别的目录
    fs.rmSync(linkPath, { recursive: true, force: true });
    const otherDir = path.join(tmp, "other-real");
    fs.mkdirSync(otherDir, { recursive: true });
    fs.writeFileSync(path.join(otherDir, "other.txt"), "other\n", "utf8");
    makeDirLink(otherDir, linkPath);
    const u2 = pool.unmount(entry.id, { projectRoot: project });
    assert.equal(u2.ok, false);
    assert.equal(u2.code, "MOUNT_LINK_CHANGED");
    assert.equal(fs.lstatSync(linkPath).isSymbolicLink(), true);
    assert.equal(fs.existsSync(path.join(otherDir, "other.txt")), true);

    // 3) 链接已手动消失 → 清理记录与 exclude 行
    fs.unlinkSync(linkPath);
    const u3 = pool.unmount(entry.id, { projectRoot: project });
    assert.equal(u3.ok, true);
    assert.equal(u3.alreadyGone, true);
    assert.equal(u3.removedLink, false);
    assert.equal(u3.excludeRemoved, true);
    assert.equal(pool.listMounts().mounts.length, 0);
    assert.equal(excludeLines(excludeFile).includes(line), false);
    assert.equal(pool.verify(entry.id).ok, true);
  } finally {
    safeRm(tmp);
  }
});

test("非 git 项目：mount/unmount 不报错，excludeAdded=false，不创建 .git", () => {
  const tmp = mkTmp();
  try {
    const pool = newPool(tmp);
    const file = writeRule(path.join(tmp, "src"), "alpha-skill", "甲说明", "# Alpha\n\n正文。");
    const { entry } = pool.importFromLocal({ inputPath: file, ecosystem: "cursor" });
    const project = path.join(tmp, "plain-proj");
    fs.mkdirSync(project, { recursive: true });

    const m = pool.mount(entry.id, { projectRoot: project });
    assert.equal(m.ok, true);
    assert.equal(m.excludeAdded, false);
    assert.equal(resolveGitExcludeFile(project), null);
    const rec = pool.listMounts().mounts[0];
    assert.equal(rec.excludeFile, null);
    assert.equal(rec.excludeAdded, false);
    assert.equal(fs.existsSync(path.join(project, ".git")), false);
    const linkPath = path.join(project, ".agy", "skills", "alpha-skill");
    assert.equal(fs.lstatSync(linkPath).isSymbolicLink(), true);

    const u = pool.unmount(entry.id, { projectRoot: project });
    assert.equal(u.ok, true);
    assert.equal(u.removedLink, true);
    assert.equal(u.excludeRemoved, false);
    assert.equal(lstatOrNull(linkPath), null);
    assert.equal(pool.listMounts().mounts.length, 0);
    assert.equal(pool.verify(entry.id).ok, true);
  } finally {
    safeRm(tmp);
  }
});

test("挂载失败回滚：exclude 写入失败 → junction 移除、pending 记录清空、池内容无损", () => {
  const tmp = mkTmp();
  try {
    const pool = newPool(tmp);
    const file = writeRule(path.join(tmp, "src"), "alpha-skill", "甲说明", "# Alpha\n\n正文。");
    const { entry } = pool.importFromLocal({ inputPath: file, ecosystem: "cursor" });
    const project = newGitProject(path.join(tmp, "proj"));
    const excludeFile = path.join(project, ".git", "info", "exclude");
    if (fs.existsSync(excludeFile)) fs.rmSync(excludeFile, { force: true });
    fs.mkdirSync(excludeFile, { recursive: true });
    fs.writeFileSync(path.join(excludeFile, "blocker.txt"), "x\n", "utf8");

    const m = pool.mount(entry.id, { projectRoot: project });
    assert.equal(m.ok, false);
    assert.equal(m.code, "EXCLUDE_WRITE_FAILED");
    assert.equal(m.rolledBack, true);

    const linkPath = path.join(project, ".agy", "skills", "alpha-skill");
    assert.equal(lstatOrNull(linkPath), null);
    const mountsJsonPath = path.join(tmp, "data", "skill-pool", "mounts.json");
    if (fs.existsSync(mountsJsonPath)) {
      const mj = JSON.parse(fs.readFileSync(mountsJsonPath, "utf8"));
      assert.equal(mj.mounts.filter((x) => x.state === "pending").length, 0);
      assert.equal(mj.mounts.length, 0);
    }
    assert.equal(pool.listMounts().mounts.length, 0);
    assert.equal(pool.verify(entry.id).ok, true);
    assert.equal(fs.existsSync(path.join(excludeFile, "blocker.txt")), true);
  } finally {
    safeRm(tmp);
  }
});

test("remove 拒绝已挂载项（MOUNTED_REFUSE）；verify 篡改/缺失分别报 POOL_HASH_MISMATCH / POOL_FILE_MISSING", () => {
  const tmp = mkTmp();
  try {
    const pool = newPool(tmp);
    const file = writeRule(path.join(tmp, "src"), "alpha-skill", "甲说明", "# Alpha\n\n正文。");
    const { entry } = pool.importFromLocal({ inputPath: file, ecosystem: "cursor" });
    const project = newGitProject(path.join(tmp, "proj"));
    assert.equal(pool.mount(entry.id, { projectRoot: project }).ok, true);

    const refused = pool.remove(entry.id);
    assert.equal(refused.ok, false);
    assert.equal(refused.code, "MOUNTED_REFUSE");
    assert.equal(pool.list().entries.length, 1);

    assert.equal(pool.unmount(entry.id, { projectRoot: project }).ok, true);
    const poolSkillFile = path.join(tmp, "data", "skill-pool", "skills", "alpha-skill", "SKILL.md");
    fs.appendFileSync(poolSkillFile, "tampered\n", "utf8");
    const bad = pool.verify(entry.id);
    assert.equal(bad.ok, false);
    assert.equal(bad.code, "POOL_HASH_MISMATCH");
    assert.equal(bad.expected, entry.source.outputSha256);
    assert.notEqual(bad.actual, entry.source.outputSha256);

    const removed = pool.remove("alpha-skill");
    assert.equal(removed.ok, true);
    assert.equal(pool.list().entries.length, 0);

    const file2 = writeRule(path.join(tmp, "src"), "beta-skill", "乙说明", "# Beta\n\n正文二。");
    const r2 = pool.importFromLocal({ inputPath: file2, ecosystem: "cursor" });
    assert.equal(r2.ok, true);
    const betaSkill = path.join(tmp, "data", "skill-pool", "skills", "beta-skill", "SKILL.md");
    fs.rmSync(betaSkill, { force: true });
    const missing = pool.verify(r2.entry.id);
    assert.equal(missing.ok, false);
    assert.equal(missing.code, "POOL_FILE_MISSING");
    assert.equal(pool.remove(r2.entry.id).ok, true);
  } finally {
    safeRm(tmp);
  }
});

test("现有路由兼容：/api/skills/installed 列出 junction 挂载项，uninstall/install 对挂载点 409 且不写穿，普通 Skill 仍可卸载", async () => {
  const tmp = mkTmp();
  try {
    const pool = newPool(tmp);
    const file = writeRule(path.join(tmp, "src"), "alpha-skill", "甲说明", "# Alpha\n\n正文。");
    const { entry } = pool.importFromLocal({ inputPath: file, ecosystem: "cursor" });
    const project = newGitProject(path.join(tmp, "proj"));
    assert.equal(pool.mount(entry.id, { projectRoot: project }).ok, true);
    const beforeHash = pool.verify(entry.id).sha256;

    const handle = createSkillsRoutes({ spaDir: project, bus: null, router: null, isWithinDir: () => true });
    const installed = await callRoute(handle, { method: "GET", url: `/api/skills/installed?cwd=${encodeURIComponent(project)}` });
    assert.equal(installed.status, 200);
    assert.equal(installed.body.ok, true);
    const item = installed.body.project.find((s) => s.slug === "alpha-skill");
    assert.ok(item, `installed route should list junction mount: ${JSON.stringify(installed.body.project)}`);
    assert.equal(item.hasSkillMd, true);
    assert.equal(item.name, "alpha-skill");
    assert.equal(item.description, "甲说明");

    const un = await callRoute(handle, {
      method: "POST", url: "/api/skills/uninstall",
      body: { slug: "alpha-skill", scope: "project", cwd: project },
    });
    assert.equal(un.status, 409);
    assert.equal(un.body.ok, false);
    assert.equal(un.body.code, "SKILL_IS_POOL_MOUNT");
    const linkPath = path.join(project, ".agy", "skills", "alpha-skill");
    assert.equal(fs.lstatSync(linkPath).isSymbolicLink(), true);
    assert.equal(pool.verify(entry.id).ok, true);

    const ins = await callRoute(handle, {
      method: "POST", url: "/api/skills/install",
      body: { slug: "alpha-skill", scope: "project", cwd: project, source: "local" },
    });
    assert.equal(ins.status, 409);
    assert.equal(ins.body.ok, false);
    assert.equal(ins.body.code, "SKILL_IS_POOL_MOUNT");
    assert.equal(pool.verify(entry.id).sha256, beforeHash);

    const impCustom = await callRoute(handle, {
      method: "POST", url: "/api/skills/import-custom",
      body: {
        slug: "alpha-skill",
        scope: "project",
        cwd: project,
        content: "---\nname: alpha-skill\ndescription: overwrite attempt\n---\n\n# Overwritten\n",
      },
    });
    assert.equal(impCustom.status, 409);
    assert.equal(impCustom.body.ok, false);
    assert.equal(impCustom.body.code, "SKILL_IS_POOL_MOUNT");
    assert.equal(pool.verify(entry.id).sha256, beforeHash);

    // 普通（非 junction）项目 Skill 仍可走原 uninstall
    const realSkill = path.join(project, ".agy", "skills", "real-skill");
    fs.mkdirSync(realSkill, { recursive: true });
    fs.writeFileSync(path.join(realSkill, "SKILL.md"), "---\nname: real-skill\ndescription: plain\n---\n\n# Plain\n", "utf8");
    const unReal = await callRoute(handle, {
      method: "POST", url: "/api/skills/uninstall",
      body: { slug: "real-skill", scope: "project", cwd: project },
    });
    assert.equal(unReal.status, 200);
    assert.equal(unReal.body.ok, true);
    assert.equal(fs.existsSync(realSkill), false);

    assert.equal(pool.unmount(entry.id, { projectRoot: project }).ok, true);
    const after = await callRoute(handle, { method: "GET", url: `/api/skills/installed?cwd=${encodeURIComponent(project)}` });
    assert.equal(after.body.project.some((s) => s.slug === "alpha-skill"), false);
  } finally {
    safeRm(tmp);
  }
});

test("git worktree（.git 文件指向 worktrees/<name> + commondir）：exclude 解析到主仓 .git/info/exclude 且 git status 干净", () => {
  const tmp = mkTmp();
  try {
    const pool = newPool(tmp);
    const file = writeRule(path.join(tmp, "src"), "alpha-skill", "甲说明", "# Alpha\n\n正文。");
    const { entry } = pool.importFromLocal({ inputPath: file, ecosystem: "cursor" });

    const main = path.join(tmp, "repo");
    fs.mkdirSync(main, { recursive: true });
    git(main, ["init", "-q"]);
    git(main, ["config", "user.email", "test@example.com"]);
    git(main, ["config", "user.name", "test"]);
    fs.writeFileSync(path.join(main, "README.md"), "# main\n", "utf8");
    git(main, ["add", "-A"]);
    git(main, ["commit", "-q", "-m", "init"]);
    const wt = path.join(tmp, "wt");
    git(main, ["worktree", "add", "-q", "-b", "wt-branch", wt]);
    assert.equal(fs.lstatSync(path.join(wt, ".git")).isFile(), true);

    const expectedExclude = path.resolve(main, ".git", "info", "exclude");
    assert.equal(resolveGitExcludeFile(wt), expectedExclude);

    const m = pool.mount(entry.id, { projectRoot: wt });
    assert.equal(m.ok, true);
    assert.equal(m.excludeAdded, true);
    const line = "/.agy/skills/alpha-skill/";
    assert.equal(excludeLines(expectedExclude).filter((l) => l === line).length, 1);
    const st = git(wt, ["status", "--porcelain"]);
    assert.equal(st.includes(".agy"), false, `worktree git status should not list .agy: ${st}`);
    assert.equal(st.includes("alpha-skill"), false, `worktree git status should not list skill: ${st}`);

    const u = pool.unmount(entry.id, { projectRoot: wt });
    assert.equal(u.ok, true);
    assert.equal(u.excludeRemoved, true);
    assert.equal(excludeLines(expectedExclude).includes(line), false);
    assert.equal(lstatOrNull(path.join(wt, ".agy", "skills", "alpha-skill")), null);
  } finally {
    safeRm(tmp);
  }
});

test("映射盘/symlink 项目根：经 junction 别名 mount/listMounts/unmount 仍能匹配真实路径记录", () => {
  const tmp = mkTmp();
  try {
    const pool = newPool(tmp);
    const file = writeRule(path.join(tmp, "src"), "alpha-skill", "甲说明", "# Alpha\n\n正文。");
    const { entry } = pool.importFromLocal({ inputPath: file, ecosystem: "cursor" });
    const project = newGitProject(path.join(tmp, "proj"));
    const alias = path.join(tmp, "proj-alias");
    makeDirLink(project, alias);

    // 经别名挂载：记录应指向真实项目根
    const m = pool.mount(entry.id, { projectRoot: alias });
    assert.equal(m.ok, true);
    const mountsJson = JSON.parse(fs.readFileSync(path.join(tmp, "data", "skill-pool", "mounts.json"), "utf8"));
    assert.equal(canonicalPath(mountsJson.mounts[0].projectRoot), canonicalPath(project));
    assert.equal(mountsJson.mounts[0].linkPath, slash(path.join(project, ".agy", "skills", "alpha-skill")));

    // 经别名列挂载、幂等挂载与卸载均命中同一条记录
    assert.equal(pool.listMounts({ projectRoot: alias }).mounts.length, 1);
    assert.equal(pool.listMounts({ projectRoot: project }).mounts.length, 1);
    assert.equal(pool.listMounts({ projectRoot: slash(alias) }).mounts.length, 1);
    const again = pool.mount(entry.id, { projectRoot: alias });
    assert.equal(again.ok, true);
    assert.equal(again.alreadyMounted, true);
    assert.equal(pool.listMounts().mounts.length, 1);

    const u = pool.unmount(entry.id, { projectRoot: slash(alias) });
    assert.equal(u.ok, true);
    assert.equal(u.removedLink, true);
    assert.equal(u.excludeRemoved, true);
    assert.equal(pool.listMounts().mounts.length, 0);
    assert.equal(lstatOrNull(path.join(project, ".agy", "skills", "alpha-skill")), null);
    assert.equal(pool.verify(entry.id).ok, true);
  } finally {
    safeRm(tmp);
  }
});

function canonicalPath(p) {
  let real = String(p || "");
  try { real = fs.realpathSync(real); } catch { /* 保持原值 */ }
  return normalizeLinkTarget(real);
}

test("去重不再对损坏池条目静默放行：未 replace 报 POOL_TARGET_CORRUPT，replace:true 可修复", () => {
  const tmp = mkTmp();
  try {
    const pool = newPool(tmp);
    const file = writeRule(path.join(tmp, "src"), "repair-skill", "修复测试", "# Repair\n\n原始正文。");
    const r1 = pool.importFromLocal({ inputPath: file, ecosystem: "cursor" });
    assert.equal(r1.ok, true);
    const poolSkillFile = path.join(tmp, "data", "skill-pool", "skills", "repair-skill", "SKILL.md");

    // 1) 池内 SKILL.md 被篡改
    fs.appendFileSync(poolSkillFile, "\ntampered\n", "utf8");
    const badNoReplace = pool.importFromLocal({ inputPath: file, ecosystem: "cursor" });
    assert.equal(badNoReplace.ok, false);
    assert.equal(badNoReplace.code, "POOL_TARGET_CORRUPT");
    assert.equal(badNoReplace.existingId, r1.entry.id);
    assert.equal(badNoReplace.verifyCode, "POOL_HASH_MISMATCH");

    const repaired1 = pool.importFromLocal({ inputPath: file, ecosystem: "cursor", replace: true });
    assert.equal(repaired1.ok, true);
    assert.equal(repaired1.replaced, true);
    assert.equal(pool.verify(repaired1.entry.id).ok, true);

    // 2) 池内 SKILL.md 被删除
    fs.rmSync(poolSkillFile, { force: true });
    const missingNoReplace = pool.importFromLocal({ inputPath: file, ecosystem: "cursor" });
    assert.equal(missingNoReplace.ok, false);
    assert.equal(missingNoReplace.code, "POOL_TARGET_CORRUPT");
    assert.equal(missingNoReplace.verifyCode, "POOL_FILE_MISSING");

    const repaired2 = pool.importFromLocal({ inputPath: file, ecosystem: "cursor", replace: true });
    assert.equal(repaired2.ok, true);
    assert.equal(repaired2.replaced, true);
    assert.equal(pool.verify(repaired2.entry.id).ok, true);
  } finally {
    safeRm(tmp);
  }
});

test("池内防 symlink/junction 与 slug 越界：拒写、拒 replace 穿透、拒删且不误删外部文件", () => {
  const tmp = mkTmp();
  try {
    const pool = newPool(tmp);
    const outsideDir = path.join(tmp, "outside");
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.writeFileSync(path.join(outsideDir, "keep.txt"), "precious\n", "utf8");

    const skillsRoot = path.join(tmp, "data", "skill-pool", "skills");
    fs.mkdirSync(skillsRoot, { recursive: true });
    const evilLink = path.join(skillsRoot, "evil-slug");
    makeDirLink(outsideDir, evilLink);

    const srcFile = writeRule(path.join(tmp, "src"), "evil-slug", "恶意", "# Evil\n\nbody");
    const imp1 = pool.importFromLocal({ inputPath: srcFile, ecosystem: "cursor" });
    assert.equal(imp1.ok, false);
    assert.equal(imp1.code, "POOL_DIR_SYMLINK");
    assert.equal(fs.readFileSync(path.join(outsideDir, "keep.txt"), "utf8"), "precious\n");

    const imp2 = pool.importFromLocal({ inputPath: srcFile, ecosystem: "cursor", replace: true });
    assert.equal(imp2.ok, false);
    assert.equal(imp2.code, "POOL_DIR_SYMLINK");
    assert.equal(fs.readFileSync(path.join(outsideDir, "keep.txt"), "utf8"), "precious\n");

    // 若 index.json 中注入指向 evil-slug 或越界 slug，remove 必须拒绝且保护外部文件
    const indexFile = path.join(tmp, "data", "skill-pool", "index.json");
    fs.writeFileSync(indexFile, JSON.stringify({
      schema: SKILL_POOL_SCHEMA,
      updatedAt: NOW,
      entries: [
        { id: "sk_0000000000000001", slug: "evil-slug", name: "evil-slug", description: "x", source: {} },
        { id: "sk_0000000000000002", slug: "../outside", name: "escape", description: "x", source: {} },
      ],
    }, null, 2), "utf8");

    const rem1 = pool.remove("sk_0000000000000001");
    assert.equal(rem1.ok, false);
    assert.equal(rem1.code, "POOL_DIR_SYMLINK");
    assert.equal(fs.lstatSync(evilLink).isSymbolicLink(), true);
    assert.equal(fs.readFileSync(path.join(outsideDir, "keep.txt"), "utf8"), "precious\n");

    const rem2 = pool.remove("sk_0000000000000002");
    assert.equal(rem2.ok, false);
    assert.equal(rem2.code, "SKILL_NAME_INVALID");
    assert.equal(fs.readFileSync(path.join(outsideDir, "keep.txt"), "utf8"), "precious\n");
  } finally {
    safeRm(tmp);
  }
});

test("多项目挂载回滚隔离：projB 挂载失败回滚不误删同一 skill 在 projA 的挂载记录", () => {
  const tmp = mkTmp();
  try {
    const pool = newPool(tmp);
    const file = writeRule(path.join(tmp, "src"), "shared-skill", "共享技能", "# Shared\n\n正文。");
    const { entry } = pool.importFromLocal({ inputPath: file, ecosystem: "cursor" });
    const projA = newGitProject(path.join(tmp, "projA"));
    const projB = newGitProject(path.join(tmp, "projB"));

    assert.equal(pool.mount(entry.id, { projectRoot: projA }).ok, true);
    const excludeB = path.join(projB, ".git", "info", "exclude");
    if (fs.existsSync(excludeB)) fs.rmSync(excludeB, { force: true });
    fs.mkdirSync(excludeB, { recursive: true });

    const failB = pool.mount(entry.id, { projectRoot: projB });
    assert.equal(failB.ok, false);
    assert.equal(failB.code, "EXCLUDE_WRITE_FAILED");
    assert.equal(failB.rolledBack, true);

    assert.equal(pool.listMounts({ projectRoot: projA }).mounts.length, 1);
    assert.equal(pool.listMounts({ projectRoot: projB }).mounts.length, 0);
    assert.equal(pool.listMounts().mounts.length, 1);
  } finally {
    safeRm(tmp);
  }
});

test("unmount：junction 已删但 removeExcludeLine 失败时同步清理 mounts.json 并返回 removedLink:true", () => {
  const tmp = mkTmp();
  const project = newGitProject(path.join(tmp, "proj"));
  const excludeFile = path.join(project, ".git", "info", "exclude");
  try {
    const pool = newPool(tmp);
    const file = writeRule(path.join(tmp, "src"), "ro-exclude", "只读排他测试", "# RO\n\n正文。");
    const { entry } = pool.importFromLocal({ inputPath: file, ecosystem: "cursor" });
    assert.equal(pool.mount(entry.id, { projectRoot: project }).ok, true);

    fs.chmodSync(excludeFile, 0o444);
    const u = pool.unmount(entry.id, { projectRoot: project });
    assert.equal(u.ok, false);
    assert.equal(u.code, "EXCLUDE_REMOVE_FAILED");
    assert.equal(u.removedLink, true);
    assert.equal(lstatOrNull(path.join(project, ".agy", "skills", "ro-exclude")), null);
    assert.equal(pool.listMounts().mounts.length, 0);
    assert.equal(pool.remove(entry.id).ok, true);
  } finally {
    try { fs.chmodSync(excludeFile, 0o666); } catch { /* ignore */ }
    safeRm(tmp);
  }
});

test("mount：挂载链接外部被删后重新 mount 不产生重复记录，unmount 仍可正常清理（不 MOUNT_AMBIGUOUS）", () => {
  const tmp = mkTmp();
  try {
    const pool = newPool(tmp);
    const file = writeRule(path.join(tmp, "src"), "remount-skill", "重挂测试", "# Remount\n\n正文。");
    const { entry } = pool.importFromLocal({ inputPath: file, ecosystem: "cursor" });
    const project = newGitProject(path.join(tmp, "proj"));
    const linkPath = path.join(project, ".agy", "skills", "remount-skill");
    assert.equal(pool.mount(entry.id, { projectRoot: project }).ok, true);
    assert.equal(pool.listMounts().mounts.length, 1);

    // 外部删掉链接，模拟 alreadyGone 场景后直接重新 mount
    fs.unlinkSync(linkPath);
    const again = pool.mount(entry.id, { projectRoot: project });
    assert.equal(again.ok, true);
    assert.equal(again.alreadyMounted, false);
    assert.equal(pool.listMounts().mounts.length, 1);
    assert.equal(pool.listMounts().mounts.filter((m) => m.slug === "remount-skill").length, 1);

    const u = pool.unmount(entry.id, { projectRoot: project });
    assert.equal(u.ok, true);
    assert.equal(u.removedLink, true);
    assert.equal(pool.listMounts().mounts.length, 0);
  } finally {
    safeRm(tmp);
  }
});
