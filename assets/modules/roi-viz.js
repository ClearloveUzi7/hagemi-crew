/* assets/modules/roi-viz.js — Model ROI 4-Quadrant Cockpit, Guard Progress/Latency Table & Prompt 4D Radar */
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const isEn = () => (document.documentElement.lang === 'en') || (typeof window.CUR_LANG !== 'undefined' && window.CUR_LANG === 'en');
  const notify = (msg, kind) => { if (typeof window.toast === 'function') window.toast(msg, kind || 'ok'); };
  const fmtTok = (n) => {
    const v = Math.max(0, Number(n) || 0);
    return v >= 1000 ? `${Math.round(v / 100) / 10}k` : String(Math.round(v));
  };

  const QUADRANTS = [
    {
      id: 'sweet_spot',
      match: ['sweet_spot'],
      cls: 'q-sweet',
      zh: '⭐ 甜点主力',
      en: '⭐ Sweet Spot',
      subZh: '高质低耗 · 日常主力',
      subEn: 'High Q · Low Burden'
    },
    {
      id: 'premium',
      match: ['premium', 'flagship'],
      cls: 'q-flagship',
      zh: '💎 旗舰攻坚',
      en: '💎 Flagship',
      subZh: '高质量 · 强推理攻坚',
      subEn: 'High Q · Heavyweight'
    },
    {
      id: 'budget',
      match: ['budget'],
      cls: 'q-budget',
      zh: '⚡ 经济快车道',
      en: '⚡ Budget Fast',
      subZh: '轻量高速 · 经济备选',
      subEn: 'Fast · Lightweight'
    },
    {
      id: 'avoid',
      match: ['avoid'],
      cls: 'q-avoid',
      zh: '⚠️ 慎用/降级',
      en: '⚠️ Avoid / Demote',
      subZh: '低分 / 高耗 / 熔断',
      subEn: 'Unstable / Demote'
    }
  ];

  /* ===================== 1. Model ROI Cockpit (#persp-models) ===================== */
  function bucketModelsByQuadrant(models) {
    const buckets = new Map(QUADRANTS.map((q) => [q.id, []]));
    for (const m of models) {
      if (!m) continue;
      const qVal = String(m.quadrant || '').toLowerCase();
      const target = QUADRANTS.find((q) => q.match.includes(qVal)) || QUADRANTS[2];
      buckets.get(target.id).push(m);
    }
    for (const list of buckets.values()) {
      list.sort((a, b) => (Number(b.roiScore || 0) - Number(a.roiScore || 0)) || (Number(b.qualityScore || 0) - Number(a.qualityScore || 0)));
    }
    return buckets;
  }

  function buildModelRowHtml(m, en) {
    const modelId = m.model || m.providerId || 'default';
    const quality = Math.round(Number(m.qualityScore ?? 0));
    const cost = Number(m.costIndex ?? 0);
    const latency = Math.round(Number(m.avgLatencyMs ?? 0));
    const calls = Math.max(0, Math.round(Number(m.calls ?? 0)));
    const roi = Math.round(Number(m.roiScore ?? 0));
    const tip = `${m.providerId || ''}/${modelId} | ROI: ${roi} | ${en ? 'Quality' : '质量'}: ${quality} | ${en ? 'Success' : '成功率'}: ${m.successRate ?? '-'}% | ${en ? 'Cost' : '成本'}: ${cost}x | ${en ? 'Avg Latency' : '均耗'}: ${latency}ms | ${en ? 'Calls' : '调用'}: ${calls} | Tokens: ${fmtTok(m.totalTokens || 0)}${m.circuitOpen ? ' [CIRCUIT OPEN]' : ''}${m.enabled === false ? ' [DISABLED]' : ''}`;
    const rowCls = [
      'roi-model-row',
      m.circuitOpen ? 'is-tripped' : '',
      m.enabled === false ? 'is-disabled' : ''
    ].filter(Boolean).join(' ');

    return `
      <div class="${rowCls}" title="${esc(tip)}">
        <div class="roi-model-top">
          <div class="roi-model-id">${esc(modelId)}</div>
          <div class="roi-model-flags">
            ${m.circuitOpen ? `<span class="roi-flag err">${en ? 'TRIPPED' : '熔断'}</span>` : ''}
            ${m.enabled === false ? `<span class="roi-flag">${en ? 'OFF' : '停用'}</span>` : ''}
            <span class="roi-flag roi">ROI ${roi}</span>
          </div>
        </div>
        <div class="roi-model-metrics">
          <span class="roi-metric-chip">${en ? 'Q' : '质量'} <b>${quality}</b></span>
          <span class="roi-metric-chip">${en ? 'Cost' : '成本'} <b>${cost}x</b></span>
          <span class="roi-metric-chip">${en ? 'Lat' : '延迟'} <b>${latency}ms</b></span>
          <span class="roi-metric-chip">${en ? 'Calls' : '调用'} <b>${calls}</b></span>
          ${m.providerId ? `<span class="roi-metric-chip" style="color:var(--dim)">${esc(m.providerId)}</span>` : ''}
        </div>
      </div>`;
  }

  function buildQuadrantGridHtml(models, en) {
    const buckets = bucketModelsByQuadrant(models);
    return `<div class="roi-quad-grid">${QUADRANTS.map((q) => {
      const list = buckets.get(q.id) || [];
      const rowsHtml = list.length
        ? list.map((m) => buildModelRowHtml(m, en)).join('')
        : `<div class="roi-quad-empty">${en ? 'No models in this quadrant' : '暂无该象限模型'}</div>`;
      return `
        <div class="roi-quad-card ${q.cls}">
          <div class="roi-quad-head">
            <div class="roi-quad-title-wrap">
              <span class="roi-quad-title">${esc(en ? q.en : q.zh)}</span>
              <span class="roi-quad-sub">${esc(en ? q.subEn : q.subZh)}</span>
            </div>
            <span class="roi-quad-badge">${list.length}</span>
          </div>
          <div class="roi-quad-list">${rowsHtml}</div>
        </div>`;
    }).join('')}</div>`;
  }

  function buildChainsHtml(chains, en) {
    if (!Array.isArray(chains) || !chains.length) {
      return `<div class="viz-card-sub" style="margin-top:8px">${en ? 'No role failover chains configured yet.' : '尚未配置角色主备容灾链。'}</div>`;
    }
    return `<div class="roi-chains">${chains.map((rc) => {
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
        <div class="viz-card-head" style="cursor:pointer" title="${en ? 'Click header to expand/collapse' : '点击标题栏展开/收起'}">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <div class="viz-card-title">📊 ${en ? 'Model ROI Cockpit' : '模型 ROI 驾驶舱'}</div>
            <span class="viz-pill ok">${en ? 'Sweet Spot' : '甜点主力'}: ${totals.sweetSpotCount ?? 0}</span>
            <span class="viz-pill">${en ? 'Models' : '模型'}: ${models.length}</span>
            <span class="viz-pill">${en ? 'Calls' : '调用'}: ${totals.totalCalls ?? 0}</span>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
            <button type="button" class="btn ghost" id="roi-btn-toggle" style="padding:4px 10px;font-size:11.5px">${roiCollapsed ? (en ? 'Expand ▾' : '展开 ▾') : (en ? 'Collapse ▴' : '收起 ▴')}</button>
            <button type="button" class="btn ghost" id="roi-btn-refresh" style="padding:4px 10px;font-size:11.5px">🔄 ${en ? 'Refresh' : '刷新'}</button>
            <button type="button" class="btn primary" id="roi-btn-apply" style="padding:4px 10px;font-size:11.5px" title="跳转到「路由与容灾」并触发一键智能分配">⚡ ${en ? 'Smart Auto-Route' : '去路由页智能分配'}</button>
          </div>
        </div>
        <div class="viz-card-body">
          <div class="roi-top-strip">
            <div class="roi-kpi-row">
              <div class="roi-kpi"><div class="k-lbl">${en ? 'Active' : '已启用'}</div><div class="k-val">${totals.enabledCount ?? models.length}</div></div>
              <div class="roi-kpi"><div class="k-lbl">${en ? 'Sweet Spot' : '甜点主力'}</div><div class="k-val" style="color:var(--ok-txt)">${totals.sweetSpotCount ?? 0}</div></div>
              <div class="roi-kpi"><div class="k-lbl">${en ? 'Calls' : '累计调用'}</div><div class="k-val">${totals.totalCalls ?? 0}</div></div>
            </div>
            <div class="roi-rec-list">
              ${recs.map((r) => `<div class="roi-rec-item ${esc(r.level || '')}">${esc(en ? (r.en || r.zh) : (r.zh || r.en))}</div>`).join('')}
            </div>
          </div>
          ${buildQuadrantGridHtml(models, en)}
          <details style="margin-top:10px">
            <summary style="cursor:pointer;font-size:12px;font-weight:600;color:var(--sub)">🔀 ${en ? 'Role Failover Chains (Primary → Fallbacks)' : '角色主备容灾链胶囊图（主模型 → 自动降级备选）'} (${chains.length})</summary>
            ${buildChainsHtml(chains, en)}
          </details>
        </div>`;

      const toggleRoiCollapse = () => {
        roiCollapsed = !roiCollapsed;
        host.classList.toggle('viz-collapsed', roiCollapsed);
        const btn = host.querySelector('#roi-btn-toggle');
        if (btn) btn.textContent = roiCollapsed ? (en ? 'Expand ▾' : '展开 ▾') : (en ? 'Collapse ▴' : '收起 ▴');
      };
      host.querySelector('.viz-card-head')?.addEventListener('click', (ev) => {
        if (ev.target && ev.target.closest && ev.target.closest('button, a, input, select, label')) return;
        toggleRoiCollapse();
      });
      host.querySelector('#roi-btn-toggle')?.addEventListener('click', toggleRoiCollapse);

      host.querySelector('#roi-btn-refresh')?.addEventListener('click', () => renderRoiCockpit());
      host.querySelector('#roi-btn-apply')?.addEventListener('click', () => {
        // 统一入口：跳转「路由与容灾」并触发一键智能分配（不再独立调 /api/roi/apply-routing，避免双入口分叉）
        try {
          if (typeof switchPerspective === 'function') switchPerspective('models');
          setTimeout(() => {
            document.querySelector('#models-subtabs [data-msub="routing"]')?.click();
            setTimeout(() => { document.getElementById('btn-orch-auto-assign-roles')?.click(); }, 120);
          }, 60);
          notify(en ? 'Jumped to Routing & triggered smart auto-assign' : '已跳转到「路由与容灾」并触发一键智能分配');
        } catch (e) { notify(e.message, 'err'); }
      });
    } catch (e) {
      host.innerHTML = `<div class="viz-card-head"><div class="viz-card-title">📊 ${en ? 'Model ROI Cockpit' : '模型 ROI 驾驶舱'}</div><span class="viz-pill err">${esc(e.message)}</span></div>`;
    }
  }

  /* ===================== 2. Guard Horizontal Progress & Latency Table (#persp-guard) ===================== */
  function buildProgressCardHtml({ icon, title, pct, fraction, footRight, barColor, txtColor, badge, badgeCls }) {
    const safePct = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    return `
      <div class="guard-prog-card">
        <div class="guard-prog-top">
          <span class="guard-prog-name">${icon} ${esc(title)}${badge ? ` <span class="viz-pill ${esc(badgeCls || '')}">${esc(badge)}</span>` : ''}</span>
          <span class="guard-prog-pct" style="color:${txtColor}">${safePct}%</span>
        </div>
        <div class="guard-prog-track">
          <div class="guard-prog-fill" style="width:${safePct}%;background:${barColor}"></div>
        </div>
        <div class="guard-prog-foot">
          <span>${esc(fraction)}</span>
          <span style="color:var(--dim)">${esc(footRight || '')}</span>
        </div>
      </div>`;
  }

  function buildLatencyTableHtml(items, en) {
    if (!Array.isArray(items) || !items.length) {
      return `<div class="guard-lat-empty">${en ? 'No trace spans recorded yet' : '暂无近期执行耗时记录'}</div>`;
    }
    const maxMs = Math.max(500, ...items.map((x) => Number(x.ms || 0)));
    return `<div class="guard-lat-table">${items.map((it) => {
      const ms = Math.round(Number(it.ms || 0));
      const pct = Math.max(4, Math.min(100, Math.round((ms / maxMs) * 100)));
      const barCol = it.ok === false ? 'var(--err)' : (ms > maxMs * 0.75 ? 'var(--warn)' : 'var(--cyan)');
      const tip = `${it.providerId ? `${it.providerId}/` : ''}${it.label} · ${ms} ms · ${en ? 'Success' : '成功率'} ${it.successRate ?? '-'}% (${it.calls ?? 0} ${en ? 'calls' : '次'})`;
      return `
        <div class="guard-lat-row" title="${esc(tip)}">
          <div class="guard-lat-name">${esc(it.label)}</div>
          <div class="guard-lat-track">
            <div class="guard-lat-bar" style="width:${pct}%;background:${barCol}"></div>
          </div>
          <div class="guard-lat-ms">${ms} ms</div>
        </div>`;
    }).join('')}</div>`;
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
      const [roiResp, ctxResp, liveResp, stateResp] = await Promise.all([
        fetch('/api/roi/summary').then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
        fetch('/api/system/context-hud').then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
        fetch('/api/orch/live-board').then((r) => (r.ok ? r.json() : {})).catch(() => ({})),
        fetch('/api/orch/state').then((r) => (r.ok ? r.json() : {})).catch(() => ({}))
      ]);

      const roi = roiResp.summary || roiResp || {};
      const models = Array.isArray(roi.models) ? roi.models : [];

      // 1) 本轮上下文水位 (/api/system/context-hud)
      const ctxUsed = Math.max(0, Number(ctxResp.usedTokens ?? ctxResp.used ?? ctxResp.contextUsed ?? 0) || 0);
      const ctxMax = Math.max(1, Number(ctxResp.maxTokens ?? ctxResp.limit ?? ctxResp.contextLimit ?? 512000) || 512000);
      const ctxPctRaw = ctxResp.percent ?? ctxResp.pct ?? (ctxUsed / ctxMax) * 100;
      const ctxPct = Math.max(0, Math.min(100, Math.round(Number(ctxPctRaw) || 0)));
      const ctxBarCol = ctxPct >= 90 ? 'var(--err)' : (ctxPct >= 70 ? 'var(--warn)' : 'var(--indigo)');
      const ctxTxtCol = ctxPct >= 90 ? 'var(--err-txt)' : (ctxPct >= 70 ? 'var(--warn-txt)' : 'var(--indigo)');
      const cachePct = Math.round((Number(ctxResp.cachedRate || 0)) * 100);
      const ctxFootRight = ctxResp.available
        ? (en ? `Cache ${cachePct}%` : `缓存命中 ${cachePct}%`)
        : (en ? 'No active transcript' : '暂无活跃会话记录');

      // 2) 小时预算消耗 (/api/orch/live-board + /api/orch/state)
      const bg = liveResp?.budgetGuard || {};
      const workerCfg = stateResp?.config?.worker || {};
      const hourCap = Math.max(0, Number(workerCfg.budgetMaxTokensPerHour || 0));
      const hourUsed = Math.max(0, Number(bg.tokensLastHour ?? 0));
      const hasHardCap = hourCap > 0;
      const effectiveUsed = hasHardCap ? hourUsed : (hourUsed > 0 ? hourUsed : Number(roi.totals?.totalTokens || 0));
      const effectiveCap = hasHardCap ? hourCap : 200000;
      const budgetPct = Math.max(0, Math.min(100, Math.round((effectiveUsed / effectiveCap) * 100)));
      const budgetTripped = Boolean(bg.open);
      const budgetBarCol = (budgetTripped || budgetPct >= 85) ? 'var(--err)' : (budgetPct >= 60 ? 'var(--warn)' : 'var(--ok)');
      const budgetTxtCol = (budgetTripped || budgetPct >= 85) ? 'var(--err-txt)' : (budgetPct >= 60 ? 'var(--warn-txt)' : 'var(--ok-txt)');
      const budgetFootRight = budgetTripped
        ? (en ? 'Breaker Tripped' : '预算熔断中')
        : (hasHardCap
          ? (en ? `Fails ${bg.consecutiveFailures || 0}` : `连续失败 ${bg.consecutiveFailures || 0}`)
          : (en ? '200k ref (no hard cap)' : '参考 200k (未配硬上限)'));

      const traceItems = models
        .filter((m) => Number(m.avgLatencyMs || 0) > 0)
        .sort((a, b) => Number(b.avgLatencyMs) - Number(a.avgLatencyMs))
        .map((m) => ({
          providerId: m.providerId || '',
          label: m.model || m.providerId || 'default',
          ms: m.avgLatencyMs,
          calls: m.calls ?? 0,
          successRate: m.successRate ?? 100,
          ok: !m.circuitOpen && (m.successRate ?? 100) >= 70
        }));

      host.innerHTML = `
        <div class="viz-card" style="margin-bottom:0">
          <div class="viz-card-head" style="cursor:pointer" title="${en ? 'Click header to expand/collapse' : '点击标题栏展开/收起'}">
            <div class="viz-card-title">🩺 ${en ? 'Context & Budget' : '上下文与预算'}</div>
            <span class="viz-pill ${budgetTripped ? 'err' : 'ok'}">${budgetTripped ? (en ? 'FUSED' : '已熔断') : (en ? 'HEALTHY' : '正常')}</span>
          </div>
          <div class="guard-prog-list">
            ${buildProgressCardHtml({
              icon: '🧠',
              title: en ? 'Current Context' : '本轮上下文水位',
              pct: ctxPct,
              fraction: `${fmtTok(ctxUsed)} / ${fmtTok(ctxMax)}`,
              footRight: ctxFootRight,
              barColor: ctxBarCol,
              txtColor: ctxTxtCol
            })}
            ${buildProgressCardHtml({
              icon: '⏱️',
              title: en ? 'Hourly Budget' : '小时预算消耗',
              pct: budgetPct,
              fraction: `${fmtTok(effectiveUsed)} / ${fmtTok(effectiveCap)}`,
              footRight: budgetFootRight,
              barColor: budgetBarCol,
              txtColor: budgetTxtCol,
              badge: budgetTripped ? (en ? 'TRIPPED' : '熔断') : '',
              badgeCls: 'err'
            })}
          </div>
        </div>
        <div class="viz-card" style="margin-bottom:0">
          <div class="viz-card-head" style="cursor:pointer" title="${en ? 'Click header to expand/collapse' : '点击标题栏展开/收起'}">
            <div class="viz-card-title">⏱️ ${en ? 'Model Latency Waterfall' : '调用链路耗时瀑布图'}</div>
            <button type="button" class="btn ghost" id="guard-viz-refresh" style="padding:3px 9px;font-size:11px">🔄</button>
          </div>
          ${buildLatencyTableHtml(traceItems, en)}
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

  function getRadarAxes(en) {
    return [
      { key: 'clarity', lbl: en ? 'Clarity' : '清晰度', ang: -Math.PI / 2, lx: 130, ly: 40, anchor: 'middle' },
      { key: 'constraints', lbl: en ? 'Constraints' : '约束力', ang: 0, lx: 190, ly: 114, anchor: 'start' },
      { key: 'structure', lbl: en ? 'Structure' : '结构化', ang: Math.PI / 2, lx: 130, ly: 184, anchor: 'middle' },
      { key: 'efficiency', lbl: en ? 'Efficiency' : '精炼度', ang: Math.PI, lx: 70, ly: 114, anchor: 'end' }
    ];
  }

  function buildRadarSvg(a, b, en) {
    const cx = 130, cy = 110, R = 50;
    const axes = getRadarAxes(en);
    const pt = (val, ang) => {
      const r = (Math.max(0, Math.min(100, val)) / 100) * R;
      return `${(cx + r * Math.cos(ang)).toFixed(1)},${(cy + r * Math.sin(ang)).toFixed(1)}`;
    };
    const rings = [0.25, 0.5, 0.75, 1].map((f) => {
      const pts = axes.map((ax) => `${(cx + R * f * Math.cos(ax.ang)).toFixed(1)},${(cy + R * f * Math.sin(ax.ang)).toFixed(1)}`).join(' ');
      return `<polygon points="${pts}" fill="none" stroke="var(--border-top)" stroke-opacity="0.65" stroke-width="1" />`;
    }).join('');
    const polyA = axes.map((ax) => pt(a[ax.key], ax.ang)).join(' ');
    const polyB = axes.map((ax) => pt(b[ax.key], ax.ang)).join(' ');

    return `
      <svg viewBox="0 0 260 220" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Prompt A/B 4D Radar">
        ${rings}
        ${axes.map((ax) => `<line x1="${cx}" y1="${cy}" x2="${(cx + R * Math.cos(ax.ang)).toFixed(1)}" y2="${(cy + R * Math.sin(ax.ang)).toFixed(1)}" stroke="var(--border-top)" stroke-opacity="0.7" />`).join('')}
        <polygon points="${polyA}" fill="var(--indigo)" fill-opacity="0.22" stroke="var(--indigo)" stroke-width="2" />
        <polygon points="${polyB}" fill="var(--ok)" fill-opacity="0.24" stroke="var(--ok)" stroke-width="2" />
        ${axes.map((ax) => {
          const [axX, axY] = pt(a[ax.key], ax.ang).split(',');
          const [bxX, bxY] = pt(b[ax.key], ax.ang).split(',');
          return `<circle cx="${axX}" cy="${axY}" r="2.8" fill="var(--indigo)" /><circle cx="${bxX}" cy="${bxY}" r="2.8" fill="var(--ok)" />`;
        }).join('')}
        ${axes.map((ax) => `<text x="${ax.lx}" y="${ax.ly}" text-anchor="${ax.anchor}" font-size="12" font-weight="600" fill="var(--sub)">${esc(ax.lbl)}</text>`).join('')}
      </svg>`;
  }

  function buildPromptCmpBarsHtml(sa, sb, en) {
    const dims = getRadarAxes(en);
    return dims.map((d) => {
      const va = Math.round(Number(sa[d.key] || 0));
      const vb = Math.round(Number(sb[d.key] || 0));
      const diff = vb - va;
      const diffCls = diff > 0 ? 'up' : (diff < 0 ? 'down' : 'flat');
      const diffTxt = diff > 0 ? `+${diff}` : String(diff);
      return `
        <div class="prompt-cmp-item">
          <div class="prompt-cmp-head">
            <span class="prompt-cmp-name">${esc(d.lbl)}</span>
            <span class="prompt-cmp-vals">
              <span style="color:var(--indigo)">${va}</span>
              <span style="color:var(--dim)">→</span>
              <b style="color:var(--ok-txt)">${vb}</b>
              <span class="prompt-cmp-delta ${diffCls}">${diffTxt}</span>
            </span>
          </div>
          <div class="prompt-cmp-bars">
            <div class="prompt-cmp-track" title="A: ${va}"><div class="prompt-cmp-bar-a" style="width:${va}%"></div></div>
            <div class="prompt-cmp-track" title="B: ${vb}"><div class="prompt-cmp-bar-b" style="width:${vb}%"></div></div>
          </div>
        </div>`;
    }).join('');
  }

  function renderPromptRadar() {
    window.hagemiRefreshPromptRadar = renderPromptRadar;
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
    const zhDefaultA = '帮我重构一下这个模块的代码，让它更好维护。';
    const enDefaultA = 'Refactor this module so it is easier to maintain.';
    const zhDefaultB = '# 角色\n你是资深架构师。\n# 目标\n在不破坏外部 API 的前提下拆分核心路由模块。\n# 约束\n- 严禁引入第三方依赖\n- 输出 JSON 变更清单与回滚方案';
    const enDefaultB = '# Role\nYou are a senior software architect.\n# Goal\nSplit the core routing module without breaking public APIs.\n# Constraints\n- Never add third-party dependencies\n- Output a JSON change list and rollback plan';
    const defaultA = en ? enDefaultA : zhDefaultA;
    const defaultB = en ? enDefaultB : zhDefaultB;
    const prevA = host.querySelector('#pr-ta-a')?.value;
    const prevB = host.querySelector('#pr-ta-b')?.value;
    const aVal = (prevA == null || prevA === zhDefaultA || prevA === enDefaultA) ? defaultA : prevA;
    const bVal = (prevB == null || prevB === zhDefaultB || prevB === enDefaultB) ? defaultB : prevB;
    const sa = scorePrompt4D(aVal);
    const sb = scorePrompt4D(bVal);

    host.innerHTML = `
      <div class="viz-card-head">
        <div>
          <div class="viz-card-title">🕸️ ${en ? 'Prompt A/B 4D Quality Radar' : '提示词 A/B 四维质量对比雷达'}</div>
          <div class="viz-card-sub">${en ? 'Instant visual comparison across Clarity, Constraints, Structure & Token Efficiency.' : '即时对比优化前（紫蓝）与优化后（绿）在清晰度、约束力、结构化、精炼度四个维度的变化。'}</div>
        </div>
        <button type="button" class="btn ghost" id="pr-btn-eval" style="padding:4px 10px;font-size:12px">⚡ ${en ? 'Recalculate' : '实时评估'}</button>
      </div>
      <div class="prompt-radar-grid">
        <div class="prompt-radar-box">
          <div id="pr-svg-wrap" style="width:100%;display:flex;justify-content:center">${buildRadarSvg(sa, sb, en)}</div>
          <div class="prompt-radar-key">
            <span><b style="color:var(--indigo)">●</b> ${en ? 'Original (A)' : '优化前 (A)'}</span>
            <span><b style="color:var(--ok-txt)">●</b> ${en ? 'Optimized (B)' : '优化后 (B)'}</span>
          </div>
        </div>
        <div class="prompt-radar-legend">
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
            <div>
              <div style="font-size:11px;color:var(--indigo);font-weight:600;margin-bottom:4px">● ${en ? 'Original Prompt (A)' : '优化前 Prompt (A)'}</div>
              <textarea id="pr-ta-a" class="inp" rows="4" style="width:100%;font-size:11.5px">${esc(aVal)}</textarea>
            </div>
            <div>
              <div style="font-size:11px;color:var(--ok-txt);font-weight:600;margin-bottom:4px">● ${en ? 'Optimized Prompt (B)' : '优化后 Prompt (B)'}</div>
              <textarea id="pr-ta-b" class="inp" rows="4" style="width:100%;font-size:11.5px">${esc(bVal)}</textarea>
            </div>
          </div>
          <div id="pr-cmp-bars" class="prompt-cmp-list">${buildPromptCmpBarsHtml(sa, sb, en)}</div>
        </div>
      </div>`;

    const refreshScoresOnly = () => {
      const curEn = isEn();
      const curA = scorePrompt4D(host.querySelector('#pr-ta-a')?.value ?? '');
      const curB = scorePrompt4D(host.querySelector('#pr-ta-b')?.value ?? '');
      const svgWrap = host.querySelector('#pr-svg-wrap');
      const barsWrap = host.querySelector('#pr-cmp-bars');
      if (svgWrap) svgWrap.innerHTML = buildRadarSvg(curA, curB, curEn);
      if (barsWrap) barsWrap.innerHTML = buildPromptCmpBarsHtml(curA, curB, curEn);
    };

    host.querySelector('#pr-btn-eval')?.addEventListener('click', refreshScoresOnly);
    host.querySelector('#pr-ta-a')?.addEventListener('input', refreshScoresOnly);
    host.querySelector('#pr-ta-b')?.addEventListener('input', refreshScoresOnly);
  }

  function refreshByPerspective(p) {
    if (p === 'models') renderRoiCockpit();
    if (p === 'guard') renderGuardVisuals();
    if (p === 'prompt') renderPromptRadar();
  }

  function initAll() {
    renderRoiCockpit();
    renderGuardVisuals();
    renderPromptRadar();
    if (window.HagemiApp) {
      window.HagemiApp.on('perspective:changed', refreshByPerspective);
      window.HagemiApp.on('lang:changed', () => {
        renderRoiCockpit();
        renderGuardVisuals();
        renderPromptRadar();
      });
    }
    document.addEventListener('click', (ev) => {
      const tab = ev.target?.closest?.('.view-tab[data-perspective]');
      if (tab) refreshByPerspective(tab.dataset.perspective);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initAll);
  else setTimeout(initAll, 80);

  window.HagemiRoiViz = { renderRoiCockpit, renderGuardVisuals, renderPromptRadar };
})();
