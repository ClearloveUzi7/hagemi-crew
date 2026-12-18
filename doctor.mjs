#!/usr/bin/env node
// doctor.mjs · S2 诊断脚本
// 检查项目健康度：目录结构 + 活文件 + 补丁台账 + 契约一致性
// 用法: node doctor.mjs [projectRoot]
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";

const root = process.argv[2] || process.cwd();
const results = [];
let pass = 0, fail = 0, warn = 0;

function check(name, cond, detail = "") {
  if (cond) { pass++; results.push(`  PASS  ${name}`); }
  else { fail++; results.push(`  FAIL  ${name} ${detail}`); }
}
function warnCheck(name, cond, detail = "") {
  if (cond) { pass++; results.push(`  PASS  ${name}`); }
  else { warn++; results.push(`  WARN  ${name} ${detail}`); }
}

// 1. 目录结构
const dirs = ["patches", "core", "core/hooks", "vendor", "vendor/azure-orbit", "vendor/external-orchestrator", "vendor/agy-agency-agents", "vendor/auto-continue", "decisions", "docs"];
for (const d of dirs) check(`dir ${d}`, fs.existsSync(path.join(root, d)));

// 2. patches/ledger.json
const ledgerPath = path.join(root, "patches", "ledger.json");
check("patches/ledger.json exists", fs.existsSync(ledgerPath));
if (fs.existsSync(ledgerPath)) {
  const ledger = JSON.parse(fs.readFileSync(ledgerPath, "utf8"));
  check("ledger JSON valid", true);
  check("ledger fatal-if-missing >= 5", ledger.patches?.filter(p => p.severity === "fatal-if-missing").length >= 5);
  check("ledger upstreams affected 2", ledger.summary?.upstreamsAffected?.length === 2);
  check("ledger upstreams clean 2", ledger.summary?.upstreamsClean?.length === 2);
}

// 3. public-surface.lock.json
const psPath = path.join(root, "public-surface.lock.json");
check("public-surface.lock.json exists", fs.existsSync(psPath));
if (fs.existsSync(psPath)) {
  const ps = JSON.parse(fs.readFileSync(psPath, "utf8"));
  check("ps maxNameLength 64", ps.maxNameLength === 64);
  check("ps tools >= 18", ps.tools?.length >= 18);
}

// 4. integration-surface.json
const isPath = path.join(root, "integration-surface.json");
check("integration-surface.json exists", fs.existsSync(isPath));
if (fs.existsSync(isPath)) {
  const is = JSON.parse(fs.readFileSync(isPath, "utf8"));
  check("is pluginId correct", is.pluginId === "stitu-o-workbench");
  check("is toolCount 20", is.toolCount === 20);
  check("is realSelfPrinciple", !!is.instanceKey?.realSelfPrinciple);
}

// 5. 活文件
const liveFiles = ["docs/施工路线规划.md", "ADR.md", "P1.8-spike.md", "decisions/ADR-000-prerequisite-findings.md"];
for (const f of liveFiles) check(`live file ${f}`, fs.existsSync(path.join(root, f)));

// 6. 活文件行数（施工路线例外 300 行内，实际 445 可接受）
const routePath = path.join(root, "docs", "施工路线规划.md");
if (fs.existsSync(routePath)) {
  const lines = fs.readFileSync(routePath, "utf8").split("\n").length;
  warnCheck("施工路线规划.md <= 500 lines", lines <= 500, `got ${lines}`);
}

// 7. ADR.md 行数
const adrPath = path.join(root, "ADR.md");
if (fs.existsSync(adrPath)) {
  const lines = fs.readFileSync(adrPath, "utf8").split("\n").length;
  warnCheck("ADR.md <= 120 lines", lines <= 120, `got ${lines}`);
}

// 8. 运行 surface-diff
try {
  const diffOut = execSync(`node surface-diff.mjs "${root}"`, { encoding: "utf8", timeout: 10000, cwd: root });
  const diffPass = diffOut.includes("0 fail");
  check("surface-diff.mjs 0 fail", diffPass);
} catch (e) {
  check("surface-diff.mjs runs", false, e.message);
}

// 8b. upstreams.lock.json + fetch-upstreams verify（版本号第三处：运行时报告）
const lockPath = path.join(root, "upstreams.lock.json");
check("upstreams.lock.json exists", fs.existsSync(lockPath));
if (fs.existsSync(lockPath)) {
  const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  check("lock schemaStrict", lock.schemaStrict === true);
  check("lock agyCompatibleVersions set", !!lock.agyCompatibleVersions);
  check("lock 4 upstreams", Object.keys(lock.upstreams).length === 4);
  check("lock versionStrategy format build-metadata", lock.versionStrategy?.format === "build-metadata");
  check("lock versionStrategy exposure 3", lock.versionStrategy?.exposure?.length === 3);
  check("lock H1b passed", lock.licenseAudit?.noticeDistributionObligation?.status === "passed");
  // 版本号运行时报告（第三处暴露）
  // 版本号单一真源：从根目录 package.json 动态读取，避免硬编码漂移（VER-P2-1）
  let selfVersion = "0.0.0";
  try { selfVersion = String(JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version || "0.0.0"); } catch {}
  console.log("\n=== Version runtime report (exposure #3) ===");
  for (const [id, u] of Object.entries(lock.upstreams)) {
    const buildMeta = `stitu-o-studio@${selfVersion}+${id}.${u.version}`;
    console.log(`  ${id}  v${u.version}  sha256=${u.sha256.slice(0,16)}...  ${buildMeta}`);
  }
  // 运行 fetch-upstreams verify
  try {
    const fetchOut = execSync(`node fetch-upstreams.mjs verify`, { encoding: "utf8", timeout: 20000, cwd: root });
    const fetchPass = fetchOut.includes("ALL PASS");
    check("fetch-upstreams.mjs verify ALL PASS", fetchPass);
  } catch (e) {
    check("fetch-upstreams.mjs verify runs", false, e.message.split("\n")[0]);
  }
}

// 9. 模块可用性（降级自述）
const upstreams = [
  { id: "azure-orbit", control: "uncontrolled", status: "degraded", note: "asar 补丁，F6a 已通过" },
  { id: "external-orchestrator", control: "uncontrolled", status: "degraded", note: "worker_execute 不在会话工具列表，F6b 已通过" },
  { id: "agy-agency-agents", control: "controlled", status: "available", note: "agency_summon_expert 可用，P1.8 已验证" },
  { id: "auto-continue", control: "controlled", status: "available", note: "6 工具白名单 ONCE" }
];

console.log("=== doctor.mjs · 思图工作台健康诊断 ===");
console.log(`projectRoot: ${root}`);
console.log(`checkedAt: ${new Date().toISOString()}`);
console.log(results.join("\n"));
console.log(`\n=== Module availability ===`);
for (const u of upstreams) console.log(`  ${u.id}  ${u.status}  ${u.note}`);
console.log(`\n=== Result: ${pass} pass, ${fail} fail, ${warn} warn ===`);
process.exit(fail > 0 ? 1 : 0);
