/**
 * scripts/sync-live.mjs
 * 将仓库 plugin/ 镜像安全同步到本机 Antigravity 插件运行目录，
 * 自动保留 AGY Market 回执、运行态配置、数据目录与本地补丁。
 *
 * 用法：
 *   node scripts/sync-live.mjs             # 同步到默认安装目录
 *   node scripts/sync-live.mjs --dry-run   # 仅预览将要覆盖/保留的文件
 *   node scripts/sync-live.mjs --target <dir>
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "plugin");

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const targetIdx = args.indexOf("--target");
const customTarget = targetIdx >= 0 ? args[targetIdx + 1] : "";
const DST = path.resolve(
  customTarget ||
    process.env.HAGEMI_LIVE_PLUGIN_DIR ||
    path.join(os.homedir(), ".gemini", "config", "plugins", "hagemi-crew"),
);

// 相对路径（统一正斜杠）：若运行目录中已存在，则严格保留不覆盖
const PRESERVE_IF_EXISTS = new Set([
  ".agy-market-receipt.json",
  "runtime.json",
  "vendor/auto-continue/config.json",
  "vendor/azure-orbit/runtime/dist/proxy/subagentRouting.js",
]);

const PRESERVE_DIR_PREFIXES = [
  "vendor/external-orchestrator/data",
  "vendor/azure-orbit/data",
];

function toPosix(rel) {
  return rel.split(path.sep).join("/");
}

function isPreservedDir(relPosix) {
  return PRESERVE_DIR_PREFIXES.some(
    (p) => relPosix === p || relPosix.startsWith(`${p}/`),
  );
}

if (!fs.existsSync(SRC)) {
  console.error(`[sync-live] 源镜像不存在：${SRC}（请先运行 node core/assemble.mjs）`);
  process.exit(1);
}

if (!fs.existsSync(DST) && !dryRun) {
  fs.mkdirSync(DST, { recursive: true });
}

let copied = 0;
let unchanged = 0;
let preserved = 0;
const deferredManifests = [];

function syncSingleFile(srcPath, dstPath, relPosix) {
  if (PRESERVE_IF_EXISTS.has(relPosix) && fs.existsSync(dstPath)) {
    preserved++;
    return;
  }
  if (fs.existsSync(dstPath)) {
    const a = fs.readFileSync(srcPath);
    const b = fs.readFileSync(dstPath);
    if (a.equals(b)) {
      unchanged++;
      return;
    }
  }
  copied++;
  if (dryRun) {
    if (copied <= 20) console.log(`[dry-run] COPY ${relPosix}`);
  } else {
    fs.mkdirSync(path.dirname(dstPath), { recursive: true });
    fs.copyFileSync(srcPath, dstPath);
  }
}

function walk(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const srcPath = path.join(dir, ent.name);
    const rel = path.relative(SRC, srcPath);
    const relPosix = toPosix(rel);
    if (isPreservedDir(relPosix)) {
      preserved++;
      continue;
    }
    const dstPath = path.join(DST, rel);
    if (ent.isDirectory()) {
      if (!dryRun && !fs.existsSync(dstPath)) {
        fs.mkdirSync(dstPath, { recursive: true });
      }
      walk(srcPath);
      continue;
    }
    // 最后写入 plugin.json，防止同步中途触发宿主热重载撕裂文件
    if (relPosix === "plugin.json") {
      deferredManifests.push({ srcPath, dstPath, relPosix });
      continue;
    }
    syncSingleFile(srcPath, dstPath, relPosix);
  }
}

walk(SRC);
for (const item of deferredManifests) {
  syncSingleFile(item.srcPath, item.dstPath, item.relPosix);
}
console.log(
  JSON.stringify(
    {
      ok: true,
      dryRun,
      src: SRC,
      dst: DST,
      copied,
      unchanged,
      preserved,
    },
    null,
    2,
  ),
);
