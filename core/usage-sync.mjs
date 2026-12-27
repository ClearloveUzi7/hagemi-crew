/**
 * core/usage-sync.mjs
 * 多设备脱敏同步（共享目录 / WebDAV）：严格剥离 API Key 与敏感凭据，汇总跨设备用量快照。
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import { redactSensitiveText } from "./sensitive-text.mjs";

export const SYNC_SNAPSHOT_SCHEMA = "hagemi-sync-snapshot.v1";
const SECRET_KEY_RE = /(api[_-]?key|secret|token|password|passwd|authorization|cookie|private[_-]?key)/i;

function sanitizeDeviceId(id) {
  const raw = String(id || hostname() || "device").trim().toLowerCase();
  return raw.replace(/[^a-z0-9._-]+/g, "-").slice(0, 48) || "device";
}

function deepStripSecrets(val) {
  if (typeof val === "string") return redactSensitiveText(val);
  if (Array.isArray(val)) return val.map(deepStripSecrets);
  if (!val || typeof val !== "object") return val;
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    if (SECRET_KEY_RE.test(k)) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = deepStripSecrets(v);
    }
  }
  return out;
}

/**
 * 构造跨设备脱敏同步快照（零 API Key + 全文正则脱敏兜底）。
 */
export function buildSanitizedSyncSnapshot(opts = {}) {
  const deviceId = sanitizeDeviceId(opts.deviceId);
  const providers = Array.isArray(opts.providers)
    ? opts.providers.map((p) => ({
        id: String(p?.id || ""),
        name: String(p?.name || ""),
        protocol: String(p?.protocol || ""),
        baseUrl: redactSensitiveText(String(p?.baseUrl || "")),
        defaultModel: String(p?.defaultModel || ""),
        modelsCount: Array.isArray(p?.models) ? p.models.length : 0,
        hasKey: Boolean(p?.apiKey),
      }))
    : [];

  const rawSnapshot = {
    schema: SYNC_SNAPSHOT_SCHEMA,
    deviceId,
    exportedAt: new Date(Number(opts.nowMs) || Date.now()).toISOString(),
    appVersion: String(opts.appVersion || "2.9.0"),
    updateChannel: String(opts.updateChannel || "stable"),
    usage: {
      totalRuns: Math.max(0, Math.floor(Number(opts.usage?.totalRuns || 0))),
      totalTokens: Math.max(0, Math.floor(Number(opts.usage?.totalTokens || 0))),
      promptTokens: Math.max(0, Math.floor(Number(opts.usage?.promptTokens || 0))),
      completionTokens: Math.max(0, Math.floor(Number(opts.usage?.completionTokens || 0))),
      cachedTokens: Math.max(0, Math.floor(Number(opts.usage?.cachedTokens || 0))),
    },
    providers,
    extra: opts.extra ? deepStripSecrets(opts.extra) : undefined,
  };

  // 二次 JSON 字符串级脱敏兜底
  const safeJson = redactSensitiveText(JSON.stringify(rawSnapshot));
  return JSON.parse(safeJson);
}

/**
 * 将脱敏快照写入本地共享目录（如 OneDrive / 坚果云同步盘 / NAS）。
 */
export function exportSnapshotToDirectory(snapshot, targetDir) {
  if (!targetDir) return { ok: false, error: "targetDir 不能为空" };
  const dir = resolve(String(targetDir));
  mkdirSync(dir, { recursive: true });
  const safeId = sanitizeDeviceId(snapshot?.deviceId);
  const filePath = join(dir, `hagemi-sync-${safeId}.json`);
  const safeText = redactSensitiveText(JSON.stringify(snapshot, null, 2));
  writeFileSync(filePath, safeText, "utf8");
  return { ok: true, filePath, deviceId: safeId, bytes: Buffer.byteLength(safeText, "utf8") };
}

/**
 * 读取并合并共享目录中所有设备的脱敏快照（按 deviceId 去重并保留最新）。
 */
export function importSnapshotsFromDirectory(targetDir) {
  if (!targetDir) return { ok: false, error: "targetDir 不能为空", devices: [], mergedUsage: null };
  const dir = resolve(String(targetDir));
  if (!existsSync(dir)) return { ok: false, error: "同步目录不存在", devices: [], mergedUsage: null };

  const byDevice = new Map();
  for (const name of readdirSync(dir)) {
    if (!name.startsWith("hagemi-sync-") || !name.endsWith(".json")) continue;
    try {
      const parsed = JSON.parse(readFileSync(join(dir, name), "utf8"));
      if (!parsed || parsed.schema !== SYNC_SNAPSHOT_SCHEMA) continue;
      const dev = sanitizeDeviceId(parsed.deviceId);
      const prev = byDevice.get(dev);
      if (!prev || String(parsed.exportedAt || "") >= String(prev.exportedAt || "")) {
        byDevice.set(dev, parsed);
      }
    } catch { /* 跳过损坏文件 */ }
  }

  const devices = [...byDevice.values()].sort((a, b) => String(b.exportedAt || "").localeCompare(String(a.exportedAt || "")));
  const mergedUsage = { totalRuns: 0, totalTokens: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0 };
  for (const d of devices) {
    mergedUsage.totalRuns += Number(d.usage?.totalRuns || 0);
    mergedUsage.totalTokens += Number(d.usage?.totalTokens || 0);
    mergedUsage.promptTokens += Number(d.usage?.promptTokens || 0);
    mergedUsage.completionTokens += Number(d.usage?.completionTokens || 0);
    mergedUsage.cachedTokens += Number(d.usage?.cachedTokens || 0);
  }

  return { ok: true, dir, deviceCount: devices.length, devices, mergedUsage };
}

function buildWebDavHeaders(username, password, extra = {}) {
  const headers = { ...extra };
  if (username || password) {
    const token = Buffer.from(`${username || ""}:${password || ""}`, "utf8").toString("base64");
    headers.Authorization = `Basic ${token}`;
  }
  return headers;
}

export async function pushSnapshotWebDav(snapshot, opts = {}) {
  const url = String(opts.url || "").trim();
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: "WebDAV URL 必须以 http:// 或 https:// 开头" };
  const fetchFn = opts.fetchImpl || globalThis.fetch;
  const safeBody = redactSensitiveText(JSON.stringify(snapshot, null, 2));
  const res = await fetchFn(url, {
    method: "PUT",
    headers: buildWebDavHeaders(opts.username, opts.password, { "Content-Type": "application/json; charset=utf-8" }),
    body: safeBody,
  });
  return { ok: Boolean(res?.ok), status: Number(res?.status || 0), url };
}

export async function pullSnapshotWebDav(opts = {}) {
  const url = String(opts.url || "").trim();
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: "WebDAV URL 必须以 http:// 或 https:// 开头" };
  const fetchFn = opts.fetchImpl || globalThis.fetch;
  const res = await fetchFn(url, {
    method: "GET",
    headers: buildWebDavHeaders(opts.username, opts.password, { Accept: "application/json" }),
  });
  if (!res?.ok) return { ok: false, status: Number(res?.status || 0), error: `WebDAV 拉取失败 (HTTP ${res?.status || 0})` };
  const parsed = await res.json();
  if (!parsed || parsed.schema !== SYNC_SNAPSHOT_SCHEMA) {
    return { ok: false, status: Number(res.status), error: "远端快照 schema 不匹配" };
  }
  return { ok: true, status: Number(res.status), snapshot: parsed };
}
