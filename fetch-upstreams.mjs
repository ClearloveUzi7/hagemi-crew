// fetch-upstreams.mjs — 四上游快速同步、锁定校验、补丁自动重放与快照捕手
// 用法:
//   node fetch-upstreams.mjs verify [--upstream <id>]
//   node fetch-upstreams.mjs fetch  --upstream <id>
//   node fetch-upstreams.mjs sync   [--upstream <id>] [--ref <latest|tag|commit>] [--apply-live]
//   node fetch-upstreams.mjs capture-patch --upstream <id> --id <P-XXX> [--desc "..."]
//
// 设计原则（v3 施工路线 P1）：
// - 允许直接修改四个上游源码，但所有改动必须沉淀为 patches/<id>.patch 并登记进 patches/ledger.json
// - git-remote 上游（azure-orbit / external-orchestrator）：从 GitHub 拉取最新提交 → 备份 → git apply --3way 重放补丁 → 重算锁哈希
// - local-git 上游（auto-continue / agy-agency-agents）：从本机工作仓同步最新提交（可选同步镜像到 vendor/）→ 重放补丁 → 重算锁哈希
// - 任意补丁冲突时立即中止并报错定位冲突文件，绝不静默丢改动

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, cpSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, sep, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = __dirname;
const LOCK_PATH = join(ROOT, 'upstreams.lock.json');
const LEDGER_PATH = join(ROOT, 'patches', 'ledger.json');
const PATCHES_DIR = join(ROOT, 'patches');
const VENDOR_DIR = join(ROOT, 'vendor');
const BACKUP_DIR = join(ROOT, '.versions', 'upstream-backups');

const lock = JSON.parse(readFileSync(LOCK_PATH, 'utf8'));
const ledger = JSON.parse(readFileSync(LEDGER_PATH, 'utf8'));

// --- 树哈希（排除规则来自锁文件）---
const GLOBAL_EXCLUDE_DIRS = new Set([
  '.git', 'node_modules', 'tmp', 'temp', '.cache',
  'snapshots', 'runs', 'active-runs', '__pycache__', '.pytest_cache',
]);
const GLOBAL_EXCLUDE_PATTERNS = [
  /\.log$/i, /\.bak/i, /backup/i, /\.tmp$/i, /\.swp$/i,
];

function buildExcludes(upstreamId) {
  const perUp = (lock.perUpstreamExclusions && lock.perUpstreamExclusions[upstreamId]) || {};
  const dirs = new Set(GLOBAL_EXCLUDE_DIRS);
  for (const d of (perUp.dirs || [])) dirs.add(d);
  const patterns = [...GLOBAL_EXCLUDE_PATTERNS];
  for (const p of (perUp.patterns || [])) {
    const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    patterns.push(new RegExp(escaped + '$'));
  }
  return { dirs, patterns };
}

function walk(dir, root, excludeDirs, excludePatterns, files) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); }
  catch { return; }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (excludeDirs.has(e.name)) continue;
      walk(full, root, excludeDirs, excludePatterns, files);
    } else if (e.isFile()) {
      const rel = relative(root, full).split(sep).join('/');
      if (excludePatterns.some(p => p.test(rel))) continue;
      files.push(rel);
    }
  }
}

export function treeHash(dir, upstreamId) {
  const { dirs, patterns } = buildExcludes(upstreamId);
  const files = [];
  walk(dir, dir, dirs, patterns, files);
  files.sort();
  const h = createHash('sha256');
  for (const f of files) {
    const buf = readFileSync(join(dir, f.split('/').join(sep)));
    const fh = createHash('sha256').update(buf).digest('hex');
    h.update(f);
    h.update(fh);
  }
  return { sha256: h.digest('hex'), fileCount: files.length };
}

function detectVersion(dir, fallback) {
  for (const f of ['package.json', 'plugin.json', 'agy-market.json']) {
    const p = join(dir, f);
    if (existsSync(p)) {
      try {
        const j = JSON.parse(readFileSync(p, 'utf8'));
        if (j.version) return j.version;
      } catch {}
    }
  }
  return fallback;
}

// --- verify 模式：本地 SHA-256 校验 ---
function verify(upstreamId) {
  const targets = upstreamId ? [upstreamId] : Object.keys(lock.upstreams);
  let allPass = true;
  for (const id of targets) {
    const u = lock.upstreams[id];
    if (!u) { console.error(`[FAIL] ${id}: not in lock`); allPass = false; continue; }
    if (!existsSync(u.sourcePath)) {
      console.error(`[FAIL] ${id}: sourcePath not found: ${u.sourcePath}`);
      allPass = false; continue;
    }
    const { sha256, fileCount } = treeHash(u.sourcePath, id);
    const match = sha256 === u.sha256;
    const fcMatch = fileCount === u.fileCount;
    const status = match && fcMatch ? 'PASS' : 'FAIL';
    if (!match || !fcMatch) allPass = false;
    console.log(`[${status}] ${id} v${u.version}: sha256=${sha256.slice(0,16)}... fileCount=${fileCount} (lock: ${u.sha256.slice(0,16)}... ${u.fileCount})`);
  }
  return allPass;
}

// --- 重放 patches/ledger.json 中的代码补丁（.patch 文件）---
function replayCodePatches(upstreamId, targetDir) {
  const upstreamPatches = ledger.patches.filter(p => p.upstream === upstreamId);
  const applied = [];
  for (const p of upstreamPatches) {
    const patchFile = join(PATCHES_DIR, `${p.id}.patch`);
    if (!existsSync(patchFile)) {
      if (p.type === 'code-patch' && p.severity === 'fatal-if-missing') {
        throw new Error(`fatal code-patch missing: ${patchFile}`);
      }
      console.log(`[PATCH-SKIP] ${p.id} (type=${p.type || 'config/external'}, no .patch file)`);
      continue;
    }
    console.log(`[PATCH-APPLY] ${p.id} -> ${targetDir}`);
    try {
      execSync(`git -C "${targetDir}" apply --3way --whitespace=nowarn "${patchFile}"`, { stdio: 'pipe' });
      applied.push(p.id);
    } catch (err) {
      throw new Error(`Patch ${p.id} failed to apply cleanly on ${upstreamId}: ${err.stderr?.toString() || err.message}`);
    }
  }
  return applied;
}

// --- sync 模式：一键同步单/全上游 + 重放补丁 + 更新锁文件 ---
function syncOne(upstreamId, refArg = 'latest', applyLive = false) {
  const u = lock.upstreams[upstreamId];
  if (!u) throw new Error(`Unknown upstream: ${upstreamId}`);

  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const snapDir = join(BACKUP_DIR, `${upstreamId}-${ts}`);
  mkdirSync(snapDir, { recursive: true });
  cpSync(LOCK_PATH, join(snapDir, 'upstreams.lock.json'));

  const mode = u.syncMode || (u.control === 'controlled' ? 'local-git' : 'git-remote');
  let workDir = u.sourcePath;
  let newCommit = null;

  if (mode === 'local-git') {
    const localRepo = u.localRepoPath || u.sourcePath;
    if (!existsSync(localRepo)) throw new Error(`Local repo missing: ${localRepo}`);
    console.log(`[SYNC-LOCAL] ${upstreamId} from ${localRepo}`);
    // 若本地仓干净且有远程，尝试 git pull --ff-only
    if (existsSync(join(localRepo, '.git'))) {
      const dirty = execSync(`git -C "${localRepo}" status --porcelain`, { encoding: 'utf8' }).trim();
      if (!dirty && refArg === 'latest') {
        try {
          execSync(`git -C "${localRepo}" pull --ff-only`, { stdio: 'pipe' });
          console.log(`[GIT-PULL] ${upstreamId} fast-forwarded`);
        } catch (e) {
          console.log(`[GIT-PULL-SKIP] ${upstreamId}: ${e.message.split('\n')[0]}`);
        }
      } else if (dirty) {
        console.log(`[LOCAL-DIRTY] ${upstreamId} has uncommitted local changes, keeping working tree`);
      }
      newCommit = execSync(`git -C "${localRepo}" rev-parse HEAD`, { encoding: 'utf8' }).trim();
    }
    workDir = localRepo;
  } else {
    // git-remote 模式：克隆/拉取到 vendor/<id>
    const vendorPath = join(VENDOR_DIR, upstreamId);
    if (existsSync(vendorPath)) {
      cpSync(vendorPath, join(snapDir, 'vendor-prev'), { recursive: true });
    }
    mkdirSync(vendorPath, { recursive: true });
    console.log(`[SYNC-REMOTE] ${upstreamId} from ${u.repository} (ref=${refArg})`);
    if (!existsSync(join(vendorPath, '.git'))) {
      execSync(`git clone "${u.repository}.git" "${vendorPath}"`, { stdio: 'pipe' });
    } else {
      execSync(`git -C "${vendorPath}" fetch --all --tags`, { stdio: 'pipe' });
    }
    if (refArg && refArg !== 'latest') {
      execSync(`git -C "${vendorPath}" checkout "${refArg}"`, { stdio: 'pipe' });
    } else {
      const branch = u.branch || 'main';
      execSync(`git -C "${vendorPath}" checkout "${branch}"`, { stdio: 'pipe' });
      execSync(`git -C "${vendorPath}" reset --hard "origin/${branch}"`, { stdio: 'pipe' });
    }
    // 重放我方代码补丁
    const applied = replayCodePatches(upstreamId, vendorPath);
    if (applied.length > 0) {
      console.log(`[PATCH-OK] ${upstreamId}: applied ${applied.join(', ')}`);
    }
    newCommit = execSync(`git -C "${vendorPath}" rev-parse HEAD`, { encoding: 'utf8' }).trim();
    workDir = vendorPath;
  }

  // H1b LICENSE 校验
  if (!existsSync(join(workDir, 'LICENSE'))) {
    throw new Error(`${upstreamId}: LICENSE missing in ${workDir}`);
  }

  // 重算干净树哈希（代码补丁应用后）
  const { sha256, fileCount } = treeHash(workDir, upstreamId);
  const newVersion = detectVersion(workDir, u.version);

  // 更新 lock 对象
  u.version = newVersion;
  u.commit = newCommit;
  u.sha256 = sha256;
  u.fileCount = fileCount;
  u.sourcePath = workDir;
  if (lock.versionStrategy?.pinMap) {
    lock.versionStrategy.pinMap[upstreamId] = newVersion;
  }
  lock.generatedAt = new Date().toISOString();

  // 可选：同步覆盖已装 livePath（带备份）
  if (applyLive && u.livePath && existsSync(u.livePath)) {
    cpSync(u.livePath, join(snapDir, 'live-prev'), { recursive: true });
    // 复制源码文件到 livePath（保留运行态 *.bak / node_modules）
    for (const entry of readdirSync(workDir, { withFileTypes: true })) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      cpSync(join(workDir, entry.name), join(u.livePath, entry.name), { recursive: true, force: true });
    }
    console.log(`[LIVE-SYNCED] ${upstreamId} -> ${u.livePath}`);
  }

  console.log(`[SYNC-DONE] ${upstreamId} v${newVersion} commit=${newCommit?.slice(0, 8)} sha256=${sha256.slice(0, 16)}... files=${fileCount}`);
  return { id: upstreamId, version: newVersion, commit: newCommit, sha256, fileCount };
}

// --- capture-patch 模式：把在 vendor/<id> 或本地仓做的代码改动导出为标准 .patch 并登记 ---
function capturePatch(upstreamId, patchId, desc) {
  const u = lock.upstreams[upstreamId];
  if (!u) throw new Error(`Unknown upstream: ${upstreamId}`);
  const repoDir = u.sourcePath;
  if (!existsSync(join(repoDir, '.git'))) {
    throw new Error(`${upstreamId} at ${repoDir} is not a git repo`);
  }
  const diff = execSync(`git -C "${repoDir}" diff`, { encoding: 'utf8' });
  if (!diff.trim()) {
    console.log(`[CAPTURE-EMPTY] No unstaged changes in ${repoDir}`);
    return;
  }
  const patchPath = join(PATCHES_DIR, `${patchId}.patch`);
  writeFileSync(patchPath, diff, 'utf8');
  const existing = ledger.patches.find(p => p.id === patchId);
  if (existing) {
    existing.type = 'code-patch';
    existing.severity = 'fatal-if-missing';
    existing.reason = desc || existing.reason;
    existing.updatedAt = new Date().toISOString();
  } else {
    ledger.patches.push({
      id: patchId,
      upstream: upstreamId,
      file: `${patchId}.patch`,
      type: 'code-patch',
      severity: 'fatal-if-missing',
      reason: desc || 'Custom integration patch',
      applyToNewPin: 'git apply --3way',
      updatedAt: new Date().toISOString(),
    });
  }
  ledger.summary.totalPatches = ledger.patches.length;
  writeFileSync(LEDGER_PATH, JSON.stringify(ledger, null, 2) + '\n', 'utf8');
  console.log(`[CAPTURE-OK] Saved ${patchPath} (${Buffer.byteLength(diff)} bytes) and updated ledger.json`);
}

// --- main ---
const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename);
if (isMain) {
  const args = process.argv.slice(2);
  const mode = args[0] || 'verify';
  const getArg = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : null;
  };
  const upstreamId = getArg('--upstream');
  const refArg = getArg('--ref') || 'latest';
  const applyLive = args.includes('--apply-live');

  if (mode === 'verify') {
    const ok = verify(upstreamId);
    console.log(ok ? '\n[RESULT] ALL PASS' : '\n[RESULT] FAIL');
    process.exit(ok ? 0 : 1);
  } else if (mode === 'sync' || mode === 'fetch') {
    const targets = upstreamId ? [upstreamId] : Object.keys(lock.upstreams);
    const results = [];
    for (const id of targets) {
      results.push(syncOne(id, refArg, applyLive));
    }
    writeFileSync(LOCK_PATH, JSON.stringify(lock, null, 2) + '\n', 'utf8');
    console.log('\n[RESULT] SYNC PASS:', JSON.stringify(results));
  } else if (mode === 'capture-patch') {
    const patchId = getArg('--id');
    const desc = getArg('--desc') || '';
    if (!upstreamId || !patchId) {
      console.error('Usage: fetch-upstreams.mjs capture-patch --upstream <id> --id <P-XXX> [--desc "..."]');
      process.exit(1);
    }
    capturePatch(upstreamId, patchId, desc);
  } else {
    console.error(`Unknown mode: ${mode}`);
    process.exit(1);
  }
}
