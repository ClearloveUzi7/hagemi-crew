/* assets/modules/pipeline-ui.js — Auto Review -> Plan -> Dispatch -> Hiss Audit -> Precipitate HTML Stepper UI */
(function () {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const isEn = () => (document.documentElement.lang === 'en') || (typeof window.CUR_LANG !== 'undefined' && window.CUR_LANG === 'en');
  const notify = (msg, kind) => { if (typeof window.toast === 'function') window.toast(msg, kind || 'ok'); };

  const STAGES = [
    { key: 'review', zh: '1. 评审', en: '1. Review', subZh: '多模型盲答', subEn: 'Blind Review' },
    { key: 'plan', zh: '2. 方案', en: '2. Plan', subZh: '任务与边界', subEn: 'Plan & Scope' },
    { key: 'dispatch', zh: '3. 派工', en: '3. Dispatch', subZh: '异构模型执行', subEn: 'Auto Dispatch' },
    { key: 'audit', zh: '4. 审计', en: '4. Audit', subZh: '哈气对抗终审', subEn: 'Hiss Audit' },
    { key: 'precipitate', zh: '5. 沉淀', en: '5. Precipitate', subZh: '规则记忆归档', subEn: 'Precipitate' }
  ];

  const uiState = {
    pipelines: [],
    current: null,
    selectedStage: 'review',
    sse: null,
    collapsed: true
  };

  function getStagesMap(pipe) {
    if (!pipe || !pipe.stages) return {};
    if (Array.isArray(pipe.stages)) {
      return Object.fromEntries(pipe.stages.filter(Boolean).map((s) => [s.id || s.key, s]));
    }
    return pipe.stages;
  }

  function stageStatusInfo(st, en) {
    if (st === 'done' || st === 'completed') return { cls: 'st-done', label: en ? 'Done' : '已完成' };
    if (st === 'running') return { cls: 'st-running', label: en ? 'Running' : '进行中' };
    if (st === 'waiting_confirm' || st === 'waiting_approval') return { cls: 'st-waiting', label: en ? 'Waiting' : '待放行' };
    if (st === 'failed' || st === 'aborted') return { cls: 'st-failed', label: en ? 'Failed' : '失败' };
    if (st === 'skipped') return { cls: 'st-skipped', label: en ? 'Skipped' : '已跳过' };
    return { cls: 'st-pending', label: en ? 'Pending' : '待执行' };
  }

  function formatDuration(ms) {
    const n = Number(ms || 0);
    if (!n || n <= 0) return '';
    return n >= 1000 ? `${(n / 1000).toFixed(1)}s` : `${Math.round(n)}ms`;
  }

  function buildStepperHtml(pipe, en) {
    const stagesObj = getStagesMap(pipe);
    const items = STAGES.map((st, idx) => {
      const info = stagesObj[st.key] || { status: 'pending' };
      const stVal = info.status || 'pending';
      const stMeta = stageStatusInfo(stVal, en);
      const isSelected = uiState.selectedStage === st.key;
      const dur = formatDuration(info.durationMs);
      const subText = info.summary || info.error || (en ? st.subEn : st.subZh);
      const tip = `${en ? st.en : st.zh} · ${stMeta.label}${dur ? ` (${dur})` : ''}\n${subText}`;
      const conn = idx < STAGES.length - 1
        ? `<div class="pipe-connector ${stVal === 'done' || stVal === 'completed' ? 'is-done' : ''}" aria-hidden="true"></div>`
        : '';

      return `
        <button type="button" class="pipe-step-card ${stMeta.cls} ${isSelected ? 'is-selected' : ''}" data-pipe-stage="${esc(st.key)}" title="${esc(tip)}">
          <div class="pipe-step-top">
            <span class="pipe-step-title">${esc(en ? st.en : st.zh)}</span>
          </div>
          <div class="pipe-step-meta">
            <span class="pipe-step-badge"><span class="dot"></span>${esc(stMeta.label)}</span>
            ${dur ? `<span class="pipe-step-dur">${esc(dur)}</span>` : ''}
          </div>
          <div class="pipe-step-sub">${esc(subText)}</div>
        </button>${conn}`;
    }).join('');

    return `<div class="pipe-stepper-wrap"><div class="pipe-stepper" role="tablist" aria-label="Auto Pipeline 5-Step Stepper">${items}</div></div>`;
  }

  function buildAuditScoreboard(pipe, en) {
    const stagesObj = getStagesMap(pipe);
    const auditStage = stagesObj.audit;
    const audit = auditStage?.output;
    if (!audit) return '';

    const findings = Array.isArray(audit.findings) ? audit.findings : [];
    const p0Count = findings.filter((f) => String(f?.severity || '').toUpperCase() === 'P0').length;
    const blockers = Number(audit.blockers?.length || p0Count || (audit.verdict === 'REJECT_WITH_HISS' ? 1 : 0));
    const warnings = Number(audit.warnings?.length || Math.max(0, findings.length - p0Count));
    const verdictRaw = String(audit.verdict || '').toUpperCase();
    const isFail = verdictRaw === 'FAIL' || verdictRaw === 'REJECT_WITH_HISS';
    const isWarn = !isFail && (verdictRaw === 'WARN' || warnings > 0);
    const passWeight = Number(audit.passedChecks ?? audit.score ?? (isFail ? 35 : (isWarn ? 70 : 90)));
    const warnWeight = warnings * 12;
    const failWeight = blockers * 25;
    const total = Math.max(1, passWeight + warnWeight + failWeight);
    const pW = Math.round((passWeight / total) * 100);
    const wW = Math.round((warnWeight / total) * 100);
    const fW = Math.max(0, 100 - pW - wW);
    const pillCls = isFail ? 'err' : (isWarn ? 'warn' : 'ok');
    const summaryTxt = audit.summary || auditStage?.summary || (audit.auditor ? `${en ? 'Auditor' : '审计模型'}: ${audit.auditor}` : '');

    return `
      <div class="pipe-audit-bar">
        <div>
          <div style="font-size:12px;font-weight:700;color:var(--txt)">🛡️ ${en ? 'Hiss Adversarial Audit' : '哈气对抗红蓝审计记分牌'}</div>
          <div style="font-size:11px;color:var(--sub);margin-top:2px">${esc(summaryTxt)}</div>
        </div>
        <span class="viz-pill ${pillCls}">${esc(verdictRaw || 'REVIEWED')}</span>
        <div>
          <div class="pipe-score-track">
            <div class="pipe-score-pass" style="width:${pW}%"></div>
            <div class="pipe-score-warn" style="width:${wW}%"></div>
            <div class="pipe-score-fail" style="width:${fW}%"></div>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:10.5px;color:var(--dim);margin-top:3px;font-family:var(--mono)">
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
            const idx = uiState.pipelines.findIndex((p) => p.id === msg.pipeline.id);
            if (idx >= 0) uiState.pipelines[idx] = msg.pipeline;
            else uiState.pipelines.unshift(msg.pipeline);
            render();
            if (['done', 'completed', 'failed', 'aborted'].includes(msg.pipeline.status)) {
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

    const stagesMap = getStagesMap(pipe);
    const stageObj = stagesMap[uiState.selectedStage];
    const selectedMeta = STAGES.find((s) => s.key === uiState.selectedStage) || STAGES[0];
    const stageDetail = stageObj
      ? JSON.stringify({
          stage: en ? selectedMeta.en : selectedMeta.zh,
          status: stageObj.status,
          startedAt: stageObj.startedAt,
          endedAt: stageObj.endedAt,
          durationMs: stageObj.durationMs,
          summary: stageObj.summary || undefined,
          output: stageObj.output || stageObj.error || null
        }, null, 2)
      : (en
          ? 'Start a pipeline and click any step card above to inspect its stage output JSON.'
          : '启动流水线后，点击上方任意步骤卡片即可查看该阶段的详细 JSON 产物。');

    const isActivePipe = pipe && ['running', 'waiting_confirm', 'waiting_approval'].includes(pipe.status);
    if (isActivePipe) uiState.collapsed = false;
    host.classList.toggle('viz-collapsed', uiState.collapsed);

    const statusBadge = pipe
      ? `<span class="viz-pill ${pipe.status === 'done' || pipe.status === 'completed' ? 'ok' : (pipe.status === 'waiting_confirm' || pipe.status === 'waiting_approval' ? 'warn' : (pipe.status === 'failed' || pipe.status === 'aborted' ? 'err' : ''))}">${esc(pipe.status)}</span>`
      : `<span class="viz-pill">${en ? 'Idle' : '就绪'}</span>`;

    host.innerHTML = `
      <div class="viz-card-head" style="cursor:pointer" title="${en ? 'Click header to expand/collapse' : '点击标题栏展开/收起'}">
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
            <button type="button" class="btn primary" id="pipe-btn-start" style="padding:5px 14px;font-size:12px">🚀 ${en ? 'Start' : '启动'}</button>
            ${(pipe?.status === 'waiting_confirm' || pipe?.status === 'waiting_approval') ? `<button type="button" class="btn ok" id="pipe-btn-resume" style="padding:5px 14px;font-size:12px">▶ ${en ? 'Approve' : '放行'}</button>` : ''}
            ${isActivePipe ? `<button type="button" class="btn err" id="pipe-btn-abort" style="padding:5px 12px;font-size:12px">⏹ ${en ? 'Abort' : '中止'}</button>` : ''}
            <label class="pipe-toggle"><input type="checkbox" id="pipe-chk-gated" ${savedGated ? 'checked' : ''} /> ${en ? 'Gated Approval' : '安全闸门'}</label>
            <label class="pipe-toggle"><input type="checkbox" id="pipe-chk-dry" ${savedDry ? 'checked' : ''} /> ${en ? 'Dry-Run' : 'Dry-Run 预演'}</label>
          </div>
        </div>
        ${buildStepperHtml(pipe, en)}
        ${buildAuditScoreboard(pipe, en)}
        <pre class="pipe-detail-box">${esc(stageDetail)}</pre>
        ${uiState.pipelines.length ? `
          <div class="pipe-history">
            ${uiState.pipelines.slice(0, 6).map((p) => `<button type="button" class="pipe-hist-chip ${pipe?.id === p.id ? 'active' : ''}" data-pipe-id="${esc(p.id)}" title="${esc(p.task || p.id)}">${esc(String(p.task || p.id).slice(0, 26))} · ${esc(p.status)}</button>`).join('')}
          </div>` : ''}
      </div>`;

    const togglePipeCollapse = () => {
      uiState.collapsed = !uiState.collapsed;
      host.classList.toggle('viz-collapsed', uiState.collapsed);
      const btn = host.querySelector('#pipe-btn-toggle');
      if (btn) btn.textContent = uiState.collapsed ? (en ? 'Expand ▾' : '展开 ▾') : (en ? 'Collapse ▴' : '收起 ▴');
    };
    host.querySelector('.viz-card-head')?.addEventListener('click', (ev) => {
      if (ev.target && ev.target.closest && ev.target.closest('button, a, input, select, label')) return;
      togglePipeCollapse();
    });
    host.querySelector('#pipe-btn-toggle')?.addEventListener('click', togglePipeCollapse);

    host.querySelectorAll('[data-pipe-stage]').forEach((el) => {
      el.addEventListener('click', () => {
        uiState.selectedStage = el.getAttribute('data-pipe-stage');
        render();
      });
    });

    host.querySelectorAll('[data-pipe-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const found = uiState.pipelines.find((p) => p.id === btn.dataset.pipeId);
        if (found) {
          uiState.current = found;
          render();
          if (['running', 'waiting_confirm', 'waiting_approval'].includes(found.status)) connectSse(found.id);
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
        uiState.pipelines = [j.pipeline, ...uiState.pipelines.filter((x) => x.id !== j.pipeline.id)];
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

  function init() {
    loadPipelines();
    if (window.HagemiApp) {
      window.HagemiApp.on('lang:changed', () => render());
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else setTimeout(init, 120);

  window.HagemiPipelineUI = { refresh: loadPipelines };
})();
