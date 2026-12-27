/**
 * core/cli-bridges/runtime-busy.mjs
 * 工作区写锁与僵尸锁自动清理（按归一化 cwd 分片，避免并发写任务互相覆盖）。
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const DEFAULT_LOCK_TTL_MS = 30 * 60 * 1000; // 30 分钟默认 TTL

export function normalizeLockCwd(cwd) {
  const abs = resolve(String(cwd || process.cwd()));
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

export function cwdLockHash(cwd) {
  return createHash("sha256").update(normalizeLockCwd(cwd)).digest("hex").slice(0, 16);
}

export function resolveLocksDir(dataDir) {
  const base = dataDir ? resolve(String(dataDir)) : join(tmpdir(), "hagemi-crew-locks");
  return join(base, "locks");
}

export function isProcessAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (err) {
    // EPERM 说明进程存在但无权发信号；ESRCH 说明进程不存在
    return err && err.code === "EPERM";
  }
}

function readLockJson(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

export function isLockStale(lockRecord, nowMs = Date.now(), aliveCheck = isProcessAlive) {
  if (!lockRecord || typeof lockRecord !== "object") return true;
  const expiresAt = Number(lockRecord.expiresAt || 0);
  if (expiresAt > 0 && nowMs > expiresAt) return true;
  const pid = Number(lockRecord.pid || 0);
  if (pid > 0 && !aliveCheck(pid)) return true;
  return false;
}

/**
 * 尝试获取指定 cwd 的写锁。若已有存活持锁者则返回 { ok: false, busy: true, holder }。
 */
export function acquireWriteLock(cwd, opts = {}) {
  const nowMs = Number(opts.nowMs) || Date.now();
  const ttlMs = Math.max(5_000, Number(opts.ttlMs) || DEFAULT_LOCK_TTL_MS);
  const locksDir = resolveLocksDir(opts.dataDir);
  mkdirSync(locksDir, { recursive: true });

  const hash = cwdLockHash(cwd);
  const lockPath = join(locksDir, `${hash}.lock.json`);
  const aliveCheck = typeof opts.isProcessAlive === "function" ? opts.isProcessAlive : isProcessAlive;

  if (existsSync(lockPath)) {
    const existing = readLockJson(lockPath);
    if (!isLockStale(existing, nowMs, aliveCheck)) {
      return { ok: false, busy: true, lockPath, holder: existing };
    }
    // 清理僵尸/过期锁
    try { unlinkSync(lockPath); } catch { /* 已被其他进程清理 */ }
  }

  const record = {
    lockId: `${process.pid}-${nowMs}-${Math.random().toString(36).slice(2, 8)}`,
    cwd: normalizeLockCwd(cwd),
    hash,
    pid: Number(opts.pid) || process.pid,
    bridge: String(opts.bridge || "cli"),
    lane: String(opts.lane || "feature"),
    taskPreview: String(opts.taskPreview || "").slice(0, 120),
    acquiredAt: nowMs,
    expiresAt: nowMs + ttlMs,
  };

  try {
    const fd = openSync(lockPath, "wx");
    try {
      writeFileSync(fd, JSON.stringify(record, null, 2), "utf8");
    } finally {
      closeSync(fd);
    }
    return { ok: true, busy: false, lockPath, lock: record };
  } catch (err) {
    if (err && err.code === "EEXIST") {
      const holder = readLockJson(lockPath);
      return { ok: false, busy: true, lockPath, holder };
    }
    throw err;
  }
}

export function renewWriteLock(lockHandle, opts = {}) {
  if (!lockHandle || !lockHandle.lockPath || !lockHandle.lock) return false;
  const nowMs = Number(opts.nowMs) || Date.now();
  const ttlMs = Math.max(5_000, Number(opts.ttlMs) || DEFAULT_LOCK_TTL_MS);
  try {
    const cur = readLockJson(lockHandle.lockPath);
    if (!cur || cur.lockId !== lockHandle.lock.lockId) return false;
    cur.expiresAt = nowMs + ttlMs;
    cur.renewedAt = nowMs;
    writeFileSync(lockHandle.lockPath, JSON.stringify(cur, null, 2), "utf8");
    lockHandle.lock = cur;
    return true;
  } catch {
    return false;
  }
}

export function releaseWriteLock(lockHandle) {
  if (!lockHandle || !lockHandle.lockPath || !lockHandle.lock) return false;
  try {
    const cur = readLockJson(lockHandle.lockPath);
    if (cur && cur.lockId && cur.lockId !== lockHandle.lock.lockId) {
      return false; // 锁已被他人重新获取，避免误删
    }
    unlinkSync(lockHandle.lockPath);
    return true;
  } catch {
    return false;
  }
}

export function isWorkspaceBusy(cwd, opts = {}) {
  const nowMs = Number(opts.nowMs) || Date.now();
  const locksDir = resolveLocksDir(opts.dataDir);
  const lockPath = join(locksDir, `${cwdLockHash(cwd)}.lock.json`);
  if (!existsSync(lockPath)) return { busy: false, holder: null };
  const existing = readLockJson(lockPath);
  const aliveCheck = typeof opts.isProcessAlive === "function" ? opts.isProcessAlive : isProcessAlive;
  if (isLockStale(existing, nowMs, aliveCheck)) {
    try { unlinkSync(lockPath); } catch { /* ignore */ }
    return { busy: false, holder: null };
  }
  return { busy: true, holder: existing };
}

export function inspectWorkspaceLocks(opts = {}) {
  const nowMs = Number(opts.nowMs) || Date.now();
  const locksDir = resolveLocksDir(opts.dataDir);
  const aliveCheck = typeof opts.isProcessAlive === "function" ? opts.isProcessAlive : isProcessAlive;
  if (!existsSync(locksDir)) return { active: [], cleaned: 0 };

  const active = [];
  let cleaned = 0;
  for (const name of readdirSync(locksDir)) {
    if (!name.endsWith(".lock.json")) continue;
    const full = join(locksDir, name);
    const rec = readLockJson(full);
    if (isLockStale(rec, nowMs, aliveCheck)) {
      try { unlinkSync(full); cleaned += 1; } catch { /* ignore */ }
    } else {
      active.push(rec);
    }
  }
  return { active, cleaned };
}
