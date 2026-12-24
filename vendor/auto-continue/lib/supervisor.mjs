// lib/supervisor.mjs
// Keeps the main-world responder installed and in sync with config.json.
// Runs inside the dashboard sidecar (already auto-started by hooks). No app.asar changes.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPort, findChatPage, findChatPageForConv, CdpSession } from './cdp.mjs';
import { sanitizeAutoConfirmTools } from './engine.mjs';
import { tickCompactResume } from './compact-resume.mjs';
import { RESPONDER_VERSION } from './responder.js';

const __dir = dirname(fileURLToPath(import.meta.url));
function discoverMainConsoleBase() {
  const candidates = [
    resolve(__dir, '../../../runtime.json'),
    join(process.env.USERPROFILE || process.env.HOME || '.', '.gemini', 'config', 'plugins', 'hagemi-crew', 'runtime.json'),
    join(process.env.USERPROFILE || process.env.HOME || '.', '.gemini', 'stitu-o-studio', 'runtime.json'),
  ];
  for (const fp of candidates) {
    try {
      if (!existsSync(fp)) continue;
      const rt = JSON.parse(readFileSync(fp, 'utf8'));
      const port = Number(rt && rt.port);
      if (Number.isInteger(port) && port > 0 && port < 65536) {
        return `http://127.0.0.1:${port}`;
      }
    } catch {}
  }
  return '';
}

let session = null;
let lastCfgJson = '';
let lastError = '';
let lastStatus = null;
let lastSyncAt = 0;
let lastOk = false;
let lastTickAt = 0;
let stopped = false;
let dashUrls = ['http://127.0.0.1:18797/', 'http://127.0.0.1:18796/'];
let logFn = () => {};
let lastLoggedError = '';
let lastLoggedAt = 0;

export function buildCfg(raw) {
  const t = raw && raw.autoConfirmTools;
  const toolsArr = Array.isArray(t) ? t : String(t || '').split(/[\r\n,]+/);
  const tools = sanitizeAutoConfirmTools(toolsArr).tools; // 净化并剔除危险工具（硬黑名单，fail-closed）
  const projects = Array.isArray(raw && raw.autoConfirmProjects)
    ? raw.autoConfirmProjects.map((s) => String(s).trim()).filter(Boolean)
    : [];
  const sessions = Array.isArray(raw && raw.autoConfirmSessions)
    ? raw.autoConfirmSessions.map((s) => String(s).trim()).filter(Boolean)
    : [];
  const mode = raw && raw.autoConfirmMode === 'all' ? 'all' : 'selected';
  const enabled = !!raw && raw.enabled !== false && raw.autoConfirm !== false;
  return { enabled, tools, mode, projects, sessions };
}

async function ensureConnected() {
  if (session && !session.closed && (!session.isOpen || session.isOpen())) return session;
  try { if (session) session.close(); } catch (e) {}
  session = null;
  lastCfgJson = '';
  lastStatus = null;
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

// Ensure the "↻" toolbar button is injected and refreshed whenever main console port changes.
// Model-name agnostic: located by the model picker's aria-label.
async function maybeInstallToolbar(s) {
  if (!s) return;
  const mainBase = discoverMainConsoleBase();
  const urls = mainBase
    ? [`${mainBase}/mini`, ...dashUrls]
    : dashUrls.slice();
  const mainUrl = mainBase ? `${mainBase}/` : 'http://127.0.0.1:18797/';
  const sig = JSON.stringify({ urls, mainUrl });
  if (s._toolbarSig === sig) return;
  try {
    await s.installToolbar({ urls, title: '哈基米快捷台', mainUrl });
    s._toolbarSig = sig;
    s._toolbarReady = true;
  } catch (e) { /* keep silent; retried on next tick */ }
}

function parseStatus(raw) {
  let st = raw;
  if (typeof raw === 'string') {
    try { st = JSON.parse(raw); } catch { st = null; }
  }
  return st && typeof st === 'object' ? st : null;
}

// resumeAfterCompact may need a chat page for a conversation other than the one
// the responder session happens to be attached to; resolve it on demand.
let convSession = null;
async function sessionForConv(convId) {
  const urlOf = (x) => String((x && x.page && x.page.url) || '');
  const want = '/c/' + convId;
  if (session && !session.closed && urlOf(session).includes(want)) return session;
  if (convSession && !convSession.closed && urlOf(convSession).includes(want)) return convSession;
  const port = readPort();
  if (!port) return null;
  let page = null;
  try { page = await findChatPageForConv(port, convId); } catch (e) { return null; }
  if (!page) return null;
  if (convSession && convSession.page && convSession.page.id !== page.id) {
    try { convSession.close(); } catch (e) {}
    convSession = null;
  }
  try {
    convSession = await new CdpSession(page).connect();
    convSession.closed = false;
  } catch (e) {
    convSession = null;
    return null;
  }
  return convSession;
}

export async function syncOnce(getConfig) {
  const raw = getConfig() || {};
  const cfg = buildCfg(raw);
  const cfgJson = JSON.stringify(cfg);
  const s = await ensureConnected();
  // resumeAfterCompact must tick before EVERY gate (no CDP / responder not ok):
  // a missing CDP session only means skipped-no-cdp (key kept for retry), never "never ticked".
  await tickCompactResume(raw, s, { resolveSession: sessionForConv }).catch((e) => logErrorThrottled('compact-resume: ' + (e && e.message || e)));
  if (!s) { lastOk = false; lastSyncAt = Date.now(); return { ok: false, error: lastError, cfg }; }
  try {
    await maybeInstallToolbar(s);
    const curStatus = parseStatus(await s.status().catch(() => null));
    const needInstall = !curStatus || !curStatus.v || curStatus.v !== RESPONDER_VERSION || curStatus.ok !== true || cfgJson !== lastCfgJson;
    if (needInstall) {
      const installed = parseStatus(await s.installResponder(cfg));
      if (!installed || installed.v !== RESPONDER_VERSION) {
        throw new Error('responder install failed: ' + JSON.stringify(installed));
      }
      lastCfgJson = cfgJson;
    } else {
      await s.updateConfig(cfg);
    }
    const status = parseStatus(await s.status());
    lastStatus = status;
    lastSyncAt = Date.now();
    if (!status || status.v !== RESPONDER_VERSION) {
      throw new Error('responder status missing after sync: ' + JSON.stringify(status));
    }
    if (status.ok !== true) {
      lastOk = false;
      lastError = 'responder injected, waiting for store/service';
      return { ok: false, error: lastError, status, cfg };
    }
    lastOk = true;
    lastError = '';
    return { ok: true, status, cfg };
  } catch (e) {
    lastError = String(e && e.message || e);
    lastOk = false;
    lastSyncAt = Date.now();
    lastStatus = null;
    try { s.close(); } catch (_) {}
    session = null;
    lastCfgJson = '';
    return { ok: false, error: lastError, cfg };
  }
}

function logErrorThrottled(msg) {
  const now = Date.now();
  if (msg === lastLoggedError && now - lastLoggedAt < 30000) return;
  lastLoggedError = msg;
  lastLoggedAt = now;
  try { logFn(msg); } catch (e) {}
}

export function startSupervisor(getConfig, { pollMs = 2000, log = () => {}, dashboardUrl = '' } = {}) {
  stopped = false;
  logFn = typeof log === 'function' ? log : () => {};
  if (dashboardUrl) dashUrls = Array.isArray(dashboardUrl) ? dashboardUrl.slice() : [String(dashboardUrl)];
  let running = false;
  let runningSince = 0;
  const tick = async () => {
    if (stopped) return;
    lastTickAt = Date.now();
    if (running) {
      if (Date.now() - runningSince > 15000) {
        try { if (session) session.close(); } catch (e) {}
        session = null;
        lastCfgJson = '';
        lastStatus = null;
        lastOk = false;
        lastError = 'supervisor tick timeout (watchdog reset)';
        lastSyncAt = Date.now();
        running = false;
        logErrorThrottled('responder: ' + lastError);
      }
      return;
    }
    running = true;
    runningSince = Date.now();
    try {
      const r = await syncOnce(getConfig);
      if (!r.ok && r.error) logErrorThrottled('responder: ' + r.error);
    } catch (e) {
      logErrorThrottled('responder tick err: ' + (e && e.message || e));
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, pollMs);
  if (timer.unref) timer.unref();
  const first = setTimeout(tick, 1200);
  if (first.unref) first.unref();
  return () => { stopped = true; clearInterval(timer); clearTimeout(first); try { if (session) session.close(); } catch (e) {} session = null; };
}

export async function getProjects() {
  const s = await ensureConnected();
  if (!s) return { ok: false, error: lastError, projects: [], realProjects: [], pending: [] };
  try {
    const probe = await s.probe();
    return Object.assign({ ok: true }, JSON.parse(probe || '{}'));
  } catch (e) {
    lastError = String(e && e.message || e);
    lastOk = false;
    try { s.close(); } catch (_) {}
    session = null;
    lastCfgJson = '';
    return { ok: false, error: lastError, projects: [], realProjects: [], pending: [] };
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
    lastError = String(e && e.message || e);
    lastOk = false;
    try { s.close(); } catch (_) {}
    session = null;
    lastCfgJson = '';
    return { ok: false, error: lastError, sessions: [], total: 0 };
  }
}

export async function insertTextToComposer(text) {
  const s = await ensureConnected();
  if (!s) return { ok: false, inserted: false, error: lastError || 'no active chat page' };
  try {
    const inserted = await s.insertText(text);
    return { ok: true, inserted: Boolean(inserted) };
  } catch (e) {
    return { ok: false, inserted: false, error: String(e && e.message || e) };
  }
}

export function supervisorState() {
  return {
    connected: !!(session && !session.closed && (!session.isOpen || session.isOpen())),
    lastError,
    lastOk,
    lastSyncAt,
    lastTickAt,
    responder: lastStatus || null,
  };
}
