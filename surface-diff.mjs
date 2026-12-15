#!/usr/bin/env node
// surface-diff.mjs · S2 契约一致性审计
// 对空 upstreams 可执行，验证契约 schema 与目录结构一致
// 用法: node surface-diff.mjs [projectRoot]
import fs from "node:fs";
import path from "node:path";

const root = process.argv[2] || process.cwd();
const results = [];
let pass = 0, fail = 0;

function check(name, cond, detail = "") {
  if (cond) { pass++; results.push(`  PASS  ${name}`); }
  else { fail++; results.push(`  FAIL  ${name} ${detail}`); }
}

// 1. 目录结构
const dirs = ["patches", "core", "core/hooks", "vendor", "vendor/azure-orbit", "vendor/external-orchestrator", "vendor/agy-agency-agents", "vendor/auto-continue", "decisions", "docs"];
for (const d of dirs) {
  check(`dir ${d}`, fs.existsSync(path.join(root, d)));
}

// 2. patches/ledger.json
const ledgerPath = path.join(root, "patches", "ledger.json");
check("patches/ledger.json exists", fs.existsSync(ledgerPath));
if (fs.existsSync(ledgerPath)) {
  try {
    const ledger = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
    check("ledger schema 1.0", ledger.schema === "1.0");
    check("ledger has patches array", Array.isArray(ledger.patches));
    check("ledger patches >= 8", ledger.patches.length >= 8, `got ${ledger.patches?.length}`);
    check("ledger has fatal-if-missing", ledger.patches?.filter(p => p.severity === "fatal-if-missing").length >= 5);
    check("ledger has fetchRule", !!ledger.fetchRule);
    check("ledger has rollbackRule", !!ledger.rollbackRule);
  } catch (e) { check("ledger JSON parse", false, e.message); }
}

// 3. public-surface.lock.json
const psPath = path.join(root, "public-surface.lock.json");
check("public-surface.lock.json exists", fs.existsSync(psPath));
if (fs.existsSync(psPath)) {
  try {
    const ps = JSON.parse(fs.readFileSync(psPath, "utf8"));
    check("ps schema 1.0", ps.schema === "1.0");
    check("ps maxNameLength 64", ps.maxNameLength === 64);
    check("ps tools >= 18", ps.tools?.length >= 18, `got ${ps.tools?.length}`);
    check("ps toolPrefix so_", ps.toolPrefix === "so_");
    // 64 字符上限验证
    const tooLong = ps.tools?.filter(t => t.name.length > 64) || [];
    check("all tool names <= 64 chars", tooLong.length === 0, `too long: ${tooLong.map(t=>t.name).join(",")}`);
  } catch (e) { check("ps JSON parse", false, e.message); }
}

// 4. integration-surface.json
const isPath = path.join(root, "integration-surface.json");
check("integration-surface.json exists", fs.existsSync(isPath));
if (fs.existsSync(isPath)) {
  try {
    const is = JSON.parse(fs.readFileSync(isPath, "utf8"));
    check("is pluginId stitu-o-workbench", is.pluginId === "stitu-o-workbench");
    check("is toolCount 20", is.toolCount === 20);
    check("is processModel hybrid", is.processModel === "hybrid");
    check("is upstreams 4", is.upstreams?.length === 4);
    check("is has realSelfPrinciple", !!is.instanceKey?.realSelfPrinciple);
  } catch (e) { check("is JSON parse", false, e.message); }
}

// 5. 活文件
const liveFiles = ["docs/施工路线规划.md", "ADR.md", "P1.8-spike.md"];
for (const f of liveFiles) {
  check(`live file ${f} exists`, fs.existsSync(path.join(root, f)));
}

console.log("=== surface-diff.mjs · S2 契约一致性审计 ===");
console.log(`projectRoot: ${root}`);
console.log(results.join("\n"));
console.log(`\n=== Result: ${pass} pass, ${fail} fail ===`);
process.exit(fail > 0 ? 1 : 0);
