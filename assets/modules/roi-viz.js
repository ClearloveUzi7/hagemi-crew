/* assets/modules/roi-viz.js — Model ROI Cockpit, Guard Gauges/Waterfall & Prompt 4D Radar (Zero Deps, Native SVG) */
(function () {
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const isEn = () => (document.documentElement.lang === 'en') || (typeof window.CUR_LANG !== 'undefined' && window.CUR_LANG === 'en');
  const notify = (msg, kind) => { if (typeof window.toast === 'function') window.toast(msg, kind || 'ok'); };

  const QUAD_COLOR = {
    sweet_spot: 'var(--ok)',
    flagship: 'var(--indigo)',
    budget: 'var(--cyan)',
    avoid: 'var(--err)'
  };

  /* ===================== 1. Model ROI Cockpit (#persp-models) ===================== */
  function buildScatterSvg(models, en) {
    const W = 580, H = 256, padL = 54, padR = 24, padT = 30, padB = 38;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const maxCost = Math.max(10, ...models.map(m => Number(m.costIndex || 1)));
    const xOf = c => padL + (Math.min(maxCost, Math.max(0, Number(c || 0))) / maxCost) * plotW;
    const yOf = q => padT + plotH - (Math.min(100, Math.max(0, Number(q || 0))) / 100) * plotH;
    const midX = padL + plotW * 0.45;
    const midY = padT + plotH * 0.4;

    const qLabels = [
      { x: padL + 8, y: padT + 15, txt: en ? 'Sweet Spot (High Q / Low Cost)' : '⭐ 甜点主力区（高质低价）', fill: 'var(--ok)' },
      { x: midX + 8, y: padT + 15, txt: en ? 'Flagship Heavy' : '💎 旗舰攻坚区', fill: 'var(--indigo)' },
      { x: padL + 8, y: padT + plotH - 8, txt: en ? 'Budget Fast' : '⚡ 经济快车道', fill: 'var(--cyan)' },
      { x: midX + 8, y: padT + plotH - 8, txt: en ? 'Avoid / Unstable' : '⚠️ 慎用/降级区', fill: 'var(--err)' }
    ];

    const placedLabels = [];
    const sortedModels = [...models].sort((a, b) => Number(a.costIndex || 0) - Number(b.costIndex || 0));
    const dots = sortedModels.map(m => {
      const cxNum = xOf(m.costIndex);
      const cyNum = yOf(m.qualityScore);
      const rNum = Math.min(13, Math.max(5.5, 5.5 + Math.sqrt(Number(m.calls || 0)) * 1.2));
      const cx = cxNum.toFixed(1);
      const cy = cyNum.toFixed(1);
      const r = rNum.toFixed(1);
      const col = QUAD_COLOR[m.quadrant] || 'var(--indigo)';
      const tip = `${m.providerId}/${m.model} | ROI: ${m.roiScore} | Q: ${m.qualityScore} | Cost: ${m.costIndex}x | ${m.avgLatencyMs}ms | Calls: ${m.calls}${m.circuitOpen ? ' [CIRCUIT OPEN]' : ''}`;
      const shortName = String(m.model || '').slice(0, 14);
      let ly = Math.max(padT + 30, cyNum - rNum - 5);
      let showLabel = true;
      for (let attempt = 0; attempt < 4; attempt++) {
        const hit = placedLabels.some(p => Math.abs(p.x - cxNum) < 82 && Math.abs(p.y - ly) < 14);
        if (!hit) break;
        ly = (attempt % 2 === 0) ? cyNum + rNum + 13 + attempt * 7 : ly + 15;
        if (ly > padT + plotH - 18) { showLabel = false; break; }
      }
      if (showLabel) placedLabels.push({ x: cxNum, y: ly });
      return `
        <g class="roi-dot" style="cursor:pointer">
          <title>${esc(tip)}</title>
          ${m.circuitOpen ? `<circle cx="${cx}" cy="${cy}" r="${(rNum + 3.5).toFixed(1)}" fill="none" stroke="var(--err)" stroke-width="1.5" stroke-dasharray="3 2" />` : ''}
          <circle cx="${cx}" cy="${cy}" r="${r}" fill="${col}" fill-opacity="${m.enabled ? '0.85' : '0.3'}" stroke="var(--bg)" stroke-width="1.4" />
          ${showLabel ? `<text x="${cx}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="11.5" font-weight="600" fill="var(--txt)" style="paint-order:stroke;stroke:var(--bg);stroke-width:3px;stroke-linejoin:round">${esc(shortName)}</text>` : ''}
        </g>`;
    }).join('');

    return `
      <svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Model ROI Scatter Plot">
        <rect x="${padL}" y="${padT}" width="${(midX - padL).toFixed(1)}" height="${(midY - padT).toFixed(1)}" fill="var(--ok-soft)" opacity="0.45" />
        <rect x="${midX.toFixed(1)}" y="${padT}" width="${(padL + plotW - midX).toFixed(1)}" height="${(midY - padT).toFixed(1)}" fill="var(--brand-soft)" opacity="0.35" />
        <rect x="${midX.toFixed(1)}" y="${midY.toFixed(1)}" width="${(padL + plotW - midX).toFixed(1)}" height="${(padT + plotH - midY).toFixed(1)}" fill="var(--err-soft)" opacity="0.38" />
        <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="var(--border-top)" stroke-width="1.2" />
        <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="var(--border-top)" stroke-width="1.2" />
        <line x1="${midX.toFixed(1)}" y1="${padT}" x2="${midX.toFixed(1)}" y2="${padT + plotH}" stroke="var(--border)" stroke-dasharray="4 3" />
        <line x1="${padL}" y1="${midY.toFixed(1)}" x2="${padL + plotW}" y2="${midY.toFixed(1)}" stroke="var(--border)" stroke-dasharray="4 3" />
        ${qLabels.map(q => `<text x="${q.x.toFixed(1)}" y="${q.y.toFixed(1)}" font-size="11.5" font-weight="700" fill="${q.fill}" opacity="0.95">${esc(q.txt)}</text>`).join('')}
        <text x="${(padL + plotW / 2).toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="12" font-weight="600" fill="var(--sub)">${en ? 'Relative Cost Index (Low → High) →' : '相对成本指数（低 → 高）→'}</text>
        <text x="16" y="${(padT + plotH / 2).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="600" fill="var(--sub)" transform="rotate(-90 16 ${(padT + plotH / 2).toFixed(1)})">${en ? 'Quality Score (0-100)' : '综合质量分 (0-100)'}</text>
        ${dots || `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-size="13" fill="var(--dim)">${en ? 'No model telemetry yet' : '暂无模型评测/调用数据'}</text>`}
      </svg>`;
  }

  function buildChainsHtml(chains, en) {
    if (!Array.isArray(chains) || !chains.length) {
      return `<div class="viz-card-sub" style="margin-top:8px">${en ? 'No role failover chains configured yet.' : '尚未配置角色主备容灾链。'}</div>`;
    }
    return `<div class="roi-chains">${chains.map(rc => {
      const nodes = (rc.chain || []).map((n, i) => `
        ${i > 0 ? '<span class="roi-arrow">→</span>' : ''}
        <span class="roi-node ${n.circuitOpen ? 'tripped' : ''}" title="${esc(`${n.providerId}/${n.model} · ROI ${n.roiScore ?? '-'}`)}">
          <span class="dot" style="background:${n.health === 'red' ? 'var(--err)' : (n.health === 'amber' ? 'var(--warn)' : 'var(--ok)')}"></span>
          <span>${esc(n.model || n.providerId)}</span>
        </span>`).join('');
      return `
        <div class="roi-chain-card">
          <div class="roi-chain-role">
            <span>${esc(rc.role)}</span>
            <span style="color:var(--dim);font-weight:400">${esc(rc.reasoningEffort || '')}</span>
          </div>
          <div class="roi-chain-nodes">${nodes || '<span style="color:var(--dim);font-size:11px">—</span>'}</div>
        </div>`;
    }).join('')}</div>`;
  }

  let roiCollapsed = true;

  async function renderRoiCockpit() {
    const persp = document.getElementById('persp-models');
    if (!persp) return;
    const container = persp.querySelector('.container') || persp;
    let host = document.getElementById('hagemi-roi-cockpit');
    if (!host) {
      host = document.createElement('div');
      host.id = 'hagemi-roi-cockpit';
      host.className = 'viz-card' + (roiCollapsed ? ' viz-collapsed' : '');
      container.prepend(host);
    }
    const en = isEn();
    host.innerHTML = `<div class="viz-card-head"><div class="viz-card-title">📊 ${en ? 'Model ROI Cockpit & Failover Chains' : '模型 ROI 驾驶舱 & 容灾链路图'}</div><span class="viz-pill">${en ? 'Loading…' : '加载中…'}</span></div>`;
    try {
      const resp = await fetch('/api/roi/summary');
      const raw = await resp.json();
      const data = raw.summary || raw;
      const models = Array.isArray(data.models) ? data.models : [];
      const totals = data.totals || {};
      const recs = Array.isArray(data.recommendations) ? data.recommendations : [];
      const chains = Array.isArray(data.routingChains) ? data.routingChains : [];

      host.classList.toggle('viz-collapsed', roiCollapsed);
      host.innerHTML = `
        <div class="viz-card-head">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <div class="viz-card-title">📊 ${en ? 'Model ROI Cockpit' : '模型 ROI 驾驶舱'}</div>
            <span class="viz-pill ok">${en ? 'Sweet Spot' : '甜点主力'}: ${totals.sweetSpotCount ?? 0}</span>
            <span class="viz-pill">${en ? 'Calls' : '调用'}: ${totals.totalCalls ?? 0}</span>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            <button type="button" class="btn ghost" id="roi-btn-toggle" style="padding:4px 10px;font-size:11.5px">${roiCollapsed ? (en ? 'Expand ▾' : '展开 ▾') : (en ? 'Collapse ▴' : '收起 ▴')}</button>
            <button type="button" class="btn ghost" id="roi-btn-refresh" style="padding:4px 10px;font-size:11.5px">🔄 ${en ? 'Refresh' : '刷新'}</button>
            <button type="button" class="btn primary" id="roi-btn-apply" style="padding:4px 10px;font-size:11.5px">⚡ ${en ? 'Auto-Route by ROI' : '按 ROI 重排路由'}</button>
          </div>
        </div>
        <div class="viz-card-body">
          <div class="roi-grid">
            <div class="roi-chart-box">${buildScatterSvg(models, en)}</div>
            <div class="roi-side-box">
              <div class="roi-kpi-row">
                <div class="roi-kpi"><div class="k-lbl">${en ? 'Active' : '已启用'}</div><div class="k-val">${totals.enabledCount ?? models.length}</div></div>
                <div class="roi-kpi"><div class="k-lbl">${en ? 'Sweet Spot' : '甜点主力'}</div><div class="k-val" style="color:var(--ok)">${totals.sweetSpotCount ?? 0}</div></div>
                <div class="roi-kpi"><div class="k-lbl">${en ? 'Calls' : '累计调用'}</div><div class="k-val">${totals.totalCalls ?? 0}</div></div>
              </div>
              <div class="roi-rec-list">
                ${recs.map(r => `<div class="roi-rec-item ${esc(r.level || '')}">${esc(en ? (r.en || r.zh) : (r.zh || r.en))}</div>`).join('')}
              </div>
            </div>
          </div>
          <details style="margin-top:8px">
            <summary style="cursor:pointer;font-size:12px;font-weight:600;color:var(--sub)">🔀 ${en ? 'Role Failover Chains (Primary → Fallbacks)' : '角色主备容灾链胶囊图（主模型 → 自动降级备选）'} (${chains.length})</summary>
            ${buildChainsHtml(chains, en)}
          </details>
        </div>`;

      host.querySelector('#roi-btn-toggle')?.addEventListener('click', () => {
        roiCollapsed = !roiCollapsed;
        host.classList.toggle('viz-collapsed', roiCollapsed);
        const btn = host.querySelector('#roi-btn-toggle');
        if (btn) btn.textContent = roiCollapsed ? (en ? 'Expand ▾' : '展开 ▾') : (en ? 'Collapse ▴' : '收起 ▴');
      });

      host.querySelector('#roi-btn-refresh')?.addEventListener('click', () => renderRoiCockpit());
      host.querySelector('#roi-btn-apply')?.addEventListener('click', async () => {
        try {
          const r = await fetch('/api/roi/apply-routing', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
          const j = await r.json();
          if (!r.ok || j.ok === false) throw new Error(j.error || 'ROI routing failed');
          const count = j.appliedCount ?? j.plan?.length ?? 0;
          notify(en ? `Updated ${count} role routes by ROI` : `已按真实 ROI 重排 ${count} 个角色的主备路由`);
          renderRoiCockpit();
        } catch (e) { notify(e.message, 'err'); }
      });
    } catch (e) {
      host.innerHTML = `<div class="viz-card-head"><div class="viz-card-title">📊 ${en ? 'Model ROI Cockpit' : '模型 ROI 驾驶舱'}</div><span class="viz-pill err">${esc(e.message)}</span></div>`;
    }
  }

  /* ===================== 2. Guard Dual Ring Gauges & Trace Waterfall (#persp-guard) ===================== */
  function buildRingGaugeSvg(pct, label, sub, color) {
    const safePct = Math.max(0, Math.min(100, Number(pct || 0)));
    const r = 34, C = 2 * Math.PI * r;
    const dash = ((safePct / 100) * C).toFixed(1);
    return `
      <div class="gauge-item">
        <svg width="68" height="68" viewBox="0 0 88 88" xmlns="http://www.w3.org/2000/svg">
          <circle cx="44" cy="44" r="${r}" fill="none" stroke="var(--border)" stroke-width="8" />
          <circle cx="44" cy="44" r="${r}" fill="none" stroke="${color}" stroke-width="8" stroke-linecap="round"
            stroke-dasharray="${dash} ${C.toFixed(1)}" transform="rotate(-90 44 44)" />
          <text x="44" y="48" text-anchor="middle" font-size="15" font-weight="700" font-family="var(--mono)" fill="var(--txt)">${Math.round(safePct)}%</text>
        </svg>
        <div class="g-lbl">${esc(label)}</div>
        <div class="g-sub">${esc(sub)}</div>
      </div>`;
  }

  function buildWaterfallSvg(items, en) {
    const W = 560, rowH = 30, padL = 138, padR = 72, padT = 10;
    const list = items.slice(0, 7);
    const H = Math.max(110, padT + list.length * rowH + 10);
    const maxMs = Math.max(500, ...list.map(x => Number(x.ms || 0)));
    const barW = W - padL - padR;

    return `
      <svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Execution Latency Waterfall">
        ${list.map((it, idx) => {
          const y = padT + idx * rowH;
          const w = Math.max(8, (Number(it.ms || 0) / maxMs) * barW).toFixed(1);
          const col = it.ok === false ? 'var(--err)' : (Number(it.ms) > maxMs * 0.75 ? 'var(--warn)' : 'var(--cyan)');
          return `
            <text x="${padL - 10}" y="${y + 17}" text-anchor="end" font-size="12.5" fill="var(--txt)">${esc(String(it.label || '').slice(0, 16))}</text>
            <rect x="${padL}" y="${y + 5}" width="${barW}" height="15" rx="5" fill="var(--border)" opacity="0.45" />
            <rect x="${padL}" y="${y + 5}" width="${w}" height="15" rx="5" fill="${col}" opacity="0.9">
              <title>${esc(`${it.label}: ${it.ms}ms`)}</title>
            </rect>
            <text x="${padL + barW + 10}" y="${y + 17}" font-size="12.5" font-weight="700" font-family="var(--mono)" letter-spacing="0.3" fill="var(--txt)">${Math.round(Number(it.ms || 0))}ms</text>`;
        }).join('') || `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-size="13" fill="var(--dim)">${en ? 'No trace spans recorded yet' : '暂无近期执行耗时记录'}</text>`}
      </svg>`;
  }

  async function renderGuardVisuals() {
    const persp = document.getElementById('persp-guard');
    if (!persp) return;
    const container = persp.querySelector('.container') || persp;
    let host = document.getElementById('hagemi-guard-viz');
    if (!host) {
      host = document.createElement('div');
      host.id = 'hagemi-guard-viz';
      host.className = 'guard-viz-row';
      container.prepend(host);
    }
    const en = isEn();
    try {
      const [roiResp, statusResp] = await Promise.all([
        fetch('/api/roi/summary').then(r => r.json()).catch(() => ({})),
        fetch('/api/status').then(r => r.json()).catch(() => ({}))
      ]);
      const roi = roiResp.summary || roiResp;
      const models = Array.isArray(roi.models) ? roi.models : [];
      const totalTok = Number(roi.totals?.totalTokens || 0);
      const budgetCap = 200000;
      const budgetPct = Math.min(100, (totalTok / budgetCap) * 100);
      const healthPct = models.length
        ? Math.round((models.filter(m => !m.circuitOpen).length / models.length) * 100)
        : 100;
      const traceItems = models
        .filter(m => Number(m.avgLatencyMs || 0) > 0)
        .sort((a, b) => Number(b.avgLatencyMs) - Number(a.avgLatencyMs))
        .map(m => ({ label: m.model || m.providerId, ms: m.avgLatencyMs, ok: !m.circuitOpen && (m.successRate ?? 100) >= 70 }));

      const budgetCol = budgetPct > 85 ? 'var(--err)' : (budgetPct > 60 ? 'var(--warn)' : 'var(--indigo)');
      const healthCol = healthPct < 60 ? 'var(--err)' : (healthPct < 85 ? 'var(--warn)' : 'var(--ok)');

      host.innerHTML = `
        <div class="viz-card" style="margin-bottom:0">
          <div class="viz-card-head">
            <div class="viz-card-title">🩺 ${en ? 'Health & Token Budget Gauges' : '上下文与预算双仪表盘'}</div>
          </div>
          <div class="gauge-pair">
            ${buildRingGaugeSvg(budgetPct, en ? 'Token Budget' : '额度消耗水位', `${Math.round(totalTok / 1000)}k / 200k`, budgetCol)}
            ${buildRingGaugeSvg(healthPct, en ? 'Provider Health' : '节点健康率', `${models.filter(m => !m.circuitOpen).length}/${models.length || 1} OK`, healthCol)}
          </div>
          <div class="viz-card-sub" style="text-align:center;margin-top:6px">${statusResp?.version ? `HaGemi v${esc(statusResp.version)}` : ''}</div>
        </div>
        <div class="viz-card" style="margin-bottom:0">
          <div class="viz-card-head">
            <div class="viz-card-title">⏱️ ${en ? 'Model Latency Waterfall' : '调用链路耗时瀑布图'}</div>
            <button type="button" class="btn ghost" id="guard-viz-refresh" style="padding:3px 9px;font-size:11px">🔄</button>
          </div>
          <div class="roi-chart-box">${buildWaterfallSvg(traceItems, en)}</div>
        </div>`;
      host.querySelector('#guard-viz-refresh')?.addEventListener('click', () => renderGuardVisuals());
    } catch {}
  }

  /* ===================== 3. Prompt A/B 4D SVG Radar (#persp-prompt) ===================== */
  function scorePrompt4D(text) {
    const s = String(text || '').trim();
    if (!s) return { clarity: 20, constraints: 15, structure: 20, efficiency: 50 };
    const lines = s.split(/\r?\n/).filter(Boolean);
    const hasSections = /(^#+\s|^\d+\.\s|^[-*]\s|<[a-z]+>)/m.test(s);
    const hasConstraints = /(禁止|不要|必须|约束|边界|限制|格式|JSON|Markdown|must|never|only|format|constraint)/i.test(s);
    const hasRole = /(你是|作为|角色|目标|任务|You are|Role:|Goal:|Task:)/i.test(s);
    const len = s.length;
    return {
      clarity: Math.min(98, 42 + (hasRole ? 28 : 0) + Math.min(25, Math.round(len / 24))),
      constraints: Math.min(98, 30 + (hasConstraints ? 42 : 0) + Math.min(22, lines.length * 3)),
      structure: Math.min(98, 32 + (hasSections ? 40 : 0) + Math.min(24, lines.length * 4)),
      efficiency: Math.max(25, Math.min(96, len < 80 ? 60 : (len <= 900 ? 92 : Math.max(35, 92 - Math.round((len - 900) / 45)))))
    };
  }

  function buildRadarSvg(a, b, en) {
    const cx = 120, cy = 115, R = 82;
    const axes = [
      { key: 'clarity', lbl: en ? 'Clarity' : '清晰度', ang: -Math.PI / 2 },
      { key: 'constraints', lbl: en ? 'Constraints' : '约束力', ang: 0 },
      { key: 'structure', lbl: en ? 'Structure' : '结构化', ang: Math.PI / 2 },
      { key: 'efficiency', lbl: en ? 'Efficiency' : '精炼度', ang: Math.PI }
    ];
    const pt = (val, ang) => {
      const r = (Math.max(0, Math.min(100, val)) / 100) * R;
      return `${(cx + r * Math.cos(ang)).toFixed(1)},${(cy + r * Math.sin(ang)).toFixed(1)}`;
    };
    const rings = [0.25, 0.5, 0.75, 1].map(f => {
      const pts = axes.map(ax => `${(cx + R * f * Math.cos(ax.ang)).toFixed(1)},${(cy + R * f * Math.sin(ax.ang)).toFixed(1)}`).join(' ');
      return `<polygon points="${pts}" fill="none" stroke="var(--border)" stroke-width="1" />`;
    }).join('');
    const polyA = axes.map(ax => pt(a[ax.key], ax.ang)).join(' ');
    const polyB = axes.map(ax => pt(b[ax.key], ax.ang)).join(' ');

    return `
      <svg viewBox="0 0 240 230" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Prompt A/B 4D Radar">
        ${rings}
        ${axes.map(ax => `<line x1="${cx}" y1="${cy}" x2="${(cx + R * Math.cos(ax.ang)).toFixed(1)}" y2="${(cy + R * Math.sin(ax.ang)).toFixed(1)}" stroke="var(--border)" />`).join('')}
        <polygon points="${polyA}" fill="var(--indigo)" fill-opacity="0.22" stroke="var(--indigo)" stroke-width="2" />
        <polygon points="${polyB}" fill="var(--ok)" fill-opacity="0.24" stroke="var(--ok)" stroke-width="2" />
        ${axes.map(ax => {
          const lx = cx + (R + 18) * Math.cos(ax.ang);
          const ly = cy + (R + 14) * Math.sin(ax.ang) + 4;
          return `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="600" fill="var(--sub)">${esc(ax.lbl)}</text>`;
        }).join('')}
      </svg>`;
  }

  function renderPromptRadar() {
    const persp = document.getElementById('persp-prompt');
    if (!persp) return;
    const container = persp.querySelector('.container') || persp;
    let host = document.getElementById('hagemi-prompt-radar');
    if (!host) {
      host = document.createElement('div');
      host.id = 'hagemi-prompt-radar';
      host.className = 'viz-card';
      container.appendChild(host);
    }
    const en = isEn();
    const defaultA = '帮我重构一下这个模块的代码，让它更好维护。';
    const defaultB = '# 角色\n你是资深架构师。\n# 目标\n在不破坏外部 API 的前提下拆分核心路由模块。\n# 约束\n- 严禁引入第三方依赖\n- 输出 JSON 变更清单与回滚方案';
    const aVal = host.querySelector('#pr-ta-a')?.value ?? defaultA;
    const bVal = host.querySelector('#pr-ta-b')?.value ?? defaultB;
    const sa = scorePrompt4D(aVal);
    const sb = scorePrompt4D(bVal);

    host.innerHTML = `
      <div class="viz-card-head">
        <div>
          <div class="viz-card-title">🕸️ ${en ? 'Prompt A/B 4D Quality Radar' : '提示词 A/B 四维质量对比雷达'}</div>
          <div class="viz-card-sub">${en ? 'Instant visual comparison across Clarity, Constraints, Structure & Token Efficiency.' : '即时对比优化前（紫）与优化后（绿）在清晰度、约束力、结构化、精炼度四个维度的变化。'}</div>
        </div>
        <button type="button" class="btn ghost" id="pr-btn-eval" style="padding:4px 10px;font-size:12px">⚡ ${en ? 'Recalculate' : '实时评估'}</button>
      </div>
      <div class="prompt-radar-grid">
        <div class="roi-chart-box" style="display:flex;justify-content:center">${buildRadarSvg(sa, sb, en)}</div>
        <div class="prompt-radar-legend">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
            <div>
              <div style="font-size:11px;color:var(--indigo);font-weight:600;margin-bottom:4px">● ${en ? 'Original Prompt (A)' : '优化前 Prompt (A)'}</div>
              <textarea id="pr-ta-a" class="inp" rows="4" style="width:100%;font-size:11.5px">${esc(aVal)}</textarea>
            </div>
            <div>
              <div style="font-size:11px;color:var(--ok);font-weight:600;margin-bottom:4px">● ${en ? 'Optimized Prompt (B)' : '优化后 Prompt (B)'}</div>
              <textarea id="pr-ta-b" class="inp" rows="4" style="width:100%;font-size:11.5px">${esc(bVal)}</textarea>
            </div>
          </div>
          <div class="prompt-radar-row"><span>${en ? 'Clarity' : '清晰度'}</span><span style="font-family:var(--mono)">${sa.clarity} → <b style="color:var(--ok)">${sb.clarity}</b></span></div>
          <div class="prompt-radar-row"><span>${en ? 'Constraints' : '约束力'}</span><span style="font-family:var(--mono)">${sa.constraints} → <b style="color:var(--ok)">${sb.constraints}</b></span></div>
          <div class="prompt-radar-row"><span>${en ? 'Structure' : '结构化'}</span><span style="font-family:var(--mono)">${sa.structure} → <b style="color:var(--ok)">${sb.structure}</b></span></div>
          <div class="prompt-radar-row"><span>${en ? 'Efficiency' : '精炼度'}</span><span style="font-family:var(--mono)">${sa.efficiency} → <b style="color:var(--ok)">${sb.efficiency}</b></span></div>
        </div>
      </div>`;

    host.querySelector('#pr-btn-eval')?.addEventListener('click', () => renderPromptRadar());
  }

  function initAll() {
    renderRoiCockpit();
    renderGuardVisuals();
    renderPromptRadar();
    if (window.HagemiApp) {
      window.HagemiApp.on('perspective:changed', (p) => {
        if (p === 'models') renderRoiCockpit();
        if (p === 'guard') renderGuardVisuals();
        if (p === 'prompt') renderPromptRadar();
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initAll);
  else setTimeout(initAll, 80);

  window.HagemiRoiViz = { renderRoiCockpit, renderGuardVisuals, renderPromptRadar };
})();
