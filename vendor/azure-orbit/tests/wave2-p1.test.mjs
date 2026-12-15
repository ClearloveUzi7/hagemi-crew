import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { probeModelEndpoint } from "../lib/probe-client.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("Wave2 P1: orbit sidecar exposes probe, proxy metrics, and circuit-reset endpoints", () => {
  const src = fs.readFileSync(path.join(ROOT, "sidecars/orbit/server.mjs"), "utf8");
  assert.ok(src.includes('"/api/native/probe"'));
  assert.ok(src.includes('"/api/proxy/metrics"'));
  assert.ok(src.includes('"/api/proxy/circuit-reset"'));
});

test("Wave2 P1: probeModelEndpoint measures latency and detects reasoning_content", async () => {
  const srv = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: "OK", reasoning_content: "思考中" } }] }));
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  try {
    const port = srv.address().port;
    const out = await probeModelEndpoint({
      apiUrl: `http://127.0.0.1:${port}/v1/chat/completions`,
      apiKey: "sk-test",
      externalModelName: "deepseek-reasoner"
    });
    assert.equal(out.ok, true);
    assert.equal(out.status, 200);
    assert.equal(out.hasReasoning, true);
    assert.ok(out.latencyMs >= 0);
  } finally {
    srv.close();
  }
});
