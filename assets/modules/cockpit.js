// Extracted from stitu_console.html (Wave 3): Execution Cockpit, Safety Gates, Traces, Recipes & Prompt Studio

/* ===== 执行控制台：高危红线闸门分层切换 ===== */
$('#flow-mode').addEventListener('change', (e) => {
  const m = e.target.value;
  const bar = $('#gate-layer-bar');
  if (m === 'readonly') {
    bar.className = 'gate-strip';
    bar.innerHTML = '<span>● 安全闸门：当前为 <b>readonly</b> 只读沙箱模式（自动推进，零文件修改风险）</span><span class="tag ok">SAFE · READONLY</span>';
  } else {
    bar.className = 'gate-strip danger';
    bar.innerHTML = `<span>⚠ 高危红线闸门已激活：<b>${esc(m)}</b> 模式允许${m === 'full' ? '修改文件并执行终端命令' : '真实写入/修改工作区文件'}，执行前将强制校验路径白名单并弹窗确认</span><span class="tag warn">REDLINE · ${esc(m.toUpperCase())}</span>`;
  }
});

$('#flow-model').addEventListener('change', (e) => {
  $('#cockpit-model-capsule').textContent = '主力模型 · ' + (e.target.value.trim() || 'default');
});
$('#btn-direct-dispatch-jump').addEventListener('click', () => {
  $('#flow-dispatch-card')?.scrollIntoView({ behavior: 'smooth' });
});

/* ===== 本地 + 服务端 Trace 记录 ===== */
const TRACE_HISTORY = [];
let SELECTED_TRACE_IDX = 0;

function renderChainHTML(chain) {
  if (!Array.isArray(chain) || !chain.length) return '';
  return `<div class="chain-bar"><span class="dim">执行链路:</span>${chain.map((n, i) =>
    `${i > 0 ? '<span class="dim">→</span>' : ''}<span class="chain-pill"><b>${esc(domainLabel(n.source))}</b><span>${esc(n.action)}</span></span>`
  ).join('')}</div>`;
}

function recordTrace(entry) {
  TRACE_HISTORY.unshift({ ts: new Date().toLocaleTimeString(), ...entry });
  $('#trace-count').textContent = TRACE_HISTORY.length + ' 条记录';
  renderTraceTree();
}

function renderTraceTree() {
  const box = $('#trace-tree-list');
  if (!TRACE_HISTORY.length) return;
  box.innerHTML = TRACE_HISTORY.map((t, idx) => `
    <div class="trace-row ${idx === SELECTED_TRACE_IDX ? 'active' : ''}" data-tidx="${idx}">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
        <b style="font-family:var(--mono);font-size:12px">${esc(t.tool)}</b>
        <span class="tag ${t.ok ? 'ok' : 'err'}">${t.ok ? 'OK' : 'FAIL'}</span>
      </div>
      <div class="dim" style="margin-top:3px">${esc(t.ts)} · ${t.ms ?? 0}ms · traceId=${esc(t.traceId || '-')}</div>
    </div>`).join('');
  box.querySelectorAll('.trace-row').forEach(row => row.addEventListener('click', () => {
    SELECTED_TRACE_IDX = Number(row.dataset.tidx);
    renderTraceTree();
    showTraceDetail(SELECTED_TRACE_IDX);
  }));
  showTraceDetail(SELECTED_TRACE_IDX);
}

function showTraceDetail(idx) {
  const t = TRACE_HISTORY[idx];
  if (!t) return;
  $('#trace-detail-header').innerHTML = `<b>${esc(t.tool)}</b> · traceId=<code>${esc(t.traceId || '-')}</code> · 耗时 ${t.ms ?? 0}ms`;
  $('#trace-detail-chain').innerHTML = renderChainHTML(t.chain);
  $('#trace-detail-json').textContent = JSON.stringify(t.payload, null, 2);
  const showPrecip = !t.ok || t.healed || (Array.isArray(t.chain) && t.chain.length > 1);
  $('#precipitate-box').style.display = showPrecip ? 'flex' : 'none';
}

$('#btn-quick-precipitate').addEventListener('click', () => {
  const t = TRACE_HISTORY[SELECTED_TRACE_IDX];
  const summary = t ? `排查经验 (${t.tool}): ${t.detail || '注意输入路径与前置校验'}` : '';
  switchPerspective('experts');
  $('#rule-content').value = summary;
  $('#rule-content').focus();
  toast('已跳转至规则沉淀区并预填经验模板');
});

$('#btn-trace-to-prompt')?.addEventListener('click', () => {
  const t = TRACE_HISTORY[SELECTED_TRACE_IDX];
  if (!t) return;
  const rawTask = t.detail || t.tool || '执行任务';
  const errInfo = t.payload?.error || (t.chain || []).map(c => `${c.source}:${c.action}`).join(' -> ');
  $('#po-raw-input').value = `任务目标：${rawTask}\n历史执行轨迹：${errInfo}`;
  $('#po-feedback').value = `上一轮执行在 [${t.tool}] 环节出现异常（${String(errInfo).slice(0, 120)}），请补充针对性的前置校验、边界防呆与分步约束，避免再次失败。`;
  switchPerspective('prompt');
  toast('已将 Trace 报错上下文导入提示词优化，点击编译即可重构！');
});

async function refreshTraces() {
  try {
    const r = await API.traces();
    const srv = r.traces || [];
    $('#trace-count').textContent = `本地 ${TRACE_HISTORY.length} / 服务端 ${srv.length}`;
    if (!TRACE_HISTORY.length && srv.length) {
      srv.slice(-15).reverse().forEach(s => {
        TRACE_HISTORY.push({
          ts: s.nodes?.[0]?.ts?.slice(11, 19) || '-',
          tool: s.nodes?.[0]?.action || s.traceId,
          ok: true,
          ms: 0,
          traceId: s.traceId,
          chain: s.nodes || [],
          payload: s,
        });
      });
      renderTraceTree();
    }
  } catch {}
}
$('#btn-refresh-traces').addEventListener('click', refreshTraces);

/* ===== 执行控制台 3 步联动逻辑 ===== */
$('#btn-recommend').addEventListener('click', async () => {
  const task = $('#flow-task').value.trim();
  if (!task) { toast('请先输入任务描述', 'err'); return; }
  $('#flow-status').className = 'tag ice';
  $('#flow-status').textContent = '匹配中…';
  $('#step-node-1').classList.add('running');
  const t0 = performance.now();
  try {
    const r = await API.callTool('so_agency_recommend_experts', { task, limit: 6 });
    const ms = r.durationMs ?? Math.round(performance.now() - t0);
    recordTrace({ tool: 'so_agency_recommend_experts', ok: !!r.ok, ms, traceId: r.traceId, detail: task.slice(0, 30), chain: r.causalChain, payload: r });
    const txt = extractText(r.result);
    let o = {};
    try { o = JSON.parse(txt); } catch {}
    const experts = o.experts || [];
    $('#flow-status').className = 'tag ok';
    $('#flow-status').textContent = `已匹配 ${experts.length} 位哈基米`;
    $('#step-node-1').className = 'step-node done';
    if (!experts.length) {
      $('#flow-reco').innerHTML = `<pre class="term">${esc(txt)}</pre>`;
      return;
    }
    $('#flow-reco').innerHTML = `<div class="expert-grid">${experts.map(e => {
      const slug = e.slug || e.name || '';
      const nm = e.name || slug;
      return `<div class="agent-card" data-pick-slug="${esc(slug)}">
        <div class="agent-avatar">${avatarNode(slug, `${nm} ${e.division || ''}`)}</div>
        <div class="agent-info">
          <div class="agent-name">${esc(nm)}</div>
          <div class="agent-slug">${esc(slug)}</div>
          <div class="agent-desc">${esc(e.reason || e.description || '')}</div>
        </div>
      </div>`;
    }).join('')}</div>`;
    $$('#flow-reco [data-pick-slug]').forEach(el => el.addEventListener('click', () => {
      $('#flow-slug').value = el.dataset.pickSlug;
      toast('已选定哈基米：' + el.dataset.pickSlug);
    }));
  } catch (e) {
    $('#flow-status').className = 'tag err';
    $('#flow-status').textContent = '匹配失败';
    $('#step-node-1').className = 'step-node';
    toast(e.message, 'err');
  }
});

let LAST_EXPERT_ADVICE = null;
function attachAdviceToWorker(slug, task, text) {
  LAST_EXPERT_ADVICE = { slug, task, text };
  if (task && !$('#flow-task').value.trim()) $('#flow-task').value = task;
  $('#flow-handoff-banner').style.display = 'block';
  $('#flow-handoff-meta').textContent = `哈基米=${slug} · 已注入 ${text.length} 字符诊断上下文`;
  switchPerspective('cockpit');
  setTimeout(() => $('#flow-dispatch-card')?.scrollIntoView({ behavior: 'smooth' }), 60);
  toast('已将哈基米 [' + slug + '] 方案注入 Step 03 执行台');
}

$('#btn-flow-summon').addEventListener('click', async () => {
  const slug = $('#flow-slug').value.trim();
  const task = $('#flow-summon-task').value.trim() || $('#flow-task').value.trim();
  if (!slug) { toast('请先选择或填写哈基米标识', 'err'); return; }
  const btn = $('#btn-flow-summon');
  btn.disabled = true;
  $('#flow-summon-status').className = 'tag ice';
  $('#flow-summon-status').textContent = '会诊中…';
  $('#step-node-2').classList.add('running');
  const t0 = performance.now();
  try {
    const r = await API.callTool('so_agency_summon_expert', task ? { expert: slug, task } : { expert: slug });
    const ms = r.durationMs ?? Math.round(performance.now() - t0);
    const outTxt = extractText(r.result) || JSON.stringify(r.result ?? { error: r.error }, null, 2);
    $('#flow-summon-status').className = 'tag ' + (r.ok ? 'ok' : 'err');
    $('#flow-summon-status').textContent = r.ok ? '会诊完成' : '失败';
    $('#flow-out').textContent = outTxt;
    $('#step-node-2').className = r.ok ? 'step-node done' : 'step-node';
    if (r.ok) $('#btn-flow-handoff').disabled = false;
    recordTrace({ tool: 'so_agency_summon_expert', ok: !!r.ok, ms, traceId: r.traceId, detail: slug, chain: r.causalChain, payload: r });
  } catch (e) {
    $('#flow-summon-status').className = 'tag err';
    $('#flow-summon-status').textContent = '错误';
    $('#flow-out').textContent = e.message;
  } finally {
    btn.disabled = false;
  }
});

$('#btn-flow-handoff').addEventListener('click', () => {
  const txt = $('#flow-out').textContent || '';
  if (!txt || txt.startsWith('//')) return;
  attachAdviceToWorker($('#flow-slug').value.trim() || 'expert', $('#flow-summon-task').value.trim() || $('#flow-task').value.trim(), txt);
});
$('#btn-flow-clear-handoff').addEventListener('click', () => {
  LAST_EXPERT_ADVICE = null;
  $('#flow-handoff-banner').style.display = 'none';
});

$('#btn-flow-dispatch').addEventListener('click', async () => {
  let task = $('#flow-summon-task').value.trim() || $('#flow-task').value.trim();
  if (!task) { toast('请先输入任务描述', 'err'); return; }
  if (LAST_EXPERT_ADVICE?.text) {
    task += `\n\n[前置哈基米会诊方案 · ${LAST_EXPERT_ADVICE.slug}]\n${LAST_EXPERT_ADVICE.text.slice(0, 2200)}`;
  }
  const cwd = $('#flow-cwd').value.trim();
  if (!cwd) { toast('请填写工作目录 cwd', 'err'); return; }
  const mode = $('#flow-mode').value;
  if (mode !== 'readonly') {
    if (!confirm(`高危红线确认：当前 mode=${mode} 将允许真实修改文件${mode === 'full' ? '并执行终端命令' : ''}，确认放行？`)) return;
  }
  const args = {
    task,
    cwd,
    mode,
    profile: $('#flow-profile').value,
    maxSteps: Number($('#flow-maxsteps').value) || 6,
    autoHeal: !!$('#flow-auto-heal').checked,
  };
  const prov = $('#flow-provider').value.trim(); if (prov) args.provider = prov;
  const mdl = $('#flow-model').value.trim(); if (mdl) args.model = mdl;
  const healMdl = $('#flow-heal-model').value.trim(); if (healMdl) args.healModel = healMdl;
  const allowed = $('#flow-allowed').value.trim(); if (allowed) args.allowedPaths = allowed.split(',').map(s => s.trim()).filter(Boolean);
  const effort = ($('#flow-effort')?.value || '').trim(); if (effort) args.reasoningEffort = effort;
  const verify = $('#flow-verify').value.trim(); if (verify) args.verifyCommand = verify;

  const btn = $('#btn-flow-dispatch');
  btn.disabled = true;
  $('#flow-dispatch-status').className = 'tag ice';
  $('#flow-dispatch-status').textContent = '执行中…';
  $('#step-node-3').classList.add('running');
  $('#heal-brain-badge').style.display = 'none';
  $('#flow-dispatch-chain').innerHTML = '';
  $('#flow-dispatch-out').textContent = '// 正在调起沙箱执行手（已启用失败自愈闭环）…';

  const t0 = performance.now();
  try {
    const r = await API.callTool('so_worker_execute', args);
    const ms = r.durationMs ?? Math.round(performance.now() - t0);
    recordTrace({ tool: 'so_worker_execute', ok: !!r.ok, ms, traceId: r.traceId, healed: r.healed, detail: `${mode}:${task.slice(0, 24)}`, chain: r.causalChain, payload: r });
    if (r.causalChain?.length) $('#flow-dispatch-chain').innerHTML = renderChainHTML(r.causalChain);

    if (r.healed || r.healing?.escalated) {
      const hb = $('#heal-brain-badge');
      hb.style.display = 'inline-flex';
      hb.className = 'tag brain-badge';
      hb.textContent = r.switchedModel ? `换模型重试 ×1 → ${r.switchedModel}` : '换模型重试 ×1 + 哈基米会诊';
      const cap = $('#cockpit-model-capsule');
      cap.className = 'tag brain-badge';
      if (r.switchedModel) cap.textContent = '主力模型(已升维) · ' + r.switchedModel;
    }

    const txt = extractText(r.result);
    let o = {};
    try { o = JSON.parse(txt); } catch {}
    $('#flow-dispatch-status').className = 'tag ' + (r.ok ? 'ok' : 'err');
    $('#flow-dispatch-status').textContent = r.ok ? `完成 · ${o.steps ?? '-'} 步` : '执行受阻/失败';
    $('#step-node-3').className = r.ok ? 'step-node done' : 'step-node';
    $('#flow-dispatch-out').textContent = o.runId
      ? `runId=${o.runId} | 模型=${o.model || mdl} | 状态=${o.status} | tokens=${o.usage?.totalTokens ?? '-'}\n摘要: ${o.summary || ''}\n\n${JSON.stringify(o, null, 2)}`
      : (txt || JSON.stringify(r, null, 2));
  } catch (e) {
    $('#flow-dispatch-status').className = 'tag err';
    $('#flow-dispatch-status').textContent = '失败';
    if (e.data?.causalChain) $('#flow-dispatch-chain').innerHTML = renderChainHTML(e.data.causalChain);
    if (e.data?.healing?.escalated) {
      const hb = $('#heal-brain-badge');
      hb.style.display = 'inline-flex';
      hb.className = 'tag brain-badge';
      hb.textContent = '已触发哈基米诊断';
    }
    $('#flow-dispatch-out').textContent = JSON.stringify(e.data || { error: e.message }, null, 2);
    recordTrace({ tool: 'so_worker_execute', ok: false, ms: Math.round(performance.now() - t0), traceId: e.data?.traceId, detail: e.message, chain: e.data?.causalChain, payload: e.data || e.message });
  } finally {
    btn.disabled = false;
    refreshHealth();
  }
});

/* ===== 场景工作流模式 ===== */
const PRESET_DEFS = [
  { id: 'frontend-polish', label: '前端精修', tier: 'fast', desc: '仅保留 *.tsx / *.css / *.html 前端规则，裁剪无关后端约束' },
  { id: 'large-refactor', label: '大型重构', tier: 'strong-reasoning', desc: '开放全量 20 项能力与全量规则，锁定强推理模型档位' },
  { id: 'quick-fix', label: '快速修复', tier: 'fast', desc: '最小规则集（仅错误处理），极速定位与单点修复' },
  { id: 'security-audit', label: '安全审计', tier: 'strong-reasoning', desc: '强制只读模式拦截写盘，仅保留安全与凭据红线规则' },
];

let ACTIVE_PRESET_ID = '';
function renderPresetTiles(activeId) {
  ACTIVE_PRESET_ID = activeId || '';
  $('#preset-grid').innerHTML = PRESET_DEFS.map(p => `
    <div class="preset-tile ${ACTIVE_PRESET_ID === p.id ? 'active' : ''}" data-preset-id="${p.id}">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:4px">
        <b style="font-size:13px">${p.label}</b>
        <span class="tag ${ACTIVE_PRESET_ID === p.id ? 'ice' : ''}">${p.tier}</span>
      </div>
      <div class="muted">${p.desc}</div>
    </div>`).join('');
  $$('[data-preset-id]').forEach(el => el.addEventListener('click', () => {
    const pid = el.dataset.presetId;
    applyPreset(ACTIVE_PRESET_ID === pid ? '' : pid);
  }));
}

async function applyPreset(id) {
  try {
    const r = await API.preset(id || '');
    if (!id || r.cleared) {
      renderPresetTiles('');
      if ($('#hud-preset-select')) $('#hud-preset-select').value = '';
      if ($('#preset-status')) $('#preset-status').textContent = '全量默认（未激活场景裁剪，保留全部规则）';
      toast('已取消场景工作流模式，恢复全量默认规则');
    } else {
      renderPresetTiles(id);
      if ($('#hud-preset-select')) $('#hud-preset-select').value = id;
      if ($('#preset-status')) $('#preset-status').textContent = `已激活：${r.label || id}（裁切 ${r.cutRules ?? 0} 条规则 · 剩余 ${r.remainingRules ?? '-'} 条）`;
      toast(`场景模式已切换：${r.label || id}（已自动裁剪 ${r.cutRules ?? 0} 条无关规则）`);
    }
    await refreshHealth();
    loadRules();
  } catch (e) {
    toast('切换模式失败: ' + e.message, 'err');
  }
}


/* ===== 执行控制台 6 大协同配方绑定 ===== */
$('#btn-recipe-1')?.addEventListener('click', () => {
  $('#flow-task').value = '修复不存在目录 Z:/non-existent-path-trigger-fail 的构建异常并验证自愈闭环';
  $('#flow-cwd').value = 'Z:/non-existent-path-trigger-fail';
  $('#flow-mode').value = 'readonly';
  $('#flow-auto-heal').checked = true;
  $('#flow-dispatch-card')?.scrollIntoView({ behavior: 'smooth' });
  toast('已装填「失败自愈闭环」演练参数，点击开始派工执行即可触发自动会诊');
});
$('#btn-recipe-1-sim')?.addEventListener('click', () => {
  $('#flow-task').value = '诊断不存在目录 Z:/non-existent-path-trigger-fail 的构建异常';
  $('#flow-cwd').value = 'Z:/non-existent-path-trigger-fail';
  $('#flow-auto-heal').checked = false;
  $('#btn-flow-dispatch')?.click();
});
$('#btn-recipe-2')?.addEventListener('click', () => {
  $('#flow-task').value = '审查 core/router.mjs 与 core/bus.mjs 的边界安全与并发控制，输出可执行加固方案';
  $('#flow-cwd').value = 'E:/AGY-Office/AGY-Tools';
  $('#flow-mode').value = 'readonly';
  $('#btn-recommend')?.click();
});
$('#btn-recipe-2-gate')?.addEventListener('click', () => {
  $('#flow-mode').value = 'edit';
  $('#flow-mode').dispatchEvent(new Event('change'));
  $('#flow-allowed').value = 'core/*.mjs';
  $('#flow-dispatch-card')?.scrollIntoView({ behavior: 'smooth' });
  toast('已切换至 edit 模式并展开琥珀色高危红线闸门');
});
$('#btn-recipe-3-check')?.addEventListener('click', async () => {
  const r = await API.fuseCheck({ runId: 'health-check-' + Date.now(), modelType: 'fast', state: { noProgressCount: 0, autoContinues: 0 } });
  toast('熔断器巡检正常：' + (r.fuse?.allowed !== false ? '通道畅通（未触发熔断）' : '已熔断拦截'));
  await refreshHealth();
});
$('#btn-recipe-4')?.addEventListener('click', () => switchPerspective('guard'));
$('#btn-recipe-5-audit')?.addEventListener('click', () => applyPreset('security-audit'));
$('#btn-recipe-5-refactor')?.addEventListener('click', () => applyPreset('large-refactor'));
$('#btn-recipe-6-sync')?.addEventListener('click', async () => {
  toast('正在对齐执行渠道模型至 IDE 原生菜单…');
  const r = await API.callTool('so_orbit_sync_from_orchestrator', {});
  recordTrace({ tool: 'so_orbit_sync_from_orchestrator', ok: !!r.ok, ms: r.durationMs, traceId: r.traceId, detail: '对齐原生模型菜单', chain: r.causalChain, payload: r });
  toast(r.ok ? '模型池已对齐同步' : ('同步返回: ' + (r.error || '完成')), r.ok ? 'ok' : 'err');
});
$('#btn-recipe-6-trace')?.addEventListener('click', () => switchPerspective('guard'));

/* ===== 域 4.5：Gemini & 反重力提示词优化交互逻辑（含自定义检查规则 + 对比试跑 + 快照回退） ===== */
let PO_ROUND = 0;
const PO_SNAPSHOTS = [];
function renderPoSnapshots() {
  const bar = $('#po-snapshots-bar');
  const cnt = $('#po-history-count');
  if (cnt) cnt.textContent = `${PO_SNAPSHOTS.length} 个快照`;
  if (!bar) return;
  bar.innerHTML = PO_SNAPSHOTS.map((s, idx) => `<button class="btn ghost" style="padding:2px 8px;font-size:11px" data-po-snap="${idx}" title="点击恢复第 ${s.round} 轮编译结果">第${s.round}轮 (${s.score ?? '-'}分)</button>`).join('');
  $$('[data-po-snap]').forEach(b => b.addEventListener('click', () => {
    const snap = PO_SNAPSHOTS[Number(b.dataset.poSnap)];
    if (!snap) return;
    $('#po-raw-input').value = snap.orig;
    $('#po-output').value = snap.opt;
    toast(`已恢复第 ${snap.round} 轮提示词快照`);
  }));
}
async function runPromptOptimizer(isIterate = false) {
  const baseText = isIterate ? ($('#po-output').value.trim() || $('#po-raw-input').value.trim()) : $('#po-raw-input').value.trim();
  if (!baseText) { toast('请先输入原始提示词或任务描述', 'err'); return; }
  const feedback = isIterate ? $('#po-feedback').value.trim() : '';
  if (isIterate && !feedback) { toast('请输入本轮迭代修改意见', 'err'); return; }

  const btn = isIterate ? $('#btn-po-iterate') : $('#btn-po-run');
  btn.disabled = true;
  $('#po-round-tag').textContent = '正在编译评估…';

  try {
    const assertions = ($('#po-assertions')?.value || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const res = await API.promptOptimize({
      prompt: baseText,
      template: isIterate ? 'iterate-refine' : $('#po-template').value,
      feedback,
      provider: $('#po-provider')?.value || 'local-gateway',
      model: $('#po-model')?.value || '',
      enableDspy: !!$('#po-enable-dspy')?.checked,
      enableEval: !!$('#po-enable-eval')?.checked,
      ...(assertions.length ? { assertions } : {}),
    });
    PO_ROUND += 1;
    $('#po-round-tag').textContent = `第 ${PO_ROUND} 轮 · 编译完成`;
    $('#po-output').value = res.optimizedPrompt || '';
    $('#btn-po-iterate').disabled = false;
    $('#btn-po-copy').disabled = false;
    $('#btn-po-to-rule').disabled = false;
    $('#btn-po-to-cockpit').disabled = false;
    if (isIterate) $('#po-feedback').value = '';
    PO_SNAPSHOTS.push({ round: PO_ROUND, orig: $('#po-raw-input').value.trim(), opt: res.optimizedPrompt || '', score: res.evaluation?.after?.total });
    if (PO_SNAPSHOTS.length > 8) PO_SNAPSHOTS.shift();
    renderPoSnapshots();

    // 渲染改动日志与 Gemini 专项提示
    const logs = (res.changelog || []).map(c => `<span class="tag ice" style="margin:2px 4px 2px 0">✓ ${esc(c)}</span>`).join('');
    const hints = (res.geminiHints || []).map(h => `<div class="dim" style="margin-top:3px">✦ ${esc(h)}</div>`).join('');
    $('#po-changelog-box').innerHTML = logs + hints;

    // 渲染 DSPy 签名与 Promptfoo 评估矩阵
    $('#po-analysis-grid').style.display = 'grid';
    if (res.dspySignature) {
      const ds = res.dspySignature;
      $('#po-dspy-view').innerHTML = `
        <div style="margin-bottom:8px"><span class="dim">签名契约:</span> <code style="color:var(--indigo)">${esc(ds.signature || '')}</code></div>
        <div class="grid-2" style="margin-bottom:8px">
          <div><b style="font-size:12px">输入字段 (Inputs)</b>${(ds.inputs || []).map(i => `<div class="dim">• <code>${esc(i.name)}</code>: ${esc(i.desc)}</div>`).join('')}</div>
          <div><b style="font-size:12px">输出字段 (Outputs)</b>${(ds.outputs || []).map(o => `<div class="dim">• <code>${esc(o.name)}</code>: ${esc(o.desc)}</div>`).join('')}</div>
        </div>
        ${ds.fewShotExample ? `<pre class="term" style="max-height:140px">// DSPy 编译示范样例 (Few-Shot)\nInput: ${esc(ds.fewShotExample.input)}\nOutput: ${esc(ds.fewShotExample.output)}</pre>` : ''}`;
    }

    if (res.evaluation) {
      const ev = res.evaluation;
      $('#po-score-badge').textContent = `质量分: ${ev.before.total} → ${ev.after.total} (+${ev.delta})`;
      $('#po-eval-view').innerHTML = `
        <div class="grid-3" style="margin-bottom:10px">
          <div class="metric-box" style="padding:8px 10px"><div class="dim">结构清晰度</div><div style="font-family:var(--mono);font-weight:700">${ev.before.clarity} → <span style="color:var(--ok)">${ev.after.clarity}</span></div></div>
          <div class="metric-box" style="padding:8px 10px"><div class="dim">反重力安全契约</div><div style="font-family:var(--mono);font-weight:700">${ev.before.agySafety} → <span style="color:var(--ok)">${ev.after.agySafety}</span></div></div>
          <div class="metric-box" style="padding:8px 10px"><div class="dim">示范引导完整度</div><div style="font-family:var(--mono);font-weight:700">${ev.before.fewShot} → <span style="color:var(--ok)">${ev.after.fewShot}</span></div></div>
        </div>
        <div style="margin-bottom:6px"><b style="font-size:12px">Promptfoo 断言与红队边界检查:</b></div>
        ${(ev.assertions || []).map(a => `<div class="dim" style="margin-bottom:3px"><span class="tag ok">PASS</span> ${esc(a.rule)}</div>`).join('')}
        ${(ev.redTeamChecks || []).map(r => `<div class="dim" style="margin-bottom:3px"><span class="tag ${r.status === 'PASS' ? 'ice' : 'warn'}">${esc(r.status)}</span> ${esc(r.check)}</div>`).join('')}`;
    }
    toast('提示词编译与评估完成！');
  } catch (e) {
    toast('提示词编译失败: ' + e.message, 'err');
  } finally {
    btn.disabled = false;
  }
}

$('#btn-po-run')?.addEventListener('click', () => runPromptOptimizer(false));
$('#btn-po-iterate')?.addEventListener('click', () => runPromptOptimizer(true));
$('#btn-po-playground')?.addEventListener('click', async () => {
  const orig = $('#po-raw-input')?.value.trim() || '';
  const opt = $('#po-output')?.value.trim() || '';
  const testInput = $('#po-test-input')?.value.trim() || '';
  if (!testInput || (!orig && !opt)) { toast('请先填写提示词与测试样例输入', 'err'); return; }
  const btn = $('#btn-po-playground');
  btn.disabled = true;
  $('#po-play-orig').textContent = '// 正在试跑原始提示词…';
  $('#po-play-opt').textContent = '// 正在试跑优化后提示词…';
  try {
    const res = await API.promptPlayground({
      originalPrompt: orig,
      optimizedPrompt: opt,
      testInput,
      provider: $('#po-provider')?.value || 'local-gateway',
      model: $('#po-model')?.value || '',
    });
    $('#po-play-orig').textContent = res.originalOutput || '（未填原始提示词）';
    $('#po-play-opt').textContent = res.optimizedOutput || '（尚未编译出优化提示词）';
    toast('对比试跑完成！');
  } catch (e) {
    toast('试跑失败：' + e.message, 'err');
  } finally {
    btn.disabled = false;
  }
});
$('#btn-po-import-cockpit')?.addEventListener('click', () => {
  const t = $('#flow-task')?.value.trim();
  if (!t) { toast('执行控制台 Step 01 暂无任务文本', 'err'); return; }
  $('#po-raw-input').value = t;
  toast('已从执行控制台导入任务指令');
});
$('#btn-po-copy')?.addEventListener('click', async () => {
  const out = $('#po-output').value.trim();
  if (!out) return;
  await copyToClipboard(out);
  toast('已复制优化后的 Gemini / 反重力提示词到剪贴板！');
});
$('#btn-po-to-cockpit')?.addEventListener('click', () => {
  const out = $('#po-output').value.trim();
  if (!out) return;
  $('#flow-task').value = out;
  switchPerspective('cockpit');
  toast('已将优化后的提示词直通装载到执行控制台 Step 01！');
});
$('#btn-po-to-rule')?.addEventListener('click', async () => {
  const out = $('#po-output').value.trim();
  if (!out) return;
  await API.addRule({
    id: 'prompt-opt-' + Date.now().toString(36),
    scope: ['*'],
    content: `[优化提示词规范] ${out.replace(/\s+/g, ' ').slice(0, 260)}`,
    storage: 'project',
  });
  loadRules();
  toast('已将优化提示词核心约束沉淀到项目避坑规则库！');
});


function syncPromptOptimizerFrame() {
  var fr = document.getElementById('po-native-iframe');
  var th = (typeof CUR_THEME !== 'undefined' ? CUR_THEME : 'dark');
  var lg = (typeof CUR_LANG !== 'undefined' ? CUR_LANG : 'zh');
  if (!fr) return;
  try {
    if (fr.contentWindow) {
      fr.contentWindow.postMessage({ type: 'stitu-sync', theme: th, lang: lg }, '*');
      var rawInp = document.getElementById('po-raw-input');
      if (rawInp && rawInp.value.trim() && fr.dataset.lastSent !== rawInp.value) {
        fr.dataset.lastSent = rawInp.value;
        fr.contentWindow.postMessage({ type: 'stitu-set-prompt', prompt: rawInp.value }, '*');
      }
    }
  } catch (e) {}
}
(function initPoFrame() {
  var fr = document.getElementById('po-native-iframe');
  if (!fr) return;
  function loadPoFrame(force) {
    var th = (typeof CUR_THEME !== 'undefined' ? CUR_THEME : 'dark');
    var lg = (typeof CUR_LANG !== 'undefined' ? CUR_LANG : 'zh');
    var targetUrl = '/prompt-optimizer/?theme=' + encodeURIComponent(th) + '&lang=' + encodeURIComponent(lg);
    var fb = document.getElementById('po-iframe-fallback');
    var fbLink = document.getElementById('po-fallback-open-link');
    if (fbLink) fbLink.href = targetUrl;
    if (fb) fb.style.display = 'none';
    if (force || !fr.dataset.poLoaded) {
      fr.dataset.poLoaded = '1';
      fr.src = targetUrl;
    } else {
      syncPromptOptimizerFrame();
    }
    setTimeout(function () {
      try {
        var doc = fr.contentDocument;
        var app = doc && doc.getElementById('app');
        if (!app || app.children.length === 0) {
          var diag = document.getElementById('po-iframe-diag');
          if (diag) {
            var errs = fr._poErrs || [];
            diag.textContent = 'parent=' + location.origin + ' | frame=' + (doc ? doc.URL : 'no-doc') + ' | app=' + (app ? app.children.length : 'null') + (errs.length ? ' | err=' + errs.join('; ') : '');
          }
          if (fb) fb.style.display = 'flex';
        }
      } catch (e) {
        var diag = document.getElementById('po-iframe-diag');
        if (diag) diag.textContent = 'parent=' + location.origin + ' | cross-origin/blocked: ' + e.message;
      }
    }, 2800);
  }
  fr.addEventListener('load', function () {
    syncPromptOptimizerFrame();
    try {
      fr._poErrs = [];
      if (fr.contentWindow) {
        fr.contentWindow.addEventListener('error', function (ev) { fr._poErrs.push(ev.message || 'script error'); });
        fr.contentWindow.addEventListener('unhandledrejection', function (ev) { fr._poErrs.push(String(ev.reason || 'rejection')); });
      }
    } catch (e) {}
    var fb = document.getElementById('po-iframe-fallback');
    try {
      var app = fr.contentDocument && fr.contentDocument.getElementById('app');
      if (app && app.children.length > 0 && fb) fb.style.display = 'none';
    } catch (e) {}
  });
  document.querySelector('[data-perspective="prompt"]')?.addEventListener('click', function () {
    setTimeout(function () { loadPoFrame(false); }, 40);
  });
  document.getElementById('btn-po-reload-frame')?.addEventListener('click', function () {
    loadPoFrame(true);
  });
  if (document.getElementById('persp-prompt')?.style.display !== 'none') {
    loadPoFrame(false);
  }
})();
document.getElementById('btn-cockpit-optimize')?.addEventListener('click', async function () {
  var inp = document.getElementById('flow-intent');
  var btn = this;
  var raw = (inp?.value || '').trim();
  if (!raw) { if (typeof toast === 'function') toast('请先输入任务意图再优化', 'err'); return; }
  var oldTxt = btn.textContent;
  btn.disabled = true;
  btn.textContent = '正在优化指令…';
  try {
    var prov = document.getElementById('flow-provider')?.value || 'local-gateway';
    var model = document.getElementById('flow-model')?.value || 'cn/deepseek-v4.1-flash';
    var r = await API.promptOptimize({ prompt: raw, template: 'gemini-agy-agent', enableDspy: true, enableEval: true, provider: prov, model: model });
    if (r && r.optimizedPrompt) {
      inp.value = r.optimizedPrompt;
      if (typeof toast === 'function') toast('已完成结构化提示词优化（评分 ' + (r.evaluation?.after?.total ?? r.eval?.score ?? '-') + '），可直接推荐哈基米或开始执行');
    } else {
      if (typeof toast === 'function') toast('未返回优化结果', 'err');
    }
  } catch (e) {
    if (typeof toast === 'function') toast('优化失败：' + e.message, 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = oldTxt;
  }
});
