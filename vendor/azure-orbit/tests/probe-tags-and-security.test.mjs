import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { probeModelEndpoint, classifyProbeResponse } from "../lib/probe-client.mjs";
import { OrbitStore } from "../lib/orbit-store.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const makeTmp = (prefix = "orbit-test-") => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const rmTmp = (dir) => {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {}
};

function startMockServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        let body = {};
        try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch {}
        const out = handler(body, req);
        res.writeHead(out.status || 200, { "Content-Type": out.contentType || "application/json; charset=utf-8" });
        res.end(typeof out.rawBody === "string" ? out.rawBody : JSON.stringify(out.body));
      });
    });
    server.listen(0, "127.0.0.1", () => {
      resolve({
        baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
        url: `http://127.0.0.1:${server.address().port}/v1/chat/completions`,
        close: () => new Promise((r) => server.close(r))
      });
    });
  });
}

test("probe-client: classifies empty_response, content_filter, refusal, invalid_json HTML 200, and reasoning length truncation", async () => {
  const mock = await startMockServer((body) => {
    if (body.model === "m-empty") {
      return { body: { choices: [{ message: { role: "assistant", content: "" }, finish_reason: "stop" }] } };
    }
    if (body.model === "m-filter") {
      return { body: { choices: [{ message: { role: "assistant", content: "" }, finish_reason: "content_filter" }] } };
    }
    if (body.model === "m-refusal") {
      return { body: { choices: [{ message: { role: "assistant", content: "I'm sorry, but I cannot assist with this request." }, finish_reason: "stop" }] } };
    }
    if (body.model === "m-html") {
      return { contentType: "text/html", rawBody: "<html>502 Bad Gateway</html>" };
    }
    if (body.model === "m-reasoning-length") {
      return {
        body: {
          choices: [{ message: { role: "assistant", content: "", reasoning_content: "step by step thinking..." }, finish_reason: "length" }]
        }
      };
    }
    return { body: { choices: [{ message: { role: "assistant", content: "OK" }, finish_reason: "stop" }] } };
  });

  try {
    const emptyRes = await probeModelEndpoint({ apiUrl: mock.url, model: "m-empty" });
    assert.equal(emptyRes.ok, true);
    assert.equal(emptyRes.degraded, true);
    assert.equal(emptyRes.anomalyCode, "empty_response");

    const filterRes = await probeModelEndpoint({ apiUrl: mock.url, model: "m-filter" });
    assert.equal(filterRes.degraded, true);
    assert.equal(filterRes.anomalyCode, "content_filter");
    assert.equal(filterRes.recommendedComplianceTag, "strict");

    const refusalRes = await probeModelEndpoint({ apiUrl: mock.url, model: "m-refusal" });
    assert.equal(refusalRes.degraded, true);
    assert.equal(refusalRes.anomalyCode, "overly_conservative_refusal");
    assert.equal(refusalRes.recommendedComplianceTag, "strict");

    const htmlRes = await probeModelEndpoint({ apiUrl: mock.url, model: "m-html" });
    assert.equal(htmlRes.degraded, true);
    assert.equal(htmlRes.anomalyCode, "invalid_json");

    const reasoningRes = await probeModelEndpoint({ apiUrl: mock.url, model: "m-reasoning-length" });
    assert.equal(reasoningRes.ok, true);
    assert.equal(reasoningRes.hasReasoning, true);
    assert.equal(reasoningRes.degraded, false);
    assert.equal(reasoningRes.anomalyCode, "");

    const badProto = await probeModelEndpoint({ apiUrl: "file:///etc/passwd", model: "m-ok" });
    assert.equal(badProto.ok, false);

    const okRes = await probeModelEndpoint({ apiUrl: mock.url, model: "m-ok" });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.degraded, false);
    assert.equal(okRes.anomalyCode, "");

    assert.equal(
      classifyProbeResponse({ stop_reason: "end_turn", content: [{ type: "text", text: "OK" }] }, true).degraded,
      false
    );
  } finally {
    await mock.close();
  }
});

test("orbit-store: syncs stabilityTier/complianceTag, skips invalid entries without aborting, overwrites encrypted key on update, and validates inputs", async () => {
  const tmp = makeTmp("orbit-sync-");
  try {
    const orbitDir = path.join(tmp, "azure-orbit");
    const agyDir = path.join(tmp, "antigravity");
    const orchDir = path.join(tmp, "external-orchestrator");
    fs.mkdirSync(orchDir, { recursive: true });

    const store = new OrbitStore({
      dataDir: orbitDir,
      antigravityDir: agyDir,
      orchestratorConfigPath: path.join(orchDir, "config.json")
    });

    // 预挂载一个带旧加密 key 的模型，验证协奏台换新明文 key 后同步能覆盖旧密文
    store.upsertProvider({
      id: "high-prov",
      name: "High Prov",
      protocol: "openai",
      baseUrl: "https://example.invalid/v1",
      apiKey: "old_plain_key",
      enabled: false,
      models: ["model-a"]
    });
    store.mountModelToNativeMenu({ providerId: "high-prov", externalModelName: "model-a" });
    const rawCustom = store.readCustomModelsRaw();
    rawCustom.models[0].apiKey = "enc:stale_ciphertext";
    rawCustom.models[0].encrypted = true;
    store.saveCustomModelsRaw(rawCustom);

    fs.writeFileSync(
      path.join(orchDir, "config.json"),
      JSON.stringify({
        providers: [
          { id: "bad'id", name: "BadId", protocol: "openai", baseUrl: "https://example.invalid/v1", enabled: false, models: ["x"] },
          { id: "empty-url", name: "EmptyUrl", protocol: "openai", baseUrl: "", enabled: false, models: ["x"] },
          {
            id: "high-prov",
            name: "High Prov",
            protocol: "openai",
            baseUrl: "https://example.invalid/v1",
            apiKey: "new_plain_secret_key_123",
            enabled: false,
            headers: ["invalid-array-headers"],
            models: ["model-a"],
            stabilityTier: "high",
            complianceTag: "high"
          }
        ]
      }),
      "utf8"
    );

    const res = await store.importFromOrchestrator(false);
    assert.equal(res.importedProviders, 1);
    assert.equal(res.skippedProviders, 2);

    const list = store.listProviders();
    const p = list.find((item) => item.id === "high-prov");
    assert.ok(p);
    assert.equal(p.stabilityTier, "high");
    assert.equal(p.complianceTag, "high");
    assert.deepEqual(p.headers, {});

    // 已挂载模型的旧密文应被新明文 key 覆盖
    const updatedCustom = store.readCustomModelsRaw();
    assert.equal(updatedCustom.models[0].apiKey, "new_plain_secret_key_123");
    assert.equal(updatedCustom.models[0].encrypted, false);
    assert.equal(updatedCustom.models[0]._orbitProviderId, "high-prov");

    assert.throws(
      () => store.upsertProvider({ id: "bad'id", name: "Bad", protocol: "openai", baseUrl: "http://127.0.0.1:1/v1" }),
      /渠道 ID/
    );
    assert.throws(
      () => store.upsertProvider({ name: "BadProto", protocol: "openai", baseUrl: "ftp://127.0.0.1/v1" }),
      /http:\/\/ 或 https:\/\//
    );
    assert.throws(
      () => store.upsertProvider({ name: "BadHdr", protocol: "openai", baseUrl: "http://127.0.0.1:1/v1", headers: "[1,2]" }),
      /JSON 对象/
    );
  } finally {
    rmTmp(tmp);
  }
});

test("orbit server (isolated HOME): probes encrypted multi-effort model with plaintext fallback, blocks Origin: null/CSRF, and enforces 413 on all POST routes", async () => {
  const tmpHome = makeTmp("orbit-srv-home-");
  const orbitDir = path.join(tmpHome, ".gemini", "azure-orbit");
  const agyDir = path.join(tmpHome, ".gemini", "antigravity");

  let receivedAuth = "";
  const mockUpstream = await startMockServer((_body, req) => {
    receivedAuth = String(req.headers.authorization || "");
    return { body: { choices: [{ message: { role: "assistant", content: "OK" }, finish_reason: "stop" }] } };
  });

  // 在隔离目录里预置一个渠道 + 多档位思考模型，并手动加密 custom_models.json 里的 apiKey
  const seedStore = new OrbitStore({ dataDir: orbitDir, antigravityDir: agyDir });
  seedStore.upsertProvider({
    id: "deepseek",
    name: "DeepSeek",
    protocol: "openai",
    baseUrl: mockUpstream.baseUrl,
    apiKey: "sk-plaintext-probe-key-999",
    enabled: true,
    models: ["deepseek-reasoner"]
  });
  seedStore.mountModelToNativeMenu({
    providerId: "deepseek",
    externalModelName: "deepseek-reasoner",
    supportsThinking: true,
    efforts: ["low", "high"]
  });
  const seededCustom = seedStore.readCustomModelsRaw();
  assert.equal(seededCustom.models.length, 2);
  for (const m of seededCustom.models) {
    m.apiKey = "enc:encrypted_blob";
    m.encrypted = true;
  }
  seedStore.saveCustomModelsRaw(seededCustom);

  const child = spawn(process.execPath, [path.join(REPO_ROOT, "sidecars", "orbit", "server.mjs")], {
    env: {
      ...process.env,
      HOME: tmpHome,
      USERPROFILE: tmpHome,
      AZURE_ORBIT_DATA_DIR: orbitDir,
      AZURE_ORBIT_AGY_DIR: agyDir,
      PORT: "0",
      ANTIGRAVITY_SIDECAR_WEB_PORT: "0",
      ANTIGRAVITY_SIDECAR_UI_TOKEN: "",
      ANTIGRAVITY_SIDECAR_AUTH_TOKEN: "",
      ANTIGRAVITY_SIDECAR_WEB_TOKEN: ""
    },
    stdio: ["ignore", "pipe", "pipe"]
  });

  try {
    const port = await new Promise((resolve, reject) => {
      let buf = "";
      const timer = setTimeout(() => reject(new Error("orbit server startup timeout")), 10000);
      child.stdout.on("data", (chunk) => {
        buf += chunk.toString("utf8");
        const m = buf.match(/127\.0\.0\.1:(\d+)/);
        if (m) {
          clearTimeout(timer);
          resolve(Number(m[1]));
        }
      });
      child.on("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`orbit server exited early with ${code}`));
      });
    });

    const base = `http://127.0.0.1:${port}`;

    // 1) 多档位加密模型传入 baseName 探活：不报 404 且自动回退到渠道明文 apiKey
    const probeRes = await fetch(`${base}/api/native/probe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "models/deepseek/deepseek-reasoner" })
    });
    assert.equal(probeRes.status, 200);
    const probeJson = await probeRes.json();
    assert.equal(probeJson.ok, true);
    assert.equal(receivedAuth, "Bearer sk-plaintext-probe-key-999");

    // 2) /api/proxy/metrics 返回 200
    const metricsRes = await fetch(`${base}/api/proxy/metrics`);
    assert.equal(metricsRes.status, 200);
    const metricsJson = await metricsRes.json();
    assert.equal(metricsJson.ok, true);
    assert.equal(metricsJson.metrics.mountedCount, 2);

    // 3) Origin: null 与非 JSON CSRF 拦截
    const nullOrigin = await fetch(`${base}/api/state`, { headers: { Origin: "null" } });
    assert.equal(nullOrigin.status, 401);

    const csrfPost = await fetch(`${base}/api/proxy/circuit-reset`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "{}"
    });
    assert.equal(csrfPost.status, 401);

    // 4) 超 2MB 请求在 /api/proxy/circuit-reset 也返回 413（不再绕过 readBody）
    const oversized = await fetch(`${base}/api/proxy/circuit-reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pad: "A".repeat(2 * 1024 * 1024 + 4096) })
    });
    assert.equal(oversized.status, 413);

    // 5) 验证前端回归：index.html 不再含 loadAll()、Literal ** 或 inline onclick quickToggleMount
    const html = fs.readFileSync(path.join(REPO_ROOT, "sidecars", "orbit", "index.html"), "utf8");
    assert.equal(html.includes("typeof loadAll"), false);
    assert.equal(html.includes("**左下角的原生模型下拉菜单**"), false);
    assert.equal(html.includes('onclick="quickToggleMount('), false);
  } finally {
    child.kill();
    await mockUpstream.close();
    rmTmp(tmpHome);
  }
});
