// assets/modules/lens.js — 哈基米控制台「网页副脑 (Azure Lens)」精简面板
// 复用 A16Nights/antigravity-azure-lens (MIT) 核心后端引擎：多账号 Profile 管理 + 异步调研试跑 + 后台任务监控
(() => {
  const panel = document.getElementById('lens-web-brain-panel');
  if (!panel) return;

  const $id = (id) => document.getElementById(id);
  const escHtml = (s) => (typeof esc === 'function' ? esc(s) : String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
  const say = (msg, kind = 'ok') => { if (typeof toast === 'function') toast(msg, kind); };
  const en = () => (typeof isEnLocale === 'function' ? isEnLocale() : false);

  let _state = null;
  let _pollTimer = 0;

  async function api(path, opts) {
    if (typeof API !== 'undefined' && typeof API.j === 'function') return API.j(path, opts);
    const r = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...(opts || {}) });
    const data = await r.json();
    if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
    return data;
  }

  function renderAccounts(accounts = []) {
    const box = $id('lens-accounts-list');
    if (!box) return;
    if (!accounts.length) {
      box.innerHTML = `<div class="dim" style="font-size:12px">${en() ? 'No Gemini web accounts yet. Click "+ Add Account" to create an isolated browser profile.' : '暂无 Gemini 网页账号槽位，点击「+ 新增槽位」即可创建独立浏览器 Profile。'}</div>`;
      return;
    }
    box.innerHTML = accounts.map((a) => {
      const active = a.isActive;
      const alive = a.browserRunning;
      const title = a.detectedName || a.email || a.label || a.id;
      const sub = [a.email && a.email !== title ? a.email : '', `port:${a.port || '-'}`, a.tier || ''].filter(Boolean).join(' · ');
      return `
        <div style="padding:8px 10px;border:1px solid ${active ? 'var(--accent,#6366f1)' : 'var(--border)'};border-radius:8px;background:var(--glass-card);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <div style="min-width:160px">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              <b style="font-size:12.5px">${escHtml(title)}</b>
              ${active ? `<span class="tag ok" style="font-size:10.5px">${en() ? 'Active' : '当前默认'}</span>` : ''}
              <span class="tag ${alive ? 'ice' : ''}" style="font-size:10.5px">${alive ? (en() ? 'Browser Online' : '浏览器在线') : (en() ? 'Idle' : '待机')}</span>
            </div>
            <div class="dim" style="font-size:11px;font-family:var(--mono)">${escHtml(sub || a.id)}</div>
          </div>
          <div style="display:flex;gap:5px;flex-wrap:wrap">
            ${active ? '' : `<button type="button" class="btn ghost" style="padding:2px 8px;font-size:11px" data-lens-switch="${escHtml(a.id)}">${en() ? 'Use' : '设为默认'}</button>`}
            <button type="button" class="btn ghost" style="padding:2px 8px;font-size:11px" data-lens-login="${escHtml(a.id)}">${en() ? 'Open Login' : '打开登录窗'}</button>
            <button type="button" class="btn ghost" style="padding:2px 8px;font-size:11px" data-lens-inspect="${escHtml(a.id)}">${en() ? 'Inspect' : '探测状态'}</button>
            ${alive ? `<button type="button" class="btn ghost" style="padding:2px 8px;font-size:11px" data-lens-stop="${escHtml(a.id)}">${en() ? 'Stop' : '关闭浏览器'}</button>` : ''}
          </div>
        </div>`;
    }).join('');
  }

  function renderRuns(activeRuns = [], history = []) {
    const box = $id('lens-runs-list');
    if (!box) return;
    const rows = [];
    for (const r of activeRuns) {
      rows.push(`
        <div style="padding:7px 9px;border:1px solid var(--accent,#6366f1);border-radius:8px;background:var(--glass-card);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <div style="font-size:12px">
            <span class="tag ice">RUNNING</span>
            <b>${escHtml(r.runId)}</b>
            <span class="dim">${escHtml(r.mode || 'default')} · ${escHtml(r.promptPreview || '')}</span>
          </div>
          <button type="button" class="btn ghost" style="padding:2px 8px;font-size:11px;color:var(--err,#f87171)" data-lens-cancel="${escHtml(r.runId)}">${en() ? 'Cancel' : '中止'}</button>
        </div>`);
    }
    for (const h of history.slice(0, 8)) {
      const ok = h.status === 'done' || h.ok === true;
      rows.push(`
        <div style="padding:7px 9px;border:1px solid var(--border);border-radius:8px;background:var(--glass-card);display:flex;flex-direction:column;gap:4px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">
            <div style="font-size:11.5px;display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              <span class="tag ${ok ? 'ok' : 'warn'}">${escHtml(h.status || (ok ? 'done' : 'error'))}</span>
              <span class="dim" style="font-family:var(--mono)">${escHtml(h.runId || '')}</span>
              <span class="dim">${escHtml(h.mode || 'default')}</span>
            </div>
            <button type="button" class="btn ghost" style="padding:1px 7px;font-size:11px" data-lens-view="${escHtml(h.runId || '')}">${en() ? 'View' : '查看全文'}</button>
          </div>
          <div class="muted" style="font-size:11.5px">${escHtml(h.answerPreview || h.promptPreview || h.error || '')}</div>
        </div>`);
    }
    box.innerHTML = rows.length
      ? rows.join('')
      : `<div class="dim" style="font-size:11.5px">${en() ? 'No background runs yet.' : '暂无网页副脑任务记录。'}</div>`;
  }

  async function refreshState() {
    try {
      const st = await api('/api/lens/state');
      _state = st;
      const badge = $id('lens-panel-badge');
      if (badge) {
        const cnt = (st.accounts || []).length;
        const activeCnt = (st.activeRuns || []).length;
        badge.textContent = activeCnt
          ? (en() ? `${cnt} acct · ${activeCnt} running` : `${cnt} 槽位 · ${activeCnt} 运行中`)
          : (en() ? `${cnt} accounts` : `${cnt} 个槽位`);
      }
      renderAccounts(st.accounts || []);
      renderRuns(st.activeRuns || [], st.history || []);
      if ((st.activeRuns || []).length > 0 && panel.open) {
        if (!_pollTimer) _pollTimer = setTimeout(() => { _pollTimer = 0; if (panel.open && !document.hidden) refreshState(); }, 3500);
      }
    } catch (e) {
      const box = $id('lens-accounts-list');
      if (box) box.innerHTML = `<div class="dim" style="font-size:12px">${escHtml(e.message || String(e))}</div>`;
    }
  }

  panel.addEventListener('toggle', () => {
    if (panel.open) refreshState();
    else if (_pollTimer) { clearTimeout(_pollTimer); _pollTimer = 0; }
  });

  panel.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    try {
      if (t.id === 'btn-lens-refresh') {
        await refreshState();
        say(en() ? 'Refreshed Web Brain state' : '已刷新网页副脑状态');
        return;
      }
      if (t.id === 'btn-lens-add-account') {
        const label = ($id('lens-new-label')?.value || '').trim();
        await api('/api/lens/accounts/add', { method: 'POST', body: JSON.stringify({ label, openLogin: true }) });
        if ($id('lens-new-label')) $id('lens-new-label').value = '';
        say(en() ? 'Account slot added & login window opened' : '已新增槽位并打开登录窗，请在真实浏览器完成登录');
        await refreshState();
        return;
      }
      if (t.id === 'btn-lens-ask') {
        const prompt = ($id('lens-ask-prompt')?.value || '').trim();
        if (!prompt) { say(en() ? 'Please enter a prompt' : '请输入要派发的问题或调研指令', 'err'); return; }
        const mode = $id('lens-ask-mode')?.value || 'default';
        const filesRaw = ($id('lens-ask-files')?.value || '').trim();
        const files = filesRaw ? filesRaw.split(/\r?\n|,/).map(x => x.trim()).filter(Boolean) : [];
        t.disabled = true;
        try {
          const r = await api('/api/lens/ask', { method: 'POST', body: JSON.stringify({ prompt, mode, files }) });
          if (r.ok) {
            say(en() ? `Dispatched in background (${r.runId})` : `已非阻塞派发到网页副脑（${r.runId}）`);
            if ($id('lens-ask-prompt')) $id('lens-ask-prompt').value = '';
            await refreshState();
          } else {
            say(r.error || '派发失败', 'err');
          }
        } finally { t.disabled = false; }
        return;
      }
      if (t.dataset.lensSwitch) {
        await api('/api/lens/accounts/switch', { method: 'POST', body: JSON.stringify({ account: t.dataset.lensSwitch }) });
        say(en() ? 'Switched active account' : '已切换默认网页账号');
        await refreshState();
        return;
      }
      if (t.dataset.lensLogin) {
        await api('/api/lens/accounts/login', { method: 'POST', body: JSON.stringify({ account: t.dataset.lensLogin }) });
        say(en() ? 'Opened real browser login window' : '已打开真实浏览器登录窗，请手动完成登录/验证');
        await refreshState();
        return;
      }
      if (t.dataset.lensInspect) {
        t.disabled = true;
        try {
          const info = await api('/api/lens/accounts/inspect', { method: 'POST', body: JSON.stringify({ account: t.dataset.lensInspect, autoLaunch: true }) });
          say(info.loggedIn ? (en() ? `Logged in: ${info.email || info.detectedName || 'OK'}` : `登录正常：${info.email || info.detectedName || 'OK'}`) : (en() ? 'Not logged in yet' : '尚未登录，请点「打开登录窗」'));
          await refreshState();
        } finally { t.disabled = false; }
        return;
      }
      if (t.dataset.lensStop) {
        await api('/api/lens/accounts/stop', { method: 'POST', body: JSON.stringify({ account: t.dataset.lensStop }) });
        say(en() ? 'Stopped browser process (profile kept)' : '已关闭托管浏览器进程（登录态已保留）');
        await refreshState();
        return;
      }
      if (t.dataset.lensCancel) {
        await api('/api/lens/cancel', { method: 'POST', body: JSON.stringify({ runId: t.dataset.lensCancel }) });
        say(en() ? 'Cancelled background run' : '已中止后台任务');
        await refreshState();
        return;
      }
      if (t.dataset.lensView) {
        const res = await api(`/api/lens/runs?runId=${encodeURIComponent(t.dataset.lensView)}`);
        const out = $id('lens-run-detail');
        if (out) {
          out.style.display = 'block';
          out.textContent = res?.record?.answer || JSON.stringify(res?.record || res, null, 2);
        }
      }
    } catch (err) {
      say(err?.message || String(err), 'err');
    }
  });
})();
