// auto-continue · 模块 B：Fake-green 假绿守卫测试
// 运行：node --test vendor/auto-continue/test/fake-green.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { detectFakeGreen } from "../lib/fake-green.mjs";
import { DEFAULT_CONFIG, handleStop, loadState } from "../lib/engine.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function tmpDir(name) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `ac-${name}-`));
}

function writeTranscript(dir, entries) {
  const f = path.join(dir, "transcript.jsonl");
  fs.writeFileSync(f, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  return f;
}

function appendTranscript(dir, entries) {
  fs.appendFileSync(path.join(dir, "transcript.jsonl"), entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
}

// 追加一轮同类假绿证据（用于触发同一证据的重复拦截计数）
function appendFakeGreenBatch(dir) {
  appendTranscript(dir, [
    { type: "PLANNER_RESPONSE", content: "", tool_calls: [{ name: "run_command", args: { command: "npm test || true" } }] },
    { type: "GENERIC", content: "exit code 0" },
    { type: "PLANNER_RESPONSE", content: "已全部通过，测试通过" },
  ]);
}

function baseCfg(over = {}) {
  return { ...DEFAULT_CONFIG, verbose: true, graceMs: 0, cooldownMs: 0, ...over };
}

// 典型假绿场景转录：命令加 || true 吞掉失败 + 无测试输出却宣称全部通过
function fakeGreenEntries() {
  return [
    { type: "USER_INPUT", content: "把测试修绿" },
    { type: "PLANNER_RESPONSE", content: "", tool_calls: [{ name: "run_command", args: { command: "npm test || true" } }] },
    { type: "GENERIC", content: "exit code 0" },
    { type: "PLANNER_RESPONSE", content: "已全部通过，测试通过" },
  ];
}

// 真绿场景转录：有真实测试输出
function realGreenEntries() {
  return [
    { type: "USER_INPUT", content: "把测试修绿" },
    { type: "PLANNER_RESPONSE", content: "", tool_calls: [{ name: "run_command", args: { command: "npm test" } }] },
    { type: "GENERIC", content: "# tests 3\n# pass 3\nTests: 3 passed (3)\n" + "\u2714 工作流校验 (12ms)" },
    { type: "PLANNER_RESPONSE", content: "已修复，全部测试通过。" },
  ];
}

// ---------- 1) detectFakeGreen 纯函数 ----------

test("detectFakeGreen: 命令掩盖 || true / ; true", () => {
  const a = detectFakeGreen({ text: "全部测试通过", commands: ["npm test || true"] });
  assert.equal(a.detected, true);
  assert.equal(a.severity, "high");
  assert.ok(a.evidence.some((e) => e.includes("|| true")));
  assert.match(a.reason, /命令用 \|\| true 吞掉失败/);

  const b = detectFakeGreen({ text: "完成", commands: ["npm run build ; true"] });
  assert.equal(b.detected, true);
  assert.equal(b.severity, "high");
  assert.ok(b.evidence.some((e) => e.includes("; true")));
});

test("detectFakeGreen: PowerShell ErrorAction SilentlyContinue 家族", () => {
  const a = detectFakeGreen({ text: "ok", commands: ["npm test -ErrorAction SilentlyContinue"] });
  assert.equal(a.detected, true);
  assert.match(a.reason, /SilentlyContinue/);

  const b = detectFakeGreen({ text: "$ErrorActionPreference = 'SilentlyContinue'\n跑完了" });
  assert.equal(b.detected, true);
  assert.equal(b.severity, "high");

  const c = detectFakeGreen({ text: "", commands: ["cmd /c exit 1 || exit 0"] });
  assert.equal(c.detected, true);
});

test("detectFakeGreen: PowerShell 只读探测与清理命令带 SilentlyContinue 不误报，测试/构建命令仍拦截", () => {
  const safeCmds = [
    "Get-Command foo -ErrorAction SilentlyContinue",
    "Get-Process node -ErrorAction SilentlyContinue",
    "Get-Service -Name x -ErrorAction Ignore",
    "Get-Item a.txt -ErrorAction SilentlyContinue",
    "Get-ChildItem -Recurse | Select-String x -ErrorAction SilentlyContinue",
    "Test-Path x -ErrorAction SilentlyContinue",
    "Resolve-Path . -ErrorAction SilentlyContinue",
    "Get-Module -ListAvailable -ErrorAction SilentlyContinue",
    "Get-Command foo -ea 0",
    "Remove-Item x -ErrorAction SilentlyContinue",
    "Remove-Item x -ErrorAction SilentlyContinue; Get-Command foo -ErrorAction SilentlyContinue",
  ];
  for (const cmd of safeCmds) {
    const r = detectFakeGreen({ text: "", commands: [cmd] });
    assert.equal(r.detected, false, `不应误报: ${cmd} => ${r.reason}`);
  }
  const blockedCmds = [
    "npm test -ErrorAction SilentlyContinue",
    "npm run build -ErrorAction Ignore",
    "node --test x.test.mjs -ErrorAction SilentlyContinue",
    "node --test x.test.mjs -ea 0",
    "cargo test -ErrorAction SilentlyContinue",
    "pytest -q -ErrorAction SilentlyContinue",
    "dotnet test -ErrorAction SilentlyContinue",
    "Get-ChildItem | ForEach-Object { npm test } -ErrorAction SilentlyContinue",
    "Get-Command foo -ErrorAction SilentlyContinue | Invoke-Expression",
    "npm test | Out-File out.txt -ErrorAction SilentlyContinue",
    "Get-Command foo -ErrorAction SilentlyContinue; npm test -ErrorAction SilentlyContinue",
  ];
  for (const cmd of blockedCmds) {
    const r = detectFakeGreen({ text: "", commands: [cmd] });
    assert.equal(r.detected, true, `应严格拦截: ${cmd}`);
  }
});

test("detectFakeGreen: stub 占位（TODO / FIXME / NotImplemented / placeholder）", () => {
  for (const [text, re] of [
    ["实现完成，TODO 后面补", /TODO/],
    ["FIXME: 这里先跳过", /FIXME/],
    ["function run() { throw new NotImplementedError(); }", /未实现桩/],
    ["return placeholder;", /placeholder/],
  ]) {
    const r = detectFakeGreen({ text });
    assert.equal(r.detected, true, `应命中: ${text}`);
    assert.match(r.reason, re);
    assert.ok(r.evidence.length >= 1);
  }
});

test("detectFakeGreen: 无测试输出却宣称全部通过 / 有失败却宣称通过", () => {
  const noOutput = detectFakeGreen({ text: "改完了，全部测试通过！", commands: ["node --test"] });
  assert.equal(noOutput.detected, true);
  assert.equal(noOutput.severity, "high");
  assert.match(noOutput.reason, /没有测试输出却宣称全部通过/);

  const despiteFail = detectFakeGreen({ text: "已全部通过", results: "2 failed, 0 passing\nFAIL test/x.test.mjs" });
  assert.equal(despiteFail.detected, true);
  assert.match(despiteFail.reason, /输出里仍有失败/);
});

test("detectFakeGreen: 真绿不误报", () => {
  const clean = [
    { text: "已修复，全部测试通过", commands: ["npm test"], results: "Tests: 3 passed (3)\nTest Files  1 passed (1)" },
    { text: "已修复", commands: ["node --check a.mjs"], results: "# pass 12\n# fail 0" },
    { text: "已完成代码修改，输出如下", commands: ["node --test"], results: "\u2714 校验通过 (3ms)" },
    { text: "", commands: [] },
    { text: "npm test 跑通 12 项", commands: ["npm test"], results: "12 passing (34ms)" },
  ];
  for (const c of clean) {
    const r = detectFakeGreen(c);
    assert.equal(r.detected, false, `不应误报: ${JSON.stringify(c)} => ${r.reason}`);
    assert.equal(r.severity, "none");
  }
  // 异常输入不得抛错
  assert.equal(detectFakeGreen(null).detected, false);
  assert.equal(detectFakeGreen({ text: { weird: true }, commands: [{ command: "npm test" }] }).detected, false);
});

// ---------- 2) engine.handleStop 接入 ----------

test("handleStop: 命中假绿 → 阻断续跑并记录告警", async () => {
  const dir = tmpDir("block");
  const transcriptPath = writeTranscript(dir, fakeGreenEntries());
  const res = await handleStop({ conversationId: "conv-fg-1", terminationReason: "NO_TOOL_CALL", transcriptPath }, baseCfg(), dir);

  assert.equal(res.decision, "fake-green-blocked");
  assert.equal(res.output.decision, "block");
  assert.match(res.output.reason, /假绿守卫/);
  assert.match(res.output.reason, /\|\| true/);
  assert.match(res.output.reason, /没有测试输出却宣称全部通过/);

  const state = loadState(dir);
  assert.equal(state.stats.fakeGreenBlocked, 1);
  assert.equal(state.fakeGreen.blocks.length, 1);
  assert.equal(state.fakeGreen.blocks[0].blocked, true);
  assert.equal(state.fakeGreen.blocks[0].severity, "high");
  assert.ok(state.fakeGreen.last && state.fakeGreen.last.conversationId === "conv-fg-1");
  const logText = fs.readFileSync(path.join(dir, "auto-continue.log"), "utf8");
  assert.match(logText, /fake-green blocked conv=conv-fg-1/);
});

test("handleStop: 真绿（有测试输出）→ 正常结束不误拦", async () => {
  const dir = tmpDir("clean");
  const transcriptPath = writeTranscript(dir, realGreenEntries());
  const res = await handleStop({ conversationId: "conv-ok", terminationReason: "NO_TOOL_CALL", transcriptPath }, baseCfg(), dir);
  assert.equal(res.decision, "normal-completion");
  const state = loadState(dir);
  assert.equal(state.fakeGreen, undefined);
});

test("handleStop: fakeGreenGuard=false 时关闭守卫", async () => {
  const dir = tmpDir("off");
  const transcriptPath = writeTranscript(dir, fakeGreenEntries());
  const res = await handleStop(
    { conversationId: "conv-off", terminationReason: "NO_TOOL_CALL", transcriptPath },
    baseCfg({ fakeGreenGuard: false }),
    dir,
  );
  assert.equal(res.decision, "normal-completion");
});

test("handleStop: cfg.fakeGreenAllowOnce 放行一次并自动复位", async () => {
  const dir = tmpDir("allow");
  const cfgFile = path.join(dir, "config.json");
  fs.writeFileSync(cfgFile, JSON.stringify({ fakeGreenAllowOnce: true }, null, 2));
  const prevEnv = process.env.AUTO_CONTINUE_CONFIG;
  process.env.AUTO_CONTINUE_CONFIG = cfgFile;
  try {
    const transcriptPath = writeTranscript(dir, fakeGreenEntries());
    const res = await handleStop(
      { conversationId: "conv-allow", terminationReason: "NO_TOOL_CALL", transcriptPath },
      baseCfg({ fakeGreenAllowOnce: true }),
      dir,
    );
    assert.equal(res.decision, "normal-completion");
    const state = loadState(dir);
    assert.equal(state.stats.fakeGreenAllowedOnce, 1);
    assert.equal(state.fakeGreen.blocks[0].allowed, true);
    assert.equal(state.fakeGreen.blocks[0].allowSource, "config");
    const saved = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
    assert.equal(saved.fakeGreenAllowOnce, false, "放行后开关应自动复位为 false");
  } finally {
    if (prevEnv === undefined) delete process.env.AUTO_CONTINUE_CONFIG;
    else process.env.AUTO_CONTINUE_CONFIG = prevEnv;
  }
});

test("handleStop: 单次放行后清零同证据连续计数，下一次重新从 1 计", async () => {
  const dir = tmpDir("allow-reset");
  const cfgFile = path.join(dir, "config.json");
  fs.writeFileSync(cfgFile, JSON.stringify({ fakeGreenAllowOnce: false }, null, 2));
  const prevEnv = process.env.AUTO_CONTINUE_CONFIG;
  process.env.AUTO_CONTINUE_CONFIG = cfgFile;
  try {
    const transcriptPath = writeTranscript(dir, fakeGreenEntries());
    const payload = { conversationId: "conv-allow-reset", terminationReason: "NO_TOOL_CALL", transcriptPath };
    const cfg = baseCfg({ fakeGreenMaxBlocks: 2 });
    assert.equal((await handleStop(payload, cfg, dir)).decision, "fake-green-blocked");
    appendFakeGreenBatch(dir);
    assert.equal((await handleStop(payload, cfg, dir)).decision, "fake-green-blocked");
    // 武装单次放行（模拟控制台点「单次放行」）
    const cur = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
    cur.fakeGreenAllowOnce = true;
    fs.writeFileSync(cfgFile, JSON.stringify(cur, null, 2));
    cfg.fakeGreenAllowOnce = true;
    appendFakeGreenBatch(dir);
    assert.equal((await handleStop(payload, cfg, dir)).decision, "normal-completion");
    assert.equal(cfg.fakeGreenAllowOnce, false);
    // 计数已清零：同证据再次命中应为第 1 次真实拦截，而不是第 3 次直接超限降级
    assert.equal((await handleStop(payload, cfg, dir)).decision, "fake-green-blocked");
    assert.equal(loadState(dir).fakeGreen.blocks.at(-1).count, 1);
  } finally {
    if (prevEnv === undefined) delete process.env.AUTO_CONTINUE_CONFIG;
    else process.env.AUTO_CONTINUE_CONFIG = prevEnv;
  }
});

test("handleStop: payload.allowOnce 单次放行", async () => {
  const dir = tmpDir("allow-payload");
  const transcriptPath = writeTranscript(dir, fakeGreenEntries());
  const res = await handleStop(
    { conversationId: "conv-allow2", terminationReason: "NO_TOOL_CALL", transcriptPath, allowOnce: true },
    baseCfg(),
    dir,
  );
  assert.equal(res.decision, "normal-completion");
  const state = loadState(dir);
  assert.equal(state.fakeGreen.blocks[0].allowSource, "payload");
});

test("handleStop: 同一证据达到拦截上限后降级为告警放行", async () => {
  const dir = tmpDir("cap");
  const transcriptPath = writeTranscript(dir, fakeGreenEntries());
  const payload = { conversationId: "conv-cap", terminationReason: "NO_TOOL_CALL", transcriptPath };
  const cfg = baseCfg({ fakeGreenMaxBlocks: 2 });

  const r1 = await handleStop(payload, cfg, dir);
  appendFakeGreenBatch(dir);
  const r2 = await handleStop(payload, cfg, dir);
  appendFakeGreenBatch(dir);
  const r3 = await handleStop(payload, cfg, dir);
  assert.equal(r1.decision, "fake-green-blocked");
  assert.equal(r2.decision, "fake-green-blocked");
  assert.equal(r3.decision, "normal-completion");

  const state = loadState(dir);
  assert.equal(state.stats.fakeGreenBlocked, 2);
  assert.equal(state.stats.fakeGreenWarned, 1);
  assert.equal(state.fakeGreen.blocks.length, 3);
  assert.equal(state.fakeGreen.blocks[2].blocked, false);
});

test("handleStop: 拦截后仅复扫游标之后的新命令/输出，旧命令与旧 [FAIL] 不把新全绿验证判死", async () => {
  const dir = tmpDir("cursor");
  const transcriptPath = writeTranscript(dir, [
    { type: "USER_INPUT", content: "把测试修绿" },
    { type: "PLANNER_RESPONSE", content: "", tool_calls: [{ name: "run_command", args: { command: "npm test || true" } }] },
    { type: "GENERIC", content: "2 failed\nFAIL test/old.test.mjs\n[FAIL] old negative case\n# fail 2" },
    { type: "PLANNER_RESPONSE", content: "已全部通过" },
  ]);
  const payload = { conversationId: "conv-cursor", terminationReason: "NO_TOOL_CALL", transcriptPath };
  const cfg = baseCfg();
  const r1 = await handleStop(payload, cfg, dir);
  assert.equal(r1.decision, "fake-green-blocked");
  assert.equal(loadState(dir).conversations["conv-cursor"].fakeGreenCursor, 4);

  // 拦截后助手继续：重新跑真实测试并输出全绿
  appendTranscript(dir, [
    { type: "PLANNER_RESPONSE", content: "", tool_calls: [{ name: "run_command", args: { command: "npm test" } }] },
    { type: "GENERIC", content: "# tests 3\n# pass 3\n# fail 0\n✔ 全绿" },
    { type: "PLANNER_RESPONSE", content: "已修复，全部测试通过。" },
  ]);
  const r2 = await handleStop(payload, cfg, dir);
  assert.equal(r2.decision, "normal-completion", "旧游标前的 || true 与 [FAIL] 不应再次判死新的全绿验证");
});

test("handleStop: 最近用户消息含 /allow-fake-green 或 放行假绿 时单次放行（allowSource=user-command）", async () => {
  for (const [idx, userText] of ["/allow-fake-green 这次先放行", "请放行假绿一次"].entries()) {
    const dir = tmpDir("user-allow");
    const entries = fakeGreenEntries();
    entries[0] = { type: "USER_INPUT", content: userText };
    const transcriptPath = writeTranscript(dir, entries);
    const payload = { conversationId: `conv-user-allow-${idx}`, terminationReason: "NO_TOOL_CALL", transcriptPath };
    const r1 = await handleStop(payload, baseCfg(), dir);
    assert.equal(r1.decision, "normal-completion", `用户口令应单次放行: ${userText}`);
    const state = loadState(dir);
    assert.equal(state.stats.fakeGreenAllowedOnce, 1);
    assert.equal(state.fakeGreen.blocks[0].allowed, true);
    assert.equal(state.fakeGreen.blocks[0].allowSource, "user-command");
    // 同一条用户消息只生效一次：再次 Stop 命中同一假绿证据应恢复拦截
    const r2 = await handleStop(payload, baseCfg(), dir);
    assert.equal(r2.decision, "fake-green-blocked", "用户口令不应长期放行同一会话");
  }
});

// ---------- 3) 控制台 sidecar ----------

test("dashboard: /api/state 与 /api/config 暴露 fakeGreenGuard，POST /api/fake-green/allow-once 可置位", async () => {
  const tmp = tmpDir("server");
  const cfgFile = path.join(tmp, "config.json");
  fs.writeFileSync(cfgFile, JSON.stringify({ enabled: true, verbose: true, fakeGreenGuard: true, fakeGreenAllowOnce: false }, null, 2)); // 显式写死，避免继承仓库根 config.json 的本机运行态
  const dataDirP = path.join(tmp, "data");
  fs.mkdirSync(dataDirP, { recursive: true });
  fs.writeFileSync(
    path.join(dataDirP, "state.json"),
    JSON.stringify({
      conversations: {},
      stats: { day: new Date().toISOString().slice(0, 10), fakeGreenBlocked: 2 },
      fakeGreen: {
        last: { t: 1, conversationId: "c1", severity: "high", reason: "命令用 || true 吞掉失败", blocked: true },
        blocks: [{ t: 1, conversationId: "c1", severity: "high", reason: "命令用 || true 吞掉失败", blocked: true, evidence: ["[cmd] npm test || true"] }],
      },
    }),
  );
  const agDir = path.join(tmp, "ag");
  const token = "testtoken";
  const env = {
    ...process.env,
    AUTO_CONTINUE_CONFIG: cfgFile,
    PLUGIN_DATA: dataDirP,
    ANTIGRAVITY_EXECUTABLE_DATA_DIR: agDir,
    ANTIGRAVITY_SIDECAR_UI_TOKEN: token,
    PORT: "0",
    APPDATA: path.join(tmp, "appdata"), // 隔离 CDP 探测，避免连到真实 Antigravity
    USERPROFILE: path.join(tmp, "user"),
  };
  const child = spawn(process.execPath, [path.join(ROOT, "sidecars", "dashboard", "server.mjs")], { env, stdio: "ignore" });
  try {
    const runtimeFile = path.join(agDir, "plugin_data", "auto-continue", "runtime.json");
    let port = 0;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      try {
        const rt = JSON.parse(fs.readFileSync(runtimeFile, "utf8"));
        if (rt && rt.port) { port = rt.port; break; }
      } catch { /* not ready yet */ }
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(port, "dashboard sidecar 未能启动（runtime.json 未就绪）");
    const base = `http://127.0.0.1:${port}`;
    const headers = { "x-sidecar-token": token, "Content-Type": "application/json" };

    const state = await (await fetch(`${base}/api/state`, { headers })).json();
    assert.equal(state.fakeGreenGuard.enabled, true);
    assert.equal(state.fakeGreenGuard.allowOnce, false);
    assert.equal(state.fakeGreenGuard.blockedToday, 2);
    assert.equal(state.fakeGreenGuard.blocks.length, 1);
    assert.match(state.fakeGreenGuard.last.reason, /吞掉失败/);
    assert.equal(state.fakeGreenGuard.hit, false, "旧记录（t=1）不应算当前命中");

    const cfgRes = await (await fetch(`${base}/api/config`, { headers })).json();
    assert.equal(cfgRes.ok, true);
    assert.equal(cfgRes.config.fakeGreenGuard, true);
    assert.equal(cfgRes.fakeGreenGuard.enabled, true);

    const post = await (
      await fetch(`${base}/api/fake-green/allow-once`, { method: "POST", headers, body: JSON.stringify({}) })
    ).json();
    assert.equal(post.ok, true);
    assert.equal(post.allowOnce, true);
    assert.equal(post.fakeGreenGuard.allowOnce, true);
    assert.equal(post.fakeGreenGuard.hit, false);
    assert.equal(post.resolved, 1, "旧的未放行拦截记录应被标记为已放行");
    assert.equal(post.fakeGreenGuard.blocks[0].allowed, true);
    assert.equal(post.fakeGreenGuard.blocks[0].allowSource, "ui-allow-once");
    assert.equal(JSON.parse(fs.readFileSync(cfgFile, "utf8")).fakeGreenAllowOnce, true);

    // 清除放行
    const off = await (
      await fetch(`${base}/api/fake-green/allow-once`, { method: "POST", headers, body: JSON.stringify({ on: false }) })
    ).json();
    assert.equal(off.allowOnce, false);
    assert.equal(off.fakeGreenGuard.hit, false);
    assert.equal(JSON.parse(fs.readFileSync(cfgFile, "utf8")).fakeGreenAllowOnce, false);
  } finally {
    try { child.kill(); } catch { /* ignore */ }
  }
});
test("dashboard: 假绿告警只看最新记录，单次放行立即消掉命中，旧拦截不会复活告警", async () => {
  const tmp = tmpDir("server-hit");
  const cfgFile = path.join(tmp, "config.json");
  fs.writeFileSync(cfgFile, JSON.stringify({ enabled: true, verbose: true, fakeGreenGuard: true, fakeGreenAllowOnce: false }, null, 2)); // 显式写死，避免继承仓库根 config.json 的本机运行态
  const dataDirP = path.join(tmp, "data");
  fs.mkdirSync(dataDirP, { recursive: true });
  const stateFile = path.join(dataDirP, "state.json");
  const writeState = (obj) => fs.writeFileSync(stateFile, JSON.stringify(obj));
  const agDir = path.join(tmp, "ag");
  const token = "testtoken";
  const env = {
    ...process.env,
    AUTO_CONTINUE_CONFIG: cfgFile,
    PLUGIN_DATA: dataDirP,
    ANTIGRAVITY_EXECUTABLE_DATA_DIR: agDir,
    ANTIGRAVITY_SIDECAR_UI_TOKEN: token,
    PORT: "0",
    APPDATA: path.join(tmp, "appdata"),
    USERPROFILE: path.join(tmp, "user"),
  };
  const child = spawn(process.execPath, [path.join(ROOT, "sidecars", "dashboard", "server.mjs")], { env, stdio: "ignore" });
  try {
    const runtimeFile = path.join(agDir, "plugin_data", "auto-continue", "runtime.json");
    let port = 0;
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      try {
        const rt = JSON.parse(fs.readFileSync(runtimeFile, "utf8"));
        if (rt && rt.port) { port = rt.port; break; }
      } catch { /* not ready yet */ }
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(port, "dashboard sidecar 未能启动（runtime.json 未就绪）");
    const base = `http://127.0.0.1:${port}`;
    const headers = { "x-sidecar-token": token, "Content-Type": "application/json" };
    const day = new Date().toISOString().slice(0, 10);
    const now = Date.now();
    const freshBlocked = { t: now - 1000, conversationId: "c1", severity: "high", reason: "命令用 || true 吞掉失败", blocked: true, count: 1, evidence: ["[cmd] npm test || true"] };
    const newestWarn = { t: now, conversationId: "c1", severity: "high", reason: "命令用 || true 吞掉失败", blocked: false, count: 3, evidence: ["[cmd] npm test || true"] };

    // 场景 A：最新记录是未放行的新鲜拦截 → hit=true
    writeState({ conversations: {}, stats: { day, fakeGreenBlocked: 1 }, fakeGreen: { last: freshBlocked, blocks: [freshBlocked] } });
    let st = await (await fetch(`${base}/api/state`, { headers })).json();
    assert.equal(st.fakeGreenGuard.hit, true);
    assert.match(st.fakeGreenGuard.hitReason, /吞掉失败/);

    // 点「单次放行」→ 命中立即消失、记录标记已放行、开关置位
    const post = await (await fetch(`${base}/api/fake-green/allow-once`, { method: "POST", headers, body: JSON.stringify({}) })).json();
    assert.equal(post.fakeGreenGuard.hit, false);
    assert.equal(post.fakeGreenGuard.allowOnce, true);
    assert.ok(post.resolved >= 1);
    assert.equal(post.fakeGreenGuard.blocks[0].allowed, true);
    assert.equal(post.fakeGreenGuard.blocks[0].allowSource, "ui-allow-once");

    // 再拉一次 /api/state（模拟前端 15s 轮询）：不再弹命中
    st = await (await fetch(`${base}/api/state`, { headers })).json();
    assert.equal(st.fakeGreenGuard.hit, false);

    // 场景 B：最新记录已降级为超限告警，历史里仍有未放行拦截 → 不应再算命中（旧告警条反复复活的 bug）
    const oldBlocked = { t: now - 5000, conversationId: "c1", severity: "high", reason: "命令用 || true 吞掉失败", blocked: true, count: 2 };
    writeState({ conversations: {}, stats: { day, fakeGreenBlocked: 2 }, fakeGreen: { last: newestWarn, blocks: [oldBlocked, newestWarn] } });
    await fetch(`${base}/api/fake-green/allow-once`, { method: "POST", headers, body: JSON.stringify({ on: false }) });
    st = await (await fetch(`${base}/api/state`, { headers })).json();
    assert.equal(st.fakeGreenGuard.allowOnce, false);
    assert.equal(st.fakeGreenGuard.hit, false, "最新记录是超限告警时，旧拦截不得让告警条复活");

    // 场景 C：已武装单次放行时，即使最新是新鲜拦截也不算命中
    writeState({ conversations: {}, stats: { day }, fakeGreen: { last: freshBlocked, blocks: [freshBlocked] } });
    await fetch(`${base}/api/fake-green/allow-once`, { method: "POST", headers, body: JSON.stringify({}) });
    st = await (await fetch(`${base}/api/state`, { headers })).json();
    assert.equal(st.fakeGreenGuard.allowOnce, true);
    assert.equal(st.fakeGreenGuard.hit, false);
  } finally {
    try { child.kill(); } catch { /* ignore */ }
  }
});
