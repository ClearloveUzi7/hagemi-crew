// lib/supervisor.mjs
// Keeps the main-world responder installed and in sync with config.json.
// Runs inside the dashboard sidecar (already auto-started by hooks). No app.asar changes.
import { readPort, findChatPage, CdpSession } from './cdp.mjs';
import { sanitizeAutoConfirmTools } from './engine.mjs';
import { tickCompactResume } from './compact-resume.mjs';

let session = null;
let lastCfgJson = '';
let lastError = '';
let stopped = false;
let dashUrls = ['http://127.0.0.1:18797/', 'http://127.0.0.1:18796/'];

export function buildCfg(raw) {
  const t = raw && raw.autoConfirmTools;
  const toolsArr = Array.isArray(t) ? t : String(t || '').split(/[\r\n,]+/);
  const tools = sanitizeAutoConfirmTools(toolsArr).tools; // 净化并剔除危险工具（硬黑名单，fail-closed）
  const projects = Array.isArray(raw && raw.autoConfirmProjects)
    ? raw.autoConfirmProjects.map((s) => String(s)).filter(Boolean)
    : [];
  const sessions = Array.isArray(raw && raw.autoConfirmSessions)
    ? raw.autoConfirmSessions.map((s) => String(s)).filter(Boolean)
    : [];
  const mode = raw && raw.autoConfirmMode === 'all' ? 'all' : 'selected';
  const enabled = !!raw && raw.enabled !== false && raw.autoConfirm !== false;
  return { enabled, tools, mode, projects, sessions };
}

async function ensureConnected() {
  if (session && !session.closed) return session;
  try { if (session) session.close(); } catch (e) {}
  session = null;
  lastCfgJson = '';
  const port = readPort();
  if (!port) { lastError = 'no DevToolsActivePort (Antigravity not running with --remote-debugging-port=0)'; return null; }
  let page;
  try { page = await findChatPage(port); } catch (e) { lastError = 'CDP http error: ' + (e && e.message || e); return null; }
  if (!page) { lastError = 'no chat page target on port ' + port; return null; }
  try { session = await new CdpSession(page).connect(); } catch (e) { lastError = 'CDP connect failed: ' + (e && e.message || e); session = null; return null; }
  session.closed = false;
  lastError = '';
  return session;
}

// Ensure the "↻" toolbar button is injected once per CDP session (re-injected on
// reconnect). Model-name agnostic: located by the model picker's aria-label.
async function maybeInstallToolbar(s) {
  if (!s || s._toolbarReady) return;
  try {
    await s.installToolbar({ urls: dashUrls, title: 'AGY-Auto-Continue 控制台' });
    s._toolbarReady = true;
  } catch (e) { /* keep silent; retried on next tick */ }
}

export async function syncOnce(getConfig) {
  const raw = getConfig() || {};
  const cfg = buildCfg(raw);
  const cfgJson = JSON.stringify(cfg);
  const s = await ensureConnected();
  if (!s) return { ok: false, error: lastError, cfg };
  try {
    await maybeInstallToolbar(s);
    const curRaw = await s.status().catch(() => null);
    let curStatus = curRaw;
    if (typeof curRaw === 'string') {
      try { curStatus = JSON.parse(curRaw); } catch { curStatus = null; }
    }
    if (cfgJson !== lastCfgJson || !curStatus || !curStatus.v) {
      await s.installResponder(cfg); // (re)install if config changed OR responder missing after reload
      lastCfgJson = cfgJson;
    } else {
      await s.updateConfig(cfg);
    }
    const status = await s.status();
    await tickCompactResume(raw, s).catch(() => {});
    return { ok: true, status, cfg };
  } catch (e) {
    lastError = String(e && e.message || e);
    try { s.close(); } catch (_) {}
    session = null;
    lastCfgJson = '';
    return { ok: false, error: lastError, cfg };
  }
}

export function startSupervisor(getConfig, { pollMs = 2000, log = () => {}, dashboardUrl = '' } = {}) {
  stopped = false;
  if (dashboardUrl) dashUrls = Array.isArray(dashboardUrl) ? dashboardUrl.slice() : [String(dashboardUrl)];
  let running = false;
  const tick = async () => {
    if (stopped || running) return;
    running = true;
    try {
      const r = await syncOnce(getConfig);
      if (!r.ok && r.error) log('responder: ' + r.error);
    } catch (e) {
      log('responder tick err: ' + (e && e.message || e));
    }
    running = false;
  };
  const timer = setInterval(tick, pollMs);
  if (timer.unref) timer.unref();
  setTimeout(tick, 1200);
  return () => { stopped = true; clearInterval(timer); try { if (session) session.close(); } catch (e) {} session = null; };
}

export async function getProjects() {
  const s = await ensureConnected();
  if (!s) return { ok: false, error: lastError, projects: [], realProjects: [], pending: [] };
  try {
    const probe = await s.probe();
    return Object.assign({ ok: true }, JSON.parse(probe || '{}'));
  } catch (e) {
    try { s.close(); } catch (_) {}
    session = null;
    return { ok: false, error: String(e && e.message || e), projects: [], realProjects: [], pending: [] };
  }
}

export async function getSessions() {
  const s = await ensureConnected();
  if (!s) return { ok: false, error: lastError, sessions: [], total: 0 };
  try {
    const raw = await s.sessions();
    const data = JSON.parse(raw || '{}');
    return Object.assign({ ok: true, sessions: [], total: 0 }, data);
  } catch (e) {
    try { s.close(); } catch (_) {}
    session = null;
    return { ok: false, error: String(e && e.message || e), sessions: [], total: 0 };
  }
}

export function supervisorState() {
  return { connected: !!(session && !session.closed), lastError };
}
