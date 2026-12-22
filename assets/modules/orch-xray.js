// assets/modules/orch-xray.js — Extracted from models-ledger.js: Session Token X-Ray panel (lazy-loaded)
(function () {
  let loadedSessions = false;
  function fmtBytes(b) {
    const n = Number(b) || 0;
    return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
  }
  function tr(zh, en) {
    return (typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en') ? en : zh;
  }
  async function loadXraySessions() {
    const sel = document.getElementById('orch-xray-session');
    if (!sel) return;
    try {
      const r = await API.j('/api/orch/xray/sessions?limit=12');
      const list = Array.isArray(r?.sessions) ? r.sessions : [];
      if (!list.length) { sel.innerHTML = `<option value="">${tr('未找到本地会话日志', 'No local session logs found')}</option>`; return; }
      sel.innerHTML = list.map(s => {
        const label = s.title ? `${s.title} (${s.id.slice(0, 6)})` : s.id.slice(0, 8);
        return `<option value="${esc(s.id)}" title="${esc(s.id)}">${esc(label)} · ${fmtBytes(s.size)} · ${new Date(s.mtimeMs).toLocaleString()}</option>`;
      }).join('');
      loadedSessions = true;
    } catch (e) {
      sel.innerHTML = `<option value="">${tr('加载失败：', 'Load failed: ')}${esc(e?.message || e)}</option>`;
    }
  }
  async function runXray() {
    const sel = document.getElementById('orch-xray-session');
    const body = document.getElementById('orch-xray-body');
    if (!sel || !body) return;
    const id = sel.value;
    if (!id) return;
    body.innerHTML = `<span class="dim">${tr('正在流式扫描会话日志…', 'Streaming transcript log…')}</span>`;
    try {
      const d = await API.j('/api/orch/xray?sessionId=' + encodeURIComponent(id));
      const bd = d.breakdown || {};
      const bar = `<div style="display:flex;height:12px;border-radius:6px;overflow:hidden;border:1px solid var(--border);margin:6px 0 10px">
        <div title="${tr('钩子注入', 'Hook inject')} ${bd.hookPct || 0}%" style="width:${bd.hookPct || 0}%;background:#818cf8"></div>
        <div title="${tr('重复读文件', 'Dup reads')} ${bd.dupReadPct || 0}%" style="width:${bd.dupReadPct || 0}%;background:#f59e0b"></div>
        <div title="${tr('超大回包', 'Oversized')} ${bd.oversizedPct || 0}%" style="width:${bd.oversizedPct || 0}%;background:#ef4444"></div>
        <div title="${tr('正常对话', 'Dialog')} ${bd.dialogPct || 0}%" style="width:${bd.dialogPct || 0}%;background:#10b981"></div>
      </div>
      <div class="dim" style="display:flex;gap:12px;flex-wrap:wrap;font-size:11px;margin-bottom:10px">
        <span><b style="color:#818cf8">■</b> ${tr('钩子注入', 'Hooks')} ${bd.hookPct || 0}%</span>
        <span><b style="color:#f59e0b">■</b> ${tr('重复读', 'Dup reads')} ${bd.dupReadPct || 0}%</span>
        <span><b style="color:#ef4444">■</b> ${tr('大回包', 'Oversized')} ${bd.oversizedPct || 0}%</span>
        <span><b style="color:#10b981">■</b> ${tr('正常对话', 'Dialog')} ${bd.dialogPct || 0}%</span>
        <span>· ${d.lines || 0} ${tr('行', 'lines')} · ${d.cached ? tr('命中缓存', 'cached') : tr('实时扫描', 'live scan')}</span>
      </div>`;
      const hooks = (d.hookSources || []).length
        ? `<table style="width:100%;border-collapse:collapse;font-size:11.5px;margin-bottom:10px">
            <thead><tr style="border-bottom:1px solid var(--border);color:var(--dim);text-align:left"><th style="padding:4px 6px">${tr('注入来源', 'Source')}</th><th style="padding:4px 6px">${tr('次数', 'Hits')}</th><th style="padding:4px 6px">${tr('体积', 'Size')}</th><th style="padding:4px 6px">${tr('估算 Token', 'Est. Tokens')}</th></tr></thead>
            <tbody>${d.hookSources.map(h => `<tr style="border-bottom:1px solid var(--border)"><td style="padding:4px 6px;font-family:var(--mono)">${esc(h.source)}</td><td style="padding:4px 6px">${h.count}</td><td style="padding:4px 6px">${fmtBytes(h.bytes ?? h.chars)}</td><td style="padding:4px 6px">${Number(h.estTokens || 0).toLocaleString()}</td></tr>`).join('')}</tbody>
          </table>`
        : `<div class="dim" style="margin-bottom:8px">${tr('未检测到钩子系统注入。', 'No hook injections detected.')}</div>`;
      const tips = (d.suggestions || []).map(t => `<div style="padding:6px 10px;border-left:3px solid var(--indigo,#818cf8);background:var(--input-bg);border-radius:4px;margin-top:6px">${esc(t)}</div>`).join('');
      const meta = `<div class="dim" style="font-size:11px;margin-bottom:6px">${tr('重复读：', 'Dup reads: ')}${d.dupReads?.extraReads || 0} (${d.dupReads?.uniqueDupFiles || 0} ${tr('文件，', 'files, ')}${esc(d.dupReads?.note || 'lower-bound')}) · >8KB: ${d.oversized?.count || 0} · ${tr('缓存断崖：', 'Cache drops: ')}${(d.cacheDrops || []).length}</div>`;
      body.innerHTML = bar + meta + hooks + tips;
    } catch (e) {
      body.innerHTML = `<span style="color:var(--err,#f87171)">${tr('体检失败：', 'Analysis failed: ')}${esc(e?.message || e)}</span>`;
    }
  }
  const initXray = () => {
    const p = document.getElementById('orch-xray-panel');
    if (p) p.addEventListener('toggle', () => { if (p.open && !loadedSessions) loadXraySessions(); });
    document.getElementById('btn-orch-xray-run')?.addEventListener('click', runXray);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initXray); else initXray();
})();
