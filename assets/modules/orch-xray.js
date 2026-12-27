// assets/modules/orch-xray.js — Session Token X-Ray panel (project-grouped, searchable, lazy-loaded)
(function () {
  let loadedOnce = false;
  let activeSessionId = '';
  let searchTimer = null;
  let xrayReqSeq = 0;
  let recallPending = false;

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
        const sid = String(s?.id || '');
        const isActive = sid && sid === activeSessionId;
        const titleTxt = s?.title || sid.slice(0, 8);
        const badges = `${s?.archived ? `<span class="tag" style="font-size:9.5px;padding:0 4px">${tr('归档', 'Archived')}</span>` : ''}${s?.isSubagent ? `<span class="tag ice" style="font-size:9.5px;padding:0 4px">${tr('子代理', 'Subagent')}</span>` : ''}`;
        return `<button type="button" class="btn ghost orch-xray-item" data-xray-id="${esc(sid)}" title="${esc(sid)}" style="width:100%;justify-content:space-between;align-items:center;gap:8px;padding:5px 8px;margin-top:3px;text-align:left;font-size:11.5px;${isActive ? 'border-color:var(--indigo,#818cf8);background:var(--brand-soft,rgba(129,140,248,.12))' : ''}">
          <span style="display:flex;align-items:center;gap:6px;min-width:0;flex:1">
            <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:${isActive ? '600' : '400'}">${esc(titleTxt)}</span>
            ${badges}
          </span>
          <span class="dim" style="font-family:var(--mono);font-size:10.5px;flex-shrink:0">${esc(sid.slice(0, 6))} · ${fmtBytes(s?.size)} · ${new Date(s?.mtimeMs || 0).toLocaleDateString()}</span>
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

  function renderCacheCurveSvg(curve, drops) {
    if (!Array.isArray(curve) || curve.length < 2) return '';
    const W = 520, H = 96, PL = 6, PR = 6, PT = 8, PB = 16;
    const iw = W - PL - PR, ih = H - PT - PB;
    const maxTok = Math.max(1, ...curve.map(p => Number(p.totalTokens) || 0));
    const n = curve.length - 1;
    const xAt = (i) => PL + (i / Math.max(1, n)) * iw;
    const tokPts = curve.map((p, i) => `${xAt(i).toFixed(1)},${(PT + ih - ((Number(p.totalTokens) || 0) / maxTok) * ih).toFixed(1)}`).join(' ');
    const hitPts = curve.map((p, i) => `${xAt(i).toFixed(1)},${(PT + ih - (Math.max(0, Math.min(100, Number(p.hitRatePct) || 0)) / 100) * ih).toFixed(1)}`).join(' ');
    const dropSet = new Set((Array.isArray(drops) ? drops : []).map(d => d.step));
    const dropDots = curve.map((p, i) => dropSet.has(p.step)
      ? `<circle cx="${xAt(i).toFixed(1)}" cy="${(PT + ih - (Math.max(0, Math.min(100, Number(p.hitRatePct) || 0)) / 100) * ih).toFixed(1)}" r="3.5" fill="#ef4444"><title>Step ${esc(p.step)}: ${esc(p.hitRatePct)}%</title></circle>`
      : '').join('');
    return `<div style="margin:8px 0 10px">
      <div class="dim" style="display:flex;justify-content:space-between;font-size:10.5px;margin-bottom:3px">
        <span><b style="color:#818cf8">━</b> ${tr('上下文 Token', 'Context tokens')} (max ${Math.round(maxTok / 1000)}k) · <b style="color:#10b981">━</b> ${tr('缓存命中率 %', 'Cache hit %')}${dropSet.size ? ` · <b style="color:#ef4444">●</b> ${tr('断崖', 'Drop')}` : ''}</span>
        <span>${curve.length} ${tr('采样点', 'pts')}</span>
      </div>
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;max-height:110px;background:var(--input-bg);border:1px solid var(--border);border-radius:6px">
        <line x1="${PL}" y1="${PT + ih / 2}" x2="${W - PR}" y2="${PT + ih / 2}" stroke="var(--border)" stroke-dasharray="3,3" stroke-width="1"/>
        <polyline fill="none" stroke="#818cf8" stroke-width="1.6" points="${tokPts}"/>
        <polyline fill="none" stroke="#10b981" stroke-width="1.6" points="${hitPts}"/>
        ${dropDots}
      </svg>
    </div>`;
  }

  async function runXray(sessionId) {
    const body = document.getElementById('orch-xray-body');
    const id = String(sessionId || activeSessionId || '').trim();
    if (!body || !id) return;
    const seq = ++xrayReqSeq;
    body.innerHTML = `<span class="dim">${tr('正在流式扫描会话日志…', 'Streaming transcript log…')}</span>`;
    try {
      const d = await API.j('/api/orch/xray?sessionId=' + encodeURIComponent(id));
      if (seq !== xrayReqSeq) return;
      const bd = d.breakdown || {};
      const cats = Array.isArray(d.categories10) && d.categories10.length ? d.categories10 : null;
      const bar = cats
        ? `<div style="margin:6px 0 4px;font-size:11px;font-weight:600">${tr('10 维上下文窗口拆解', '10-Dimension Context Breakdown')} <span class="dim" style="font-weight:400">· ${d.lines || 0} ${tr('行', 'lines')} · ${d.cached ? tr('命中缓存', 'cached') : tr('实时扫描', 'live scan')}</span></div>
           <div style="display:flex;height:14px;border-radius:6px;overflow:hidden;border:1px solid var(--border);margin:4px 0 8px">${cats.filter(c => c.pct > 0).map(c => `<div title="${esc(tr(c.labelZh, c.labelEn))} ${c.pct}% (~${Number(c.estTokens || 0).toLocaleString()} tok)" style="width:${c.pct}%;background:${esc(c.color)}"></div>`).join('')}</div>
           <div class="dim" style="display:flex;gap:10px;flex-wrap:wrap;font-size:11px;margin-bottom:10px">${cats.filter(c => c.bytes > 0).map(c => `<span><b style="color:${esc(c.color)}">■</b> ${esc(tr(c.labelZh, c.labelEn))} ${c.pct}% (~${Number(c.estTokens || 0).toLocaleString()})</span>`).join('')}</div>`
        : `<div style="display:flex;height:12px;border-radius:6px;overflow:hidden;border:1px solid var(--border);margin:6px 0 10px">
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
      const curveSvg = renderCacheCurveSvg(d.cacheCurve, d.cacheDrops);
      const tips = (d.suggestions || []).map(t => `<div style="padding:6px 10px;border-left:3px solid var(--indigo,#818cf8);background:var(--input-bg);border-radius:4px;margin-top:6px">${esc(t)}</div>`).join('');
      const meta = `<div class="dim" style="font-size:11px;margin-bottom:6px">${tr('重复读：', 'Dup reads: ')}${d.dupReads?.extraReads || 0} (${d.dupReads?.uniqueDupFiles || 0} ${tr('文件，', 'files, ')}${esc(d.dupReads?.note || 'lower-bound')}) · >8KB: ${d.oversized?.count || 0} · ${tr('缓存断崖：', 'Cache drops: ')}${d.cacheDropsTotal ?? (d.cacheDrops || []).length}</div>`;
      body.innerHTML = bar + curveSvg + meta + hooks + tips;
    } catch (e) {
      if (seq !== xrayReqSeq) return;
      body.innerHTML = `<span style="color:var(--err,#f87171)">${tr('体检失败：', 'Analysis failed: ')}${esc(e?.message || e)}</span>`;
    }
  }

  async function loadRecallCandidates() {
    const box = document.getElementById('orch-recall-list');
    const chk = document.getElementById('orch-recall-enabled');
    if (!box) return;
    try {
      const r = await API.j('/api/orch/memory-candidates');
      if (chk && !recallPending && typeof r.enabled === 'boolean') chk.checked = r.enabled;
      const list = Array.isArray(r.candidates) ? r.candidates : [];
      if (!list.length) {
        box.innerHTML = `<div class="dim">${tr('暂无失败沉淀候选（外接派单失败时会自动记录）。', 'No failure candidates yet.')}</div>`;
        return;
      }
      box.innerHTML = list.map(c => `<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;padding:6px 8px;border:1px solid var(--border);border-radius:6px;margin-bottom:6px">
        <div style="min-width:0;flex:1">
          <div style="font-weight:600;font-size:12px">${esc(c.title || c.id)} <span class="tag" style="font-size:10px">${esc(c.roomId || 'global')}</span></div>
          <div class="dim" style="font-size:11px;white-space:pre-wrap;overflow-wrap:anywhere;margin-top:2px">${esc(c.content || '')}</div>
        </div>
        <button type="button" class="btn ghost btn-recall-promote" data-cid="${esc(c.id)}" style="padding:3px 8px;font-size:11px;flex-shrink:0">${tr('升级为规则', 'Promote')}</button>
      </div>`).join('');
      box.querySelectorAll('.btn-recall-promote').forEach(btn => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-cid') || '';
          if (!id) return;
          btn.disabled = true;
          try {
            await API.j('/api/orch/memory-candidates/promote', { method: 'POST', body: JSON.stringify({ id }) });
            if (typeof toast === 'function') toast(tr('已升级为项目规则（anchor / 0.85）', 'Promoted to project rule'));
            loadRecallCandidates();
          } catch (e) {
            if (typeof toast === 'function') toast(tr('升级失败：', 'Promote failed: ') + (e?.message || e), 'err');
            btn.disabled = false;
          }
        });
      });
    } catch (e) {
      box.innerHTML = `<div class="dim">${tr('加载失败：', 'Load failed: ')}${esc(e?.message || e)}</div>`;
    }
  }

  const initXray = () => {
    const p = document.getElementById('orch-xray-panel');
    if (p) {
      p.addEventListener('toggle', () => { if (p.open && !loadedOnce) loadXraySessions(); });
      if (p.open) loadXraySessions();
    }
    document.getElementById('btn-orch-xray-refresh')?.addEventListener('click', loadXraySessions);
    document.getElementById('orch-xray-include-sub')?.addEventListener('change', loadXraySessions);
    document.getElementById('orch-xray-search')?.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(loadXraySessions, 260);
    });
    const rp = document.getElementById('orch-recall-panel');
    if (rp) {
      rp.addEventListener('toggle', () => { if (rp.open) loadRecallCandidates(); });
      if (rp.open) loadRecallCandidates();
    }
    document.getElementById('btn-orch-recall-refresh')?.addEventListener('click', loadRecallCandidates);
    document.getElementById('orch-recall-enabled')?.addEventListener('change', async (ev) => {
      const el = ev.target;
      const enabled = Boolean(el?.checked);
      recallPending = true;
      if (el) el.disabled = true;
      try {
        await API.j('/api/orch/memory-recall-toggle', { method: 'POST', body: JSON.stringify({ enabled }) });
        if (typeof toast === 'function') toast(enabled ? tr('已开启派单自动召回项目避坑记忆', 'Enabled auto memory recall') : tr('已关闭派单自动召回', 'Disabled auto memory recall'));
      } catch (e) {
        if (el) el.checked = !enabled;
        if (typeof toast === 'function') toast(tr('保存开关失败：', 'Save failed: ') + (e?.message || e), 'err');
      } finally {
        recallPending = false;
        if (el) el.disabled = false;
      }
    });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initXray); else initXray();
})();
