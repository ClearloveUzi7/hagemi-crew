import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { OrchestratorStore } from "../lib/store.mjs";
import { BackgroundRunManager } from "../lib/background-runs.mjs";
import {
  executeWorkerTask,
  dispatchWorkerTaskBackground,
  dispatchGenerateBackground,
  generateOnce
} from "../lib/executor.mjs";
import { git, listWorktrees } from "../lib/worktree-sandbox.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const TEST_BASE = process.env.HAGEMI_TEST_TMP || path.join(REPO_ROOT, "scratch");

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function cancellableSleep(ms, res) {
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(done, ms);
    res.once("close", done);
  });
}

function makeTempRepo(opts = {}) {
  fs.mkdirSync(TEST_BASE, { recursive: true });
  const tmpRoot = fs.mkdtempSync(path.join(TEST_BASE, "hg-wtint-"));
  const repo = path.join(tmpRoot, "repo");
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  fs.mkdirSync(path.join(repo, "scripts"), { recursive: true });
  git(repo, ["init"]);
  git(repo, ["config", "user.name", "Hagemi Test"]);
  git(repo, ["config", "user.email", "hagemi-test@example.com"]);
  git(repo, ["config", "commit.gpgsign", "false"]);
  git(repo, ["config", "core.autocrlf", "false"]);
  fs.writeFileSync(path.join(repo, "README.md"), "hello\n", "utf8");
  fs.writeFileSync(path.join(repo, "src", "app.js"), "export const v = 1;\n", "utf8");
  fs.writeFileSync(
    path.join(repo, "scripts", "verify.cjs"),
    [
      'const fs = require("fs");',
      'const path = require("path");',
      "const root = process.cwd();",
      'console.log("VERIFY_ROOT=" + root);',
      'console.log("VERIFY_SCRIPT=" + __filename);',
      'console.log("VERIFY_NODE_MODULES=" + fs.existsSync(path.join(root, "node_modules", "pkg", "marker.txt")));',
      'console.log("VERIFY_APP=" + fs.readFileSync(path.join(root, "src", "app.js"), "utf8").trim());'
    ].join("\n") + "\n",
    "utf8"
  );
  fs.writeFileSync(path.join(repo, ".gitignore"), "node_modules/\n", "utf8");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-m", "init"]);
  if (opts.withNodeModules) {
    fs.mkdirSync(path.join(repo, "node_modules", "pkg"), { recursive: true });
    fs.writeFileSync(path.join(repo, "node_modules", "pkg", "marker.txt"), "dep\n", "utf8");
  }
  return { tmpRoot, repo };
}

function cleanupTmp(tmpRoot) {
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  } catch {
    // 临时目录已位于 gitignored scratch，Windows 句柄未释放时尽力而为。
  }
}

function directive(obj) {
  return `DIRECTIVE ${JSON.stringify(obj)}`;
}

function parseDirective(messages) {
  for (const m of messages) {
    if (m.role !== "user") continue;
    const match = String(m.content || "").match(/DIRECTIVE (\{[^\n]*\})/);
    if (match) {
      try {
        return JSON.parse(match[1]);
      } catch {
        // fallthrough
      }
    }
  }
  return {};
}

function branchList(repo) {
  return git(repo, ["branch", "--list"]);
}

const state = {
  requestLog: [],
  captures: new Map(),
  inFlight: 0,
  maxInFlight: 0,
  beforeFinal: null
};

function resetState() {
  state.requestLog = [];
  state.captures = new Map();
  state.inFlight = 0;
  state.maxInFlight = 0;
  state.beforeFinal = null;
}

let server;
let baseUrl;

before(async () => {
  // 测试临时仓库位于主仓 scratch/ 下；设 ceiling 防止“非 git 目录”用例向上发现主仓 .git。
  process.env.GIT_CEILING_DIRECTORIES = TEST_BASE;
  server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    let payload = {};
    try {
      payload = JSON.parse(body || "{}");
    } catch {
      payload = {};
    }
    const messages = payload.messages || [];
    const d = parseDirective(messages);
    const tag = d.tag || "?";
    const hasTool = messages.some((m) => m.role === "tool");
    const stage = hasTool ? "final" : "tool";
    state.requestLog.push(`${tag}:${stage}`);
    const rec = state.captures.get(tag) || { systems: [], users: [] };
    rec.systems.push(String(messages.find((m) => m.role === "system")?.content || ""));
    if (stage === "tool") rec.users.push(String(messages.find((m) => m.role === "user")?.content || ""));
    state.captures.set(tag, rec);
    state.inFlight += 1;
    state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
    let closed = false;
    res.once("close", () => {
      closed = true;
    });
    try {
      if (stage === "tool") {
        if (d.delay) await cancellableSleep(Number(d.delay), res);
      } else {
        if (state.beforeFinal) await state.beforeFinal(tag, { messages, res });
        if (d.finalDelay) await cancellableSleep(Number(d.finalDelay), res);
      }
      if (closed || res.destroyed || res.writableEnded) return;
      const message = hasTool
        ? { role: "assistant", content: `done ${tag}`.trim() }
        : {
            role: "assistant",
            content: "",
            tool_calls: [
              {
                id: `call_${state.requestLog.length}`,
                type: "function",
                function: { name: d.tool, arguments: d.raw }
              }
            ]
          };
      res.setHeader("Connection", "close");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ index: 0, message, finish_reason: hasTool ? "stop" : "tool_calls" }],
          usage: {
            prompt_tokens: 500,
            completion_tokens: 50,
            total_tokens: 550,
            prompt_tokens_details: { cached_tokens: 100 }
          }
        })
      );
    } finally {
      state.inFlight -= 1;
    }
  });
  server.keepAliveTimeout = 60000;
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
});

after(async () => {
  if (server?.closeAllConnections) server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

function makeStore(dataDir) {
  const store = new OrchestratorStore(dataDir);
  store.upsertProvider({
    id: "mock",
    name: "Mock",
    protocol: "openai",
    baseUrl,
    apiKey: "",
    enabled: true,
    models: ["m-test"],
    defaultModel: "m-test"
  });
  store.upsertRoutingProfile({
    key: "default",
    label: "默认",
    primary: "mock:m-test",
    fallbacks: []
  });
  return store;
}

test("worktree integration A: background execute with useWorktree applies patch, rewrites verify path, links node_modules, and projects worktree in worker_wait", async () => {
  resetState();
  const { tmpRoot, repo } = makeTempRepo({ withNodeModules: true });
  const dataDir = path.join(tmpRoot, "data");
  const wtBase = path.join(tmpRoot, "worktrees");
  try {
    const store = makeStore(dataDir);
    const bg = new BackgroundRunManager({ maxConcurrent: 4 });
    const verifyCommand = `node "${path.join(repo, "scripts", "verify.cjs")}"`;
    const task =
      `修改 ${path.join(repo, "src", "app.js")} 中的常量，把 v 改为 2。\n` +
      directive({
        tag: "wt-a",
        tool: "write_file",
        raw: JSON.stringify({ path: "src/app.js", content: "export const v = 2;\n" })
      });

    const dispatched = dispatchWorkerTaskBackground(store, bg, {
      task,
      cwd: repo,
      mode: "edit",
      useWorktree: true,
      allowedPaths: ["src/**"],
      verifyCommand,
      worktreeBaseDir: wtBase,
      ignoreMasterSwitch: true
    });
    assert.equal(dispatched.background, true);
    assert.equal(dispatched.useWorktree, true);
    const wtPath = dispatched.worktree.wtPath;
    assert.ok(wtPath.startsWith(wtBase), "worktree should be created under the requested E-drive scratch base");
    assert.equal(dispatched.worktree.workerCwd, wtPath);
    assert.ok(fs.existsSync(wtPath), "worktree directory should exist while running");

    const waited = await bg.wait(store, { runIds: [dispatched.runId], mode: "all", timeoutSec: 20 });
    assert.equal(waited.done, true);
    assert.equal(waited.completedCount, 1);
    const res = waited.results[0];
    assert.equal(res.status, "completed");
    assert.ok(res.worktree, "worker_wait projection should keep worktree summary");
    assert.equal(res.worktree.wtPath, wtPath);
    assert.equal(res.worktree.hasChanges, true);
    assert.equal(res.worktree.applied, true);
    assert.equal(res.worktree.kept, false);
    assert.equal(res.worktree.removed, true);
    assert.equal(res.worktree.branchDeleted, true);
    assert.equal(res.worktree.nodeModulesLinked, true);
    assert.ok(res.worktree.patchBytes > 0);
    assert.ok(fs.existsSync(res.worktree.patchPath), "patch should be persisted under dataDir/worktree-patches");
    assert.match(fs.readFileSync(res.worktree.patchPath, "utf8"), /export const v = 2/);

    // 主仓库已应用 patch，worktree 与分支已清理
    assert.equal(fs.readFileSync(path.join(repo, "src", "app.js"), "utf8"), "export const v = 2;\n");
    assert.equal(fs.existsSync(wtPath), false);
    assert.equal(listWorktrees(repo).length, 1);
    assert.equal(branchList(repo).includes("hagemi-wt/"), false);

    // 自检命令已把主仓绝对路径改写为 worktree 路径，且 junction 可用
    assert.equal(res.verifyResult?.ok, true);
    assert.equal(res.verifyResult.command, `node "${path.join(wtPath, "scripts", "verify.cjs")}"`);
    assert.equal(res.verifyResult.command.includes(repo), false);
    assert.match(res.verifyResult.stdout, /VERIFY_NODE_MODULES=true/);
    assert.match(res.verifyResult.stdout, /VERIFY_APP=export const v = 2;/);
    assert.ok(res.verifyResult.stdout.includes(`VERIFY_ROOT=${wtPath}`), res.verifyResult.stdout);
    assert.ok(res.verifyResult.stdout.includes(`VERIFY_SCRIPT=${path.join(wtPath, "scripts", "verify.cjs")}`));

    // worktree 运行禁用指向临时目录的文件快照；run 记录保留主仓 cwd 与原始 verifyCommand
    assert.equal(res.snapshotAvailable, false);
    const run = store.getRun(dispatched.runId);
    assert.equal(run.cwd, repo);
    assert.equal(run.verifyCommand, verifyCommand);

    // P2-4a 证据链：worker_wait 投影精简证据，完整 run 保留 originalCommand（主仓原命令）
    assert.equal(res.evidenceSummary.ok, true);
    assert.equal(res.evidence.length, 1);
    assert.equal(res.evidence[0].ok, true);
    assert.equal(res.evidence[0].command, res.verifyResult.command);
    assert.equal(res.evidence[0].cwd, undefined);
    assert.equal(run.evidence.length, 1);
    assert.equal(run.evidence[0].originalCommand, verifyCommand);
    assert.equal(run.evidence[0].command, res.verifyResult.command);
    assert.equal(fs.existsSync(run.evidence[0].logPath), true, "evidence log lives under dataDir and survives worktree cleanup");

    // system prompt / 任务文本中的主仓路径均已改写为 worktree 路径
    const cap = state.captures.get("wt-a");
    assert.ok(cap && cap.systems.length >= 2);
    for (const sys of cap.systems) {
      assert.ok(sys.includes(wtPath), "system prompt should use worktree cwd");
      assert.equal(sys.includes(repo), false, "system prompt should not leak main repo path");
    }
    assert.ok(cap.users[0].includes(wtPath), "task text should be rewritten to worktree path");
    assert.equal(cap.users[0].includes(repo), false);
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("worktree integration B: two concurrent worktree executes run in parallel and merge disjoint patches", async () => {
  resetState();
  const { tmpRoot, repo } = makeTempRepo();
  const dataDir = path.join(tmpRoot, "data");
  const wtBase = path.join(tmpRoot, "worktrees");
  try {
    const store = makeStore(dataDir);
    const makeOpts = (tag, file, content) => ({
      task: directive({
        tag,
        tool: "write_file",
        raw: JSON.stringify({ path: file, content }),
        delay: 200
      }),
      cwd: repo,
      mode: "edit",
      useWorktree: true,
      worktreeMaxConcurrent: 2,
      allowedPaths: [file],
      worktreeBaseDir: wtBase,
      ignoreMasterSwitch: true
    });
    const [resA, resB] = await Promise.all([
      executeWorkerTask(store, makeOpts("B1", "src/a.txt", "AAA\n")),
      executeWorkerTask(store, makeOpts("B2", "src/b.txt", "BBB\n"))
    ]);
    assert.equal(resA.status, "completed");
    assert.equal(resB.status, "completed");
    assert.ok(resA.worktree && resB.worktree);
    assert.notEqual(resA.worktree.wtPath, resB.worktree.wtPath);
    assert.notEqual(resA.worktree.wtPath, repo);
    assert.notEqual(resB.worktree.wtPath, repo);
    assert.equal(resA.worktree.applied, true);
    assert.equal(resB.worktree.applied, true);
    assert.equal(resA.worktree.removed, true);
    assert.equal(resB.worktree.removed, true);
    assert.ok(state.maxInFlight >= 2, `expected true parallel LLM calls, got maxInFlight=${state.maxInFlight}`);
    assert.equal(fs.readFileSync(path.join(repo, "src", "a.txt"), "utf8"), "AAA\n");
    assert.equal(fs.readFileSync(path.join(repo, "src", "b.txt"), "utf8"), "BBB\n");
    assert.equal(listWorktrees(repo).length, 1);
    assert.equal(branchList(repo).includes("hagemi-wt/"), false);

    const capA = state.captures.get("B1");
    const capB = state.captures.get("B2");
    assert.ok(capA.systems.every((s) => s.includes(resA.worktree.wtPath) && !s.includes(resB.worktree.wtPath)));
    assert.ok(capB.systems.every((s) => s.includes(resB.worktree.wtPath) && !s.includes(resA.worktree.wtPath)));
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("worktree integration C: abort keeps dirty worktree, writes patch artifact, and leaves main repo untouched", async () => {
  resetState();
  const { tmpRoot, repo } = makeTempRepo();
  const dataDir = path.join(tmpRoot, "data");
  const wtBase = path.join(tmpRoot, "worktrees");
  try {
    const store = makeStore(dataDir);
    const ac = new AbortController();
    let signalFinal;
    const finalReached = new Promise((r) => {
      signalFinal = r;
    });
    state.beforeFinal = async (tag) => {
      if (tag === "abort") signalFinal();
    };
    const p = executeWorkerTask(store, {
      task: directive({
        tag: "abort",
        tool: "write_file",
        raw: JSON.stringify({ path: "src/abort.txt", content: "partial\n" }),
        finalDelay: 4000
      }),
      cwd: repo,
      mode: "edit",
      useWorktree: true,
      allowedPaths: ["src/**"],
      worktreeBaseDir: wtBase,
      ignoreMasterSwitch: true,
      signal: ac.signal
    });
    await (async () => {
      let timer;
      try {
        await Promise.race([
          finalReached,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error("mock final request was not reached before timeout")), 15000);
          })
        ]);
      } finally {
        clearTimeout(timer);
      }
    })();
    ac.abort();
    const res = await p;
    assert.equal(res.status, "aborted");
    assert.equal(res.aborted, true);
    assert.ok(res.worktree);
    assert.equal(res.worktree.keepReason, "aborted");
    assert.equal(res.worktree.hasChanges, true);
    assert.equal(res.worktree.applied, false);
    assert.equal(res.worktree.kept, true);
    assert.equal(res.worktree.removed, false);
    assert.equal(res.worktree.branchDeleted, false);
    assert.ok(fs.existsSync(res.worktree.patchPath));
    assert.ok(fs.existsSync(res.worktree.wtPath));
    assert.equal(fs.readFileSync(path.join(res.worktree.wtPath, "src", "abort.txt"), "utf8"), "partial\n");
    assert.equal(fs.existsSync(path.join(repo, "src", "abort.txt")), false);
    assert.equal(branchList(repo).includes(res.worktree.branch), true);
    const run = store.getRun(res.runId);
    assert.equal(run.status, "aborted");
    assert.equal(run.worktree?.kept, true);
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("worktree integration D: patch apply conflict keeps worktree and never pollutes main repo", async () => {
  resetState();
  const { tmpRoot, repo } = makeTempRepo();
  const dataDir = path.join(tmpRoot, "data");
  const wtBase = path.join(tmpRoot, "worktrees");
  try {
    const store = makeStore(dataDir);
    state.beforeFinal = async (tag) => {
      if (tag === "applyfail") {
        // 在主仓制造同名目录，使新增文件 patch 无法应用
        fs.mkdirSync(path.join(repo, "src", "new.txt"), { recursive: true });
      }
    };
    const res = await executeWorkerTask(store, {
      task: directive({
        tag: "applyfail",
        tool: "write_file",
        raw: JSON.stringify({ path: "src/new.txt", content: "worker new\n" })
      }),
      cwd: repo,
      mode: "edit",
      useWorktree: true,
      allowedPaths: ["src/**"],
      worktreeBaseDir: wtBase,
      ignoreMasterSwitch: true
    });
    assert.equal(res.status, "completed");
    assert.ok(res.worktree);
    assert.equal(res.worktree.hasChanges, true);
    assert.equal(res.worktree.applied, false);
    assert.match(res.worktree.applyError || "", /git apply failed/);
    assert.equal(res.worktree.kept, true);
    assert.equal(res.worktree.removed, false);
    assert.ok(fs.existsSync(res.worktree.patchPath));
    assert.ok(fs.existsSync(res.worktree.wtPath));
    assert.equal(fs.readFileSync(path.join(res.worktree.wtPath, "src", "new.txt"), "utf8"), "worker new\n");
    const mainTarget = path.join(repo, "src", "new.txt");
    assert.equal(fs.statSync(mainTarget).isDirectory(), true, "main repo should keep the blocking directory only");
    assert.equal(branchList(repo).includes(res.worktree.branch), true);
  } finally {
    cleanupTmp(tmpRoot);
  }
});

test("worktree integration E: guards reject unsupported modes/non-git/generate, and default path stays worktree-free", async () => {
  resetState();
  const { tmpRoot, repo } = makeTempRepo();
  const dataDir = path.join(tmpRoot, "data");
  const wtBase = path.join(tmpRoot, "worktrees");
  try {
    const store = makeStore(dataDir);
    const bg = new BackgroundRunManager({ maxConcurrent: 4 });

    await assert.rejects(
      () =>
        executeWorkerTask(store, {
          task: "hi",
          cwd: repo,
          mode: "readonly",
          useWorktree: true,
          ignoreMasterSwitch: true
        }),
      (err) => err?.code === "WORKTREE_MODE_UNSUPPORTED"
    );

    const notGit = path.join(tmpRoot, "notgit");
    fs.mkdirSync(notGit, { recursive: true });
    await assert.rejects(
      () =>
        executeWorkerTask(store, {
          task: "hi",
          cwd: notGit,
          mode: "edit",
          useWorktree: true,
          worktreeBaseDir: wtBase,
          ignoreMasterSwitch: true
        }),
      (err) => err?.code === "WORKTREE_NOT_GIT_REPO"
    );

    assert.throws(
      () => dispatchGenerateBackground(store, bg, { prompt: "hi", useWorktree: true }),
      (err) => err?.code === "WORKTREE_UNSUPPORTED"
    );
    await assert.rejects(
      () => generateOnce(store, { prompt: "hi", useWorktree: true }),
      (err) => err?.code === "WORKTREE_UNSUPPORTED"
    );
    assert.equal(bg.getActiveCount(), 0);

    // 默认 useWorktree 省略时保持原行为：无 worktree 字段、无 worktree 目录/分支
    const plain = await executeWorkerTask(store, {
      task: directive({
        tag: "plain",
        tool: "write_file",
        raw: JSON.stringify({ path: "plain.txt", content: "plain\n" })
      }),
      cwd: repo,
      mode: "edit",
      worktreeBaseDir: wtBase,
      ignoreMasterSwitch: true
    });
    assert.equal(plain.status, "completed");
    assert.equal("worktree" in plain, false);
    assert.equal(fs.readFileSync(path.join(repo, "plain.txt"), "utf8"), "plain\n");
    assert.equal(fs.existsSync(wtBase), false);
    assert.equal(listWorktrees(repo).length, 1);
    assert.equal(branchList(repo).includes("hagemi-wt/"), false);
  } finally {
    cleanupTmp(tmpRoot);
  }
});
