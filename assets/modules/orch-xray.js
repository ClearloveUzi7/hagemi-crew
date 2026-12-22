// assets/modules/orch-xray.js — Session Token X-Ray panel (project-grouped, searchable, lazy-loaded)
(function () {
  let loadedOnce = false;
  let activeSessionId = '';
  let searchTimer = null;

  function fmtBytes(b) {
    const n = Number(b) || 0;
    return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
  }
  function tr(zh, en) {
    return (typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en') ? en : zh;
  }

  function renderGroups(groups, query) {
    const box = document.getElementById('orch-xray-groups');
    if (!box) return;
    if (!Array.isArray(groups) || !groups.length) {
      box.innerHTML = `<div class="dim" style="font-size:12px;padding:6px 8px">${query ? tr('未找到匹配的会话', 'No matching sessions found') : tr('未找到本地会话日志', 'No local session logs found')}</div>`;
      return;
    }
    const openAll = Boolean(query);
    box.innerHTML = groups.map((g, idx) => {
      const openAttr = (openAll || idx === 0) ? ' open' : '';
      const projLabel = g.project === '未归类' ? tr('未归类', 'Unassigned') : g.project;
      const rows = (g.sessions || []).map(s => {
        const isActive = s.id === activeSessionId;
        const titleTxt = s.title || s.id.slice(0, 8);
        const badges = `${s.archived ? `<span class="tag" style="font-size:9.5px;padding:0 4px">${tr('归档', 'Archived')}</span>` : ''}${s.isSubagent ? `<span class="tag ice" style="font-size:9.5px;padding:0 4px">${tr('子代理', 'Subagent')}</span>` : ''}`;
        return `<button type="button" class="btn ghost orch-xray-item" data-xray-id="${esc(s.id)}" title="${esc(s.id)}" style="width:100%;justify-content:space-between;align-items:center;gap:8px;padding:5px 8px;margin-top:3px;text-align:left;font-size:11.5px;${isActive ? 'border-color:var(--indigo,#818cf8);background:var(--brand-soft,rgba(129,140,248,.12))' : ''}">
          <span style="display:flex;align-items:center;gap:6px;min-width:0;flex:1">
            <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:${isActive ? '600' : '400'}">${esc(titleTxt)}</span>
            ${badges}
          </span>
          <span class="dim" style="font-family:var(--mono);font-size:10.5px;flex-shrink:0">${esc(s.id.slice(0, 6))} · ${fmtBytes(s.size)} · ${new Date(s.mtimeMs).toLocaleDateString()}</span>
        </button>`;
      }).join('');
      return `<details${openAttr} style="margin-bottom:4px">
        <summary style="cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:5px 8px;border-radius:6px;background:var(--input-bg);font-size:12px;font-weight:600">
          <span style="display:flex;align-items:center;gap:6px;min-width:0">
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">📁 ${esc(projLabel)}</span>
            <span class="tag" style="font-size:10px;padding:0 5px">${g.count}</span>
          </span>
          <span class="dim" style="font-weight:400;font-size:10.5px;flex-shrink:0">${fmtBytes(g.totalBytes)}</span>
        </summary>
        <div style="padding:2px 2px 4px 10px">${rows}</div>
      </details>`;
    }).join('');
    box.querySelectorAll('.orch-xray-item').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-xray-id') || '';
        if (!id) return;
        activeSessionId = id;
        box.querySelectorAll('.orch-xray-item').forEach(b => {
          const act = b.getAttribute('data-xray-id') === id;
          b.style.borderColor = act ? 'var(--indigo,#818cf8)' : '';
          b.style.background = act ? 'var(--brand-soft,rgba(129,140,248,.12))' : '';
        });
        runXray(id);
      });
    });
  }

  function groupClientSide(sessions) {
    const map = new Map();
    for (const s of sessions) {
      const proj = String(s?.project || '').trim() || '未归类';
      const cur = map.get(proj) || { project: proj, count: 0, totalBytes: 0, latestMtimeMs: 0, sessions: [] };
      cur.count++;
      cur.totalBytes += Number(s?.size) || 0;
      if ((Number(s?.mtimeMs) || 0) > cur.latestMtimeMs) cur.latestMtimeMs = Number(s.mtimeMs) || 0;
      cur.sessions.push(s);
      map.set(proj, cur);
    }
    return [...map.values()].sort((a, b) => b.latestMtimeMs - a.latestMtimeMs);
  }

  async function loadXraySessions() {
    const box = document.getElementById('orch-xray-groups');
    if (!box) return;
    const q = (document.getElementById('orch-xray-search')?.value || '').trim();
    const incSub = Boolean(document.getElementById('orch-xray-include-sub')?.checked);
    const params = new URLSearchParams({ limit: q ? '120' : '150' });
    if (q) params.set('q', q);
    if (incSub) params.set('includeSubagents', '1');
    try {
      const r = await API.j('/api/orch/xray/sessions?' + params.toString());
      let groups = Array.isArray(r?.groups) ? r.groups : [];
      if (!groups.length && Array.isArray(r?.sessions) && r.sessions.length) {
        const ql = q.toLowerCase();
        const filtered = ql
          ? r.sessions.filter(s => `${s?.id || ''}\n${s?.title || ''}\n${s?.project || ''}`.toLowerCase().includes(ql))
          : r.sessions;
        groups = groupClientSide(filtered);
      }
      renderGroups(groups, q);
      loadedOnce = true;
      const hint = document.getElementById('orch-xray-body');
      if (hint && !Array.isArray(r?.groups) && Array.isArray(r?.sessions) && r.sessions.length && !activeSessionId) {
        hint.innerHTML = `<span class="dim">${tr('后端仍是旧进程（未按项目分组），重启一次 Antigravity 即可启用项目分栏、改名标题与全量搜索。', 'Backend is still running the old process; restart Antigravity once to enable project grouping, renamed titles & full search.')}</span>`;
      }
    } catch (e) {
      box.innerHTML = `<div class="dim" style="font-size:12px;padding:6px 8px">${tr('加载失败：', 'Load failed: ')}${esc(e?.message || e)}</div>`;
    }
  }

  async function runXray(sessionId) {
    const body = document.getElementById('orch-xray-body');
    const id = String(sessionId || activeSessionId || '').trim();
    if (!body || !id) return;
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
    if (p) p.addEventListener('toggle', () => { if (p.open && !loadedOnce) loadXraySessions(); });
    document.getElementById('btn-orch-xray-refresh')?.addEventListener('click', loadXraySessions);
    document.getElementById('orch-xray-include-sub')?.addEventListener('change', loadXraySessions);
    document.getElementById('orch-xray-search')?.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(loadXraySessions, 260);
    });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initXray); else initXray();
})();
