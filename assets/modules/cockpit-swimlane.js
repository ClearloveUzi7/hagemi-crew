/* assets/modules/cockpit-swimlane.js — Live Multi-Role SVG Swimlane Timeline */
(function () {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function isEn() {
    if (typeof CUR_LANG !== 'undefined') return CUR_LANG === 'en';
    try { return localStorage.getItem('stitu_lang') === 'en'; } catch { return false; }
  }

  function parseTs(v) {
    if (v == null || v === '') return NaN;
    if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
    const t = new Date(v).getTime();
    return Number.isFinite(t) ? t : NaN;
  }

  function truncLabel(s, budget = 14) {
    let units = 0, out = '';
    for (const ch of String(s || '')) {
      const w = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch) ? 2 : 1;
      if (units + w > budget) return out + '…';
      units += w;
      out += ch;
    }
    return out;
  }

  function bindClicks(container) {
    if (container.dataset && container.dataset.swimBound === '1') return;
    if (container.dataset) container.dataset.swimBound = '1';
    container.addEventListener('click', (ev) => {
      const g = ev.target && ev.target.closest ? ev.target.closest('[data-runid]') : null;
      if (!g) return;
      const rid = g.getAttribute('data-runid') || '';
      if (!rid) return;
      container.querySelectorAll('[data-runid].sel').forEach(el => el.classList.remove('sel'));
      g.classList.add('sel');
      const sel = document.getElementById('orch-verify-run-select');
      if (sel) {
        const has = Array.from(sel.options || []).some(o => o.value === rid);
        if (has) sel.value = rid;
        sel.scrollIntoView({ block: 'nearest' });
      }
    });
  }

  function renderSwimlane(container, runs = []) {
    if (!container) return;
    bindClicks(container);
    const now = Date.now();
    const recent = (Array.isArray(runs) ? runs : [])
      .slice(0, 24)
      .filter(r => r && (r.startedAt || r.createdAt || r.updatedAt || r.ts));
    if (!recent.length) {
      container.innerHTML = `<div class="muted" style="padding:14px;text-align:center">${isEn()
        ? 'No recent dispatch runs yet. Swimlane timeline will appear automatically after dispatching tasks.'
        : '暂无近期派单记录，派发任务后将自动绘制多角色泳道时间轴'}</div>`;
      return;
    }

    const lanesMap = new Map();
    let minT = Infinity, maxT = -Infinity;
    for (const r of recent) {
      const lane = String(r.profile || r.role || r.provider || r.providerId || 'worker');
      let t0 = parseTs(r.startedAt ?? r.createdAt ?? r.updatedAt ?? r.ts);
      if (!Number.isFinite(t0)) t0 = now;
      let t1 = parseTs(r.finishedAt ?? r.endedAt);
      if (!Number.isFinite(t1)) {
        const dur = Number(r.durationMs);
        t1 = r.status === 'running'
          ? Math.max(now, t0)
          : t0 + Math.max(1200, Number.isFinite(dur) && dur > 0 ? dur : 3000);
      }
      if (!Number.isFinite(t1) || t1 < t0) t1 = t0 + 1200;
      minT = Math.min(minT, t0);
      maxT = Math.max(maxT, t1);
      if (!lanesMap.has(lane)) lanesMap.set(lane, []);
      lanesMap.get(lane).push({ r, t0, t1 });
    }
    if (!Number.isFinite(minT) || !Number.isFinite(maxT)) { minT = now - 5000; maxT = now; }

    const span = Math.max(5000, maxT - minT);
    const lanes = [...lanesMap.entries()];
    const rowH = 34, labelW = 108, chartW = 620, W = labelW + chartW + 20;
    let y = 16;

    const rowsSvg = lanes.map(([lane, items]) => {
      const laneH = Math.max(rowH, 14 + items.length * 22);
      const rowY = y;
      y += laneH;
      const lineY = rowY + Math.min(laneH - 6, 14);
      const bars = items.map(({ r, t0, t1 }, i) => {
        const x = labelW + ((t0 - minT) / span) * chartW;
        const w = Math.max(10, ((t1 - t0) / span) * chartW);
        const col = r.status === 'running'
          ? 'var(--warn)'
          : (r.ok === false || r.status === 'failed' || r.status === 'error' ? 'var(--err)' : 'var(--ok)');
        const sec = ((t1 - t0) / 1000).toFixed(1);
        const rid = r.runId || r.id || '';
        const by = rowY + 6 + i * 22;
        return `<g ${rid ? `style="cursor:pointer" data-runid="${esc(rid)}"` : ''}>
          <title>${esc(r.task || r.title || rid || 'run')} (${sec}s${r.model ? ' · ' + esc(r.model) : ''})</title>
          <rect x="${x.toFixed(1)}" y="${by}" width="${w.toFixed(1)}" height="16" rx="5" fill="${col}" opacity="0.86"/>
        </g>`;
      }).join('');
      return `
        <line x1="${labelW}" y1="${lineY}" x2="${W - 10}" y2="${lineY}" stroke="var(--border)" stroke-dasharray="3 3"/>
        <text x="${labelW - 8}" y="${lineY + 4}" text-anchor="end" font-size="11" font-weight="600" fill="var(--sub)"><title>${esc(lane)}</title>${esc(truncLabel(lane, 14))}</text>
        ${bars}`;
    }).join('');

    const H = y + 10;
    container.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(isEn() ? 'Multi-role task swimlane timeline' : '多角色任务泳道时间轴')}" style="width:100%;min-width:560px;height:auto;display:block">${rowsSvg}</svg>`;
  }

  window.HaGemiSwimlane = { render: renderSwimlane };
})();
