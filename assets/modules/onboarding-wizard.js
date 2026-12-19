/* assets/modules/onboarding-wizard.js — 3-Step First-Run Onboarding Wizard (Zero-Dependency) */
(function () {
  const DONE_KEY = 'hagemi_onboard_done_v1';
  let step = 1;
  let chosenTier = 'smart';
  let lastFocus = null;

  const isEn = () => (window.HagemiUtil ? window.HagemiUtil.isEn() : false);
  const notify = (m, k) => { if (window.HagemiUtil) window.HagemiUtil.toast(m, k || 'ok'); else if (typeof window.toast === 'function') window.toast(m, k || 'ok'); };

  const PRESETS = {
    deepseek: { id: 'deepseek', name: 'DeepSeek', protocol: 'openai', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    openrouter: { id: 'openrouter', name: 'OpenRouter', protocol: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'anthropic/claude-3.7-sonnet' },
    ollama: { id: 'ollama', name: 'Ollama Local', protocol: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5-coder:14b' }
  };

  function maskEl() { return document.getElementById('hg-onboard-mask'); }
  function isOpen() { return !!maskEl()?.classList.contains('open'); }

  function closeWizard(markDone = false) {
    if (markDone) {
      try { localStorage.setItem(DONE_KEY, '1'); } catch {}
    }
    maskEl()?.classList.remove('open');
    if (lastFocus && document.contains(lastFocus)) {
      try { lastFocus.focus(); } catch {}
    }
    lastFocus = null;
  }

  function makeProviderId(name, existingIds) {
    const slug = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    let id = slug || `custom-${Date.now().toString(36).slice(-5)}`;
    if (existingIds.has(id)) {
      id = `${id}-${Date.now().toString(36).slice(-4)}`;
      let n = 1;
      while (existingIds.has(id)) id = `${slug || 'custom'}-${Date.now().toString(36).slice(-4)}-${n++}`;
    }
    return id;
  }

  function renderBody() {
    const en = isEn();
    const title = document.getElementById('hg-ob-title');
    if (title) title.textContent = en ? '🐱 HaGemi Crew · 30s Quick Start' : '🐱 哈基米工程队 · 30 秒快速上手';
    const box = document.getElementById('hg-onboard-body');
    const dots = document.getElementById('hg-onboard-steps');
    if (!box || !dots) return;

    dots.innerHTML = [1, 2, 3].map(n =>
      `<span class="hg-ob-step ${n === step ? 'active' : (n < step ? 'done' : '')}">${n}. ${
        n === 1 ? (en ? 'Add Provider' : '接入渠道') :
        n === 2 ? (en ? 'Pick Tier' : '选省流档位') :
        (en ? 'Launch' : '立即体验')
      }</span>`
    ).join('');

    if (step === 1) {
      box.innerHTML = `
        <div class="hg-ob-desc">${en ? 'Connect one fast external provider so HaGemi workers can offload heavy coding & scans.' : '接入 1 个高性价比外接渠道，主脑就能把扫代码、改文件和跑测试外派省额度。'}</div>
        <div class="hg-ob-presets">
          <button type="button" class="btn ghost" data-pre="deepseek">DeepSeek</button>
          <button type="button" class="btn ghost" data-pre="openrouter">OpenRouter</button>
          <button type="button" class="btn ghost" data-pre="ollama">${en ? 'Local Ollama' : '本地 Ollama'}</button>
        </div>
        <div class="hg-ob-grid">
          <label><span>${en ? 'Provider Name' : '渠道名称'}</span><input id="ob-p-name" class="inp" value="DeepSeek" /></label>
          <label><span>${en ? 'Default Model' : '默认模型'}</span><input id="ob-p-model" class="inp" value="deepseek-chat" /></label>
          <label style="grid-column:1/-1"><span>Base URL</span><input id="ob-p-url" class="inp" value="https://api.deepseek.com/v1" /></label>
          <label style="grid-column:1/-1"><span>API Key (${en ? 'Optional for Ollama' : '本地 Ollama 可留空'})</span><input id="ob-p-key" class="inp" type="password" placeholder="sk-..." /></label>
        </div>
        <div class="hg-ob-foot">
          <button type="button" class="btn ghost" id="ob-skip">${en ? 'Skip for now' : '稍后配置，跳过'}</button>
          <button type="button" class="btn primary" id="ob-save-p">${en ? 'Save & Continue →' : '保存并下一步 →'}</button>
        </div>`;

      box.querySelectorAll('[data-pre]').forEach(btn => {
        btn.addEventListener('click', () => {
          const p = PRESETS[btn.dataset.pre];
          box.querySelector('#ob-p-name').value = p.name;
          box.querySelector('#ob-p-model').value = p.model;
          box.querySelector('#ob-p-url').value = p.baseUrl;
        });
      });
      box.querySelector('#ob-skip').addEventListener('click', () => { step = 2; renderBody(); });
      box.querySelector('#ob-save-p').addEventListener('click', async () => {
        const name = box.querySelector('#ob-p-name').value.trim();
        const baseUrl = box.querySelector('#ob-p-url').value.trim();
        const model = box.querySelector('#ob-p-model').value.trim();
        const apiKey = box.querySelector('#ob-p-key').value.trim();
        if (!name || !baseUrl) return notify(en ? 'Name and Base URL required' : '请填写渠道名称与 Base URL', 'err');
        if (!/^https?:\/\//i.test(baseUrl)) return notify(en ? 'Base URL must start with http:// or https://' : 'Base URL 需以 http:// 或 https:// 开头', 'err');
        try {
          let existingIds = new Set();
          try {
            const stRes = await fetch('/api/orch/state');
            if (stRes.ok) {
              const st = await stRes.json();
              existingIds = new Set((st?.config?.providers || []).map(p => String(p.id || '')));
            }
          } catch {}
          const id = makeProviderId(name, existingIds);
          const r = await fetch('/api/orch/provider', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id, name, protocol: 'openai', baseUrl, apiKey, defaultModel: model, models: model ? [model] : [], enabled: true })
          });
          let data = {};
          try { data = await r.json(); } catch {}
          if (!r.ok || data?.ok === false) return notify(en ? 'Failed to save provider' : '保存渠道失败，可先跳过', 'err');
          notify(en ? `Provider "${name}" saved` : `已保存外接渠道「${name}」`);
          try { if (typeof window.refreshModelsHub === 'function') window.refreshModelsHub(); } catch {}
        } catch {
          return notify(en ? 'Failed to save provider' : '保存渠道失败，可先跳过', 'err');
        }
        step = 2;
        renderBody();
      });
    } else if (step === 2) {
      const cards = [
        ['smart', '● 1 · 智能按需', 'Smart (Default)', '轻活主脑秒答，多文件/重构/排错自动外派', 'Light tasks answered by main brain; multi-file/refactor/debug tasks auto-delegated'],
        ['collab', '⚡ 2 · 强力协作', 'Strong Collab', '主脑定方案与抽查，编码与异构审计全外派', 'Main plans & spot-checks; coding and cross-audits delegated'],
        ['supreme', '🔥 3 · 极核零耗', 'Zero-Burn', '主脑只定案派单与终审，零手写+硬压缩回传', 'Main only plans/delegates/final-reviews; zero authorship + hard-capped returns']
      ];
      box.innerHTML = `
        <div class="hg-ob-desc">${en ? 'Pick your default collaboration intensity (switchable anytime via Ctrl+K).' : '选择默认协作省流档位（随时可按 Ctrl+K 一键切换）：'}</div>
        <div class="hg-ob-tiers">
          ${cards.map(([id, zh, enT, desc, enDesc]) => `
            <button type="button" class="hg-ob-tier ${chosenTier === id ? 'selected' : ''}" data-tier="${id}">
              <b>${en ? enT : zh}</b>
              <span>${en ? enDesc : desc}</span>
            </button>`).join('')}
        </div>
        <div class="hg-ob-foot">
          <button type="button" class="btn ghost" id="ob-prev">← ${en ? 'Back' : '上一步'}</button>
          <button type="button" class="btn primary" id="ob-save-tier">${en ? 'Apply & Continue →' : '应用并进入下一步 →'}</button>
        </div>`;

      box.querySelectorAll('[data-tier]').forEach(btn => {
        btn.addEventListener('click', () => { chosenTier = btn.dataset.tier; renderBody(); });
      });
      box.querySelector('#ob-prev').addEventListener('click', () => { step = 1; renderBody(); });
      box.querySelector('#ob-save-tier').addEventListener('click', async () => {
        try {
          const r = await fetch('/api/orch/reinforce', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: chosenTier, enabled: chosenTier !== 'off' })
          });
          let data = {};
          try { data = await r.json(); } catch {}
          if (!r.ok || data?.ok === false) throw new Error(data?.error || `HTTP ${r.status}`);
        } catch (e) {
          return notify((en ? 'Failed to apply tier: ' : '应用协作档位失败：') + (e && e.message ? e.message : ''), 'err');
        }
        const sel = document.querySelector('#sel-orch-reinforce-mode');
        if (sel) {
          sel.value = chosenTier;
          sel.dataset.mode = chosenTier;
        }
        step = 3;
        renderBody();
      });
    } else {
      box.innerHTML = `
        <div class="hg-ob-desc">${en ? 'You are all set! Pick a starting point, or press Ctrl+K anytime.' : '初始化完成！挑一个入口立刻开始，日常随时按 Ctrl+K 唤起全局命令面板：'}</div>
        <div class="hg-ob-tiers">
          <button type="button" class="hg-ob-tier" data-go="chatroom"><b>🐱 ${en ? 'Open HaGemi Chatroom' : '进哈基米聊天室'}</b><span>${en ? 'Start a multi-persona roundtable or lounge' : '一键开一场方案评审会或深夜茶话会'}</span></button>
          <button type="button" class="hg-ob-tier" data-go="cockpit"><b>🚀 ${en ? 'Open Execution Cockpit' : '去执行控制台派单'}</b><span>${en ? 'Dispatch your first external worker task' : '派发第一条外接模型执行任务'}</span></button>
          <button type="button" class="hg-ob-tier" data-go="cmdk"><b>⌘ ${en ? 'Try Ctrl+K Palette' : '试试 Ctrl+K 命令面板'}</b><span>${en ? 'Search all views, tiers & shortcuts' : '键盘直达全部模块与档位切换'}</span></button>
        </div>
        <div class="hg-ob-foot">
          <button type="button" class="btn primary" id="ob-done" style="margin-left:auto">${en ? 'Done' : '完成并关闭'}</button>
        </div>`;
      box.querySelectorAll('[data-go]').forEach(btn => {
        btn.addEventListener('click', () => {
          const target = btn.dataset.go;
          closeWizard(true);
          if (target === 'cmdk') window.HaGemiCmdK?.open();
          else if (typeof window.switchPerspective === 'function') window.switchPerspective(target);
        });
      });
      box.querySelector('#ob-done').addEventListener('click', () => closeWizard(true));
    }
  }

  function openWizard(force = false) {
    if (!force && localStorage.getItem(DONE_KEY) === '1') return;
    if (isOpen()) return;
    let mask = maskEl();
    if (!mask) {
      mask = document.createElement('div');
      mask.id = 'hg-onboard-mask';
      mask.className = 'hg-onboard-mask';
      mask.innerHTML = `
        <div class="hg-onboard-box" role="dialog" aria-modal="true" aria-labelledby="hg-ob-title">
          <div class="hg-ob-head">
            <b id="hg-ob-title">🐱 哈基米工程队 · 30 秒快速上手</b>
            <button type="button" class="btn ghost" id="ob-close-x" aria-label="Close" style="padding:2px 9px">✕</button>
          </div>
          <div id="hg-onboard-steps" class="hg-ob-steps"></div>
          <div id="hg-onboard-body"></div>
        </div>`;
      document.body.appendChild(mask);
      mask.addEventListener('click', (e) => { if (e.target === mask) closeWizard(true); });
      mask.querySelector('#ob-close-x').addEventListener('click', () => closeWizard(true));
    }
    lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    step = 1;
    renderBody();
    mask.classList.add('open');
    setTimeout(() => {
      const first = mask.querySelector('#ob-p-name') || mask.querySelector('button');
      if (first) { try { first.focus(); } catch {} }
    }, 10);
  }

  // 仅当首次使用且尚未配置任何外接渠道时自动弹出
  function maybeAutoOpen() {
    setTimeout(async () => {
      if (localStorage.getItem(DONE_KEY) === '1') return;
      if (isOpen()) return;
      try {
        const r = await fetch('/api/orch/state');
        if (!r.ok) return;
        const st = await r.json();
        const count = (st?.config?.providers || []).length;
        if (count === 0) openWizard(false);
      } catch {}
    }, 900);
  }

  document.addEventListener('keydown', (e) => {
    if (!isOpen()) return;
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeWizard(true);
      return;
    }
    if (e.key === 'Tab') {
      const mask = maskEl();
      if (!mask) return;
      const focusables = [...mask.querySelectorAll('input, button, select, textarea')]
        .filter(el => !el.disabled && el.offsetParent !== null);
      if (!focusables.length) return;
      const cur = focusables.indexOf(document.activeElement);
      if (cur === -1) {
        e.preventDefault();
        focusables[0].focus();
        return;
      }
      e.preventDefault();
      const next = (cur + (e.shiftKey ? -1 : 1) + focusables.length) % focusables.length;
      focusables[next].focus();
    }
  });

  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', maybeAutoOpen);
  else maybeAutoOpen();

  try {
    window.HagemiApp?.on?.('lang:changed', () => {
      if (isOpen()) renderBody();
    });
  } catch {}

  window.HaGemiOnboarding = { open: openWizard, close: closeWizard, isOpen };
})();
