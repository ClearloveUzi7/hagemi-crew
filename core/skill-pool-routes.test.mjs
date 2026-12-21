/**
 * core/skill-pool-routes.test.mjs — P2-3 第二阶段 /api/skills/pool/* REST 路由单测
 * 覆盖：路径边界与方法校验、统一 JSON 错误体、convert-preview dry-run 不落盘、
 * import→list(verify=1)→mount→listMounts 过滤→unmount→remove 全链路、错误码 -&gt; HTTP 映射。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createSkillPoolRoutes } from "./routes/skill-pool.mjs";
import { SKILL_POOL_SCHEMA, SKILL_MOUNTS_SCHEMA } from "./skill-pool.mjs";

const SCRATCH_ROOT = path.join(process.cwd(), "scratch");

function mkTmp(prefix = "hc-skill-pool-routes-") {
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
  fs.writeFileSync(file, `---\ndescription: ${description}\nglobs: "**/*.ts"\n---\n\n${body}\n`, "utf8");
  return file;
}

function newGitProject(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const r = spawnSync("git", ["init", "-q"], { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 0, `git init failed: ${r.stderr || r.stdout}`);
  fs.writeFileSync(path.join(dir, "README.md"), "# demo\n", "utf8");
  return dir;
}

async function callRoute(handle, { method = "GET", url = "/", body = null, bodyError = null } = {}) {
  const pathOnly = url.split("?")[0];
  let result = null;
  const req = { method, on() {} };
  const res = {};
  const send = (status, payload) => { result = { status, payload }; };
  const readBody = async () => {
    if (bodyError) throw bodyError;
    return body;
  };
  const handled = await handle({
    req,
    res,
    path: pathOnly,
    url: url.startsWith("/") ? url : "/" + url,
    send,
    readBody,
  });
  return { handled, status: result?.status ?? null, body: result?.payload ?? null };
}

function newRoutes(dataDir) {
  return createSkillPoolRoutes({ dataDir, now: () => 1766300000000 });
}

test("路径边界与方法校验：仅接管 /api/skills/pool*，405/404/400 统一 JSON 错误体", async () => {
  const tmp = mkTmp();
  try {
    const handle = newRoutes(path.join(tmp, "data"));

    const other = await callRoute(handle, { url: "/api/skills/installed" });
    assert.equal(other.handled, false);
    const prefixLookalike = await callRoute(handle, { url: "/api/skills/poolabc" });
    assert.equal(prefixLookalike.handled, false);

    const wrongGet = await callRoute(handle, { method: "POST", url: "/api/skills/pool" });
    assert.equal(wrongGet.handled, true);
    assert.equal(wrongGet.status, 405);
    assert.equal(wrongGet.body.ok, false);
    assert.equal(wrongGet.body.code, "METHOD_NOT_ALLOWED");

    const wrongPost = await callRoute(handle, { method: "GET", url: "/api/skills/pool/import" });
    assert.equal(wrongPost.status, 405);
    assert.equal(wrongPost.body.code, "METHOD_NOT_ALLOWED");

    const unknown = await callRoute(handle, { method: "GET", url: "/api/skills/pool/unknown" });
    assert.equal(unknown.handled, true);
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.ok, false);
    assert.equal(unknown.body.code, "UNKNOWN_ENDPOINT");

    const badJson = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/pool/import",
      bodyError: Object.assign(new Error("invalid JSON body: boom"), { statusCode: 400 }),
    });
    assert.equal(badJson.status, 400);
    assert.equal(badJson.body.ok, false);
    assert.equal(badJson.body.code, "INVALID_JSON");

    const tooBig = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/pool/import",
      bodyError: Object.assign(new Error("request body too large"), { statusCode: 413 }),
    });
    assert.equal(tooBig.status, 413);
    assert.equal(tooBig.body.code, "PAYLOAD_TOO_LARGE");

    const empty = await callRoute(handle, { url: "/api/skills/pool" });
    assert.equal(empty.status, 200);
    assert.equal(empty.body.ok, true);
    assert.equal(empty.body.schema, SKILL_POOL_SCHEMA);
    assert.equal(empty.body.mountsSchema, SKILL_MOUNTS_SCHEMA);
    assert.deepEqual(empty.body.entries, []);
    assert.deepEqual(empty.body.mounts, []);
  } finally {
    safeRm(tmp);
  }
});

test("convert-preview 为 dry-run：返回 SKILL.md 与 warnings，不落盘；缺参/未找到分别 400/404", async () => {
  const tmp = mkTmp();
  try {
    const dataDir = path.join(tmp, "data");
    const handle = newRoutes(dataDir);
    const file = writeRule(path.join(tmp, "src"), "preview-skill", "预览说明", "# Preview\n\n正文。");

    const missing = await callRoute(handle, { method: "POST", url: "/api/skills/pool/convert-preview", body: {} });
    assert.equal(missing.status, 400);
    assert.equal(missing.body.code, "MISSING_INPUT_PATH");

    const notFound = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/pool/convert-preview",
      body: { inputPath: path.join(tmp, "src", "nope.mdc"), ecosystem: "cursor" },
    });
    assert.equal(notFound.status, 404);
    assert.equal(notFound.body.ok, false);
    assert.equal(notFound.body.code, "SOURCE_NOT_FOUND");

    const r = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/pool/convert-preview",
      body: { inputPath: file, ecosystem: "cursor" },
    });
    assert.equal(r.status, 200);
    assert.equal(r.body.ok, true);
    assert.equal(r.body.slug, "preview-skill");
    assert.equal(r.body.name, "preview-skill");
    assert.equal(r.body.description, "预览说明");
    assert.ok(r.body.skillMd.startsWith("---\nname: preview-skill\n"));
    assert.ok(r.body.skillMd.includes("# Preview"));
    assert.ok(r.body.warnings.includes("DROPPED_FRONTMATTER_KEYS:globs"));
    assert.equal(r.body.source.ecosystem, "cursor");
    assert.equal(r.body.files.length, 1);
    assert.equal(r.body.files[0].rel, "SKILL.md");
    assert.equal(r.body.files[0].sha256, r.body.source.outputSha256);
    assert.equal(r.body.skillMdBytes, Buffer.byteLength(r.body.skillMd, "utf8"));

    // dry-run：池目录与数据目录均未创建
    assert.equal(fs.existsSync(dataDir), false);
    const list = await callRoute(handle, { url: "/api/skills/pool" });
    assert.deepEqual(list.body.entries, []);
  } finally {
    safeRm(tmp);
  }
});

test("REST 全链路：import → list(verify=1) → mount → mounts 过滤 → unmount → remove", async () => {
  const tmp = mkTmp();
  try {
    const dataDir = path.join(tmp, "data");
    const handle = newRoutes(dataDir);
    const file = writeRule(path.join(tmp, "src"), "rest-skill", "接口说明", "# Rest\n\n正文。");
    const project = newGitProject(path.join(tmp, "proj"));
    const otherProject = path.join(tmp, "other-proj");

    const imp = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/pool/import",
      body: { inputPath: file, ecosystem: "cursor", sourceUrl: "https://github.com/owner/repo", commit: "abc1234" },
    });
    assert.equal(imp.status, 200);
    assert.equal(imp.body.ok, true);
    assert.equal(imp.body.deduped, false);
    assert.equal(imp.body.entry.slug, "rest-skill");
    assert.match(imp.body.entry.id, /^sk_[0-9a-f]{16}$/);
    const id = imp.body.entry.id;

    const impDup = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/pool/import",
      body: { inputPath: file, ecosystem: "cursor" },
    });
    assert.equal(impDup.status, 200);
    assert.equal(impDup.body.deduped, true);
    assert.equal(impDup.body.entry.id, id);

    const list = await callRoute(handle, { url: "/api/skills/pool?verify=1" });
    assert.equal(list.status, 200);
    assert.equal(list.body.entries.length, 1);
    assert.equal(list.body.entries[0].id, id);
    assert.deepEqual(list.body.entries[0].verify, { ok: true });

    const noProject = await callRoute(handle, { method: "POST", url: "/api/skills/pool/mount", body: { id } });
    assert.equal(noProject.status, 400);
    assert.equal(noProject.body.code, "MISSING_PROJECT_ROOT");

    const mounted = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/pool/mount",
      body: { slug: "rest-skill", projectRoot: project },
    });
    assert.equal(mounted.status, 200);
    assert.equal(mounted.body.ok, true);
    assert.equal(mounted.body.alreadyMounted, false);
    assert.equal(mounted.body.excludeAdded, true);
    const linkPath = path.join(project, ".agy", "skills", "rest-skill");
    assert.equal(fs.lstatSync(linkPath).isSymbolicLink(), true);

    const mountedAgain = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/pool/mount",
      body: { id, projectRoot: project },
    });
    assert.equal(mountedAgain.status, 200);
    assert.equal(mountedAgain.body.alreadyMounted, true);

    const filtered = await callRoute(handle, { url: `/api/skills/pool?projectRoot=${encodeURIComponent(project)}` });
    assert.equal(filtered.body.mounts.length, 1);
    assert.equal(filtered.body.mounts[0].id, id);
    const none = await callRoute(handle, { url: `/api/skills/pool?projectRoot=${encodeURIComponent(otherProject)}` });
    assert.equal(none.body.mounts.length, 0);

    const blockedRemove = await callRoute(handle, { method: "POST", url: "/api/skills/pool/remove", body: { id } });
    assert.equal(blockedRemove.status, 409);
    assert.equal(blockedRemove.body.code, "MOUNTED_REFUSE");

    const unmounted = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/pool/unmount",
      body: { id, projectRoot: project },
    });
    assert.equal(unmounted.status, 200);
    assert.equal(unmounted.body.ok, true);
    assert.equal(unmounted.body.removedLink, true);
    assert.equal(unmounted.body.excludeRemoved, true);
    let linkAfter = null;
    try { linkAfter = fs.lstatSync(linkPath); } catch { linkAfter = null; }
    assert.equal(linkAfter, null);

    const removed = await callRoute(handle, { method: "POST", url: "/api/skills/pool/remove", body: { id } });
    assert.equal(removed.status, 200);
    assert.equal(removed.body.ok, true);
    assert.equal(removed.body.removed, id);

    const finalList = await callRoute(handle, { url: "/api/skills/pool" });
    assert.deepEqual(finalList.body.entries, []);
    assert.deepEqual(finalList.body.mounts, []);
  } finally {
    safeRm(tmp);
  }
});

test("错误码到 HTTP 的映射：SLUG_CONFLICT 409、NOT_FOUND 404、MOUNT_TARGET_EXISTS 409、MOUNT_NOT_FOUND 404", async () => {
  const tmp = mkTmp();
  try {
    const dataDir = path.join(tmp, "data");
    const handle = newRoutes(dataDir);
    const src = path.join(tmp, "src");
    const fileA = writeRule(src, "conflict-skill", "版本甲", "# A\n\n正文甲。");
    const fileB = writeRule(path.join(tmp, "src2"), "conflict-skill", "版本乙", "# B\n\n正文乙。");
    const project = newGitProject(path.join(tmp, "proj"));

    const impA = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/pool/import",
      body: { inputPath: fileA, ecosystem: "cursor" },
    });
    assert.equal(impA.status, 200);
    const id = impA.body.entry.id;

    const conflict = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/pool/import",
      body: { inputPath: fileB, ecosystem: "cursor" },
    });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.ok, false);
    assert.equal(conflict.body.code, "SLUG_CONFLICT");
    assert.equal(conflict.body.existingId, id);

    const missingMount = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/pool/mount",
      body: { id: "sk_0000000000000000", projectRoot: project },
    });
    assert.equal(missingMount.status, 404);
    assert.equal(missingMount.body.code, "NOT_FOUND");

    const noId = await callRoute(handle, { method: "POST", url: "/api/skills/pool/mount", body: { projectRoot: project } });
    assert.equal(noId.status, 400);
    assert.equal(noId.body.code, "MISSING_ID");

    const realDir = path.join(project, ".agy", "skills", "conflict-skill");
    fs.mkdirSync(realDir, { recursive: true });
    fs.writeFileSync(path.join(realDir, "keep.txt"), "keep\n", "utf8");
    const occupied = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/pool/mount",
      body: { id, projectRoot: project },
    });
    assert.equal(occupied.status, 409);
    assert.equal(occupied.body.code, "MOUNT_TARGET_EXISTS");
    assert.equal(fs.readFileSync(path.join(realDir, "keep.txt"), "utf8"), "keep\n");

    const missingUnmount = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/pool/unmount",
      body: { id, projectRoot: path.join(tmp, "elsewhere") },
    });
    assert.equal(missingUnmount.status, 404);
    assert.equal(missingUnmount.body.code, "MOUNT_NOT_FOUND");

    const missingRemove = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/pool/remove",
      body: { id: "sk_ffffffffffffffff" },
    });
    assert.equal(missingRemove.status, 404);
    assert.equal(missingRemove.body.code, "NOT_FOUND");
  } finally {
    safeRm(tmp);
  }
});

test("非字符串 slug/ecosystem 显式 400、CONVERT_FAILED 映射 500、unmount 失败透传 removedLink", async () => {
  const tmp = mkTmp();
  const project = newGitProject(path.join(tmp, "proj"));
  const excludeFile = path.join(project, ".git", "info", "exclude");
  try {
    const dataDir = path.join(tmp, "data");
    const handle = newRoutes(dataDir);
    const file = writeRule(path.join(tmp, "src"), "type-check", "类型校验", "# Type\n\n正文。");

    for (const url of ["/api/skills/pool/convert-preview", "/api/skills/pool/import"]) {
      const badSlug = await callRoute(handle, { method: "POST", url, body: { inputPath: file, slug: 123 } });
      assert.equal(badSlug.status, 400);
      assert.equal(badSlug.body.ok, false);
      assert.equal(badSlug.body.code, "SKILL_NAME_INVALID");

      const badEco = await callRoute(handle, { method: "POST", url, body: { inputPath: file, ecosystem: ["cursor"] } });
      assert.equal(badEco.status, 400);
      assert.equal(badEco.body.ok, false);
      assert.equal(badEco.body.code, "ECOSYSTEM_UNKNOWN");
    }

    const imp = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/pool/import",
      body: { inputPath: file, ecosystem: "cursor" },
    });
    assert.equal(imp.status, 200);
    const id = imp.body.entry.id;
    const m = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/pool/mount",
      body: { id, projectRoot: project },
    });
    assert.equal(m.status, 200);

    fs.chmodSync(excludeFile, 0o444);
    const unm = await callRoute(handle, {
      method: "POST",
      url: "/api/skills/pool/unmount",
      body: { id, projectRoot: project },
    });
    assert.equal(unm.status, 500);
    assert.equal(unm.body.ok, false);
    assert.equal(unm.body.code, "EXCLUDE_REMOVE_FAILED");
    assert.equal(unm.body.removedLink, true);

    // CONVERT_FAILED 映射 500
    const mockHandle = createSkillPoolRoutes({
      pool: {
        list: () => ({ schema: SKILL_POOL_SCHEMA, entries: [] }),
        listMounts: () => ({ schema: SKILL_MOUNTS_SCHEMA, mounts: [] }),
        verify: () => ({ ok: true }),
        importFromLocal: () => ({ ok: false, code: "CONVERT_FAILED", error: "unexpected convert error" }),
        mount: () => ({ ok: false, code: "MOUNT_FAILED", error: "no" }),
        unmount: () => ({ ok: false, code: "UNMOUNT_FAILED", error: "no" }),
        remove: () => ({ ok: false, code: "REMOVE_FAILED", error: "no" }),
      },
    });
    const convFail = await callRoute(mockHandle, {
      method: "POST",
      url: "/api/skills/pool/import",
      body: { inputPath: file },
    });
    assert.equal(convFail.status, 500);
    assert.equal(convFail.body.code, "CONVERT_FAILED");
  } finally {
    try { fs.chmodSync(excludeFile, 0o666); } catch { /* ignore */ }
    safeRm(tmp);
  }
});
