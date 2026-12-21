// vendor/external-orchestrator/lib/worktree-sandbox.mjs
// Git worktree 并发隔离库（P1-3）。
// 只提供库 API，不自动改变 executor / MCP 默认执行路径。
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const MAX_SAFE_ID_LENGTH = 48;
export const DEFAULT_MAX_CONCURRENT = 2;
export const DEFAULT_TIMEOUT_MS = 2 * 60 * 60 * 1000;
const GIT_MAX_BUFFER = 64 * 1024 * 1024;

function comparablePath(p) {
  const resolved = path.resolve(String(p || ""));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function samePath(a, b) {
  return comparablePath(a) === comparablePath(b);
}

function isInside(parent, child) {
  const rel = path.relative(comparablePath(parent), comparablePath(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

export function git(cwd, args, opts = {}) {
  const { input, allowFail = false, trim = true, encoding = "utf8" } = opts;
  const hasInput = input !== undefined;
  const wantBuffer = encoding === null || encoding === "buffer";
  try {
    const out = execFileSync("git", args, {
      cwd,
      ...(wantBuffer ? {} : { encoding }),
      input: hasInput ? input : undefined,
      stdio: [hasInput ? "pipe" : "ignore", "pipe", "pipe"],
      maxBuffer: GIT_MAX_BUFFER,
      windowsHide: true,
    });
    if (wantBuffer || Buffer.isBuffer(out)) return Buffer.from(out);
    return trim ? String(out).trim() : String(out);
  } catch (err) {
    if (allowFail) return null;
    const stderr = err && err.stderr ? String(err.stderr).trim() : "";
    const e = new Error(
      `git ${args.join(" ")} failed in ${cwd}${stderr ? `: ${stderr}` : ""}`
    );
    e.code = "GIT_FAILED";
    e.stderr = stderr;
    e.status = err && typeof err.status === "number" ? err.status : undefined;
    throw e;
  }
}

export function makeSafeId(runId) {
  const raw = String(runId ?? "").trim();
  if (!raw) {
    const fallback = `run-${Date.now()}`;
    return fallback.slice(0, MAX_SAFE_ID_LENGTH);
  }
  let safe = raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, MAX_SAFE_ID_LENGTH);
  if (!safe) safe = "run";
  if (safe !== raw) {
    // 非 ASCII / 非法字符被折叠后可能撞名，追加确定性短哈希避免并发冲突。
    const suffix = `-${crypto
      .createHash("sha1")
      .update(raw)
      .digest("hex")
      .slice(0, 6)}`;
    safe = `${safe.slice(0, MAX_SAFE_ID_LENGTH - suffix.length)}${suffix}`;
  }
  return safe;
}

export function resolveWorktreeBaseDir(root, override) {
  if (override) return path.resolve(String(override));
  const fromEnv = process.env.HAGEMI_WORKTREE_ROOT;
  if (fromEnv && String(fromEnv).trim()) return path.resolve(String(fromEnv).trim());
  // 默认放仓库同级 E 盘 scratch/worktrees，不落 os.tmpdir()/C 盘。
  return path.resolve(path.join(path.dirname(path.resolve(String(root))), "scratch", "worktrees"));
}

export function listWorktrees(repoCwd) {
  const out = git(repoCwd, ["worktree", "list", "--porcelain"]);
  const entries = [];
  let cur = null;
  for (const line of out.split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      if (cur) entries.push(cur);
      cur = {
        path: path.resolve(line.slice("worktree ".length)),
        head: null,
        branch: null,
        detached: false,
        bare: false,
        prunable: false,
      };
    } else if (cur) {
      if (line.startsWith("HEAD ")) cur.head = line.slice("HEAD ".length);
      else if (line.startsWith("branch ")) {
        cur.branch = line.slice("branch ".length).replace(/^refs\/heads\//, "");
      } else if (line === "detached") cur.detached = true;
      else if (line === "bare") cur.bare = true;
      else if (line === "prunable" || line.startsWith("prunable ")) cur.prunable = true;
    }
  }
  if (cur) entries.push(cur);
  return entries;
}

function metaDirFor(baseDir) {
  return path.join(baseDir, ".meta");
}

function metaFileFor(baseDir, id) {
  return path.join(metaDirFor(baseDir), `${id}.json`);
}

function writeWorktreeMeta(baseDir, meta) {
  try {
    fs.mkdirSync(metaDirFor(baseDir), { recursive: true });
    fs.writeFileSync(metaFileFor(baseDir, meta.safeId), JSON.stringify(meta, null, 2), "utf8");
  } catch {
    // meta 仅用于超时清理，写失败不影响 worktree 创建。
  }
}

function readWorktreeMeta(baseDir, id) {
  try {
    return JSON.parse(fs.readFileSync(metaFileFor(baseDir, id), "utf8"));
  } catch {
    return null;
  }
}

function removeWorktreeMeta(baseDir, id) {
  try {
    fs.rmSync(metaFileFor(baseDir, id), { force: true });
  } catch {
    // 忽略 meta 清理失败
  }
}

function findWorktreeMeta(baseDir, wtPath, safeIdHint) {
  const candidates = [];
  if (safeIdHint) candidates.push(String(safeIdHint));
  if (wtPath) {
    const base = path.basename(path.resolve(String(wtPath)));
    if (base && !candidates.includes(base)) candidates.push(base);
  }
  for (const id of candidates) {
    const m = readWorktreeMeta(baseDir, id);
    if (m && (!wtPath || !m.wtPath || samePath(m.wtPath, wtPath))) {
      return m;
    }
  }
  if (!wtPath) return null;
  try {
    const dir = metaDirFor(baseDir);
    if (!fs.existsSync(dir)) return null;
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith(".json")) continue;
      const m = readWorktreeMeta(baseDir, name.slice(0, -5));
      if (m && m.wtPath && samePath(m.wtPath, wtPath)) return m;
    }
  } catch {
    // 忽略目录扫描异常
  }
  return null;
}

function removeWorktreeMetaEntries(baseDir, wtPath, safeIdHint) {
  if (safeIdHint) removeWorktreeMeta(baseDir, String(safeIdHint));
  if (wtPath) {
    const base = path.basename(path.resolve(String(wtPath)));
    if (base) removeWorktreeMeta(baseDir, base);
    try {
      const dir = metaDirFor(baseDir);
      if (fs.existsSync(dir)) {
        for (const name of fs.readdirSync(dir)) {
          if (!name.endsWith(".json")) continue;
          const id = name.slice(0, -5);
          const m = readWorktreeMeta(baseDir, id);
          if (m && m.wtPath && samePath(m.wtPath, wtPath)) {
            removeWorktreeMeta(baseDir, id);
          }
        }
      }
    } catch {
      // 忽略扫描异常
    }
  }
}

function resolveMaxConcurrent(value) {
  if (value === undefined || value === null || value === "") return DEFAULT_MAX_CONCURRENT;
  const n = Number(value);
  return Number.isFinite(n) ? Math.floor(n) : DEFAULT_MAX_CONCURRENT;
}

export function createWorkerWorktree(repoCwd, runId, opts = {}) {
  const root = path.resolve(git(repoCwd, ["rev-parse", "--show-toplevel"]));
  const hasExplicitSafeId = opts.safeId !== undefined && opts.safeId !== null && String(opts.safeId).trim() !== "";
  const safeId = makeSafeId(hasExplicitSafeId ? opts.safeId : runId);
  const baseDir = resolveWorktreeBaseDir(root, opts.baseDir);
  const wtPath = opts.wtPath ? path.resolve(String(opts.wtPath)) : path.join(baseDir, safeId);
  const branch = opts.branch ? String(opts.branch) : `hagemi-wt/${safeId}`;

  fs.mkdirSync(baseDir, { recursive: true });
  // 清理已不存在目录的 worktree 管理记录，避免陈旧条目占用并发名额。
  git(root, ["worktree", "prune"], { allowFail: true });

  if (fs.existsSync(wtPath)) {
    const e = new Error(`worktree path already exists: ${wtPath}`);
    e.code = "WORKTREE_EXISTS";
    throw e;
  }

  let branchExists = false;
  try {
    git(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
    branchExists = true;
  } catch {
    branchExists = false;
  }
  if (branchExists) {
    const e = new Error(`worktree branch already exists: ${branch}`);
    e.code = "BRANCH_EXISTS";
    throw e;
  }

  const maxConcurrent = resolveMaxConcurrent(
    opts.maxConcurrent !== undefined ? opts.maxConcurrent : process.env.HAGEMI_WORKTREE_MAX_CONCURRENT
  );
  if (maxConcurrent > 0) {
    const active = listWorktrees(root).filter(
      (w) => !samePath(w.path, root) && isInside(baseDir, w.path)
    );
    if (active.length >= maxConcurrent) {
      const e = new Error(
        `worktree concurrency limit reached (${active.length}/${maxConcurrent}); active: ${active
          .map((w) => w.path)
          .join(", ")}`
      );
      e.code = "WORKTREE_LIMIT";
      e.active = active;
      throw e;
    }
  }

  git(root, ["worktree", "add", "-b", branch, wtPath, "HEAD"]);

  const now = Date.now();
  const timeoutMsRaw = opts.timeoutMs !== undefined ? Number(opts.timeoutMs) : Number(process.env.HAGEMI_WORKTREE_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(timeoutMsRaw) && timeoutMsRaw > 0 ? timeoutMsRaw : DEFAULT_TIMEOUT_MS;
  const meta = {
    runId: String(runId ?? ""),
    safeId,
    root,
    wtPath,
    branch,
    baseDir,
    createdAt: now,
    expiresAt: now + timeoutMs,
  };
  writeWorktreeMeta(baseDir, meta);

  return { root, wtPath, branch, safeId, baseDir, createdAt: meta.createdAt, expiresAt: meta.expiresAt };
}

export function linkNodeModules(wtPath, sourceDir) {
  const dest = path.join(path.resolve(wtPath), "node_modules");
  const src = path.resolve(String(sourceDir || ""));
  if (!fs.existsSync(src)) {
    const e = new Error(`node_modules source not found: ${src}`);
    e.code = "NODE_MODULES_MISSING";
    throw e;
  }
  let exists = false;
  try {
    fs.lstatSync(dest);
    exists = true;
  } catch {
    exists = false;
  }
  if (exists) return { linked: false, dest, reason: "exists" };
  fs.symlinkSync(src, dest, process.platform === "win32" ? "junction" : "dir");
  return { linked: true, dest, target: src };
}

export function unlinkNodeModules(wtPath) {
  const dest = path.join(path.resolve(wtPath), "node_modules");
  let st;
  try {
    st = fs.lstatSync(dest);
  } catch {
    return { unlinked: false, dest, reason: "missing" };
  }
  if (!st.isSymbolicLink()) return { unlinked: false, dest, reason: "not-a-link" };
  try {
    fs.unlinkSync(dest);
  } catch (err) {
    if (process.platform === "win32") {
      fs.rmdirSync(dest);
    } else {
      throw err;
    }
  }
  return { unlinked: true, dest };
}

function isIgnoredByGit(cwd, relPath) {
  try {
    execFileSync("git", ["check-ignore", "-q", "--", relPath], {
      cwd,
      stdio: "ignore",
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}

export function collectWorktreePatch(wtPath) {
  const cwd = path.resolve(String(wtPath));
  // 显式排除顶层 node_modules：万一主仓未把 node_modules 写入 .gitignore，
  // 也不能把挂载的 junction 或依赖目录标成新增文件写进 patch/status。
  // 注意：node_modules 已被 .gitignore 忽略时，git add 不能再带 exclude pathspec，
  // 否则 git 会把被忽略的路径当成显式 pathspec 报错退出（实测 Git for Windows）。
  const excludeNodeModules = ":(exclude)node_modules";
  const nodeModulesIgnored = isIgnoredByGit(cwd, "node_modules");
  git(cwd, nodeModulesIgnored ? ["add", "-N", "--", "."] : ["add", "-N", "--", ".", excludeNodeModules]);
  const status = git(cwd, ["status", "--short", "--", ".", excludeNodeModules]);
  const patchBuffer = git(cwd, ["diff", "--binary", "HEAD", "--", ".", excludeNodeModules], {
    trim: false,
    encoding: "buffer",
  });
  const patch = patchBuffer.toString("utf8");
  return { status, patch, patchBuffer, hasChanges: Boolean(status) };
}

function listPatchTouchedPaths(cwd, patchInput) {
  const out = execFileSync("git", ["apply", "--numstat", "-z", "-"], {
    cwd,
    input: patchInput,
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: GIT_MAX_BUFFER,
    windowsHide: true,
  }).toString("utf8");
  const tokens = out.split("\0");
  const rels = [];
  const seen = new Set();
  const pushRel = (p) => {
    const clean = String(p || "").trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      rels.push(clean);
    }
  };
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!tok) continue;
    const parts = tok.split("\t");
    if (parts.length >= 3) {
      const p = parts.slice(2).join("\t");
      if (p) {
        pushRel(p);
      } else {
        pushRel(tokens[i + 1]);
        pushRel(tokens[i + 2]);
        i += 2;
      }
    }
  }
  return rels;
}

function sandboxCheckThreeWay(cwd, patchInput) {
  const gitDir = path.resolve(cwd, git(cwd, ["rev-parse", "--git-dir"]));
  const indexRel = git(cwd, ["rev-parse", "--git-path", "index"]);
  const indexPath = path.resolve(cwd, indexRel);
  const rels = listPatchTouchedPaths(cwd, patchInput);
  const tmpBase = path.dirname(gitDir);
  const tmp = fs.mkdtempSync(path.join(tmpBase, ".hg-apply-chk-"));
  try {
    const tmpIndex = path.join(tmp, "index");
    const tmpTree = path.join(tmp, "tree");
    fs.mkdirSync(tmpTree, { recursive: true });
    if (fs.existsSync(indexPath)) {
      fs.copyFileSync(indexPath, tmpIndex);
    }
    for (const rel of rels) {
      const src = path.join(cwd, rel);
      const dst = path.join(tmpTree, rel);
      if (fs.existsSync(src)) {
        const st = fs.lstatSync(src);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        if (st.isDirectory()) {
          fs.mkdirSync(dst, { recursive: true });
        } else if (st.isFile()) {
          fs.copyFileSync(src, dst);
        }
      }
    }
    const env = { ...process.env, GIT_DIR: gitDir, GIT_WORK_TREE: tmpTree, GIT_INDEX_FILE: tmpIndex };
    if (rels.length > 0) {
      try {
        execFileSync("git", ["update-index", "--refresh", "-q", "--", ...rels], {
          cwd: tmpTree,
          env,
          stdio: "ignore",
          windowsHide: true,
        });
      } catch {
        // 刷新 stat cache 允许非零退出（例如工作区原本有改动）
      }
    }
    execFileSync("git", ["apply", "--3way", "--whitespace=nowarn", "-"], {
      cwd: tmpTree,
      env,
      input: patchInput,
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: GIT_MAX_BUFFER,
      windowsHide: true,
    });
  } finally {
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch {
      // 忽略临时目录清理异常
    }
  }
}

export function applyWorktreePatch(repoCwd, patch, opts = {}) {
  const isBuf = Buffer.isBuffer(patch);
  const rawInput = isBuf ? patch : String(patch ?? "");
  const isEmpty = isBuf ? rawInput.toString("utf8").trim() === "" : !rawInput.trim();
  if (isEmpty) return { applied: false, reason: "empty-patch" };
  const cwd = path.resolve(String(repoCwd));
  const threeWay = opts.threeWay !== false;
  const runApply = (args) =>
    execFileSync("git", args, {
      cwd,
      input: rawInput,
      stdio: ["pipe", "pipe", "pipe"],
      maxBuffer: GIT_MAX_BUFFER,
      windowsHide: true,
    });

  let checkErr = null;
  try {
    // 1. 先做只读 --check：可直接干净应用时绝不触碰 --3way，避免产生冲突标记。
    runApply(["apply", "--check", "--whitespace=nowarn", "-"]);
    runApply(["apply", "--whitespace=nowarn", "-"]);
    return { applied: true, threeWay: false };
  } catch (err) {
    checkErr = err;
  }

  let threeWayErr = null;
  if (threeWay) {
    try {
      // 2. --check --3way 在冲突时会返回 0，因此用临时 index+worktree 沙箱预检；
      // 仅当 3-way 无冲突时才真正落盘到主仓。
      sandboxCheckThreeWay(cwd, rawInput);
      runApply(["apply", "--3way", "--whitespace=nowarn", "-"]);
      return { applied: true, threeWay: true };
    } catch (err) {
      threeWayErr = err;
    }
  }

  const finalErr = threeWayErr || checkErr;
  const stderr = (finalErr && finalErr.stderr) || (checkErr && checkErr.stderr) || "";
  const msg = Buffer.isBuffer(stderr) ? stderr.toString("utf8") : String(stderr);
  const e = new Error(`git apply failed: ${msg.trim() || finalErr?.message || "unknown error"}`);
  e.code = "PATCH_APPLY_FAILED";
  e.stderr = msg;
  e.status = finalErr && typeof finalErr.status === "number" ? finalErr.status : undefined;
  throw e;
}

export function removeWorkerWorktree(repoCwd, wtPath, branch, opts = {}) {
  const root = path.resolve(String(repoCwd));
  const target = path.resolve(String(wtPath));
  const { force = false, deleteBranch = true } = opts;
  const baseDir = opts.baseDir ? path.resolve(String(opts.baseDir)) : path.dirname(target);

  if (samePath(root, target)) {
    const e = new Error(`refusing to remove the main worktree: ${target}`);
    e.code = "INVALID_WORKTREE_PATH";
    throw e;
  }

  let removed = false;
  let dirtyStatus = "";
  const exists = fs.existsSync(target);

  try {
    if (exists) {
      // 与 collectWorktreePatch 保持一致：node_modules 依赖目录不参与 dirty 判定，
      // 否则未忽略 node_modules 的仓库在挂载 junction 后会被误判为 dirty。
      dirtyStatus = git(target, [
        "status",
        "--porcelain",
        "--untracked-files=all",
        "--",
        ".",
        ":(exclude)node_modules",
      ]);
      if (dirtyStatus && !force) {
        const e = new Error(
          `worktree has uncommitted changes (${dirtyStatus.split(/\r?\n/).length} entries); ` +
            `refusing to remove without force: ${target}`
        );
        e.code = "WORKTREE_DIRTY";
        e.status = dirtyStatus;
        throw e;
      }
      // junction 仅解除链接，避免递归删除误伤主仓 node_modules。
      try {
        unlinkNodeModules(target);
      } catch {
        // 非链接或解除失败时继续走 git worktree remove 自身逻辑。
      }
      git(root, ["worktree", "remove", ...(force ? ["--force"] : []), target]);
      removed = true;
    } else {
      git(root, ["worktree", "prune"], { allowFail: true });
    }
  } catch (err) {
    git(root, ["worktree", "prune"], { allowFail: true });
    throw err;
  }

  let branchDeleted = false;
  if (deleteBranch && branch) {
    try {
      git(root, ["branch", "-D", String(branch)]);
      branchDeleted = true;
    } catch {
      branchDeleted = false;
    }
  }
  git(root, ["worktree", "prune"], { allowFail: true });
  removeWorktreeMetaEntries(baseDir, target, opts.safeId);

  return {
    removed,
    branchDeleted,
    dirty: Boolean(dirtyStatus),
    wtPath: target,
    branch: branch || null,
  };
}

export function cleanupTimedOutWorktrees(repoCwd, opts = {}) {
  const root = path.resolve(String(repoCwd));
  const baseDir = resolveWorktreeBaseDir(root, opts.baseDir);
  const hasExplicitMaxAge = opts.maxAgeMs !== undefined;
  const maxAgeMsRaw = hasExplicitMaxAge ? Number(opts.maxAgeMs) : Number(process.env.HAGEMI_WORKTREE_TIMEOUT_MS);
  const maxAgeMs = Number.isFinite(maxAgeMsRaw) && maxAgeMsRaw >= 0 ? maxAgeMsRaw : DEFAULT_TIMEOUT_MS;
  const now = opts.now !== undefined ? Number(opts.now) : Date.now();
  const force = Boolean(opts.force);
  const deleteBranch = opts.deleteBranch !== false;

  const results = [];
  const entries = listWorktrees(root).filter(
    (w) => !samePath(w.path, root) && isInside(baseDir, w.path)
  );
  for (const w of entries) {
    const meta = findWorktreeMeta(baseDir, w.path);
    let createdAt = meta && Number.isFinite(Number(meta.createdAt)) ? Number(meta.createdAt) : null;
    if (createdAt === null) {
      try {
        createdAt = fs.statSync(w.path).mtimeMs;
      } catch {
        createdAt = null;
      }
    }
    const ageMs = createdAt === null ? null : now - createdAt;
    const expiresAt = meta && Number.isFinite(Number(meta.expiresAt)) ? Number(meta.expiresAt) : null;
    if (!hasExplicitMaxAge && expiresAt !== null) {
      if (now < expiresAt) continue;
    } else if (ageMs !== null && ageMs < maxAgeMs) {
      continue;
    }
    try {
      const res = removeWorkerWorktree(root, w.path, w.branch, {
        force,
        deleteBranch,
        baseDir,
        safeId: meta?.safeId,
      });
      results.push({ ok: true, ageMs, ...res });
    } catch (err) {
      results.push({
        ok: false,
        ageMs,
        wtPath: w.path,
        branch: w.branch,
        code: err && err.code,
        error: err && err.message ? err.message : String(err),
      });
    }
  }
  return results;
}

export function mapPathToWorktree(root, wtPath, targetPath) {
  const repoRoot = path.resolve(String(root));
  const wtRoot = path.resolve(String(wtPath));
  const raw = String(targetPath ?? "");
  if (!raw.trim()) {
    const e = new Error("targetPath is required");
    e.code = "INVALID_PATH";
    throw e;
  }
  if (path.isAbsolute(raw)) {
    if (samePath(raw, repoRoot)) return wtRoot;
    if (isInside(repoRoot, raw)) return path.join(wtRoot, path.relative(repoRoot, raw));
    const e = new Error(`path is outside repo and cannot be mapped to worktree: ${raw}`);
    e.code = "PATH_OUTSIDE_REPO";
    throw e;
  }
  const mapped = path.resolve(wtRoot, raw);
  if (!isInside(wtRoot, mapped)) {
    const e = new Error(`relative path escapes worktree: ${raw}`);
    e.code = "PATH_ESCAPES_WORKTREE";
    throw e;
  }
  return mapped;
}

export function mapPathsToWorktree(root, wtPath, paths) {
  if (!Array.isArray(paths)) return [];
  return paths.map((p) => mapPathToWorktree(root, wtPath, p));
}
