/* assets/modules/weekly-poster.js — 1-Click Weekly ROI & Health Poster PNG Exporter */
(function () {
  function isEn() {
    if (typeof CUR_LANG !== 'undefined') return CUR_LANG === 'en';
    try { return localStorage.getItem('stitu_lang') === 'en'; } catch { return false; }
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function clipText(ctx, text, maxW) {
    let s = String(text ?? '');
    if (ctx.measureText(s).width <= maxW) return s;
    while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
    return s + '…';
  }

  async function fetchJson(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    if (d && d.ok === false) throw new Error(d.error || d.message || 'Request failed');
    return d || {};
  }

  async function exportWeeklyPng() {
    const notify = (m, k) => { if (typeof window.toast === 'function') window.toast(m, k || 'ok'); };
    const en = isEn();
    try {
      const [st, hl] = await Promise.all([
        fetchJson('/api/orch/state'),
        fetchJson('/api/orch/health')
      ]);

      const runs = [...(st.runs || []), ...(st.archivedRuns || [])].filter(Boolean);
      const totals = (st.analytics && st.analytics.totals) || {};
      const badStatus = new Set(['failed', 'error', 'cancelled', 'max_steps_reached']);
      const okRuns = runs.filter(r => r.ok !== false && !badStatus.has(r.status)).length;
      const totalRuns = Number.isFinite(Number(totals.totalRuns)) && Number(totals.totalRuns) > 0
        ? Number(totals.totalRuns)
        : runs.length;
      const totalTokens = Number.isFinite(Number(totals.totalTokens)) && Number(totals.totalTokens) > 0
        ? Number(totals.totalTokens)
        : runs.reduce((s, r) => {
          const n = Number(r?.usage?.totalTokens || r?.totalTokens || r?.tokens || 0);
          return s + (Number.isFinite(n) ? n : 0);
        }, 0);
      const savedTokens = Number.isFinite(Number(totals.estimatedSavedMainTokens))
        ? Number(totals.estimatedSavedMainTokens)
        : Math.round(totalTokens * 0.75);
      const successPct = totalRuns > 0
        ? Math.min(100, Math.round((Number(totals.completedRuns) > 0 ? Number(totals.completedRuns) : okRuns) / totalRuns * 100))
        : 100;
      const isLight = document.documentElement.classList.contains('light');
      const dateStr = new Date().toISOString().slice(0, 10);

      const W = 1080, H = 1360;
      const cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      const ctx = cv.getContext('2d');

      // 背景渐变（自动跟随当前深空/冰原主题）
      const bg = ctx.createLinearGradient(0, 0, W, H);
      if (isLight) { bg.addColorStop(0, '#dfeefb'); bg.addColorStop(1, '#eaf4fd'); }
      else { bg.addColorStop(0, '#07080c'); bg.addColorStop(0.5, '#11162a'); bg.addColorStop(1, '#090d16'); }
      ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

      // 顶部标题区
      ctx.fillStyle = isLight ? '#0c2340' : '#f4f4f6';
      ctx.font = 'bold 46px "Microsoft YaHei UI", Inter, sans-serif';
      ctx.fillText(en ? 'HaGemi Crew · Weekly Savings & Collaboration' : '哈基米工程队 · 每周省流与协作周报', 64, 118);
      ctx.fillStyle = isLight ? '#335577' : '#a1a1aa';
      ctx.font = '24px "Microsoft YaHei UI", Inter, sans-serif';
      ctx.fillText(`HaGemi Crew Weekly Report  ·  ${dateStr}`, 64, 162);

      // 三张核心 KPI 卡片
      const kpis = en ? [
        ['Dispatched Runs', `${totalRuns}`, `Success ${successPct}%`],
        ['Offloaded Compute', `${(totalTokens / 1000).toFixed(1)}K`, 'Tokens routed to external providers'],
        ['Est. Main Savings', `${(savedTokens / 1000).toFixed(1)}K`, 'Estimated main-brain tokens saved']
      ] : [
        ['累计外派任务', `${totalRuns} 次`, `成功率 ${successPct}%`],
        ['外接承接算力', `${(totalTokens / 1000).toFixed(1)}K`, 'Tokens 已分流至外接渠道'],
        ['预估替主脑省流', `${(savedTokens / 1000).toFixed(1)}K`, '预估节省的主脑 Token']
      ];
      kpis.forEach(([label, val, sub], i) => {
        const x = 64 + i * 324, y = 220, cw = 304, ch = 210;
        roundRect(ctx, x, y, cw, ch, 22);
        ctx.fillStyle = isLight ? 'rgba(255,255,255,0.88)' : 'rgba(24,27,42,0.85)';
        ctx.fill();
        ctx.strokeStyle = isLight ? 'rgba(2,132,199,0.25)' : 'rgba(129,140,248,0.32)';
        ctx.lineWidth = 2; ctx.stroke();

        ctx.fillStyle = isLight ? '#335577' : '#a1a1aa';
        ctx.font = '600 22px "Microsoft YaHei UI", sans-serif';
        ctx.fillText(clipText(ctx, label, cw - 52), x + 26, y + 50);

        ctx.fillStyle = isLight ? '#0284c7' : '#818cf8';
        ctx.font = 'bold 52px Inter, sans-serif';
        ctx.fillText(clipText(ctx, val, cw - 52), x + 26, y + 124);

        ctx.fillStyle = isLight ? '#5c7d9e' : '#71717a';
        ctx.font = '18px "Microsoft YaHei UI", sans-serif';
        ctx.fillText(clipText(ctx, sub, cw - 52), x + 26, y + 174);
      });

      // 渠道健康分排行卡片
      roundRect(ctx, 64, 470, W - 128, 420, 24);
      ctx.fillStyle = isLight ? 'rgba(255,255,255,0.86)' : 'rgba(20,24,38,0.84)';
      ctx.fill();
      ctx.strokeStyle = isLight ? 'rgba(2,132,199,0.25)' : 'rgba(129,140,248,0.32)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = isLight ? '#0c2340' : '#f4f4f6';
      ctx.font = 'bold 28px "Microsoft YaHei UI", sans-serif';
      ctx.fillText(en ? 'Provider Health & Stability Ranking' : '模型渠道健康分与稳定性排行', 96, 526);

      const healthMap = (hl && hl.health) || {};
      const hList = Object.values(healthMap).map(it => {
        const raw = Number(it && it.score);
        return {
          providerId: String((it && it.providerId) || 'unknown'),
          score: Number.isFinite(raw) ? Math.max(0, Math.min(100, Math.round(raw))) : 100
        };
      }).sort((a, b) => b.score - a.score).slice(0, 5);
      const fallbackRow = en
        ? { providerId: 'No probe records yet', score: 100 }
        : { providerId: '暂无探活记录', score: 100 };
      (hList.length ? hList : [fallbackRow]).forEach((it, idx) => {
        const y = 582 + idx * 58;
        ctx.fillStyle = isLight ? '#0c2340' : '#e4e4e7';
        ctx.font = '600 22px Inter, "Microsoft YaHei UI", sans-serif';
        ctx.fillText(clipText(ctx, `${idx + 1}. ${it.providerId}`, 300), 96, y);
        roundRect(ctx, 420, y - 18, 420, 18, 9);
        ctx.fillStyle = isLight ? '#dceaf7' : '#1e2438'; ctx.fill();
        roundRect(ctx, 420, y - 18, Math.max(16, (it.score / 100) * 420), 18, 9);
        ctx.fillStyle = it.score >= 75 ? '#34d399' : it.score >= 45 ? '#fbbf24' : '#f87171';
        ctx.fill();
        ctx.fillStyle = isLight ? '#335577' : '#a1a1aa';
        ctx.font = 'bold 21px Inter, sans-serif';
        ctx.fillText(en ? `${it.score} pts` : `${it.score}分`, 860, y);
      });

      // 底部水印
      ctx.fillStyle = isLight ? '#5c7d9e' : '#71717a';
      ctx.font = '20px Inter, "Microsoft YaHei UI", sans-serif';
      ctx.fillText(
        en ? 'Generated locally by HaGemi Crew · Zero Cloud Upload' : '由哈基米工程队本地生成 · 零云端上传',
        64, H - 56
      );

      await new Promise((resolve, reject) => {
        cv.toBlob((blob) => {
          if (!blob) { reject(new Error(en ? 'Canvas export failed' : '画布导出失败')); return; }
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `hagemi-weekly-report-${dateStr}.png`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 2000);
          notify(en ? 'Weekly report PNG exported' : '周报 PNG 海报已导出');
          resolve();
        }, 'image/png');
      });
    } catch (e) {
      notify(e && e.message ? e.message : (en ? 'Failed to export weekly report' : '导出周报失败'), 'err');
    }
  }

  window.HaGemiPoster = { exportWeeklyPng };
})();
