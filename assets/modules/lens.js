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
      const displayName = a.accountDisplayName || a.detectedName || a.detectedEmail || a.email || a.label || a.id;
      const email = a.detectedEmail || a.email || '';
      const tier = a.accountTier || a.tier || '';
      const st = a.lastStatus || '';
      const loginBadge = st === 'ready'
        ? `<span class="tag ok" style="font-size:10.5px">${en() ? 'Logged in' : '已登录'}${tier ? ` · ${escHtml(tier)}` : ''}</span>`
        : (st === 'login_required'
          ? `<span class="tag warn" style="font-size:10.5px">${en() ? 'Login needed' : '未登录'}</span>`
          : (st === 'challenge_required'
            ? `<span class="tag warn" style="font-size:10.5px">${en() ? 'Verify needed' : '需验证'}</span>`
            : ''));
      const sub = [email && email !== displayName ? email : '', a.detectedModel || '', `port:${a.port || '-'}`].filter(Boolean).join(' · ');
      return `
        <div style="padding:8px 10px;border:1px solid ${active ? 'var(--accent,#6366f1)' : 'var(--border)'};border-radius:8px;background:var(--glass-card);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <div style="min-width:160px">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              <b style="font-size:12.5px">${escHtml(displayName)}</b>
              ${active ? `<span class="tag ok" style="font-size:10.5px">${en() ? 'Active' : '当前默认'}</span>` : ''}
              ${loginBadge}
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
          const isReady = Boolean(info.loggedIn || (info.status === 'ready' && info.hasLoggedInIdentity !== false));
          const who = info.accountDisplayName || info.detectedEmail || info.label || 'OK';
          const tier = info.accountTier ? ` (${info.accountTier})` : '';
          const model = info.detectedModel ? ` · ${info.detectedModel}` : '';
          if (isReady) {
            say(en() ? `Logged in: ${who}${tier}${model}` : `登录正常：${who}${tier}${model}`);
          } else if (info.status === 'challenge_required') {
            say(en() ? 'Security challenge detected — please complete it in the browser window' : '检测到安全/人机验证，请在已打开的浏览器窗口中手动完成', 'err');
          } else if (info.status === 'loading') {
            say(en() ? 'Gemini page is still loading — retry Inspect in a moment' : 'Gemini 页面仍在加载中，请稍等 2 秒再点一次「探测状态」');
          } else {
            say(en() ? `Not logged in (${info.status || 'unknown'})` : `尚未登录（状态：${info.status || 'unknown'}），请点「打开登录窗」`, 'err');
          }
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

  // ===== 全局跨模块桥接器 window.HaGemiLens（供执行控制台 / 提示词优化 / Skills 市场 / 聊天室复用） =====
  function openResultModal(title, initialText = '', runId = '') {
    const old = document.getElementById('lens-shared-modal');
    if (old) old.remove();
    const modal = document.createElement('div');
    modal.id = 'lens-shared-modal';
    modal.style.cssText = 'position:fixed;inset:0;z-index:1650;background:rgba(6,10,18,.68);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px';
    modal.innerHTML = `
      <div style="width:min(92vw,980px);max-height:88vh;background:var(--glass-hi,#111827);border:1px solid var(--border,#26303f);border-radius:14px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 64px rgba(0,0,0,.55)">
        <div style="padding:11px 16px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span class="tag ice">👁 Azure Lens</span>
          <b id="lens-sm-title" style="font-size:13.5px;flex:1;min-width:160px">${escHtml(title || '网页副脑输出')}</b>
          <span id="lens-sm-status" class="dim" style="font-size:11.5px">${runId ? `runId: ${escHtml(runId)}` : ''}</span>
          <button type="button" class="btn ghost" id="lens-sm-cancel" style="padding:2px 8px;font-size:11px;display:${runId ? 'inline-flex' : 'none'};color:var(--err,#f87171)">⏹ 中止</button>
          <button type="button" class="btn ghost" id="lens-sm-copy" style="padding:2px 8px;font-size:11px">📋 复制</button>
          <button type="button" class="btn ghost" id="lens-sm-close" style="padding:2px 8px;font-size:12px">✕</button>
        </div>
        <pre id="lens-sm-body" style="flex:1;overflow:auto;margin:0;padding:14px 16px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:12.5px;line-height:1.6">${escHtml(initialText)}</pre>
      </div>`;
    document.body.appendChild(modal);
    const close = () => modal.remove();
    modal.addEventListener('click', (ev) => { if (ev.target === modal) close(); });
    document.getElementById('lens-sm-close')?.addEventListener('click', close);
    document.getElementById('lens-sm-copy')?.addEventListener('click', async () => {
      const txt = document.getElementById('lens-sm-body')?.textContent || '';
      try { await navigator.clipboard.writeText(txt); say(en() ? 'Copied' : '已复制到剪贴板'); } catch {}
    });
    if (runId) {
      document.getElementById('lens-sm-cancel')?.addEventListener('click', async () => {
        try { await api('/api/lens/cancel', { method: 'POST', body: JSON.stringify({ runId }) }); say(en() ? 'Cancelled' : '已中止任务'); } catch {}
      });
    }
    return {
      setStatus: (s) => { const el = document.getElementById('lens-sm-status'); if (el) el.textContent = s; },
      setBody: (s) => { const el = document.getElementById('lens-sm-body'); if (el) el.textContent = s; },
      hideCancel: () => { const el = document.getElementById('lens-sm-cancel'); if (el) el.style.display = 'none'; },
    };
  }

  async function askAndShow({ prompt, mode = 'default', files = [], title = '网页副脑分析', targetPreEl = null, showModal = true } = {}) {
    if (!String(prompt || '').trim()) {
      say(en() ? 'Prompt cannot be empty' : '内容为空，请先填写任务或提示词', 'err');
      return null;
    }
    const started = await api('/api/lens/ask', { method: 'POST', body: JSON.stringify({ prompt, mode, files }) });
    if (!started?.ok || !started.runId) {
      const errMsg = started?.error || (en() ? 'Failed to dispatch to Web Brain' : '网页副脑派发失败，请先在「模型与协作 → 👁 网页副脑」完成登录');
      say(errMsg, 'err');
      if (targetPreEl) targetPreEl.textContent = '// ' + errMsg;
      return started;
    }
    const runId = started.runId;
    const waitHint = en()
      ? `Dispatched to Gemini Web (${runId}), awaiting response...`
      : `已派发到网页副脑（${runId}，免 API Key），正在等待 Gemini 网页端返回…`;
    if (targetPreEl) targetPreEl.textContent = waitHint;
    const modalCtrl = showModal ? openResultModal(title, waitHint, runId) : null;

    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2500));
      try {
        const res = await api(`/api/lens/runs?runId=${encodeURIComponent(runId)}`);
        const rec = res?.record;
        if (!rec) continue;
        if (rec.status && rec.status !== 'running') {
          const text = rec.answer || rec.error || JSON.stringify(rec, null, 2);
          if (targetPreEl) targetPreEl.textContent = text;
          if (modalCtrl) {
            modalCtrl.setStatus(`${rec.status} · ${runId}`);
            modalCtrl.setBody(text);
            modalCtrl.hideCancel();
          }
          if (rec.ok || rec.status === 'done') say(en() ? 'Web Brain completed' : '网页副脑已完成返回');
          return rec;
        }
      } catch { /* 继续轮询 */ }
    }
    const timeoutTxt = en()
      ? `Still running in background (${runId}). Check Models -> Web Brain panel later.`
      : `任务仍在后台运行（${runId}），可稍后在「模型与协作 → 👁 网页副脑」面板查看完整结果。`;
    if (targetPreEl) targetPreEl.textContent = timeoutTxt;
    if (modalCtrl) modalCtrl.setStatus('后台运行中…');
    return { ok: true, pending: true, runId };
  }

  window.HaGemiLens = { askAndShow, openResultModal, refreshState };

  // 全局委托绑定跨模块 3 个入口按钮（执行控制台 / 提示词优化 / Skills 市场详情弹窗）
  document.addEventListener('click', async (ev) => {
    const btn = ev.target && ev.target.closest ? ev.target.closest('#btn-flow-lens-consult, #btn-po-lens-play, #sm-btn-lens-read') : null;
    if (!btn) return;
    btn.disabled = true;
    try {
      if (btn.id === 'btn-flow-lens-consult') {
        const task = ($id('flow-task')?.value || '').trim();
        const cwd = ($id('flow-cwd')?.value || '').trim();
        if (!task) { say(en() ? 'Please enter a task first' : '请先在任务输入框填写要会诊的任务', 'err'); return; }
        const prompt = `请以资深架构师身份对以下开发任务做只读方案会诊（给出拆解步骤、关键风险点与验收建议）：\n工作区：${cwd || '(当前项目)'}\n任务描述：\n${task}`;
        await askAndShow({ prompt, mode: 'default', title: '执行控制台 · 网页副脑方案会诊', targetPreEl: $id('flow-dispatch-out'), showModal: true });
      } else if (btn.id === 'btn-po-lens-play') {
        const opt = ($id('po-output')?.value || '').trim();
        const raw = ($id('po-raw-input')?.value || '').trim();
        const testInput = ($id('po-test-input')?.value || '').trim();
        const promptBody = opt || raw;
        if (!promptBody) { say(en() ? 'Please enter a prompt first' : '请先填写原始或优化后的提示词', 'err'); return; }
        const finalPrompt = testInput ? `${promptBody}\n\n---\n测试输入：\n${testInput}` : promptBody;
        await askAndShow({ prompt: finalPrompt, mode: 'default', title: '提示词工坊 · 网页副脑免费试跑', targetPreEl: $id('po-play-opt'), showModal: false });
      } else if (btn.id === 'sm-btn-lens-read') {
        const name = ($id('sm-name')?.textContent || 'Skill').trim();
        const src = ($id('sm-source')?.textContent || '').trim();
        const mdRaw = ($id('sm-md-raw')?.textContent || '').trim();
        const readmeTxt = ($id('sm-readme-view')?.textContent || '').trim();
        const enDesc = ($id('sm-desc-en')?.textContent || '').trim();
        const body = (mdRaw && !mdRaw.startsWith('//') ? mdRaw : (readmeTxt || enDesc)).slice(0, 6000);
        const prompt = `请对以下 AI Agent Skill 做简明中文精读：\n1. 核心能力与典型适用场景\n2. 使用前提与潜在安全/上下文成本风险\n3. 是否推荐安装及一句话评价\n\n名称：${name}\n来源：${src}\n内容：\n${body}`;
        await askAndShow({ prompt, mode: 'default', title: `Skills 精读 · ${name}`, showModal: true });
      }
    } finally {
      btn.disabled = false;
    }
  });
})();
