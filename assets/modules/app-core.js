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
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function toast(msg, kind = 'ok') {
  const el = document.createElement('div');
  el.className = 'toast-msg ' + kind;
  el.textContent = msg;
  $('#toast').appendChild(el);
  setTimeout(() => el.remove(), 3600);
}


/* ===== 反重力深色 / 浅色主题切换 + 动态背景粒子引擎（深色星空 / 浅色雪花） ===== */
let CUR_THEME = localStorage.getItem('stitu_theme') || 'dark';
let FX_ENABLED = localStorage.getItem('stitu_fx') !== '0';

function applyTheme(theme) {
  CUR_THEME = theme;
  localStorage.setItem('stitu_theme', theme);
  document.documentElement.classList.remove('dark', 'light');
  document.documentElement.classList.add(theme);
  $('#btn-toggle-theme').textContent = theme === 'dark' ? '☀ 浅色' : '☾ 深色';
  resetParticles();
  if (typeof syncPromptOptimizerFrame === 'function') syncPromptOptimizerFrame();
  if (window.HagemiApp) window.HagemiApp.emit('theme:changed', theme);
}
$('#btn-toggle-theme').addEventListener('click', () => {
  applyTheme(CUR_THEME === 'dark' ? 'light' : 'dark');
  toast(CUR_THEME === 'light' ? '已切换至反重力浅色模式（雪花动效）' : '已切换至反重力深色模式（星空动效）');
});

function updateFxButton() {
  const canvas = $('#ambient-canvas');
  if (FX_ENABLED) {
    canvas.classList.remove('hidden');
    $('#btn-toggle-fx').textContent = '✦ 动效:开';
  } else {
    canvas.classList.add('hidden');
    $('#btn-toggle-fx').textContent = '✦ 动效:关';
  }
}
$('#btn-toggle-fx').addEventListener('click', () => {
  FX_ENABLED = !FX_ENABLED;
  localStorage.setItem('stitu_fx', FX_ENABLED ? '1' : '0');
  updateFxButton();
  toast(FX_ENABLED ? '已开启背景动态氛围' : '已关闭背景动态氛围');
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
  toast(`界面缩放：${next}%`);
});
$('#btn-zoom-reset')?.addEventListener('click', () => {
  const next = applyUiScale(100);
  toast(`界面缩放已恢复默认：${next}%`);
});
$('#btn-zoom-in')?.addEventListener('click', () => {
  const next = applyUiScale(CUR_UI_SCALE + 10);
  toast(`界面缩放：${next}%`);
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

async function copyToClipboard(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  return ok;
}

function extractText(result) {
  if (!result) return '';
  if (typeof result === 'string') return result;
  if (result.content && Array.isArray(result.content)) return result.content.map(c => c.text || '').join('\n');
  return JSON.stringify(result, null, 2);
}

function switchPerspective(name) {
  if (!name) return;
  $$('.view-tab[data-perspective]').forEach(b => b.classList.toggle('active', b.dataset.perspective === name));
  $$('.perspective').forEach(p => p.classList.toggle('active', p.id === 'persp-' + name));
  if (name === 'models') refreshModelsHub();
  if (name === 'experts') { loadRules(); if (!ALL_EXPERTS_CACHE.length) loadExpertsCatalog('', '', 60); }
  if (name === 'skills' && !LAST_SKILLS_LIST.length) searchSkillsRegistry('agent');
  if (name === 'guard') { refreshTraces(); loadAutocontinue(); }
  if (name === 'chatroom' && window.HaGemiChatroom) {
    const mountEl = document.getElementById('chatroom-mount');
    if (mountEl && !mountEl.dataset.mounted) { mountEl.dataset.mounted = '1'; window.HaGemiChatroom.mount(mountEl); }
    else window.HaGemiChatroom.refresh();
  }
  if (name === 'guide' && typeof window.checkSystemUpdate === 'function' && !window._sysUpdateCheckedOnce) { window.checkSystemUpdate(false, { silent: true }); }
}
$$('.view-tab[data-perspective]').forEach(b => b.addEventListener('click', () => switchPerspective(b.dataset.perspective)));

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

