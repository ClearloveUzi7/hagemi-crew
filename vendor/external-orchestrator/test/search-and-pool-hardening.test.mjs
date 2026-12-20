// search-and-pool-hardening.test.mjs
// 覆盖两个根因修复：
// 1) execSearchFiles：async 非阻塞遍历 + 硬预算 + 一律跳过 symlink/junction + limitReason
// 2) process-pool.startModule：单飞（single-flight）+ 子进程 owner 校验 + 失败清理
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { runWorkerTool } from "../lib/worker-tools.mjs";
import { getDirMtimeSnapshotAsync } from "../lib/guard-snapshot.mjs";
import { createProcessPool } from "../../../core/process-pool.mjs";
import { mkTmp, rmTmp, sleep, isAlive } from "./helpers.mjs";

const WORKER_TOOLS_SRC = fs.readFileSync(
  path.resolve("vendor/external-orchestrator/lib/worker-tools.mjs"),
  "utf8"
);

function makeWorkDir(t, prefix = "eo-search-") {
  const dir = mkTmp(prefix);
  t.after(() => rmTmp(dir));
  return dir;
}

function search(workDir, args, workerConfig = undefined) {
  return runWorkerTool({
    name: "search_files",
    args,
    cwd: workDir,
    mode: "readonly",
    workerConfig,
  });
}

// ---------- 1) search_files ----------

test("search_files: 正常匹配并保留兼容字段（query/count/truncated/matches）", async (t) => {
  const dir = makeWorkDir(t);
  fs.mkdirSync(path.join(dir, "sub"), { recursive: true });
  fs.writeFileSync(path.join(dir, "a.txt"), "needle alpha\nother line\n", "utf8");
  fs.writeFileSync(path.join(dir, "sub", "b.txt"), "second NEEDLE line\n", "utf8");
  fs.writeFileSync(path.join(dir, "c.txt"), "no match here\n", "utf8");
  // 跳过目录不得命中
  fs.mkdirSync(path.join(dir, ".git"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".git", "hidden.txt"), "needle in git\n", "utf8");
  fs.mkdirSync(path.join(dir, "node_modules"), { recursive: true });
  fs.writeFileSync(path.join(dir, "node_modules", "dep.txt"), "needle in nm\n", "utf8");

  const res = await search(dir, { query: "needle", path: "." });
  assert.equal(res.query, "needle");
  assert.equal(res.count, 2);
  assert.equal(res.truncated, false);
  assert.equal(res.limited, false);
  assert.equal(res.limitReason, null);
  assert.equal(res.matches.length, 2);
  const files = res.matches.map((m) => m.file).sort();
  assert.deepEqual(files, ["a.txt", "sub/b.txt"]);
  for (const m of res.matches) {
    assert.equal(typeof m.line, "number");
    assert.equal(typeof m.text, "string");
  }
});

test("search_files: 命中数达上限 → limitReason=max_matches", async (t) => {
  const dir = makeWorkDir(t, "eo-search-many-");
  for (let i = 0; i < 60; i++) {
    fs.writeFileSync(path.join(dir, `f${i}.txt`), `needle line ${i}\n`, "utf8");
  }
  const res = await search(dir, { query: "needle" });
  assert.equal(res.count, 40);
  assert.equal(res.truncated, true);
  assert.equal(res.limited, true);
  assert.equal(res.limitReason, "max_matches");
});

test("search_files: 文件数预算超限 → limitReason=max_files", async (t) => {
  const dir = makeWorkDir(t, "eo-search-files-");
  for (let i = 0; i < 12; i++) {
    fs.writeFileSync(path.join(dir, `f${i}.txt`), `needle line ${i}\n`, "utf8");
  }
  const res = await search(dir, { query: "needle", max_files: 3 });
  assert.equal(res.truncated, true);
  assert.equal(res.limited, true);
  assert.equal(res.limitReason, "max_files");
  assert.ok(res.count <= 3, `count=${res.count} 不应超过 max_files 预算`);
});

test("search_files: 字节预算超限 → limitReason=max_bytes", async (t) => {
  const dir = makeWorkDir(t, "eo-search-bytes-");
  const body = "needle " + "x".repeat(200) + "\n";
  for (let i = 0; i < 5; i++) {
    fs.writeFileSync(path.join(dir, `f${i}.txt`), body, "utf8");
  }
  const res = await search(dir, { query: "needle", max_bytes: 120 });
  assert.equal(res.truncated, true);
  assert.equal(res.limitReason, "max_bytes");
  assert.ok(res.count <= 1, `count=${res.count} 不应超过字节预算`);
});

test("search_files: 预算参数只能收紧，不能突破模块级硬上限", async (t) => {
  const dir = makeWorkDir(t, "eo-search-clamp-");
  fs.writeFileSync(path.join(dir, "a.txt"), "needle\n", "utf8");
  // 传入超大 max_files 也不能放宽（仍受 MAX_SCAN_FILES=5000 约束，本用例验证不报错且行为正常）
  const res = await search(dir, { query: "needle", max_files: 999999, max_bytes: 999999999, max_ms: 999999 });
  assert.equal(res.count, 1);
  assert.equal(res.limitReason, null);
});

test("search_files: 一律跳过符号链接/junction（含 allowOutside=true）且环路不死循环", async (t) => {
  const dir = makeWorkDir(t, "eo-search-link-");
  const outside = makeWorkDir(t, "eo-search-outside-");
  fs.writeFileSync(path.join(dir, "normal.txt"), "needle inside\n", "utf8");
  fs.writeFileSync(path.join(outside, "secret.txt"), "needle-outside\n", "utf8");

  // 目录 junction / symlink（无权限则退化为源码静态断言）
  try {
    fs.symlinkSync(outside, path.join(dir, "linked-outside"), process.platform === "win32" ? "junction" : "dir");
  } catch { /* ignore */ }
  // 自环 junction（若无环路防护会无限递归）
  try {
    fs.symlinkSync(dir, path.join(dir, "loop-back"), process.platform === "win32" ? "junction" : "dir");
  } catch { /* ignore */ }
  // 文件 symlink
  try {
    fs.symlinkSync(path.join(dir, "normal.txt"), path.join(dir, "alias.txt"), "file");
  } catch { /* 无权限忽略 */ }

  const res = await search(dir, { query: "needle-outside" }, { allowOutsideWorkspace: true });
  assert.equal(res.count, 0, "符号链接目录不得被遍历");
  const inside = await search(dir, { query: "needle" }, { allowOutsideWorkspace: true });
  assert.equal(inside.count, 1, "alias symlink 不得重复计数");
  assert.deepEqual(inside.matches.map((m) => m.file), ["normal.txt"]);

  // 无论是否有权限创建链接，源码层面必须始终 skip symlink 且含三类预算常量
  assert.match(WORKER_TOOLS_SRC, /MAX_SCAN_FILES\s*=\s*5000/);
  assert.match(WORKER_TOOLS_SRC, /MAX_SCAN_BYTES\s*=\s*64\s*\*\s*1024\s*\*\s*1024/);
  assert.match(WORKER_TOOLS_SRC, /MAX_SCAN_MS\s*=\s*8000/);
  const start = WORKER_TOOLS_SRC.indexOf("async function execSearchFiles");
  assert.ok(start > 0, "execSearchFiles 源码片段定位失败");
  // 仅截取 execSearchFiles 函数体（到下一个顶层函数声明为止）
  const rest = WORKER_TOOLS_SRC.slice(start + 10);
  const nextDecl = rest.search(/\n(?:export\s+)?(?:async\s+)?function\s/);
  const body = nextDecl > 0 ? rest.slice(0, nextDecl) : rest;
  assert.ok(body.includes("execSearchFiles") && body.includes("limitReason"), "execSearchFiles 函数体截取异常");
  assert.match(body, /lstat\(/, "必须用 lstat 判定条目类型");
  assert.match(body, /isSymbolicLink\(\)/, "必须显式跳过符号链接/junction");
  assert.match(body, /visitedDirs/, "必须记录已访问目录 realpath 防环路");
  assert.match(body, /setImmediate/, "必须周期性让出事件循环");
  assert.ok(!/readdirSync\(|statSync\(|readFileSync\(/.test(body), "不得使用同步 fs 遍历/读取");
  assert.match(WORKER_TOOLS_SRC, /case "search_files":\s*\n\s*return await execSearchFiles\(/);
});

test("search_files: walk 入口使用 lstat，根路径为符号链接/junction 时不跟随", async (t) => {
  // 静态断言：walk 入口必须是 lstat 且显式跳过根符号链接（不随 allowOutside 放宽）
  const src = WORKER_TOOLS_SRC;
  const walkStart = src.indexOf("async function walk(p)");
  assert.ok(walkStart > 0, "walk 源码片段定位失败");
  // walk 内部嵌套函数（checkBudget/scanFile/walk 自身）均为缩进声明，故只按顶层缩进截取
  const walkRest = src.slice(walkStart + 10);
  const nextDecl = walkRest.search(/\n(?:export\s+)?(?:async\s+)?function\s/);
  const walkBody = nextDecl > 0 ? walkRest.slice(0, nextDecl) : walkRest;
  assert.ok(walkBody.includes("await walk(targetPath)"), "walk 函数体截取异常");
  assert.match(walkBody, /fsp\.lstat\(p\)/, "walk 入口必须用 lstat 判定根路径类型");
  assert.ok(!/fsp\.stat\(/.test(walkBody), "walk 不得使用 fsp.stat 跟随符号链接");
  const lstatIdx = walkBody.indexOf("fsp.lstat(p)");
  const rootSymlinkIdx = walkBody.indexOf("if (stat.isSymbolicLink()) return;");
  const childWalkIdx = walkBody.indexOf("await walk(full)");
  assert.ok(rootSymlinkIdx > lstatIdx, "walk 在 lstat 之后必须显式跳过根符号链接/junction");
  assert.ok(childWalkIdx > rootSymlinkIdx, "根符号链接跳过必须早于目录递归");
  // 子项跳过逻辑保持不变
  assert.match(walkBody, /lst\.isSymbolicLink\(\)\)\s*continue/, "子项仍须 lstat 跳过符号链接");

  // 动态断言：搜索根路径本身是 junction/symlink 时必须 0 命中（无权限创建链接则只做静态断言）
  const dir = makeWorkDir(t, "eo-search-rootlink-");
  const outside = makeWorkDir(t, "eo-search-rootout-");
  fs.writeFileSync(path.join(outside, "secret.txt"), "needle-root-outside\n", "utf8");
  const rootLink = path.join(dir, "root-link");
  let linkOk = false;
  try {
    fs.symlinkSync(outside, rootLink, process.platform === "win32" ? "junction" : "dir");
    linkOk = true;
  } catch { /* 无权限则退化为静态断言 */ }
  if (!linkOk) return;
  assert.equal(fs.lstatSync(rootLink).isSymbolicLink(), true, "测试前置：根路径应为链接");
  const res = await search(dir, { query: "needle-root-outside", path: "root-link" }, { allowOutsideWorkspace: true });
  assert.equal(res.count, 0, "根路径为符号链接/junction 时不得进入其内部搜索");
});

// ---------- 3) 长任务不再拖死只读接口（事件循环让出） ----------

test("list_dir / getDirMtimeSnapshotAsync: 异步遍历并周期性让出事件循环", async (t) => {
  const dir = makeWorkDir(t, "eo-listdir-");
  for (let i = 0; i < 120; i++) {
    fs.writeFileSync(path.join(dir, `f${i}.txt`), "x", "utf8");
  }

  // 动态断言：list_dir 执行期间，已排队的 setImmediate 必须能在其完成前执行
  const order = [];
  const pending = runWorkerTool({
    name: "list_dir",
    args: { path: ".", max_depth: 1 },
    cwd: dir,
    mode: "readonly",
  }).then((r) => { order.push("list_dir"); return r; });
  await new Promise((r) => setImmediate(() => { order.push("immediate"); r(); }));
  const listed = await pending;
  assert.equal(listed.entries.length, 120);
  assert.equal(order[0], "immediate", "list_dir 不得同步阻塞事件循环");

  const snap = await getDirMtimeSnapshotAsync(dir);
  assert.equal(snap.files.size, 120);
  assert.equal(snap.truncated, false);

  // 静态断言：list_dir 与目录快照均使用异步 fs 并周期性 setImmediate
  const listStart = WORKER_TOOLS_SRC.indexOf("async function execListDir");
  assert.ok(listStart > 0, "execListDir 源码片段定位失败");
  const listRest = WORKER_TOOLS_SRC.slice(listStart + 10);
  const listNext = listRest.search(/\n(?:export\s+)?(?:async\s+)?function\s/);
  const listBody = listNext > 0 ? listRest.slice(0, listNext) : listRest;
  assert.match(listBody, /await fsp\.readdir\(/, "必须使用异步 readdir");
  assert.match(listBody, /setImmediate/, "必须周期性让出事件循环");
  assert.ok(!/readdirSync\(|statSync\(/.test(listBody), "list_dir 不得使用同步 fs");
  assert.match(WORKER_TOOLS_SRC, /case "list_dir":\s*\n\s*return await execListDir\(/);

  const guardSrc = fs.readFileSync(path.resolve("vendor/external-orchestrator/lib/guard-snapshot.mjs"), "utf8");
  const snapStart = guardSrc.indexOf("export async function getDirMtimeSnapshotAsync");
  assert.ok(snapStart > 0, "getDirMtimeSnapshotAsync 源码片段定位失败");
  const snapBody = guardSrc.slice(snapStart);
  assert.match(snapBody, /await fsp\.readdir\(/);
  assert.match(snapBody, /setImmediate/);
  assert.ok(!/readdirSync\(|statSync\(/.test(snapBody), "异步快照不得使用同步 fs");

  const gitStart = WORKER_TOOLS_SRC.indexOf("async function getGitStatusSnapshot");
  assert.ok(gitStart > 0, "getGitStatusSnapshot 应改为 async");
  const gitRest = WORKER_TOOLS_SRC.slice(gitStart + 10);
  const gitNext = gitRest.search(/\n(?:export\s+)?(?:async\s+)?function\s/);
  const gitBody = gitNext > 0 ? gitRest.slice(0, gitNext) : gitRest;
  assert.ok(!/spawnSync\(/.test(gitBody), "getGitStatusSnapshot 不得使用 spawnSync 阻塞事件循环");
  assert.match(gitBody, /execFileAsync\(/);
});


const PROCESS_POOL_SRC = fs.readFileSync(
  path.resolve("core/process-pool.mjs"),
  "utf8"
);

const STUB_MCP_SOURCE = `
import fs from "node:fs";
import readline from "node:readline";

const countFile = process.env.STUB_MCP_COUNT;
if (countFile) fs.appendFileSync(countFile, process.pid + "\\n");
const mode = process.env.STUB_MCP_MODE || "ok";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.method === "initialize") {
    if (mode === "reject") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: "stub reject" } }) + "\\n");
      return;
    }
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0", id: msg.id,
      result: { protocolVersion: "2024-11-05", capabilities: {}, serverInfo: { name: "stub", version: "0.0.1" } }
    }) + "\\n");
    return;
  }
  if (msg.id !== undefined) {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { ok: true, method: msg.method } }) + "\\n");
  }
});
`;

function setupStubPool(t) {
  const dir = mkTmp("eo-pool-stub-");
  const countFile = path.join(dir, "spawns.log");
  const srcDir = path.join(dir, "src");
  fs.mkdirSync(srcDir, { recursive: true });
  fs.writeFileSync(path.join(srcDir, "mcp-server.mjs"), STUB_MCP_SOURCE, "utf8");
  const prevCount = process.env.STUB_MCP_COUNT;
  const prevMode = process.env.STUB_MCP_MODE;
  process.env.STUB_MCP_COUNT = countFile;
  delete process.env.STUB_MCP_MODE;

  const pool = createProcessPool();
  pool.setSourcePath("external-orchestrator", srcDir);
  t.after(() => {
    try { pool.stopAll(); } catch {}
    if (prevCount === undefined) delete process.env.STUB_MCP_COUNT;
    else process.env.STUB_MCP_COUNT = prevCount;
    if (prevMode === undefined) delete process.env.STUB_MCP_MODE;
    else process.env.STUB_MCP_MODE = prevMode;
    rmTmp(dir);
  });
  const spawnPids = () => {
    if (!fs.existsSync(countFile)) return [];
    return fs.readFileSync(countFile, "utf8").split(/\r?\n/).filter(Boolean);
  };
  return { pool, dir, srcDir, countFile, spawnPids };
}

test("process-pool: startModule 并发调用单飞，只 spawn 一个子进程", async (t) => {
  const { pool, spawnPids } = setupStubPool(t);
  const id = "external-orchestrator";
  const [r1, r2, r3] = await Promise.all([pool.start(id), pool.start(id), pool.start(id)]);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(r3.ok, true);
  assert.equal(spawnPids().length, 1, "并发 start 必须复用同一启动 Promise，只拉起一次");
  assert.equal(pool.health().modules[id].status, "running");

  // 已 running 再 start 直接返回，不再 spawn
  const r4 = await pool.start(id);
  assert.equal(r4.ok, true);
  assert.equal(spawnPids().length, 1);
});

test("process-pool: owner 校验——旧子进程退出不覆盖新进程状态", async (t) => {
  const { pool, spawnPids } = setupStubPool(t);
  const id = "external-orchestrator";
  const first = await pool.start(id);
  assert.equal(first.ok, true);
  const pidA = spawnPids()[0];
  assert.ok(pidA, "首次启动应写入 pid");

  // 停止后立刻重启：旧 child 的 exit 事件会在新 child 已就位后才派发
  pool.stop(id);
  assert.equal(pool.health().modules[id].status, "stopped");
  const second = await pool.start(id);
  assert.equal(second.ok, true);
  const pids = spawnPids();
  assert.equal(pids.length, 2, "重启应产生新子进程");
  assert.notEqual(pids[0], pids[1]);

  // 等旧子进程 exit 事件全部派发完毕，状态不得被旧事件写成 stopped
  await sleep(300);
  assert.equal(pool.health().modules[id].status, "running", "旧子进程退出不得覆盖新进程状态");
  const ping = await pool.sendRpc(id, "ping", {}, 3000);
  assert.equal(ping.ok, true, "新子进程 RPC 必须可用");
});

test("process-pool: 握手失败时清理子进程与状态，degraded 后可重试", async (t) => {
  const { pool, spawnPids } = setupStubPool(t);
  const id = "external-orchestrator";
  process.env.STUB_MCP_MODE = "reject";
  const bad = await pool.start(id);
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, "initialize-rejected");
  assert.equal(pool.health().modules[id].status, "degraded");
  const badPid = Number(spawnPids()[0]);
  assert.ok(badPid > 0);
  await sleep(400);
  assert.equal(isAlive(badPid), false, "握手失败的子进程必须被回收");

  // 恢复后重新启动应成功（startingPromise 已清空，可再次启动）
  process.env.STUB_MCP_MODE = "ok";
  const good = await pool.start(id);
  assert.equal(good.ok, true);
  assert.equal(pool.health().modules[id].status, "running");
  assert.equal(spawnPids().length, 2);
});

test("process-pool: doStartModule catch 分支先记录 owner 再清理（否则状态卡在 starting）", () => {
  const startIdx = PROCESS_POOL_SRC.indexOf("async function doStartModule");
  assert.ok(startIdx > 0, "doStartModule 源码片段定位失败");
  const catchIdx = PROCESS_POOL_SRC.indexOf("} catch (err) {", startIdx);
  assert.ok(catchIdx > startIdx, "doStartModule 的 catch(err) 分支定位失败");
  const tailIdx = PROCESS_POOL_SRC.indexOf("return { ok: false, reason: err.message };", catchIdx);
  assert.ok(tailIdx > catchIdx, "catch 分支返回值定位失败");
  const catchBody = PROCESS_POOL_SRC.slice(catchIdx, tailIdx);

  // 1) owner 必须在清理前采样
  const ownedIdx = catchBody.indexOf("const owned = ownsState()");
  assert.ok(ownedIdx >= 0, "catch 分支必须先记录 const owned = ownsState()");
  const cleanupIdx = catchBody.indexOf("mod.process = null");
  assert.ok(cleanupIdx > ownedIdx, "owner 采样必须早于 mod.process 清理");
  assert.ok(
    catchBody.indexOf("terminateChild(child, rl)") > ownedIdx,
    "owner 采样必须早于 terminateChild 清理"
  );

  // 2) 清理后按 owned 更新 degraded/healthScore/lastError/日志（不得再调 ownsState()）
  assert.ok(!/if\s*\(\s*ownsState\(\)/.test(catchBody), "清理后不得再调用 ownsState() 判定归属");
  const guardIdx = catchBody.indexOf("if (owned) {");
  assert.ok(guardIdx > cleanupIdx, "degraded 状态更新必须由清理前采样的 owned 控制");
  const guarded = catchBody.slice(guardIdx);
  for (const field of ["status = 'degraded'", "degraded = true", "healthScore = 0", "lastError = err.message", "log('START-FAIL'"]) {
    assert.ok(guarded.includes(field), `owned 分支必须更新 ${field}`);
  }

  // 3) 回归护栏：错误信息仍原样回传（含 return 语句本身）
  const withReturn = PROCESS_POOL_SRC.slice(catchIdx, tailIdx + "return { ok: false, reason: err.message };".length);
  assert.match(withReturn, /return \{ ok: false, reason: err\.message \};/);
});
