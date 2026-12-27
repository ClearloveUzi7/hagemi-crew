/**
 * core/companion-mods.mjs
 * 伴生插件共存协议（扫描同级 hagemi-crew-mods-<slug> 目录，拒绝 symlink，plugin.json <= 32 KiB）。
 */

import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export const COMPANION_PREFIX = "hagemi-crew-mods-";
export const MAX_MANIFEST_BYTES = 32 * 1024; // 32 KiB 上限
const SLUG_RE = /^hagemi-crew-mods-([a-z0-9][a-z0-9-]{0,47})$/;

/**
 * 发现并安全解析伴生插件清单（只读、零代码执行、拒绝符号链接与超大清单）。
 */
export function discoverCompanionMods(pluginsDir) {
  const root = pluginsDir ? resolve(String(pluginsDir)) : "";
  if (!root || !existsSync(root)) {
    return { ok: true, pluginsDir: root, companions: [], rejected: [] };
  }

  let entries = [];
  try {
    entries = readdirSync(root);
  } catch (err) {
    return { ok: false, pluginsDir: root, error: err?.message || String(err), companions: [], rejected: [] };
  }

  const companions = [];
  const rejected = [];

  for (const entryName of entries.sort()) {
    const match = SLUG_RE.exec(entryName);
    if (!match) continue;
    const slug = match[1];
    const modDir = join(root, entryName);

    let dirStat = null;
    try {
      dirStat = lstatSync(modDir);
    } catch {
      rejected.push({ id: entryName, reason: "stat_failed" });
      continue;
    }

    if (dirStat.isSymbolicLink()) {
      rejected.push({ id: entryName, reason: "symlink_dir_rejected" });
      continue;
    }
    if (!dirStat.isDirectory()) continue;

    const manifestPath = join(modDir, "plugin.json");
    if (!existsSync(manifestPath)) {
      rejected.push({ id: entryName, reason: "missing_plugin_json" });
      continue;
    }

    let fileStat = null;
    try {
      fileStat = lstatSync(manifestPath);
    } catch {
      rejected.push({ id: entryName, reason: "manifest_stat_failed" });
      continue;
    }

    if (fileStat.isSymbolicLink()) {
      rejected.push({ id: entryName, reason: "symlink_manifest_rejected" });
      continue;
    }
    if (!fileStat.isFile()) {
      rejected.push({ id: entryName, reason: "manifest_not_file" });
      continue;
    }
    if (fileStat.size > MAX_MANIFEST_BYTES) {
      rejected.push({ id: entryName, reason: "manifest_exceeds_32kib", size: fileStat.size });
      continue;
    }

    let parsed = null;
    try {
      parsed = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch {
      rejected.push({ id: entryName, reason: "invalid_json" });
      continue;
    }

    if (!parsed || typeof parsed !== "object" || !parsed.name || !parsed.version) {
      rejected.push({ id: entryName, reason: "missing_name_or_version" });
      continue;
    }

    companions.push({
      id: entryName,
      slug,
      name: String(parsed.name).slice(0, 80),
      version: String(parsed.version).slice(0, 32),
      description: String(parsed.description || "").slice(0, 240),
      capabilities: Array.isArray(parsed.capabilities) ? parsed.capabilities.slice(0, 20).map(String) : [],
      sizeBytes: fileStat.size,
      dir: modDir,
    });
  }

  return { ok: true, pluginsDir: root, companions, rejected };
}

/**
 * 从当前插件目录推导同级 plugins 根目录。
 */
export function resolveSiblingPluginsDir(spaDir) {
  if (!spaDir) return "";
  return dirname(resolve(String(spaDir)));
}
