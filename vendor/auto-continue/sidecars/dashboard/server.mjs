// auto-continue · 控制台 sidecar：本机 HTTP 服务，提供设置页 / 状态页
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { PLUGIN_ROOT, DEFAULT_CONFIG, loadConfig, dataDir, loadState, saveState, sessionMode, setSessionMode, log, sanitizeAutoConfirmTools } from "../../lib/engine.mjs";
import { startSupervisor, getProjects, getSessions, supervisorState, syncOnce, insertTextToComposer } from "../../lib/supervisor.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ID = "auto-continue";
const PORT = parseInt(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || process.env.PORT || "18796", 10);
const TOKEN = (process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || process.env.ANTIGRAVITY_SIDECAR_AUTH_TOKEN || process.env.ANTIGRAVITY_SIDECAR_WEB_TOKEN || "").trim();
const CONFIG_FILE = process.env.AUTO_CONTINUE_CONFIG || path.join(PLUGIN_ROOT, "config.json"); // 与 engine.loadConfig 保持一致
const RUNTIME_DIR = path.join(
  process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR || path.join(process.env.USERPROFILE || os.homedir(), ".gemini", "antigravity"),
  "plugin_data", PLUGIN_ID,
);

let actualPort = PORT;
let syncKick = null;
// 配置写入后立刻触发一次同步，不必等 2s 轮询；同一时间只跑一个。
function kickSync() {
  if (syncKick) return syncKick;
  syncKick = syncOnce(() => loadConfig())
    .catch(() => {})
    .finally(() => { syncKick = null; });
  return syncKick;
}

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
}
function sendHtml(res, html) {
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  res.end(html);
}
function localOrigin(req) {
  const o = String(req.headers?.origin || "").trim();
  if (!o || o === "null") return true;
  try { const h = new URL(o).hostname.toLowerCase(); return h === "127.0.0.1" || h === "localhost" || h === "::1"; } catch { return false; }
}
// 严格来源判定：仅当 Origin 头真实存在且主机为 localhost / 127.0.0.1 / [::1] 时才算本机来源。
// 空 Origin（curl / 本机脚本）与 "null"（沙箱 iframe / file://）均不算本机来源，必须靠有效 TOKEN。
function strictLocalOrigin(req) {
  const o = String(req.headers?.origin || "").trim();
  if (!o || o === "null") return false;
  try { const h = new URL(o).hostname.toLowerCase(); return h === "127.0.0.1" || h === "localhost" || h === "::1"; } catch { return false; }
}
function hasAnyOrigin(req) {
  return !!String(req.headers?.origin || "").trim();
}
function validToken(req, url) {
  if (!TOKEN) return false; // 未配置 TOKEN 时不存在“有效 TOKEN”，只能走本机 Origin 放行
  return tokEq(req.headers["x-codeium-sidecar-token"] || req.headers["x-sidecar-token"], TOKEN) || tokEq(url.searchParams.get("token"), TOKEN);
}
// POST 写操作校验闸门：浏览器非本机 Origin 一律 403；无 Origin（本机脚本）须带有效 TOKEN；本机 Origin 直接放行。
function postGate(req, url) {
  if (hasAnyOrigin(req) && !strictLocalOrigin(req)) return { ok: false, status: 403, error: "Forbidden: cross-origin request" };
  if (strictLocalOrigin(req)) return { ok: true };
  if (validToken(req, url)) return { ok: true };
  return { ok: false, status: 403, error: "Forbidden: local Origin or valid TOKEN required" };
}
function tokEq(a, b) {
  const x = Buffer.from(String(a || "")), y = Buffer.from(String(b || ""));
  return x.length && x.length === y.length && crypto.timingSafeEqual(x, y);
}
function authed(req, url) {
  if (!localOrigin(req)) return false;
  if (!TOKEN) return true;
  return tokEq(req.headers["x-codeium-sidecar-token"] || req.headers["x-sidecar-token"], TOKEN) || tokEq(url.searchParams.get("token"), TOKEN);
}
function readBody(req, max = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let total = 0; const chunks = [];
    req.on("data", (c) => { total += c.length; if (total > max) { req.destroy(); return reject(new Error("too large")); } chunks.push(c); });
    req.on("end", () => { const s = Buffer.concat(chunks).toString("utf8").trim(); try { resolve(s ? JSON.parse(s) : {}); } catch { reject(new Error("bad json")); } });
    req.on("error", reject);
  });
}

function num(v) { return Number.isFinite(Number(v)) ? Number(v) : undefined; }
function bool(v) { return typeof v === "boolean" ? v : undefined; }

// 只接受已知键，按类型校验
function sanitizeConfig(input) {
  const out = {};
  for (const [k, def] of Object.entries(DEFAULT_CONFIG)) {
    if (!(k in input) || input[k] === undefined || input[k] === null) continue;
    const v = input[k];
    if (typeof def === "boolean") { const b = bool(v); if (b !== undefined) out[k] = b; }
    else if (typeof def === "number") { const n = num(v); if (n !== undefined && n >= 0) out[k] = n; }
    else if (typeof def === "string") out[k] = String(v);
    else if (Array.isArray(def)) { if (Array.isArray(v)) out[k] = v.map((x) => String(x)).filter(Boolean); }
  }
  return out;
}

function saveConfig(patch) {
  let cur = {};
  try { cur = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8")); } catch { /* 新建 */ }
  const before = JSON.stringify(cur);
  const next = { ...cur, ...sanitizeConfig(patch) };
  if (patch && typeof patch.resumeAfterCompact === "object" && patch.resumeAfterCompact) {
    next.resumeAfterCompact = {
      enabled: !!patch.resumeAfterCompact.enabled,
      dryRun: patch.resumeAfterCompact.dryRun !== false,
      mode: String(patch.resumeAfterCompact.mode || "notify"),
      scope: String(patch.resumeAfterCompact.scope || "loop-only"),
    };
  }
  if (JSON.stringify(next) === before) return { changed: false };
  const bak = CONFIG_FILE + ".bak";
  try { if (fs.existsSync(CONFIG_FILE)) fs.copyFileSync(CONFIG_FILE, bak); } catch { /* ignore */ }
  fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
  const tmp = CONFIG_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n");
  fs.renameSync(tmp, CONFIG_FILE);
  return { changed: true, backup: bak };
}

// session list cache (heavy CDP probe; refresh at most every 12s)
let sessionsCache = { t: 0, data: null };
async function getSessionsCached() {
  if (sessionsCache.data && Date.now() - sessionsCache.t < 12000) return sessionsCache.data;
  const r = await getSessions();
  if (r && r.ok) sessionsCache = { t: Date.now(), data: r };
  return r;
}
// projects cache (CDP probe; refresh at most every 12s)
let projectsCache = { t: 0, data: null };
async function getProjectsCached() {
  if (projectsCache.data && Date.now() - projectsCache.t < 12000) return projectsCache.data;
  const r = await getProjects();
  if (r && r.ok) projectsCache = { t: Date.now(), data: r };
  return r;
}

function readLog(dir, tail = 200) {
  try {
    const lines = fs.readFileSync(path.join(dir, "auto-continue.log"), "utf8").trim().split(/\r?\n/);
    return lines.slice(-tail).reverse();
  } catch { return []; }
}

// 会话标题 / 摘要索引：Antigravity 自己的 conversation_summaries.db（只读）。
// 说明：约 2180 条会话里只有 ~85 条带 title，绝大多数由插件自动创建、Antigravity 从未命名。
// 因此标题解析按 title → preview → chapter_titles(.pb) → 空 的顺序回退，前端再补 项目名/时间/步数/短 id。
function agBaseDir() { return process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR || path.join(process.env.USERPROFILE || os.homedir(), ".gemini", "antigravity"); }
let summariesDb; // undefined=未初始化, false=不可用, DatabaseSync=可用
async function loadSummariesDb() {
  if (summariesDb !== undefined) return summariesDb;
  try {
    const file = process.env.AUTO_CONTINUE_SUMMARIES_DB || path.join(agBaseDir(), "conversation_summaries.db");
    if (!fs.existsSync(file)) return (summariesDb = false);
    const { DatabaseSync } = await import("node:sqlite");
    summariesDb = new DatabaseSync(file, { readOnly: true });
  } catch { summariesDb = false; }
  return summariesDb;
}
// 全量摘要索引（一次查询缓存 30s），供标题回退与步数/项目映射使用。
let sumIndex = { t: 0, map: null };
async function loadSummariesIndex() {
  if (sumIndex.map && Date.now() - sumIndex.t < 30000) return sumIndex.map;
  const map = new Map();
  try {
    const db = await loadSummariesDb();
    if (db) {
      const rows = db.prepare("SELECT conversation_id,title,preview,step_count,project_id,last_modified_time FROM conversation_summaries").all();
      for (const r of rows) map.set(r.conversation_id, r);
    }
  } catch { /* 索引失败不影响主流程 */ }
  sumIndex = { t: Date.now(), map };
  return map;
}
// chapter_titles/<id>.pb：Antigravity 生成的章节标题（protobuf，可读文本在 field3）。
function parseProtoTitles(buf) {
  const out = [];
  const walk = (b) => {
    let i = 0;
    while (i < b.length) {
      const tag = b[i++]; if (i > b.length) break;
      const wt = tag & 7;
      if (wt === 2) {
        let len = 0, sh = 0, by; do { by = b[i++]; len |= (by & 0x7f) << sh; sh += 7; } while (by & 0x80);
        const start = i; i += len; const seg = b.slice(start, start + len); const str = seg.toString("utf8");
        if (len >= 4 && len <= 200 && /^[\x20-\x7E\u4e00-\u9fff'"“”‘’\-:().,!?]+$/.test(str) && /[A-Za-z\u4e00-\u9fff]/.test(str) && str.trim().length >= 4) out.push(str.trim());
        else walk(seg);
      } else if (wt === 0) { let by; do { by = b[i++]; } while (by & 0x80); }
      else if (wt === 5) { i += 4; } else if (wt === 1) { i += 8; } else break;
    }
  };
  try { walk(buf); } catch { /* ignore */ }
  return out;
}
const chapterCache = new Map();
function chapterTitleOf(id) {
  if (chapterCache.has(id)) return chapterCache.get(id);
  let t = "";
  try {
    const f = path.join(agBaseDir(), "chapter_titles", id + ".pb");
    if (fs.existsSync(f)) t = parseProtoTitles(fs.readFileSync(f))[0] || "";
  } catch { t = ""; }
  chapterCache.set(id, t);
  return t;
}
const titleCache = new Map(); // id → { t, ts }
async function titleOf(id) {
  const hit = titleCache.get(id);
  if (hit && Date.now() - hit.ts < 60_000) return hit.t;
  let t = "";
  try {
    const idx = await loadSummariesIndex();
    const row = idx.get(id);
    if (row) t = row.title || row.preview || "";
    if (!t) t = chapterTitleOf(id);
  } catch { t = ""; }
  titleCache.set(id, { t, ts: Date.now() });
  return t;
}

async function listSessions(dir, state) {
  const modes = {};
  try {
    for (const f of fs.readdirSync(path.join(dir, "modes"))) {
      try { modes[f.replace(/\.json$/, "")] = JSON.parse(fs.readFileSync(path.join(dir, "modes", f), "utf8")).mode; } catch { /* ignore */ }
    }
  } catch { /* no modes dir yet */ }
  const ids = new Set([...Object.keys(state.conversations || {}), ...Object.keys(modes)]);
  const idx = await loadSummariesIndex();
  let projMap = {};
  try { const pr = await getProjectsCached(); for (const p of (pr.projects || [])) projMap[p.id] = p.name; } catch { /* 无 CDP 时不带项目名 */ }
  const out = await Promise.all([...ids].map(async (id) => {
    const st = state.conversations?.[id] || {};
    const row = idx.get(id) || {};
    return {
      id, title: await titleOf(id), preview: row.preview || "", steps: row.step_count || 0,
      projectId: row.project_id || "", projectName: projMap[row.project_id] || "", lastActive: row.last_modified_time || "",
      mode: modes[id] || "default",
      count: st.count || 0, loopCount: st.loopCount || 0,
      lastContinueAt: st.lastContinueAt || 0, loopWarnings: st.loopWarnings || 0,
      history: (st.history || []).slice(-8).reverse(),
    };
  }));
  return out.sort((a, b) => b.lastContinueAt - a.lastContinueAt);
}

async function statePayload() {
  const dir = dataDir();
  const state = loadState(dir);
  const cfg = loadConfig();
  let rawCfg = {};
  try { rawCfg = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8")); } catch {}
  const racCfg = rawCfg.resumeAfterCompact || { enabled: false, dryRun: true, mode: "notify", scope: "loop-only" };
  const racState = (state.resumeAfterCompact && typeof state.resumeAfterCompact === "object") ? state.resumeAfterCompact : {};
  const racRecords = Array.isArray(racState.records) ? racState.records : [];
  const racStatus = !racCfg.enabled
    ? "idle"
    : (racCfg.mode === "inject-foreground" && !racCfg.dryRun ? "armed-inject" : "armed-notify");
  const sup = supervisorState();
  return {
    config: cfg, defaults: DEFAULT_CONFIG, configPath: CONFIG_FILE, dataDir: dir,
    stats: state.stats || {}, sessions: await listSessions(dir, state),
    resumeAfterCompact: { config: racCfg, status: racStatus, records: racRecords },
    fakeGreenGuard: fakeGreenGuardStatus(cfg, state),
    supervisor: sup, responder: sup,
    log: readLog(dir),
  };
}

// 模块 B：假绿守卫的对外状态（配置 + 最近拦截/放行记录）
function fakeGreenGuardStatus(cfg, state) {
  const fg = state && state.fakeGreen && typeof state.fakeGreen === "object" ? state.fakeGreen : {};
  const blocks = Array.isArray(fg.blocks) ? fg.blocks : [];
  const stats = (state && state.stats) || {};
  const enabled = cfg.fakeGreenGuard !== false;
  const allowOnce = cfg.fakeGreenAllowOnce === true;
  // 「当前命中」只看最新一条记录：仅当最新记录仍是未放行的真实拦截(blocked:true)且在 10 分钟内才算待处理；
  // 已被放行、或已降级为超限告警(blocked:false)的记录不再算命中，避免历史旧记录让告警条 15s 轮询复活。
  const latest = blocks.length ? blocks[blocks.length - 1] : (fg.last || null);
  const latestTs = latest && Number(latest.t) ? Number(latest.t) : 0;
  const pending = !!(latest && latest.blocked === true && !latest.allowed
    && latestTs && (Date.now() - latestTs) < 10 * 60 * 1000);
  const hit = enabled && !allowOnce && pending;
  return {
    enabled,
    allowOnce,
    maxBlocks: Number(cfg.fakeGreenMaxBlocks) || 0,
    blockedToday: Number(stats.fakeGreenBlocked) || 0,
    allowedOnceToday: Number(stats.fakeGreenAllowedOnce) || 0,
    warnedToday: Number(stats.fakeGreenWarned) || 0,
    hit,
    hitReason: hit && latest ? String(latest.reason || "") : "",
    hitAt: hit && latestTs ? latestTs : 0,
    last: fg.last || null,
    blocks: blocks.slice(-10).reverse(), // 最近拦截/放行记录（新→旧），最多 10 条
  };
}

function registerRuntime(port, url) {
  try {
    fs.mkdirSync(RUNTIME_DIR, { recursive: true });
    fs.writeFileSync(path.join(RUNTIME_DIR, "runtime.json"), JSON.stringify({ pluginId: PLUGIN_ID, port, url, pid: process.pid, updatedAt: Date.now() }, null, 2));
  } catch { /* ignore */ }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://127.0.0.1:${actualPort}`);
  const p = url.pathname;
  try {
    if (p === "/healthz") {
      if (req.method === "OPTIONS") {
        res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS", "Cache-Control": "no-store" });
        return res.end();
      }
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" });
      return res.end(JSON.stringify({ ok: true, service: "auto-continue-dashboard" }));
    }
    if (req.method === "GET" && (p === "/" || p === "/index.html")) {
      return sendHtml(res, fs.readFileSync(path.join(__dirname, "index.html"), "utf8"));
    }
    if (!p.startsWith("/api/")) { res.writeHead(404); return res.end("Not Found"); }
    if (!authed(req, url)) return sendJson(res, 401, { error: "Unauthorized" });
    if (req.method === "GET" && p === "/api/autoconf") {
      // 供 preload（页面 origin 与本服务跨端口）读取：不下发通配 CORS 头，防任意站点跨站读取；只回 auto-confirm 三项，不暴露其它配置
      const cfg = loadConfig();
      const tools = sanitizeAutoConfirmTools(cfg.autoConfirmTools).tools; // 剔除危险工具（硬黑名单）
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store",
      });
      return res.end(JSON.stringify({
        enabled: cfg.enabled !== false && cfg.autoConfirm !== false,
        tools,
        submit: cfg.autoConfirmSubmit !== false,
        mode: cfg.autoConfirmMode === "all" ? "all" : "selected",
        projects: Array.isArray(cfg.autoConfirmProjects) ? cfg.autoConfirmProjects : [],
        sessions: Array.isArray(cfg.autoConfirmSessions) ? cfg.autoConfirmSessions : [],
      }));
    }
    if (req.method === "GET" && p === "/api/projects") {
      const r = await getProjectsCached();
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" });
      return res.end(JSON.stringify({
        ok: r.ok, error: r.error || null,
        projects: r.visibleProjects || [], allProjects: r.projects || [],
        pending: r.pending || [], sessions: r.totalSessions || 0,
        supervisor: supervisorState(),
      }));
    }
    if (req.method === "GET" && p === "/api/sessions") {
      const r = await getSessionsCached();
      const q = (url.searchParams.get("q") || "").trim().toLowerCase();
      const projectId = (url.searchParams.get("projectId") || "").trim();
      const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "120", 10) || 120, 1), 1000);
      let list = (r && r.sessions) || [];
      if (projectId) list = list.filter((s) => s.projectId === projectId);
      if (q) list = list.filter((s) => String(s.title || "").toLowerCase().includes(q) || String(s.id || "").toLowerCase().includes(q));
      const total = list.length;
      list = list.slice(0, limit);
      // 补标题：store 里 annotations.title 常为空，回退到 conversation_summaries.db
      for (const s of list) { if (!s.title) { try { const tt = await titleOf(s.id); if (tt) s.title = tt; } catch { /* ignore */ } } }
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" });
      return res.end(JSON.stringify({ ok: !!(r && r.ok), error: (r && r.error) || null, total, sessions: list, supervisor: supervisorState() }));
    }
    if (req.method === "GET" && p === "/api/state") return sendJson(res, 200, await statePayload());
    if (req.method === "GET" && p === "/api/config") {
      const dir = dataDir();
      const cfg = loadConfig();
      const sup = supervisorState();
      return sendJson(res, 200, {
        ok: true,
        config: cfg,
        defaults: DEFAULT_CONFIG,
        configPath: CONFIG_FILE,
        fakeGreenGuard: fakeGreenGuardStatus(cfg, loadState(dir)),
        supervisor: sup, responder: sup,
      });
    }

    if (req.method === "POST") {
      // 写操作收紧：浏览器非本机 Origin 一律 403；无 Origin（本机脚本/curl）须带有效 TOKEN
      const gate = postGate(req, url);
      if (!gate.ok) return sendJson(res, gate.status, { error: gate.error });
      const body = await readBody(req);
      const dir = dataDir();
      if (p === "/api/config") { const r = saveConfig(body); log(dir, { verbose: true }, `config saved via UI (changed=${r.changed})`); kickSync(); return sendJson(res, 200, { ok: true, ...r, state: await statePayload() }); }
      if (p === "/api/config/reset") {
        const cur = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
        const keys = Array.isArray(body.keys) ? body.keys : Object.keys(cur);
        for (const k of keys) delete cur[k];
        fs.copyFileSync(CONFIG_FILE, CONFIG_FILE + ".bak");
        fs.writeFileSync(CONFIG_FILE, JSON.stringify(cur, null, 2) + "\n");
        kickSync();
        return sendJson(res, 200, { ok: true, state: await statePayload() });
      }
      if (p === "/api/mode") {
        const id = String(body.conversationId || "").replace(/[^\w-]/g, "");
        const mode = ["off", "on", "loop", "default"].includes(body.mode) ? body.mode : "default";
        if (!id) return sendJson(res, 400, { error: "conversationId required" });
        setSessionMode(dir, id, mode === "on" ? "default" : mode);
        log(dir, { verbose: true }, `mode set via UI conv=${id} mode=${mode}`);
        return sendJson(res, 200, { ok: true, state: await statePayload() });
      }
      if (p === "/api/session/reset") {
        const id = String(body.conversationId || "");
        const state = loadState(dir);
        if (state.conversations?.[id]) { state.conversations[id].count = 0; state.conversations[id].loopCount = 0; saveState(dir, state); }
        return sendJson(res, 200, { ok: true, state: await statePayload() });
      }
      if (p === "/api/stats/reset") {
        const state = loadState(dir); state.stats = {}; saveState(dir, state);
        return sendJson(res, 200, { ok: true, state: await statePayload() });
      }
      if (p === "/api/composer/insert") {
        const text = typeof body.text === "string" ? body.text : "";
        if (!text.trim() || text.length > 20000) return sendJson(res, 400, { ok: false, error: "text required (1..20000 chars)" });
        const r = await insertTextToComposer(text);
        return sendJson(res, r.ok ? 200 : 502, r);
      }
      if (p === "/api/toggle") {
        const cfg = loadConfig(); saveConfig({ enabled: !cfg.enabled });
        log(dir, { verbose: true }, `enabled toggled via UI → ${!cfg.enabled}`);
        kickSync();
        return sendJson(res, 200, { ok: true, state: await statePayload() });
      }
      if (p === "/api/fake-green/allow-once") {
        // 一次性放行：把 fakeGreenAllowOnce 置 true，钩子用掉一次后会自动复位为 false；
        // 同时把当前未处理的拦截记录标记为「已放行」并清零同会话同证据计数，
        // 否则前端轮询仍会从旧 blocked 记录重算命中，按钮看似「点不掉」。
        const on = typeof body.on === "boolean" ? body.on : true;
        const r = saveConfig({ fakeGreenAllowOnce: on });
        let resolved = 0;
        if (on) {
          try {
            const state = loadState(dir);
            const now = Date.now();
            const fg = state.fakeGreen && typeof state.fakeGreen === "object" ? state.fakeGreen : null;
            if (fg && Array.isArray(fg.blocks)) {
              for (const rec of fg.blocks) {
                if (rec && rec.blocked === true && !rec.allowed) {
                  rec.allowed = true;
                  rec.allowSource = "ui-allow-once";
                  rec.allowedAt = now;
                  resolved += 1;
                }
              }
            }
            if (fg && fg.last && fg.last.blocked === true && !fg.last.allowed) {
              fg.last.allowed = true;
              fg.last.allowSource = "ui-allow-once";
              fg.last.allowedAt = now;
            }
            for (const conv of Object.keys(state.conversations || {})) {
              const st = state.conversations[conv];
              if (st && (st.fakeGreenBlocks || st.fakeGreenKey)) { st.fakeGreenBlocks = 0; st.fakeGreenKey = ""; }
            }
            // 注：stats.fakeGreenAllowedOnce 由 Stop 钩子真正消费放行时累加，这里只置位不虚增
            if (fg || resolved) saveState(dir, state);
          } catch { /* best-effort：状态落盘失败不阻断置位 */ }
        }
        log(dir, { verbose: true }, `fake-green allow-once ${on ? "armed" : "cleared"} via UI (changed=${r.changed}, resolved=${resolved})`);
        const cfg = loadConfig();
        return sendJson(res, 200, {
          ok: true, allowOnce: on, resolved, ...r,
          fakeGreenGuard: fakeGreenGuardStatus(cfg, loadState(dir)),
          state: await statePayload(),
        });
      }
      if (p === "/api/resume-after-compact") {
        let rawCfg = {};
        try { rawCfg = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8")); } catch {}
        const prev = rawCfg.resumeAfterCompact || { enabled: false, dryRun: true, mode: "notify", scope: "loop-only" };
        const nextRac = {
          enabled: typeof body.enabled === "boolean" ? body.enabled : prev.enabled,
          dryRun: typeof body.dryRun === "boolean" ? body.dryRun : prev.dryRun,
          mode: body.mode ? String(body.mode) : prev.mode,
          scope: body.scope ? String(body.scope) : prev.scope,
        };
        saveConfig({ resumeAfterCompact: nextRac });
        log(dir, { verbose: true }, `resumeAfterCompact updated via UI → enabled=${nextRac.enabled} mode=${nextRac.mode}`);
        return sendJson(res, 200, { ok: true, resumeAfterCompact: { config: nextRac }, state: await statePayload() });
      }
      return sendJson(res, 404, { error: "unknown api" });
    }
    sendJson(res, 405, { error: "method not allowed" });
  } catch (e) {
    sendJson(res, 500, { error: String(e && e.message || e) });
  }
});

server.on("error", (err) => {
  if (err.code === "EADDRINUSE" && PORT !== 0) {
    // 固定端口被占（宿主 sidecar 或上次没退干净），退回随机端口
    server.listen(0, "127.0.0.1");
    return;
  }
  console.error(`[auto-continue] dashboard listen error: ${err.message}`);
  process.exit(1);
});
server.listen(PORT, "127.0.0.1", () => {
  const a = server.address();
  if (a && typeof a === "object") actualPort = a.port;
  const url = TOKEN ? `http://127.0.0.1:${actualPort}/?token=${encodeURIComponent(TOKEN)}` : `http://127.0.0.1:${actualPort}/`;
  registerRuntime(actualPort, url);
  console.log(`[auto-continue] dashboard listening on ${actualPort}`);
  startSupervisor(() => loadConfig(), {
    log: (m) => {
      console.log(`[auto-continue] ${m}`);
      try { log(dataDir(), { verbose: true }, m); } catch { /* log best-effort */ }
    },
    dashboardUrl: `http://127.0.0.1:${actualPort}/`,
  });
});
