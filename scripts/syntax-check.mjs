/**
 * scripts/syntax-check.mjs
 * 递归对 core/、assets/、scripts/ 与根入口执行 node --check，并扫描硬编码本机路径。
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ROOT = process.cwd();
const SCAN_DIRS = ["core", "assets", "scripts"];
const ROOT_FILES = ["mcp-server.mjs", "spa-sidecar.mjs"];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      walk(full, out);
    } else if (/\.(mjs|js|cjs)$/i.test(ent.name)) {
      out.push(full);
    }
  }
  return out;
}

const files = [
  ...ROOT_FILES.map((f) => path.join(ROOT, f)).filter((f) => fs.existsSync(f)),
  ...SCAN_DIRS.flatMap((d) => walk(path.join(ROOT, d)))
];

let checked = 0;
const pathHits = [];
const LOCAL_PATH_RE = /C:\\Users\\|C:\/Users\//i;

for (const file of files) {
  execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  checked++;
  const rel = path.relative(ROOT, file).replace(/\\/g, "/");
  // 测试文件和本扫描脚本自身允许包含示例路径模式
  if (!rel.endsWith(".test.mjs") && rel !== "scripts/syntax-check.mjs" && !rel.startsWith("scripts/")) {
    const txt = fs.readFileSync(file, "utf8");
    if (LOCAL_PATH_RE.test(txt)) {
      pathHits.push(rel);
    }
  }
}

if (pathHits.length > 0) {
  console.error("HARDCODED_LOCAL_PATH:", pathHits.join(", "));
  process.exit(1);
}

console.log(`syntax-check PASS: ${checked} files checked, 0 hardcoded C:\\Users\\ paths.`);
