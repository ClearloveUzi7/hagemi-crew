import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  MANDATORY_PROXY_BYPASS,
  normalizeProxyUrl,
  buildMergedBypassList,
  detectLocalProxies,
  testProxyDualChannel,
  readProxyConfig,
  saveProxyConfig,
} from "./proxy-manager.mjs";

test("normalizeProxyUrl validates protocols and blocks shell metacharacters", () => {
  const ok = normalizeProxyUrl("http://127.0.0.1:7897");
  assert.equal(ok.ok, true);
  assert.equal(ok.url, "http://127.0.0.1:7897");
  assert.equal(ok.port, 7897);

  const s5 = normalizeProxyUrl("socks5://127.0.0.1:10808");
  assert.equal(s5.ok, true);

  assert.equal(normalizeProxyUrl("ftp://127.0.0.1:21").ok, false);
  assert.equal(normalizeProxyUrl("http://127.0.0.1:7897&calc").ok, false);
  assert.equal(normalizeProxyUrl("").ok, false);
});

test("buildMergedBypassList always preserves mandatory NET-01 bypasses", () => {
  const merged = buildMergedBypassList(["*.corp.internal", "127.0.0.1", "bad&host"]);
  for (const m of MANDATORY_PROXY_BYPASS) {
    assert.ok(merged.includes(m), `must include ${m}`);
  }
  assert.ok(merged.includes("*.corp.internal"));
  assert.equal(merged.includes("bad&host"), false);
});

test("detectLocalProxies, testProxyDualChannel, and config persistence work with mock probe", async () => {
  const mockProbe = async (_host, port) => ({ reachable: port === 7897, latencyMs: 3 });
  const det = await detectLocalProxies({ ports: [7897, 7890], probeTcp: mockProbe });
  assert.equal(det.ok, true);
  assert.equal(det.reachable.length, 1);
  assert.equal(det.reachable[0].port, 7897);

  const dual = await testProxyDualChannel("http://127.0.0.1:7897", { probeTcp: mockProbe });
  assert.equal(dual.ok, true);
  assert.equal(dual.directLoopbackOk, true);
  assert.equal(dual.proxyReachable, true);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hc-proxy-"));
  try {
    const saved = saveProxyConfig(dir, { enabled: true, proxyUrl: "http://127.0.0.1:7897", extraBypass: ["*.lan"] });
    assert.equal(saved.ok, true);
    const loaded = readProxyConfig(dir);
    assert.equal(loaded.enabled, true);
    assert.equal(loaded.proxyUrl, "http://127.0.0.1:7897");
    assert.deepEqual(loaded.extraBypass, ["*.lan"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
