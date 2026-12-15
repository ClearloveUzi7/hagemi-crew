import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("Wave1 P0: createDesktopPatchBat uses UTF-8 + chcp 65001", () => {
  const src = fs.readFileSync(path.join(ROOT, "lib/orbit-store.mjs"), "utf8");
  assert.ok(src.includes("chcp 65001 >nul"));
  assert.ok(!src.includes('encoding: "ascii"'));
});

test("Wave1 P0: anthropic translator guards JSON.parse and caps inlineData", () => {
  const src = fs.readFileSync(path.join(ROOT, "runtime/dist/proxy/translators/anthropic.js"), "utf8");
  assert.ok(src.includes("chars omitted"));
  assert.ok(src.includes("_raw: originalArgs"));
  assert.ok(src.includes("512 * 1024"));
});
