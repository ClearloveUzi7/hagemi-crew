/* assets/modules/cmd-palette.js — Global Ctrl+K / Cmd+K Command Palette (Zero-Dependency) */
(function () {
  const RECENT_KEY = 'hagemi_cmdk_recent_v1';
  let open = false;
  let activeIdx = 0;
  let filtered = [];
  let lastFocus = null;

  function isEn() {
    if (typeof CUR_LANG !== 'undefined') return CUR_LANG === 'en';
    try { return localStorage.getItem('stitu_lang') === 'en'; } catch { return false; }
  }

  const notify = (msg, kind) => {
    if (typeof window.toast === 'function') window.toast(msg, kind || 'ok');
  };

  function switchTab(name) {
    if (typeof window.switchPerspective === 'function') window.switchPerspective(name);
  }

  async function setReinforceTier(mode) {
    const sel = document.querySelector('#sel-orch-reinforce-mode');
    if (sel) {
      sel.value = mode;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    try {
      const r = await fetch('/api/orch/reinforce', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, enabled: mode !== 'off' })
      });
      let data = {};
      try { data = await r.json(); } catch {}
      if (!r.ok || data?.ok === false) throw new Error(data?.error || `HTTP ${r.status}`);
      notify(isEn() ? `Switched tier to ${mode}` : `已切换协作强度至 ${mode}`);
    } catch (e) {
      notify(e && e.message ? e.message : (isEn() ? 'Failed to switch collaboration tier' : '切换协作档位失败'), 'err');
    }
  }

  function getCommands() {
    const en = isEn();
    return [
      // 1. 视角直达
      { id: 'nav-models', group: en ? 'Navigate' : '页面直达', icon: '⚡', zh: '模型与协作中心', en: 'Models & Orchestration', kw: 'models provider route 渠道 路由 省流', run: () => switchTab('models') },
      { id: 'nav-chatroom', group: en ? 'Navigate' : '页面直达', icon: '🐱', zh: '哈基米多角色聊天室', en: 'HaGemi Chatroom', kw: 'chatroom room roundtable 聊天室 圆桌 猫娘', run: () => switchTab('chatroom') },
      { id: 'nav-cockpit', group: en ? 'Navigate' : '页面直达', icon: '🚀', zh: '执行控制台', en: 'Execution Cockpit', kw: 'cockpit run dispatch 派单 控制台', run: () => switchTab('cockpit') },
      { id: 'nav-experts', group: en ? 'Navigate' : '页面直达', icon: '🎭', zh: '哈基米智囊与避坑规则', en: 'Experts & Avoid Rules', kw: 'experts agents rules 专家 规则', run: () => switchTab('experts') },
      { id: 'nav-skills', group: en ? 'Navigate' : '页面直达', icon: '🧩', zh: 'Skills 市场', en: 'Skills Marketplace', kw: 'skills market 插件 技能', run: () => switchTab('skills') },
      { id: 'nav-prompt', group: en ? 'Navigate' : '页面直达', icon: '✨', zh: '提示词优化器', en: 'Prompt Optimizer', kw: 'prompt optimize 提示词', run: () => switchTab('prompt') },
      { id: 'nav-guard', group: en ? 'Navigate' : '页面直达', icon: '🛡️', zh: '保障与回放', en: 'Guard & Replay', kw: 'guard replay trace 审计 回放', run: () => switchTab('guard') },

      // 2. 四档协作强度
      { id: 'tier-supreme', group: en ? 'Collaboration Tier' : '四档协作强度', icon: '🔥', zh: '切换至 3 档 · 极核零耗（最省额度）', en: 'Tier 3 · Zero-Burn (Max Savings)', kw: 'tier 3 supreme zero burn 极核 零耗 省额', run: () => setReinforceTier('supreme') },
      { id: 'tier-collab', group: en ? 'Collaboration Tier' : '四档协作强度', icon: '⚡', zh: '切换至 2 档 · 强力协作', en: 'Tier 2 · Strong Collab', kw: 'tier 2 collab dual 强力 协作 双轨', run: () => setReinforceTier('collab') },
      { id: 'tier-smart', group: en ? 'Collaboration Tier' : '四档协作强度', icon: '●', zh: '切换至 1 档 · 智能按需（默认）', en: 'Tier 1 · Smart (Default)', kw: 'tier 1 smart 智能 按需 默认', run: () => setReinforceTier('smart') },
      { id: 'tier-off', group: en ? 'Collaboration Tier' : '四档协作强度', icon: '○', zh: '切换至 0 档 · 协作关闭', en: 'Tier 0 · OFF', kw: 'tier 0 off 关闭', run: () => setReinforceTier('off') },
      { id: 'toggle-master', group: en ? 'Collaboration Tier' : '四档协作强度', icon: '🔌', zh: '切换外部模型调度总开关', en: 'Toggle Master Dispatch Switch', kw: 'master switch pause 总开关 暂停', run: () => document.querySelector('#btn-orch-master-toggle')?.click() },

      // 3. 系统与体验
      { id: 'sys-theme', group: en ? 'System' : '系统与体验', icon: '🌗', zh: '切换 深空暗色 / 护眼冰原浅色 主题', en: 'Toggle Dark / Glacier Ice Light Theme', kw: 'theme dark light 主题 浅色 深色 冰原', run: () => document.querySelector('#btn-toggle-theme')?.click() },
      { id: 'sys-lang', group: en ? 'System' : '系统与体验', icon: '🌐', zh: '切换 中文 / English 界面语言', en: 'Switch Chinese / English Language', kw: 'lang language i18n 语言 英文 中文', run: () => document.querySelector('#btn-toggle-lang')?.click() },
      { id: 'sys-wizard', group: en ? 'System' : '系统与体验', icon: '🧭', zh: '打开 30 秒首次上手向导', en: 'Open 30s Onboarding Wizard', kw: 'wizard onboarding setup 向导 新手 引导', run: () => window.HaGemiOnboarding?.open(true) },
      { id: 'sys-guide', group: en ? 'System' : '系统与体验', icon: '📖', zh: '打开新手教程与进阶帮助抽屉', en: 'Open Help & Guide Drawer', kw: 'help guide tutorial 教程 帮助', run: () => document.querySelector('#btn-guide-drawer')?.click() }
    ];
  }

  function loadRecent() {
    try {
      const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
      return Array.isArray(parsed) ? parsed.filter(x => typeof x === 'string') : [];
    } catch { return []; }
  }
  function pushRecent(id) {
    try {
      const next = [id, ...loadRecent().filter(x => x !== id)].slice(0, 3);
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {}
  }

  function updateChrome() {
    const mask = document.getElementById('hg-cmdk-mask');
    if (!mask) return;
    const en = isEn();
    const inp = mask.querySelector('#hg-cmdk-inp');
    if (inp) {
      inp.placeholder = en ? 'Type a command, view, or tier…' : '输入命令、页面名称或协作档位（如 聊天室 / 3档 / 浅色）…';
      inp.setAttribute('aria-label', en ? 'Search commands' : '搜索命令');
    }
    const box = mask.querySelector('.hg-cmdk-box');
    if (box) box.setAttribute('aria-label', en ? 'Global command palette' : '全局命令面板');
    const footSpans = mask.querySelectorAll('.hg-cmdk-foot span');
    if (footSpans[0]) footSpans[0].textContent = en ? '↑↓ Select · Enter Run · Esc Close' : '↑↓ 选择 · Enter 执行 · Esc 关闭';
  }

  function ensureDom() {
    let mask = document.getElementById('hg-cmdk-mask');
    if (mask) return mask;
    mask = document.createElement('div');
    mask.id = 'hg-cmdk-mask';
    mask.className = 'hg-cmdk-mask';
    mask.innerHTML = `
      <div class="hg-cmdk-box" role="dialog" aria-modal="true" aria-label="全局命令面板">
        <div class="hg-cmdk-top">
          <span class="hg-cmdk-ico" aria-hidden="true">⌘</span>
          <input id="hg-cmdk-inp" class="hg-cmdk-inp" type="text" autocomplete="off" role="combobox" aria-expanded="true" aria-controls="hg-cmdk-list" aria-autocomplete="list" />
          <kbd class="hg-cmdk-kbd">ESC</kbd>
        </div>
        <div id="hg-cmdk-list" class="hg-cmdk-list" role="listbox"></div>
        <div class="hg-cmdk-foot">
          <span>↑↓ 选择 · Enter 执行 · Esc 关闭</span>
          <span>Ctrl/⌘ + K</span>
        </div>
      </div>`;
    document.body.appendChild(mask);

    mask.addEventListener('click', (e) => { if (e.target === mask) closePalette(true); });
    const inp = mask.querySelector('#hg-cmdk-inp');
    inp.addEventListener('input', (e) => {
      activeIdx = 0;
      renderList(e.target.value);
    });
    const listEl = mask.querySelector('#hg-cmdk-list');
    listEl.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('.hg-cmdk-item') : null;
      if (btn) runItem(Number(btn.dataset.idx));
    });
    listEl.addEventListener('mouseover', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('.hg-cmdk-item') : null;
      if (btn) setActive(Number(btn.dataset.idx));
    });
    return mask;
  }

  function setActive(idx) {
    if (!filtered.length) { activeIdx = 0; return; }
    activeIdx = ((idx % filtered.length) + filtered.length) % filtered.length;
    const listEl = document.getElementById('hg-cmdk-list');
    if (!listEl) return;
    listEl.querySelectorAll('.hg-cmdk-item').forEach((el, i) => {
      const on = i === activeIdx;
      el.classList.toggle('active', on);
      el.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const cur = listEl.querySelector('.hg-cmdk-item.active');
    if (cur) cur.scrollIntoView({ block: 'nearest' });
    const inp = document.getElementById('hg-cmdk-inp');
    if (inp && cur) inp.setAttribute('aria-activedescendant', cur.id);
  }

  function renderList(query = '') {
    const en = isEn();
    const q = String(query || '').trim().toLowerCase();
    const all = getCommands();
    const recent = loadRecent();

    filtered = all.filter(c => {
      if (!q) return true;
      const hay = `${c.zh} ${c.en} ${c.kw} ${c.group}`.toLowerCase();
      const haySq = hay.replace(/\s+/g, '');
      return q.split(/\s+/).every(tok => hay.includes(tok) || haySq.includes(tok.replace(/\s+/g, '')));
    });

    if (!q && recent.length) {
      filtered.sort((a, b) => {
        const ra = recent.indexOf(a.id);
        const rb = recent.indexOf(b.id);
        if (ra === -1 && rb === -1) return 0;
        if (ra === -1) return 1;
        if (rb === -1) return -1;
        return ra - rb;
      });
    }

    const listEl = document.getElementById('hg-cmdk-list');
    if (!listEl) return;
    if (!filtered.length) {
      listEl.innerHTML = `<div class="hg-cmdk-empty">${en ? 'No matching commands' : '未找到匹配命令'}</div>`;
      const inp = document.getElementById('hg-cmdk-inp');
      if (inp) inp.removeAttribute('aria-activedescendant');
      return;
    }
    if (activeIdx >= filtered.length || activeIdx < 0) activeIdx = 0;

    listEl.innerHTML = filtered.map((c, idx) => `
      <button type="button" role="option" id="hg-cmdk-opt-${idx}" aria-selected="${idx === activeIdx ? 'true' : 'false'}" class="hg-cmdk-item ${idx === activeIdx ? 'active' : ''}" data-idx="${idx}">
        <span class="hg-cmdk-item-ico" aria-hidden="true">${c.icon}</span>
        <span class="hg-cmdk-item-title">${en ? c.en : c.zh}</span>
        <span class="hg-cmdk-item-grp">${c.group}</span>
      </button>`).join('');
    setActive(activeIdx);
  }

  function runItem(idx) {
    const item = filtered[idx];
    if (!item) return;
    pushRecent(item.id);
    closePalette(false);
    try { item.run(); } catch (e) { notify(e && e.message ? e.message : String(e), 'err'); }
  }

  function openPalette() {
    const mask = ensureDom();
    lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    updateChrome();
    const inp = mask.querySelector('#hg-cmdk-inp');
    inp.value = '';
    activeIdx = 0;
    open = true;
    mask.classList.add('open');
    renderList('');
    setTimeout(() => inp.focus(), 10);
  }

  function closePalette(restoreFocus = true) {
    const mask = document.getElementById('hg-cmdk-mask');
    if (mask) mask.classList.remove('open');
    open = false;
    if (restoreFocus && lastFocus && document.contains(lastFocus)) {
      try { lastFocus.focus(); } catch {}
    }
    lastFocus = null;
  }

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      open ? closePalette(true) : openPalette();
      return;
    }
    if (!open) return;
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); closePalette(true); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive(activeIdx + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(activeIdx - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); runItem(activeIdx); }
    else if (e.key === 'Tab') {
      e.preventDefault();
      const mask = document.getElementById('hg-cmdk-mask');
      if (!mask) return;
      const focusables = [...mask.querySelectorAll('input, button')].filter(el => !el.disabled && el.offsetParent !== null);
      if (!focusables.length) return;
      const cur = focusables.indexOf(document.activeElement);
      const next = (cur + (e.shiftKey ? -1 : 1) + focusables.length) % focusables.length;
      focusables[next].focus();
    }
  });

  const bindTop = (el) => { if (el) el.addEventListener('click', openPalette); };
  bindTop(document.getElementById('btn-top-cmdk'));
  bindTop(document.getElementById('btn-open-cmdk'));

  try {
    window.HagemiApp?.on?.('lang:changed', () => {
      updateChrome();
      if (open) {
        const inp = document.getElementById('hg-cmdk-inp');
        renderList(inp ? inp.value : '');
      }
    });
  } catch {}

  window.HaGemiCmdK = {
    open: openPalette,
    close: () => closePalette(true),
    toggle: () => (open ? closePalette(true) : openPalette()),
    isOpen: () => open
  };
})();
