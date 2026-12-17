/* assets/modules/pipeline-ui.js — Auto Review -> Plan -> Dispatch -> Hiss Audit -> Precipitate DAG UI */
(function () {
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const isEn = () => (document.documentElement.lang === 'en') || (typeof window.CUR_LANG !== 'undefined' && window.CUR_LANG === 'en');
  const notify = (msg, kind) => { if (typeof window.toast === 'function') window.toast(msg, kind || 'ok'); };

  const STAGES = [
    { key: 'review', zh: '多模型盲答评审', en: 'Blind Review', icon: '🗣️' },
    { key: 'plan', zh: '任务与边界拆解', en: 'Plan & Scope', icon: '📐' },
    { key: 'dispatch', zh: '异构模型派工', en: 'Auto Dispatch', icon: '🚀' },
    { key: 'audit', zh: '哈气对抗审计', en: 'Hiss Audit', icon: '🛡️' },
    { key: 'precipitate', zh: '规则记忆沉淀', en: 'Precipitate', icon: '📌' }
  ];

  const uiState = {
    pipelines: [],
    current: null,
    selectedStage: 'review',
    sse: null,
    collapsed: true
  };

  function statusColor(st) {
    if (st === 'done' || st === 'completed') return 'var(--ok)';
    if (st === 'running') return 'var(--indigo)';
    if (st === 'waiting_confirm' || st === 'waiting_approval') return 'var(--warn)';
    if (st === 'failed' || st === 'aborted') return 'var(--err)';
    return 'var(--border-top)';
  }

  function buildDagSvg(pipe, en) {
    const W = 720, H = 84;
    const nodeW = 122, nodeH = 54, gap = 20, startX = 14, y = 15;
    const stageArr = Array.isArray(pipe?.stages) ? pipe.stages : [];
    const stagesObj = Array.isArray(pipe?.stages)
      ? Object.fromEntries(stageArr.map(s => [s.id, s]))
      : (pipe?.stages || {});

    const connectors = STAGES.slice(0, -1).map((st, idx) => {
      const x1 = startX + idx * (nodeW + gap) + nodeW;
      const x2 = x1 + gap;
      const cy = y + nodeH / 2;
      const curSt = stagesObj[st.key]?.status || 'pending';
      const col = curSt === 'done' ? 'var(--ok)' : 'var(--border-top)';
      return `<line x1="${x1}" y1="${cy}" x2="${x2}" y2="${cy}" stroke="${col}" stroke-width="2.2" />
              <polygon points="${x2 - 5},${cy - 4} ${x2},${cy} ${x2 - 5},${cy + 4}" fill="${col}" />`;
    }).join('');

    const nodes = STAGES.map((st, idx) => {
      const x = startX + idx * (nodeW + gap);
      const info = stagesObj[st.key] || { status: 'pending' };
      const col = statusColor(info.status);
      const isSelected = uiState.selectedStage === st.key;
      const isRunning = info.status === 'running';
      const stLabel = info.status || 'pending';
      return `
        <g data-pipe-stage="${st.key}" style="cursor:pointer" class="${isRunning ? 'pipe-stage-pulse' : ''}">
          <rect x="${x}" y="${y}" width="${nodeW}" height="${nodeH}" rx="10"
            fill="var(--glass)" stroke="${isSelected ? 'var(--cyan)' : col}" stroke-width="${isSelected ? '2.4' : '1.6'}" />
          <text x="${x + 10}" y="${y + 22}" font-size="12" font-weight="700" fill="var(--txt)">${st.icon} ${esc(en ? st.en : st.zh)}</text>
          <circle cx="${x + 14}" cy="${y + 42}" r="4" fill="${col}" />
          <text x="${x + 24}" y="${y + 45}" font-size="10.5" font-family="var(--mono)" fill="var(--sub)">${esc(stLabel)}</text>
        </g>`;
    }).join('');

    return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Auto Pipeline 5-Stage DAG">${connectors}${nodes}</svg>`;
  }

  function buildAuditScoreboard(pipe, en) {
    const audit = pipe?.stages?.audit?.output;
    if (!audit) return '';
    const pass = Number(audit.passedChecks ?? audit.score ?? (audit.verdict === 'pass' ? 85 : 50));
    const warn = Number(audit.warnings?.length || 0) * 10;
    const fail = Number(audit.blockers?.length || 0) * 20;
    const total = Math.max(1, pass + warn + fail);
    const pW = Math.round((pass / total) * 100);
    const wW = Math.round((warn / total) * 100);
    const fW = Math.max(0, 100 - pW - wW);
    return `
      <div class="pipe-audit-bar">
        <div>
          <div style="font-size:11.5px;font-weight:700;color:var(--txt)">🛡️ ${en ? 'Hiss Adversarial Audit' : '哈气对抗红蓝审计记分牌'}</div>
          <div style="font-size:11px;color:var(--sub)">${esc(audit.summary || audit.verdict || '')}</div>
        </div>
        <span class="viz-pill ${audit.verdict === 'fail' ? 'err' : (audit.verdict === 'warn' ? 'warn' : 'ok')}">${esc(String(audit.verdict || 'reviewed').toUpperCase())}</span>
        <div>
          <div class="pipe-score-track">
            <div class="pipe-score-pass" style="width:${pW}%"></div>
            <div class="pipe-score-warn" style="width:${wW}%"></div>
            <div class="pipe-score-fail" style="width:${fW}%"></div>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--dim);margin-top:3px">
            <span>Pass ${pW}%</span><span>Warn ${wW}%</span><span>Block ${fW}%</span>
          </div>
        </div>
      </div>`;
  }

  function connectSse(id) {
    if (uiState.sse) { try { uiState.sse.close(); } catch {} uiState.sse = null; }
    if (!id) return;
    try {
      const es = new EventSource('/api/pipelines/' + encodeURIComponent(id) + '/events');
      es.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.pipeline) {
            uiState.current = msg.pipeline;
            const idx = uiState.pipelines.findIndex(p => p.id === msg.pipeline.id);
            if (idx >= 0) uiState.pipelines[idx] = msg.pipeline;
            else uiState.pipelines.unshift(msg.pipeline);
            render();
            if (['completed', 'failed', 'aborted'].includes(msg.pipeline.status)) {
              es.close();
              uiState.sse = null;
            }
          }
        } catch {}
      };
      es.onerror = () => { try { es.close(); } catch {} uiState.sse = null; };
      uiState.sse = es;
    } catch {}
  }

  function render() {
    const persp = document.getElementById('persp-cockpit');
    if (!persp) return;
    const container = persp.querySelector('.container') || persp;
    let host = document.getElementById('hagemi-auto-pipeline');
    if (!host) {
      host = document.createElement('div');
      host.id = 'hagemi-auto-pipeline';
      host.className = 'viz-card';
      container.prepend(host);
    }
    const en = isEn();
    const pipe = uiState.current;
    const savedTask = host.querySelector('#pipe-task-inp')?.value ?? (pipe?.task || '');
    const savedGated = host.querySelector('#pipe-chk-gated') ? host.querySelector('#pipe-chk-gated').checked : true;
    const savedDry = host.querySelector('#pipe-chk-dry') ? host.querySelector('#pipe-chk-dry').checked : true;

    const stageArr = Array.isArray(pipe?.stages) ? pipe.stages : [];
    const stageObj = Array.isArray(pipe?.stages)
      ? stageArr.find(s => s.id === uiState.selectedStage)
      : pipe?.stages?.[uiState.selectedStage];
    const stageDetail = stageObj
      ? JSON.stringify({ status: stageObj.status, startedAt: stageObj.startedAt, endedAt: stageObj.endedAt, output: stageObj.output || stageObj.error || null }, null, 2)
      : (en ? 'Select a stage node above after starting a pipeline to inspect its JSON output.' : '启动流水线后，点击上方任意 DAG 节点即可查看该阶段的详细评审/派工/审计产物。');

    const isActivePipe = pipe && ['running', 'waiting_confirm', 'waiting_approval'].includes(pipe.status);
    if (isActivePipe) uiState.collapsed = false;
    host.classList.toggle('viz-collapsed', uiState.collapsed);

    const statusBadge = pipe
      ? `<span class="viz-pill ${pipe.status === 'done' || pipe.status === 'completed' ? 'ok' : (pipe.status === 'waiting_confirm' || pipe.status === 'waiting_approval' ? 'warn' : (pipe.status === 'failed' || pipe.status === 'aborted' ? 'err' : ''))}">${esc(pipe.status)}</span>`
      : `<span class="viz-pill">${en ? 'Idle' : '就绪'}</span>`;

    host.innerHTML = `
      <div class="viz-card-head">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <div class="viz-card-title">🤖 ${en ? 'Auto Review → Dispatch → Hiss Audit Pipeline' : '全自动评审 → 派工 → 哈气审计流水线'}</div>
          ${statusBadge}
        </div>
        <button type="button" class="btn ghost" id="pipe-btn-toggle" style="padding:4px 10px;font-size:11.5px">${uiState.collapsed ? (en ? 'Expand ▾' : '展开 ▾') : (en ? 'Collapse ▴' : '收起 ▴')}</button>
      </div>
      <div class="viz-card-body">
        <div class="pipe-form">
          <textarea id="pipe-task-inp" class="inp" rows="2" placeholder="${en ? 'Describe an engineering goal to run through all 5 stages…' : '输入一个工程任务（例如：为登录模块增加速率限制与单测），驱动 5 阶段全自动闭环…'}">${esc(savedTask)}</textarea>
          <div class="pipe-controls">
            <button type="button" class="btn primary" id="pipe-btn-start" style="padding:5px 12px;font-size:12px">🚀 ${en ? 'Start Pipeline' : '启动全自动流水线'}</button>
            ${(pipe?.status === 'waiting_confirm' || pipe?.status === 'waiting_approval') ? `<button type="button" class="btn primary" id="pipe-btn-resume" style="padding:5px 12px;font-size:12px;background:var(--ok)">▶ ${en ? 'Approve & Dispatch' : '人工确认并放行派工'}</button>` : ''}
            ${isActivePipe ? `<button type="button" class="btn ghost" id="pipe-btn-abort" style="padding:5px 10px;font-size:12px;color:var(--err)">⏹ ${en ? 'Abort' : '紧急中止'}</button>` : ''}
            <label class="pipe-toggle"><input type="checkbox" id="pipe-chk-gated" ${savedGated ? 'checked' : ''} /> ${en ? 'Gated Approval' : '安全闸门'}</label>
            <label class="pipe-toggle"><input type="checkbox" id="pipe-chk-dry" ${savedDry ? 'checked' : ''} /> ${en ? 'Dry-Run' : 'Dry-Run 预演'}</label>
          </div>
        </div>
        <div class="pipe-dag-wrap">${buildDagSvg(pipe, en)}</div>
        ${buildAuditScoreboard(pipe, en)}
        <div class="pipe-detail-box">${esc(stageDetail)}</div>
        ${uiState.pipelines.length ? `
          <div class="pipe-history">
            ${uiState.pipelines.slice(0, 6).map(p => `<button type="button" class="pipe-hist-chip ${pipe?.id === p.id ? 'active' : ''}" data-pipe-id="${esc(p.id)}">${esc(String(p.task || p.id).slice(0, 22))} · ${esc(p.status)}</button>`).join('')}
          </div>` : ''}
      </div>`;

    host.querySelector('#pipe-btn-toggle')?.addEventListener('click', () => {
      uiState.collapsed = !uiState.collapsed;
      host.classList.toggle('viz-collapsed', uiState.collapsed);
      const btn = host.querySelector('#pipe-btn-toggle');
      if (btn) btn.textContent = uiState.collapsed ? (en ? 'Expand ▾' : '展开 ▾') : (en ? 'Collapse ▴' : '收起 ▴');
    });

    host.querySelectorAll('[data-pipe-stage]').forEach(el => {
      el.addEventListener('click', () => {
        uiState.selectedStage = el.getAttribute('data-pipe-stage');
        render();
      });
    });
    host.querySelectorAll('[data-pipe-id]').forEach(btn => {
      btn.addEventListener('click', () => {
        const found = uiState.pipelines.find(p => p.id === btn.dataset.pipeId);
        if (found) {
          uiState.current = found;
          render();
          if (['running', 'waiting_approval'].includes(found.status)) connectSse(found.id);
        }
      });
    });
    host.querySelector('#pipe-btn-start')?.addEventListener('click', async () => {
      const task = host.querySelector('#pipe-task-inp')?.value?.trim();
      if (!task) return notify(en ? 'Please enter a task first' : '请先输入任务描述', 'err');
      const gated = host.querySelector('#pipe-chk-gated')?.checked !== false;
      const dryRunDispatch = host.querySelector('#pipe-chk-dry')?.checked !== false;
      try {
        const r = await fetch('/api/pipelines/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ task, gated, dryRunDispatch })
        });
        const j = await r.json();
        if (!r.ok || !j.ok) throw new Error(j.error || 'Failed to start pipeline');
        uiState.current = j.pipeline;
        uiState.selectedStage = 'review';
        uiState.pipelines = [j.pipeline, ...uiState.pipelines.filter(x => x.id !== j.pipeline.id)];
        render();
        connectSse(j.pipeline.id);
        notify(en ? 'Pipeline started' : '全自动流水线已启动，正在推流节点进度');
      } catch (e) { notify(e.message, 'err'); }
    });
    host.querySelector('#pipe-btn-resume')?.addEventListener('click', async () => {
      if (!uiState.current) return;
      try {
        const r = await fetch('/api/pipelines/' + encodeURIComponent(uiState.current.id) + '/resume', { method: 'POST', body: '{}' });
        const j = await r.json();
        if (!r.ok || !j.ok) throw new Error(j.error || 'Resume failed');
        uiState.current = j.pipeline;
        render();
        connectSse(j.pipeline.id);
        notify(en ? 'Approved — continuing to Dispatch & Audit' : '已人工放行，继续执行异构派工与哈气审计');
      } catch (e) { notify(e.message, 'err'); }
    });
    host.querySelector('#pipe-btn-abort')?.addEventListener('click', async () => {
      if (!uiState.current) return;
      try {
        const r = await fetch('/api/pipelines/' + encodeURIComponent(uiState.current.id) + '/abort', { method: 'POST', body: '{}' });
        const j = await r.json();
        if (j.pipeline) uiState.current = j.pipeline;
        render();
        notify(en ? 'Pipeline aborted' : '已紧急中止流水线', 'warn');
      } catch (e) { notify(e.message, 'err'); }
    });
  }

  async function loadPipelines() {
    try {
      const r = await fetch('/api/pipelines');
      const j = await r.json();
      if (j.ok && Array.isArray(j.pipelines)) {
        uiState.pipelines = j.pipelines;
        if (!uiState.current && j.pipelines.length) uiState.current = j.pipelines[0];
      }
    } catch {}
    render();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', loadPipelines);
  else setTimeout(loadPipelines, 120);

  window.HagemiPipelineUI = { refresh: loadPipelines };
})();
