/**
 * scripts/check-agy-plugin.mjs
 * 发版门禁：探测本机 agy CLI 并对 plugin/ 执行严格校验。
 * - 纯 ESM，无外部依赖。
 * - 缺 agy 时默认打印 SKIP 并退出 0；带 --strict-agy 时打印错误并退出非 0。
 * - 校验失败传播非 0。
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const strictAgy = process.argv.includes("--strict-agy");

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

function findOnPath(names) {
  const pathVar = process.env.PATH || "";
  const dirs = pathVar.split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const name of names) {
      const full = path.join(dir, name);
      if (isFile(full)) return full;
    }
  }
  return null;
}

function detectAgy() {
  const isWin = process.platform === "win32";
  const exts = isWin
    ? (process.env.PATHEXT || ".EXE;.CMD;.BAT;.COM").split(";").filter(Boolean).map((e) => e.toLowerCase())
    : [""];
  const baseNames = isWin ? exts.map((e) => `agy${e}`) : ["agy"];
  const hit = findOnPath(baseNames);
  if (hit) return hit;
  // 已知本机安装位置兜底（README/文档记录：C:\Users\<user>\.local\bin\agy.exe）
  const home = process.env.USERPROFILE || process.env.HOME || "";
  if (home) {
    const candidates = isWin
      ? exts.map((e) => path.join(home, ".local", "bin", `agy${e}`))
      : [path.join(home, ".local", "bin", "agy")];
    for (const c of candidates) {
      if (isFile(c)) return c;
    }
  }
  return null;
}

function runAgy(agyPath, args) {
  const res = spawnSync(agyPath, args, {
    cwd: ROOT,
    encoding: "utf8",
    shell: false,
    timeout: 60000
  });
  return {
    status: res.status === null ? -1 : res.status,
    stdout: String(res.stdout || ""),
    stderr: String(res.stderr || ""),
    error: res.error ? res.error.message : ""
  };
}

const agy = detectAgy();
if (!agy) {
  const msg = "[agy-validate] SKIP: 未在本机探测到 agy CLI（PATH/PATHEXT 及 ~/.local/bin 均未命中）。";
  if (strictAgy) {
    console.error("[agy-validate] ERROR: --strict-agy 已启用，但未找到 agy CLI，无法执行 plugin 严格校验。");
    process.exit(1);
  }
  console.log(msg);
  process.exit(0);
}

console.log(`[agy-validate] 使用 agy: ${agy}`);

// 1) 先探测子命令语法是否被本机 agy 接受
const candidates = [
  ["plugin", "validate", "plugin", "--strict"],
  ["plugin", "validate", "plugin"],
  ["plugin", "validate", "--strict"]
];

let chosen = null;
let last = null;
for (const args of candidates) {
  const r = runAgy(agy, args);
  const combined = `${r.stdout}\n${r.stderr}`;
  const usageError = r.status !== 0 && /unknown (command|option|argument)|invalid|usage:|unexpected argument/i.test(combined);
  last = { args, r };
  if (!usageError) {
    chosen = { args, r };
    break;
  }
  console.log(`[agy-validate] 语法探测未通过: agy ${args.join(" ")} -> exit ${r.status}`);
}

if (!chosen) {
  console.error(`[agy-validate] ERROR: 所有候选命令均无法执行（最后一次 exit ${last.r.status}）。`);
  if (last.r.stdout) console.error(last.r.stdout.trim());
  if (last.r.stderr) console.error(last.r.stderr.trim());
  process.exit(last.r.status !== 0 ? last.r.status : 1);
}

const { args, r } = chosen;
console.log(`[agy-validate] 执行命令: agy ${args.join(" ")} (cwd: ${ROOT})`);
if (r.stdout.trim()) console.log(r.stdout.trim());
if (r.stderr.trim()) console.error(r.stderr.trim());
console.log(`[agy-validate] 退出码: ${r.status}${r.error ? ` (error: ${r.error})` : ""}`);

if (r.status !== 0) {
  console.error("[agy-validate] FAIL: agy plugin validate 校验未通过。");
  process.exit(r.status || 1);
}
console.log("[agy-validate] PASS: agy plugin validate 通过。");
process.exit(0);
