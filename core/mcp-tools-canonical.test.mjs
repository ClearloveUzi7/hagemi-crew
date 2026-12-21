import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stableSortObject, sortToolsCanonical, estimateTokens } from "./mcp-tools-canonical.mjs";
import { isCanonicalTools, estimateTurn0Budget } from "../scripts/check-prefix-budget.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("stableSortObject sorts keys recursively without reordering arrays", () => {
  const input = {
    z: 1,
    a: { y: 2, b: [{ d: 1, c: 2 }, "keep-order"] },
  };
  const out = stableSortObject(input);
  assert.deepEqual(Object.keys(out), ["a", "z"]);
  assert.deepEqual(Object.keys(out.a), ["b", "y"]);
  assert.deepEqual(Object.keys(out.a.b[0]), ["c", "d"]);
  assert.equal(out.a.b[1], "keep-order");
  assert.deepEqual(Object.keys(input), ["z", "a"]); // not mutated
});

test("sortToolsCanonical orders by name deterministically and ignores key order", () => {
  const a = [
    { name: "so_b", inputSchema: { b: 1, a: 2 } },
    { name: "so_a", description: "x" },
    { name: "so_c", sourceTool: "c", source: "s" },
  ];
  const b = [
    { source: "s", sourceTool: "c", name: "so_c" },
    { name: "so_a", description: "x" },
    { inputSchema: { a: 2, b: 1 }, name: "so_b" },
  ];
  const outA = sortToolsCanonical(a);
  const outB = sortToolsCanonical(b);
  assert.deepEqual(outA.map((t) => t.name), ["so_a", "so_b", "so_c"]);
  assert.deepEqual(outA, outB);
  assert.equal(JSON.stringify(outA), JSON.stringify(outB));
  assert.equal(isCanonicalTools(outA), true);
  assert.equal(isCanonicalTools(a), false);
});

test("estimateTokens separates CJK and ASCII and stays positive", () => {
  assert.ok(estimateTokens("") === 0);
  assert.ok(estimateTokens("hello world") > 0);
  assert.ok(estimateTokens("汉".repeat(150)) === 100);
  assert.ok(estimateTokens("汉".repeat(300)) > estimateTokens("a".repeat(300)));
});

test("estimateTurn0Budget reports schema/rule tokens and enforces maxTokens", () => {
  const tools = [{ name: "b", description: "工具" }, { name: "a", description: "abc" }];
  const report = estimateTurn0Budget(tools, "规则文本", { maxTokens: 100000 });
  assert.equal(report.ok, true);
  assert.equal(report.toolCount, 2);
  assert.ok(report.schemaBytes > 0 && report.ruleBytes > 0);
  assert.equal(report.totalTokens, report.schemaTokens + report.ruleTokens);

  const tight = estimateTurn0Budget(tools, "规则文本", { maxTokens: 1 });
  assert.equal(tight.ok, false);
});

test("agy adapter degrades gracefully when upstream source is missing", () => {
  const adapterUrl = pathToFileURL(path.join(ROOT, "core", "adapters", "adapter-agy-agency-agents.mjs")).href;
  const script = `
    const mod = await import(${JSON.stringify(adapterUrl)});
    const rpcErr = await mod.handleJsonRpcMessage({ jsonrpc: "2.0", id: 7, method: "tools/list" });
    const callRes = await mod.callTool("so_agency_search_experts", { query: "test" }, "trace-1");
    console.log(JSON.stringify({
      agyAvailable: mod.agyAvailable,
      defsLen: mod.TOOL_DEFINITIONS.length,
      listLen: mod.listTools().length,
      rpcErr,
      callRes
    }));
  `;
  const missingSource = path.join(os.tmpdir(), `nonexistent-agy-${Date.now()}`, "mcp-server.mjs");
  const res = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 15000,
    env: { ...process.env, STITUO_AGY_SOURCE: missingSource },
  });
  assert.equal(res.status, 0, `stderr=${res.stderr}`);
  const out = JSON.parse(String(res.stdout || "").trim());
  assert.equal(out.agyAvailable, false);
  assert.equal(out.defsLen, 0);
  assert.equal(out.listLen, 0);
  assert.equal(out.rpcErr?.id, 7);
  assert.ok(out.rpcErr?.error?.message?.includes("unavailable"));
  assert.equal(out.callRes?.ok, false);
  assert.ok(out.callRes?.error?.includes("unavailable"));
});

test("mcp-server starts without agy upstream and reports package.json serverInfo", async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hagemi-mcp-test-"));
  const missingSource = path.join(dataDir, "missing-agy", "mcp-server.mjs");
  try {
    const initResp = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [path.join(ROOT, "mcp-server.mjs")], {
        cwd: ROOT,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        env: { ...process.env, STITUO_DATA_DIR: dataDir, STITUO_AGY_SOURCE: missingSource },
      });
      let buf = "";
      let stderr = "";
      let settled = false;
      const done = (err, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { child.stdin.end(); } catch {}
        if (err) {
          try { child.kill(); } catch {}
          reject(err);
        } else {
          resolve(val);
        }
      };
      const timer = setTimeout(() => done(new Error(`initialize timeout; stderr=${stderr}`)), 15000);
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (c) => { stderr += c; });
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          try {
            const msg = JSON.parse(line);
            if (msg.id === 1) return done(null, msg);
          } catch {}
        }
      });
      child.on("error", (e) => done(e));
      child.on("exit", (code) => {
        if (!settled) done(new Error(`mcp-server exited early code=${code}; stderr=${stderr}`));
      });
      child.stdin.write(JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "1.0.0" } },
      }) + "\n");
    });

    assert.equal(initResp.result?.serverInfo?.name, pkg.name);
    assert.equal(initResp.result?.serverInfo?.version, pkg.version);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
