/**
 * core/update-channels.mjs
 * 双更新渠道管理（stable / beta）与 Release 列表筛选。
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const VALID_CHANNELS = Object.freeze(["stable", "beta"]);

function resolveChannelFile(dataDir) {
  const base = dataDir
    ? resolve(String(dataDir))
    : join(homedir(), ".gemini", "stitu-o-studio");
  return join(base, "update-channel.json");
}

export function normalizeChannel(ch) {
  const s = String(ch || "").trim().toLowerCase();
  return s === "beta" ? "beta" : "stable";
}

export function readUpdateChannel(dataDir) {
  const file = resolveChannelFile(dataDir);
  if (!existsSync(file)) {
    return { channel: "stable", updatedAt: null, file };
  }
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return {
      channel: normalizeChannel(parsed?.channel),
      updatedAt: parsed?.updatedAt || null,
      file,
    };
  } catch {
    return { channel: "stable", updatedAt: null, file };
  }
}

export function saveUpdateChannel(channel, dataDir) {
  const normalized = normalizeChannel(channel);
  const file = resolveChannelFile(dataDir);
  mkdirSync(resolve(file, ".."), { recursive: true });
  const payload = { channel: normalized, updatedAt: new Date().toISOString() };
  writeFileSync(file, JSON.stringify(payload, null, 2), "utf8");
  return { ok: true, ...payload, file };
}

/**
 * 从 GitHub Releases 数组中按渠道选择最新版本（始终跳过 draft）。
 */
export function selectReleaseForChannel(releases, channel = "stable") {
  const list = Array.isArray(releases) ? releases : [];
  const ch = normalizeChannel(channel);
  const candidates = list.filter((r) => {
    if (!r || typeof r !== "object" || r.draft === true) return false;
    if (ch === "stable" && r.prerelease === true) return false;
    return Boolean(r.tag_name);
  });
  return candidates[0] || null;
}
