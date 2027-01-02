// Extracted from stitu_console.html (Wave 3): core DOM helpers, event bus, theme & STITU_STORE


/* ===== HagemiApp 轻量跨模块事件总线 (Wave 3) ===== */
window.HagemiApp = window.HagemiApp || (() => {
  const listeners = new Map();
  return {
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      return () => this.off(event, fn);
    },
    off(event, fn) {
      listeners.get(event)?.delete(fn);
    },
    emit(event, payload) {
      const set = listeners.get(event);
      if (!set) return;
      for (const fn of set) {
        try { fn(payload); } catch (e) { console.error('[HagemiApp]', event, e); }
      }
    },
  };
})();


const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function isEnLocale() {
  if (typeof CUR_LANG !== 'undefined') return CUR_LANG === 'en';
  try { return localStorage.getItem('stitu_lang') === 'en'; } catch { return false; }
}

function toast(msg, kind = 'ok') {
  const el = document.createElement('div');
  el.className = 'toast-msg ' + kind;
  el.textContent = msg;
  $('#toast').appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

window.HagemiUtil = { esc, toast, isEn: isEnLocale };


/* ===== 反重力深色 / 浅色主题切换 + 动态背景粒子引擎（深色星空 / 浅色雪花） ===== */
let CUR_THEME = localStorage.getItem('stitu_theme') || 'dark';
let FX_ENABLED = localStorage.getItem('stitu_fx') !== '0';

function applyTheme(theme) {
  CUR_THEME = theme;
  localStorage.setItem('stitu_theme', theme);
  document.documentElement.classList.remove('dark', 'light');
  document.documentElement.classList.add(theme);
  const en = isEnLocale();
  $('#btn-toggle-theme').textContent = theme === 'dark'
    ? (en ? '☀ Light' : '☀ 浅色')
    : (en ? '☾ Dark' : '☾ 深色');
  resetParticles();
  if (typeof syncPromptOptimizerFrame === 'function') syncPromptOptimizerFrame();
  if (window.HagemiApp) window.HagemiApp.emit('theme:changed', theme);
}
$('#btn-toggle-theme').addEventListener('click', () => {
  applyTheme(CUR_THEME === 'dark' ? 'light' : 'dark');
  const en = isEnLocale();
  toast(CUR_THEME === 'light'
    ? (en ? 'Switched to Glacier Ice Light theme' : '已切换至反重力浅色模式（雪花动效）')
    : (en ? 'Switched to Deep Space Dark theme' : '已切换至反重力深色模式（星空动效）'));
});

function updateFxButton() {
  const canvas = $('#ambient-canvas');
  const en = isEnLocale();
  if (FX_ENABLED) {
    canvas.classList.remove('hidden');
    $('#btn-toggle-fx').textContent = en ? '✦ FX: ON' : '✦ 动效:开';
  } else {
    canvas.classList.add('hidden');
    $('#btn-toggle-fx').textContent = en ? '✦ FX: OFF' : '✦ 动效:关';
  }
}
$('#btn-toggle-fx').addEventListener('click', () => {
  FX_ENABLED = !FX_ENABLED;
  localStorage.setItem('stitu_fx', FX_ENABLED ? '1' : '0');
  updateFxButton();
  const en = isEnLocale();
  toast(FX_ENABLED
    ? (en ? 'Background ambient FX enabled' : '已开启背景动态氛围')
    : (en ? 'Background ambient FX disabled' : '已关闭背景动态氛围'));
});

window.HagemiApp.on('lang:changed', () => {
  const en = isEnLocale();
  const themeBtn = $('#btn-toggle-theme');
  if (themeBtn) themeBtn.textContent = CUR_THEME === 'dark' ? (en ? '☀ Light' : '☀ 浅色') : (en ? '☾ Dark' : '☾ 深色');
  updateFxButton();
});

const UI_SCALE_KEY = 'stitu_ui_scale';
let CUR_UI_SCALE = (() => {
  try {
    const raw = Number(localStorage.getItem(UI_SCALE_KEY));
    return Number.isFinite(raw) && raw >= 85 && raw <= 150 ? Math.round(raw) : 100;
  } catch {
    return 100;
  }
})();

function applyUiScale(pct) {
  const raw = Number(pct);
  const clamped = Math.max(85, Math.min(150, Number.isFinite(raw) ? Math.round(raw) : 100));
  CUR_UI_SCALE = clamped;
  try { localStorage.setItem(UI_SCALE_KEY, String(clamped)); } catch {}
  document.documentElement.style.zoom = (clamped / 100).toFixed(2);
  const resetBtn = $('#btn-zoom-reset');
  if (resetBtn) resetBtn.textContent = `${clamped}%`;
  return clamped;
}
window.applyUiScale = applyUiScale;
$('#btn-zoom-out')?.addEventListener('click', () => {
  const next = applyUiScale(CUR_UI_SCALE - 10);
  toast(isEnLocale() ? `UI scale: ${next}%` : `界面缩放：${next}%`);
});
$('#btn-zoom-reset')?.addEventListener('click', () => {
  const next = applyUiScale(100);
  toast(isEnLocale() ? `UI scale reset to ${next}%` : `界面缩放已恢复默认：${next}%`);
});
$('#btn-zoom-in')?.addEventListener('click', () => {
  const next = applyUiScale(CUR_UI_SCALE + 10);
  toast(isEnLocale() ? `UI scale: ${next}%` : `界面缩放：${next}%`);
});

const canvasEl = $('#ambient-canvas');
const ctx2d = canvasEl.getContext('2d');
let particles = [];
function resizeCanvas() {
  canvasEl.width = window.innerWidth;
  canvasEl.height = window.innerHeight;
}
window.addEventListener('resize', () => { resizeCanvas(); resetParticles(); });

function resetParticles() {
  resizeCanvas();
  const count = CUR_THEME === 'dark' ? 110 : 75;
  particles = Array.from({ length: count }, () => ({
    x: Math.random() * canvasEl.width,
    y: Math.random() * canvasEl.height,
    r: CUR_THEME === 'dark' ? (Math.random() * 1.9 + 0.8) : (Math.random() * 3.2 + 1.6),
    vx: CUR_THEME === 'dark' ? (Math.random() - 0.5) * 0.22 : (Math.random() - 0.5) * 0.55,
    vy: CUR_THEME === 'dark' ? (Math.random() - 0.5) * 0.22 : (Math.random() * 0.85 + 0.45),
    phase: Math.random() * Math.PI * 2,
    speed: Math.random() * 0.035 + 0.015,
  }));
}

function tickParticles() {
  requestAnimationFrame(tickParticles);
  if (!FX_ENABLED) return;
  ctx2d.clearRect(0, 0, canvasEl.width, canvasEl.height);
  for (const p of particles) {
    p.x += p.vx;
    p.y += p.vy;
    p.phase += p.speed;
    if (p.x < 0) p.x = canvasEl.width;
    if (p.x > canvasEl.width) p.x = 0;
    if (p.y > canvasEl.height) { p.y = -6; p.x = Math.random() * canvasEl.width; }
    if (p.y < -6) p.y = canvasEl.height;

    if (CUR_THEME === 'dark') {
      // 深色星空：高对比冰蓝星芒 + 呼吸闪烁光晕
      const alpha = 0.42 + 0.55 * (0.5 + 0.5 * Math.sin(p.phase));
      ctx2d.beginPath();
      ctx2d.arc(p.x, p.y, p.r * 2.1, 0, Math.PI * 2);
      ctx2d.fillStyle = `rgba(99, 102, 241, ${alpha * 0.22})`;
      ctx2d.fill();
      ctx2d.beginPath();
      ctx2d.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx2d.fillStyle = p.phase % 2 > 1 ? `rgba(199, 210, 254, ${alpha})` : `rgba(125, 211, 252, ${alpha})`;
      ctx2d.fill();
    } else {
      // 冰原浅色雪花：冰晶六角光晕 + 漂移雪花
      const driftX = Math.sin(p.phase) * 0.6;
      const alpha = 0.55 + 0.35 * Math.sin(p.phase);
      ctx2d.beginPath();
      ctx2d.arc(p.x + driftX, p.y, p.r * 1.4, 0, Math.PI * 2);
      ctx2d.fillStyle = `rgba(2, 132, 199, ${alpha * 0.28})`;
      ctx2d.fill();
      ctx2d.beginPath();
      ctx2d.arc(p.x + driftX, p.y, p.r * 0.75, 0, Math.PI * 2);
      ctx2d.fillStyle = `rgba(255, 255, 255, ${Math.min(0.96, alpha + 0.2)})`;
      ctx2d.fill();
    }
  }
}
resetParticles();
tickParticles();


/* ===== 统一状态中心 (STITU_STORE · Single Source of Truth) ===== */
const STITU_STORE_KEY = 'stitu_unified_store_v1';
const STITU_STORE = (() => {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STITU_STORE_KEY) || '{}') || {}; } catch {}
  let legacyDivs = {};
  try { legacyDivs = JSON.parse(localStorage.getItem('stitu_matrix_22_state') || '{}') || {}; } catch {}
  let legacyProv = {};
  try { legacyProv = JSON.parse(localStorage.getItem('stitu_matrix_provider') || '{}') || {}; } catch {}
  let legacyPins = [];
  try { legacyPins = JSON.parse(localStorage.getItem('stitu_pinned_teams') || '[]') || []; } catch {}
  const legacyExpModels = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('stitu_exp_model_')) {
        const v = localStorage.getItem(k);
        if (v) legacyExpModels[k.slice('stitu_exp_model_'.length)] = v;
      }
    }
  } catch {}
  return {
    divisions: saved.divisions && Object.keys(saved.divisions).length ? saved.divisions : legacyDivs,
    defaultProvider: saved.defaultProvider ?? legacyProv.providerId ?? '',
    defaultApiKey: saved.defaultApiKey ?? legacyProv.apiKey ?? '',
    expertModelMap: { ...legacyExpModels, ...(saved.expertModelMap || {}) },
    teamModelMap: saved.teamModelMap || {},
    pinnedTeams: Array.isArray(saved.pinnedTeams) && saved.pinnedTeams.length ? saved.pinnedTeams : legacyPins,
    sessionsByTarget: saved.sessionsByTarget || {},
    activeExpert: saved.activeExpert || null,
    activeTeam: saved.activeTeam || null,
    cockpitContext: saved.cockpitContext || null,
  };
})();
function persistStituStore() {
  try {
    localStorage.setItem(STITU_STORE_KEY, JSON.stringify(STITU_STORE));
    localStorage.setItem('stitu_matrix_22_state', JSON.stringify(STITU_STORE.divisions || {}));
    localStorage.setItem('stitu_matrix_provider', JSON.stringify({ providerId: STITU_STORE.defaultProvider || '', apiKey: STITU_STORE.defaultApiKey || '' }));
    localStorage.setItem('stitu_pinned_teams', JSON.stringify(STITU_STORE.pinnedTeams || []));
  } catch {}
}
function dispatchAction(type, payload = {}) {
  switch (type) {
    case 'SET_DIVISION':
      STITU_STORE.divisions[payload.division] = !!payload.enabled;
      break;
    case 'SET_ALL_DIVISIONS':
      (payload.divisions || []).forEach(d => { STITU_STORE.divisions[d] = !!payload.enabled; });
      break;
    case 'SET_DEFAULT_PROVIDER':
      STITU_STORE.defaultProvider = payload.providerId || '';
      if (payload.apiKey !== undefined) STITU_STORE.defaultApiKey = payload.apiKey;
      break;
    case 'BIND_EXPERT_MODEL':
      if (payload.model) STITU_STORE.expertModelMap[payload.slug] = payload.model;
      else delete STITU_STORE.expertModelMap[payload.slug];
      try {
        if (payload.model) localStorage.setItem(`stitu_exp_model_${payload.slug}`, payload.model);
        else localStorage.removeItem(`stitu_exp_model_${payload.slug}`);
      } catch {}
      break;
    case 'TOGGLE_PIN_TEAM':
      if (STITU_STORE.pinnedTeams.includes(payload.id)) {
        STITU_STORE.pinnedTeams = STITU_STORE.pinnedTeams.filter(x => x !== payload.id);
      } else {
        STITU_STORE.pinnedTeams.unshift(payload.id);
      }
      break;
    case 'APPEND_SESSION': {
      const key = payload.targetKey;
      if (!key) break;
      if (!Array.isArray(STITU_STORE.sessionsByTarget[key])) STITU_STORE.sessionsByTarget[key] = [];
      STITU_STORE.sessionsByTarget[key].push({ q: payload.q, a: payload.a, ts: Date.now() });
      if (STITU_STORE.sessionsByTarget[key].length > 12) STITU_STORE.sessionsByTarget[key].shift();
      break;
    }
    case 'SET_COCKPIT_CONTEXT':
      STITU_STORE.cockpitContext = payload;
      break;
  }
  persistStituStore();
}

// 通过后端 18797 CDP 通道远程将文本直接插入 Antigravity 聊天输入框；失败返回 false（调用方无感降级剪贴板）
async function tryInsertToComposer(text) {
  const value = String(text ?? '').trim();
  if (!value) return false;
  try {
    const r = await fetch('/api/composer/insert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: value }),
    });
    if (!r.ok) return false;
    const d = await r.json().catch(() => null);
    return Boolean(d && d.ok && d.inserted);
  } catch { return false; }
}

// 同步发起剪贴板写入（必须在点击手势同步栈内调用，不能先 await 网络请求）；返回 Promise<boolean>
function copyToClipboard(text) {
  const value = String(text ?? '');
  let syncOk = false;
  try {
    const active = document.activeElement;
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, ta.value.length);
    syncOk = document.execCommand('copy');
    ta.remove();
    if (active && typeof active.focus === 'function') active.focus();
  } catch {}
  if (syncOk) return Promise.resolve(true);
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      // 1.5s 超时兜底：页面失焦/权限挂起时 navigator.clipboard 可能永不 resolve
      return Promise.race([
        navigator.clipboard.writeText(value).then(() => true, () => false),
        new Promise((resolve) => setTimeout(() => resolve(false), 1500)),
      ]);
    }
  } catch {}
  return Promise.resolve(false);
}

// 全站统一复制入口：强制校验复制结果；被浏览器拦截/失焦时弹窗兜底手动复制，绝不假报成功
async function copyWithToast(text, okMsg) {
  const s = String(text ?? '');
  const tt = (k) => (typeof t === 'function' ? t(k) : k);
  const ok = await copyToClipboard(s);
  if (ok) {
    if (typeof toast === 'function') toast(okMsg || tt('已复制'));
    return true;
  }
  try { window.prompt(tt('剪贴板写入受限，请手动 Ctrl+C 复制：'), s.slice(0, 4000)); } catch {}
  if (typeof toast === 'function') toast(tt('自动复制被浏览器拦截，请在弹窗中手动复制'), 'err');
  return false;
}

function extractText(result) {
  if (!result) return '';
  if (typeof result === 'string') return result;
  if (result.content && Array.isArray(result.content)) return result.content.map(c => c.text || '').join('\n');
  return JSON.stringify(result, null, 2);
}

const API = {
  async j(path, opts = {}) {
    // 前端超时 + 外部 signal 合并：timeoutMs 仅用于本地 AbortController，绝不透传给 fetch
    const { timeoutMs = 15000, signal: extSignal, ...rest } = opts || {};
    const timeoutNum = Number(timeoutMs) || 0;
    let controller = null;
    let timer = null;
    let timedOut = false;
    let onExtAbort = null;
    if (timeoutNum > 0) {
      controller = new AbortController();
      if (extSignal) {
        if (extSignal.aborted) controller.abort();
        else {
          onExtAbort = () => controller.abort();
          extSignal.addEventListener('abort', onExtAbort, { once: true });
        }
      }
      timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutNum);
    }
    const effSignal = controller ? controller.signal : extSignal;
    try {
      const r = await fetch(path, {
        headers: { 'Content-Type': 'application/json' },
        ...rest,
        ...(effSignal ? { signal: effSignal } : {}),
      });
      const text = await r.text();
      let data;
      try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
      if (!r.ok) throw Object.assign(new Error(data.error || ('HTTP ' + r.status)), { status: r.status, data });
      return data;
    } catch (e) {
      if (timedOut) {
        const err = new Error(`请求超时 (${timeoutNum}ms)：${path}`);
        err.name = 'TimeoutError';
        throw err;
      }
      throw e;
    } finally {
      if (timer) clearTimeout(timer);
      if (extSignal && onExtAbort) extSignal.removeEventListener('abort', onExtAbort);
    }
  },
  health: () => API.j('/api/health'),
  tools: () => API.j('/api/tools'),
  // 长耗时外派（so_worker_execute / so_worker_generate / so_agency_summon_*）禁用前端超时
  callTool: (name, args, traceId) => API.j('/api/tool', { method: 'POST', body: JSON.stringify({ name, args, traceId }), timeoutMs: 0 }),
  traces: () => API.j('/api/traces'),
  preset: (preset) => API.j('/api/preset', { method: 'POST', body: JSON.stringify({ preset }) }),
  rules: () => API.j('/api/rules'),
  addRule: (rule) => API.j('/api/rules', { method: 'POST', body: JSON.stringify(rule) }),
  deleteRule: (id) => API.j('/api/rules/delete', { method: 'POST', body: JSON.stringify({ id }) }),
  fuseCheck: (payload) => API.j('/api/fuse-check', { method: 'POST', body: JSON.stringify(payload), timeoutMs: 30000 }),
  acState: () => API.j('/api/autocontinue/state'),
  acToggle: () => API.j('/api/autocontinue/toggle', { method: 'POST', body: '{}' }),
  acRacToggle: (enabled) => API.j('/api/autocontinue/resume-after-compact', { method: 'POST', body: JSON.stringify({ enabled }) }),
  skillsSearch: (q, limit = 60, model = '', translate = false, eco = 'skills', domain = '') =>
    API.j(`/api/skills/search?q=${encodeURIComponent(q)}&limit=${limit}${model ? `&model=${encodeURIComponent(model)}` : ''}${translate ? '&translate=1' : ''}&eco=${encodeURIComponent(eco || 'skills')}${domain ? `&domain=${encodeURIComponent(domain)}` : ''}`, { timeoutMs: 30000 }),
  skillsSfDomains: () => API.j('/api/skills/sf-domains', { timeoutMs: 25000 }),
  skillsRepoMeta: (source) => API.j(`/api/skills/repo-meta?source=${encodeURIComponent(source || '')}`, { timeoutMs: 25000 }),
  skillsRepoReadme: (source, slug = '', sfId = '', githubUrl = '') => API.j(`/api/skills/repo-readme?source=${encodeURIComponent(source || '')}&slug=${encodeURIComponent(slug || '')}${sfId ? `&sfId=${encodeURIComponent(sfId)}` : ''}${githubUrl ? `&githubUrl=${encodeURIComponent(githubUrl)}` : ''}`, { timeoutMs: 30000 }),
  skillsRepoUpdates: (source, slug = '', sfId = '', githubUrl = '') => API.j(`/api/skills/repo-updates?source=${encodeURIComponent(source || '')}&slug=${encodeURIComponent(slug || '')}${sfId ? `&sfId=${encodeURIComponent(sfId)}` : ''}${githubUrl ? `&githubUrl=${encodeURIComponent(githubUrl)}` : ''}`, { timeoutMs: 30000 }),
  skillsTranslateMd: (payload) => API.j('/api/skills/translate-md', { method: 'POST', body: JSON.stringify(payload || {}), timeoutMs: 60000 }),
  skillDescs: (ids) => API.j(`/api/skills/descs?ids=${encodeURIComponent((ids || []).join(','))}`, { timeoutMs: 30000 }),
  skillPretranslate: (items) => API.j('/api/skills/pretranslate', { method: 'POST', body: JSON.stringify({ items }), timeoutMs: 60000 }),
  skillsInstall: (payload) => API.j('/api/skills/install', { method: 'POST', body: JSON.stringify(payload), timeoutMs: 12000 }),
  skillsUninstall: (payload) => API.j('/api/skills/uninstall', { method: 'POST', body: JSON.stringify(payload) }),
  skillsInstalled: (cwd) => API.j(`/api/skills/installed?cwd=${encodeURIComponent(cwd || '')}`),
  skillsUsage: () => API.j('/api/skills/usage'),
  skillsMarkUsed: (slug) => API.j('/api/skills/usage', { method: 'POST', body: JSON.stringify({ slug }) }),
  skillsStars: (repos) => API.j(`/api/skills/stars?repos=${encodeURIComponent((repos || []).join(','))}`, { timeoutMs: 25000 }),
  skillsReadme: (source, slug, sfId = '', cwd = '', local = false) => API.j(`/api/skills/readme?source=${encodeURIComponent(source || '')}&slug=${encodeURIComponent(slug || '')}${sfId ? `&sfId=${encodeURIComponent(sfId)}` : ''}${cwd ? `&cwd=${encodeURIComponent(cwd)}` : ''}${local ? '&local=1' : ''}`, { timeoutMs: 30000 }),
  skillsImportCustom: (payload) => API.j('/api/skills/import-custom', { method: 'POST', body: JSON.stringify(payload) }),
  skillPoolList: (cwd = '') => API.j(`/api/skills/pool?verify=1${cwd ? `&projectRoot=${encodeURIComponent(cwd)}` : ''}`, { timeoutMs: 25000 }),
  skillPoolPreview: (payload) => API.j('/api/skills/pool/convert-preview', { method: 'POST', body: JSON.stringify(payload || {}), timeoutMs: 30000 }),
  skillPoolImport: (payload) => API.j('/api/skills/pool/import', { method: 'POST', body: JSON.stringify(payload || {}) }),
  skillPoolMount: (payload) => API.j('/api/skills/pool/mount', { method: 'POST', body: JSON.stringify(payload || {}) }),
  skillPoolUnmount: (payload) => API.j('/api/skills/pool/unmount', { method: 'POST', body: JSON.stringify(payload || {}) }),
  skillPoolRemove: (payload) => API.j('/api/skills/pool/remove', { method: 'POST', body: JSON.stringify(payload || {}) }),
  hostQuota: () => API.j('/api/host-quota'),
  hostQuotaRefresh: () => API.j('/api/host-quota/refresh', { method: 'POST', body: '{}', timeoutMs: 35000 }),
  projectsList: () => API.j('/api/projects', { timeoutMs: 25000 }),
  translateCards: (items, model = '', provider = '', targetLang = 'zh') => API.j('/api/skills/translate-cards', { method: 'POST', body: JSON.stringify({ items, model, provider, targetLang }), timeoutMs: 60000 }),
  promptOptimize: (payload) => API.j('/api/prompt/optimize', { method: 'POST', body: JSON.stringify(payload), timeoutMs: 120000 }),
  promptPlayground: (payload) => API.j('/api/prompt/playground', { method: 'POST', body: JSON.stringify(payload), timeoutMs: 120000 }),
  orchState: (qs = '') => API.j('/api/orch/state' + (qs ? `?${qs}` : '')),
  orchLedger: () => API.j('/api/orch/ledger'),
  orchHealth: () => API.j('/api/orch/health'),
  orchHealthReset: (providerId = '') => API.j('/api/orch/health/reset', { method: 'POST', body: JSON.stringify({ providerId }) }),
  orchMasterSwitch: (enabled) => API.j('/api/orch/master-switch', { method: 'POST', body: JSON.stringify({ enabled: !!enabled }) }),
  orchProviderSave: (payload) => API.j('/api/orch/provider', { method: 'POST', body: JSON.stringify(payload) }),
  orchProviderToggle: (id, enabled) => API.j('/api/orch/provider/toggle', { method: 'POST', body: JSON.stringify({ id, enabled: !!enabled }) }),
  orchProviderDelete: (id) => API.j('/api/orch/provider/delete', { method: 'POST', body: JSON.stringify({ id }) }),
  orchProviderTest: (provider, model) => API.j('/api/orch/provider/test', { method: 'POST', body: JSON.stringify({ provider, model }), timeoutMs: 15000 }),
  orchProviderTestModels: (provider) => API.j('/api/orch/provider/test-models', { method: 'POST', body: JSON.stringify({ provider }), timeoutMs: 45000 }),
  orchProviderFetchModels: (id) => API.j('/api/orch/provider/models', { method: 'POST', body: JSON.stringify({ id }), timeoutMs: 30000 }),
  orchSaveRole: (payload) => API.j('/api/orch/routing/profile', { method: 'POST', body: JSON.stringify(payload) }),
  orchDeleteRole: (role) => API.j('/api/orch/routing/profile/delete', { method: 'POST', body: JSON.stringify({ role }) }),
  orchSaveSettings: (payload) => API.j('/api/orch/settings', { method: 'POST', body: JSON.stringify(payload) }),
  orchReinforce: (modeOrEnabled) => API.j('/api/orch/reinforce', {
    method: 'POST',
    body: JSON.stringify(typeof modeOrEnabled === 'string'
      ? { mode: modeOrEnabled, enabled: modeOrEnabled !== 'off' }
      : { enabled: !!modeOrEnabled }),
  }),
  orchRunDetail: (id) => API.j('/api/orch/run?id=' + encodeURIComponent(id)),
  orchBreakerReset: (id) => API.j('/api/orch/breaker/reset', { method: 'POST', body: JSON.stringify({ id }) }),
  orchBreakerResetAll: () => API.j('/api/orch/breaker/reset', { method: 'POST', body: JSON.stringify({ all: true }) }),
  orchPlayground: (payload) => API.j('/api/orch/playground', { method: 'POST', body: JSON.stringify(payload), timeoutMs: 120000 }),
  orchClearRuns: () => API.j('/api/orch/runs/clear', { method: 'POST', body: '{}' }),
  orchArchiveRuns: (ids) => API.j('/api/orch/runs/archive', { method: 'POST', body: JSON.stringify({ ids }) }),
  orchUnarchiveRuns: (ids) => API.j('/api/orch/runs/unarchive', { method: 'POST', body: JSON.stringify({ ids }) }),
  orchDeleteRuns: (ids) => API.j('/api/orch/runs/delete', { method: 'POST', body: JSON.stringify({ ids }) }),
  orchClearArchived: () => API.j('/api/orch/runs/clear-archived', { method: 'POST', body: '{}' }),
  orchRunAbort: (runId, reason = '') => API.j('/api/orch/run/abort', { method: 'POST', body: JSON.stringify({ runId, reason }) }),
  orchRunRollback: (runId, force = false) => API.j('/api/orch/run/rollback', { method: 'POST', body: JSON.stringify({ runId, force }) }),
  orchSaveRouting: (payload) => API.j('/api/orch/routing', { method: 'POST', body: JSON.stringify(payload) }),
  orbitClearAll: (body = {}) => API.j('/api/orbit/native/clear-all', { method: 'POST', body: JSON.stringify(body) }),
  orchAutoAssign: (body = {}) => API.j('/api/orch/routing/auto-assign', { method: 'POST', body: JSON.stringify(body), timeoutMs: 60000 }),
  orchSavePricing: (id, pricing) => API.j('/api/orch/provider/pricing', { method: 'POST', body: JSON.stringify({ id, pricing }) }),
  orbitState: () => API.j('/api/orbit/state'),
  orbitUpdateModel: (payload) => API.j('/api/orbit/native/update', { method: 'POST', body: JSON.stringify(payload) }),
  orbitRefreshMenu: () => API.j('/api/orbit/native/refresh', { method: 'POST', body: '{}' }),
  orbitProbeModel: (name) => API.j('/api/orbit/native/probe', { method: 'POST', body: JSON.stringify({ name }), timeoutMs: 60000 }),
  orbitGenerateBat: (action, resourcesDir = '') => API.j('/api/orbit/patch/generate-bat', { method: 'POST', body: JSON.stringify({ action, resourcesDir }) }),
  orbitOpenFile: () => API.j('/api/orbit/open-custom-models', { method: 'POST', body: '{}' }),
  orbitSyncFromOrch: () => API.j('/api/orbit/sync-orchestrator', { method: 'POST', body: JSON.stringify({ removeDemos: true, alsoMountModels: true }), timeoutMs: 60000 }),
  orbitPruneOrphans: () => API.j('/api/orbit/native/prune-orphans', { method: 'POST', body: '{}' }),
  orbitCleanDemos: () => API.j('/api/orbit/native/clean-demos', { method: 'POST', body: '{}' }),
  expertPin: (kind, slug, pinned) => API.j('/api/pin', { method: 'POST', body: JSON.stringify({ kind, slug, pinned: !!pinned }) }),
  teamDelete: (id) => API.j(`/api/teams/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  // 哈基米矩阵深度融合接口（直连上游 data layer，保留 MCP fallback）
  expertsList: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.query) qs.set('query', params.query);
    if (params.division) qs.set('division', params.division);
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    return API.j('/api/experts' + (qs.toString() ? '?' + qs.toString() : ''));
  },
  expertDetail: (slug, locale = 'zh') => API.j(`/api/experts/${encodeURIComponent(slug)}?locale=${encodeURIComponent(locale)}`),
  expertToggle: (slug, enabled) => API.j(`/api/experts/${encodeURIComponent(slug)}/toggle`, { method: 'POST', body: JSON.stringify({ enabled: !!enabled }) }),
  expertDivisionToggle: (division, enabled) => API.j('/api/experts/division-toggle', { method: 'POST', body: JSON.stringify({ division, enabled: !!enabled }) }),
  expertBindModel: (slug, providerId, model) => API.j(`/api/experts/${encodeURIComponent(slug)}/model`, { method: 'POST', body: JSON.stringify({ providerId: providerId || '', model: model || '' }) }),
  expertDelete: (slug) => API.j(`/api/experts/custom/${encodeURIComponent(slug)}`, { method: 'DELETE' }),
  providersList: () => API.j('/api/providers'),
  providerSave: (payload) => API.j('/api/providers', { method: 'POST', body: JSON.stringify(payload) }),
};

function closeGuideDrawer() {
  const drawer = document.getElementById('guide-drawer');
  const backdrop = document.getElementById('guide-drawer-backdrop');
  if (drawer) drawer.style.display = 'none';
  if (backdrop) backdrop.style.display = 'none';
}

function switchPerspective(name) {
  if (!name) return;
  if (typeof window.closeGuideDrawer === 'function') window.closeGuideDrawer();
  $$('.view-tab[data-perspective]').forEach(b => b.classList.toggle('active', b.dataset.perspective === name));
  $$('.perspective').forEach(p => p.classList.toggle('active', p.id === 'persp-' + name));
  if (name === 'models') refreshModelsHub();
  if (name === 'experts') { loadRules(); if (!ALL_EXPERTS_CACHE.length) loadExpertsCatalog('', '', 60); }
  if (name === 'skills' && !LAST_SKILLS_LIST.length) searchSkillsRegistry('agent');
  if (name === 'guard') { refreshTraces(); loadAutocontinue(); if (typeof window.refreshContextHud === 'function') window.refreshContextHud(); }
  if (name === 'chatroom' && window.HaGemiChatroom) {
    const mountEl = document.getElementById('chatroom-mount');
    if (mountEl && !mountEl.dataset.mounted) { mountEl.dataset.mounted = '1'; window.HaGemiChatroom.mount(mountEl); }
    else window.HaGemiChatroom.refresh();
  }
  if (name === 'guide' && typeof window.checkSystemUpdate === 'function' && !window._sysUpdateCheckedOnce) { window.checkSystemUpdate(false, { silent: true }); }
  window.HagemiApp?.emit('perspective:changed', name);
}
$$('.view-tab[data-perspective]').forEach(b => b.addEventListener('click', () => switchPerspective(b.dataset.perspective)));

// 新手教程抽屉：? 按钮 / 关闭按钮 / 背板点击 切换显隐（抽屉为 position:fixed 独立层，不占顶栏）
// 注意：本脚本位于 DOM 尾部抽屉节点之前，绑定须等 DOM 解析完成后再执行
(() => {
  const bind = () => {
    const drawer = document.getElementById('guide-drawer');
    const backdrop = document.getElementById('guide-drawer-backdrop');
    const open = () => { if (drawer) drawer.style.display = 'block'; if (backdrop) backdrop.style.display = 'block'; };
    const close = () => { if (drawer) drawer.style.display = 'none'; if (backdrop) backdrop.style.display = 'none'; };
    window.closeGuideDrawer = close;
    window.openGuideDrawer = open;
    document.getElementById('btn-guide-drawer')?.addEventListener('click', () => {
      const visible = drawer && drawer.style.display === 'block';
      if (visible) close(); else { open(); if (typeof window.checkSystemUpdate === 'function' && !window._sysUpdateCheckedOnce) window.checkSystemUpdate(false, { silent: true }); }
    });
    document.getElementById('btn-guide-drawer-close')?.addEventListener('click', close);
    backdrop?.addEventListener('click', close);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();

async function refreshHealth() {
  try {
    const h = await API.health();
    const bar = $('#hud-bar');
    const dot = $('#hud-dot');
    if (bar) bar.classList.remove('state-warning', 'state-fused');
    if (dot) {
      dot.className = 'pulse-dot';
      if (h.state === 'fused') { bar?.classList.add('state-fused'); dot.classList.add('err'); }
      else if (h.state === 'warning') { bar?.classList.add('state-warning'); dot.classList.add('warn'); }
    }
    if (h.preset && $('#hud-preset-select') && $('#hud-preset-select').value !== h.preset) {
      $('#hud-preset-select').value = h.preset;
    }
  } catch {
    const dot = $('#hud-dot');
    if (dot) dot.className = 'pulse-dot err';
  }
  try {
    const st = await API.acState();
    const en = st?.config?.enabled !== false;
    const todayCount = Number(st?.stats?.todayCount ?? ((Number(st?.stats?.errorRetries || 0) + Number(st?.stats?.maxTokenRetries || 0) + Number(st?.stats?.loopTurns || 0) + Number(st?.stats?.givenUp || 0)) || Number(st?.stats?.total || 0)));
    if ($('#hud-ac')) $('#hud-ac').textContent = en ? 'ON' : 'OFF';
    if ($('#mon-ac')) $('#mon-ac').textContent = (en ? '运行中 · ' : '已暂停 · ') + todayCount + ' 次';
    const acBtnTxt = $('#btn-ac-toggle')?.textContent || '';
    const guardActive = !!$('#persp-guard')?.classList.contains('active');
    if (guardActive || /离线|检测中|Offline|Checking/i.test(acBtnTxt)) {
      if (typeof window.loadAutocontinue === 'function') window.loadAutocontinue();
    }
  } catch {
    if ($('#hud-ac')) $('#hud-ac').textContent = '离线';
    if ($('#mon-ac')) $('#mon-ac').textContent = '离线';
  }
  try {
    const r = await API.rules();
    if ($('#mon-rules')) $('#mon-rules').textContent = r.activePreset ? `${r.activeCount}/${r.count} 条` : `${r.count} 条`;
  } catch {}
}

$('#hud-preset-select').addEventListener('change', async (e) => {
  const val = e.target.value;
  if (!val) return;
  await applyPreset(val);
});

$('#btn-emergency-fuse').addEventListener('click', async () => {
  try {
    const r = await API.fuseCheck({
      runId: 'manual-emergency-' + Date.now(),
      modelType: 'strong-reasoning',
      state: { forceFuse: true, noProgressCount: 99, autoContinues: 99 },
    });
    toast('已触发总线紧急熔断' + (r.acPaused ? '，并同步暂停了断点续跑保障' : ''), 'err');
    await refreshHealth();
    await loadAutocontinue();
  } catch (e) {
    toast('熔断调用失败: ' + e.message, 'err');
  }
});

