/* assets/modules/health-sparkline.js — Provider Health Badge & Inline SVG Sparkline */
(function () {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function isEn() {
    if (typeof CUR_LANG !== 'undefined') return CUR_LANG === 'en';
    try { return localStorage.getItem('stitu_lang') === 'en'; } catch { return false; }
  }

  function renderSparklineSvg(latencies = [], state = 'healthy') {
    if (!Array.isArray(latencies) || !latencies.length) return '<span style="font-size:10.5px;color:var(--dim)">—</span>';
    const W = 84, H = 22, pad = 2;
    const vals = latencies.map(v => {
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? n : -1;
    });
    const okVals = vals.filter(v => v >= 0);
    const maxV = Math.max(1500, ...okVals);
    const stroke = state === 'quarantined' ? 'var(--err)' : state === 'degraded' ? 'var(--warn)' : 'var(--ok)';
    const step = vals.length > 1 ? (W - pad * 2) / (vals.length - 1) : 0;

    const pts = [];
    const errDots = [];
    vals.forEach((v, i) => {
      const x = (pad + i * step).toFixed(1);
      if (v < 0) {
        errDots.push(`<circle cx="${x}" cy="${H - 4}" r="2.3" fill="var(--err)"/>`);
      } else {
        const y = (H - pad - (v / maxV) * (H - pad * 2)).toFixed(1);
        pts.push(`${x},${y}`);
      }
    });

    const singleDot = pts.length === 1
      ? `<circle cx="${pts[0].split(',')[0]}" cy="${pts[0].split(',')[1]}" r="2.2" fill="${stroke}"/>`
      : '';
    return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true" style="vertical-align:middle">
      ${pts.length > 1 ? `<polyline fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" points="${pts.join(' ')}"/>` : ''}
      ${singleDot}
      ${errDots.join('')}
    </svg>`;
  }

  function renderHealthPill(st) {
    if (!st) return '';
    const en = isEn();
    const rawScore = Number(st.score);
    const scoreTxt = Number.isFinite(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore))) : 100;
    const state = ['healthy', 'degraded', 'quarantined'].includes(st.state) ? st.state : 'healthy';
    const map = {
      healthy: { cls: 'ok', txt: en ? `${scoreTxt} pts` : `${scoreTxt}分` },
      degraded: { cls: 'warn', txt: en ? `${scoreTxt} pts · Degraded` : `${scoreTxt}分 · 灰度降权` },
      quarantined: { cls: 'err', txt: en ? `${scoreTxt} pts · Quarantined` : `${scoreTxt}分 · 冷却隔离` }
    };
    const meta = map[state];
    const rawSr = Number(st.successRate);
    const sr = Number.isFinite(rawSr) ? Math.max(0, Math.min(100, Math.round(rawSr))) : 100;
    const rawLat = Number(st.avgLatencyMs);
    const lat = Number.isFinite(rawLat) ? Math.max(0, Math.round(rawLat)) : 0;
    const title = en
      ? `Success ${sr}% · Avg ${lat}ms`
      : `成功率 ${sr}% · 均耗时 ${lat}ms`;
    return `<span class="tag ${meta.cls}" title="${esc(title)}">${esc(meta.txt)}</span>
      ${renderSparklineSvg(st.latencies || [], state)}`;
  }

  window.HaGemiHealthUI = { renderSparklineSvg, renderHealthPill };
})();
