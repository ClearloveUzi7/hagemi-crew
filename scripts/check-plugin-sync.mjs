import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const PLUGIN = join(ROOT, "plugin");
const TARGETS = [
  "stitu_console.html",
  "assets",
  "core",
];
const SKIP = /(\.test\.mjs$|\.bak|\.backup|\.tmp$|__pycache__|\.pyc$)/i;

function sha256(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function collectFiles(relPath) {
  const full = join(ROOT, relPath);
  if (!existsSync(full)) return [];
  if (statSync(full).isFile()) return [relPath];
  const out = [];
  for (const entry of readdirSync(full, { withFileTypes: true })) {
    const childRel = join(relPath, entry.name);
    if (SKIP.test(childRel)) continue;
    if (entry.isDirectory()) out.push(...collectFiles(childRel));
    else out.push(childRel);
  }
  return out;
}

const drifted = [];
for (const t of TARGETS) {
  for (const rel of collectFiles(t)) {
    const src = join(ROOT, rel);
    const dst = join(PLUGIN, rel);
    if (!existsSync(dst)) {
      drifted.push(`MISSING in plugin/: ${rel}`);
      continue;
    }
    if (sha256(src) !== sha256(dst)) {
      drifted.push(`DRIFTED: ${relative(ROOT, src)} != ${relative(ROOT, dst)}`);
    }
  }
}

if (drifted.length) {
  console.error("plugin-sync FAIL (run `node core/assemble.mjs` to sync):\n" + drifted.join("\n"));
  process.exit(1);
}
console.log("plugin-sync PASS: root and plugin/ mirror are byte-identical.");
