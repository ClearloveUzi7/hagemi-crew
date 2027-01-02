#!/usr/bin/env node
/**
 * scripts/e2e-console-smoke.mjs
 * 控制台前端端到端防反弹冒烟门禁（Playwright + 隔离 SPA Proxy）。
 *
 * 覆盖核心闭环：
 *   1. 假绿守卫「单次放行」：多条历史拦截 → 点击 #btn-fg-allow-once → 轮询刷新 + 整页重载均不反弹；
 *   2. 假绿守卫「旧记录不复活」：最新记录已降级告警（blocked:false），旧 blocked:true 记录不得复活告警条；
 *   3. 假绿守卫总开关 #ac-fake-green-toggle 持久化防回弹；
 *   4. 派单自动装配开关 #orch-auto-match-toggle 持久化防回弹；
 *   5. 聊天室连续快速切换 3 个房间：不卡死、不回弹、每次点击只发 1 次详情请求；
 *   6. 全程零未捕获 pageerror、零 5xx 响应。
 *
 * 用法：
 *   node scripts/e2e-console-smoke.mjs           # 本地运行（缺 playwright 时提示并跳过）
 *   node scripts/e2e-console-smoke.mjs --strict  # 发版硬门禁（缺 playwright 直接 exit 1）
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const STRICT = process.argv.includes("--strict") || process.env.E2E_STRICT === "1";
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// 1. 彻底隔离临时数据目录，绝不读写用户真实 ~/.gemini，也不触碰本机运行中的 sidecar
const TEST_TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "hagemi-e2e-smoke-"));
process.env.EXTERNAL_ORCHESTRATOR_DATA_DIR = path.join(TEST_TMP_DIR, "external-orchestrator");
process.env.STITUO_DATA_DIR = path.join(TEST_TMP_DIR, "stitu-o-studio");
process.env.STITUO_PROVIDER_HEALTH_PATH = path.join(TEST_TMP_DIR, "provider-health.json");
process.env.STITUO_MODEL_PROBE_CACHE_PATH = path.join(TEST_TMP_DIR, "model-probe-cache.json");
process.env.STITUO_ORCH_BASE = "http://127.0.0.1:1";
process.env.STITUO_ORBIT_BASE = "http://127.0.0.1:1";
process.env.STITUO_AGENCY_BASE = "http://127.0.0.1:1";
process.on("exit", () => {
  try { fs.rmSync(TEST_TMP_DIR, { recursive: true, force: true }); } catch {}
});

async function loadPlaywright() {
  for (const pkg of ["playwright", "playwright-core"]) {
    try {
      const mod = await import(pkg);
      if (mod?.chromium) return mod.chromium;
    } catch {}
  }
  return null;
}

async function launchBrowser(chromium) {
  // 优先复用本机 Edge / Chrome，失败再回退 Playwright 内置 Chromium
  for (const channel of ["msedge", "chrome", undefined]) {
    try {
      return await chromium.launch({ headless: true, ...(channel ? { channel } : {}) });
    } catch {}
  }
  throw new Error("未找到可用的 Chromium/Edge/Chrome 浏览器内核");
}

/** 构造与 auto-continue sidecar 对齐的假绿守卫内存状态机（含多条历史脏记录） */
function createFakeGreenMockBackend() {
  const now = Date.now();
  const state = {
    enabled: true,
    allowOnce: false,
    // 预埋 3 条 10 分钟内的未放行拦截记录，复现「旧记录复活」场景
    blocks: [
      { t: now - 30_000, blocked: true, allowed: false, reason: "PowerShell -ErrorAction SilentlyContinue", count: 2 },
      { t: now - 120_000, blocked: true, allowed: false, reason: "旧拦截记录 #2", count: 1 },
      { t: now - 240_000, blocked: true, allowed: false, reason: "旧拦截记录 #1", count: 1 },
    ],
  };

  function buildPayload() {
    const last = state.blocks[0] || null;
    const newestBlocked = !!(last && last.blocked === true && !last.allowed);
    const recent = !!(last && (Date.now() - Number(last.t)) < 10 * 60 * 1000);
    const hit = state.enabled && !state.allowOnce && newestBlocked && recent;
    return {
      config: { enabled: true, fakeGreenGuard: state.enabled, fakeGreenAllowOnce: state.allowOnce },
      stats: { todayCount: 0 },
      sessions: [],
      log: [],
      resumeAfterCompact: {
        config: { enabled: false, dryRun: true, mode: "notify", scope: "loop-only" },
        records: [],
      },
      fakeGreenGuard: {
        enabled: state.enabled,
        allowOnce: state.allowOnce,
        hit,
        hitReason: hit ? last.reason : "",
        reason: last ? last.reason : "",
        last,
        blocks: state.blocks,
        blockedToday: state.blocks.filter((b) => b.blocked).length,
        warnedToday: state.blocks.filter((b) => !b.blocked && !b.allowed).length,
        allowedOnceToday: state.blocks.filter((b) => b.allowed).length,
      },
    };
  }

  function allowOnce(on = true) {
    state.allowOnce = on;
    let resolved = 0;
    if (on) {
      for (const rec of state.blocks) {
        if (rec.blocked === true && !rec.allowed) {
          rec.allowed = true;
          rec.allowSource = "ui-allow-once";
          rec.allowedAt = Date.now();
          resolved += 1;
        }
      }
    }
    const payload = buildPayload();
    return { ok: true, allowOnce: on, resolved, fakeGreenGuard: payload.fakeGreenGuard, state: payload };
  }

  function setDegradedLatestWithOldBlocked() {
    const tNow = Date.now();
    state.allowOnce = false;
    // 最新一条已是超限降级告警（blocked:false），但 10 分钟内仍残留旧 blocked:true 记录
    state.blocks = [
      { t: tNow - 10_000, blocked: false, allowed: false, reason: "超限降级告警", count: 3 },
      { t: tNow - 90_000, blocked: true, allowed: false, reason: "历史旧拦截（不应复活）", count: 1 },
    ];
  }

  return { state, buildPayload, allowOnce, setDegradedLatestWithOldBlocked };
}

async function run() {
  const { createSpaProxy } = await import("../core/spa-proxy.mjs");
  const chromium = await loadPlaywright();
  if (!chromium) {
    const msg = "未安装 playwright / playwright-core；可执行: npm i -D playwright-core";
    if (STRICT) {
      console.error("[e2e-console-smoke] " + msg + "（--strict 模式下阻断通过）");
      process.exit(1);
    }
    console.warn("[E2E-SKIPPED] " + msg + "（非 strict 模式，跳过浏览器冒烟）");
    process.exit(0);
  }

  // 本地假 auto-continue 探活桩：避免 createCoreApiRoutes 启动探针触碰真实 18797，或在未运行时 spawn 内置 sidecar
  const acStub = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise((resolve) => acStub.listen(0, "127.0.0.1", resolve));
  process.env.STITUO_AUTOCONTINUE_BASE = "http://127.0.0.1:" + acStub.address().port;

  const mockAdapter = {
    getHealth: () => ({ ok: true, mode: "e2e-smoke" }),
    listTools: () => [{ name: "so_room_list" }],
    listRules: () => [],
    callTool: async () => ({ result: { content: [{ text: "{}" }] } }),
  };

  // core-api 需要 bus/router 注入，否则 /api/health /api/tools /api/rules /api/traces /api/tool 会返回 503
  const stubBus = {
    healthbar: () => ({ state: "ok", preset: "", fuse: { fused: false }, activePolicies: 0 }),
    getTraceStore: () => new Map(),
    getRules: () => [],
    getActiveRules: () => [],
    getActivePreset: () => null,
    addRule: () => ({ ok: true }),
    deleteRule: () => ({ ok: true }),
    emit: async () => ({ ok: true }),
    getCausalChain: () => [],
    activatePreset: () => ({ ok: true }),
    deactivatePreset: () => ({ ok: true }),
  };
  const stubRouter = {
    getRoutes: () => [],
    callTool: async () => ({ ok: true, result: { content: [{ text: "{}" }] } }),
    pool: {
      health: () => ({ modules: {} }),
      start: async () => {},
      sendRpc: async () => ({}),
    },
  };

  const proxy = createSpaProxy({
    spaDir: REPO_ROOT,
    port: 0,
    indexFile: "stitu_console.html",
    adapter: mockAdapter,
    bus: stubBus,
    router: stubRouter,
    writeRuntime: false,
  });
  const srv = await proxy.start();
  const baseUrl = ["http", "://127.0.0.1:", String(srv.port)].join("");
  const fgMock = createFakeGreenMockBackend();
  const orchState = { autoMatchConstraints: false };
  const unhandledApiHits = [];
  // 聊天室房间列表状态机：支持 DELETE /api/chatrooms/:id 真实移除，供「删房间」断言使用
  const chatroomRooms = [
    { id: "room_e2e_1", title: "房间一", mode: "group", pinned: false, messageCount: 1 },
    { id: "room_e2e_2", title: "房间二", mode: "group", pinned: false, messageCount: 1 },
    { id: "room_e2e_3", title: "房间三", mode: "group", pinned: false, messageCount: 1 },
  ];
  const chatroomDeleteLog = [];
  // 房间回收站状态机：软删进 trash，支持列表/还原/彻底删除/清空
  const chatroomTrash = [];
  let trashSeq = 0;
  // Skills 安装 mock 控制：延迟 / 失败（用于断言 UI 不被阻塞、按钮不卡死）
  const skillsInstallCfg = { delayMs: 0, fail: false, hits: 0 };
  // P2-3 项目插件池 mock 状态（供断言 9：预览 → 导入 → 挂载 → 卸载 → 移除）
  const skillPoolState = { entries: [], mounts: [] };
  // P1-5 宿主额度 mock 状态（供断言 10：打开只读缓存 → 点击刷新才 POST）
  const quotaNow = Date.now();
  const hostQuotaState = {
    hits: 0,
    snapshot: {
      schema: "hagemi.host-quota/v1",
      fetchedAt: new Date(quotaNow - 42_000).toISOString(),
      fetchedAtMs: quotaNow - 42_000,
      source: "agy usage --json",
      hasFiveHour: true,
      groups: [
        {
          name: "Gemini Models",
          description: "",
          buckets: [
            { id: "gemini-5h", name: "Five Hour Limit Remaining", description: "", window: "5h", remainingFraction: 0.971813440322876, remainingPct: 97.2, resetTime: new Date(quotaNow + 4 * 3600 * 1000).toISOString() },
            { id: "gemini-weekly", name: "Weekly Limit Remaining", description: "", window: "weekly", remainingFraction: 0.9008955955505371, remainingPct: 90.1, resetTime: new Date(quotaNow + 5 * 24 * 3600 * 1000).toISOString() },
          ],
        },
      ],
    },
  };

  let browser;
  const pageErrors = [];
  const server5xx = [];

  try {
    browser = await launchBrowser(chromium);
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
    // 跳过新手引导遮罩，避免 #hg-onboard-mask 拦截点击
    await context.addInitScript(() => {
      try { localStorage.setItem("hagemi_onboard_done_v1", "1"); } catch {}
    });
    const page = await context.newPage();

    page.on("pageerror", (err) => pageErrors.push(String(err?.message || err)));
    page.on("response", (res) => {
      if (res.status() >= 500) server5xx.push(`${res.status()} ${res.url()}`);
    });

    const json = (route, status, obj) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(obj) });

    const CORE_PASSTHROUGH = new Set([
      "/api/health",
      "/api/tools",
      "/api/tool",
      "/api/rules",
      "/api/rules/delete",
      "/api/traces",
      "/api/preset",
      "/api/fuse-check",
      "/api/avatars",
    ]);

    // 统一 API 拦截：核心接口走真实 spa-proxy（已注入 stub bus/router），
    // 其余外部 sidecar / 持久化接口全部回 200 内存态，保证零 5xx 且不碰真实 ~/.gemini 数据。
    const chatroomDetailCounts = Object.create(null);
    const chatroomDetailLog = [];
    await page.route("**/api/**", async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const p = u.pathname;
      const method = req.method();
      let body = {};
      try { if (method !== "GET" && method !== "HEAD") body = req.postDataJSON() || {}; } catch {}

      // --- 自动续跑 / 假绿守卫状态机 ---
      if (p === "/api/autocontinue/state" && method === "GET") {
        return json(route, 200, fgMock.buildPayload());
      }
      if (p === "/api/autocontinue/fake-green/allow-once" && method === "POST") {
        return json(route, 200, fgMock.allowOnce(typeof body.on === "boolean" ? body.on : true));
      }
      if (p === "/api/autocontinue/config" && method === "POST") {
        if (typeof body.fakeGreenGuard === "boolean") fgMock.state.enabled = body.fakeGreenGuard;
        if (typeof body.fakeGreenAllowOnce === "boolean") fgMock.allowOnce(body.fakeGreenAllowOnce);
        return json(route, 200, { ok: true, config: fgMock.buildPayload().config });
      }
      if (p === "/api/autocontinue/config" && method === "GET") {
        return json(route, 200, { ok: true, config: fgMock.buildPayload().config });
      }
      if (p === "/api/autocontinue" || p.startsWith("/api/autocontinue/")) {
        if (p === "/api/autocontinue/sessions") return json(route, 200, { ok: true, sessions: [], items: [], count: 0 });
        if (p === "/api/autocontinue/projects") return json(route, 200, { ok: true, projects: [], items: [] });
        if (p === "/api/autocontinue/toggle") return json(route, 200, { ok: true, config: fgMock.buildPayload().config });
        if (p === "/api/autocontinue/resume-after-compact") {
          return json(route, 200, {
            ok: true,
            resumeAfterCompact: { config: { enabled: !!body.enabled, dryRun: true, mode: "notify", scope: "loop-only" }, records: [] },
          });
        }
        return json(route, 200, { ok: true });
      }

      // --- 派单自动装配（orch）状态机 ---
      if (p === "/api/orch/state" && method === "GET") {
        return json(route, 200, {
          ok: true,
          masterEnabled: true,
          config: { worker: { autoMatchConstraints: orchState.autoMatchConstraints } },
          breakers: {},
          runs: [],
          activeRuns: [],
          archivedRuns: [],
          analytics: {},
        });
      }
      if (p === "/api/orch/settings" && method === "POST") {
        if (body?.worker && typeof body.worker.autoMatchConstraints === "boolean") {
          orchState.autoMatchConstraints = body.worker.autoMatchConstraints;
        }
        return json(route, 200, { ok: true, config: { worker: { autoMatchConstraints: orchState.autoMatchConstraints } } });
      }
      if (p === "/api/orch/health") return json(route, 200, { ok: true, health: {} });
      if (p === "/api/orch/ledger") return json(route, 200, { ok: true, analytics: {} });
      if (p === "/api/orch/requests") return json(route, 200, { ok: true, mode: "transcript-only", total: 0, anomalyCounts: {}, requests: [] });
      if (p === "/api/orch/cli/status") return json(route, 200, { ok: true, bridges: { codex: { available: false, path: null, version: null }, claude: { available: false, path: null, version: null } }, lanes: {}, locks: { active: [], cleaned: 0 } });
      if (p === "/api/orch/cli/execute") return json(route, 200, { ok: false, result: { schema: "delegate-relay.result.v1", status: "blocked", summary: "e2e-mock" } });
      if (p === "/api/orch/worktree/diff") return json(route, 200, { ok: true, branch: "main", files: [], untracked: [], totalAdditions: 0, totalDeletions: 0 });
      if (p === "/api/orch/delegation-tree") return json(route, 200, { ok: true, roots: [], totalNodes: 0, rootCount: 0, edgeCount: 0, maxDepth: 0 });
      if (p === "/api/orch/vault/status") return json(route, 200, { ok: true, vault: { backend: "windows-dpapi", available: true }, providersTotal: 0, vaultProtectedCount: 0, plaintextCount: 0 });
      if (p === "/api/orch/vault/migrate") return json(route, 200, { ok: true, migrated: 0, skipped: 0 });
      if (p.startsWith("/api/system/proxy/")) return json(route, 200, { ok: true, config: { enabled: false, proxyUrl: "", extraBypass: [], mandatoryBypass: ["localhost", "127.0.0.1"] }, candidates: [], reachable: [] });
      if (p === "/api/system/briefing") return json(route, 200, { ok: true, today: [], waitingOnYou: [], blockedOrStalled: [], markdown: "### Chief of Staff" });
      if (p === "/api/system/companions") return json(route, 200, { ok: true, pluginsDir: "", companions: [], rejected: [] });
      if (p === "/api/system/update/channel") return json(route, 200, { ok: true, channel: body?.channel || "stable" });
      if (p.startsWith("/api/system/sync/")) return json(route, 200, { ok: true, deviceCount: 0, devices: [] });
      if (p === "/api/orch/live-board") {
        return json(route, 200, { ok: true, runs: [], active: [], budgetGuard: { open: false, tokensLastHour: 0, consecutiveFailures: 0 } });
      }
      if (p === "/api/orch" || p.startsWith("/api/orch/")) {
        return json(route, 200, { ok: true });
      }
      if (p === "/api/orbit" || p.startsWith("/api/orbit/")) {
        return json(route, 200, { ok: true, nativeModels: [], providers: [], presets: [], patchStatus: {} });
      }

      // --- 外部 sidecar / 用户态存储转发接口：全部内存桩，防止读写真实 ~/.gemini/stitu-o-studio ---
      if (p === "/api/experts" || p.startsWith("/api/experts/")) {
        return json(route, 200, { ok: true, items: [], experts: [], total: 0, count: 0 });
      }
      if (p === "/api/agency-status") return json(route, 200, { ok: true, reachable: false, base: "e2e-mock", health: {} });
      if (p === "/api/agency/eval-index") return json(route, 200, { ok: true, entries: {} });
      if (p.startsWith("/api/roi/")) {
        return json(route, 200, { ok: true, summary: { models: [], totals: {}, recommendations: [], routingChains: [] } });
      }
      if (p === "/api/pipelines" || p.startsWith("/api/pipelines/")) {
        return json(route, 200, { ok: true, stages: [], pipelines: [] });
      }
      // --- 聊天室切房间竞态 E2E mock ---
      if (p === "/api/chatrooms" && method === "GET") {
        return json(route, 200, {
          ok: true,
          rooms: chatroomRooms.map((r) => ({ ...r })),
          templates: [], personas: [], modePresets: {},
          userProfile: { name: "测试", avatar: "" },
          hostProfile: { name: "主席", avatar: "" },
          modelHealth: {},
        });
      }
      {
        const delMatch = p.match(/^\/api\/chatrooms\/([^/]+)$/);
        if (delMatch && method === "DELETE") {
          const delId = decodeURIComponent(delMatch[1]);
          chatroomDeleteLog.push(delId);
          const idx = chatroomRooms.findIndex((r) => r.id === delId);
          if (idx >= 0) {
            // 软删：把房间移入 mock 回收站（保留 7 天）
            const moved = chatroomRooms.splice(idx, 1)[0];
            const now = Date.now();
            trashSeq += 1;
            chatroomTrash.unshift({
              trashId: `trash_${delId}_${trashSeq}`,
              roomId: delId,
              title: moved.title,
              mode: moved.mode || "group",
              pinned: false,
              messageCount: moved.messageCount || 1,
              deletedAt: now,
              expiresAt: now + 7 * 24 * 60 * 60 * 1000,
              remainMs: 7 * 24 * 60 * 60 * 1000,
              remainDays: 7,
            });
          }
          return json(route, 200, { ok: true, id: delId, rooms: chatroomRooms.map((r) => ({ ...r })) });
        }
      }
      // --- 房间回收站 mock（列表 / 还原 / 清空 / 彻底删除）---
      if (p === "/api/chatrooms/trash" && method === "GET") {
        return json(route, 200, { ok: true, trash: chatroomTrash.map((t) => ({ ...t })), ttlDays: 7 });
      }
      if (p === "/api/chatrooms/trash/restore" && method === "POST") {
        const tid = String(body?.trashId || "").trim();
        if (!tid) return json(route, 400, { ok: false, error: "trashId required" });
        const i = chatroomTrash.findIndex((t) => t.trashId === tid);
        if (i < 0) return json(route, 404, { ok: false, error: "not found in trash" });
        const entry = chatroomTrash.splice(i, 1)[0];
        let targetId = entry.roomId;
        if (chatroomRooms.some((r) => r.id === targetId)) targetId = `${targetId}_restored_${Date.now().toString(36)}`;
        const restored = {
          id: targetId,
          title: entry.title,
          mode: entry.mode || "group",
          pinned: false,
          messageCount: entry.messageCount || 1,
        };
        chatroomRooms.push(restored);
        return json(route, 200, {
          ok: true,
          room: { ...restored },
          rooms: chatroomRooms.map((r) => ({ ...r })),
          trash: chatroomTrash.map((t) => ({ ...t })),
        });
      }
      if (p === "/api/chatrooms/trash/empty" && method === "POST") {
        const cleared = chatroomTrash.length;
        chatroomTrash.length = 0;
        return json(route, 200, { ok: true, cleared, trash: [] });
      }
      {
        const trashDel = p.match(/^\/api\/chatrooms\/trash\/([^/]+)$/);
        if (trashDel && method === "DELETE") {
          const tid = decodeURIComponent(trashDel[1]);
          const i = chatroomTrash.findIndex((t) => t.trashId === tid);
          const deleted = i >= 0;
          if (deleted) chatroomTrash.splice(i, 1);
          return json(route, 200, { ok: true, deleted, trash: chatroomTrash.map((t) => ({ ...t })) });
        }
      }
      // --- Skills 安装 mock（支持延迟与失败注入）---
      if (p === "/api/skills/install" && method === "POST") {
        skillsInstallCfg.hits += 1;
        if (skillsInstallCfg.delayMs > 0) await new Promise((r) => setTimeout(r, skillsInstallCfg.delayMs));
        // 用 400（非 5xx，避免触发全局 5xx 守卫）模拟安装失败
        if (skillsInstallCfg.fail) return json(route, 400, { ok: false, error: "e2e mock install failure" });
        return json(route, 200, {
          ok: true,
          mode: body?.mode || "install",
          slug: body?.slug || "mock-skill",
          fetchedFrom: "mock",
          degraded: false,
          chars: 120,
          ruleId: `skill-${body?.slug || "mock-skill"}`,
          installedPath: "/tmp/mock/skills",
        });
      }
      if (p === "/api/skills/search") {
        return json(route, 200, {
          ok: true,
          effectiveQuery: "mock",
          skills: [
            {
              slug: "e2e-mock-skill",
              source: "mock/repo",
              description: "E2E 测试用技能简介",
              id: "mock-1",
            },
          ],
        });
      }
      if (p === "/api/chatrooms/eval-matrix" && method === "GET") {
        return json(route, 200, { ok: true, matrix: { entries: [] }, slots: {} });
      }
      {
        const cm = p.match(/^\/api\/chatrooms\/([^/]+)(\/memory|\/events)?$/);
        if (cm && method === "GET") {
          const roomId = decodeURIComponent(cm[1]);
          if (cm[2] === "/memory") {
            return json(route, 200, { ok: true, memory: { sharedFacts: [], memberNotes: {} }, episodes: [], globalNotes: {} });
          }
          if (cm[2] === "/events") {
            return route.fulfill({ status: 204, body: "" });
          }
          const titles = { room_e2e_1: "房间一", room_e2e_2: "房间二", room_e2e_3: "房间三" };
          if (titles[roomId]) {
            chatroomDetailCounts[roomId] = (chatroomDetailCounts[roomId] || 0) + 1;
            chatroomDetailLog.push(roomId);
            const delay = roomId === "room_e2e_1" ? 30 : 600;
            await new Promise((r) => setTimeout(r, delay));
            try {
              return await json(route, 200, {
                ok: true,
                room: { id: roomId, title: titles[roomId], mode: "group", rules: {}, billingMode: "direct", members: [], state: {}, messageCount: 1 },
                messages: [{ id: "m1", role: "assistant", senderType: "member", senderName: "成员", memberId: "m1", content: "来自" + titles[roomId] + "的消息", createdAt: Date.now() }],
                summaries: [],
                snapshot: null,
              });
            } catch (err) {
              if (!/closed|disposed|already handled|Target/i.test(String(err?.message || err))) {
                throw err;
              }
              return undefined;
            }
          }
        }
      }
      if (p === "/api/chatrooms" || p.startsWith("/api/chatrooms/")) {
        return json(route, 200, { ok: true, rooms: [], personas: [], messages: [], items: [], matrix: {}, slots: {} });
      }
      if (p === "/api/projects") {
        return json(route, 200, { ok: true, current: "", projects: [] });
      }
      if (p === "/api/skills/sf-domains") {
        return json(route, 200, { ok: true, domains: [] });
      }
      if (p === "/api/skills/installed") {
        return json(route, 200, { ok: true, global: [], project: [] });
      }
      if (p === "/api/skills/descs/stream" && method === "GET") {
        return route.fulfill({
          status: 200,
          contentType: "text/event-stream; charset=utf-8",
          body: 'event: done\ndata: {"ok":true,"count":0}\n\n',
        });
      }
      if (p === "/api/skills/descs" && method === "GET") {
        return json(route, 200, { ok: true, descs: {}, zh: {} });
      }
      if (p === "/api/lens/state" && method === "GET") {
        return json(route, 200, { ok: true, activeAccountId: "", accounts: [], activeRuns: [], uncollectedRuns: [], history: [] });
      }
      if (p.startsWith("/api/lens/")) {
        return json(route, 200, { ok: true });
      }
      if (p === "/api/skills/usage") {
        return json(route, 200, { ok: true, activeSlugs: [], usage: {} });
      }
      if (p === "/api/skills/stars" && method === "GET") {
        return json(route, 200, { ok: true, stars: {}, updatedAt: {} });
      }
      // --- P2-3 项目插件池 mock（预览/导入/挂载/卸载/移除本地状态机）---
      if (p === "/api/skills/pool" && method === "GET") {
        const pr = u.searchParams.get("projectRoot") || "";
        const entries = skillPoolState.entries.map((e) => (u.searchParams.get("verify") === "1" ? { ...e, verify: { ok: true } } : e));
        const mounts = pr
          ? skillPoolState.mounts.filter((m) => String(m.projectRoot || "").toLowerCase() === pr.toLowerCase())
          : skillPoolState.mounts;
        return json(route, 200, { ok: true, schema: "hagemi.skill-pool/v1", mountsSchema: "hagemi.skill-mounts/v1", entries, mounts });
      }
      if (p === "/api/skills/pool/convert-preview" && method === "POST") {
        const slug = body?.slug || "e2e-pool-skill";
        return json(route, 200, {
          ok: true,
          slug,
          name: slug,
          description: "E2E 插件池预览说明",
          skillMd: `---\nname: ${slug}\ndescription: "E2E 插件池预览说明"\n---\n\n# E2E Pool\n\n正文。\n`,
          skillMdBytes: 72,
          warnings: ["DROPPED_FRONTMATTER_KEYS:globs"],
          source: { ecosystem: body?.ecosystem || "cursor", outputSha256: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" },
        });
      }
      if (p === "/api/skills/pool/import" && method === "POST") {
        const slug = body?.slug || "e2e-pool-skill";
        const entry = {
          id: "sk_e2e0123456789ab",
          slug,
          name: slug,
          description: "E2E 插件池预览说明",
          source: { ecosystem: body?.ecosystem || "cursor", outputSha256: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" },
          warnings: [],
        };
        const deduped = skillPoolState.entries.some((e) => e.id === entry.id);
        if (!deduped) skillPoolState.entries.push(entry);
        return json(route, 200, { ok: true, entry, deduped, replaced: false });
      }
      if (p === "/api/skills/pool/mount" && method === "POST") {
        const id = body?.id || "sk_e2e0123456789ab";
        const entry = skillPoolState.entries.find((e) => e.id === id);
        const slug = entry?.slug || "e2e-pool-skill";
        const projectRoot = body?.projectRoot || "";
        const alreadyMounted = skillPoolState.mounts.some((m) => m.id === id);
        const linkPath = `${projectRoot}/.agy/skills/${slug}`;
        if (!alreadyMounted) skillPoolState.mounts.push({ id, slug, projectRoot, linkPath });
        return json(route, 200, { ok: true, id, slug, alreadyMounted, linkPath, excludeAdded: !alreadyMounted });
      }
      if (p === "/api/skills/pool/unmount" && method === "POST") {
        const id = body?.id || "sk_e2e0123456789ab";
        const before = skillPoolState.mounts.length;
        skillPoolState.mounts = skillPoolState.mounts.filter((m) => m.id !== id);
        return json(route, 200, { ok: true, id, removedLink: skillPoolState.mounts.length < before, excludeRemoved: true, alreadyGone: false });
      }
      if (p === "/api/skills/pool/remove" && method === "POST") {
        const id = body?.id || "sk_e2e0123456789ab";
        skillPoolState.entries = skillPoolState.entries.filter((e) => e.id !== id);
        return json(route, 200, { ok: true, removed: id });
      }
      if (p === "/api/host-quota" && method === "GET") {
        return json(route, 200, { ok: true, schema: "hagemi.host-quota/v1", available: true, snapshot: hostQuotaState.snapshot, ageSec: 42, stale: false, staleMs: 1800000 });
      }
      if (p === "/api/host-quota/refresh" && method === "POST") {
        hostQuotaState.hits += 1;
        const refreshed = JSON.parse(JSON.stringify(hostQuotaState.snapshot));
        refreshed.groups[0].buckets[0].remainingFraction = 0.875;
        refreshed.groups[0].buckets[0].remainingPct = 87.5;
        hostQuotaState.snapshot = refreshed;
        return json(route, 200, { ok: true, schema: "hagemi.host-quota/v1", available: true, refreshed: true, snapshot: refreshed, ageSec: 0, stale: false, staleMs: 1800000 });
      }
      if (p === "/api/system/context-hud") {
        return json(route, 200, { ok: true, available: false, conversationId: null, usedTokens: 0, maxTokens: 512000, percent: 0, level: "safe", cachedRate: 0, updatedAt: null });
      }
      if (p === "/api/ui-lang") {
        return json(route, 200, { ok: true, lang: method === "POST" ? (body?.lang || "zh") : "zh" });
      }
      if (p === "/api/composer/insert" && method === "POST") {
        return json(route, 200, { ok: true, inserted: false });
      }
      if (p === "/api/system/update/check") return json(route, 200, { ok: false, hasRepo: false, currentVersion: "e2e-smoke", error: "e2e mock" });
      if (p === "/api/system/update/apply") return json(route, 200, { ok: false, error: "e2e mock" });

      if (CORE_PASSTHROUGH.has(p)) return route.continue();

      unhandledApiHits.push(`${method} ${p}`);
      return json(route, 404, { ok: false, error: `unhandled mock api route: ${method} ${p}` });
    });

    await page.goto(baseUrl, { waitUntil: "networkidle" });

    async function openPerspective(name) {
      await page.locator(`button.view-tab[data-perspective="${name}"]`).click();
      await page.waitForFunction(
        (n) => !!document.querySelector(`#persp-${n}`)?.classList.contains("active"),
        name,
        { timeout: 5000 },
      );
      await page.waitForLoadState("networkidle");
    }

    // === 断言 1：假绿守卫「单次放行」防反弹闭环 ===
    await openPerspective("guard");
    const allowBtnInToolbar = await page.evaluate(() => {
      const btn = document.querySelector("#btn-fg-allow-once");
      const hdr = document.querySelector("#panel-fake-green-guard .panel-hdr");
      if (!btn || !hdr) return false;
      const cs = getComputedStyle(btn);
      return hdr.contains(btn) && cs.display !== "none" && cs.visibility !== "hidden";
    });
    assert.equal(allowBtnInToolbar, true, "单次放行按钮应常驻在面板顶部 .panel-hdr 工具栏且可见可点击");
    await page.waitForFunction(() => {
      const el = document.querySelector("#ac-fake-green-warn");
      return el && getComputedStyle(el).display === "flex";
    }, { timeout: 8000 });

    const badgeBefore = (await page.locator("#ac-fake-green-badge").textContent())?.trim();
    assert.equal(badgeBefore, "已命中", `初始徽标应为「已命中」，实际: ${badgeBefore}`);

    const allowResp = page.waitForResponse((r) => r.url().includes("/api/autocontinue/fake-green/allow-once") && r.request().method() === "POST");
    await page.locator("#btn-fg-allow-once").click();
    await allowResp;
    assert.equal(fgMock.state.allowOnce, true, "单次放行 POST 未到达状态机");

    // 立刻模拟 15 秒轮询刷新，确认不反弹
    await page.evaluate(async () => { if (window.refreshContextHud) await window.refreshContextHud(); });
    await page.waitForFunction(() => {
      const el = document.querySelector("#ac-fake-green-warn");
      return el && getComputedStyle(el).display === "none";
    }, { timeout: 5000 });

    // 整页重载，确认持久化生效、徽标为「单次放行已就绪」且告警条不复活
    await page.reload({ waitUntil: "networkidle" });
    await openPerspective("guard");
    const warnDisplayAfterReload = await page.evaluate(() => getComputedStyle(document.querySelector("#ac-fake-green-warn")).display);
    assert.equal(warnDisplayAfterReload, "none", "重载后假绿告警条反弹复现！");
    assert.equal(await page.locator("#btn-fg-allow-once").isVisible(), true, "告警条隐藏时单次放行按钮仍应常驻可见可点击");
    const badgeAfterReload = (await page.locator("#ac-fake-green-badge").textContent())?.trim();
    assert.equal(badgeAfterReload, "单次放行已就绪", `重载后徽标应为「单次放行已就绪」，实际: ${badgeAfterReload}`);
    console.log("  [PASS] 1. 假绿守卫「单次放行」点击 + 轮询 + 重载防反弹闭环");

    // === 断言 2：旧 blocked:true 记录不得复活告警条 ===
    fgMock.setDegradedLatestWithOldBlocked();
    await page.evaluate(async () => { if (window.refreshContextHud) await window.refreshContextHud(); });
    const warnDisplayDegraded = await page.evaluate(() => getComputedStyle(document.querySelector("#ac-fake-green-warn")).display);
    assert.equal(warnDisplayDegraded, "none", "历史旧 blocked 记录导致告警条复活！");
    console.log("  [PASS] 2. 最新记录已降级时，历史旧拦截记录不复活告警条");

    // === 断言 3：假绿守卫总开关持久化不回弹 ===
    await openPerspective("guard");
    const fgToggle = page.locator("#ac-fake-green-toggle");
    assert.equal(await fgToggle.count(), 1, "未找到 #ac-fake-green-toggle");
    await page.waitForFunction(() => document.querySelector("#ac-fake-green-toggle")?.checked === true, { timeout: 5000 });
    const fgCfgResp = page.waitForResponse((r) => r.url().includes("/api/autocontinue/config") && r.request().method() === "POST");
    await fgToggle.uncheck();
    await fgCfgResp;
    assert.equal(fgMock.state.enabled, false, "关闭假绿守卫开关 POST 未更新状态机");
    await page.waitForFunction(() => document.querySelector("#ac-fake-green-toggle")?.checked === false, { timeout: 5000 });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(
      () => document.querySelector("#ac-fake-green-badge")?.textContent?.trim() === "未启用",
      { timeout: 5000 },
    );
    assert.equal(await fgToggle.isChecked(), false, "关闭假绿守卫开关后重载发生回弹！");
    console.log("  [PASS] 3. 假绿守卫总开关关闭 + 重载持久化");

    // === 断言 4：派单自动装配开关持久化不回弹 ===
    await openPerspective("models");
    const autoMatchToggle = page.locator("#orch-auto-match-toggle");
    assert.equal(await autoMatchToggle.count(), 1, "未找到 #orch-auto-match-toggle");
    await page.waitForFunction(() => document.querySelector("#orch-auto-match-toggle")?.checked === false, { timeout: 5000 });
    const orchResp = page.waitForResponse((r) => r.url().includes("/api/orch/settings") && r.request().method() === "POST");
    await autoMatchToggle.check();
    await orchResp;
    assert.equal(orchState.autoMatchConstraints, true, "派单自动装配 POST 未更新状态机");
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForFunction(() => document.querySelector("#orch-auto-match-toggle")?.checked === true, { timeout: 5000 });
    assert.equal(await autoMatchToggle.isChecked(), true, "开启派单自动装配开关后重载发生回弹！");
    console.log("  [PASS] 4. 派单自动装配开关开启 + 重载持久化");

    // === 断言 5：聊天室连续快速切换 3 个房间不卡死、不回弹、只发 1 次请求 ===
    await openPerspective("chatroom");
    await page.waitForFunction(() => window.HaGemiChatroom && window.HaGemiChatroom.getState()?.room?.id === "room_e2e_1", { timeout: 8000 });
    await page.waitForFunction(() => document.querySelectorAll(".cr-room-item").length === 3, { timeout: 5000 });
    for (const k of Object.keys(chatroomDetailCounts)) delete chatroomDetailCounts[k];
    chatroomDetailLog.length = 0;

    async function waitDetailRequest(id) {
      const deadline = Date.now() + 3000;
      while (!chatroomDetailLog.includes(id)) {
        if (Date.now() > deadline) throw new Error(`未捕获到 ${id} 的详情请求`);
        await new Promise((r) => setTimeout(r, 10));
      }
    }
    await page.locator('[data-cr-room="room_e2e_2"]').click();
    await waitDetailRequest("room_e2e_2");
    await page.locator('[data-cr-room="room_e2e_3"]').click();
    await waitDetailRequest("room_e2e_3");
    await page.locator('[data-cr-room="room_e2e_1"]').click();
    await waitDetailRequest("room_e2e_1");
    await page.waitForFunction(() => {
      const st = window.HaGemiChatroom?.getState?.();
      const active = document.querySelector('.cr-room-item.active[data-cr-room="room_e2e_1"]');
      const msgs = document.querySelector("#cr-messages")?.innerText || "";
      return st?.room?.id === "room_e2e_1" && !!active && msgs.includes("来自房间一的消息");
    }, { timeout: 8000 });
    await page.waitForTimeout(900);
    const finalChatState = await page.evaluate(() => window.HaGemiChatroom.getState());
    assert.equal(finalChatState.room?.id, "room_e2e_1", "快速切换后最终房间回弹或卡死");
    assert.equal(await page.locator('.cr-room-item.active[data-cr-room="room_e2e_1"]').count(), 1, "侧栏选中态回弹");
    const finalChatMsgs = await page.locator("#cr-messages").innerText();
    assert.ok(finalChatMsgs.includes("来自房间一的消息"), "旧房间消息覆写了当前房间");
    assert.equal(chatroomDetailCounts.room_e2e_2, 1, "room_e2e_2 详情请求次数应为 1（防双触发）");
    assert.equal(chatroomDetailCounts.room_e2e_3, 1, "room_e2e_3 详情请求次数应为 1（防双触发）");
    assert.equal(chatroomDetailCounts.room_e2e_1, 1, "room_e2e_1 详情请求次数应为 1（防双触发）");
    assert.equal(chatroomDetailLog.length, 3, "3 个房间应总共只发 3 次详情请求");
    console.log("  [PASS] 5. 聊天室连续快速切换 3 个房间不卡死、不回弹、只发 1 次请求");

    // === 断言 6：删除房间走页内确认弹窗（不依赖原生 window.confirm） ===
    // 把原生 confirm 替换为「恒返回 false 并计数」，模拟内嵌 sidecar 压制原生 confirm 的真实环境
    await page.evaluate(() => {
      window.__nativeConfirmCalls = 0;
      window.confirm = () => { window.__nativeConfirmCalls += 1; return false; };
    });
    const delTargetId = "room_e2e_3";
    assert.equal(
      await page.locator(`[data-cr-del="${delTargetId}"]`).count(),
      1,
      "未找到可删房间的 ✕ 按钮 [data-cr-del]",
    );
    await page.locator(`[data-cr-del="${delTargetId}"]`).click();
    await page.waitForFunction(
      () => document.querySelector("#stitu-confirm-modal")?.classList.contains("open"),
      { timeout: 5000 },
    );
    const nativeConfirmCalls = await page.evaluate(() => window.__nativeConfirmCalls || 0);
    assert.equal(nativeConfirmCalls, 0, `删除房间仍调用了原生 window.confirm（次数=${nativeConfirmCalls}）`);
    const delRespPromise = page.waitForResponse(
      (r) => /\/api\/chatrooms\/[^/]+$/.test(new URL(r.url()).pathname) && r.request().method() === "DELETE",
      { timeout: 8000 },
    );
    await page.locator("#stitu-confirm-ok").click();
    const delResp = await delRespPromise;
    const delPath = new URL(delResp.url()).pathname;
    assert.equal(
      delPath,
      `/api/chatrooms/${delTargetId}`,
      `DELETE 请求路径应为 /api/chatrooms/${delTargetId}，实际: ${delPath}`,
    );
    assert.ok(chatroomDeleteLog.includes(delTargetId), "mock 状态机未收到该房间的 DELETE 请求");
    await page.waitForFunction(
      (id) => !document.querySelector(`.cr-room-item[data-cr-room="${id}"]`),
      delTargetId,
      { timeout: 8000 },
    );
    assert.equal(
      await page.locator(`.cr-room-item[data-cr-room="${delTargetId}"]`).count(),
      0,
      "确认删除后房间未从 DOM 移除",
    );
    await page.waitForFunction(
      () => !document.querySelector("#stitu-confirm-modal")?.classList.contains("open"),
      { timeout: 5000 },
    );
    console.log("  [PASS] 6. 聊天室删除房间走页内确认弹窗（原生 confirm 调用 0 次）+ DELETE 生效并从 DOM 移除");

    // === 断言 7：房间软删 → 展开回收站 → 还原成功 ===
    assert.equal(
      await page.locator('[data-cr-trash-toggle="1"]').count(),
      1,
      "未找到回收站折叠面板按钮 [data-cr-trash-toggle]",
    );
    await page.locator('[data-cr-trash-toggle="1"]').click();
    await page.waitForFunction(
      () => document.querySelectorAll(".cr-trash-item").length >= 1,
      { timeout: 8000 },
    );
    const trashRowsBefore = await page.locator(".cr-trash-item").count();
    assert.ok(trashRowsBefore >= 1, `回收站应有被删除的房间，实际 ${trashRowsBefore}`);
    const restoreRespPromise = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/chatrooms/trash/restore" && r.request().method() === "POST",
      { timeout: 8000 },
    );
    await page.locator("[data-cr-trash-restore]").first().click();
    await restoreRespPromise;
    await page.waitForFunction(
      (id) => !!document.querySelector(`.cr-room-item[data-cr-room="${id}"]`),
      delTargetId,
      { timeout: 8000 },
    );
    await page.waitForFunction(
      () => document.querySelectorAll(".cr-trash-item").length === 0,
      { timeout: 8000 },
    );
    assert.equal(
      await page.locator(`.cr-room-item[data-cr-room="${delTargetId}"]`).count(),
      1,
      "还原后房间未回到房间列表",
    );
    console.log("  [PASS] 7. 房间软删进回收站 → 展开回收站 → 还原成功");

    // === 断言 8：Skills 卡死修复（控制台 <500ms 切视角；注入失败按钮恢复） ===
    await page.locator('button.view-tab[data-perspective="skills"]').click();
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => {
      const q = document.querySelector("#skill-q");
      if (q) {
        q.value = "mock";
        q.dispatchEvent(new Event("input", { bubbles: true }));
        q.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
    await page.locator("#btn-skill-search").click();
    await page.waitForFunction(
      () => document.querySelectorAll(".skill-card").length >= 1,
      { timeout: 10000 },
    );
    // (a) /api/skills/install 延迟 2s 时，"送入执行控制台" 仍须 <500ms 切到 cockpit
    skillsInstallCfg.delayMs = 2000;
    skillsInstallCfg.fail = false;
    const t0 = Date.now();
    await page.locator("[data-skill-cockpit]").first().click();
    await page.waitForFunction(
      () => document.querySelector("#cockpit")?.classList.contains("active")
        || document.querySelector('button.view-tab[data-perspective="cockpit"]')?.classList.contains("active"),
      { timeout: 5000 },
    );
    const cockpitMs = Date.now() - t0;
    assert.ok(cockpitMs < 500, `送入执行控制台耗时 ${cockpitMs}ms，应 <500ms（不得被 install 阻塞）`);
    const flowTask = await page.evaluate(() => document.querySelector("#flow-task")?.value || "");
    assert.ok(
      flowTask.includes("[挂载技能规范: @e2e-mock-skill") && flowTask.includes("E2E 测试用技能简介"),
      `#flow-task 未按格式预填，实际: ${flowTask.slice(0, 120)}`,
    );
    // (b) 注入当前会话在接口失败时按钮须恢复可点击，不卡"注入中…"
    skillsInstallCfg.delayMs = 0;
    skillsInstallCfg.fail = true;
    await page.locator('button.view-tab[data-perspective="skills"]').click();
    await page.waitForSelector('[data-skill-act="session"]', { timeout: 8000 });
    const sessionBtn = page.locator('[data-skill-act="session"]').first();
    const labelBefore = (await sessionBtn.textContent())?.trim();
    await sessionBtn.click();
    await page.waitForFunction(
      () => {
        const b = document.querySelector('[data-skill-act="session"]');
        return !!b && b.disabled === false && !String(b.textContent || "").includes("注入中");
      },
      { timeout: 5000 },
    );
    const labelAfter = (await sessionBtn.textContent())?.trim();
    assert.equal(labelAfter, labelBefore, `注入失败后按钮文案未恢复：${labelBefore} → ${labelAfter}`);
    assert.equal(await sessionBtn.isDisabled(), false, "注入失败后按钮仍处于 disabled");
    skillsInstallCfg.fail = false;
    console.log(`  [PASS] 8. Skills 控制台切换 ${cockpitMs}ms(<500ms) + 注入失败按钮恢复可点击`);

    // === 断言 9：Skills 项目插件池面板（预览 → 导入 → 挂载 → 卸载 → 移除） ===
    await page.locator('button.view-tab[data-perspective="skills"]').click();
    await page.locator('#skill-subtabs .view-tab[data-ssub="pool"]').click();
    await page.waitForSelector('#ssub-pool', { state: 'visible', timeout: 5000 });
    const poolCwdVal = await page.evaluate(() => document.querySelector('#skill-target-cwd')?.value || '');
    assert.ok(poolCwdVal.length > 0, '目标项目选择器应有默认项目');
    await page.evaluate(() => {
      for (const [sel, val] of [
        ["#pool-input-path", "/tmp/e2e-pool.mdc"],
        ["#pool-slug", "e2e-pool-skill"],
      ]) {
        const el = document.querySelector(sel);
        if (el) {
          el.value = val;
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }
    });
    const previewResp = page.waitForResponse((r) => r.url().includes('/api/skills/pool/convert-preview') && r.request().method() === 'POST');
    await page.locator('#btn-pool-preview').click();
    await previewResp;
    await page.waitForFunction(
      () => (document.querySelector('#pool-preview-md')?.textContent || '').includes('name: e2e-pool-skill'),
      { timeout: 5000 },
    );
    const previewWarn = (await page.locator('#pool-preview-warnings').textContent()) || '';
    assert.ok(previewWarn.includes('DROPPED_FRONTMATTER_KEYS'), `预览应显示转换告警，实际: ${previewWarn}`);
    const importResp = page.waitForResponse((r) => r.url().includes('/api/skills/pool/import') && r.request().method() === 'POST');
    await page.locator('#btn-pool-import').click();
    await importResp;
    await page.waitForFunction(() => document.querySelectorAll('#pool-list .pool-card').length === 1, { timeout: 5000 });
    assert.equal((await page.locator('#skill-pool-badge').textContent())?.trim(), '1', '池徽标应显示 1');
    const mountResp = page.waitForResponse((r) => r.url().includes('/api/skills/pool/mount') && r.request().method() === 'POST');
    await page.locator('#pool-list [data-pool-act="mount"]').first().click();
    await mountResp;
    await page.waitForFunction(() => !!document.querySelector('#pool-list [data-pool-act="unmount"]'), { timeout: 5000 });
    const unmountResp = page.waitForResponse((r) => r.url().includes('/api/skills/pool/unmount') && r.request().method() === 'POST');
    await page.locator('#pool-list [data-pool-act="unmount"]').first().click();
    await unmountResp;
    await page.waitForFunction(() => !document.querySelector('#pool-list [data-pool-act="unmount"]'), { timeout: 5000 });
    const removeBtn = page.locator('#pool-list [data-pool-act="remove"]').first();
    await removeBtn.click();
    assert.ok(((await removeBtn.textContent()) || '').includes('再点确认移除'), '移除按钮首击应进入二次确认');
    const removeResp = page.waitForResponse((r) => r.url().includes('/api/skills/pool/remove') && r.request().method() === 'POST');
    await removeBtn.click();
    await removeResp;
    await page.waitForFunction(() => document.querySelectorAll('#pool-list .pool-card').length === 0, { timeout: 5000 });
    assert.equal((await page.locator('#skill-pool-badge').textContent())?.trim(), '0', '移除后池徽标应回到 0');
    console.log('  [PASS] 9. Skills 项目插件池：预览 → 导入 → 挂载 → 卸载 → 移除闭环');

    // === 断言 10：宿主 5 小时额度卡片（打开只读缓存；点击刷新才 POST） ===
    await openPerspective("models");
    await page.waitForSelector('#host-quota-card[data-quota-state="ok"]', { timeout: 5000 });
    const quotaBefore = await page.locator('#host-quota-card [data-quota-bucket="gemini-5h"]').textContent();
    assert.ok(String(quotaBefore || '').includes('97.2%'), `宿主额度卡片应显示 5h 97.2%，实际: ${quotaBefore}`);
    assert.equal(hostQuotaState.hits, 0, '仅打开页面不得触发刷新 POST');
    const quotaResp = page.waitForResponse((r) => r.url().includes('/api/host-quota/refresh') && r.request().method() === 'POST');
    await page.locator('#btn-host-quota-refresh').click();
    await quotaResp;
    await page.waitForFunction(
      () => String(document.querySelector('#host-quota-card [data-quota-bucket="gemini-5h"]')?.textContent || '').includes('87.5%'),
      { timeout: 5000 },
    );
    assert.equal(hostQuotaState.hits, 1, '点击刷新应触发一次 POST');
    console.log("  [PASS] 10. 宿主额度卡片：初始只读缓存（97.2%）→ 点击刷新才 POST（87.5%）");

    // === 断言 11：全程零 JS 崩溃、零 5xx、零未声明路由 ===
    assert.deepEqual(pageErrors, [], `页面存在未捕获 JS 异常: ${pageErrors.join(" | ")}`);
    assert.deepEqual(server5xx, [], `存在 5xx 接口错误: ${server5xx.join(" | ")}`);
    assert.deepEqual(
      unhandledApiHits,
      [],
      `存在未显式声明的 mock API 路由: ${[...new Set(unhandledApiHits)].join(", ")}`,
    );
    console.log("  [PASS] 11. 全程零 pageerror、零 5xx 响应、零未声明 API 路由");
  } finally {
    if (browser) { try { await browser.close(); } catch {} }
    if (proxy && typeof proxy.stop === "function") { try { await proxy.stop(); } catch {} }
    await new Promise((resolve) => acStub.close(() => resolve()));
    try { fs.rmSync(TEST_TMP_DIR, { recursive: true, force: true }); } catch {}
  }
}

run().catch((err) => {
  console.error("[e2e-console-smoke] FAILED:", err);
  process.exit(1);
});