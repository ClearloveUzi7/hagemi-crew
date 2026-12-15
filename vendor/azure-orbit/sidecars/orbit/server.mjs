import os from "node:os";
import { checkGithubUpdate, applyPluginUpdate } from "../../lib/update-checker.mjs";
import { isLeftSidebarEnabled, setLeftSidebarEnabled, listOwnedPluginsNavState, registerSidecarRuntime, refreshAntigravityMcpServers, injectSidebarToggleWidget } from "../../lib/sidebar-nav.mjs";
import { handleAzureThemeHttp } from "../../lib/azure-theme.mjs";
import { injectAzureUiKit } from "../../lib/azure-ui-kit.mjs";
import { handleAzureOnboardingHttp, injectAzureOnboarding } from "../../lib/azure-onboarding.mjs";
import { ORBIT_ONBOARDING_GUIDE } from "./onboarding-guide.mjs";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { OrbitStore, ORBIT_PRESETS, stripEffortFromName } from "../../lib/orbit-store.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, "..", "..");
const HTML_PATH = path.join(__dirname, "index.html");
const store = new OrbitStore();

const PORT = parseInt(
  process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || process.env.PORT || "18796",
  10
);
const TOKEN = (
  process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN ||
  process.env.ANTIGRAVITY_SIDECAR_AUTH_TOKEN ||
  process.env.ANTIGRAVITY_SIDECAR_WEB_TOKEN ||
  ""
).trim();

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function isAllowedLocalOrigin(req) {
  const origin = String(req.headers?.origin || "").trim();
  if (!origin) return true;
  if (origin === "null") return false;
  try {
    const u = new URL(origin);
    const h = u.hostname.toLowerCase();
    return h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]";
  } catch {
    return false;
  }
}

function safeTokenEqual(a, b) {
  const ba = Buffer.from(String(a || ""), "utf8");
  const bb = Buffer.from(String(b || ""), "utf8");
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function readBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on("data", (c) => {
      if (settled) return;
      const buf = Buffer.isBuffer(c) ? c : Buffer.from(String(c), "utf8");
      total += buf.length;
      if (total > maxBytes) {
        settled = true;
        chunks.length = 0;
        req.resume();
        const err = new Error("Body too large");
        err.statusCode = 413;
        reject(err);
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        const err = new Error("Invalid JSON");
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on("error", (e) => {
      if (settled) return;
      settled = true;
      reject(e);
    });
  });
}

function checkAuth(req, url) {
  if (!isAllowedLocalOrigin(req)) return false;
  if (!TOKEN) {
    const method = String(req.method || "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
      const ct = String(req.headers["content-type"] || "").toLowerCase();
      const xrw = String(req.headers["x-requested-with"] || "").trim();
      if (!ct.includes("application/json") && !xrw) return false;
    }
    return true;
  }
  const hdr = req.headers["x-codeium-sidecar-token"] || req.headers["x-sidecar-token"];
  const q = url.searchParams.get("token");
  return safeTokenEqual(hdr, TOKEN) || safeTokenEqual(q, TOKEN);
}

let actualPort = PORT;

function getWebUrl() {
  return TOKEN
    ? `http://127.0.0.1:${actualPort}/?token=${encodeURIComponent(TOKEN)}`
    : `http://127.0.0.1:${actualPort}/`;
}

function buildState() {
  return {
    nativeModels: store.listNativeModels(),
    providers: store.listProviders(),
    presets: ORBIT_PRESETS,
    patchStatus: store.getPatchStatus(),
    webUrl: getWebUrl()
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://127.0.0.1:${actualPort}`);
  const pathname = url.pathname;

  if (pathname === "/healthz") {
    sendJson(res, 200, { ok: true, service: "azure-orbit-console" });
    return;
  }

  if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
    const html = fs.readFileSync(HTML_PATH, "utf8");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(injectAzureOnboarding(injectAzureUiKit(injectSidebarToggleWidget(html, "azure-orbit"), "azure-orbit"), "azure-orbit", ORBIT_ONBOARDING_GUIDE));
    return;
  }

  if (pathname.startsWith("/api/")) {
    if (!checkAuth(req, url)) {
      sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    try {
      if (req.method === "GET" && pathname === "/api/check-update") {
        const force = url.searchParams.get("force") === "1";
        const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
        const info = await checkGithubUpdate({ pluginRoot, repo: "A16Nights/antigravity-azure-orbit", force, selfUpdateSupported: true });
        sendJson(res, 200, info);
        return;
      }
      if (req.method === "POST" && pathname === "/api/apply-update") {
        const body = await readBody(req).catch(() => ({}));
        const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
        const dataDir = path.join(os.homedir(), ".gemini", "azure-orbit");
        const cfgFile = path.join(dataDir, "config.json");
        const result = await applyPluginUpdate({
          pluginRoot,
          repo: "A16Nights/antigravity-azure-orbit",
          force: Boolean(body?.force),
          allowDirtyGit: false,
          backupFiles: fs.existsSync(cfgFile) ? [cfgFile] : [],
          backupBaseDir: fs.existsSync(dataDir) ? path.join(dataDir, "backups") : "",
        });
        const conflict = ["DIRTY_WORKTREE", "UPDATE_IN_PROGRESS"].includes(result.code);
        sendJson(res, result.ok ? 200 : conflict ? 409 : 500, result);
        return;
      }
      if (await handleAzureThemeHttp(req, res)) return;
      if (await handleAzureOnboardingHttp(req, res, "azure-orbit", ORBIT_ONBOARDING_GUIDE.version)) return;
      if (req.method === "GET" && pathname === "/api/sidebar-nav") {
        sendJson(res, 200, {
          ok: true,
          pluginId: "azure-orbit",
          showInLeftSidebar: isLeftSidebarEnabled("azure-orbit"),
          plugins: listOwnedPluginsNavState()
        });
        return;
      }
      if (req.method === "POST" && pathname === "/api/sidebar-nav") {
        const body = await readBody(req);
        const targetId = String(body.pluginId || "azure-orbit").trim();
        const nextVal = Boolean(body.showInLeftSidebar);
        setLeftSidebarEnabled(targetId, nextVal);
        const rf = await refreshAntigravityMcpServers();
        sendJson(res, 200, {
          ok: true,
          pluginId: targetId,
          showInLeftSidebar: nextVal,
          refreshed: Boolean(rf?.ok),
          plugins: listOwnedPluginsNavState()
        });
        return;
      }
      if (req.method === "GET" && pathname === "/api/state") {
        sendJson(res, 200, buildState());
        return;
      }
      if (req.method === "POST" && pathname === "/api/provider") {
        const body = await readBody(req);
        const provider = store.upsertProvider(body);
        sendJson(res, 200, { provider, state: buildState() });
        return;
      }
      if (req.method === "POST" && pathname === "/api/provider/delete") {
        const body = await readBody(req);
        store.deleteProvider(body.id);
        sendJson(res, 200, { ok: true, state: buildState() });
        return;
      }
      if (req.method === "POST" && pathname === "/api/provider/models") {
        const body = await readBody(req);
        const models = await store.fetchProviderModels(body);
        sendJson(res, 200, { models, state: buildState() });
        return;
      }
      if (req.method === "POST" && pathname === "/api/sync-orchestrator") {
        const body = await readBody(req);
        if (body.removeDemos !== false) {
          store.cleanDemoModels();
        }
        const result = await store.importFromOrchestrator(body.alsoMountModels !== false);
        const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
        sendJson(res, 200, { result, refresh, state: buildState() });
        return;
      }
      if (req.method === "POST" && pathname === "/api/native/mount") {
        const body = await readBody(req);
        if (Array.isArray(body.modelNames)) {
          const result = await store.mountBatchModels({
            providerId: body.providerId,
            modelNames: body.modelNames,
            removeDemos: Boolean(body.removeDemos)
          });
          const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
          sendJson(res, 200, { result, refresh, state: buildState() });
        } else {
          const model = store.mountModelToNativeMenu(body);
          const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
          sendJson(res, 200, { model, refresh, state: buildState() });
        }
        return;
      }
      if (req.method === "POST" && pathname === "/api/native/update") {
        const body = await readBody(req);
        const model = store.updateNativeModel(body.name, body);
        const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
        sendJson(res, 200, { model, refresh, state: buildState() });
        return;
      }
      if (req.method === "POST" && pathname === "/api/native/unmount") {
        const body = await readBody(req);
        store.unmountNativeModel(body.name);
        const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
        sendJson(res, 200, { ok: true, refresh, state: buildState() });
        return;
      }
      if (req.method === "POST" && pathname === "/api/native/probe") {
        const body = await readBody(req);
        const { probeModelEndpoint } = await import("../../lib/probe-client.mjs");
        const modelName = String(body.name || "").trim();
        const baseModelName = stripEffortFromName(modelName);
        const rawModels = store.readCustomModelsRaw()?.models || [];
        const target =
          rawModels.find((m) => m.name === modelName) ||
          (baseModelName ? rawModels.find((m) => stripEffortFromName(m.name) === baseModelName) : null) ||
          body.modelConfig;
        if (!target) {
          sendJson(res, 404, { ok: false, error: `未找到待探活模型: ${modelName}` });
          return;
        }
        let effectiveTarget = { ...target };
        const isEncryptedKey = Boolean(effectiveTarget.encrypted) || /^(enc:|local-gcm:)/.test(String(effectiveTarget.apiKey || ""));
        if (isEncryptedKey || !String(effectiveTarget.apiKey || "").trim()) {
          let providerId = String(effectiveTarget._orbitProviderId || "").trim();
          if (!providerId) {
            const mPrefix = /^models\/([^/]+)\//.exec(String(effectiveTarget.name || modelName));
            if (mPrefix) providerId = mPrefix[1];
          }
          const prov = providerId ? store.getProviderWithSecret(providerId) : null;
          if (prov && prov.apiKey && String(prov.apiKey).trim()) {
            effectiveTarget.apiKey = String(prov.apiKey).trim();
            effectiveTarget.encrypted = false;
          }
        }
        const probeRes = await probeModelEndpoint(effectiveTarget, { timeoutMs: body.timeoutMs });
        sendJson(res, 200, probeRes);
        return;
      }
      if (req.method === "GET" && pathname === "/api/bridges/think-zh") {
        const { readThinkZhBridge } = await import("../../lib/think-zh-bridge.mjs");
        const bridge = readThinkZhBridge();
        sendJson(res, 200, { ok: true, connected: Boolean(bridge), bridge });
        return;
      }
      if (req.method === "GET" && pathname === "/api/proxy/metrics") {
        const raw = store.readCustomModelsRaw();
        const models = Array.isArray(raw?.models) ? raw.models : [];
        sendJson(res, 200, {
          ok: true,
          metrics: {
            mountedCount: models.length,
            enabledCount: models.filter((m) => m.enabled !== false).length,
            fallbackConfiguredCount: models.filter((m) => Array.isArray(m.fallbackModels) && m.fallbackModels.length > 0).length
          }
        });
        return;
      }
      if (req.method === "POST" && pathname === "/api/proxy/circuit-reset") {
        await readBody(req);
        const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
        sendJson(res, 200, {
          ok: true,
          reset: false,
          refreshed: Boolean(refresh?.refreshed),
          note: "已触发语言服务模型列表刷新；运行时代理断路器状态需在客户端进程内自然冷却或重启重置",
          refresh
        });
        return;
      }
      if (req.method === "POST" && pathname === "/api/native/clean-demos") {
        await readBody(req);
        const result = store.cleanDemoModels();
        const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
        sendJson(res, 200, { result, refresh, state: buildState() });
        return;
      }
      if (req.method === "POST" && pathname === "/api/native/refresh") {
        await readBody(req);
        const refresh = await store.refreshAntigravityModels();
        sendJson(res, 200, { refresh, state: buildState() });
        return;
      }
      if (req.method === "POST" && pathname === "/api/patch/generate-bat") {
        const body = await readBody(req);
        const result = store.createDesktopPatchBat({
          resourcesDir: body.resourcesDir,
          action: body.action || "install",
          pluginRoot: PLUGIN_ROOT
        });
        sendJson(res, 200, { result, state: buildState() });
        return;
      }
      if (req.method === "POST" && pathname === "/api/open-custom-models") {
        await readBody(req);
        const target = store.customModelsPath;
        if (process.platform === "win32" && fs.existsSync(target)) {
          const child = spawn("explorer.exe", [`/select,${target}`], { detached: true, stdio: "ignore" });
          child.unref();
        }
        sendJson(res, 200, { ok: true, path: target });
        return;
      }
      sendJson(res, 404, { error: "API route not found" });
    } catch (err) {
      const status = Number.isInteger(err?.statusCode) ? err.statusCode : 400;
      if (status === 413) {
        res.setHeader("Connection", "close");
      }
      sendJson(res, status, { error: err?.message || String(err) });
    }
    return;
  }

  res.writeHead(404);
  res.end("Not Found");
});

server.listen(PORT, "127.0.0.1", () => {
  const addr = server.address();
  if (addr && typeof addr === "object") actualPort = addr.port;
  console.log(`[azure-orbit console] listening on http://127.0.0.1:${actualPort}`);
  try {
    const __a = server.address();
    const __p = (__a && typeof __a === "object" && __a.port) ? __a.port : Number(PORT) || 0;
    const __t = (process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || process.env.ANTIGRAVITY_SIDECAR_AUTH_TOKEN || process.env.ANTIGRAVITY_SIDECAR_WEB_TOKEN || "").trim();
    const __u = __t ? `http://127.0.0.1:${__p}/?token=${encodeURIComponent(__t)}` : `http://127.0.0.1:${__p}/`;
    registerSidecarRuntime("azure-orbit", { port: __p, url: __u });
  } catch {}
});

function shutdown() {
  server.close(() => process.exit(0));
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
