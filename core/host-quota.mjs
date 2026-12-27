/**
 * core/host-quota.mjs — P1-5 宿主 5 小时 / 每周额度读取与手动刷新（安全边界）
 *
 * 安全约束（防止 stablyai/orca#65208 弹登录坑）：
 *   1. 后台只读 <STITUO_DATA_DIR>/host-quota.json 本地快照，绝不自动调用 CLI；
 *   2. 仅当用户主动点击「刷新宿主额度」时才调用 `agy usage --json`（短超时 + 无 shell）；
 *   3. 刷新失败保留上次有效快照，调用方用 stale/snapshot 呈现「暂不可用（保留旧快照）」。
 *
 * 数据结构（Observed，2026-12-21，agy CLI 1.6.1，见 hagemi_crew_fusion_roadmap.md §P1-5）：
 *   agy usage --json 的 `command.data.groups[].buckets[]`，桶字段：
 *   id / name / description / window（weekly|5h）/ remaining_fraction（0..1）/ reset_time（UTC ISO，可能缺省）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile as nodeExecFile } from "node:child_process";

export const HOST_QUOTA_SCHEMA = "hagemi.host-quota/v1";
export const DEFAULT_QUOTA_TIMEOUT_MS = 15_000;
export const DEFAULT_QUOTA_STALE_MS = 30 * 60 * 1000;
const MAX_STDOUT_BYTES = 256 * 1024;
const MAX_GROUPS = 20;
const MAX_BUCKETS = 50;

function clampTimeoutMs(value, fallback = DEFAULT_QUOTA_TIMEOUT_MS) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(2000, Math.min(30_000, Math.round(n)));
}

function clampStaleMs(value, fallback = DEFAULT_QUOTA_STALE_MS) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(60_000, Math.min(24 * 60 * 60 * 1000, Math.round(n)));
}

function resolveHomeDir(env = process.env) {
  if (env) {
    const picked = process.platform === "win32"
      ? (env.USERPROFILE || env.HOME)
      : (env.HOME || env.USERPROFILE);
    if (picked) return picked;
  }
  return os.homedir() || ".";
}

export function resolveQuotaDataDir(env = process.env) {
  const override = env && typeof env.STITUO_DATA_DIR === "string" ? env.STITUO_DATA_DIR.trim() : "";
  if (override) return path.resolve(override);
  const home = resolveHomeDir(env);
  return path.resolve(path.join(home, ".gemini", "stitu-o-studio"));
}

export function quotaSnapshotPath(dataDir) {
  return path.join(dataDir || resolveQuotaDataDir(), "host-quota.json");
}

/** 解析本机 agy CLI 路径（不访问网络）：HAGEMI_AGY_BIN → ~/.local/bin/agy.exe → PATH 中的 agy。 */
export function resolveAgyBin(env = process.env) {
  const override = env && typeof env.HAGEMI_AGY_BIN === "string" ? env.HAGEMI_AGY_BIN.trim() : "";
  if (override) return override;
  const home = resolveHomeDir(env);
  const exe = process.platform === "win32" ? "agy.exe" : "agy";
  const local = path.join(home, ".local", "bin", exe);
  try { if (fs.existsSync(local)) return local; } catch { /* fall through */ }
  return exe;
}

export function resolveQuotaConfig(env = process.env) {
  const timeoutRaw = env && env.HAGEMI_QUOTA_TIMEOUT_MS !== undefined ? env.HAGEMI_QUOTA_TIMEOUT_MS : DEFAULT_QUOTA_TIMEOUT_MS;
  const staleMinRaw = env && env.HAGEMI_QUOTA_STALE_MIN !== undefined
    ? Number(env.HAGEMI_QUOTA_STALE_MIN) * 60_000
    : DEFAULT_QUOTA_STALE_MS;
  return {
    dataDir: resolveQuotaDataDir(env),
    agyBin: resolveAgyBin(env),
    timeoutMs: clampTimeoutMs(timeoutRaw),
    staleMs: clampStaleMs(staleMinRaw),
  };
}

function shortText(value, max = 240) {
  if (typeof value !== "string") return "";
  const s = value.trim();
  return s.length > max ? s.slice(0, max) : s;
}

function clampFraction(value) {
  let n;
  if (typeof value === "number") {
    n = value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    n = Number(trimmed);
  } else {
    return null;
  }
  if (!Number.isFinite(n)) return null;
  return Math.min(1, Math.max(0, n));
}

function toIsoOrNull(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const t = Date.parse(value);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

function failed(code, error) {
  return { ok: false, code, error: String(error || code) };
}

/**
 * 解析 `agy usage --json` 的输出（也接受直接 `{ groups: [...] }` 的结构化对象文本）。
 * 返回 { ok:true, groups, hasFiveHour } 或 { ok:false, code:"QUOTA_PARSE_FAILED", error }。
 */
export function parseUsageJson(raw) {
  let text = Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw ?? "");
  text = text.replace(/^\uFEFF/, "").trim();
  if (!text) return failed("QUOTA_PARSE_FAILED", "empty usage output");

  let env;
  try { env = JSON.parse(text); } catch (e) {
    return failed("QUOTA_PARSE_FAILED", `invalid JSON: ${e && e.message ? e.message : String(e)}`);
  }
  const data = env && env.command && env.command.data ? env.command.data : env;
  const groupsRaw = data && Array.isArray(data.groups) ? data.groups : null;
  if (!groupsRaw || groupsRaw.length === 0) return failed("QUOTA_PARSE_FAILED", "usage output has no groups");

  const groups = [];
  for (const g of groupsRaw.slice(0, MAX_GROUPS)) {
    if (!g || typeof g !== "object") continue;
    const buckets = [];
    for (const b of (Array.isArray(g.buckets) ? g.buckets.slice(0, MAX_BUCKETS) : [])) {
      if (!b || typeof b !== "object") continue;
      const frac = clampFraction(b.remaining_fraction);
      buckets.push({
        id: shortText(b.id, 80),
        name: shortText(b.name, 120),
        description: shortText(b.description, 240),
        window: shortText(b.window, 20),
        remainingFraction: frac,
        remainingPct: frac === null ? null : Math.round(frac * 1000) / 10,
        resetTime: toIsoOrNull(b.reset_time),
      });
    }
    if (buckets.length) groups.push({ name: shortText(g.name, 120), description: shortText(g.description, 280), buckets });
  }
  if (!groups.length) return failed("QUOTA_PARSE_FAILED", "usage output has no valid buckets");

  const hasFiveHour = groups.some((g) => g.buckets.some((b) => b.window === "5h"));
  return { ok: true, groups, hasFiveHour };
}

function isValidSnapshot(obj) {
  return Boolean(
    obj && typeof obj === "object" && obj.schema === HOST_QUOTA_SCHEMA &&
    typeof obj.fetchedAtMs === "number" && Number.isFinite(obj.fetchedAtMs) && obj.fetchedAtMs > 0 &&
    Array.isArray(obj.groups)
  );
}

/** 计算 5h / weekly 额度桶的匀速参考刻度（纯函数）。 */
export function computeQuotaPacing(bucket, now = Date.now()) {
  if (!bucket || typeof bucket !== "object") return null;
  const win = String(bucket.window || "").trim();
  const windowMs = win === "5h" ? 5 * 3600 * 1000 : (win === "weekly" ? 7 * 86400 * 1000 : 0);
  if (!windowMs) return null;

  let remFrac = typeof bucket.remainingFraction === "number" && Number.isFinite(bucket.remainingFraction)
    ? bucket.remainingFraction
    : null;
  if (remFrac === null && typeof bucket.remainingPct === "number" && Number.isFinite(bucket.remainingPct)) {
    remFrac = bucket.remainingPct / 100;
  }
  if (remFrac === null || remFrac < 0 || remFrac > 1) return null;

  const resetMs = typeof bucket.resetTime === "string" && bucket.resetTime.trim()
    ? Date.parse(bucket.resetTime)
    : NaN;
  const nowMs = Number(now);
  if (!Number.isFinite(resetMs) || !Number.isFinite(nowMs)) return null;

  const timeLeftMs = Math.min(windowMs, Math.max(0, resetMs - nowMs));
  const elapsedFraction = Math.min(1, Math.max(0, 1 - (timeLeftMs / windowMs)));
  const expectedRemaining = Math.min(1, Math.max(0, 1 - elapsedFraction));
  const delta = remFrac - expectedRemaining;
  const status = delta >= 0.08 ? "ahead" : (delta <= -0.08 ? "behind" : "on-track");

  return {
    windowMs,
    timeLeftMs,
    elapsedFraction: Math.round(elapsedFraction * 10000) / 10000,
    expectedRemaining: Math.round(expectedRemaining * 10000) / 10000,
    expectedRemainingPct: Math.round(expectedRemaining * 1000) / 10,
    delta: Math.round(delta * 10000) / 10000,
    deltaPct: Math.round(delta * 1000) / 10,
    status,
  };
}

/** 为快照的每个 bucket 附加只读 pacing 字段（不改变落盘结构）。 */
export function attachSnapshotPacing(snapshot, now = Date.now()) {
  if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.groups)) return snapshot;
  return {
    ...snapshot,
    groups: snapshot.groups.map((g) => ({
      ...g,
      buckets: Array.isArray(g?.buckets)
        ? g.buckets.map((b) => ({
            ...b,
            pacing: computeQuotaPacing(b, now),
          }))
        : [],
    })),
  };
}

/** 只读本地快照；文件不存在：存在性 false；损坏：ok:false + 原因（不抛异常）。 */
export function readQuotaSnapshot({ dataDir, now = Date.now(), staleMs = DEFAULT_QUOTA_STALE_MS } = {}) {
  const file = quotaSnapshotPath(dataDir);
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (e) {
    if (e && e.code === "ENOENT") {
      return { ok: true, exists: false, snapshot: null, ageMs: null, ageSec: null, stale: false };
    }
    return { ok: false, code: "QUOTA_CACHE_UNREADABLE", error: e && e.message ? e.message : String(e), exists: false, snapshot: null, ageMs: null, ageSec: null, stale: false };
  }
  let obj;
  try { obj = JSON.parse(raw); } catch {
    return { ok: false, code: "QUOTA_CACHE_CORRUPT", error: "cached snapshot is not valid JSON", exists: true, snapshot: null, ageMs: null, ageSec: null, stale: false };
  }
  if (!isValidSnapshot(obj)) {
    return { ok: false, code: "QUOTA_CACHE_CORRUPT", error: "cached snapshot has unexpected shape", exists: true, snapshot: null, ageMs: null, ageSec: null, stale: false };
  }
  const nowMs = Number(now);
  const ageMs = Number.isFinite(nowMs) ? Math.max(0, nowMs - Number(obj.fetchedAtMs)) : 0;
  return {
    ok: true,
    exists: true,
    snapshot: attachSnapshotPacing(obj, Number.isFinite(nowMs) ? nowMs : Date.now()),
    ageMs,
    ageSec: Math.round(ageMs / 1000),
    stale: ageMs > clampStaleMs(staleMs),
  };
}

/** 原子写快照（tmp + rename），避免并发读到半个 JSON。 */
export function writeQuotaSnapshot(dataDir, snapshot) {
  const dir = dataDir || resolveQuotaDataDir();
  fs.mkdirSync(dir, { recursive: true });
  const file = quotaSnapshotPath(dir);
  const suffix = crypto.randomBytes(6).toString("hex");
  const tmp = `${file}.${process.pid}.${Date.now()}.${suffix}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2), "utf8");
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore cleanup error */ }
    throw err;
  }
  return file;
}

function defaultExecFile(file, args, opts, cb) {
  return nodeExecFile(file, args, opts, cb);
}

function classifyExecError(err) {
  const code = err && err.code;
  if (code === "ENOENT") return "QUOTA_CLI_NOT_FOUND";
  if (err && (err.killed === true || code === "ETIMEDOUT")) {
    return "QUOTA_REFRESH_TIMEOUT";
  }
  return "QUOTA_REFRESH_FAILED";
}

/**
 * 额度服务：read() 永不执行子进程；refresh() 仅在显式调用时运行 `agy usage --json`，
 * 并发调用共享同一个 in-flight Promise，失败时携带上次有效快照。
 */
export function createHostQuotaService({
  dataDir,
  env = process.env,
  execFileImpl = defaultExecFile,
  now = Date.now,
  timeoutMs,
  staleMs,
  agyBin,
} = {}) {
  const cfg = resolveQuotaConfig(env);
  const dir = dataDir || cfg.dataDir;
  const timeout = clampTimeoutMs(timeoutMs !== undefined ? timeoutMs : cfg.timeoutMs);
  const stale = clampStaleMs(staleMs !== undefined ? staleMs : cfg.staleMs);
  const bin = agyBin || cfg.agyBin;
  let inFlight = null;

  function read() {
    return readQuotaSnapshot({ dataDir: dir, now: now(), staleMs: stale });
  }

  function failure(prev, code, error) {
    const snap = prev && prev.ok && prev.snapshot ? prev.snapshot : null;
    return {
      ok: false,
      code,
      error: String(error || code),
      snapshot: snap,
      ageSec: snap ? (prev.ageSec ?? null) : null,
      stale: snap ? Boolean(prev.stale) : false,
    };
  }

  function refresh() {
    if (inFlight) return inFlight;
    inFlight = (async () => {
      const startedMs = Number(now());
      const prev = read();
      const runResult = await new Promise((resolve) => {
        let settled = false;
        const done = (v) => { if (!settled) { settled = true; resolve(v); } };
        try {
          execFileImpl(bin, ["usage", "--json"], {
            timeout,
            maxBuffer: MAX_STDOUT_BYTES,
            windowsHide: true,
            shell: false,
            env,
          }, (err, stdout, stderr) => {
            if (err) {
              const code = classifyExecError(err);
              const stderrTail = shortText(String(stderr || ""), 200);
              const detail = code === "QUOTA_CLI_NOT_FOUND"
                ? `agy CLI not found: ${bin}`
                : (stderrTail || (err && err.message ? err.message : String(err)));
              done({ ok: false, code, error: detail });
              return;
            }
            done({ ok: true, stdout: String(stdout || "") });
          });
        } catch (e) {
          done({ ok: false, code: "QUOTA_REFRESH_FAILED", error: e && e.message ? e.message : String(e) });
        }
      });

      if (!runResult.ok) return failure(prev, runResult.code, runResult.error);

      const parsed = parseUsageJson(runResult.stdout);
      if (!parsed.ok) return failure(prev, parsed.code, parsed.error);

      const snapshot = {
        schema: HOST_QUOTA_SCHEMA,
        fetchedAt: new Date(startedMs).toISOString(),
        fetchedAtMs: startedMs,
        source: "agy usage --json",
        durationMs: Math.max(0, Number(now()) - startedMs),
        hasFiveHour: parsed.hasFiveHour,
        groups: parsed.groups,
      };
      try {
        writeQuotaSnapshot(dir, snapshot);
      } catch (e) {
        return failure(prev, "QUOTA_CACHE_WRITE_FAILED", e && e.message ? e.message : String(e));
      }
      return { ok: true, snapshot: attachSnapshotPacing(snapshot, Number(now())), ageSec: 0, stale: false, refreshed: true };
    })().finally(() => { inFlight = null; });
    return inFlight;
  }

  return { dataDir: dir, agyBin: bin, timeoutMs: timeout, staleMs: stale, read, refresh };
}
