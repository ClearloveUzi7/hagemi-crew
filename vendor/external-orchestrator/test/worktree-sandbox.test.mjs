import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  MAX_SAFE_ID_LENGTH,
  git,
  makeSafeId,
  createWorkerWorktree,
  collectWorktreePatch,
  applyWorktreePatch,
  removeWorkerWorktree,
  cleanupTimedOutWorktrees,
  linkNodeModules,
  unlinkNodeModules,
  mapPathToWorktree,
  mapPathsToWorktree,
  resolveWorktreeBaseDir,
} from "../lib/worktree-sandbox.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const TEST_BASE = process.env.HAGEMI_TEST_TMP || path.join(REPO_ROOT, "scratch");

function makeTempRepo(opts = {}) {
  fs.mkdirSync(TEST_BASE, { recursive: true });
  const tmpRoot = fs.mkdtempSync(path.join(TEST_BASE, "hg-wt-"));
  const repo = path.join(tmpRoot, "repo");
  fs.mkdirSync(repo, { recursive: true });
  git(repo, ["init"]);
  git(repo, ["config", "user.name", "Hagemi Test"]);
  git(repo, ["config", "user.email", "hagemi-test@example.com"]);
  git(repo, ["config", "commit.gpgsign", "false"]);
  git(repo, ["config", "core.autocrlf", "false"]);
  fs.writeFileSync(path.join(repo, "README.md"), "hello\n", "utf8");
  if (opts.ignoreNodeModules !== false) {
    fs.writeFileSync(path.join(repo, ".gitignore"), "node_modules/\n", "utf8");
  }
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-m", "init"]);
  return { tmpRoot, repo };
}

function cleanupTmp(tmpRoot) {
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  } catch {
    // Windows 偶发句柄未释放时尽力而为，目录位于 gitignored scratch。
  }
}

function branchList(repo) {
  return git(repo, ["branch", "--list"]);
}

test("worktree-sandbox: create, edit, collect patch, apply to main tree, clean remove", () => {
  const { tmpRoot, repo } = makeTempRepo();
  const baseDir = path.join(tmpRoot, "worktrees");
  try {
    const wt = createWorkerWorktree(repo, "task-1", { baseDir });
    assert.equal(wt.root, path.resolve(repo));
    assert.equal(wt.safeId, "task-1");
    assert.equal(wt.branch, "hagemi-wt/task-1");
    assert.ok(fs.existsSync(wt.wtPath));

    fs.writeFileSync(path.join(wt.wtPath, "README.md"), "changed in worktree\n", "utf8");
    fs.writeFileSync(path.join(wt.wtPath, "new-file.txt"), "brand new\n", "utf8");

    const { status, patch, hasChanges } = collectWorktreePatch(wt.wtPath);
    assert.equal(hasChanges, true);
    assert.match(status, /README\.md/);
    assert.match(status, /new-file\.txt/);
    assert.match(patch, /changed in worktree/);
    assert.match(patch, /brand new/);

    // 主树在 patch 应用前不受影响
    assert.equal(fs.readFileSync(path.join(repo, "README.md"), "utf8"), "hello\n");
    assert.equal(fs.existsSync(path.join(repo, "new-file.txt")), false);

    const applied = applyWorktreePatch(repo, patch);
    assert.equal(applied.applied, true);
    assert.equal(fs.readFileSync(path.join(repo, "README.md"), "utf8"), "changed in worktree\n");
    assert.equal(fs.readFileSync(path.join(repo, "new-file.txt"), "utf8"), "brand new\n");

    // 清理 worktree 内的改动后，非 force 删除应成功并删除分支
    git(wt.wtPath, ["reset", "--hard", "HEAD"]);
    git(wt.wtPath, ["clean", "-fd"]);
    const removed = removeWorkerWorktree(wt.root, wt.wtPath, wt.branch, { baseDir });
    assert.equal(removed.removed, true);
    assert.equal(removed.branchDeleted, true);
    assert.equal(fs.existsSync(wt.wtPath), false);
    assert.equal(branchList(repo).includes(wt.branch), false);
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("worktree-sandbox: dirty worktree is preserved when force=false and removed with force=true", () => {
  const { tmpRoot, repo } = makeTempRepo();
  const baseDir = path.join(tmpRoot, "worktrees");
  try {
    const wt = createWorkerWorktree(repo, "dirty-task", { baseDir });
    fs.writeFileSync(path.join(wt.wtPath, "untracked.txt"), "keep me\n", "utf8");
    fs.writeFileSync(path.join(wt.wtPath, "README.md"), "dirty edit\n", "utf8");

    assert.throws(
      () => removeWorkerWorktree(wt.root, wt.wtPath, wt.branch, { force: false, baseDir }),
      (err) => err && err.code === "WORKTREE_DIRTY"
    );
    assert.ok(fs.existsSync(wt.wtPath));
    assert.equal(fs.readFileSync(path.join(wt.wtPath, "untracked.txt"), "utf8"), "keep me\n");
    assert.equal(fs.readFileSync(path.join(wt.wtPath, "README.md"), "utf8"), "dirty edit\n");
    assert.equal(branchList(repo).includes(wt.branch), true);

    const forced = removeWorkerWorktree(wt.root, wt.wtPath, wt.branch, { force: true, baseDir });
    assert.equal(forced.removed, true);
    assert.equal(forced.dirty, true);
    assert.equal(fs.existsSync(wt.wtPath), false);
    assert.equal(branchList(repo).includes(wt.branch), false);
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("worktree-sandbox: safeId length/charset filtering and non-ASCII distinctness", () => {
  const { tmpRoot, repo } = makeTempRepo();
  const baseDir = path.join(tmpRoot, "worktrees");
  try {
    const messy = makeSafeId("任务/一 中文?*");
    assert.match(messy, /^[a-zA-Z0-9_-]+$/);
    assert.ok(messy.length <= MAX_SAFE_ID_LENGTH);

    const longId = makeSafeId("a".repeat(120));
    assert.equal(longId.length, MAX_SAFE_ID_LENGTH);
    assert.match(longId, /^[a-zA-Z0-9_-]+$/);

    const emptyId = makeSafeId("");
    assert.ok(emptyId.length > 0 && emptyId.length <= MAX_SAFE_ID_LENGTH);
    assert.match(emptyId, /^[a-zA-Z0-9_-]+$/);

    assert.notEqual(makeSafeId("任务一"), makeSafeId("任务二"));

    const wt = createWorkerWorktree(repo, `任务/一 ${"x".repeat(90)}`, { baseDir });
    assert.ok(wt.safeId.length <= MAX_SAFE_ID_LENGTH);
    assert.match(wt.safeId, /^[a-zA-Z0-9_-]+$/);
    assert.ok(fs.existsSync(wt.wtPath));
    assert.equal(wt.branch, `hagemi-wt/${wt.safeId}`);
    removeWorkerWorktree(wt.root, wt.wtPath, wt.branch, { force: true, baseDir });
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("worktree-sandbox: two concurrent worktrees stay isolated and concurrency limit is enforced", () => {
  const { tmpRoot, repo } = makeTempRepo();
  const baseDir = path.join(tmpRoot, "worktrees");
  try {
    const wt1 = createWorkerWorktree(repo, "worker-1", { baseDir, maxConcurrent: 2 });
    const wt2 = createWorkerWorktree(repo, "worker-2", { baseDir, maxConcurrent: 2 });
    assert.notEqual(wt1.wtPath, wt2.wtPath);

    fs.writeFileSync(path.join(wt1.wtPath, "README.md"), "worker one\n", "utf8");
    fs.writeFileSync(path.join(wt1.wtPath, "only-one.txt"), "one\n", "utf8");
    fs.writeFileSync(path.join(wt2.wtPath, "README.md"), "worker two\n", "utf8");
    fs.writeFileSync(path.join(wt2.wtPath, "only-two.txt"), "two\n", "utf8");

    const p1 = collectWorktreePatch(wt1.wtPath);
    const p2 = collectWorktreePatch(wt2.wtPath);
    assert.match(p1.patch, /worker one/);
    assert.match(p1.patch, /only-one/);
    assert.doesNotMatch(p1.patch, /worker two/);
    assert.doesNotMatch(p1.patch, /only-two/);
    assert.match(p2.patch, /worker two/);
    assert.match(p2.patch, /only-two/);
    assert.doesNotMatch(p2.patch, /worker one/);

    assert.equal(fs.readFileSync(path.join(repo, "README.md"), "utf8"), "hello\n");
    assert.equal(fs.existsSync(path.join(repo, "only-one.txt")), false);
    assert.equal(fs.existsSync(path.join(repo, "only-two.txt")), false);

    assert.throws(
      () => createWorkerWorktree(repo, "worker-3", { baseDir, maxConcurrent: 2 }),
      (err) => err && err.code === "WORKTREE_LIMIT"
    );

    removeWorkerWorktree(wt1.root, wt1.wtPath, wt1.branch, { force: true, baseDir });
    const wt3 = createWorkerWorktree(repo, "worker-3", { baseDir, maxConcurrent: 2 });
    assert.ok(fs.existsSync(wt3.wtPath));
    removeWorkerWorktree(wt2.root, wt2.wtPath, wt2.branch, { force: true, baseDir });
    removeWorkerWorktree(wt3.root, wt3.wtPath, wt3.branch, { force: true, baseDir });
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("worktree-sandbox: node_modules junction is excluded even without gitignore, never pollutes status, and unlinks safely", () => {
  const { tmpRoot, repo } = makeTempRepo({ ignoreNodeModules: false });
  const baseDir = path.join(tmpRoot, "worktrees");
  try {
    fs.mkdirSync(path.join(repo, "node_modules", "pkg"), { recursive: true });
    fs.writeFileSync(path.join(repo, "node_modules", "pkg", "index.txt"), "dep\n", "utf8");

    const wt = createWorkerWorktree(repo, "link-task", { baseDir });
    const linked = linkNodeModules(wt.wtPath, path.join(repo, "node_modules"));
    assert.equal(linked.linked, true);
    assert.equal(fs.readFileSync(path.join(wt.wtPath, "node_modules", "pkg", "index.txt"), "utf8"), "dep\n");
    assert.equal(linkNodeModules(wt.wtPath, path.join(repo, "node_modules")).linked, false);

    // 仓库未忽略 node_modules 时，pathspec 排除也必须让它不进入 status/patch。
    const collected = collectWorktreePatch(wt.wtPath);
    assert.equal(collected.hasChanges, false);
    assert.doesNotMatch(collected.status, /node_modules/);
    assert.equal(collected.patch.includes("node_modules"), false);

    const unlinked = unlinkNodeModules(wt.wtPath);
    assert.equal(unlinked.unlinked, true);
    assert.equal(fs.existsSync(path.join(wt.wtPath, "node_modules")), false);
    assert.equal(fs.readFileSync(path.join(repo, "node_modules", "pkg", "index.txt"), "utf8"), "dep\n");

    // 重新挂载 junction 后直接非 force 删除：dirty 判定忽略 node_modules，删除前自动解链，主仓依赖不受损。
    assert.equal(linkNodeModules(wt.wtPath, path.join(repo, "node_modules")).linked, true);
    const removed = removeWorkerWorktree(wt.root, wt.wtPath, wt.branch, { baseDir });
    assert.equal(removed.dirty, false);
    assert.equal(removed.removed, true);
    assert.equal(fs.existsSync(wt.wtPath), false);
    assert.equal(fs.readFileSync(path.join(repo, "node_modules", "pkg", "index.txt"), "utf8"), "dep\n");
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("worktree-sandbox: ignored node_modules junction never breaks patch collection and real changes still apply", () => {
  const { tmpRoot, repo } = makeTempRepo();
  const baseDir = path.join(tmpRoot, "worktrees");
  try {
    fs.mkdirSync(path.join(repo, "node_modules", "pkg"), { recursive: true });
    fs.writeFileSync(path.join(repo, "node_modules", "pkg", "index.txt"), "dep\n", "utf8");

    const wt = createWorkerWorktree(repo, "ignored-nm-task", { baseDir });
    assert.equal(linkNodeModules(wt.wtPath, path.join(repo, "node_modules")).linked, true);

    // 仅挂 junction、无真实改动：不能因 .gitignore 命中 node_modules 而让 git add 报错退出。
    const clean = collectWorktreePatch(wt.wtPath);
    assert.equal(clean.hasChanges, false);

    // 有真实改动时只收集真实文件，node_modules junction 不进入 status/patch。
    fs.writeFileSync(path.join(wt.wtPath, "README.md"), "changed\n", "utf8");
    fs.writeFileSync(path.join(wt.wtPath, "new.txt"), "new\n", "utf8");
    const collected = collectWorktreePatch(wt.wtPath);
    assert.equal(collected.hasChanges, true);
    assert.match(collected.status, /README\.md/);
    assert.match(collected.status, /new\.txt/);
    assert.doesNotMatch(collected.status, /node_modules/);
    assert.equal(collected.patch.includes("node_modules"), false);

    const applied = applyWorktreePatch(repo, collected.patch);
    assert.equal(applied.applied, true);
    assert.equal(fs.readFileSync(path.join(repo, "new.txt"), "utf8"), "new\n");

    const removed = removeWorkerWorktree(wt.root, wt.wtPath, wt.branch, { force: true, baseDir });
    assert.equal(removed.removed, true);
    assert.equal(fs.readFileSync(path.join(repo, "node_modules", "pkg", "index.txt"), "utf8"), "dep\n");
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("worktree-sandbox: path mapping stays inside worktree and rejects outside/escaping paths", () => {
  const { tmpRoot, repo } = makeTempRepo();
  const baseDir = path.join(tmpRoot, "worktrees");
  try {
    const wt = createWorkerWorktree(repo, "map-task", { baseDir });
    assert.equal(
      mapPathToWorktree(wt.root, wt.wtPath, path.join(repo, "src", "a.js")),
      path.join(wt.wtPath, "src", "a.js")
    );
    assert.equal(
      mapPathToWorktree(wt.root, wt.wtPath, "src\\a.js"),
      path.resolve(wt.wtPath, "src\\a.js")
    );
    assert.equal(mapPathToWorktree(wt.root, wt.wtPath, repo), path.resolve(wt.wtPath));
    assert.deepEqual(mapPathsToWorktree(wt.root, wt.wtPath, ["src/a.js", path.join(repo, "b.js")]), [
      path.resolve(wt.wtPath, "src/a.js"),
      path.join(wt.wtPath, "b.js"),
    ]);
    assert.throws(
      () => mapPathToWorktree(wt.root, wt.wtPath, path.join(tmpRoot, "outside.txt")),
      (err) => err && err.code === "PATH_OUTSIDE_REPO"
    );
    assert.throws(
      () => mapPathToWorktree(wt.root, wt.wtPath, "../escape.txt"),
      (err) => err && err.code === "PATH_ESCAPES_WORKTREE"
    );
    removeWorkerWorktree(wt.root, wt.wtPath, wt.branch, { force: true, baseDir });
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("worktree-sandbox: default root is repo-sibling scratch/worktrees and timed-out cleanup removes stale worktrees", () => {
  const { tmpRoot, repo } = makeTempRepo();
  const prevEnv = process.env.HAGEMI_WORKTREE_ROOT;
  delete process.env.HAGEMI_WORKTREE_ROOT;
  try {
    assert.equal(
      resolveWorktreeBaseDir(repo),
      path.resolve(path.join(path.dirname(repo), "scratch", "worktrees"))
    );

    const wt = createWorkerWorktree(repo, "default-root-task");
    const expectedBase = path.resolve(path.join(path.dirname(repo), "scratch", "worktrees"));
    assert.equal(wt.baseDir, expectedBase);
    assert.equal(path.dirname(wt.wtPath), expectedBase);
    assert.ok(fs.existsSync(wt.wtPath));

    const cleaned = cleanupTimedOutWorktrees(repo, {
      baseDir: expectedBase,
      maxAgeMs: 0,
      now: Date.now() + 1000,
      force: false,
    });
    const hit = cleaned.find((r) => r.wtPath === path.resolve(wt.wtPath));
    assert.ok(hit, "timed-out worktree should be processed");
    assert.equal(hit.ok, true);
    assert.equal(hit.removed, true);
    assert.equal(fs.existsSync(wt.wtPath), false);
    assert.equal(branchList(repo).includes(wt.branch), false);
  } finally {
    if (prevEnv === undefined) delete process.env.HAGEMI_WORKTREE_ROOT;
    else process.env.HAGEMI_WORKTREE_ROOT = prevEnv;
    cleanupTmp(tmpRoot);
  }
});

test("worktree-sandbox: 3-way conflict fails cleanly without dirtying main repo or index", () => {
  const { tmpRoot, repo } = makeTempRepo();
  const baseDir = path.join(tmpRoot, "worktrees");
  try {
    fs.writeFileSync(path.join(repo, "shared.txt"), "L1\nL2\nL3\nL4\nL5\n", "utf8");
    fs.writeFileSync(path.join(repo, "clean.txt"), "base\n", "utf8");
    git(repo, ["add", "-A"]);
    git(repo, ["commit", "-m", "add shared"]);

    const wt = createWorkerWorktree(repo, "conflict-task", { baseDir });
    fs.writeFileSync(path.join(wt.wtPath, "shared.txt"), "L1\nL2\nL3\nL4\nL5-wt\n", "utf8");
    fs.writeFileSync(path.join(wt.wtPath, "clean.txt"), "wt-clean\n", "utf8");
    const collected = collectWorktreePatch(wt.wtPath);
    assert.equal(collected.hasChanges, true);

    // 主仓同一行也被修改提交，制造 3-way 文本冲突
    fs.writeFileSync(path.join(repo, "shared.txt"), "L1\nL2\nL3\nL4\nL5-main\n", "utf8");
    git(repo, ["add", "-A"]);
    git(repo, ["commit", "-m", "main conflict edit"]);

    assert.throws(
      () => applyWorktreePatch(repo, collected.patchBuffer || collected.patch),
      (err) => err && err.code === "PATCH_APPLY_FAILED"
    );
    // 主仓工作区和索引必须完全干净，不含冲突标记或部分落盘文件
    assert.equal(git(repo, ["status", "--porcelain"]), "");
    assert.equal(fs.readFileSync(path.join(repo, "shared.txt"), "utf8"), "L1\nL2\nL3\nL4\nL5-main\n");
    assert.equal(fs.readFileSync(path.join(repo, "clean.txt"), "utf8"), "base\n");

    // 同一文件上下文重叠但行不冲突的修改：普通 --check 失败，仍可通过 3-way 安全合并成功
    const wtOk = createWorkerWorktree(repo, "threeway-ok", { baseDir });
    fs.writeFileSync(path.join(wtOk.wtPath, "shared.txt"), "L1-wt\nL2\nL3\nL4\nL5-main\n", "utf8");
    const pOk = collectWorktreePatch(wtOk.wtPath);
    fs.writeFileSync(path.join(repo, "shared.txt"), "L1\nL2\nL3\nL4-main\nL5-main\n", "utf8");
    git(repo, ["add", "-A"]);
    git(repo, ["commit", "-m", "main disjoint edit within context"]);
    const appliedOk = applyWorktreePatch(repo, pOk.patchBuffer || pOk.patch);
    assert.equal(appliedOk.applied, true);
    assert.equal(appliedOk.threeWay, true);
    assert.equal(fs.readFileSync(path.join(repo, "shared.txt"), "utf8"), "L1-wt\nL2\nL3\nL4-main\nL5-main\n");

    removeWorkerWorktree(wt.root, wt.wtPath, wt.branch, { force: true, baseDir });
    removeWorkerWorktree(wtOk.root, wtOk.wtPath, wtOk.branch, { force: true, baseDir });
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("worktree-sandbox: non-UTF8 text patch round-trips byte-for-byte via patchBuffer", () => {
  const { tmpRoot, repo } = makeTempRepo();
  const baseDir = path.join(tmpRoot, "worktrees");
  try {
    // 构造含 GBK/Latin-1 高字节且无 NUL 的文本文件（git diff 走文本 diff 而非 binary base85）
    const origBytes = Buffer.from([0x68, 0x65, 0x61, 0x64, 0x0a, 0xb0, 0xa1, 0x0a, 0x74, 0x61, 0x69, 0x6c, 0x0a]);
    const nextBytes = Buffer.from([0x68, 0x65, 0x61, 0x64, 0x0a, 0xb0, 0xa1, 0x0a, 0xc4, 0xe3, 0xba, 0xc3, 0x0a, 0x74, 0x61, 0x69, 0x6c, 0x0a]);
    fs.writeFileSync(path.join(repo, "gbk.txt"), origBytes);
    git(repo, ["add", "-A"]);
    git(repo, ["commit", "-m", "add non-utf8"]);

    const wt = createWorkerWorktree(repo, "nonutf8-task", { baseDir });
    fs.writeFileSync(path.join(wt.wtPath, "gbk.txt"), nextBytes);
    const collected = collectWorktreePatch(wt.wtPath);
    assert.equal(collected.hasChanges, true);
    assert.ok(Buffer.isBuffer(collected.patchBuffer));

    const applied = applyWorktreePatch(repo, collected.patchBuffer);
    assert.equal(applied.applied, true);
    assert.equal(Buffer.compare(fs.readFileSync(path.join(repo, "gbk.txt")), nextBytes), 0);

    removeWorkerWorktree(wt.root, wt.wtPath, wt.branch, { force: true, baseDir });
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("worktree-sandbox: cleanupTimedOutWorktrees honors meta.expiresAt and cleans custom wtPath meta", () => {
  const { tmpRoot, repo } = makeTempRepo();
  const baseDir = path.join(tmpRoot, "worktrees");
  try {
    const customWtPath = path.join(baseDir, "custom-dir-name");
    const wt = createWorkerWorktree(repo, "meta-key-task", {
      baseDir,
      wtPath: customWtPath,
      timeoutMs: 200,
    });
    const metaFile = path.join(baseDir, ".meta", `${wt.safeId}.json`);
    assert.equal(fs.existsSync(metaFile), true);

    // 未到 expiresAt 时不应被清理
    const early = cleanupTimedOutWorktrees(repo, { baseDir, now: wt.createdAt + 50 });
    assert.equal(early.length, 0);
    assert.equal(fs.existsSync(customWtPath), true);

    // 超过 expiresAt 后应清理 worktree 及其 safeId meta 文件
    const expired = cleanupTimedOutWorktrees(repo, { baseDir, now: wt.expiresAt + 10 });
    assert.equal(expired.length, 1);
    assert.equal(expired[0].ok, true);
    assert.equal(expired[0].removed, true);
    assert.equal(fs.existsSync(customWtPath), false);
    assert.equal(fs.existsSync(metaFile), false);
  } finally {
    cleanupTmp(tmpRoot);
  }
});
