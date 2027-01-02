// Extracted from stitu_console.html (Wave 3): Models & Collaboration Hub, Provider routing, Live board & Budget

/* ===== 模型与协作融合中心 ===== */
let _ledgerLiveBusy = false;
async function refreshLedgerLive() {
  if (_ledgerLiveBusy) return;
  const an = window._LAST_LEDGER_ANALYTICS;
  if (!an) return;
  _ledgerLiveBusy = true;
  try {
    const r = await API.orchLedger();
    const fresh = r && r.analytics;
    if (!fresh) return;
    Object.assign(an, fresh);
    window._LAST_LEDGER_ANALYTICS = an;
    if (typeof window._renderLedgerByRange === 'function') window._renderLedgerByRange();
  } catch {}
  finally { _ledgerLiveBusy = false; }
}
async function refreshModelsHub() {
  if (window._refreshModelsHubBusy) return;
  window._refreshModelsHubBusy = true;
  try {
  try {
    const r = await API.callTool('so_orbit_list_models', {});
    const txt = extractText(r.result);
    let parsed = {};
    try { parsed = JSON.parse(txt); } catch {}
    const models = parsed.nativeModels || parsed.models || parsed.customModels || [];
    window._ORBIT_NATIVE_MODELS = models;
    const enUi = (typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en');
    const baseKey = (m) => {
      if (typeof m === 'object') return String(m.externalModelName || m.model || m.id || m.name || '');
      const s = String(m);
      const parts = s.split('/');
      return parts.length >= 3 ? parts.slice(2).join('/') : s;
    };
    const uniqueBase = new Set(models.map(baseKey).filter(Boolean));
    const objModels = models.filter(m => m && typeof m === 'object');
    const missingModels = objModels.filter(m =>
      m.nativePickerAvailable === false ||
      (m.nativePickerAvailable === undefined && Array.isArray(m.slots) && m.slots.length === 0)
    );
    const readyCount = models.length - missingModels.length;
    const nativeEntries = objModels.reduce((n, m) => {
      const entryCount = Number(m.entryCount);
      if (Number.isFinite(entryCount) && entryCount > 0) return n + entryCount;
      const effortCount = Array.isArray(m.efforts) ? m.efforts.length : 0;
      return n + Math.max(1, effortCount || (Array.isArray(m.slots) ? m.slots.length : 0) || 1);
    }, 0);
    const countText = missingModels.length
      ? (enUi
          ? `${readyCount}/${models.length} native-ready (${missingModels.length} missing slots)`
          : `${readyCount}/${models.length} 已显示在原生菜单（${missingModels.length} 个缺槽位）`)
      : (uniqueBase.size && uniqueBase.size !== models.length
          ? `${uniqueBase.size} 模型 / ${models.length} 组 · ${nativeEntries} 原生档位`
          : (nativeEntries && nativeEntries !== models.length
              ? (enUi ? `${models.length} mounted · ${nativeEntries} native entries` : `${models.length} 个已挂载 · ${nativeEntries} 原生档位`)
              : (enUi ? `${models.length} mounted` : `${models.length} 个已挂载`)));
    $('#native-models-count').textContent = countText;
    $('#mon-models').textContent = countText;
    $('#native-models-list').innerHTML = models.length
      ? models.map(m => {
          const id = typeof m === 'string' ? m : (m.id || m.name || m.model || JSON.stringify(m));
          const disp = (typeof m === 'object' && m.displayName) ? m.displayName : id;
          const enabled = typeof m === 'object' ? (m.enabled !== false) : true;
          const missingSlot = typeof m === 'object' && (
            m.nativePickerAvailable === false ||
            (m.nativePickerAvailable === undefined && Array.isArray(m.slots) && m.slots.length === 0)
          );
          const slotInfo = typeof m === 'object' && (Number(m.slotCount) > 0 || Number(m.entryCount) > 0)
            ? `${m.slotCount || 0}/${m.entryCount || 1}`
            : '';
          const warnTag = missingSlot
            ? `<span title="${enUi ? 'No native picker slot assigned; mounted but hidden in the Antigravity menu' : '缺少原生槽位，已挂载但不会显示在反重力原生菜单'}" style="font-size:10.5px;padding:1px 6px;border-radius:6px;color:var(--err,#f87171);border:1px solid var(--err,#f87171)">${enUi ? 'not shown' : '缺原生槽位'}</span>`
            : '';
          const slotTag = slotInfo
            ? `<span title="${enUi ? 'Assigned native picker slots / saved entries' : '已分配原生档位 / 已挂载条目'}" style="font-size:10px;color:var(--muted,#94a3b8)">${esc(slotInfo)}</span>`
            : '';
          return `<div class="model-row">
            <div style="display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap">
              <input type="checkbox" title="启用/停用该原生模型" data-toggle-native-id="${esc(id)}" ${enabled ? 'checked' : ''} />
              <span style="font-family:var(--mono);font-size:12px" title="${esc(id)}">${esc(disp)}</span>
              ${slotTag}${warnTag}
            </div>
            <div style="display:flex;gap:5px">
              <button class="btn ghost" style="padding:3px 8px;font-size:11px" data-use-worker-model="${esc(id)}">设为派工模型</button>
              <button class="btn ghost" style="padding:3px 8px;font-size:11px" data-probe-native-id="${esc(id)}">探活</button>
              <button class="btn ghost" style="padding:3px 8px;font-size:11px" data-edit-native-id="${esc(id)}">编辑</button>
              <button class="btn ghost" style="padding:3px 8px;font-size:11px" data-unmount-id="${esc(id)}">卸载</button>
            </div>
          </div>`;
        }).join('')
      : `<pre class="term" style="margin:0;border:0">${esc(txt)}</pre>`;

    $$('[data-toggle-native-id]').forEach(cb => cb.addEventListener('change', async () => {
      try {
        await API.orbitUpdateModel({ name: cb.dataset.toggleNativeId, oldName: cb.dataset.toggleNativeId, enabled: cb.checked });
        toast(`已${cb.checked ? '启用' : '停用'}模型 [${cb.dataset.toggleNativeId}]`);
      } catch (e) { toast('切换失败：' + e.message, 'err'); cb.checked = !cb.checked; }
    }));
    $$('[data-probe-native-id]').forEach(b => b.addEventListener('click', async () => {
      const mid = b.dataset.probeNativeId;
      toast(`正在探活 [${mid}]…`);
      try {
        const pr = await API.orbitProbeModel(mid);
        toast(pr.ok ? `探活成功：${mid} (${pr.latencyMs || '-'}ms)` : `探活异常：${pr.error || '不可用'}`, pr.ok ? 'ok' : 'err');
      } catch (e) { toast('探活失败：' + e.message, 'err'); }
    }));
    $$('[data-use-worker-model]').forEach(b => b.addEventListener('click', () => {
      $('#flow-model').value = b.dataset.useWorkerModel;
      $('#cockpit-model-capsule').textContent = '主力模型 · ' + b.dataset.useWorkerModel;
      toast('已将执行模型切换为 ' + b.dataset.useWorkerModel);
    }));
    $$('[data-edit-native-id]').forEach(b => b.addEventListener('click', () => {
      const oldName = b.dataset.editNativeId;
      const obj = (window._ORBIT_NATIVE_MODELS || []).find(x => (typeof x === 'string' ? x : (x.id || x.name || x.model)) === oldName) || {};
      const box = $('#orbit-native-edit-box');
      if (!box) return;
      box.style.display = 'block';
      $('#nm-title-name').textContent = oldName;
      $('#nm-name').value = oldName;
      $('#nm-display').value = obj.displayName || oldName;
      $('#nm-ext').value = obj.externalModelName || obj.model || oldName;
      $('#nm-apiurl').value = obj.apiUrl || obj.baseUrl || '';
      $('#nm-apikey').value = '';
      $('#nm-apikey').type = 'password';
      if ($('#btn-nm-key-toggle')) $('#btn-nm-key-toggle').textContent = '👁 显示';
      $('#nm-ctx').value = obj.contextWindow || 200000;
      $('#nm-maxout').value = obj.maxOutputTokens || 16384;
      $('#nm-thinking').checked = !!obj.thinking;
      $('#nm-vision').checked = !!obj.vision;
      const effs = new Set(Array.isArray(obj.reasoningEfforts) ? obj.reasoningEfforts : []);
      $$('.nm-effort-cb').forEach(c => { c.checked = effs.has(c.value); });
      box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }));
    $$('[data-unmount-id]').forEach(b => b.addEventListener('click', async () => {
      const mid = b.dataset.unmountId;
      b.disabled = true;
      try {
        const res = await API.callTool('so_orbit_unmount_model', { name: mid, model: mid, modelId: mid });
        if (res?.isError || res?.result?.isError) throw new Error(extractText(res.result || res));
        await API.orbitRefreshMenu().catch(() => {});
        toast('已卸载模型：' + mid, 'ok');
        await refreshModelsHub();
      } catch (e) {
        toast('卸载失败：' + e.message, 'err');
      } finally {
        b.disabled = false;
      }
    }));
  } catch (e) {
    $('#native-models-list').innerHTML = `<div class="tag err" style="margin:10px">${esc(e.message)}</div>`;
  }

  try {
    const r = await API.callTool('so_worker_list_models', {});
    const txt = extractText(r.result);
    let parsed = {};
    try { parsed = JSON.parse(txt); } catch {}
    const providersRaw = Array.isArray(parsed.providers) ? parsed.providers : [];
    // 构建真正的「渠道 API -> 具体模型列表」层级目录
    PROVIDER_CATALOG = providersRaw.map(p => {
      const pid = p.id || p.name || 'default';
      const pModels = Array.isArray(p.models)
        ? p.models.map(m => typeof m === 'string' ? m : (m.id || m.model || m.name)).filter(Boolean)
        : [];
      if (p.defaultModel && !pModels.includes(p.defaultModel)) pModels.unshift(p.defaultModel);
      return {
        id: pid,
        name: p.name || pid,
        protocol: p.protocol || 'openai',
        baseUrl: p.baseUrl || '',
        enabled: p.enabled !== false,
        defaultModel: p.defaultModel || pModels[0] || '',
        models: [...new Set(pModels)],
      };
    });
    const totalModels = PROVIDER_CATALOG.reduce((acc, p) => acc + p.models.length, 0);
    if ($('#worker-models-count')) $('#worker-models-count').textContent = PROVIDER_CATALOG.length
      ? `${PROVIDER_CATALOG.length} 个渠道 · ${totalModels} 个具体模型`
      : '已就绪';

    // 同步绑定所有「渠道 API → 具体模型」二级联动下拉框
    syncAllProviderModelSelectors();

    // 渲染角色路由与断路器面板
    renderRoutingAndBreakers(parsed.roles || {}, parsed.breakerStates || {});

    if ($('#worker-models-list') && PROVIDER_CATALOG.length) {
      $('#worker-models-list').innerHTML = PROVIDER_CATALOG.map(p => `
        <div style="padding:10px 12px;border-bottom:1px solid var(--border)" data-prov-card="${esc(p.id)}">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;gap:8px;flex-wrap:wrap">
            <div>
              <b style="font-size:12.5px">${esc(p.name)}</b>
              <span class="tag ${p.enabled ? 'ok' : 'err'}" style="margin-left:5px">${esc(p.id)}</span>
              <span class="dim" style="margin-left:4px">${esc(p.protocol)} · ${p.models.length} 模型</span>
              <span class="dim" style="margin-left:6px;font-size:11px" data-prov-summary="${esc(p.id)}"></span>
            </div>
            <button class="btn ghost" style="padding:2px 7px;font-size:11px" data-ping-prov="${esc(p.id)}">⚡ 测速</button>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:5px">
            ${p.models.length ? p.models.map(mid => {
              const isSel = ($('#flow-provider')?.value === p.id && $('#flow-model')?.value === mid);
              return `<span class="tag" style="padding:3px 7px;gap:5px" data-model-badge="${esc(p.id)}::${esc(mid)}">
                <span style="font-family:var(--mono)">${esc(mid)}</span>
                <span class="m-status" style="font-size:10px;font-weight:600"></span>
                <button class="btn ${isSel ? 'primary' : 'ghost'}" style="padding:1px 6px;font-size:10px" data-pick-exec="${esc(mid)}" data-pick-prov="${esc(p.id)}">${isSel ? '✓ 已选用' : '选用'}</button>
              </span>`;
            }).join('') : '<span class="dim">该渠道暂无已配置模型</span>'}
          </div>
        </div>`).join('');

      window.runProviderModelDiagnostics = async (pid, btnEl) => {
        if (!pid) return;
        const oldTxt = btnEl ? btnEl.textContent : '';
        let sumEl = null;
        try {
          if (btnEl) { btnEl.disabled = true; btnEl.textContent = '逐模型测速中…'; }
          sumEl = document.querySelector(`[data-prov-summary="${CSS.escape(pid)}"]`);
          if (sumEl) sumEl.textContent = '正在逐一检测模型连通性…';
          const tr = await API.orchProviderTestModels(pid);
          const list = Array.isArray(tr.results) ? tr.results : [];
          list.forEach(item => {
            const badge = document.querySelector(`[data-model-badge="${CSS.escape(pid + '::' + item.model)}"]`);
            if (!badge) return;
            const st = badge.querySelector('.m-status');
            if (item.ok) {
              badge.className = 'tag ok';
              if (st) st.textContent = `✓ ${item.latencyMs || 0}ms`;
              badge.title = `${item.model} 连通正常 (${item.latencyMs || 0}ms)`;
            } else {
              badge.className = 'tag err';
              if (st) st.textContent = '✕ 异常';
              badge.title = `${item.model} 连通失败：${item.error || '未知错误'}`;
            }
          });
          const badNames = list.filter(x => !x.ok).map(x => x.model);
          if (sumEl) sumEl.innerHTML = `<span style="color:${tr.failed ? 'var(--warn,#fbbf24)' : 'var(--ok)'}">正常 ${tr.passed}/${tr.total}${tr.failed ? ` · 异常: ${esc(badNames.slice(0, 3).join(', '))}${badNames.length > 3 ? '…' : ''}` : ''}</span>`;
          toast(
            tr.failed
              ? `渠道 [${pid}]：${tr.passed}/${tr.total} 个模型正常，${tr.failed} 个异常（${badNames.slice(0, 3).join(', ')}${badNames.length > 3 ? '…' : ''}）`
              : `渠道 [${pid}]：全部 ${tr.passed}/${tr.total} 个模型连通正常`,
            tr.failed ? 'err' : 'ok'
          );
        } catch (e) {
          const emsg = (e && e.message) ? e.message : String(e || '未知错误');
          try { if (sumEl) sumEl.textContent = '检测失败：' + emsg; } catch { /* DOM 更新失败不影响按钮恢复 */ }
          try { toast(`渠道 [${pid}] 测试失败：${emsg}`, 'err'); } catch { /* toast 失败不影响按钮恢复 */ }
        } finally {
          try { if (btnEl) { btnEl.disabled = false; btnEl.textContent = oldTxt || '⚡ 测速'; } } catch { /* 恢复按钮兜底 */ }
        }
      };

      $$('[data-ping-prov]').forEach(b => b.addEventListener('click', () => window.runProviderModelDiagnostics(b.dataset.pingProv, b)));
      $$('[data-mount-to-ide]').forEach(b => b.addEventListener('click', async () => {
        const mid = b.dataset.mountToIde;
        const pid = b.dataset.mountPid || $('#flow-provider')?.value || 'local-gateway';
        const res = await API.callTool('so_orbit_mount_models', { providerId: pid, modelNames: [mid] });
        let info = null;
        try { info = JSON.parse(extractText(res?.result)); } catch {}
        const hidden = Array.isArray(info?.hidden) ? info.hidden : [];
        if (hidden.length) toast(`已挂载 ${mid}，但缺少原生槽位（不会显示在客户端菜单）：${hidden.join('、')}`, 'err');
        else toast('已挂载 ' + mid + ' 到反重力客户端左下角菜单');
        refreshModelsHub();
      }));
      $$('[data-pick-exec]').forEach(b => b.addEventListener('click', () => {
        setProviderAndModel('#flow-provider', '#flow-model', b.dataset.pickProv, b.dataset.pickExec);
        $('#cockpit-model-capsule').textContent = '主力模型 · ' + b.dataset.pickExec;
        $$('[data-pick-exec]').forEach(x => { x.className = 'btn ghost'; x.textContent = '选用'; });
        b.className = 'btn primary';
        b.textContent = '✓ 已选用';
        toast(`已选定渠道 [${b.dataset.pickProv}] 下的具体模型：${b.dataset.pickExec}`);
      }));
    } else if ($('#worker-models-list')) {
      $('#worker-models-list').innerHTML = `<pre class="term" style="margin:0;border:0">${esc(txt)}</pre>`;
    }
  } catch (e) {
    const wml = $('#worker-models-list');
    if (wml) wml.innerHTML = `<div class="tag err" style="margin:10px">${esc(e.message)}</div>`;
  }

  refreshWorkerHistory();

  // 优先同步哈基米调度引擎完整状态（总开关、用量统计、渠道增删改启停、角色路由、熔断器）
  try {
    let healthMap = {};
    const rangeQs = (() => {
      const p = new URLSearchParams();
      const r = window._LEDGER_RANGE || '7d';
      const sVal = $('#orch-ledger-start')?.value || '';
      const eVal = $('#orch-ledger-end')?.value || '';
      if (sVal || eVal) {
        if (sVal) p.set('sinceMs', String(new Date(`${sVal}T00:00:00`).getTime()));
        if (eVal) p.set('untilMs', String(new Date(`${eVal}T23:59:59.999`).getTime()));
        p.set('range', 'custom');
      } else if (r === '24h' && window._LEDGER_TODAY_MODE === 'today0') {
        const d0 = new Date(); d0.setHours(0, 0, 0, 0);
        p.set('sinceMs', String(d0.getTime()));
        p.set('range', '24h');
      } else {
        p.set('range', r);
      }
      return p.toString();
    })();
    const [hRes, sRes] = await Promise.allSettled([API.orchHealth(), API.orchState(rangeQs)]);
    if (hRes.status === 'fulfilled' && hRes.value && hRes.value.ok && hRes.value.health) healthMap = hRes.value.health;
    window._ORCH_HEALTH_CACHE = healthMap;
    const ost = sRes.status === 'fulfilled' ? sRes.value : null;
    if (ost && ost.ok) {
      const mBtn = $('#btn-orch-master-toggle');
      if (mBtn) {
        const en = window.HagemiUtil ? window.HagemiUtil.isEn() : (typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en');
        mBtn.dataset.enabled = ost.masterEnabled ? '1' : '0';
        mBtn.textContent = ost.masterEnabled
          ? (en ? '● Dispatch Master: ON' : '● 调度总开关：已开启')
          : (en ? '○ Dispatch Master: PAUSED' : '○ 调度总开关：已暂停');
        mBtn.className = 'btn ' + (ost.masterEnabled ? 'ok' : 'err');
      }
      const rSel = $('#sel-orch-reinforce-mode');
      if (rSel) {
        const legacyModeMap = { off: 'off', smart: 'smart', always: 'collab', dual: 'collab', collab: 'collab', invincible: 'supreme', 'zero-burn': 'supreme', supreme: 'supreme' };
        const rawMode = String(ost.config?.worker?.reinforceMode || '').toLowerCase();
        const mode = legacyModeMap[rawMode] || (ost.config?.worker?.perTurnReinforce === false ? 'off' : 'smart');
        rSel.value = mode;
        rSel.dataset.mode = mode;
        rSel.style.borderColor = mode === 'off' ? 'rgba(220,38,38,0.55)'
          : mode === 'smart' ? 'rgba(5,150,105,0.55)'
          : mode === 'collab' ? 'rgba(139,92,246,0.65)'
          : 'rgba(236,72,153,0.78)';
        const srSel = $('#sel-orch-subagent-route');
        if (srSel) {
          const rawSr = String(ost.config?.worker?.subagentRoute || 'worker').toLowerCase();
          const sr = ['worker', 'auto', 'native'].includes(rawSr) ? rawSr : 'worker';
          srSel.dataset.route = sr;
          if (mode === 'supreme') {
            srSel.value = 'worker';
            srSel.disabled = true;
            srSel.style.opacity = '0.68';
            srSel.title = (typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en')
              ? 'Zero-burn tier forces external worker execution (lower tier to change)'
              : '极核零耗档位强制优先外接执行器（如需切换请先降到 2 档或以下）';
          } else {
            srSel.value = sr;
            srSel.disabled = false;
            srSel.style.opacity = '1';
            srSel.title = (typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en')
              ? 'Subagent routing policy: choose how external-model sessions dispatch subtasks'
              : '子代理派单策略：决定外接模型主会话拆分子任务时优先走哪条路（极核零耗档位强制优先外接执行器）';
          }
        }
      }
      // 回填执行手沙箱、步数与断路器配置
      window._ORCH_LIVE_PROVIDERS = ost.config?.providers || [];
      if (typeof syncMountBarOptions === 'function') syncMountBarOptions();
      const wk = ost.config?.worker || {};
      if ($('#orch-cfg-mode') && wk.defaultMode) $('#orch-cfg-mode').value = wk.defaultMode;
      if ($('#orch-cfg-maxsteps') && wk.defaultMaxSteps) $('#orch-cfg-maxsteps').value = wk.defaultMaxSteps;
      if ($('#orch-cfg-limit') && wk.maxStepsLimit) $('#orch-cfg-limit').value = wk.maxStepsLimit;
      if ($('#orch-cfg-cmdtimeout') && wk.commandTimeoutMs) $('#orch-cfg-cmdtimeout').value = wk.commandTimeoutMs;
      if ($('#orch-cfg-outside')) $('#orch-cfg-outside').checked = !!wk.allowOutsideWorkspace;
        if ($('#orch-auto-match-toggle')) $('#orch-auto-match-toggle').checked = !!wk.autoMatchConstraints;
      const cbCfg = ost.config?.circuitBreaker || {};
      if ($('#orch-cb-enabled')) $('#orch-cb-enabled').checked = cbCfg.enabled !== false;
      if ($('#orch-cb-threshold') && cbCfg.threshold) $('#orch-cb-threshold').value = cbCfg.threshold;
      if ($('#orch-cb-cooldown') && cbCfg.cooldownSec) $('#orch-cb-cooldown').value = cbCfg.cooldownSec;
      const provs = ost.config?.providers || [];
      window._ORCH_PROVIDERS_CACHE = provs;
      if ($('#orch-stat-providers')) $('#orch-stat-providers').textContent = `${provs.filter(p => p.enabled !== false).length} / ${provs.length} 启用`;
      if ($('#orch-stat-runs') && ost.analytics) {
        const tot = Number(ost.analytics.totalRuns || 0);
        const okC = Number(ost.analytics.okRuns || 0);
        const failC = Number(ost.analytics.failRuns || 0);
        // 精确统计：达上限 / 进行中 / 其余（cancelled 等已终止），数据取自 runs + archivedRuns + activeRuns 的 status
        const statusPool = [...(ost.runs || []), ...(ost.archivedRuns || [])];
        const maxStepsCount = statusPool.filter(r => r && r.status === 'max_steps_reached').length;
        const runningCount = [...(ost.activeRuns || []), ...statusPool].filter(r => r && r.status === 'running').length;
        const otherCount = Math.max(0, tot - okC - failC - maxStepsCount - runningCount);
        const segs = [`${okC} 成功`, `${failC} 失败`, `${maxStepsCount} 达上限`];
        if (runningCount > 0) segs.push(`${runningCount} 进行中`);
        if (otherCount > 0) segs.push(`${otherCount} 已终止`);
        $('#orch-stat-runs').textContent = `${tot} 次 (${segs.join(' / ')})`;
      }
      if ($('#orch-stat-native')) $('#orch-stat-native').textContent = $('#native-models-count')?.textContent || '-';
      if ($('#orch-stat-archived')) $('#orch-stat-archived').textContent = `${(ost.archivedRuns || []).length}`;
      const pGrid = $('#orch-providers-manage-grid');
      if (pGrid) {
        pGrid.innerHTML = provs.slice().sort((a, b) => (Number(a.priority) || 2) - (Number(b.priority) || 2)).map(p => {
          const on = p.enabled !== false;
          const lt = p.lastTest;
          const prio = [1, 2, 3].includes(Number(p.priority)) ? Number(p.priority) : 2;
          const prioBtns = [1, 2, 3].map(n => `<button class="btn ${n === prio ? 'primary' : 'ghost'}" style="padding:1px 6px;font-size:10.5px;min-width:22px" data-orch-prio="${esc(p.id)}" data-orch-prio-val="${n}" title="${(typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en') ? `Set priority P${n}` : `设为 ${n} 级优先（1级最优先）`}">P${n}</button>`).join('');
          return `<div style="padding:10px;border:1px solid var(--border);border-radius:9px;background:var(--input-bg)">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
              <b style="font-size:13px">${esc(p.name || p.id)}</b>
              <div style="display:flex;align-items:center;gap:4px">${prioBtns}<span class="tag ${on ? 'ok' : 'err'}">${on ? '启用' : '停用'}</span></div>
            </div>
            <div class="agent-slug" style="margin:3px 0">${esc(p.id)} · ${esc((p.models || []).length)} 个模型</div>
            <div class="dim" style="font-size:11px;margin-bottom:8px;word-break:break-all">${esc(p.baseUrl || '')}${lt ? ` · ${lt.ok ? '✓ ' + lt.latencyMs + 'ms' : '✕ 异常'}` : ''}</div>
            <div class="hg-health-row">${window.HaGemiHealthUI ? window.HaGemiHealthUI.renderHealthPill((window._ORCH_HEALTH_CACHE || {})[p.id] || { score: 100, state: 'healthy', successRate: 100, avgLatencyMs: 0, latencies: [] }) : ''}</div>
            <div style="display:flex;gap:5px;flex-wrap:wrap">
              <button class="btn ghost" style="padding:2px 7px;font-size:11px" data-orch-toggle="${esc(p.id)}" data-orch-on="${on ? '1' : '0'}">${on ? '停用' : '启用'}</button>
              <button class="btn ghost" style="padding:2px 7px;font-size:11px" data-orch-edit="${esc(p.id)}">编辑 / 管模型 (${(p.models||[]).length})</button>
              <button class="btn ghost" style="padding:2px 7px;font-size:11px" data-orch-fetch="${esc(p.id)}">拉取模型</button>
              <button class="btn ghost" style="padding:2px 7px;font-size:11px" data-orch-test="${esc(p.id)}">测速</button>
              <button class="btn ghost" style="padding:2px 7px;font-size:11px" data-orch-reset="${esc(p.id)}">复位熔断</button>
              <button class="btn ghost" style="padding:2px 7px;font-size:11px" data-orch-health-reset="${esc(p.id)}">${(typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en') ? 'Reset health' : '重置健康分'}</button>
              <button class="btn ghost" style="padding:2px 7px;font-size:11px;color:var(--err,#f87171)" data-orch-del="${esc(p.id)}">删除</button>
            </div>
          </div>`;
        }).join('');
        $$('[data-orch-edit]').forEach(b => b.addEventListener('click', () => {
          const p = provs.find(x => x.id === b.dataset.orchEdit);
          if (!p) return;
          if (typeof window.openOrchProviderModal === 'function') window.openOrchProviderModal(p);
        }));
        $$('[data-orch-prio]').forEach(b => b.addEventListener('click', async () => {
          const pid = b.dataset.orchPrio;
          const priority = Number(b.dataset.orchPrioVal);
          try {
            const r = await fetch('/api/orch/provider/priority', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ id: pid, priority }),
            });
            const data = await r.json().catch(() => ({}));
            if (!r.ok || data.ok === false) throw new Error(data.error || `HTTP ${r.status}`);
            toast((typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en') ? `Priority set to P${priority}` : `已将 [${pid}] 设为 ${priority} 级优先`);
            refreshModelsHub();
          } catch (e) {
            toast(((typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en') ? 'Priority update failed: ' : '设置优先级失败：') + (e && e.message ? e.message : ''), 'err');
          }
        }));
        $$('[data-orch-toggle]').forEach(b => b.addEventListener('click', async () => {
          await API.orchProviderToggle(b.dataset.orchToggle, b.dataset.orchOn !== '1');
          toast('已切换渠道状态');
          refreshModelsHub();
        }));
        $$('[data-orch-fetch]').forEach(b => b.addEventListener('click', async () => {
          toast(`正在从渠道 [${b.dataset.orchFetch}] 拉取模型列表…`);
          try {
            const res = await API.orchProviderFetchModels(b.dataset.orchFetch);
            toast(`渠道 [${b.dataset.orchFetch}] 拉取成功，共 ${(res.models || []).length} 个模型`);
            refreshModelsHub();
          } catch (e) { toast(`拉取失败：${e.message}`, 'err'); }
        }));
        $$('[data-orch-test]').forEach(b => b.addEventListener('click', async () => {
          const pid = b.dataset.orchTest;
          const oldTxt = b.textContent;
          try {
            b.disabled = true; b.textContent = '测速中…';
            toast(`正在测试渠道 [${pid}] 默认模型连通与延迟…`);
            const res = await API.orchProviderTest(pid);
            const r = res?.result || res || {};
            const ok = r.ok !== false && !r.error;
            const enT = (typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en');
            toast(
              ok
                ? (enT ? `Channel [${pid}] OK: ${r.latencyMs ?? '-'}ms${r.model ? ` (${r.model})` : ''}` : `渠道 [${pid}] 测速正常：${r.latencyMs ?? '-'}ms${r.model ? ` (${r.model})` : ''}`)
                : (enT ? `Channel [${pid}] test failed: ${r.error || r.message || 'unavailable'}` : `渠道 [${pid}] 测速异常：${r.error || r.message || '不可用'}`),
              ok ? 'ok' : 'err'
            );
            refreshModelsHub();
          } catch (e) {
            const emsg = (e && e.message) ? e.message : String(e || '未知错误');
            try { toast(`渠道 [${pid}] 测速失败：${emsg}`, 'err'); } catch { /* toast 失败不影响按钮恢复 */ }
          } finally {
            try { b.disabled = false; b.textContent = oldTxt; } catch { /* 恢复按钮兜底 */ }
          }
        }));
        $$('[data-orch-reset]').forEach(b => b.addEventListener('click', async () => {
          try {
            await API.orchBreakerReset(b.dataset.orchReset);
            toast((typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en') ? `Breaker reset for [${b.dataset.orchReset}]` : `已复位 [${b.dataset.orchReset}] 熔断器`);
            refreshModelsHub();
          } catch (e) { toast(((typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en') ? 'Breaker reset failed: ' : '复位熔断器失败：') + (e && e.message ? e.message : ''), 'err'); }
        }));
        $$('[data-orch-health-reset]').forEach(b => b.addEventListener('click', async () => {
          const pid = b.dataset.orchHealthReset;
          try {
            await API.orchHealthReset(pid);
            toast((typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en') ? `Health score reset for [${pid}]` : `已重置 [${pid}] 健康分`);
            refreshModelsHub();
          } catch (e) {
            toast(((typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en') ? 'Health reset failed: ' : '重置健康分失败：') + (e && e.message ? e.message : ''), 'err');
          }
        }));
        $$('[data-orch-del]').forEach(b => b.addEventListener('click', async () => {
          try {
            await API.orchProviderDelete(b.dataset.orchDel);
            toast((typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en') ? `Deleted channel [${b.dataset.orchDel}]` : `已删除渠道 [${b.dataset.orchDel}]`);
            refreshModelsHub();
          } catch (e) { toast(((typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en') ? 'Delete failed: ' : '删除渠道失败：') + (e && e.message ? e.message : ''), 'err'); }
        }));
      }
      if (ost.config?.routing?.profiles || ost.breakers) {
        renderRoutingAndBreakers(ost.config?.routing?.profiles || {}, ost.breakers || {});
      }
      // 渲染全部执行手角色预设卡片矩阵（对齐哈基米调度引擎原版交互：内联首选模型下拉 + 备用容灾链排序 + 添加备用下拉）
      const rolesGrid = $('#orch-roles-cards-grid');
      if (rolesGrid) {
        const profiles = ost.config?.routing?.profiles || {};
        window._ORCH_PROFILES_CACHE = profiles;
        const modelChoices = [];
        provs.filter(p => p && p.enabled !== false).forEach(p => {
          const ms = Array.isArray(p.models) && p.models.length ? p.models : (p.defaultModel ? [p.defaultModel] : []);
          ms.forEach(mid => {
            modelChoices.push({ provider: p.id, provName: p.name || p.id, model: mid, value: `${p.id}::${mid}` });
          });
        });
        rolesGrid.innerHTML = Object.entries(profiles).map(([rk, rv]) => {
          const fbs = Array.isArray(rv.fallbacks) ? rv.fallbacks : [];
          let pId = rv.provider || '', mId = rv.model || '';
          if ((!pId || !mId) && rv.primary && rv.primary.includes(':')) {
            const idx = rv.primary.indexOf(':');
            pId = rv.primary.slice(0, idx);
            mId = rv.primary.slice(idx + 1);
          }
          const curPrimVal = (pId && mId && pId !== 'auto') ? `${pId}::${mId}` : '';
          const primOpts = [
            `<option value="auto::default"${!curPrimVal ? ' selected' : ''}>auto / default</option>`,
            ...modelChoices.map(c => `<option value="${esc(c.value)}"${curPrimVal === c.value ? ' selected' : ''}>${esc(c.provName)} / ${esc(c.model)}</option>`)
          ];
          if (curPrimVal && !modelChoices.some(c => c.value === curPrimVal)) {
            primOpts.push(`<option value="${esc(curPrimVal)}" selected>${esc(pId)} / ${esc(mId)}</option>`);
          }
          const fbOpts = [
            `<option value="">-- 请选择模型 --</option>`,
            ...modelChoices.map(c => `<option value="${esc(c.provider)}:${esc(c.model)}">${esc(c.provName)} / ${esc(c.model)}</option>`)
          ].join('');
          return `<div style="padding:12px;border:1px solid var(--border);border-radius:10px;background:var(--input-bg);display:flex;flex-direction:column;gap:7px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">
              <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
                <b style="font-size:13px">${esc(rv.label || rk)}</b>
                <span class="tag" style="font-size:10.5px;padding:1px 6px">${esc(rk)}</span>
                ${rk === 'default' ? '<span class="tag ok" style="font-size:10.5px;padding:1px 6px">默认</span>' : ''}
                ${rv.reasoningEffort ? `<span class="tag ice" style="font-size:10.5px;padding:1px 6px">思考:${esc(effortShortLabel(rv.reasoningEffort))}</span>` : ''}
                ${rv.systemPrompt ? '<span class="tag ice" style="font-size:10.5px;padding:1px 6px">含专属指令</span>' : ''}
              </div>
              <div style="display:flex;gap:4px">
                <button class="btn ghost" style="padding:2px 8px;font-size:11px" data-role-pick="${esc(rk)}">设定</button>
                ${!['default','coder','fast','reasoner'].includes(rk) ? `<button class="btn ghost" style="padding:2px 6px;font-size:11px;color:var(--err,#f87171)" data-role-del="${esc(rk)}">删</button>` : ''}
              </div>
            </div>
            <div class="dim" style="font-size:11.5px;line-height:1.45">${esc(rv.description || '')}</div>
            <div style="display:grid;grid-template-columns:1fr 122px;gap:6px">
              <div>
                <div class="dim" style="font-size:11px;margin-bottom:3px">首选模型 (Primary)</div>
                <select class="inp" style="width:100%;padding:5px 8px;font-size:12px" data-role-primary="${esc(rk)}">${primOpts.join('')}</select>
              </div>
              <div>
                <div class="dim" style="font-size:11px;margin-bottom:3px">思考档位</div>
                <select class="inp" style="width:100%;padding:5px 6px;font-size:12px" data-role-effort="${esc(rk)}">${effortOptionsHtml(rv.reasoningEffort || '', true)}</select>
              </div>
            </div>
            <div style="font-size:11px;margin-top:2px">
              <div class="dim" style="margin-bottom:4px">备用容灾链 (Fallback 顺序)</div>
              <div style="display:flex;flex-direction:column;gap:4px;margin-bottom:6px">
                ${fbs.length ? fbs.map((fb, idx) => {
                  const label = typeof fb === 'string' ? fb : `${fb.provider || ''}:${fb.model || ''}`;
                  return `<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 8px;border:1px solid var(--border);border-radius:7px;background:var(--glass-card)">
                    <span style="font-family:var(--mono);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">#${idx + 1} · ${esc(label)}</span>
                    <span style="display:inline-flex;gap:3px;flex:none">
                      <button class="btn ghost" style="padding:1px 6px;font-size:10.5px;border-radius:999px" data-fb-up="${esc(rk)}" data-fb-idx="${idx}" title="上移">↑</button>
                      <button class="btn ghost" style="padding:1px 6px;font-size:10.5px;border-radius:999px" data-fb-dn="${esc(rk)}" data-fb-idx="${idx}" title="下移">↓</button>
                      <button class="btn ghost" style="padding:1px 6px;font-size:10.5px;border-radius:999px;color:var(--err,#f87171)" data-fb-rm="${esc(rk)}" data-fb-idx="${idx}" title="移除">✕</button>
                    </span>
                  </div>`;
                }).join('') : '<div class="dim" style="font-size:11px;padding:2px 0">暂无备用模型</div>'}
              </div>
              <div style="display:flex;gap:6px;align-items:center">
                <select class="inp" style="flex:1;min-width:0;padding:4px 8px;font-size:11.5px" data-role-fb-sel="${esc(rk)}">${fbOpts}</select>
                <button class="btn ghost" style="padding:4px 9px;font-size:11.5px;white-space:nowrap" data-fb-add-sel="${esc(rk)}">+ 添加备用</button>
              </div>
            </div>
          </div>`;
        }).join('');
        $$('[data-role-primary]').forEach(sel => sel.addEventListener('change', async () => {
          const rk = sel.dataset.rolePrimary;
          const [prov, ...mParts] = sel.value.split('::');
          const mod = mParts.join('::');
          const rv = profiles[rk] || {};
          const prim = prov === 'auto' ? '' : `${prov}:${mod}`;
          await API.orchSaveRole({ ...rv, key: rk, primary: prim, provider: prov === 'auto' ? '' : prov, model: mod === 'default' ? '' : mod });
          toast(`已更新 [${rv.label || rk}] 首选模型为 ${prov} / ${mod}`);
          refreshModelsHub();
        }));
        $$('[data-role-effort]').forEach(sel => sel.addEventListener('change', async () => {
          const rk = sel.dataset.roleEffort;
          const rv = profiles[rk] || {};
          const eff = sel.value || '';
          await API.orchSaveRole({ ...rv, key: rk, reasoningEffort: eff });
          toast(`已更新 [${rv.label || rk}] 思考档位为 ${eff ? effortShortLabel(eff) : '默认'}`);
          refreshModelsHub();
        }));
        $$('[data-role-pick]').forEach(b => b.addEventListener('click', () => {
          const rk = b.dataset.rolePick;
          const rv = profiles[rk] || {};
          let pId = rv.provider || '', mId = rv.model || '';
          if ((!pId || !mId) && rv.primary && rv.primary.includes(':')) {
            const idx = rv.primary.indexOf(':');
            pId = rv.primary.slice(0, idx);
            mId = rv.primary.slice(idx + 1);
          }
          if ($('#orch-role-modal-title')) $('#orch-role-modal-title').textContent = `执行手设定 · ${rk}`;
          if ($('#orch-role-name')) $('#orch-role-name').value = rk;
          if ($('#orch-role-label')) $('#orch-role-label').value = rv.label || '';
          if (typeof populateRoleModalSelects === 'function') populateRoleModalSelects(pId, mId);
          if ($('#orch-role-mode')) $('#orch-role-mode').value = rv.mode || rv.defaultMode || '';
          if ($('#orch-role-effort')) $('#orch-role-effort').value = rv.reasoningEffort || '';
          if ($('#orch-role-sysprompt')) $('#orch-role-sysprompt').value = rv.systemPrompt || '';
          if ($('#orch-role-avoid')) $('#orch-role-avoid').value = Array.isArray(rv.avoidConditions) ? rv.avoidConditions.join('; ') : '';
          $('#orch-role-modal')?.classList.add('open');
        }));
        const saveRoleFallbacks = async (rk, nextFbs) => {
          const rv = profiles[rk] || {};
          await API.orchSaveRole({ ...rv, key: rk, fallbacks: nextFbs });
          toast(`已更新角色 [${rk}] 备用容灾链`);
          refreshModelsHub();
        };
        $$('[data-fb-add-sel]').forEach(b => b.addEventListener('click', async () => {
          const rk = b.dataset.fbAddSel;
          const sel = document.querySelector(`[data-role-fb-sel="${CSS.escape(rk)}"]`);
          const v = (sel?.value || '').trim();
          if (!v) { toast('请先在左侧下拉框选择一个备用模型', 'err'); return; }
          const cur = Array.isArray((profiles[rk] || {}).fallbacks) ? [...profiles[rk].fallbacks] : [];
          if (!cur.includes(v)) cur.push(v);
          await saveRoleFallbacks(rk, cur);
        }));
        $$('[data-fb-up]').forEach(b => b.addEventListener('click', async () => {
          const rk = b.dataset.fbUp, idx = Number(b.dataset.fbIdx);
          const cur = [...((profiles[rk] || {}).fallbacks || [])];
          if (idx <= 0 || idx >= cur.length) return;
          [cur[idx - 1], cur[idx]] = [cur[idx], cur[idx - 1]];
          await saveRoleFallbacks(rk, cur);
        }));
        $$('[data-fb-dn]').forEach(b => b.addEventListener('click', async () => {
          const rk = b.dataset.fbDn, idx = Number(b.dataset.fbIdx);
          const cur = [...((profiles[rk] || {}).fallbacks || [])];
          if (idx < 0 || idx >= cur.length - 1) return;
          [cur[idx], cur[idx + 1]] = [cur[idx + 1], cur[idx]];
          await saveRoleFallbacks(rk, cur);
        }));
        $$('[data-fb-rm]').forEach(b => b.addEventListener('click', async () => {
          const rk = b.dataset.fbRm, idx = Number(b.dataset.fbIdx);
          const cur = [...((profiles[rk] || {}).fallbacks || [])];
          cur.splice(idx, 1);
          await saveRoleFallbacks(rk, cur);
        }));
        $$('[data-role-del]').forEach(b => b.addEventListener('click', async () => {
          await API.orchDeleteRole(b.dataset.roleDel);
          toast(`已删除自定义角色 [${b.dataset.roleDel}]`);
          refreshModelsHub();
        }));
      }
      // 省流账本智能额度节省分析（时间段筛选 + 走势图 + 周参考额度 % + 诊断建议 + 按项目/会话/渠道）
      const an = ost.analytics || {};
      window._LAST_LEDGER_ANALYTICS = an;
      const fmtTok = (n) => Number(n || 0).toLocaleString();
      const renderLedgerByRange = () => {
        const liveAn = window._LAST_LEDGER_ANALYTICS || an;
        const enLang = (typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en');
        const range = window._LEDGER_RANGE || '7d';
        const todayMode = window._LEDGER_TODAY_MODE === 'today0' ? 'today0' : '24h';
        const now = Date.now();
        const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
        const btn24 = $('#btn-ledger-range-24h') || document.querySelector('#orch-ledger-range-tabs [data-lrange="24h"]');
        if (btn24) {
          btn24.textContent = enLang
            ? (todayMode === 'today0' ? 'Today (00:00)' : 'Today (24h)')
            : (todayMode === 'today0' ? '今天 (0点)' : '今天 (24H)');
          btn24.title = enLang
            ? (todayMode === 'today0' ? 'Now: since local midnight · click to switch to last 24h' : 'Now: last 24h · click to switch to since local midnight')
            : (todayMode === 'today0' ? '当前：从本地 0 点起算，点击切换回最近 24 小时' : '当前：最近 24 小时，点击切换为从本地 0 点起算');
        }
        const sd = $('#orch-ledger-start')?.value ? new Date($('#orch-ledger-start').value + 'T00:00:00').getTime() : 0;
        const ed = $('#orch-ledger-end')?.value ? new Date($('#orch-ledger-end').value + 'T23:59:59').getTime() : 0;
        const startOfDay = (ts) => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
        const endOfDay = (ts) => startOfDay(ts) + 86400000 - 1;
        const hourStart = (ts) => { const d = new Date(ts); d.setMinutes(0, 0, 0); return d.getTime(); };
        const customRange = !!(sd || ed);
        let minTs = 0, maxTs = now + 86400000;
        let hourly = false;
        if (customRange) {
          minTs = sd || 0;
          maxTs = ed || (now + 86400000);
        } else if (range === '24h') {
          hourly = true;
          if (todayMode === 'today0') {
            minTs = startOfToday.getTime();
            maxTs = startOfToday.getTime() + 24 * 3600 * 1000 - 1;
          } else {
            minTs = hourStart(now) - 23 * 3600 * 1000;
            maxTs = now + 3600 * 1000;
          }
        } else if (range === '7d') {
          minTs = startOfDay(now - 6 * 86400 * 1000);
          maxTs = endOfDay(now);
        } else if (range === '30d') {
          minTs = startOfDay(now - 29 * 86400 * 1000);
          maxTs = endOfDay(now);
        }

        // 优先用持久化小时聚合账本（全历史，不受 runs/index.json 200 条轮转影响）
        const hourlySource = Array.isArray(liveAn.hourlyTimeline) && liveAn.hourlyTimeline.length ? liveAn.hourlyTimeline : null;
        let allTl = hourlySource || (Array.isArray(liveAn.timeline) ? liveAn.timeline : []);
        if (!allTl.length) {
          // 兼容尚未重启的旧版后端进程：直接从 ost.runs + ost.archivedRuns 实时合成时间线
          const rawRuns = [...(ost.runs || []), ...(ost.archivedRuns || [])];
          allTl = rawRuns.map(r => {
            const ts = Number(r.startedAt || r.finishedAt || r.ts || 0);
            const pTok = Number(r.usage?.promptTokens || r.promptTokens || 0);
            const cTok = Number(r.usage?.completionTokens || r.completionTokens || 0);
            const tTok = Number(r.usage?.totalTokens || r.totalTokens || r.tokens || (pTok + cTok));
            const cachedTok = Math.min(pTok, Math.max(0, Number(r.usage?.cachedTokens || r.usage?.cache_read_input_tokens || 0)));
            return {
              ts,
              ok: !!(r.ok || r.status === 'completed' || r.status === 'success'),
              promptTokens: pTok,
              totalTokens: tTok,
              cachedTokens: cachedTok,
              savedMainTokens: Math.round(tTok * 0.75),
            };
          }).filter(x => x.ts > 0).sort((a, b) => a.ts - b.ts);
        }
        const ms = liveAn.mainSession || {};
        const mainEnabled = ms.enabled !== false;
        const mainAll = mainEnabled && Array.isArray(ms.timeline) ? ms.timeline : [];
        const mainTl = mainAll.filter(x => x.ts >= minTs && x.ts <= maxTs);
        const mainTot = mainTl.reduce((s, x) => s + (x.totalTokens || 0), 0);
        const mainPrompt = mainTl.reduce((s, x) => s + (x.promptTokens || 0), 0);
        const mainCached = mainTl.reduce((s, x) => s + (x.cachedTokens || 0), 0);
        const mainSaved = mainTl.reduce((s, x) => s + (Number(x.savedMainTokens) || 0), 0);
        const tl = allTl.filter(x => x.ts >= minTs && x.ts <= maxTs);
        const tot = liveAn.totals || {};

        // 若 timeline 为空且为 all，回退到 totals；主会话外接模型流量同样替主脑卸载额度，并入省主脑统计
        const useTl = allTl.length > 0;
        const sumSaved = (useTl ? tl.reduce((s, x) => s + (x.savedMainTokens || 0), 0) : (tot.estimatedSavedMainTokens || 0)) + mainSaved;
        const sumTot = (useTl ? tl.reduce((s, x) => s + (x.totalTokens || 0), 0) : (tot.totalTokens || 0)) + mainTot;
        const sumPrompt = (useTl ? tl.reduce((s, x) => s + (x.promptTokens || 0), 0) : (tot.promptTokens || 0)) + mainPrompt;
        const sumCached = (useTl ? tl.reduce((s, x) => s + (x.cachedTokens || 0), 0) : (tot.cachedTokensTotal || 0)) + mainCached;
        const sumRuns = useTl ? tl.reduce((s, x) => s + (Number(x.runs) || 1), 0) : Number(tot.totalRuns || an.totalRuns || 0);
        const sumOk = useTl ? tl.reduce((s, x) => {
          const comp = x.completed != null ? x.completed : x.okCount;
          return s + Number(comp != null ? comp : (x.ok ? 1 : 0));
        }, 0) : Number(tot.completedRuns || an.okRuns || 0);
        const cacheRate = sumPrompt > 0 ? Math.round((sumCached / sumPrompt) * 1000) / 10 : (tot.cacheHitRate || 0);

        const msChk = $('#orch-ledger-include-main-session');
        if (msChk) msChk.checked = mainEnabled;
        const msSummary = $('#orch-ledger-main-session-summary');
        if (msSummary) {
          const msr = ms.summary || {};
          const allCount = Number(msr.count ?? mainAll.length);
          const allTot = Number(msr.totalTokens ?? mainAll.reduce((s, x) => s + (x.totalTokens || 0), 0));
          const allCached = Number(msr.cachedTokens ?? mainAll.reduce((s, x) => s + (x.cachedTokens || 0), 0));
          let msTxt;
          if (!mainEnabled) {
            msTxt = enLang
              ? 'Main-session external usage: OFF (tracks external-model tokens only; Gemini native models never counted)'
              : '主会话外接模型统计：已关闭（仅统计主会话外接模型流量；Gemini 自带模型永不记入）';
          } else if (allCount > 0) {
            msTxt = enLang
              ? `Main-session external usage: ON · current range ${mainTl.length} / ${fmtTok(mainTot)} tok · all-time ${allCount} / ${fmtTok(allTot)} tok (cached ${fmtTok(allCached)} tok) · external models only, Gemini native excluded`
              : `主会话外接模型统计：已开启 · 当前时段 ${mainTl.length} 次 / ${fmtTok(mainTot)} tok · 历史累计 ${allCount} 次 / ${fmtTok(allTot)} tok（缓存 ${fmtTok(allCached)} tok）· 仅统计外接模型，不含 Gemini 自带模型`;
          } else {
            msTxt = enLang
              ? 'Main-session external usage: ON · no main-session external traffic yet (external models only; Gemini native models excluded)'
              : '主会话外接模型统计：已开启 · 暂无主会话外接模型流量（仅统计外接模型，不含 Gemini 自带模型）';
          }
          if (mainEnabled && allCount === 0) {
            if (liveAn.unifiedMainSession && liveAn.unifiedMainSession.patchFreeReady) {
              msTxt += enLang
                ? ' · Patch-free dual-track transcript reader active (client upgrades will not lose tracking).'
                : ' · 免补丁只读双轨统计已激活（客户端升级不掉账）。';
            } else if (ms.recorderInstalled === false) {
              msTxt += enLang
                ? ' · ⚠ Installed Antigravity client patch is outdated (does not write main-session usage log). Close Antigravity and re-run the Azure Orbit runtime patch to start recording.'
                : ' · ⚠ 当前反重力客户端补丁为旧版（不会写入主会话用量日志），请关闭反重力后重跑 Azure Orbit 运行时补丁脚本即可开始记录';
            } else if (ms.recorderInstalled === undefined) {
              msTxt += enLang
                ? ' · ⚠ Console backend is still running old code (missing main-session recorder probe). Restart the console or reload the plugin.'
                : ' · ⚠ 控制台后端仍是旧进程（缺少主会话记录器探针），请重启控制台或重载插件';
            } else if (ms.recorderInstalled === true) {
              msTxt += enLang
                ? ' · Client patch ready — will count after the next external-model request in the main session (Gemini native models excluded).'
                : ' · 客户端补丁已就绪，下一次在主会话调用外接模型后即会记入（不含 Gemini 自带模型）';
            }
          }
          msSummary.textContent = msTxt;
        }

        if ($('#kpi-saved-tokens')) $('#kpi-saved-tokens').textContent = fmtTok(sumSaved) + ' tok';
        if ($('#kpi-saved-sub')) $('#kpi-saved-sub').textContent = enLang
          ? `External ${fmtTok(sumTot)} tok · ${sumRuns} runs` + (mainTl.length ? ` · main session ${mainTl.length}` : '')
          : `外接分流 ${fmtTok(sumTot)} tok · 派单 ${sumRuns} 次` + (mainTl.length ? ` · 主会话 ${mainTl.length} 次` : '');
        if ($('#kpi-cache-rate')) {
          $('#kpi-cache-rate').textContent = `${cacheRate}%`;
          $('#kpi-cache-rate').style.color = cacheRate >= 60 ? '#34d399' : (cacheRate >= 30 ? '#fbbf24' : '#f87171');
        }
        if ($('#kpi-cache-box')) {
          $('#kpi-cache-box').style.borderColor = cacheRate >= 60 ? 'rgba(52,211,153,0.45)' : (cacheRate >= 30 ? 'rgba(251,191,36,0.4)' : 'rgba(248,113,113,0.45)');
        }
        if ($('#kpi-cache-sub')) $('#kpi-cache-sub').textContent = `命中 ${fmtTok(sumCached)} tok`;
        if ($('#kpi-run-rate')) {
          $('#kpi-run-rate').textContent = sumRuns > 0 ? `${Math.round((sumOk / sumRuns) * 1000) / 10}%` : '-';
          if ($('#kpi-run-sub')) $('#kpi-run-sub').textContent = `完成 ${sumOk} / ${sumRuns} 次 · ¥${Number(tot.estimatedCostCNY || 0).toFixed(3)}`;
        }

        // Bento 观测卡：双轨主会话 / 异常雷达 / 宿主额度匀速只读摘要
        const ums = liveAn.unifiedMainSession || null;
        if ($('#kpi-dual-track')) {
          if (ums) {
            const extT = Number(ums.externalSummary?.totalTokens || 0);
            const natT = Number(ums.nativeSummary?.totalTokens || 0);
            $('#kpi-dual-track').textContent = enLang
              ? `Ext ${fmtTok(extT)} · Native ${fmtTok(natT)}`
              : `外接 ${fmtTok(extT)} · 原生 ${fmtTok(natT)}`;
            if ($('#kpi-dual-track-badge')) $('#kpi-dual-track-badge').textContent = ums.mode === 'transcript+proxy' ? '双信源增强' : '免补丁只读';
            if ($('#kpi-dual-track-sub')) $('#kpi-dual-track-sub').textContent = enLang
              ? `${ums.filesScanned || 0} sessions scanned · Ext ${ums.externalSummary?.count || 0} / Native ${ums.nativeSummary?.count || 0} turns`
              : `已扫描 ${ums.filesScanned || 0} 会话 · 外接 ${ums.externalSummary?.count || 0} 轮 / 原生 ${ums.nativeSummary?.count || 0} 轮`;
          } else {
            $('#kpi-dual-track').textContent = fmtTok(mainTot) + ' tok';
            if ($('#kpi-dual-track-sub')) $('#kpi-dual-track-sub').textContent = `${mainAll.length} 次主会话外接记录`;
          }
        }
        if ($('#kpi-anomaly-radar')) {
          const ac = ums?.anomalyCounts || {};
          const drops = Number(ac.shortIntervalCacheDrop || 0);
          const swaps = Number(ac.modelChanged || 0);
          const comps = Number(ac.compactionBefore || 0);
          $('#kpi-anomaly-radar').textContent = drops > 0
            ? (enLang ? `${drops} Cache Drops` : `${drops} 次掉缓存断崖`)
            : (enLang ? 'Healthy (0 Cliffs)' : '健康（0 断崖）');
          $('#kpi-anomaly-radar').style.color = drops > 0 ? '#fbbf24' : '#34d399';
          if ($('#kpi-anomaly-box')) $('#kpi-anomaly-box').style.borderColor = drops > 0 ? 'rgba(251,191,36,0.45)' : 'rgba(52,211,153,0.45)';
          if ($('#kpi-anomaly-sub')) $('#kpi-anomaly-sub').textContent = enLang
            ? `Model swaps ${swaps} · Compactions ${comps} · Click to inspect`
            : `切模 ${swaps} · 压缩 ${comps} · 点击看流水`;
        }
        if ($('#kpi-quota-pace-mini') && typeof API?.hostQuota === 'function' && !window._BENTO_QUOTA_LOADING) {
          window._BENTO_QUOTA_LOADING = true;
          API.hostQuota().then((qRes) => {
            const snap = qRes && qRes.snapshot ? qRes.snapshot : null;
            if (!snap || !Array.isArray(snap.groups)) {
              $('#kpi-quota-pace-mini').textContent = enLang ? 'No snapshot' : '暂无快照';
              if ($('#kpi-quota-pace-sub')) $('#kpi-quota-pace-sub').textContent = enLang ? 'Read-only cache' : '仅读本地缓存，不调 CLI';
              return;
            }
            const buckets = snap.groups.flatMap((g) => Array.isArray(g?.buckets) ? g.buckets : []);
            const wk = buckets.find((b) => b.window === 'weekly') || buckets[0];
            if (wk) {
              const p = wk.pacing;
              const pTxt = p ? (p.status === 'ahead' ? `富裕 +${p.deltaPct}%` : (p.status === 'behind' ? `偏快 ${p.deltaPct}%` : '匀速')) : '';
              $('#kpi-quota-pace-mini').textContent = `${wk.window === 'weekly' ? '周剩余' : '5h剩余'} ${wk.remainingPct ?? '?'}%`;
              if ($('#kpi-quota-pace-sub')) $('#kpi-quota-pace-sub').textContent = pTxt ? `7d 刻度：${pTxt}` : (wk.name || '');
            }
          }).catch(() => {}).finally(() => { window._BENTO_QUOTA_LOADING = false; });
        }

        // 近 7 天周参考额度节省百分比估算（含主会话外接模型省流）
        const week7Ts = now - 7 * 86400 * 1000;
        const mainWeekSaved = mainEnabled ? mainAll.filter(x => x.ts >= week7Ts).reduce((s, x) => s + (Number(x.savedMainTokens) || 0), 0) : 0;
        const weekSaved = (useTl
          ? allTl.filter(x => x.ts >= week7Ts).reduce((s, x) => s + (x.savedMainTokens || 0), 0)
          : (tot.estimatedSavedMainTokens || 0)) + mainWeekSaved;
        const baseM = Math.max(1, Number($('#orch-weekly-base-m')?.value || 10));
        const pct = Math.min(999, Math.round((weekSaved / (baseM * 1e6)) * 1000) / 10);
        if ($('#kpi-weekly-pct')) $('#kpi-weekly-pct').textContent = `≈ ${pct}%`;
        if ($('#kpi-weekly-sub')) $('#kpi-weekly-sub').textContent = `近7天省 ${fmtTok(weekSaved)} / ${baseM}M 基准`;

        // 绘制 SVG 柱状 + 累计折线走势图（含主会话外接模型；桶按时间升序对齐，零值不画假柱）
        const chartEl = $('#orch-analytics-chart');
        if (chartEl) {
          const buckets = new Map();
          const dayKey = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
          const hourKey = (ts) => { const d = new Date(ts); return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:00`; };
          const ensureBucket = (keyTs, label, full) => {
            if (!buckets.has(keyTs)) buckets.set(keyTs, { keyTs, label, full, saved: 0, runs: 0, mainRuns: 0, mainSaved: 0 });
            return buckets.get(keyTs);
          };
          if (hourly) {
            if (todayMode === 'today0') {
              for (let h = 0; h < 24; h++) {
                const ts = startOfToday.getTime() + h * 3600 * 1000;
                const d = new Date(ts);
                ensureBucket(ts, `${String(d.getHours()).padStart(2, '0')}h`, hourKey(ts));
              }
            } else {
              const firstHour = hourStart(now) - 23 * 3600 * 1000;
              for (let i = 0; i < 24; i++) {
                const ts = firstHour + i * 3600 * 1000;
                const d = new Date(ts);
                ensureBucket(ts, `${String(d.getHours()).padStart(2, '0')}h`, hourKey(ts));
              }
            }
          } else if (!customRange && (range === '7d' || range === '30d')) {
            const days = range === '7d' ? 7 : 30;
            const baseDay = startOfDay(now);
            for (let i = days - 1; i >= 0; i--) {
              const ts = baseDay - i * 86400 * 1000;
              const k = dayKey(ts);
              ensureBucket(ts, k.slice(5), k);
            }
          } else if (customRange && sd && ed) {
            const s0 = startOfDay(sd), e0 = startOfDay(ed);
            const dayCount = Math.round((e0 - s0) / 86400000) + 1;
            if (dayCount > 0 && dayCount <= 366) {
              for (let i = 0; i < dayCount; i++) {
                const ts = s0 + i * 86400000;
                const k = dayKey(ts);
                ensureBucket(ts, k.slice(5), k);
              }
            }
          }
          const addPoint = (x, isMain) => {
            const ts = Number(x.ts) || 0;
            if (!(ts > 0)) return;
            const keyTs = hourly ? hourStart(ts) : startOfDay(ts);
            let b = buckets.get(keyTs);
            if (!b) {
              if (buckets.size > 0) return; // 预建桶模式下忽略范围外条目，避免乱序/多出桶
              const full = hourly ? hourKey(ts) : dayKey(ts);
              b = ensureBucket(keyTs, hourly ? full.slice(-5) : full.slice(5), full);
            }
            const sv = Number(x.savedMainTokens) || 0;
            b.saved += sv;
            if (isMain) { b.mainRuns++; b.mainSaved += sv; } else { b.runs += (Number(x.runs) || 1); }
          };
          for (const x of tl) addPoint(x, false);
          for (const x of mainTl) addPoint(x, true);
          const pts = Array.from(buckets.values()).sort((a, b) => a.keyTs - b.keyTs);
          const totalInPts = pts.reduce((s, p) => s + (p.saved || 0), 0);
          const spanDays = pts.length >= 2 ? (pts[pts.length - 1].keyTs - pts[0].keyTs) / 86400000 : 0;
          const useHeatmap = window._LEDGER_CHART_MODE === 'heatmap' || (window._LEDGER_CHART_MODE !== 'bars' && spanDays > 90);
          if ($('#btn-ledger-chart-bars')) $('#btn-ledger-chart-bars').classList.toggle('active', !useHeatmap);
          if ($('#btn-ledger-chart-heatmap')) $('#btn-ledger-chart-heatmap').classList.toggle('active', useHeatmap);
          if (!pts.length || totalInPts === 0) {
            chartEl.innerHTML = `<div class="muted" style="padding:22px;text-align:center">${enLang ? 'No delegation / main-session external savings in this period (try another range or dispatch a task first)' : '当前时间段暂无外派/主会话外接省流记录（可切换时间范围查看历史，或先派发一次协作）'}</div>`;
            if ($('#orch-chart-summary')) $('#orch-chart-summary').textContent = enLang
              ? `${pts.length} ${pts.length === 1 ? 'slot' : 'slots'} · 0 tok`
              : `${pts.length} 个时段 · 0 tok`;
          } else if (useHeatmap && !hourly) {
            const dailyMap = new Map();
            for (const p of pts) {
              const dk = dayKey(p.keyTs);
              const prev = dailyMap.get(dk) || { saved: 0, runs: 0 };
              prev.saved += p.saved || 0;
              prev.runs += (p.runs || 0) + (p.mainRuns || 0);
              dailyMap.set(dk, prev);
            }
            const endDay = startOfDay(pts[pts.length - 1].keyTs);
            const firstDay = startOfDay(pts[0].keyTs);
            const totalDays = Math.min(366, Math.max(7, Math.round((endDay - firstDay) / 86400000) + 1));
            const weeks = Math.ceil(totalDays / 7);
            const cell = 13, gap = 3, padL = 24, padT = 18;
            const W = Math.max(420, padL + weeks * (cell + gap) + 12);
            const H = padT + 7 * (cell + gap) + 10;
            const maxDay = Math.max(1, ...Array.from(dailyMap.values()).map(v => v.saved));
            const colors = ['rgba(148,163,184,0.14)', '#065f46', '#059669', '#10b981', '#34d399'];
            let rects = '';
            for (let i = 0; i < totalDays; i++) {
              const dTs = firstDay + i * 86400000;
              const dk = dayKey(dTs);
              const info = dailyMap.get(dk) || { saved: 0, runs: 0 };
              const lvl = info.saved <= 0 ? 0 : Math.min(4, Math.ceil((info.saved / maxDay) * 4));
              const col = Math.floor(i / 7);
              const row = new Date(dTs).getDay();
              const x = padL + col * (cell + gap);
              const y = padT + row * (cell + gap);
              const tip = `${dk} · 省 ${fmtTok(info.saved)} tok (${info.runs} 次)`;
              rects += `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="2" fill="${colors[lvl]}"><title>${esc(tip)}</title></rect>`;
            }
            chartEl.innerHTML = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:100%;height:150px;display:block">${rects}</svg>`;
            if ($('#orch-chart-summary')) $('#orch-chart-summary').textContent = enLang
              ? `${totalDays} days heatmap · total ${fmtTok(totalInPts)} tok`
              : `${totalDays} 天日历热力图 · 累计省 ${fmtTok(totalInPts)} tok`;
          } else {
            let cum = 0;
            pts.forEach(p => { cum += p.saved; p.cum = cum; });
            const maxBar = Math.max(1, ...pts.map(p => p.saved));
            const maxCum = Math.max(1, ...pts.map(p => p.cum));
            const W = Math.max(640, pts.length * 36);
            const H = 170, padL = 16, padR = 16, padT = 18, padB = 26;
            const plotW = W - padL - padR, plotH = H - padT - padB;
            const stepW = plotW / pts.length;
            const barW = Math.max(8, Math.min(26, stepW * 0.56));
            const barsSvg = pts.map((p, i) => {
              const cx = padL + stepW * (i + 0.5);
              const bh = p.saved > 0 ? Math.max(2, Math.round((p.saved / maxBar) * plotH)) : 0;
              const by = padT + plotH - bh;
              const showLbl = pts.length <= 14 || i % Math.ceil(pts.length / 12) === 0 || i === pts.length - 1;
              const tip = enLang
                ? `${p.full} · saved ${fmtTok(p.saved)} tok (${p.runs} run${p.runs === 1 ? '' : 's'}${p.mainRuns ? ` + ${p.mainRuns} main-session` : ''}) · cumulative ${fmtTok(p.cum)}`
                : `${p.full} · 省 ${fmtTok(p.saved)} tok (${p.runs} 次派单${p.mainRuns ? ` + 主会话 ${p.mainRuns} 次` : ''}) · 累计 ${fmtTok(p.cum)}`;
              return `<g>
                ${p.saved > 0 ? `<rect x="${(cx - barW / 2).toFixed(1)}" y="${by}" width="${barW.toFixed(1)}" height="${bh}" rx="3" fill="url(#hagBarGrad)" opacity="0.88"><title>${esc(tip)}</title></rect>` : ''}
                <rect x="${(cx - stepW * 0.5).toFixed(1)}" y="${padT}" width="${stepW.toFixed(1)}" height="${plotH}" fill="transparent"><title>${esc(tip)}</title></rect>
                ${showLbl ? `<text x="${cx.toFixed(1)}" y="${H - 7}" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.62">${esc(p.label)}</text>` : ''}
              </g>`;
            }).join('');
            const linePts = pts.map((p, i) => {
              const cx = padL + stepW * (i + 0.5);
              const cy = padT + plotH - Math.round((p.cum / maxCum) * plotH);
              return `${cx.toFixed(1)},${cy.toFixed(1)}`;
            }).join(' ');
            const dotsSvg = pts.map((p, i) => {
              const cx = padL + stepW * (i + 0.5);
              const cy = padT + plotH - Math.round((p.cum / maxCum) * plotH);
              return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3" fill="#34d399"><title>${esc(p.full)} ${enLang ? 'cumulative saved' : '累计省'} ${fmtTok(p.cum)} tok</title></circle>`;
            }).join('');
            chartEl.innerHTML = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:100%;height:170px;display:block">
              <defs><linearGradient id="hagBarGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#818cf8"/><stop offset="100%" stop-color="#34d399" stop-opacity="0.7"/></linearGradient></defs>
              <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="currentColor" stroke-opacity="0.16"/>
              ${barsSvg}
              <polyline fill="none" stroke="#34d399" stroke-width="2" stroke-linejoin="round" points="${linePts}"/>
              ${dotsSvg}
            </svg>`;
            if ($('#orch-chart-summary')) $('#orch-chart-summary').textContent = enLang
              ? `${pts.length} ${pts.length === 1 ? 'slot' : 'slots'} · cumulative savings ${fmtTok(cum)} tok` + (mainTl.length ? ` · incl. ${mainTl.length} main-session` : '')
              : `${pts.length} 个时段 · 累计节省 ${fmtTok(cum)} tok` + (mainTl.length ? ` · 含主会话 ${mainTl.length} 次` : '');
          }
        }
      };
      window._renderLedgerByRange = renderLedgerByRange;
      renderLedgerByRange();
      if ($('#orch-analytics-insights')) {
        const ins = Array.isArray(an.insights) ? an.insights : [];
        $('#orch-analytics-insights').innerHTML = ins.map(it => {
          const bd = it.level === 'warn' ? 'rgba(245,158,11,0.45)' : it.level === 'good' ? 'rgba(5,150,105,0.45)' : 'var(--border)';
          const ic = it.level === 'warn' ? '⚠️' : it.level === 'good' ? '💡' : '📊';
          return `<div style="padding:8px 12px;border:1px solid ${bd};border-radius:8px;background:var(--input-bg);font-size:12px"><b>${ic} ${esc(it.title || '')}</b><span class="dim" style="margin-left:8px">${esc(it.detail || '')}</span></div>`;
        }).join('');
      }
      const projs = Array.isArray(an.byProject) ? an.byProject : [];
      if ($('#orch-ledger-proj-filter')) {
        const prevProj = $('#orch-ledger-proj-filter').value || '';
        $('#orch-ledger-proj-filter').innerHTML = '<option value="">全部项目</option>' + projs.map(p => `<option value="${esc(p.projectPath)}">${esc(p.projectName)} (${p.runs})</option>`).join('');
        $('#orch-ledger-proj-filter').value = prevProj;
      }
      if ($('#orch-analytics-projects')) {
        $('#orch-analytics-projects').innerHTML = projs.length
          ? `<div style="display:grid;gap:8px">${projs.map(p => `<div style="padding:10px 12px;border:1px solid var(--border);border-radius:8px;background:var(--input-bg)">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                <div><b style="font-size:13px">${esc(p.projectName)}</b> <span class="dim" style="font-size:11px;font-family:var(--mono)">${esc(p.projectPath)}</span></div>
                <span class="tag ok" style="font-size:11px">估算省主脑 ${fmtTok(p.savedMainTokens)} tok (${p.savedSharePct || 0}%)</span>
              </div>
              <div style="height:5px;background:var(--border);border-radius:999px;overflow:hidden;margin:7px 0"><div style="height:100%;width:${Math.min(100, Math.max(2, p.savedSharePct || 0))}%;background:linear-gradient(90deg,#10b981,#6366f1)"></div></div>
              <div class="dim" style="font-size:11.5px">派单 <b>${p.runs}</b> 次 · 成功率 <b>${p.successRate}%</b> · 外接 <b>${fmtTok(p.totalTokens)}</b> tok · 缓存命中 <b>${p.cacheHitRate}%</b> · 估算 ¥${Number(p.estimatedCostCNY || 0).toFixed(4)} / $${Number(p.estimatedCostUSD || 0).toFixed(4)}</div>
            </div>`).join('')}</div>`
          : '<div class="muted">暂无按项目消费统计</div>';
      }
      const renderLedgerSessions = () => {
        if (!$('#orch-analytics-sessions')) return;
        const pf = $('#orch-ledger-proj-filter')?.value || '';
        const sess = (Array.isArray(an.bySession) ? an.bySession : []).filter(s => !pf || s.projectPath === pf);
        $('#orch-analytics-sessions').innerHTML = sess.length
          ? `<div style="display:grid;gap:7px">${sess.map(s => {
              const dt = s.lastAt ? new Date(s.lastAt).toLocaleString() : '-';
              return `<div style="padding:9px 12px;border:1px solid var(--border);border-radius:8px;background:var(--input-bg)">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                  <div><b style="font-size:12.5px">${esc(s.projectName || 'unknown')}</b> <span class="tag" style="font-size:10.5px">${esc(s.sessionId)}</span> ${s.runs >= 2 ? `<span class="tag ice" style="font-size:10.5px">🐝 编排协同 (${s.runs})</span>` : ''} ${s.overDelegated > 0 ? `<span class="tag err" style="font-size:10.5px">过派 ${s.overDelegated}</span>` : ''}</div>
                  <span class="tag ok" style="font-size:11px">省主脑 ${fmtTok(s.savedMainTokens)} tok</span>
                </div>
                <div class="dim" style="font-size:11.5px;margin-top:4px">${esc(dt)} · 派单 <b>${s.runs}</b> 次 (成功 ${s.successRate}%) · 耗时 <b>${Math.round((s.totalDurationMs || 0) / 1000)}s</b> · 缓存 <b>${s.cacheHitRate}%</b> · 模型: <span style="font-family:var(--mono)">${esc((s.models || []).join(', ') || '-')}</span></div>
              </div>`;
            }).join('')}</div>`
          : '<div class="muted">暂无按会话省流记录</div>';
      };
      renderLedgerSessions();
      window._renderLedgerSessions = renderLedgerSessions;
      if ($('#orch-analytics-table')) {
        const loadCmpState = () => {
          if (window._cmpState) return window._cmpState;
          let saved = {};
          try { saved = JSON.parse(localStorage.getItem('hg_cmp_state') || '{}') || {}; } catch {}
          window._cmpState = {
            filter: ['all', 'external', 'host'].includes(saved.filter) ? saved.filter : 'all',
            sortKey: typeof saved.sortKey === 'string' && saved.sortKey ? saved.sortKey : 'totalTokens',
            sortDir: saved.sortDir === 'asc' ? 'asc' : 'desc',
          };
          return window._cmpState;
        };
        const saveCmpState = (st) => {
          try { localStorage.setItem('hg_cmp_state', JSON.stringify(st)); } catch {}
        };
        const CMP_COLS = [
          { key: 'model', label: '模型', defaultDir: 'asc' },
          { key: 'count', label: '调用', defaultDir: 'desc' },
          { key: 'successRatePct', label: '成功率', defaultDir: 'desc' },
          { key: 'totalTokens', label: '总 Token', defaultDir: 'desc' },
          { key: 'cacheHitRatePct', label: '缓存命中', defaultDir: 'desc' },
          { key: 'avgTtftMs', label: '首字', defaultDir: 'desc' },
          { key: 'avgMs', label: '均耗时', defaultDir: 'desc' },
          { key: 'p95Ms', label: 'P95', defaultDir: 'desc' },
          { key: 'avgTps', label: 'tok/s', defaultDir: 'desc' },
          { key: 'savedMainTokens', label: '省主脑', defaultDir: 'desc' },
          { key: 'estCost', label: '估算', defaultDir: 'desc' },
        ];
        const getCmpVal = (x, key) => {
          if (key === 'model') return String(x.model || x.key || '').toLowerCase();
          if (key === 'estCost') return Number.isFinite(x.estCost?.amount) ? x.estCost.amount : null;
          if (key === 'successRatePct') {
            if (Number.isFinite(x.successRatePct)) return x.successRatePct;
            return x.count ? Math.round((x.ok || 0) * 100 / Math.max(1, x.count)) : null;
          }
          if (key === 'savedMainTokens') return x.source === 'host' ? null : (Number.isFinite(x.savedMainTokens) ? x.savedMainTokens : 0);
          if (key === 'totalTokens') {
            const tv = x.totalTokens ?? x.tokens;
            return Number.isFinite(tv) ? tv : null;
          }
          const v = x[key];
          return Number.isFinite(v) ? v : null;
        };
        const renderModelCompare = () => {
          const box = $('#orch-analytics-table');
          if (!box) return;
          const st = loadCmpState();
          const allRows = Array.isArray(an.byModel) ? an.byModel : [];
          const rows = allRows
            .filter(m => st.filter === 'all' || m.source === st.filter)
            .slice()
            .sort((a, b) => {
              const av = getCmpVal(a, st.sortKey);
              const bv = getCmpVal(b, st.sortKey);
              const aNull = av === null || av === undefined || av === '';
              const bNull = bv === null || bv === undefined || bv === '';
              if (aNull && bNull) return 0;
              if (aNull) return 1;
              if (bNull) return -1;
              if (typeof av === 'string' && typeof bv === 'string') {
                return st.sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
              }
              return st.sortDir === 'asc' ? av - bv : bv - av;
            });
          const cov = an.hostModelCoverage;
          const rng = an.byModelRange;
          const fmtDay = (ms) => {
            if (!ms) return '';
            const d = new Date(ms);
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          };
          const rangeText = rng && rng.minTs > 0 && rng.maxTs > 0
            ? `统计范围：${fmtDay(rng.minTs)} ~ ${fmtDay(rng.maxTs)}（${rng.filesScanned || 0} 会话 · ${rng.externalCount || 0} 外接）`
            : '当前范围暂无模型统计记录';
          const covHint = cov && cov.plannerRows > 0
            ? `主模型 token 覆盖：${cov.tokenRows} / ${cov.plannerRows} 步`
            : '暂未扫到主模型 transcript token 记录';
          const controls = `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;font-size:11.5px">
            <div style="display:flex;gap:4px">
              ${[['all','全部'],['external','仅外接'],['host','仅主模型']].map(([k,l]) =>
                `<button class="btn ghost${st.filter===k?' active':''}" style="padding:2px 8px;font-size:11px" data-cmp-filter="${k}">${l}</button>`
              ).join('')}
            </div>
            <div class="dim">${esc(rangeText)} · ${esc(covHint)} · 宿主日志不含首字/耗时，仅外接模型有实测值</div>
          </div>`;
          const headHtml = CMP_COLS.map(col => {
            const active = st.sortKey === col.key;
            const arrow = active ? (st.sortDir === 'asc' ? ' ▲' : ' ▼') : '';
            return `<th style="padding:6px 8px;cursor:pointer;user-select:none;white-space:nowrap${active ? ';color:var(--txt,#fff)' : ''}" data-cmp-col="${col.key}">${col.label}${arrow}</th>`;
          }).join('');
          const body = rows.length
            ? `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:12px">
                <thead><tr style="text-align:left;border-bottom:1px solid var(--border);color:var(--dim)">${headHtml}</tr></thead>
                <tbody>${rows.map(m => {
                  const badge = m.source === 'host'
                    ? '<span class="tag ice" style="font-size:10px;margin-left:4px">主模型</span>'
                    : '<span class="tag" style="font-size:10px;margin-left:4px">外接</span>';
                  const hit = m.cacheHitRatePct === null || m.cacheHitRatePct === undefined ? '—' : `${m.cacheHitRatePct}%`;
                  const ttft = m.avgTtftMs === null || m.avgTtftMs === undefined ? '—' : `${m.avgTtftMs}ms`;
                  const avg = m.avgMs === null || m.avgMs === undefined ? '—' : `${m.avgMs}ms`;
                  const p95 = m.p95Ms === null || m.p95Ms === undefined ? '—' : `${m.p95Ms}ms`;
                  const tps = m.avgTps === null || m.avgTps === undefined ? '—' : `${m.avgTps}`;
                  const saved = m.source === 'host' ? '—' : fmtTok(m.savedMainTokens || 0);
                  const cost = m.estCost ? `${Number(m.estCost.amount).toFixed(4)} ${esc(m.estCost.currency)}` : '—';
                  const rate = Number.isFinite(m.successRatePct) ? m.successRatePct : Math.round((m.ok || 0) * 100 / Math.max(1, m.count || 0));
                  const tot = m.totalTokens ?? m.tokens ?? 0;
                  return `<tr style="border-bottom:1px solid var(--border)">
                    <td style="padding:7px 8px;font-family:var(--mono)">${esc(m.model || m.key)}${badge}<div class="dim" style="font-size:10.5px">${esc(m.providerId || '')}</div></td>
                    <td style="padding:7px 8px;white-space:nowrap">${m.count || 0}</td>
                    <td style="padding:7px 8px;white-space:nowrap"><b>${rate}%</b></td>
                    <td style="padding:7px 8px;white-space:nowrap"><b>${fmtTok(tot)}</b><div class="dim" style="font-size:10.5px">${fmtTok(m.promptTokens || 0)} / ${fmtTok(m.cachedTokens || 0)} / ${fmtTok(m.completionTokens || 0)}</div></td>
                    <td style="padding:7px 8px;white-space:nowrap"><b>${hit}</b></td>
                    <td style="padding:7px 8px;white-space:nowrap">${ttft}</td>
                    <td style="padding:7px 8px;white-space:nowrap">${avg}</td>
                    <td style="padding:7px 8px;white-space:nowrap">${p95}</td>
                    <td style="padding:7px 8px;white-space:nowrap">${tps}</td>
                    <td style="padding:7px 8px;white-space:nowrap">${saved}</td>
                    <td style="padding:7px 8px;white-space:nowrap">${cost}</td>
                  </tr>`;
                }).join('')}</tbody>
              </table></div>`
            : '<div class="muted">暂无模型调用统计</div>';
          box.innerHTML = controls + body;
          box.querySelectorAll('[data-cmp-filter]').forEach(btn => btn.addEventListener('click', () => {
            st.filter = btn.dataset.cmpFilter;
            saveCmpState(st);
            renderModelCompare();
          }));
          box.querySelectorAll('[data-cmp-col]').forEach(th => th.addEventListener('click', () => {
            const key = th.dataset.cmpCol;
            const col = CMP_COLS.find(c => c.key === key);
            if (st.sortKey === key) st.sortDir = st.sortDir === 'asc' ? 'desc' : 'asc';
            else { st.sortKey = key; st.sortDir = col ? col.defaultDir : 'desc'; }
            saveCmpState(st);
            renderModelCompare();
          }));
        };
        renderModelCompare();
      }
      if ($('#orch-pricing-list')) {
        $('#orch-pricing-list').innerHTML = provs.map(p => {
          const pr = p.pricing || {};
          return `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;padding:6px 8px;border-bottom:1px solid var(--border);font-size:12px">
            <b style="min-width:110px">${esc(p.name || p.id)}</b>
            <select class="inp" style="width:74px;padding:2px 5px" data-pr-cur="${esc(p.id)}"><option value="CNY" ${pr.currency !== 'USD' ? 'selected' : ''}>CNY</option><option value="USD" ${pr.currency === 'USD' ? 'selected' : ''}>USD</option></select>
            <label>输入 <input type="number" step="0.01" style="width:70px;padding:2px 5px" data-pr-in="${esc(p.id)}" value="${pr.inputPer1M ?? pr.input ?? ''}" /></label>
            <label>输出 <input type="number" step="0.01" style="width:70px;padding:2px 5px" data-pr-out="${esc(p.id)}" value="${pr.outputPer1M ?? pr.output ?? ''}" /></label>
            <label>缓存 <input type="number" step="0.01" style="width:70px;padding:2px 5px" data-pr-cached="${esc(p.id)}" value="${pr.cachedInputPer1M ?? pr.cached ?? ''}" /></label>
            <button class="btn ghost" style="padding:2px 8px;font-size:11px" data-pr-save="${esc(p.id)}">保存单价</button>
          </div>`;
        }).join('');
        $$('[data-pr-save]').forEach(b => b.addEventListener('click', async () => {
          const id = b.dataset.prSave;
          const cachedRaw = $(`[data-pr-cached="${id}"]`)?.value;
          const pricing = {
            currency: $(`[data-pr-cur="${id}"]`)?.value || 'CNY',
            inputPer1M: Number($(`[data-pr-in="${id}"]`)?.value || 0),
            outputPer1M: Number($(`[data-pr-out="${id}"]`)?.value || 0),
            cachedInputPer1M: cachedRaw !== undefined && cachedRaw !== '' ? Number(cachedRaw) : null,
          };
          await API.orchSavePricing(id, pricing);
          toast(`已保存渠道 [${id}] 单价配置`);
          refreshModelsHub();
        }));
      }
      // 近期执行记录 & 归档箱渲染
      if ($('#orch-archived-badge')) $('#orch-archived-badge').textContent = String((ost.archivedRuns || []).length);
      if ($('#orch-live-status-bar')) {
        const act = (ost.activeRuns || []).filter(a => a && a.status === 'running');
        const labels = act.map(a => esc((a.task || a.prompt || a.model || a.id || a.runId || '运行中').toString().trim())).filter(Boolean);
        $('#orch-live-status-bar').innerHTML = act.length
          ? `<span style="color:var(--ok)">● 实时运行中（${act.length} 个任务）</span>：${(labels.join(' · ') || '执行中…').slice(0, 140)}`
          : '<span style="color:var(--ok)">● 实时工作状态：</span>当前空闲待命中，发起协作任务时将实时显示执行状态与步骤';
      }
      if (!window._ORCH_LIVE_POLL_INIT) {
        window._ORCH_LIVE_POLL_INIT = true;
        let _ledgerPollN = 0;
        setInterval(() => {
          if (document.hidden) return;
          const pMod = $('#persp-models');
          if (!pMod || !pMod.classList.contains('active')) return;
          const ae = document.activeElement;
          if (ae && pMod.contains(ae) && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName) && !(ae.tagName === 'INPUT' && /^(checkbox|radio|button|submit)$/i.test(ae.type || ''))) return;
          const mArch = $('#msub-archive');
          const mAnal = $('#msub-analytics');
          const archiveVisible = mArch && mArch.style.display !== 'none';
          const analyticsVisible = mAnal && mAnal.style.display !== 'none';
          if (analyticsVisible) {
            // 账本页每 3.5s 只拉轻量 /api/orch/ledger 局部重绘；每 4 轮再做一次完整刷新同步渠道/历史
            if (typeof refreshLedgerLive === 'function') refreshLedgerLive();
            if (_ledgerPollN++ % 4 === 0) refreshModelsHub();
          } else if (archiveVisible) {
            refreshModelsHub();
          }
        }, 3500);
      }
      if ($('#orch-runs-list')) {
        const onlyRun = $('#btn-orch-only-running')?.dataset.active === '1';
        const allRuns = onlyRun ? (ost.activeRuns || []) : (ost.runs || []);
        const batchMode = $('#orch-batch-bar')?.style.display === 'flex';
        const runStatusBadge = (r) => {
          if (r.ok || r.status === 'completed' || r.status === 'ok') return '<span class="tag ok">已完成</span>';
          if (r.status === 'running') return '<span class="tag ice">运行中</span>';
          if (r.status === 'max_steps_reached') return `<span class="tag warn" title="${esc(r.stopReason || '')}">达步数上限</span>`;
          if (r.status === 'loop_stopped') return `<span class="tag warn" title="${esc(r.stopReason || '')}">死循环早停</span>`;
          if (r.status === 'budget_stopped') return `<span class="tag warn" title="${esc(r.stopReason || '')}">预算熔断</span>`;
          if (r.status === 'budget_exhausted') return `<span class="tag warn" title="${esc(r.stopReason || '')}">预算耗尽</span>`;
          if (r.status === 'cancelled' || r.status === 'aborted') return '<span class="tag warn">已取消</span>';
          if (r.status === 'failed' || r.status === 'error') return '<span class="tag err">执行失败</span>';
          return `<span class="tag err">${esc(r.status || '异常')}</span>`;
        };
        const shortTaskTitle = (r) => {
          const explicit = String(r.taskTitle || '').trim();
          if (explicit) return explicit;
          const first = String(r.task || r.prompt || r.id || '').split(/\r?\n/).find(l => l.trim()) || '';
          const clean = first.trim().replace(/\s+/g, ' ');
          return clean.length > 60 ? clean.slice(0, 60) + '…' : clean;
        };
        $('#orch-runs-list').innerHTML = allRuns.length
          ? allRuns.slice(0, 30).map(r => `<div style="padding:8px 10px;border-bottom:1px solid var(--border);cursor:pointer" data-run-inspect="${esc(r.id)}">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;min-width:0">
                <div style="font-size:12.5px;display:flex;align-items:center;gap:6px;min-width:0;flex:1">
                  ${batchMode ? `<input type="checkbox" class="orch-run-chk" value="${esc(r.id)}" onclick="event.stopPropagation()" />` : ''}
                  ${runStatusBadge(r)}
                  <b style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(r.task || r.prompt || r.id || '')}">${esc(shortTaskTitle(r))}</b>
                </div>
                <button class="btn ghost" style="padding:2px 7px;font-size:11px;flex-shrink:0" data-run-arch="${esc(r.id)}" onclick="event.stopPropagation()">归档</button>
              </div>
              <div class="dim" style="font-size:11px;margin-top:3px;display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <span style="font-family:var(--mono)">${esc(r.providerId || 'gateway')} : ${esc(r.model || 'default')}</span>
                ${r.effectiveReasoningEffort ? `<span class="tag ice" style="font-size:10px;padding:0 5px">思考:${esc(effortShortLabel(r.effectiveReasoningEffort))}</span>` : ''}
                ${r.matchedConstraint ? `<span class="tag violet" style="font-size:10px;padding:0 5px" title="派单自动装配的哈基米与 Skill 约束">${esc(window.__fmtMatchedConstraint ? window.__fmtMatchedConstraint(r.matchedConstraint) : '已装配约束')}</span>` : ''}
                ${r.stepsCount ? `<span>· ${r.stepsCount}${r.maxSteps ? '/' + r.maxSteps : ''}步</span>` : ''}
                ${r.totalTokens ? `<span>· ${r.totalTokens} Tokens</span>` : ''}
              </div>
            </div>`).join('')
          : '<div class="muted" style="padding:8px">暂无匹配运行记录</div>';
        $$('[data-run-inspect]').forEach(row => row.addEventListener('click', async () => {
          const rid = row.dataset.runInspect;
          window._ORCH_SELECTED_RUN = rid;
          const out = $('#orch-run-detail-out');
          const actBar = $('#orch-run-actions');
          if (actBar) actBar.style.display = 'flex';
          if (!out) return;
          out.style.display = 'block';
          out.textContent = '// 正在加载任务完整轨迹…';
          try {
            const d = await API.orchRunDetail(rid);
            const run = d.run || {};
            const traceArr = Array.isArray(run.stepsLog) && run.stepsLog.length ? run.stepsLog : (Array.isArray(run.trace) ? run.trace : (Array.isArray(run.steps) ? run.steps : []));
            const stepsTxt = traceArr.length
              ? traceArr.map((s, i) => `第 ${i+1} 步 · ${s.tool || s.action || (Array.isArray(s.tools) ? s.tools.map(x=>x.tool).join(',') : 'step')}: ${s.detail || s.thoughtPreview || JSON.stringify(s).slice(0, 260)}`).join('\n')
              : '（单轮无多步工具调用）';
            const tokTotal = run.totalTokens ?? run.usage?.totalTokens ?? '-';
            const summaryTxt = run.summary || run.finalSummary || run.output || run.error || '（无文本摘要）';
            out.textContent = `任务ID: ${run.id}\n状态: ${run.status || '-'} · 步数: ${traceArr.length}/${run.maxSteps || '-'} · 停因: ${run.stopReason || '-'}\n模型: ${run.providerId || '-'} / ${run.model || '-'} · 耗时: ${run.durationMs || '-'}ms · Tokens: ${tokTotal}\n目录: ${run.cwd || '-'}\n装配约束: ${(window.__fmtMatchedConstraint ? window.__fmtMatchedConstraint(run.matchedConstraint) : (run.matchedConstraint || '未装配'))}\n\n[完整任务]\n${run.task || run.taskPreview || run.prompt || ''}\n\n[工具调用轨迹]\n${stepsTxt}\n\n[最终摘要]\n${summaryTxt}`;
          } catch (e) { out.textContent = '加载轨迹失败：' + e.message; }
        }));
        $$('[data-run-arch]').forEach(b => b.addEventListener('click', async () => {
          await API.orchArchiveRuns([b.dataset.runArch]);
          toast('已移入归档箱');
          refreshModelsHub();
        }));
      }
      if ($('#orch-archived-list')) {
        const arch = ost.archivedRuns || [];
        $('#orch-archived-list').innerHTML = arch.length
          ? arch.slice(0, 20).map(r => `<div style="display:flex;justify-content:space-between;align-items:center;padding:6px 10px;border-bottom:1px solid var(--border);gap:8px">
              <div style="font-size:12px"><b>${esc(r.model || r.id || 'archived')}</b> <span class="dim">${esc((r.task || '').slice(0, 50))}</span></div>
              <div style="display:flex;gap:5px">
                <button class="btn ghost" style="padding:2px 7px;font-size:11px" data-run-unarch="${esc(r.id)}">还原</button>
                <button class="btn ghost" style="padding:2px 7px;font-size:11px;color:var(--err,#f87171)" data-run-del="${esc(r.id)}">彻底删除</button>
              </div>
            </div>`).join('')
          : '<div class="muted" style="padding:8px">归档箱为空</div>';
        $$('[data-run-unarch]').forEach(b => b.addEventListener('click', async () => {
          await API.orchUnarchiveRuns([b.dataset.runUnarch]);
          toast('已还原运行记录');
          refreshModelsHub();
        }));
        $$('[data-run-del]').forEach(b => b.addEventListener('click', async () => {
          await API.orchDeleteRuns([b.dataset.runDel]);
          toast('已彻底删除');
          refreshModelsHub();
        }));
      }
      if (Array.isArray(ost.runs) && $('#worker-history-out')) {
        $('#worker-history-out').textContent = JSON.stringify(ost.runs.slice(0, 15), null, 2);
      }
    }
  } catch {}
  } finally { window._refreshModelsHubBusy = false; }
}

// 模型与协作 6 大子标签切换
$$('#models-subtabs .view-tab').forEach(b => b.addEventListener('click', () => {
  const sub = b.dataset.msub;
  $$('#models-subtabs .view-tab').forEach(x => x.classList.toggle('active', x === b));
  ['native', 'providers', 'routing', 'analytics', 'playground', 'archive'].forEach(k => {
    const el = $('#msub-' + k);
    if (el) el.style.display = k === sub ? 'block' : 'none';
  });
  if (sub === 'analytics' && typeof refreshModelsHub === 'function') refreshModelsHub();
}));
function setOrbitInlineStatus(elId, msg, ok = true) {
  const el = $(elId);
  if (!el) return;
  el.style.display = 'block';
  el.style.borderColor = ok ? 'var(--ok, #34d399)' : 'var(--err, #f87171)';
  el.style.color = ok ? 'var(--txt)' : 'var(--err, #f87171)';
  el.textContent = (ok ? '✓ ' : '✕ ') + msg;
}
$('#btn-orbit-refresh-menu')?.addEventListener('click', async () => {
  const btn = $('#btn-orbit-refresh-menu');
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = '刷新中…';
  try {
    const r = await API.orbitRefreshMenu();
    const msg = r?.refresh?.refreshed ? '已通知反重力客户端刷新左下角模型列表' : '已触发刷新信号（若菜单未变，请在客户端按 Ctrl+R）';
    setOrbitInlineStatus('#orbit-action-status', msg, true);
    toast(msg);
    refreshModelsHub();
  } catch (e) {
    const msg = '刷新失败：' + e.message;
    setOrbitInlineStatus('#orbit-action-status', msg, false);
    toast(msg, 'err');
  } finally { btn.disabled = false; btn.textContent = old; }
});
$('#btn-nm-cancel')?.addEventListener('click', () => {
  if ($('#orbit-native-edit-box')) $('#orbit-native-edit-box').style.display = 'none';
});
$('#btn-nm-save')?.addEventListener('click', async () => {
  const name = $('#nm-name')?.value || '';
  if (!name) return;
  const reasoningEfforts = [...$$('.nm-effort-cb:checked')].map(c => c.value);
  const payload = {
    name, oldName: name,
    displayName: ($('#nm-display')?.value || '').trim() || name,
    externalModelName: ($('#nm-ext')?.value || '').trim(),
    apiUrl: ($('#nm-apiurl')?.value || '').trim(),
    contextWindow: Number($('#nm-ctx')?.value || 200000),
    maxOutputTokens: Number($('#nm-maxout')?.value || 16384),
    thinking: !!$('#nm-thinking')?.checked,
    vision: !!$('#nm-vision')?.checked,
    reasoningEfforts,
  };
  const key = ($('#nm-apikey')?.value || '').trim();
  if (key) payload.apiKey = key;
  try {
    await API.orbitUpdateModel(payload);
    toast(`已更新原生模型 [${name}] 参数`);
    $('#orbit-native-edit-box').style.display = 'none';
    refreshModelsHub();
  } catch (e) { toast('保存失败：' + e.message, 'err'); }
});
$('#btn-orbit-bat-install')?.addEventListener('click', async () => {
  const btn = $('#btn-orbit-bat-install');
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = '生成中…';
  try {
    const r = await API.orbitGenerateBat('install', ($('#orbit-patch-resdir')?.value || '').trim());
    const p = r.path || r.batPath || r.result?.batPath || '桌面';
    const msg = '已生成安装/更新补丁脚本：' + p;
    setOrbitInlineStatus('#orbit-bat-status', msg, true);
    toast(msg);
  } catch (e) {
    const msg = '生成安装补丁失败：' + e.message;
    setOrbitInlineStatus('#orbit-bat-status', msg, false);
    toast(msg, 'err');
  } finally { btn.disabled = false; btn.textContent = old; }
});
$('#btn-orbit-bat-restore')?.addEventListener('click', async () => {
  const btn = $('#btn-orbit-bat-restore');
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = '生成中…';
  try {
    const r = await API.orbitGenerateBat('restore', ($('#orbit-patch-resdir')?.value || '').trim());
    const p = r.path || r.batPath || r.result?.batPath || '桌面';
    const msg = '已生成还原原版脚本：' + p;
    setOrbitInlineStatus('#orbit-bat-status', msg, true);
    toast(msg);
  } catch (e) {
    const msg = '生成还原脚本失败：' + e.message;
    setOrbitInlineStatus('#orbit-bat-status', msg, false);
    toast(msg, 'err');
  } finally { btn.disabled = false; btn.textContent = old; }
});
$('#btn-orbit-open-file')?.addEventListener('click', async () => {
  const btn = $('#btn-orbit-open-file');
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = '定位中…';
  try {
    const r = await API.orbitOpenFile();
    const msg = '已在资源管理器定位模型文件：' + (r.path || 'custom_models.json');
    setOrbitInlineStatus('#orbit-action-status', msg, true);
    toast(msg);
  } catch (e) {
    const msg = '打开模型文件失败：' + e.message;
    setOrbitInlineStatus('#orbit-action-status', msg, false);
    toast(msg, 'err');
  } finally { btn.disabled = false; btn.textContent = old; }
});
$('#btn-orbit-sync-from-orch')?.addEventListener('click', async () => {
  const btn = $('#btn-orbit-sync-from-orch');
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = '同步中…';
  try {
    const r = await API.orbitSyncFromOrch();
    const msg = `已从「模型渠道」同步挂载（当前共 ${r.state?.nativeModels?.length ?? '-'} 个原生模型）`;
    setOrbitInlineStatus('#orbit-action-status', msg, true);
    toast(msg);
    refreshModelsHub();
  } catch (e) {
    const msg = '从模型渠道同步失败：' + e.message;
    setOrbitInlineStatus('#orbit-action-status', msg, false);
    toast(msg, 'err');
  } finally { btn.disabled = false; btn.textContent = old; }
});
$('#btn-orbit-prune-orphans')?.addEventListener('click', async () => {
  const btn = $('#btn-orbit-prune-orphans');
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = '清理中…';
  try {
    const r = await API.orbitPruneOrphans();
    const msg = r.removed > 0
      ? `已清理 ${r.removed} 个已删渠道残留模型（来源：${(r.removedProviders || []).join(', ') || '旧渠道'}），剩余 ${r.remaining} 个`
      : `未发现已删渠道残留模型（当前共 ${r.remaining ?? '-'} 个）`;
    setOrbitInlineStatus('#orbit-action-status', msg, true);
    toast(msg);
    refreshModelsHub();
  } catch (e) {
    const msg = '清理残留失败：' + e.message;
    setOrbitInlineStatus('#orbit-action-status', msg, false);
    toast(msg, 'err');
  } finally { btn.disabled = false; btn.textContent = old; }
});
async function orbitClearAllAction(triggerBtn) {
  const total = (window._ORBIT_NATIVE_MODELS || []).length;
  if (!total) { toast('当前没有已挂载模型，无需清空'); return; }
  const ok = await window.stituConfirm({
    title: '一键清空全部挂载',
    message: `将移除全部 ${total} 个已挂载模型档位，并自动备份原文件。确认继续？`,
    okText: '确认清空',
    danger: true,
  });
  if (!ok) return;
  const btn = triggerBtn || $('#btn-orbit-clear-all');
  const old = btn ? btn.textContent : '';
  if (btn) { btn.disabled = true; btn.textContent = '清空中…'; }
  try {
    const r = await API.orbitClearAll({});
    const msg = `已清空 ${r.removed ?? total} 个挂载（已备份至 ${r.backupPath || 'custom_models.json.bak'}）`;
    setOrbitInlineStatus('#orbit-action-status', msg, true);
    toast(msg);
    refreshModelsHub();
  } catch (e) {
    const msg = '一键清空失败：' + e.message;
    setOrbitInlineStatus('#orbit-action-status', msg, false);
    toast(msg, 'err');
  } finally { if (btn) { btn.disabled = false; btn.textContent = old; } }
}
$('#btn-orbit-clear-all')?.addEventListener('click', () => orbitClearAllAction($('#btn-orbit-clear-all')));
$('#btn-orch-clear-all-mounts')?.addEventListener('click', () => orbitClearAllAction($('#btn-orch-clear-all-mounts')));
$('#btn-orch-pg-run')?.addEventListener('click', async () => {
  const pgMode = $('#orch-pg-mode')?.value || 'direct';
  const target = ($('#orch-pg-provider')?.value || '').trim();
  const model = ($('#orch-pg-model')?.value || '').trim();
  const reasoningEffort = ($('#orch-pg-effort')?.value || '').trim();
  const system = ($('#orch-pg-system')?.value || '').trim();
  const prompt = ($('#orch-pg-prompt')?.value || '').trim();
  if (!prompt) { toast('请先输入测试消息', 'err'); return; }
  $('#orch-pg-out').textContent = '// 正在发送试跑请求…';
  try {
    const payload = pgMode === 'profile' ? { profile: target, system, prompt } : { provider: target, model, system, prompt };
    if (reasoningEffort) payload.reasoningEffort = reasoningEffort;
    const r = await API.orchPlayground(payload);
    const effTag = r.effectiveReasoningEffort ? ` | 思考档位: ${effortShortLabel(r.effectiveReasoningEffort)} (${r.effectiveReasoningEffort})` : '';
    $('#orch-pg-out').textContent = `[耗时 ${r.durationMs}ms${effTag}]\n\n${r.text || r.content || JSON.stringify(r, null, 2)}`;
  } catch (e) {
    $('#orch-pg-out').textContent = '试跑失败：' + e.message;
  }
});
$('#btn-orch-save-cb')?.addEventListener('click', async () => {
  await API.orchSaveRouting({
    circuitBreaker: {
      enabled: !!$('#orch-cb-enabled')?.checked,
      threshold: Number($('#orch-cb-threshold')?.value || 3),
      cooldownSec: Number($('#orch-cb-cooldown')?.value || 120),
    }
  });
  toast('已保存断路器自动熔断策略');
  refreshModelsHub();
});
$('#btn-orch-batch-toggle')?.addEventListener('click', () => {
  const bar = $('#orch-batch-bar');
  if (!bar) return;
  bar.style.display = bar.style.display === 'flex' ? 'none' : 'flex';
  refreshModelsHub();
});
$('#chk-orch-select-all')?.addEventListener('change', (e) => {
  $$('.orch-run-chk').forEach(c => { c.checked = e.target.checked; });
});
$('#btn-orch-archive-selected')?.addEventListener('click', async () => {
  const ids = [...$$('.orch-run-chk:checked')].map(c => c.value);
  if (!ids.length) { toast('请先勾选要归档的任务', 'err'); return; }
  await API.orchArchiveRuns(ids);
  toast(`已归档选中的 ${ids.length} 条记录`);
  refreshModelsHub();
});
$('#btn-orch-run-abort')?.addEventListener('click', async () => {
  const rid = window._ORCH_SELECTED_RUN;
  if (!rid) return;
  try {
    await API.orchRunAbort(rid, '用户在工作台手动中止');
    toast(`已请求中止任务 [${rid}]`);
    refreshModelsHub();
  } catch (e) { toast('中止失败：' + e.message, 'err'); }
});
$('#btn-orch-run-rollback')?.addEventListener('click', async () => {
  const rid = window._ORCH_SELECTED_RUN;
  if (!rid) return;
  const ok1 = await window.stituConfirm({
    title: '回滚派单文件改动',
    message: `确定要一键回滚派单 [${rid}] 的全部文件改动吗？`,
    okText: '确认回滚',
    danger: true,
  });
  if (!ok1) return;
  try {
    await API.orchRunRollback(rid, false);
    toast(`已回滚任务 [${rid}]`);
    refreshModelsHub();
  } catch (e) {
    if (e.status === 409) {
      const conflicts = Array.isArray(e.data?.conflicts) ? `\n\n冲突文件：\n${e.data.conflicts.join('\n')}` : '';
      const ok2 = await window.stituConfirm({
        title: '文件冲突 · 二次确认',
        message: `以下文件在该次派单之后又被修改过，强制回滚将覆盖当前内容：${conflicts}\n\n是否仍要强制回滚覆盖？`,
        okText: '强制覆盖回滚',
        danger: true,
      });
      if (ok2) {
        await API.orchRunRollback(rid, true);
        toast(`已强制回滚任务 [${rid}]`);
        refreshModelsHub();
      }
    } else { toast('回滚失败：' + e.message, 'err'); }
  }
});
$('#btn-orch-clear-archived')?.addEventListener('click', async () => {
  await API.orchClearArchived();
  toast('已清空归档箱');
  refreshModelsHub();
});
$('#sel-orch-reinforce-mode')?.addEventListener('change', async (e) => {
  const sel = e.target;
  const next = sel.value || 'smart';
  const prev = sel.dataset.mode || 'smart';
  const enLang = (typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en');
  try {
    const res = await API.orchReinforce(next);
    if (!res || !res.reinforceMode) {
      sel.value = prev;
      toast(enLang ? 'Backend has not loaded the new API yet: restart Antigravity to apply' : '后端进程尚未加载新版接口：请重启 Antigravity 后生效', 'err');
      refreshModelsHub();
      return;
    }
    sel.dataset.mode = res.reinforceMode;
    const msgMap = enLang ? {
      off: 'Collaboration tier: 0 · Off',
      smart: 'Collaboration tier: 1 · Smart (auto-triggered for complex tasks)',
      collab: 'Collaboration tier: 2 · Strong collab (main plans/reviews; coding & cross-audit delegated)',
      supreme: 'Collaboration tier: 3 · Zero-burn core (main plans/delegates/final review; hard-capped returns)',
    } : {
      off: '协作强度：0 · 已关闭',
      smart: '协作强度：1 · 智能按需（复杂任务自动触发）',
      collab: '协作强度：2 · 强力协作（主脑定案抽查，编码与异构审校全外派）',
      supreme: '协作强度：3 · 极核零耗（主脑只定案派单与终审，体力活全外派+硬压缩回传）',
    };
    toast(msgMap[res.reinforceMode] || msgMap[next]);
    refreshModelsHub();
  } catch (err) {
    sel.value = prev;
    toast((enLang ? 'Failed to switch collaboration tier: ' : '切换协作档位失败：') + (err && err.message ? err.message : ''), 'err');
    refreshModelsHub();
  }
});
$('#sel-orch-subagent-route')?.addEventListener('change', async (e) => {
  const sel = e.target;
  const next = ['worker', 'auto', 'native'].includes(sel.value) ? sel.value : 'worker';
  const prev = sel.dataset.route || 'worker';
  const enLang = (typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en');
  try {
    const res = await API.orchSaveSettings({ worker: { subagentRoute: next } });
    const saved = res?.config?.worker?.subagentRoute;
    if (!saved) {
      sel.value = prev;
      toast(enLang ? 'Failed to save subagent routing policy' : '保存子代理派单策略失败', 'err');
      refreshModelsHub();
      return;
    }
    sel.dataset.route = saved;
    const msgMap = enLang ? {
      worker: 'Subagent routing: External worker first (recommended)',
      auto: 'Subagent routing: Auto split by task',
      native: 'Subagent routing: Native subagents allowed (fallback to worker on 409)',
    } : {
      worker: '子代理派单策略：优先外接执行器（推荐）',
      auto: '子代理派单策略：按任务自动分流',
      native: '子代理派单策略：允许原生子代理（遇 409 自动改走外接）',
    };
    toast(msgMap[saved] || msgMap[next]);
    refreshModelsHub();
  } catch (err) {
    sel.value = prev;
    toast((enLang ? 'Failed to switch subagent routing: ' : '切换子代理派单策略失败：') + (err && err.message ? err.message : ''), 'err');
    refreshModelsHub();
  }
});
$('#btn-orch-reset-all-breakers')?.addEventListener('click', async () => {
  await API.orchBreakerResetAll();
  toast('已重置全部渠道熔断器');
  refreshModelsHub();
});
$('#btn-flow-swarm')?.addEventListener('click', async () => {
  const task = ($('#flow-task')?.value || '').trim() || '请按当前项目目标执行多模块协作改造';
  const cwd = ($('#flow-cwd')?.value || '').trim() || '.';
  const prov = ($('#flow-provider')?.value || '').trim() || 'auto';
  const mod = ($('#flow-model')?.value || '').trim() || 'auto';
  const allowed = ($('#flow-allowed')?.value || '').trim() || '**/*';
  const verify = ($('#flow-verify')?.value || '').trim() || '请运行对应单测或语法检查';
  const expert = ($('#flow-slug')?.value || '').trim() || 'engineering-senior-developer';
  const tpl = `/swarm 请按以下三段式「编排器 + 外接协作」混编流水线推进任务（主会话仅调度与验收，苦力全走外接渠道）：
【目标任务】${task}
【工作目录】${cwd}
【阶段 1 · 只读探索】由探索 worker 只读定位相关文件与调用链，输出精确改动清单。
【阶段 2 · 外派编码】由执行 worker 调用 so_worker_execute（provider=${prov}, model=${mod}, allowedPaths=[${allowed}], verifyCommand="${verify}"）落地代码改动。
【阶段 3 · 交叉审计与沉淀】召唤哈基米 ${expert}（so_agency_summon_expert）做独立交叉复核；收尾时在「省流账本」核对本次省流，并将关键踩坑写入 .agy/rules/rules.json。`;
  if ($('#flow-dispatch-out')) $('#flow-dispatch-out').textContent = tpl;
  await copyWithToast(tpl, '已生成三段式 /swarm 编排指令并复制到剪贴板');
});
$('#btn-flow-distill-rule')?.addEventListener('click', async () => {
  const task = ($('#flow-task')?.value || '').trim();
  const out = ($('#flow-dispatch-out')?.textContent || '').trim();
  const rawSummary = [task, out.startsWith('//') ? '' : out.slice(0, 180)].filter(Boolean).join(' — ').replace(/\s+/g, ' ').slice(0, 220);
  const content = window.prompt('确认或微调要沉淀到当前项目避坑规则库 (.agy/rules/rules.json) 的规则内容：', rawSummary || '执行任务前先明确写域白名单与自检命令，避免盲目修改无关文件。');
  if (!content || !content.trim()) return;
  try {
    await API.addRule({ content: content.trim(), scope: ['*'], storage: 'project' });
    toast('已沉淀至当前项目避坑规则库 (.agy/rules/rules.json)');
    if (typeof refreshRules === 'function') refreshRules();
  } catch (e) {
    toast('沉淀失败：' + (e.message || e), 'err');
  }
});
$$('#orch-ledger-tabs [data-ltab]').forEach(btn => btn.addEventListener('click', () => {
  const tab = btn.dataset.ltab;
  $$('#orch-ledger-tabs [data-ltab]').forEach(b => b.classList.toggle('active', b === btn));
  if ($('#orch-analytics-projects')) $('#orch-analytics-projects').style.display = tab === 'projects' ? '' : 'none';
  if ($('#orch-analytics-sessions')) $('#orch-analytics-sessions').style.display = tab === 'sessions' ? '' : 'none';
  if ($('#orch-analytics-table')) $('#orch-analytics-table').style.display = tab === 'channels' ? '' : 'none';
  if ($('#orch-analytics-requests')) $('#orch-analytics-requests').style.display = tab === 'requests' ? '' : 'none';
  if ($('#orch-request-drawer') && tab !== 'requests') $('#orch-request-drawer').style.display = 'none';
  if ($('#orch-ledger-proj-filter')) $('#orch-ledger-proj-filter').style.display = tab === 'sessions' ? '' : 'none';
  if (tab === 'requests' && typeof window.loadAndRenderLedgerRequests === 'function') {
    window.loadAndRenderLedgerRequests();
  }
}));
$('#kpi-anomaly-box')?.addEventListener('click', () => {
  const reqBtn = $('#orch-ledger-tabs [data-ltab="requests"]');
  if (reqBtn) reqBtn.click();
});
$('#btn-ledger-chart-bars')?.addEventListener('click', () => {
  window._LEDGER_CHART_MODE = 'bars';
  if (typeof window._renderLedgerByRange === 'function') window._renderLedgerByRange();
});
$('#btn-ledger-chart-heatmap')?.addEventListener('click', () => {
  window._LEDGER_CHART_MODE = 'heatmap';
  if (typeof window._renderLedgerByRange === 'function') window._renderLedgerByRange();
});
window.loadAndRenderLedgerRequests = async function loadAndRenderLedgerRequests() {
  const box = $('#orch-analytics-requests');
  const drawer = $('#orch-request-drawer');
  if (!box) return;
  const st = window._LEDGER_REQ_STATE || (window._LEDGER_REQ_STATE = { anomaly: '', q: '' });
  const range = window._LEDGER_RANGE || '7d';
  const params = new URLSearchParams({ range, limit: '80' });
  if (st.anomaly) params.set('anomaly', st.anomaly);
  if (st.q) params.set('q', st.q);
  try {
    const r = await API.j('/api/orch/requests?' + params.toString());
    const ac = r.anomalyCounts || {};
    const list = Array.isArray(r.requests) ? r.requests : [];
    const chips = [
      ['', `全部 (${ac.total || 0})`],
      ['shortIntervalCacheDrop', `掉缓存断崖 (${ac.shortIntervalCacheDrop || 0})`],
      ['modelChanged', `切模/回退 (${ac.modelChanged || 0})`],
      ['compactionBefore', `压缩 (${ac.compactionBefore || 0})`],
      ['lowCache', `低缓存 (${ac.lowCache || 0})`],
      ['highContext', `高上下文 (${ac.highContext || 0})`],
      ['slowLatency', `慢响应 (${ac.slowLatency || 0})`],
      ['failed', `失败 (${ac.failed || 0})`],
      ['hostProxy', `外接代理 (${ac.hostProxy || 0})`],
      ['hostNative', `宿主原生 (${ac.hostNative || 0})`],
    ];
    const bar = `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px">
      ${chips.map(([k, lbl]) => `<button type="button" class="btn ghost${st.anomaly === k ? ' active' : ''}" data-req-anom="${esc(k)}" style="padding:2px 8px;font-size:11px">${esc(lbl)}</button>`).join('')}
      <input type="search" class="inp" id="orch-req-search" value="${esc(st.q)}" placeholder="搜模型 / 会话 ID…" style="margin-left:auto;min-width:170px;width:auto;padding:3px 8px;font-size:11.5px" />
    </div>`;
    const rowsHtml = list.length
      ? `<div style="display:grid;gap:6px">${list.map((ev, idx) => {
          const dt = ev.ts ? new Date(ev.ts).toLocaleString() : '-';
          const srcTag = ev.source === 'host-proxy' ? '<span class="tag ok" style="font-size:10px">外接代理</span>' : (ev.source === 'orchestrator' ? '<span class="tag ice" style="font-size:10px">协作派单</span>' : '<span class="tag" style="font-size:10px">宿主原生</span>');
          const flags = ev.flags || {};
          const fTags = [
            flags.shortIntervalCacheDrop ? '<span class="tag warn" style="font-size:10px">掉缓存</span>' : '',
            flags.modelChanged ? '<span class="tag ice" style="font-size:10px">切模</span>' : '',
            flags.compactionBefore ? '<span class="tag" style="font-size:10px">压缩</span>' : '',
            flags.failed ? '<span class="tag err" style="font-size:10px">失败</span>' : '',
          ].filter(Boolean).join(' ');
          return `<div class="orch-req-row" data-req-idx="${idx}" style="padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--input-bg);cursor:pointer;font-size:12px">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">${srcTag} <b style="font-family:var(--mono)">${esc(ev.model || '')}</b> ${fTags}</div>
              <span class="dim" style="font-size:11px">${esc(dt)}</span>
            </div>
            <div class="dim" style="font-size:11px;margin-top:3px">输入 ${fmtTok(ev.inputTokens || 0)} · 缓存 ${fmtTok(ev.cacheReadTokens || 0)} (${ev.cacheHitPercent ?? '-'}%) · 输出 ${fmtTok(ev.outputTokens || 0)}${ev.latencyMs ? ` · 耗时 ${ev.latencyMs}ms` : ''}</div>
          </div>`;
        }).join('')}</div>`
      : '<div class="muted" style="padding:10px">当前筛选条件下暂无单次请求流水</div>';
    box.innerHTML = bar + rowsHtml;
    box.querySelectorAll('[data-req-anom]').forEach((b) => b.addEventListener('click', () => {
      st.anomaly = b.dataset.reqAnom || '';
      window.loadAndRenderLedgerRequests();
    }));
    const sInp = $('#orch-req-search');
    if (sInp) {
      sInp.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          st.q = sInp.value.trim();
          window.loadAndRenderLedgerRequests();
        }
      });
    }
    box.querySelectorAll('.orch-req-row').forEach((row) => row.addEventListener('click', () => {
      const ev = list[Number(row.dataset.reqIdx)];
      if (!ev || !drawer) return;
      drawer.style.display = 'block';
      drawer.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
        <b style="font-size:12.5px">请求详情 · ${esc(ev.id)}</b>
        <button type="button" class="btn ghost" id="btn-close-req-drawer" style="padding:2px 8px;font-size:11px">关闭</button>
      </div>
      <div class="dim" style="font-size:11.5px;line-height:1.6">
        会话 ID：<span style="font-family:var(--mono)">${esc(ev.convId)}</span> · 步号：${esc(String(ev.stepIndex ?? '-'))} · 渠道：${esc(ev.providerId || '-')}<br/>
        模型迁移：${ev.prevModel ? `<span style="font-family:var(--mono)">${esc(ev.prevModel)} → ${esc(ev.model)}</span>` : `<span style="font-family:var(--mono)">${esc(ev.model)}</span>`}<br/>
        Token 明细：总计 ${fmtTok(ev.totalTokens)}（未命中 ${fmtTok(ev.inputTokens)} + 缓存读 ${fmtTok(ev.cacheReadTokens)} + 输出 ${fmtTok(ev.outputTokens)}）· 估算省主脑 ${fmtTok(ev.savedMainTokens || 0)}
      </div>`;
      $('#btn-close-req-drawer')?.addEventListener('click', () => { drawer.style.display = 'none'; });
    }));
  } catch (e) {
    box.innerHTML = `<div class="dim" style="padding:8px">加载单次请求流水失败：${esc(e?.message || e)}</div>`;
  }
};
$$('#orch-ledger-range-tabs [data-lrange]').forEach(btn => btn.addEventListener('click', () => {
  const next = btn.dataset.lrange || '7d';
  const prev = window._LEDGER_RANGE || '7d';
  if (next === '24h') {
    if (prev === '24h') window._LEDGER_TODAY_MODE = (window._LEDGER_TODAY_MODE === 'today0') ? '24h' : 'today0';
    else window._LEDGER_TODAY_MODE = '24h';
  } else if (prev === '24h' && next !== '24h') {
    window._LEDGER_TODAY_MODE = '24h';
  }
  window._LEDGER_RANGE = next;
  $$('#orch-ledger-range-tabs [data-lrange]').forEach(b => b.classList.toggle('active', b === btn));
  if ($('#orch-ledger-start')) $('#orch-ledger-start').value = '';
  if ($('#orch-ledger-end')) $('#orch-ledger-end').value = '';
  if (typeof window._renderLedgerByRange === 'function') window._renderLedgerByRange();
  if (typeof refreshModelsHub === 'function') refreshModelsHub();
}));
['#orch-ledger-start', '#orch-ledger-end'].forEach(sel => {
  $(sel)?.addEventListener('change', () => {
    if (typeof window._renderLedgerByRange === 'function') window._renderLedgerByRange();
    if (typeof refreshModelsHub === 'function') refreshModelsHub();
  });
});
$('#orch-weekly-base-m')?.addEventListener('change', () => {
  if (typeof window._renderLedgerByRange === 'function') window._renderLedgerByRange();
});
$('#orch-ledger-proj-filter')?.addEventListener('change', () => {
  if (typeof window._renderLedgerSessions === 'function') window._renderLedgerSessions();
});
$('#orch-ledger-include-main-session')?.addEventListener('change', async (e) => {
  const enabled = !!e.target.checked;
  const enLang = (typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en');
  try {
    await API.j('/api/orch/main-session-usage/settings', { method: 'POST', body: JSON.stringify({ enabled }) });
  } catch (err) {
    e.target.checked = !enabled;
    toast((enLang ? 'Failed to save main-session setting: ' : '保存主会话统计开关失败：') + (err?.message || err), 'err');
    return;
  }
  toast(enabled
    ? (enLang ? 'Enabled: main-session external-model traffic will be counted in the ledger (Gemini native models excluded)' : '已开启：主会话外接模型流量将记入省流账本（不含 Gemini 自带模型）')
    : (enLang ? 'Disabled: main-session external-model traffic is no longer counted in the ledger' : '已关闭：主会话外接模型流量不再记入省流账本'), 'ok');
  if (typeof refreshModelsHub === 'function') {
    try { await refreshModelsHub(); } catch (err) { /* 保存已成功，刷新失败不回收开关 */ }
  }
  if (enabled && window._LAST_LEDGER_ANALYTICS?.mainSession?.recorderInstalled === false) {
    toast(enLang
      ? 'Note: installed Antigravity client patch is outdated and does not write main-session usage. Close Antigravity and re-run the Azure Orbit runtime patch to start recording.'
      : '提示：当前反重力客户端补丁为旧版，不会写入主会话用量日志；请关闭反重力后重跑 Azure Orbit 运行时补丁脚本即可开始记录', 'err');
  } else if (enabled && window._LAST_LEDGER_ANALYTICS?.mainSession?.recorderInstalled === undefined) {
    toast(enLang
      ? 'Note: console backend is still running old code. Restart the console / reload the plugin so the new main-session recorder can take effect.'
      : '提示：控制台后端仍是旧进程，请重启控制台或重载插件后新主会话记录逻辑才会生效', 'err');
  }
});
$('#btn-orch-export-ledger')?.addEventListener('click', () => {
  const an = window._LAST_LEDGER_ANALYTICS || {};
  const lines = ['Type,NameOrId,Path,Runs,SuccessRate,TotalTokens,CachedTokens,EstSavedMainTokens'];
  for (const p of (an.byProject || [])) {
    lines.push(['Project', JSON.stringify(p.projectName || ''), JSON.stringify(p.projectPath || ''), p.runs, p.successRate + '%', p.totalTokens, p.cachedTokens, p.savedMainTokens].join(','));
  }
  for (const s of (an.bySession || [])) {
    lines.push(['Session', JSON.stringify(s.sessionId || ''), JSON.stringify(s.projectPath || ''), s.runs, s.successRate + '%', s.totalTokens, s.cachedTokens, s.savedMainTokens].join(','));
  }
  const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `hagemi-token-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  toast('已导出省流账本 CSV');
});
$('#btn-orch-auto-assign-roles')?.addEventListener('click', async () => {
  const overlay = $('#orch-auto-assign-overlay');
  const listBox = $('#orch-aa-provider-list');
  if (!overlay || !listBox) return;
  // 防御式挂到 body：.panel 的 backdrop-filter 会成为 fixed 后代的包含块，导致弹窗按整块长面板居中而跑出视口
  if (overlay.parentElement !== document.body) document.body.appendChild(overlay);
  let provs = [];
  try {
    const ost = await API.orchState();
    provs = (ost?.config?.providers || []).filter(p => p && p.enabled !== false);
  } catch (e) { toast('读取渠道失败：' + e.message, 'err'); return; }
  if (!provs.length) { toast('当前没有已启用渠道，请先在「模型渠道」添加并启用', 'err'); return; }
  listBox.innerHTML = provs.map(p => {
    const modelCount = Array.isArray(p.models) && p.models.length ? p.models.length : (p.defaultModel ? 1 : 0);
    const lt = p.lastTest;
    const summary = lt ? (lt.ok ? `✓ ${lt.latencyMs ?? '-'}ms` : '✕ 上次异常') : '未测速';
    return `<label style="display:flex;align-items:center;gap:8px;padding:7px 10px;border:1px solid var(--border);border-radius:8px;cursor:pointer;font-size:12.5px">
      <input type="checkbox" data-orch-aa-pid="${esc(p.id)}" checked />
      <span style="flex:1;min-width:0"><b>${esc(p.name || p.id)}</b> <span class="dim">(${modelCount} 模型)</span></span>
      <span class="dim" style="font-size:11px;flex:none">${esc(summary)}</span>
    </label>`;
  }).join('');
  $('#orch-aa-status').style.display = 'none';
  overlay.style.display = 'flex';
});
$('#orch-aa-select-all')?.addEventListener('change', (e) => {
  $$('#orch-aa-provider-list [data-orch-aa-pid]').forEach(cb => { cb.checked = e.target.checked; });
});
const closeOrchAutoAssign = () => {
  const ov = $('#orch-auto-assign-overlay');
  if (ov) ov.style.display = 'none';
};
$('#btn-orch-aa-cancel')?.addEventListener('click', closeOrchAutoAssign);
$('#btn-orch-aa-close')?.addEventListener('click', closeOrchAutoAssign);
$('#orch-auto-assign-overlay')?.addEventListener('click', (e) => {
  if (e.target === e.currentTarget) closeOrchAutoAssign();
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const ov = $('#orch-auto-assign-overlay');
  if (ov && ov.style.display !== 'none') closeOrchAutoAssign();
});
$('#btn-orch-aa-confirm')?.addEventListener('click', async () => {
  const providerIds = $$('#orch-aa-provider-list [data-orch-aa-pid]:checked').map(cb => cb.dataset.orchAaPid);
  if (!providerIds.length) { toast('请先勾选至少一个测试渠道', 'err'); return; }
  const forceProbe = !!$('#orch-aa-force-probe')?.checked;
  const statusEl = $('#orch-aa-status');
  const confirmBtn = $('#btn-orch-aa-confirm');
  const mainBtn = $('#btn-orch-auto-assign-roles');
  statusEl.style.display = 'block';
  statusEl.textContent = `正在实测 ${providerIds.length} 个渠道并分配角色…`;
  confirmBtn.disabled = true; confirmBtn.textContent = '测通并分配中…';
  if (mainBtn) { mainBtn.disabled = true; mainBtn.textContent = '测通并分配中…'; }
  try {
    const r = await API.orchAutoAssign({ providerIds, forceProbe });
    if (!r || r.ok === false) {
      const detail = r?.failedModels?.length ? `失败模型：${r.failedModels.slice(0, 5).map(x => (x.providerId || x.provider || '?') + ':' + x.model).join(', ')}` : (r?.error || '无可用模型');
      statusEl.textContent = '分配失败：' + detail;
      toast('智能分配失败：' + detail, 'err');
      return;
    }
    const roleCount = Array.isArray(r.updatedRoles) ? r.updatedRoles.length : (Number(r.updatedRoles) || 0);
    const msg = `已实测 ${r.probedCount ?? '-'} 模型（通过 ${r.passedCount ?? '-'}），为 ${roleCount} 个角色完成分配`;
    statusEl.textContent = msg;
    toast(msg, 'ok');
    closeOrchAutoAssign();
    await refreshModelsHub();
  } catch (e) {
    statusEl.textContent = '分配失败：' + e.message;
    toast('智能分配失败：' + e.message, 'err');
  } finally {
    confirmBtn.disabled = false; confirmBtn.textContent = '测通并分配';
    if (mainBtn) { mainBtn.disabled = false; mainBtn.textContent = '⚡ 一键智能分配模型'; }
  }
});
$('#btn-orch-save-settings')?.addEventListener('click', async () => {
  await API.orchSaveSettings({
    worker: {
      defaultMode: $('#orch-cfg-mode')?.value || 'full',
      defaultMaxSteps: Number($('#orch-cfg-maxsteps')?.value || 100),
      maxStepsLimit: Number($('#orch-cfg-limit')?.value || 500),
      commandTimeoutMs: Number($('#orch-cfg-cmdtimeout')?.value || 60000),
      allowOutsideWorkspace: !!$('#orch-cfg-outside')?.checked,
      autoMatchConstraints: !!$('#orch-auto-match-toggle')?.checked,
    }
  });
  toast('已保存执行手沙箱与步数默认配置');
  refreshModelsHub();
});
$('#btn-orch-only-running')?.addEventListener('click', () => {
  const b = $('#btn-orch-only-running');
  const next = b.dataset.active !== '1';
  b.dataset.active = next ? '1' : '0';
  b.className = 'btn ' + (next ? 'primary' : 'ghost');
  refreshModelsHub();
});
$('#btn-orch-archive-all')?.addEventListener('click', async () => {
  await API.orchClearRuns();
  toast('已全部归档近期执行记录');
  refreshModelsHub();
});
const ORCH_PRESETS = {
  deepseek: { id: 'deepseek', name: 'DeepSeek 官方', protocol: 'openai', url: 'https://api.deepseek.com/v1', models: 'deepseek-chat, deepseek-reasoner' },
  'local-gateway': { id: 'local-gateway', name: '本地聚合网关', protocol: 'openai', url: 'http://127.0.0.1:8788/v1', models: 'cn/deepseek-v4.1-flash' },
  openai: { id: 'openai-compat', name: 'OpenAI 兼容', protocol: 'openai', url: 'https://api.openai.com/v1', models: 'gpt-4o, gpt-4.1' },
  kimi: { id: 'kimi', name: 'Kimi / Moonshot', protocol: 'openai', url: 'https://api.moonshot.cn/v1', models: 'moonshot-v1-8k, kimi-latest' },
  openrouter: { id: 'openrouter', name: 'OpenRouter', protocol: 'openai', url: 'https://openrouter.ai/api/v1', models: 'anthropic/claude-sonnet-4, google/gemini-2.5-pro' },
  anthropic: { id: 'anthropic', name: 'Anthropic 兼容', protocol: 'anthropic', url: 'https://api.anthropic.com', models: 'claude-3-7-sonnet-latest' },
  gemini: { id: 'gemini', name: 'Gemini 原生', protocol: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta', models: 'gemini-2.5-pro, gemini-2.5-flash' },
  'openai-responses': { id: 'openai-responses', name: 'OpenAI Responses', protocol: 'responses', url: 'https://api.openai.com/v1', models: 'gpt-4.1, gpt-4o' },
  ollama: { id: 'ollama', name: 'Ollama 本地', protocol: 'openai', url: 'http://127.0.0.1:11434/v1', models: 'qwen2.5-coder:14b' },
};
const ORCH_PROTOCOL_HINTS = {
  openai: '支持自动补全 /v1/chat/completions，避免出现重复 /v1/v1 路径。',
  responses: '支持自动补全 /v1/responses（OpenAI Responses API），避免重复 /v1/v1。',
  anthropic: '支持自动补全 /v1/messages，请求头使用 x-api-key + anthropic-version。',
  gemini: '原生 Gemini API（/v1beta/models/<model>:generateContent），请求头使用 x-goog-api-key。',
};
window._ORCH_SNIPPET_LANG = 'powershell';
window._ORCH_SNIPPET_OS = 'win';
function resolveSnippetEndpoint(protocol, baseUrl, model) {
  const clean = String(baseUrl || '').trim().replace(/\/+$/, '');
  const m = String(model || 'YOUR_MODEL').trim().replace(/^models\//, '') || 'YOUR_MODEL';
  if (protocol === 'gemini') {
    const base = clean || 'https://generativelanguage.googleapis.com/v1beta';
    const root = base.replace(/\/models(?:\/.*)?$/, '').replace(/:(?:streamGenerateContent|generateContent)$/, '');
    const withVer = /\/v\d+(?:beta\d*)?$/i.test(root) ? root : `${root}/v1beta`;
    return `${withVer}/models/${encodeURIComponent(m)}:generateContent`;
  }
  if (protocol === 'anthropic') {
    const base = clean || 'https://api.anthropic.com';
    if (base.endsWith('/messages')) return base;
    return /\/v\d+$/i.test(base) ? `${base}/messages` : `${base}/v1/messages`;
  }
  if (protocol === 'responses') {
    const base = clean || 'https://api.openai.com/v1';
    if (base.endsWith('/responses')) return base;
    return /\/v\d+(?:beta\d*)?$/i.test(base) ? `${base}/responses` : `${base}/v1/responses`;
  }
  const base = clean || 'https://api.openai.com/v1';
  if (base.endsWith('/chat/completions')) return base;
  return /\/v\d+(?:beta\d*)?$/i.test(base) ? `${base}/chat/completions` : `${base}/v1/chat/completions`;
}
function buildOrchSnippet({ protocol = 'openai', baseUrl = '', apiKey = '', model = '', lang = 'powershell', os = 'win' } = {}) {
  const m = String(model || 'YOUR_MODEL').trim() || 'YOUR_MODEL';
  const k = String(apiKey || '').trim() || 'YOUR_API_KEY';
  const url = resolveSnippetEndpoint(protocol, baseUrl, m);
  let headersObj = { 'Content-Type': 'application/json' };
  let payloadObj;
  if (protocol === 'anthropic') {
    headersObj['x-api-key'] = k;
    headersObj['anthropic-version'] = '2023-06-01';
    payloadObj = { model: m, max_tokens: 256, messages: [{ role: 'user', content: 'Hello' }] };
  } else if (protocol === 'gemini') {
    headersObj['x-goog-api-key'] = k;
    payloadObj = { contents: [{ role: 'user', parts: [{ text: 'Hello' }] }] };
  } else if (protocol === 'responses') {
    headersObj.Authorization = `Bearer ${k}`;
    payloadObj = { model: m, input: [{ role: 'user', content: 'Hello' }] };
  } else {
    headersObj.Authorization = `Bearer ${k}`;
    payloadObj = { model: m, messages: [{ role: 'user', content: 'Hello' }] };
  }
  const jsonCompact = JSON.stringify(payloadObj);
  const jsonPretty = JSON.stringify(payloadObj, null, 2);
  if (lang === 'powershell') {
    const hdrLines = Object.entries(headersObj).map(([hk, hv]) => `  "${hk}" = "${hv.replace(/"/g, '`"')}"`).join('\n');
    return `$headers = @{\n${hdrLines}\n}\n$body = @'\n${jsonPretty}\n'@\nInvoke-RestMethod -Method Post -Uri "${url}" -Headers $headers -Body $body`;
  }
  if (lang === 'curl') {
    const isWin = os === 'win';
    const cont = isWin ? ' ^\n  ' : ' \\\n  ';
    const hFlags = Object.entries(headersObj).map(([hk, hv]) => isWin ? `-H "${hk}: ${hv}"` : `-H '${hk}: ${hv}'`);
    const bodyArg = isWin ? `-d "${jsonCompact.replace(/"/g, '\\"')}"` : `-d '${jsonCompact}'`;
    const bin = isWin ? 'curl.exe' : 'curl';
    return [bin, `-X POST "${url}"`, ...hFlags, bodyArg].join(cont);
  }
  if (lang === 'python') {
    const hdrPy = JSON.stringify(headersObj, null, 2);
    const bodyPy = JSON.stringify(payloadObj, null, 2);
    return `import requests\n\nresp = requests.post(\n    ${JSON.stringify(url)},\n    headers=${hdrPy},\n    json=${bodyPy},\n    timeout=60,\n)\nresp.raise_for_status()\nprint(resp.json())`;
  }
  // node
  return `const res = await fetch(${JSON.stringify(url)}, {\n  method: "POST",\n  headers: ${JSON.stringify(headersObj, null, 2)},\n  body: JSON.stringify(${jsonPretty}),\n});\nif (!res.ok) throw new Error(await res.text());\nconsole.log(await res.json());`;
}
function refreshOrchSnippetUI() {
  const protocol = $('#orch-new-protocol')?.value || 'openai';
  const hint = $('#orch-protocol-hint');
  if (hint && ORCH_PROTOCOL_HINTS[protocol]) hint.textContent = ORCH_PROTOCOL_HINTS[protocol];
  const codeEl = $('#orch-snippet-code');
  if (!codeEl) return;
  const baseUrl = ($('#orch-new-url')?.value || '').trim();
  const apiKey = ($('#orch-new-key')?.value || '').trim();
  const model = ($('#orch-new-default-model')?.value || '').trim() || (window._ORCH_MODAL_MODELS?.[0] || '');
  codeEl.textContent = buildOrchSnippet({
    protocol,
    baseUrl,
    apiKey,
    model,
    lang: window._ORCH_SNIPPET_LANG || 'powershell',
    os: window._ORCH_SNIPPET_OS || 'win',
  });
}
const REASONING_EFFORT_OPTIONS = [
  { value: '', label: '默认思考档位', short: '默认' },
  { value: 'none', label: '关闭思考 (none)', short: '关闭' },
  { value: 'minimal', label: '极简思考 (minimal)', short: '极简' },
  { value: 'low', label: '低档思考 (low)', short: '低' },
  { value: 'medium', label: '中档思考 (medium)', short: '中' },
  { value: 'high', label: '高档思考 (high)', short: '高' },
  { value: 'xhigh', label: '超高思考 (xhigh)', short: '超高' },
];
function effortShortLabel(val) {
  const s = String(val || '').trim().toLowerCase();
  const hit = REASONING_EFFORT_OPTIONS.find(o => o.value === s);
  return hit ? hit.short : (s || '默认');
}
function effortOptionsHtml(selected = '', compact = false) {
  const cur = String(selected || '').trim().toLowerCase();
  return REASONING_EFFORT_OPTIONS.map(o => `<option value="${esc(o.value)}"${cur === o.value ? ' selected' : ''}>${esc(compact ? o.short : o.label)}</option>`).join('');
}
window.stituConfirm = ({ title = '确认操作', message = '', okText = '确认', cancelText = '取消', danger = false } = {}) => {
  const modal = $('#stitu-confirm-modal');
  if (!modal) return Promise.resolve(window.confirm(message));
  $('#stitu-confirm-title').textContent = title;
  $('#stitu-confirm-msg').textContent = message;
  const okBtn = $('#stitu-confirm-ok');
  const cancelBtn = $('#stitu-confirm-cancel');
  const closeBtn = $('#stitu-confirm-close');
  okBtn.textContent = okText;
  cancelBtn.textContent = cancelText;
  okBtn.className = 'btn ' + (danger ? 'danger' : 'primary');
  modal.classList.add('open');
  return new Promise(resolve => {
    const done = (val) => {
      modal.classList.remove('open');
      okBtn.onclick = null; cancelBtn.onclick = null; closeBtn.onclick = null; modal.onclick = null;
      resolve(val);
    };
    okBtn.onclick = () => done(true);
    cancelBtn.onclick = () => done(false);
    closeBtn.onclick = () => done(false);
    modal.onclick = (e) => { if (e.target === modal) done(false); };
  });
};
window._ORCH_MODAL_MODELS = [];
window._ORCH_MODAL_EFFORTS = {};
window._ORCH_MODAL_PID = '';
window._ORCH_MODAL_SELECTED = new Set();
window._ORCH_MODAL_LATENCY = window._ORCH_MODAL_LATENCY || {};
function updateOrchModalSelButtons() {
  const n = window._ORCH_MODAL_SELECTED.size;
  const total = window._ORCH_MODAL_MODELS.length;
  const selAllBtn = $('#btn-orch-modal-select-all');
  if (selAllBtn) selAllBtn.textContent = (total > 0 && n >= total) ? '☐ 取消全选' : '☑ 全选';
  const mntBtn = $('#btn-orch-modal-mount-selected');
  if (mntBtn) mntBtn.textContent = `挂载所选 (${n})`;
}
window.renderOrchModalChips = () => {
  const box = $('#orch-modal-models-chips');
  if (!box) return;
  const pid = window._ORCH_MODAL_PID || ($('#orch-new-id')?.value || '').trim();
  const def = $('#orch-new-default-model')?.value || '';
  const usedSet = new Set();
  Object.values(window._ORCH_PROFILES_CACHE || {}).forEach(rv => {
    if (rv?.provider === pid && rv?.model) usedSet.add(rv.model);
    (rv?.fallbacks || []).forEach(fb => {
      if (typeof fb === 'string' && fb.startsWith(pid + ':')) usedSet.add(fb.slice(pid.length + 1));
      else if (fb && fb.provider === pid && fb.model) usedSet.add(fb.model);
    });
  });
  (window._ORBIT_NATIVE_MODELS || []).forEach(nm => {
    if (nm?._orbitProviderId === pid && nm?.externalModelName) usedSet.add(nm.externalModelName);
  });
  if ($('#flow-provider')?.value === pid && $('#flow-model')?.value) usedSet.add($('#flow-model').value);
  const rank = (m) => (m === def ? 0 : (usedSet.has(m) ? 1 : (window._ORCH_MODAL_EFFORTS?.[m] ? 2 : 3)));
  const sorted = [...window._ORCH_MODAL_MODELS].sort((a, b) => rank(a) - rank(b));
  $('#orch-new-models').value = sorted.join(', ');
  updateOrchModalSelButtons();
  if (!sorted.length) {
    box.innerHTML = `<span class="dim" style="font-size:11.5px">暂无模型，可点上方「从接口拉取模型」或手动输入添加。</span>`;
    return;
  }
  const viewMode = window._ORCH_MODAL_VIEW || 'grouped';
  const filterQ = ($('#orch-modal-filter-q')?.value || '').trim().toLowerCase();
  let filtered = sorted;
  if (filterQ) filtered = filtered.filter(m => m.toLowerCase().includes(filterQ));
  if (viewMode === 'selected') filtered = filtered.filter(m => window._ORCH_MODAL_SELECTED.has(m));
  else if (viewMode === 'ok') filtered = filtered.filter(m => window._ORCH_MODAL_LATENCY?.[pid]?.[m]?.ok);

  if (!filtered.length) {
    box.innerHTML = `<span class="dim" style="font-size:11.5px">当前筛选条件下暂无匹配模型。</span>`;
    return;
  }

  const renderChip = (m, idx) => {
    const isDef = m === def || (!def && idx === 0);
    const isUsed = usedSet.has(m);
    const isChecked = window._ORCH_MODAL_SELECTED.has(m);
    const eff = window._ORCH_MODAL_EFFORTS[m] || '';
    const lat = window._ORCH_MODAL_LATENCY?.[pid]?.[m];
    const latHtml = lat
      ? (lat.ok ? `<span style="color:var(--ok-txt);font-size:10.5px;font-family:var(--mono)">✓${lat.latencyMs || 0}ms</span>` : `<span style="color:var(--err-txt);font-size:10.5px" title="${esc(lat.error || '异常')}">✕</span>`)
      : '';
    const cls = isDef ? 'ok' : (isUsed ? 'ice' : '');
    const starTitle = isDef ? '当前渠道默认模型' : '设为该渠道默认模型';
    const starTxt = isDef ? '★' : (isUsed ? '●' : '☆');
    const tip = isDef ? '当前渠道默认模型（仅渠道列表，勾选后可挂载到客户端）' : (isUsed ? '已挂载到客户端或已配路由' : '仅在渠道列表（未挂载到客户端），勾选后可批量挂载');
    const isPicked = ($('#flow-provider')?.value === pid && $('#flow-model')?.value === m);
    return `<span class="tag ${cls}" style="gap:5px;padding:3px 7px;align-items:center" title="${tip}">
      <input type="checkbox" class="orch-chip-chk" data-chip-chk="${esc(m)}" ${isChecked ? 'checked' : ''} style="margin:0;cursor:pointer;accent-color:var(--indigo)" />
      <span data-chip-def="${esc(m)}" title="${starTitle}" style="cursor:pointer;font-weight:700">${starTxt}</span>
      <span data-chip-toggle="${esc(m)}" style="cursor:pointer">${esc(m)}</span>${latHtml}
      <button type="button" class="btn ${isPicked ? 'primary' : 'ghost'}" data-chip-pick="${esc(m)}" title="选为「执行控制台」主力执行模型" style="padding:1px 6px;font-size:10px;border-radius:5px">${isPicked ? '✓ 主力' : '选用'}</button>
      <select data-chip-effort="${esc(m)}" title="该模型单独思考档位" style="background:var(--input-bg);color:inherit;border:1px solid var(--border);border-radius:5px;font-size:10.5px;padding:1px 3px;cursor:pointer">${effortOptionsHtml(eff, true)}</select>
      <span data-chip-rm-name="${esc(m)}" style="opacity:.7;margin-left:2px;cursor:pointer" title="从本渠道移除">✕</span>
    </span>`;
  };

  if (viewMode === 'flat') {
    box.innerHTML = `<div style="display:flex;flex-wrap:wrap;gap:5px">${filtered.map((m, idx) => renderChip(m, idx)).join('')}</div>`;
  } else if (viewMode === 'prefix') {
    const buckets = new Map();
    filtered.forEach(m => {
      const slash = m.indexOf('/');
      const key = slash > 0 ? m.slice(0, slash) : '无前缀 / 其他';
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(m);
    });
    const sections = [];
    let gIdx = 0;
    for (const [gName, items] of buckets.entries()) {
      const allSel = items.every(m => window._ORCH_MODAL_SELECTED.has(m));
      sections.push(`<div style="display:flex;flex-direction:column;gap:5px">
        <div style="display:flex;align-items:center;justify-content:space-between;font-size:11.5px;color:var(--sub);padding:2px 2px;border-bottom:1px dashed var(--border)">
          <span><b>${esc(gName)}</b> <span class="dim">(${items.length})</span></span>
          <button type="button" class="btn ghost" data-group-toggle="${esc(gName)}" style="padding:1px 7px;font-size:10.5px">${allSel ? '取消此组' : '全选此组'}</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:5px">${items.map(m => renderChip(m, gIdx++)).join('')}</div>
      </div>`);
    }
    box.innerHTML = sections.join('');
    box.querySelectorAll('[data-group-toggle]').forEach(btn => btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const items = buckets.get(btn.dataset.groupToggle) || [];
      const allSel = items.length > 0 && items.every(m => window._ORCH_MODAL_SELECTED.has(m));
      items.forEach(m => { if (allSel) window._ORCH_MODAL_SELECTED.delete(m); else window._ORCH_MODAL_SELECTED.add(m); });
      window.renderOrchModalChips();
    }));
  } else {
    const GROUPS = [
      { key: 'DeepSeek', re: /deepseek/i },
      { key: 'Claude', re: /claude/i },
      { key: 'Gemini', re: /gemini/i },
      { key: 'GPT / OpenAI', re: /\b(gpt|o1|o3|o4|chatgpt|openai)\b|gpt-/i },
      { key: 'Qwen', re: /qwen/i },
      { key: '月之暗面 (Kimi)', re: /kimi|moonshot/i },
      { key: '智谱 (GLM)', re: /glm|chatglm/i },
      { key: 'MiniMax', re: /minimax/i },
      { key: 'Grok', re: /grok/i },
      { key: 'Llama', re: /llama/i },
    ];
    const buckets = new Map();
    GROUPS.forEach(g => buckets.set(g.key, []));
    buckets.set('其他', []);
    filtered.forEach(m => {
      const hit = GROUPS.find(g => g.re.test(m));
      buckets.get(hit ? hit.key : '其他').push(m);
    });
    const sections = [];
    let gIdx = 0;
    for (const [gName, items] of buckets.entries()) {
      if (!items.length) continue;
      const allSel = items.every(m => window._ORCH_MODAL_SELECTED.has(m));
      sections.push(`<div style="display:flex;flex-direction:column;gap:5px">
        <div style="display:flex;align-items:center;justify-content:space-between;font-size:11.5px;color:var(--sub);padding:2px 2px;border-bottom:1px dashed var(--border)">
          <span><b>${esc(gName)}</b> <span class="dim">(${items.length})</span></span>
          <button type="button" class="btn ghost" data-group-toggle="${esc(gName)}" style="padding:1px 7px;font-size:10.5px">${allSel ? '取消此组' : '全选此组'}</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:5px">${items.map(m => renderChip(m, gIdx++)).join('')}</div>
      </div>`);
    }
    box.innerHTML = sections.join('');
    box.querySelectorAll('[data-group-toggle]').forEach(btn => btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const gName = btn.dataset.groupToggle;
      const items = buckets.get(gName) || [];
      const allSel = items.length > 0 && items.every(m => window._ORCH_MODAL_SELECTED.has(m));
      items.forEach(m => {
        if (allSel) window._ORCH_MODAL_SELECTED.delete(m);
        else window._ORCH_MODAL_SELECTED.add(m);
      });
      window.renderOrchModalChips();
    }));
  }
  box.querySelectorAll('[data-chip-chk]').forEach(chk => chk.addEventListener('change', (e) => {
    e.stopPropagation();
    const m = chk.dataset.chipChk;
    if (chk.checked) window._ORCH_MODAL_SELECTED.add(m);
    else window._ORCH_MODAL_SELECTED.delete(m);
    updateOrchModalSelButtons();
  }));
  box.querySelectorAll('[data-chip-toggle]').forEach(sp => sp.addEventListener('click', (e) => {
    e.stopPropagation();
    const m = sp.dataset.chipToggle;
    if (window._ORCH_MODAL_SELECTED.has(m)) window._ORCH_MODAL_SELECTED.delete(m);
    else window._ORCH_MODAL_SELECTED.add(m);
    window.renderOrchModalChips();
  }));
  box.querySelectorAll('[data-chip-pick]').forEach(btn => btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const m = btn.dataset.chipPick;
    if (typeof setProviderAndModel === 'function') setProviderAndModel('#flow-provider', '#flow-model', pid, m);
    if ($('#cockpit-model-capsule')) $('#cockpit-model-capsule').textContent = '主力模型 · ' + m;
    toast(`已选用 ${pid} / ${m} 作为主力执行模型`);
    window.renderOrchModalChips();
  }));
  box.querySelectorAll('[data-chip-def]').forEach(sp => sp.addEventListener('click', (e) => {
    e.stopPropagation();
    if ($('#orch-new-default-model')) $('#orch-new-default-model').value = sp.dataset.chipDef;
    window.renderOrchModalChips();
  }));
  box.querySelectorAll('[data-chip-effort]').forEach(sel => {
    sel.addEventListener('click', (e) => e.stopPropagation());
    sel.addEventListener('change', (e) => {
      e.stopPropagation();
      const m = sel.dataset.chipEffort;
      if (sel.value) window._ORCH_MODAL_EFFORTS[m] = sel.value;
      else delete window._ORCH_MODAL_EFFORTS[m];
    });
  });
  box.querySelectorAll('[data-chip-rm-name]').forEach(rm => rm.addEventListener('click', (e) => {
    e.stopPropagation();
    const target = rm.dataset.chipRmName;
    const i = window._ORCH_MODAL_MODELS.indexOf(target);
    if (i >= 0) window._ORCH_MODAL_MODELS.splice(i, 1);
    window._ORCH_MODAL_SELECTED.delete(target);
    delete window._ORCH_MODAL_EFFORTS[target];
    window.renderOrchModalChips();
  }));
};
window.openOrchProviderModal = (p = null) => {
  const modal = $('#orch-provider-modal');
  if (!modal) return;
  window._ORCH_MODAL_PID = p?.id || '';
  $('#orch-modal-title').textContent = p ? `编辑渠道 · ${p.name || p.id}` : '添加自定义渠道';
  $('#orch-new-id').value = p?.id || '';
  $('#orch-new-name').value = p?.name || '';
  if ($('#orch-new-tag')) $('#orch-new-tag').value = p?.tag || '自定义';
  $('#orch-new-protocol').value = p?.protocol || 'openai';
  $('#orch-new-url').value = p?.baseUrl || p?.url || '';
  $('#orch-new-key').value = '';
  if ($('#orch-new-key')) $('#orch-new-key').type = 'password';
  if ($('#btn-orch-key-toggle')) $('#btn-orch-key-toggle').textContent = '👁 显示';
  $('#orch-new-timeout').value = p?.timeoutMs || 120000;
  if ($('#orch-new-default-effort')) $('#orch-new-default-effort').value = p?.defaultReasoningEffort || '';
  $('#orch-new-headers').value = p?.headers ? JSON.stringify(p.headers) : '';
  if ($('#orch-new-clearkey')) $('#orch-new-clearkey').checked = false;
  const rawModels = Array.isArray(p?.models) ? p.models : (typeof p?.models === 'string' ? p.models.split(',').map(s => s.trim()).filter(Boolean) : []);
  window._ORCH_MODAL_MODELS = [...new Set(rawModels)];
  window._ORCH_MODAL_SELECTED = new Set();
  window._ORCH_MODAL_EFFORTS = (p?.modelReasoningEffort && typeof p.modelReasoningEffort === 'object') ? { ...p.modelReasoningEffort } : {};
  if ($('#orch-new-default-model')) $('#orch-new-default-model').value = p?.defaultModel || window._ORCH_MODAL_MODELS[0] || '';
  if ($('#orch-modal-test-summary')) $('#orch-modal-test-summary').textContent = '';
  const pruneBtn = $('#btn-orch-modal-prune-failed');
  if (pruneBtn) {
    const latMap = window._ORCH_MODAL_LATENCY?.[p?.id || ''] || {};
    const badCnt = Object.values(latMap).filter(x => x && x.ok === false).length;
    pruneBtn.style.display = badCnt > 0 ? 'inline-flex' : 'none';
    if (badCnt > 0) pruneBtn.textContent = `🗑 移除不通模型 (${badCnt})`;
  }
  window.renderOrchModalChips();
  refreshOrchSnippetUI();
  modal.classList.add('open');
};
['orch-new-protocol', 'orch-new-url', 'orch-new-key'].forEach((id) => {
  const el = $('#' + id);
  if (!el) return;
  el.addEventListener('input', refreshOrchSnippetUI);
  el.addEventListener('change', refreshOrchSnippetUI);
});
$$('#orch-snippet-langs [data-slang]').forEach((btn) => {
  btn.addEventListener('click', () => {
    window._ORCH_SNIPPET_LANG = btn.dataset.slang || 'powershell';
    $$('#orch-snippet-langs [data-slang]').forEach((b) => b.classList.toggle('active', b === btn));
    refreshOrchSnippetUI();
  });
});
$$('#orch-snippet-os [data-sos]').forEach((btn) => {
  btn.addEventListener('click', () => {
    window._ORCH_SNIPPET_OS = btn.dataset.sos || 'win';
    $$('#orch-snippet-os [data-sos]').forEach((b) => b.classList.toggle('active', b === btn));
    refreshOrchSnippetUI();
  });
});
$('#btn-orch-snippet-copy')?.addEventListener('click', async () => {
  const txt = $('#orch-snippet-code')?.textContent || '';
  if (!txt) return;
  try {
    await navigator.clipboard.writeText(txt);
    toast('已复制接入示例', 'ok');
  } catch {
    toast('剪贴板写入受限，请手动复制', 'err');
  }
});
$('#btn-open-add-provider')?.addEventListener('click', () => window.openOrchProviderModal(null));
$('#btn-close-provider-modal')?.addEventListener('click', () => $('#orch-provider-modal')?.classList.remove('open'));
// API Key 显隐切换
function _bindKeyVisibility(btnId, inputId) {
  const btn = $('#' + btnId), inp = $('#' + inputId);
  if (!btn || !inp) return;
  btn.addEventListener('click', () => {
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    btn.textContent = show ? '🙈 隐藏' : '👁 显示';
  });
}
_bindKeyVisibility('btn-orch-key-toggle', 'orch-new-key');
_bindKeyVisibility('btn-nm-key-toggle', 'nm-apikey');
$('#btn-cancel-provider-modal')?.addEventListener('click', () => $('#orch-provider-modal')?.classList.remove('open'));
$('#orch-provider-modal')?.addEventListener('click', (e) => { if (e.target.id === 'orch-provider-modal') e.target.classList.remove('open'); });
$('#btn-orch-modal-add-model')?.addEventListener('click', () => {
  const v = ($('#orch-modal-add-model-inp')?.value || '').trim();
  if (!v) return;
  if (!window._ORCH_MODAL_MODELS.includes(v)) window._ORCH_MODAL_MODELS.push(v);
  if (!$('#orch-new-default-model')?.value) $('#orch-new-default-model').value = v;
  $('#orch-modal-add-model-inp').value = '';
  window.renderOrchModalChips();
});
$('#btn-orch-modal-select-all')?.addEventListener('click', () => {
  const total = window._ORCH_MODAL_MODELS.length;
  if (!total) return;
  if (window._ORCH_MODAL_SELECTED.size >= total) window._ORCH_MODAL_SELECTED.clear();
  else window._ORCH_MODAL_MODELS.forEach(m => window._ORCH_MODAL_SELECTED.add(m));
  window.renderOrchModalChips();
});
$('#btn-orch-modal-mount-selected')?.addEventListener('click', async () => {
  const sel = [...window._ORCH_MODAL_SELECTED];
  if (!sel.length) { toast('请先勾选要挂载的模型', 'err'); return; }
  const savedPid = window._ORCH_MODAL_PID || '';
  if (!savedPid) { toast('请先点击「保存渠道」保存该渠道，再挂载所选模型', 'err'); return; }
  const btn = $('#btn-orch-modal-mount-selected');
  btn.disabled = true;
  try {
    const enLang = (typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en');
    let syncNotice = '';
    let syncNoticeEn = '';
    try {
      await API.j('/api/orch/provider/sync-orbit', { method: 'POST', body: JSON.stringify({ id: savedPid }) });
    } catch (syncErr) {
      const sm = String(syncErr?.message || syncErr || '');
      if (/unknown orch endpoint/i.test(sm)) {
        syncNotice = '控制台服务仍为旧版本（/provider/sync-orbit 未加载），已尝试直接挂载；如失败请重启控制台服务';
        syncNoticeEn = 'Console service is still an older version (/provider/sync-orbit not loaded); tried mounting directly — restart the console service if it fails';
      } else {
        throw syncErr;
      }
    }
    const r = await API.callTool('so_orbit_mount_models', { providerId: savedPid, modelNames: sel });
    if (r?.isError || r?.result?.isError) throw new Error(extractText(r?.result || r) || '挂载失败');
    const txt = extractText(r?.result);
    let info;
    try { info = JSON.parse(txt); } catch { throw new Error('挂载返回无法解析：' + String(txt || '').slice(0, 160)); }
    if (!info || typeof info !== 'object') throw new Error('挂载返回为空');
    const mc = Number(info.mountedCount ?? (Array.isArray(info.mounted) ? info.mounted.length : NaN));
    const failed = Array.isArray(info.failed) ? info.failed : [];
    const okAll = Number.isFinite(mc) && mc >= sel.length && failed.length === 0 && !info.partial;
    if (!okAll) {
      const reason = failed.map(f => `${f.model || f.name || '?'}: ${f.error || f.reason || '未知错误'}`).join('；')
        || `仅成功 ${Number.isFinite(mc) ? mc : 0}/${sel.length}`;
      toast(`挂载失败：${reason}` + (syncNoticeEn && enLang ? `（${syncNoticeEn}）` : (syncNotice ? `（${syncNotice}）` : '')), 'err');
    } else {
      const hidden = Array.isArray(info.hidden) ? info.hidden : [];
      if (hidden.length) {
        toast((enLang
          ? `Mounted ${mc} models, but ${hidden.length} lack native picker slots and will not appear in the client menu: ${hidden.slice(0, 3).join(', ')}`
          : `已挂载 ${mc} 个模型，但 ${hidden.length} 个缺少原生槽位（不会显示在客户端菜单）：${hidden.slice(0, 3).join('、')}`)
          + (syncNoticeEn && enLang ? `（Note: ${syncNoticeEn}）` : (syncNotice ? `（提示：${syncNotice}）` : '')), 'err');
      } else {
        toast((enLang ? `Mounted ${mc} models to the Antigravity client menu` : `已挂载 ${mc} 个模型到反重力客户端左下角菜单`) + (syncNoticeEn && enLang ? `（Note: ${syncNoticeEn}）` : (syncNotice ? `（提示：${syncNotice}）` : '')));
      }
    }
    if (Number.isFinite(mc) && mc > 0) {
      try { await API.orbitRefreshMenu(); } catch {}
    }
    if (typeof refreshModelsHub === 'function') await refreshModelsHub();
    window.renderOrchModalChips();
  } catch (e) {
    toast('挂载失败：' + (e.message || e), 'err');
  } finally {
    btn.disabled = false;
  }
});
$('#btn-orch-modal-unmount-selected')?.addEventListener('click', async () => {
  const sel = [...window._ORCH_MODAL_SELECTED];
  if (!sel.length) { toast('请先勾选要卸载的模型', 'err'); return; }
  const pid = window._ORCH_MODAL_PID || ($('#orch-new-id')?.value || '').trim();
  const btn = $('#btn-orch-modal-unmount-selected');
  btn.disabled = true;
  try {
    const done = [];
    const failed = [];
    for (const m of sel) {
      const matched = (window._ORBIT_NATIVE_MODELS || []).find(nm =>
        nm && String(nm._orbitProviderId || '') === String(pid) && String(nm.externalModelName || '') === String(m)
      );
      if (!matched) { failed.push({ model: m, error: '未在已挂载列表中' }); continue; }
      const mid = matched.name || matched.model || matched.modelId;
      if (!mid) { failed.push({ model: m, error: '缺少挂载标识' }); continue; }
      try {
        const res = await API.callTool('so_orbit_unmount_model', { name: mid, model: mid, modelId: mid });
        if (res?.isError || res?.result?.isError) throw new Error(extractText(res?.result || res) || '卸载失败');
        done.push(m);
      } catch (e) {
        failed.push({ model: m, error: e?.message || String(e) });
      }
    }
    if (done.length) {
      try { await API.orbitRefreshMenu(); } catch {}
      if (typeof refreshModelsHub === 'function') await refreshModelsHub();
      window.renderOrchModalChips();
    }
    if (failed.length) {
      toast(`卸载完成 ${done.length}/${sel.length}：${failed.map(f => `${f.model}（${f.error}）`).join('；')}`, 'err');
    } else {
      toast(`已从客户端卸载 ${done.length} 个模型`);
    }
  } catch (e) {
    toast('卸载失败：' + (e.message || e), 'err');
  } finally {
    btn.disabled = false;
  }
});
$('#btn-orch-modal-remove-selected')?.addEventListener('click', () => {
  const sel = [...window._ORCH_MODAL_SELECTED];
  if (!sel.length) { toast('请先勾选要从渠道列表移除的模型', 'err'); return; }
  const selSet = new Set(sel);
  window._ORCH_MODAL_MODELS = window._ORCH_MODAL_MODELS.filter(m => !selSet.has(m));
  sel.forEach(m => {
    window._ORCH_MODAL_SELECTED.delete(m);
    delete window._ORCH_MODAL_EFFORTS[m];
  });
  window.renderOrchModalChips();
  toast(`已从当前渠道列表移除 ${sel.length} 个模型（点「保存渠道」生效）`);
});
$('#btn-orch-modal-test-all')?.addEventListener('click', async () => {
  const id = ($('#orch-new-id')?.value || '').trim();
  if (!id) { toast('请先保存或填写已存在的渠道 ID 后再测速', 'err'); return; }
  const btn = $('#btn-orch-modal-test-all');
  const sum = $('#orch-modal-test-summary');
  try {
    btn.disabled = true; btn.textContent = '测速中…';
    if (sum) sum.textContent = '正在并发测速全部模型…';
    const tr = await API.orchProviderTestModels(id);
    const list = Array.isArray(tr.results) ? tr.results : [];
    const map = {};
    list.forEach(x => { if (x?.model) map[x.model] = x; });
    window._ORCH_MODAL_LATENCY[id] = map;
    if (sum) sum.textContent = `正常 ${tr.passed}/${tr.total}${tr.failed ? ` · 异常 ${tr.failed}` : ''}`;
    const pruneBtn = $('#btn-orch-modal-prune-failed');
    if (pruneBtn) {
      pruneBtn.style.display = tr.failed > 0 ? 'inline-flex' : 'none';
      if (tr.failed > 0) pruneBtn.textContent = `🗑 移除不通模型 (${tr.failed})`;
    }
    window.renderOrchModalChips();
    toast(tr.failed ? `渠道 [${id}]：${tr.passed}/${tr.total} 正常，${tr.failed} 异常` : `渠道 [${id}] 全部 ${tr.passed}/${tr.total} 模型测速正常`, tr.failed ? 'err' : 'ok');
  } catch (e) {
    const emsg = (e && e.message) ? e.message : String(e || '未知错误');
    try { if (sum) sum.textContent = '测速失败：' + emsg; } catch { /* DOM 更新失败不影响按钮恢复 */ }
    try { toast('测速失败：' + emsg, 'err'); } catch { /* toast 失败不影响按钮恢复 */ }
  } finally {
    try { btn.disabled = false; btn.textContent = '⚡ 测速全部模型'; } catch { /* 恢复按钮兜底 */ }
  }
});
$('#btn-orch-modal-prune-failed')?.addEventListener('click', () => {
  const id = ($('#orch-new-id')?.value || '').trim();
  const map = window._ORCH_MODAL_LATENCY?.[id] || {};
  const badSet = new Set(Object.entries(map).filter(([, v]) => v && v.ok === false).map(([k]) => k));
  if (!badSet.size) { toast('暂无可移除的不通模型'); return; }
  const before = window._ORCH_MODAL_MODELS.length;
  window._ORCH_MODAL_MODELS = window._ORCH_MODAL_MODELS.filter(m => !badSet.has(m));
  for (const m of badSet) {
    delete window._ORCH_MODAL_EFFORTS?.[m];
    delete map[m];
  }
  const curDef = $('#orch-new-default-model')?.value || '';
  if (badSet.has(curDef) && $('#orch-new-default-model')) {
    $('#orch-new-default-model').value = window._ORCH_MODAL_MODELS[0] || '';
  }
  const removed = before - window._ORCH_MODAL_MODELS.length;
  const pruneBtn = $('#btn-orch-modal-prune-failed');
  if (pruneBtn) pruneBtn.style.display = 'none';
  if ($('#orch-modal-test-summary')) $('#orch-modal-test-summary').textContent = `已移除 ${removed} 个不通模型，剩余 ${window._ORCH_MODAL_MODELS.length} 个`;
  window.renderOrchModalChips();
  toast(`已从当前列表移除 ${removed} 个不通模型（点「保存渠道」生效；随时可点「从接口拉取模型」全量拉回）`);
});
$('#btn-orch-modal-fetch')?.addEventListener('click', async () => {
  const id = ($('#orch-new-id')?.value || '').trim();
  if (!id) { toast('请先保存或填写已存在的渠道 ID 后再拉取模型', 'err'); return; }
  const btn = $('#btn-orch-modal-fetch');
  btn.disabled = true; btn.textContent = '拉取中…';
  try {
    const res = await API.orchProviderFetchModels(id);
    const list = Array.isArray(res.models) ? res.models : [];
    if (list.length) {
      window._ORCH_MODAL_MODELS = [...new Set([...window._ORCH_MODAL_MODELS, ...list])];
      window.renderOrchModalChips();
      toast(`已拉取 ${list.length} 个模型`);
    } else { toast('接口未返回模型列表', 'err'); }
  } catch (e) { toast('拉取失败：' + e.message, 'err'); }
  finally { btn.disabled = false; btn.textContent = '↻ 从接口拉取模型'; }
});
$$('[data-orch-preset]').forEach(b => b.addEventListener('click', () => {
  const p = ORCH_PRESETS[b.dataset.orchPreset];
  if (!p) return;
  window.openOrchProviderModal(p);
}));

$('#btn-orch-master-toggle')?.addEventListener('click', async () => {
  const btn = $('#btn-orch-master-toggle');
  try {
    let cur;
    if (btn && (btn.dataset.enabled === '0' || btn.dataset.enabled === '1')) {
      cur = btn.dataset.enabled === '1';
    } else {
      const st = await API.orchState();
      cur = !!(st && st.masterEnabled);
    }
    await API.orchMasterSwitch(!cur);
    toast(!cur ? T('已开启模型调度总开关', 'Dispatch master switch enabled') : T('已暂停模型调度总开关', 'Dispatch master switch paused'));
    refreshModelsHub();
  } catch (e) {
    toast(T('切换总开关失败：', 'Failed to toggle master switch: ') + (e && e.message ? e.message : ''), 'err');
  }
});
$('#btn-orbit-clean-demos')?.addEventListener('click', async () => {
  try {
    const r = await API.orbitCleanDemos();
    toast(`已清理演示模型 ${r.removed ?? 0} 个，剩余 ${r.remaining ?? 0} 个`);
    refreshModelsHub();
  } catch (e) { toast('清理失败：' + e.message, 'err'); }
});
$('#btn-orch-clear-runs')?.addEventListener('click', async () => {
  await API.orchClearRuns();
  toast('已归档清空历史执行记录');
  refreshModelsHub();
});
$('#btn-orch-save-provider')?.addEventListener('click', async () => {
  const id = ($('#orch-new-id')?.value || '').trim();
  const name = ($('#orch-new-name')?.value || '').trim() || id;
  const baseUrl = ($('#orch-new-url')?.value || '').trim();
  const apiKey = ($('#orch-new-key')?.value || '').trim();
  const models = ($('#orch-new-models')?.value || '').split(',').map(s => s.trim()).filter(Boolean);
  const protocol = $('#orch-new-protocol')?.value || 'openai';
  const timeoutMs = Number($('#orch-new-timeout')?.value || 120000);
  const clearApiKey = !!$('#orch-new-clearkey')?.checked;
  let headers;
  const hTxt = ($('#orch-new-headers')?.value || '').trim();
  if (hTxt) {
    try { headers = JSON.parse(hTxt); } catch { toast('Headers 必须是合法 JSON', 'err'); return; }
  }
  const defaultModel = ($('#orch-new-default-model')?.value || '').trim() || models[0] || '';
  const defaultReasoningEffort = ($('#orch-new-default-effort')?.value || '').trim();
  const modelReasoningEffort = {};
  for (const m of models) {
    if (window._ORCH_MODAL_EFFORTS?.[m]) modelReasoningEffort[m] = window._ORCH_MODAL_EFFORTS[m];
  }
  if (!id || !baseUrl) { toast('请填写渠道 ID 与 Base URL', 'err'); return; }
  const previousId = (window._ORCH_MODAL_PID || '').trim();
  const tag = ($('#orch-new-tag')?.value || '').trim();
  try {
    const saved = await API.orchProviderSave({ id, ...(previousId ? { previousId } : {}), name, protocol, baseUrl, timeoutMs, defaultReasoningEffort, modelReasoningEffort, ...(tag ? { tag } : {}), ...(defaultModel ? { defaultModel } : {}), ...(headers ? { headers } : {}), ...(clearApiKey ? { clearApiKey: true } : {}), ...(apiKey ? { apiKey } : {}), ...(models.length ? { models } : {}), enabled: true });
    const savedId = saved?.provider?.id || id;
    window._ORCH_MODAL_PID = savedId;
    if ($('#orch-new-id')) $('#orch-new-id').value = savedId;
    if ($('#orch-modal-title')) $('#orch-modal-title').textContent = `编辑渠道 · ${saved?.provider?.name || name || savedId}`;
    if ($('#orch-new-clearkey')) $('#orch-new-clearkey').checked = false;
    if ($('#orch-new-key')) { $('#orch-new-key').value = ''; $('#orch-new-key').type = 'password'; }
    if ($('#btn-orch-key-toggle')) $('#btn-orch-key-toggle').textContent = '👁 显示';
    const os = saved?.orbitSync;
    toast(os && os.synced === false ? `已保存渠道 [${savedId}]（同步苍蓝星轨失败：${os.error || '未知'}）` : `已保存渠道 [${savedId}]`, os && os.synced === false ? 'err' : 'ok');
    refreshModelsHub();
  } catch (e) {
    toast('保存失败：' + e.message, 'err');
  }
});
function populateRoleModalSelects(preferProv = '', preferModel = '') {
  const pSel = $('#orch-role-provider'), mSel = $('#orch-role-model'), cInp = $('#orch-role-model-custom');
  if (!pSel || !mSel) return;
  const isEn = typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en';
  const liveProvs = Array.isArray(window._ORCH_LIVE_PROVIDERS) && window._ORCH_LIVE_PROVIDERS.length
    ? window._ORCH_LIVE_PROVIDERS
    : (Array.isArray(PROVIDER_CATALOG) ? PROVIDER_CATALOG : []);
  const enabledProvs = liveProvs.filter(p => p && p.enabled !== false);
  const list = enabledProvs.length ? enabledProvs : liveProvs;
  const opts = [`<option value="">${isEn ? '-- Select Channel --' : '-- 请选择渠道 --'}</option>`]
    .concat(list.map(p => `<option value="${esc(p.id)}">${esc(p.name || p.id)} (${esc(p.id)})</option>`));
  if (preferProv && !list.some(p => p.id === preferProv)) {
    opts.push(`<option value="${esc(preferProv)}">${esc(preferProv)}</option>`);
  }
  pSel.innerHTML = opts.join('');
  pSel.value = preferProv || (list[0]?.id || '');

  const fillModels = (pid, mPrefer) => {
    const prov = liveProvs.find(p => p.id === pid);
    const rawModels = prov
      ? [...new Set([...(Array.isArray(prov.selectedModels) ? prov.selectedModels : []), ...(Array.isArray(prov.models) ? prov.models : []), prov.defaultModel].filter(Boolean))]
      : [];
    const mOpts = [`<option value="">${isEn ? '-- Select Model --' : '-- 请选择模型 --'}</option>`]
      .concat(rawModels.map(m => `<option value="${esc(m)}">${esc(m)}</option>`));
    mOpts.push(`<option value="__custom__">${isEn ? '✏️ Enter model ID manually…' : '✏️ 手动输入其他模型…'}</option>`);
    mSel.innerHTML = mOpts.join('');
    if (mPrefer && rawModels.includes(mPrefer)) {
      mSel.value = mPrefer;
      if (cInp) { cInp.style.display = 'none'; cInp.value = ''; }
    } else if (mPrefer) {
      mSel.value = '__custom__';
      if (cInp) { cInp.style.display = 'block'; cInp.value = mPrefer; }
    } else {
      mSel.value = rawModels[0] || '';
      if (cInp) { cInp.style.display = 'none'; cInp.value = ''; }
    }
  };
  fillModels(pSel.value, preferModel);
  pSel.onchange = () => fillModels(pSel.value, '');
  mSel.onchange = () => {
    if (!cInp) return;
    cInp.style.display = mSel.value === '__custom__' ? 'block' : 'none';
    if (mSel.value === '__custom__') cInp.focus();
  };
}
$('#btn-orch-new-role')?.addEventListener('click', () => {
  if ($('#orch-role-modal-title')) $('#orch-role-modal-title').textContent = '新建执行手角色';
  ['#orch-role-name', '#orch-role-label', '#orch-role-mode', '#orch-role-effort', '#orch-role-sysprompt', '#orch-role-avoid', '#orch-role-model-custom'].forEach(sel => {
    if ($(sel)) $(sel).value = '';
  });
  populateRoleModalSelects('', '');
  $('#orch-role-modal')?.classList.add('open');
});
$('#btn-close-orch-role-modal')?.addEventListener('click', () => $('#orch-role-modal')?.classList.remove('open'));
$('#btn-cancel-orch-role-modal')?.addEventListener('click', () => $('#orch-role-modal')?.classList.remove('open'));
$('#orch-role-modal')?.addEventListener('click', (e) => { if (e.target === $('#orch-role-modal')) $('#orch-role-modal')?.classList.remove('open'); });
$('#btn-orch-save-role')?.addEventListener('click', async () => {
  const role = $('#orch-role-name')?.value || 'default';
  const provider = ($('#orch-role-provider')?.value || '').trim();
  const selModel = ($('#orch-role-model')?.value || '').trim();
  const model = selModel === '__custom__' ? ($('#orch-role-model-custom')?.value || '').trim() : selModel;
  const label = ($('#orch-role-label')?.value || '').trim();
  const mode = $('#orch-role-mode')?.value || '';
  const reasoningEffort = ($('#orch-role-effort')?.value || '').trim();
  const systemPrompt = ($('#orch-role-sysprompt')?.value || '').trim();
  const avoidRaw = ($('#orch-role-avoid')?.value || '').trim();
  const avoidConditions = avoidRaw ? avoidRaw.split(';').map(s => s.trim()).filter(Boolean) : [];
  if (!provider || !model) { toast('请填写主渠道 ID 与主模型 ID', 'err'); return; }
  await API.orchSaveRole({ role, provider, model, reasoningEffort, ...(label ? { label } : {}), ...(mode ? { mode } : {}), ...(systemPrompt ? { systemPrompt } : {}), ...(avoidConditions.length ? { avoidConditions } : {}) });
  $('#orch-role-modal')?.classList.remove('open');
  toast(`已更新角色 [${role}] 路由与策略`);
  refreshModelsHub();
});

/* ===== 渠道 API -> 具体模型 二级联动核心引擎 ===== */
let PROVIDER_CATALOG = [];
const CASCADING_PAIRS = [
  ['#flow-provider', '#flow-model'],
];

function populateModelsForProvider(provSel, modelSel, preferModel = '') {
  const pEl = $(provSel), mEl = $(modelSel);
  if (!pEl || !mEl) return;
  const pid = pEl.value;
  const prov = PROVIDER_CATALOG.find(p => p.id === pid);
  const models = prov?.models?.length ? prov.models : (preferModel ? [preferModel] : ['cn/deepseek-v4.1-flash']);
  const curVal = preferModel || mEl.value;
  mEl.innerHTML = models.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
  if (curVal && models.includes(curVal)) mEl.value = curVal;
  else if (prov?.defaultModel && models.includes(prov.defaultModel)) mEl.value = prov.defaultModel;
}

function setProviderAndModel(provSel, modelSel, pid, mid) {
  const pEl = $(provSel);
  if (pEl && pid && [...pEl.options].some(o => o.value === pid)) {
    pEl.value = pid;
  }
  populateModelsForProvider(provSel, modelSel, mid);
}

function syncAllProviderModelSelectors() {
  if (!PROVIDER_CATALOG.length) return;
  const provOpts = PROVIDER_CATALOG.map(p => `<option value="${esc(p.id)}">${esc(p.name)} (${esc(p.id)})</option>`).join('');
  const allConcreteModels = [...new Set(PROVIDER_CATALOG.flatMap(p => p.models))];

  for (const [pSel, mSel] of CASCADING_PAIRS) {
    const pEl = $(pSel), mEl = $(mSel);
    if (!pEl || !mEl) continue;
    const prevP = pEl.value;
    const prevM = mEl.value;
    pEl.innerHTML = provOpts;
    if (prevP && PROVIDER_CATALOG.some(p => p.id === prevP)) pEl.value = prevP;
    populateModelsForProvider(pSel, mSel, prevM);
    if (!pEl.dataset.cascadeBound) {
      pEl.dataset.cascadeBound = '1';
      pEl.addEventListener('change', () => {
        populateModelsForProvider(pSel, mSel);
        if (mSel === '#flow-model') {
          $('#cockpit-model-capsule').textContent = '主力模型 · ' + ($('#flow-model')?.value || 'default');
        }
      });
    }
  }

  // 填充自愈升维模型下拉（跨所有渠道的具体模型）
  const healEl = $('#flow-heal-model');
  if (healEl) {
    const prevH = healEl.value;
    healEl.innerHTML = '<option value="">（留空沿用当前模型）</option>' +
      allConcreteModels.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
    if (prevH) healEl.value = prevH;
  }
}

function renderRoutingAndBreakers(roles, breakers) {
  const box = $('#routing-roles-grid');
  if (!box) return;
  const roleEntries = Object.entries(roles || {});
  const breakerEntries = Object.entries(breakers || {});
  const rolesHtml = roleEntries.length
    ? roleEntries.map(([rName, rCfg]) => `
        <div style="padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--input-bg);margin-bottom:6px">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <b style="font-size:12.5px">${esc(rName)}</b>
            <span class="tag ice">${esc(rCfg.provider || 'auto')} · ${esc(rCfg.model || 'default')}</span>
          </div>
          ${Array.isArray(rCfg.fallback) && rCfg.fallback.length ? `<div class="dim" style="margin-top:3px">容灾链: ${esc(rCfg.fallback.map(f => typeof f === 'string' ? f : `${f.provider}:${f.model}`).join(' → '))}</div>` : ''}
        </div>`).join('')
    : '<div class="muted">使用默认角色路由（fast / coder / reasoner）</div>';
  const breakersHtml = breakerEntries.length
    ? breakerEntries.map(([bid, st]) => `
        <div style="padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--input-bg);margin-bottom:6px;display:flex;justify-content:space-between;align-items:center">
          <span style="font-family:var(--mono);font-size:12px">${esc(bid)}</span>
          <span class="tag ${st?.open ? 'err' : 'ok'}">${st?.open ? '熔断中' : '正常'} (失败:${st?.failures ?? 0})</span>
        </div>`).join('')
    : '<div class="muted">所有外部渠道断路器均处于健康闭合状态</div>';
  box.innerHTML = `<div><div class="dim" style="margin-bottom:6px">调度角色首选与容灾链</div>${rolesHtml}</div><div><div class="dim" style="margin-bottom:6px">实时断路器状态</div>${breakersHtml}</div>`;
}
$('#btn-refresh-routing')?.addEventListener('click', refreshModelsHub);

async function refreshWorkerHistory() {
  try {
    const r = await API.callTool('so_worker_history', {});
    const txt = extractText(r.result);
    $('#worker-history-out').textContent = txt || JSON.stringify(r, null, 2);
    try {
      const parsed = JSON.parse(txt);
      const runs = parsed.runs || parsed.history || (Array.isArray(parsed) ? parsed : []);
      $('#mon-runs').textContent = runs.length + ' 次';
    } catch {
      $('#mon-runs').textContent = '已就绪';
    }
  } catch (e) {
    $('#worker-history-out').textContent = '// ' + e.message;
  }
}

$('#btn-refresh-models-hub')?.addEventListener('click', refreshModelsHub);
$('#btn-refresh-history').addEventListener('click', refreshWorkerHistory);

// ---- Wave 3 (v2.8.0): 本机 CLI 桥接、委派树、并排 Git Diff 审查抽屉 ----
async function refreshCliBridgeStatus() {
  const box = $('#orch-cli-badges');
  if (!box) return;
  try {
    const r = await fetch('/api/orch/cli/status').then(x => x.json());
    const cx = r?.bridges?.codex;
    const cl = r?.bridges?.claude;
    const locks = r?.locks?.active?.length || 0;
    const fmt = (name, info) => info?.available
      ? `<span class="tag ok" title="${esc(info.path || '')}">${name}: ${esc(info.version || 'ready')}</span>`
      : `<span class="tag warn">${name}: 未安装</span>`;
    box.innerHTML = `${fmt('Codex', cx)} ${fmt('Claude', cl)}${locks ? ` <span class="tag ice">写锁:${locks}</span>` : ''}`;
  } catch (e) {
    box.textContent = 'CLI 状态读取失败';
  }
}
$('#btn-orch-cli-refresh')?.addEventListener('click', refreshCliBridgeStatus);
$$('[data-cli-chip]').forEach(btn => btn.addEventListener('click', () => {
  const chip = btn.dataset.cliChip;
  const ta = $('#orch-cli-prompt');
  if (chip === 'review' && $('#orch-cli-lane')) $('#orch-cli-lane').value = 'review';
  if (ta) {
    const prefix = `#${chip} `;
    if (!ta.value.trim().startsWith(prefix)) ta.value = prefix + ta.value;
    ta.focus();
  }
}));
$('#btn-orch-cli-run')?.addEventListener('click', async () => {
  const promptEl = $('#orch-cli-prompt');
  const outEl = $('#orch-cli-out');
  const hintEl = $('#orch-cli-run-hint');
  const raw = String(promptEl?.value || '').trim();
  if (!raw) return toast('请输入派发任务内容');
  let lane = $('#orch-cli-lane')?.value || 'feature';
  let bridge = '';
  let prompt = raw;
  const m = /^#(codex|claude|review)\s+([\s\S]+)$/i.exec(raw);
  if (m) {
    const tag = m[1].toLowerCase();
    prompt = m[2].trim();
    if (tag === 'review') lane = 'review';
    else bridge = tag;
  }
  if (hintEl) hintEl.textContent = '执行中…';
  if (outEl) { outEl.style.display = 'block'; outEl.textContent = '// 正在派发到本机 CLI…'; }
  try {
    const r = await fetch('/api/orch/cli/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, lane, bridge, cwd: String($('#orch-cli-cwd')?.value || '').trim() || undefined }),
    }).then(x => x.json());
    const res = r?.result || {};
    if (hintEl) hintEl.textContent = `状态: ${res.status || '-'} · 耗时: ${res.durationMs || 0}ms · Tokens: ${res.usage?.totalTokens || 0}`;
    if (outEl) outEl.textContent = JSON.stringify(res, null, 2);
    refreshCliBridgeStatus();
  } catch (e) {
    if (hintEl) hintEl.textContent = '派发失败';
    if (outEl) outEl.textContent = '// ' + e.message;
  }
});

function renderDelegationNodes(nodes, depth = 0) {
  return (nodes || []).map(n => {
    const pad = depth * 18;
    const statusCls = (n.status === 'completed' || n.status === 'ok') ? 'ok' : (n.status === 'running' ? 'ice' : 'warn');
    const childrenHtml = Array.isArray(n.children) && n.children.length ? renderDelegationNodes(n.children, depth + 1) : '';
    return `<div style="padding:5px 6px;padding-left:${pad + 6}px;border-bottom:1px solid var(--border);font-size:12px">
      ${depth > 0 ? '<span class="dim">└─ </span>' : ''}<span class="tag ${statusCls}" style="font-size:10px">${esc(n.status || '-')}</span>
      <b>${esc(n.taskTitle || n.id)}</b>
      <span class="dim" style="font-size:11px;margin-left:6px">${esc(n.providerId)}/${esc(n.model)} · ${n.totalTokens || 0} tok</span>
    </div>${childrenHtml}`;
  }).join('');
}

$('#btn-orch-tree-toggle')?.addEventListener('click', async () => {
  const btn = $('#btn-orch-tree-toggle');
  const listEl = $('#orch-runs-list');
  const treeEl = $('#orch-tree-view');
  if (!btn || !treeEl) return;
  const next = btn.dataset.active !== '1';
  btn.dataset.active = next ? '1' : '0';
  btn.classList.toggle('primary', next);
  btn.classList.toggle('ghost', !next);
  if (listEl) listEl.style.display = next ? 'none' : '';
  treeEl.style.display = next ? 'block' : 'none';
  if (next) {
    treeEl.innerHTML = '<div class="dim" style="padding:8px">加载委派树中…</div>';
    try {
      const d = await fetch('/api/orch/delegation-tree').then(x => x.json());
      const roots = d?.roots || [];
      treeEl.innerHTML = roots.length
        ? `<div class="dim" style="font-size:11px;margin-bottom:6px">共 ${d.totalNodes || 0} 个任务 · ${d.edgeCount || 0} 条父子委派边 · 最大深度 ${d.maxDepth || 0}</div>` + renderDelegationNodes(roots, 0)
        : '<div class="muted" style="padding:8px">暂无任务委派链路</div>';
    } catch (e) {
      treeEl.innerHTML = `<div class="dim">加载失败：${esc(e.message)}</div>`;
    }
  }
});

$('#btn-orch-diff-close')?.addEventListener('click', () => {
  const d = $('#orch-diff-drawer');
  if (d) d.style.display = 'none';
});
$('#btn-orch-diff-drawer')?.addEventListener('click', async () => {
  const drawer = $('#orch-diff-drawer');
  const body = $('#orch-diff-body');
  const title = $('#orch-diff-title');
  if (!drawer || !body) return;
  drawer.style.display = 'block';
  body.innerHTML = '<div class="dim">正在读取工作区 Git Diff…</div>';
  try {
    const cwd = String($('#orch-cli-cwd')?.value || '').trim();
    const qs = cwd ? `?cwd=${encodeURIComponent(cwd)}` : '';
    const d = await fetch('/api/orch/worktree/diff' + qs).then(x => x.json());
    if (!d?.ok) {
      body.innerHTML = `<div class="dim">${esc(d?.error || '无法读取 Diff')}</div>`;
      return;
    }
    if (title) title.textContent = `并排 Git Diff 审查 · ${d.branch || 'HEAD'} (+${d.totalAdditions || 0} / -${d.totalDeletions || 0})`;
    const files = d.files || [];
    if (!files.length) {
      body.innerHTML = '<div class="dim">当前工作区无未提交改动</div>';
      return;
    }
    body.innerHTML = files.map(f => {
      if (f.sensitive) {
        return `<div style="padding:6px;border-bottom:1px solid var(--border)"><b>${esc(f.path)}</b> <span class="tag warn">敏感文件已脱敏隐藏</span></div>`;
      }
      const rows = (f.hunks || []).flatMap(h => [
        `<tr style="background:rgba(125,133,144,.12)"><td colspan="4" style="padding:2px 6px;color:var(--dim)">${esc(h.header)}</td></tr>`,
        ...(h.lines || []).map(l => {
          const leftBg = l.type === 'del' ? 'rgba(248,113,113,.16)' : 'transparent';
          const rightBg = l.type === 'add' ? 'rgba(74,222,128,.16)' : 'transparent';
          return `<tr>
            <td style="width:36px;color:var(--dim);text-align:right;padding:1px 4px;background:${leftBg}">${l.oldLine ?? ''}</td>
            <td style="width:46%;padding:1px 6px;white-space:pre-wrap;word-break:break-all;background:${leftBg}">${l.type === 'add' ? '' : esc(l.text)}</td>
            <td style="width:36px;color:var(--dim);text-align:right;padding:1px 4px;background:${rightBg}">${l.newLine ?? ''}</td>
            <td style="width:46%;padding:1px 6px;white-space:pre-wrap;word-break:break-all;background:${rightBg}">${l.type === 'del' ? '' : esc(l.text)}</td>
          </tr>`;
        })
      ]).join('');
      return `<details open style="margin-bottom:8px;border:1px solid var(--border);border-radius:6px">
        <summary style="cursor:pointer;padding:5px 8px;font-weight:600">${esc(f.path)} <span style="color:#4ade80">+${f.additions}</span> <span style="color:#f87171">-${f.deletions}</span></summary>
        <table style="width:100%;border-collapse:collapse;table-layout:fixed">${rows}</table>
      </details>`;
    }).join('');
  } catch (e) {
    body.innerHTML = `<div class="dim">加载 Diff 失败：${esc(e.message)}</div>`;
  }
});
if ($('#orch-cli-badges')) { setTimeout(refreshCliBridgeStatus, 400); }
window.stituExportConfig = async function () {
  const includeKeys = await window.stituConfirm({
    title: '导出全插件配置',
    message: '将导出哈基米工程队全量配置（模型渠道、路由预设、熔断设置、避坑规则库、断点续跑设置、Skills 收藏与界面偏好）。\n\n是否包含各渠道的 API Key？\n• 选「包含 API Key 导出」：适合本人换新电脑一键恢复即用（请妥善保管文件）。\n• 选「脱敏导出」：清空 apiKey，适合分享或跨环境迁移，导入后需手动补填 Key。\n\n⚠ 提示：若渠道使用 127.0.0.1 本地代理地址，新电脑也需启动对应本地网关或修改 Base URL。',
    okText: '包含 API Key 导出',
    cancelText: '脱敏导出（不含 Key）'
  });
  try {
    const [ost, rulesRes, acRes] = await Promise.all([
      API.orchState().catch(() => ({})),
      API.rules().catch(() => ({})),
      API.acState().catch(() => ({})),
    ]);
    const provs = (ost?.config?.providers || []).map(p => {
      const copy = { ...p };
      if (!includeKeys) {
        copy.apiKey = '';
        copy._needsKey = true;
      }
      return copy;
    });
    const chatroomBackup = await fetch('/api/chatrooms/backup').then(r => r.json()).then(j => j?.backup || null).catch(() => null);
    const bundle = {
      schema: 'stitu-workbench-full-backup-v2',
      exportedAt: new Date().toISOString(),
      includesApiKeys: !!includeKeys,
      orchestrator: {
        providers: provs,
        profiles: ost?.config?.profiles || {},
        circuitBreaker: ost?.config?.circuitBreaker || {},
        worker: ost?.config?.worker || {},
      },
      rules: Array.isArray(rulesRes?.rules) ? rulesRes.rules : [],
      autoContinue: acRes?.config || null,
      chatroom: chatroomBackup,
      nativeMountedModels: (window._ORBIT_NATIVE_MODELS || []).map(m => m.model || m.externalModelName).filter(Boolean),
      preferences: {
        theme: localStorage.getItem('stitu_theme') || 'dark',
        lang: localStorage.getItem('stitu_lang') || 'zh',
        workflowMode: $('#hud-workflow-mode')?.value || 'default',
        flowProvider: $('#flow-provider')?.value || '',
        flowModel: $('#flow-model')?.value || '',
        favSkills: (() => { try { return JSON.parse(localStorage.getItem('stitu_fav_skills_v1') || '[]'); } catch { return []; } })(),
      }
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `stitu-full-config-${new Date().toISOString().slice(0, 10)}${includeKeys ? '-full' : '-sanitized'}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    toast(includeKeys ? '已导出全插件完整配置（含 API Key）' : '已导出全插件脱敏配置（不含 API Key）');
  } catch (e) {
    toast('导出配置失败：' + e.message, 'err');
  }
};
window.stituImportConfig = function () {
  let fi = document.getElementById('inp-import-config-file');
  if (!fi) {
    fi = document.createElement('input');
    fi.type = 'file';
    fi.id = 'inp-import-config-file';
    fi.accept = '.json,application/json';
    fi.style.display = 'none';
    document.body.appendChild(fi);
    fi.addEventListener('change', window.__stituImportConfigChange);
  }
  fi.click();
};
window.__stituImportConfigChange = async function (e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    const provs = Array.isArray(data?.orchestrator?.providers)
      ? data.orchestrator.providers
      : (Array.isArray(data?.providers) ? data.providers : []);
    const rules = Array.isArray(data?.rules) ? data.rules : [];
    const prefs = data?.preferences || {};
    const chatroomData = data?.chatroom || null;
    if (!provs.length && !rules.length && !Object.keys(prefs).length && !chatroomData) {
      toast('备份文件中未找到有效配置', 'err');
      return;
    }
    let okCount = 0;
    const needKeyIds = [];
    const localUrlIds = [];
    for (const p of provs) {
      if (!p || !p.id) continue;
      if (!p.apiKey) needKeyIds.push(p.name || p.id);
      if (/127\.0\.0\.1|localhost/.test(String(p.baseUrl || p.url || ''))) localUrlIds.push(p.name || p.id);
      await API.orchProviderSave({
        id: p.id,
        name: p.name || p.id,
        tag: p.tag || '导入',
        protocol: p.protocol || 'openai',
        baseUrl: p.baseUrl || p.url || '',
        apiKey: p.apiKey || '',
        models: p.models || [],
        defaultModel: p.defaultModel || '',
        defaultReasoningEffort: p.defaultReasoningEffort || '',
        modelReasoningEffort: p.modelReasoningEffort || {},
        timeoutMs: p.timeoutMs || 120000,
        headers: p.headers || {},
        enabled: p.enabled !== false,
      });
      okCount++;
    }
    let ruleCount = 0;
    for (const r of rules) {
      if (!r || !r.content) continue;
      try {
        await API.addRule({ id: r.id || ('imp-' + Date.now().toString(36)), scope: r.scope || ['*'], content: r.content, storage: r.storage || 'project' });
        ruleCount++;
      } catch {}
    }
    if (Array.isArray(prefs.favSkills)) {
      localStorage.setItem('stitu_fav_skills_v1', JSON.stringify(prefs.favSkills));
      if (typeof renderCustomAndFavSkills === 'function') renderCustomAndFavSkills();
    }
    if (prefs.theme && typeof applyTheme === 'function') applyTheme(prefs.theme);
    if (prefs.lang && typeof applyLang === 'function') applyLang(prefs.lang);
    if (typeof refreshModelsHub === 'function') await refreshModelsHub();
    if (typeof loadRules === 'function') loadRules();
    let crRestored = null;
    if (chatroomData && typeof chatroomData === 'object') {
      try {
        const crRes = await fetch('/api/chatrooms/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ backup: chatroomData })
        }).then(r => r.json());
        if (crRes?.ok) crRestored = crRes.restored || null;
        if (window.HaGemiChatroom && typeof window.HaGemiChatroom.refresh === 'function') window.HaGemiChatroom.refresh();
      } catch {}
    }
    const notes = [];
    if (needKeyIds.length) notes.push(`以下渠道未包含 API Key，请到「模型与协作 → 模型渠道」补填：${needKeyIds.join('、')}`);
    if (localUrlIds.length) notes.push(`以下渠道指向本机地址（127.0.0.1/localhost），请确认新电脑已启动对应本地网关：${localUrlIds.join('、')}`);
    const crTxt = crRestored ? `、${crRestored.rooms || 0} 个聊天室、${crRestored.personas || 0} 张自定义人设与 ${crRestored.globalMemories || 0} 条跨房记忆` : '';
    toast(`已导入 ${okCount} 个模型渠道、${ruleCount} 条规则${crTxt}及本地偏好！`);
    if (notes.length) {
      await window.stituConfirm({ title: '全插件配置导入完成 · 环境核对提醒', message: `已恢复 ${okCount} 个模型渠道与 ${ruleCount} 条规则。\n\n` + notes.join('\n'), okText: '我知道了', cancelText: '关闭' });
    }
  } catch (err) {
    toast('导入失败：' + err.message, 'err');
  }
};
$('#btn-check-patch')?.addEventListener('click', async () => {
  const btn = $('#btn-check-patch');
  const old = btn.textContent;
  btn.disabled = true; btn.textContent = '检查中…';
  try {
    const r = await API.j('/api/orbit/patch/status');
    const msg = `客户端补丁状态：${r.patched ? '已生效' : '未生效 / 未打补丁'}${r.resourcesDir ? ' · 目录：' + r.resourcesDir : ''}${r.reason ? ' · ' + r.reason : ''}`;
    setOrbitInlineStatus('#orbit-action-status', msg, !!r.patched);
    toast(msg, r.patched ? 'ok' : 'err');
  } catch (e) {
    const msg = '查看补丁状态失败：' + e.message;
    setOrbitInlineStatus('#orbit-action-status', msg, false);
    toast(msg, 'err');
  } finally { btn.disabled = false; btn.textContent = old; }
});
function syncMountBarOptions() {
  const pSel = $('#mount-provider-select'), dl = $('#mount-model-datalist');
  const provs = (window._ORCH_LIVE_PROVIDERS || []).filter(p => p && p.enabled !== false);
  const allProvs = provs.length ? provs : (window._ORCH_LIVE_PROVIDERS || []);
  if (pSel) {
    const prev = pSel.value;
    pSel.innerHTML = allProvs.length
      ? allProvs.map(p => `<option value="${esc(p.id)}">${esc(p.name || p.id)} (${esc(p.id)})</option>`).join('')
      : '<option value="local-gateway">local-gateway</option>';
    if (prev && [...pSel.options].some(o => o.value === prev)) pSel.value = prev;
  }
  if (dl) {
    const pid = pSel?.value || '';
    const prov = allProvs.find(p => p.id === pid) || allProvs[0];
    const provModels = prov ? [...(prov.selectedModels || []), ...(prov.models || []), prov.defaultModel].filter(Boolean) : [];
    const nativeIds = (window._ORBIT_NATIVE_MODELS || []).map(m => typeof m === 'string' ? m : (m.externalModelName || m.name || m.id || m.model)).filter(Boolean);
    const merged = [...new Set([...provModels, ...nativeIds])];
    dl.innerHTML = merged.map(m => `<option value="${esc(m)}"></option>`).join('');
  }
}
$('#mount-provider-select')?.addEventListener('change', syncMountBarOptions);
$('#btn-mount-model').addEventListener('click', async () => {
  const m = $('#mount-model-input').value.trim();
  if (!m) { toast('请先在左侧输入或选择要挂载的模型 ID', 'err'); $('#mount-model-input')?.focus(); return; }
  const pid = $('#mount-provider-select')?.value || (window._ORCH_LIVE_PROVIDERS || []).find(p => p && p.enabled !== false)?.id || $('#flow-provider')?.value || 'local-gateway';
  const btn = $('#btn-mount-model');
  btn.disabled = true;
  try {
    const res = await API.callTool('so_orbit_mount_models', { providerId: pid, modelNames: [m] });
    const txt = extractText(res?.result);
    if (res?.isError || res?.result?.isError) throw new Error(txt || '挂载失败');
    await API.orbitRefreshMenu().catch(() => {});
    toast(`已挂载 [${m}] 到反重力模型列表并同步菜单`, 'ok');
    await refreshModelsHub();
  } catch (e) {
    toast('挂载失败：' + (e.message || e), 'err');
  } finally {
    btn.disabled = false;
  }
});
$('#btn-unmount-model').addEventListener('click', async () => {
  const m = $('#mount-model-input').value.trim();
  if (!m) { toast('请先在左侧输入或选择要卸载的模型 ID', 'err'); $('#mount-model-input')?.focus(); return; }
  const btn = $('#btn-unmount-model');
  btn.disabled = true;
  try {
    const matched = (window._ORBIT_NATIVE_MODELS || []).find(nm =>
      nm && (nm.name === m || nm.id === m || nm.model === m || nm.externalModelName === m || nm.displayName === m)
    );
    const mid = matched?.name || matched?.id || matched?.model || m;
    const res = await API.callTool('so_orbit_unmount_model', { name: mid, model: mid, modelId: mid });
    const txt = extractText(res?.result);
    if (res?.isError || res?.result?.isError) throw new Error(txt || '卸载失败');
    await API.orbitRefreshMenu().catch(() => {});
    toast(`已从列表卸载模型：${m}`, 'ok');
    await refreshModelsHub();
  } catch (e) {
    toast('卸载失败：' + (e.message || e), 'err');
  } finally {
    btn.disabled = false;
  }
});
$('#btn-test-provider').addEventListener('click', async () => {
  const p = ($('#test-provider-id').value || '').trim();
  const btn = $('#btn-test-provider');
  if (!p) {
    const pids = [...new Set([...document.querySelectorAll('[data-ping-prov]')].map(b => b.dataset.pingProv).filter(Boolean))];
    if (!pids.length) { toast('暂无可测试渠道', 'err'); return; }
    btn.disabled = true; btn.textContent = `测试中 (0/${pids.length})…`;
    try {
      for (let i = 0; i < pids.length; i++) {
        btn.textContent = `测试中 (${i + 1}/${pids.length})…`;
        if (typeof window.runProviderModelDiagnostics === 'function') {
          await window.runProviderModelDiagnostics(pids[i], document.querySelector(`[data-ping-prov="${CSS.escape(pids[i])}"]`));
        }
      }
    } finally {
      btn.disabled = false; btn.textContent = '⚡ 全部测速';
    }
    return;
  }
  if (typeof window.runProviderModelDiagnostics === 'function') {
    await window.runProviderModelDiagnostics(p, btn);
  } else {
    const r = await API.callTool('so_worker_test_provider', { provider: p, providerId: p });
    toast(r.ok ? `渠道 [${p}] 连通正常` : `渠道 [${p}] 测试异常`, r.ok ? 'ok' : 'err');
  }
});


(function(){
  var $id = function(x){ return document.getElementById(x); };
  var esc = function(v){ return String(v == null ? '' : v).replace(/[&<>"']/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]; }); };
  var isEn = function(){ if (typeof CUR_LANG !== 'undefined') return CUR_LANG === 'en'; try { return localStorage.getItem("stitu_lang") === "en"; } catch (e) { return false; } };
  var T = function(zh, en){ return isEn() ? en : zh; };
  var jf = function(url, opts){ return fetch(url, opts).then(function(r){ return r.json().catch(function(){ return null; }).then(function(d){ if (!r.ok) { var e = new Error((d && (d.error || d.message)) || ("HTTP " + r.status)); e.status = r.status; e.data = d; throw e; } return d || {}; }); }); };
  var lastRuns = [];
  var openDetails = {};
  var reasoningCache = {};
  var verifyCache = {};
  var boardFilter = "all";
  var boardShowAll = false;
  function progressOf(run){ var steps = Number(run.steps || run.stepsTaken || (run.usage && run.usage.steps) || 0); var max = Number(run.maxSteps || run.maxStepsLimit || 100); var tokens = Number((run.usage && (run.usage.totalTokens || run.usage.tokens)) || run.tokens || 0); return { steps: steps, max: max, tokens: tokens }; }
  function statusBucket(st){
    var s = String(st || "").toLowerCase();
    if (s === "running" || s === "pending" || s === "queued" || s === "in_progress") return "running";
    if (s === "failed" || s === "error" || s === "aborted" || s === "timeout" || s === "cancelled" || s === "budget_exhausted") return "failed";
    return "completed";
  }
  function statusPill(st){
    var b = statusBucket(st);
    if (b === "running") return '<span class="tag ice" style="font-size:10.5px;flex-shrink:0">' + esc(T("运行中", "Running")) + '</span>';
    if (b === "failed") return '<span class="tag warn" style="font-size:10.5px;flex-shrink:0">' + esc(st || T("失败", "Failed")) + '</span>';
    return '<span class="tag ok" style="font-size:10.5px;flex-shrink:0">' + esc(T("已完成", "Done")) + '</span>';
  }
  function fmtShortTok(n){
    n = Number(n || 0);
    if (n >= 1000000) return (n / 1000000).toFixed(1) + "M";
    if (n >= 1000) return (n / 1000).toFixed(1) + "k";
    return String(n);
  }
  function renderContextMeter(run){
    var used = Number(run && run.contextTokens) || 0;
    var win = Number(run && run.contextWindow) || 0;
    var pct = Number(run && run.contextPercent);
    if (!Number.isFinite(pct) && win > 0) pct = Math.min(100, Math.round((used / win) * 1000) / 10);
    if (!win || !Number.isFinite(pct)) return '';
    var color = pct >= 85 ? '#ef4444' : (pct >= 65 ? '#f59e0b' : '#10b981');
    var tip = T('上下文水位：', 'Context: ') + fmtShortTok(used) + ' / ' + fmtShortTok(win) + ' (' + pct + '%)';
    return '<span style="display:inline-flex;align-items:center;gap:4px;flex-shrink:0" title="' + esc(tip) + '">'
      + '<span style="width:52px;height:5px;border-radius:99px;background:var(--border);overflow:hidden;display:inline-block"><span style="display:block;height:100%;width:' + Math.min(100, pct) + '%;background:' + color + '"></span></span>'
      + '<span style="font-size:10.5px;color:' + color + ';font-family:var(--mono)">' + pct + '%</span>'
      + '</span>';
  }
  var wideReaderOpen = false;
  function closeWideReader(){
    wideReaderOpen = false;
    var el = document.getElementById('orch-wide-reader-modal');
    if (el) el.remove();
  }
  function openWideReader(runId){
    var run = lastRuns.find(function(r){ return String(r.runId || r.id || '') === String(runId); });
    if (!run) return;
    closeWideReader();
    wideReaderOpen = true;
    var id = run.runId || run.id || runId;
    var titleRaw = String(run.taskTitle || run.task || id).replace(/\s+/g, ' ').trim();
    var steps = Array.isArray(run.stepsLog) ? run.stepsLog : [];
    var modFiles = Array.isArray(run.modifiedFiles) ? run.modifiedFiles : [];
    var creFiles = Array.isArray(run.createdFiles) ? run.createdFiles : [];
    var modal = document.createElement('div');
    modal.id = 'orch-wide-reader-modal';
    modal.style.cssText = 'position:fixed;inset:0;z-index:1600;background:rgba(6,10,18,.68);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px';
    modal.innerHTML = '<div style="width:min(96vw,1380px);height:92vh;background:var(--glass-hi,#111827);border:1px solid var(--border,#26303f);border-radius:14px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 64px rgba(0,0,0,.55)">'
      + '<div style="padding:12px 16px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:10px;flex-wrap:wrap">'
        + statusPill(run.status || run.state || 'unknown')
        + '<b style="font-size:14px;flex:1;min-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + esc(titleRaw) + '">' + esc(titleRaw) + '</b>'
        + (run.model ? '<span class="tag ice" style="font-family:var(--mono)">' + esc(run.model) + '</span>' : '')
        + renderContextMeter(run)
        + '<button type="button" class="btn ghost" id="btn-wide-expand-all" style="padding:3px 10px;font-size:11.5px">' + esc(T('全部展开', 'Expand all')) + '</button>'
        + '<button type="button" class="btn ghost" id="btn-wide-collapse-all" style="padding:3px 10px;font-size:11.5px">' + esc(T('全部折叠', 'Collapse all')) + '</button>'
        + '<button type="button" class="btn ghost" id="btn-wide-close" style="padding:3px 10px;font-size:12px">✕</button>'
      + '</div>'
      + '<div id="orch-wide-reader-body" style="flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:12px">'
        + (run.task ? '<details open class="metric-box" style="padding:10px 12px"><summary style="cursor:pointer;font-weight:600;font-size:12.5px">' + esc(T('主脑指令 / 完整任务', 'Prompt / Full task')) + '</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0 0;font-size:12px">' + esc(run.task) + '</pre></details>' : '')
        + '<details open class="metric-box" style="padding:10px 12px"><summary style="cursor:pointer;font-weight:600;font-size:12.5px">' + esc(T('结果与摘要', 'Result & Summary')) + '</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0 0;font-size:12px">' + esc(run.output || run.result || run.summary || run.digest || T('暂无正文', 'No output')) + '</pre></details>'
        + (steps.length ? '<details open class="metric-box" style="padding:10px 12px"><summary style="cursor:pointer;font-weight:600;font-size:12.5px">' + esc(T('执行步骤流', 'Steps') + ' (' + steps.length + ')') + '</summary><div style="margin-top:8px;display:flex;flex-direction:column;gap:6px">'
          + steps.map(function(s){ return '<details style="padding:6px 8px;border:1px solid var(--border);border-radius:6px"><summary style="cursor:pointer;font-size:12px"><b>Step ' + esc(s.step) + '</b> ' + esc(s.action || '') + '</summary><pre class="dim" style="white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0 0;font-size:11.5px">' + esc(s.detail || '') + '</pre></details>'; }).join('')
          + '</div></details>' : '')
        + ((modFiles.length + creFiles.length) ? '<details open class="metric-box" style="padding:10px 12px"><summary style="cursor:pointer;font-weight:600;font-size:12.5px">' + esc(T('变更文件', 'Changed files') + ' (' + (modFiles.length + creFiles.length) + ')') + '</summary><div style="margin-top:6px;font-family:var(--mono);font-size:11.5px">'
          + modFiles.map(function(f){ return '<div>M ' + esc(f) + '</div>'; }).join('')
          + creFiles.map(function(f){ return '<div>A ' + esc(f) + '</div>'; }).join('')
          + '</div></details>' : '')
      + '</div>'
    + '</div>';
    document.body.appendChild(modal);
    modal.addEventListener('click', function(ev){ if (ev.target === modal) closeWideReader(); });
    var onEsc = function(ev){ if (ev.key === 'Escape') { closeWideReader(); document.removeEventListener('keydown', onEsc); } };
    document.addEventListener('keydown', onEsc);
    var cBtn = document.getElementById('btn-wide-close'); if (cBtn) cBtn.addEventListener('click', function(){ closeWideReader(); document.removeEventListener('keydown', onEsc); });
    var exBtn = document.getElementById('btn-wide-expand-all'); if (exBtn) exBtn.addEventListener('click', function(){ modal.querySelectorAll('details').forEach(function(d){ d.open = true; }); });
    var coBtn = document.getElementById('btn-wide-collapse-all'); if (coBtn) coBtn.addEventListener('click', function(){ modal.querySelectorAll('details').forEach(function(d){ d.open = false; }); });
  }
  function renderCard(run, idx){
    var id = run.runId || run.id || ("run-" + idx);
    var shortId = String(id).slice(-6);
    var st = run.status || run.state || "unknown";
    var p = progressOf(run);
    var pct = p.max > 0 ? Math.min(100, Math.round(p.steps / p.max * 100)) : 0;
    var digestRaw = String(run.digest || run.progressDigest || (run.buildProgressDigest && (run.buildProgressDigest.text || run.buildProgressDigest.summary)) || run.summary || run.lastAction || T("等待首个动作", "Awaiting first action"));
    var digestOneLine = digestRaw.replace(/\s+/g, " ").trim();
    var titleRaw = String(run.taskTitle || run.task || run.title || run.name || id).replace(/\s+/g, " ").trim();
    var titleText = titleRaw.length > 60 ? titleRaw.slice(0, 60) + "…" : titleRaw;
    var fullTask = String(run.task || run.taskPreview || "");
    var srcLabel = (run.dispatchSource && run.dispatchSource.label) || T("主会话", "Main session");
    var fallbackTag = run.fallbackUsed ? ' <span class="tag warn" style="font-size:10px">' + esc(T("已回退", "Fallback")) + '</span>' : '';
    var isOpen = Boolean(openDetails[id + ":row"]);
    var reasonOpen = openDetails[id + ":reason"] ? " open" : "";
    var filesOpen = openDetails[id + ":files"] ? " open" : "";
    var stepsWithDetail = Array.isArray(run.stepsLog) ? run.stepsLog.filter(function(s){ return s && s.detail; }) : [];
    var hasReason = Boolean(run.hasReasoning);
    var cached = reasoningCache[id];
    var reasonBody = "";
    if (cached && cached.loading) {
      reasonBody = '<div class="dim" style="font-size:11px;padding-top:4px">' + esc(T("加载思考过程中…", "Loading reasoning...")) + '</div>';
    } else if (cached && cached.error) {
      reasonBody = '<div class="dim" style="font-size:11px;padding-top:4px">' + esc(T("加载失败：", "Load failed: ") + cached.error) + '</div>';
    } else if (cached && cached.content) {
      reasonBody = '<pre class="dim" style="white-space:pre-wrap;overflow-wrap:anywhere;margin:4px 0 0;font-size:11px;max-height:220px;overflow:auto">' + esc(cached.content) + (cached.truncated ? '\n…（已截断）' : '') + '</pre>';
    } else if (!hasReason && stepsWithDetail.length) {
      reasonBody = '<div style="margin-top:4px;display:flex;flex-direction:column;gap:3px;max-height:180px;overflow:auto">'
        + stepsWithDetail.map(function(s){ return '<div class="dim" style="font-size:11px;overflow-wrap:anywhere"><b>Step ' + esc(s.step) + (s.action ? ' · ' + esc(s.action) : '') + '：</b>' + esc(s.detail) + '</div>'; }).join('')
        + '</div>';
    } else if (hasReason) {
      reasonBody = '<div class="dim" style="font-size:11px;padding-top:4px">' + esc(T("展开时按需加载思考过程…", "Expand to load reasoning...")) + '</div>';
    }
    var reasonHtml = (hasReason || stepsWithDetail.length)
      ? '<details data-lb-role="reason" data-run-id="' + esc(id) + '" data-has-reason="' + (hasReason ? '1' : '0') + '"' + reasonOpen + '><summary class="dim" style="cursor:pointer;font-size:11px">' + esc(T("思考过程", "Reasoning")) + '</summary>' + reasonBody + '</details>'
      : '';
    var modFiles = Array.isArray(run.modifiedFiles) ? run.modifiedFiles : [];
    var creFiles = Array.isArray(run.createdFiles) ? run.createdFiles : [];
    var totalFiles = modFiles.length + creFiles.length;
    var filesHtml = totalFiles > 0
      ? '<details data-lb-role="files" data-run-id="' + esc(id) + '"' + filesOpen + '><summary class="dim" style="cursor:pointer;font-size:11px">' + esc(T("变更文件", "Changed files") + " (" + totalFiles + ")") + '</summary><div style="margin-top:4px;display:flex;flex-direction:column;gap:2px;font-size:11px;max-height:140px;overflow:auto">'
        + modFiles.map(function(f){ return '<div class="dim" style="font-family:var(--mono);overflow-wrap:anywhere">M ' + esc(f) + '</div>'; }).join('')
        + creFiles.map(function(f){ return '<div class="dim" style="font-family:var(--mono);overflow-wrap:anywhere">A ' + esc(f) + '</div>'; }).join('')
        + '</div></details>'
      : '';
    var vcHtml = verifyCache[id] ? '<div data-lb-verify-out="' + esc(id) + '" style="margin-top:6px;padding:6px 8px;border:1px dashed var(--border);border-radius:6px;font-size:11px">' + verifyCache[id] + '</div>' : '<div data-lb-verify-out="' + esc(id) + '" style="display:none"></div>';
    var durText = Number.isFinite(Number(run.durationMs)) && Number(run.durationMs) > 0 ? (Math.round(Number(run.durationMs) / 100) / 10) + "s" : "";
    var detailHtml = isOpen
      ? '<div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:6px">'
        + '<div class="dim" style="font-size:11px;overflow-wrap:anywhere"><b>' + esc(T("来源：", "Source: ")) + '</b>' + esc(srcLabel) + fallbackTag + ' · <b>ID:</b> ' + esc(id) + (durText ? ' · <b>' + esc(T("耗时：", "Duration: ")) + '</b>' + esc(durText) : '') + '</div>'
        + (fullTask ? '<div><div class="dim" style="font-size:11px;margin-bottom:2px"><b>' + esc(T("完整任务", "Full task")) + '</b></div><pre class="dim" style="white-space:pre-wrap;overflow-wrap:anywhere;margin:0;font-size:11px;max-height:180px;overflow:auto">' + esc(fullTask) + '</pre></div>' : '')
        + '<div><div class="dim" style="font-size:11px;margin-bottom:2px"><b>' + esc(T("摘要", "Summary")) + '</b></div><div class="dim" style="font-size:11.5px;overflow-wrap:anywhere;white-space:pre-wrap">' + esc(digestRaw) + '</div></div>'
        + reasonHtml + filesHtml + vcHtml
        + '</div>'
      : '';
    return '<div class="metric-box" style="padding:8px 12px;display:flex;flex-direction:column;gap:4px">'
      + '<div style="display:flex;align-items:center;gap:8px;min-width:0">'
        + statusPill(st)
        + '<b style="font-size:12.5px;flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="' + esc(titleRaw) + '">' + esc(titleText) + '</b>'
        + '<div style="display:flex;gap:4px;flex-shrink:0">'
          + '<button class="btn ghost btn-orch-wide-read" data-run-id="' + esc(id) + '" style="padding:2px 8px;font-size:11px" title="' + esc(T("宽屏独立阅读弹窗", "Wide reader modal")) + '">⛶ ' + esc(T("放大", "Wide")) + '</button>'
          + '<button class="btn ghost btn-orch-toggle-row" data-run-id="' + esc(id) + '" style="padding:2px 8px;font-size:11px">' + esc(isOpen ? T("收起", "Collapse") : T("展开", "Expand")) + '</button>'
          + '<button class="btn ghost btn-orch-verify-one" data-run-id="' + esc(id) + '" style="padding:2px 8px;font-size:11px">' + esc(T("校验引用", "Verify")) + '</button>'
        + '</div>'
      + '</div>'
      + '<div class="dim" style="display:flex;align-items:center;gap:8px;font-size:11px;min-width:0;white-space:nowrap;overflow:hidden">'
        + (run.model ? '<span style="font-family:var(--mono);flex-shrink:0">' + esc(run.model) + '</span><span>·</span>' : '')
        + '<span style="flex-shrink:0">' + T("步数", "Steps") + ' ' + p.steps + '/' + p.max + '</span>'
        + '<span>·</span><span style="flex-shrink:0">' + fmtShortTok(p.tokens) + ' tok</span>'
        + renderContextMeter(run)
        + '<div style="width:90px;height:5px;border-radius:99px;background:var(--border);overflow:hidden;flex-shrink:0"><div style="height:100%;width:' + pct + '%;background:var(--accent,#818cf8)"></div></div>'
        + '<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;overflow-wrap:anywhere" title="' + esc(digestOneLine) + '">' + esc(digestOneLine) + '</span>'
        + '<span style="font-family:var(--mono);opacity:.7;flex-shrink:0">#' + esc(shortId) + '</span>'
      + '</div>'
      + detailHtml
      + '</div>';
  }
  function renderLiveBoardList(){
    var box = $id("orch-live-board-cards"); if (!box) return;
    if (!lastRuns.length) {
      box.innerHTML = '<div class="dim">' + esc(T("暂无并发或近期运行记录", "No active or recent runs")) + "</div>";
      return;
    }
    var counts = { all: lastRuns.length, running: 0, failed: 0, completed: 0 };
    lastRuns.forEach(function(r){ counts[statusBucket(r.status || r.state)]++; });
    var filtered = boardFilter === "all" ? lastRuns : lastRuns.filter(function(r){ return statusBucket(r.status || r.state) === boardFilter; });
    var limit = boardShowAll ? filtered.length : 6;
    var visible = filtered.slice(0, limit);
    var filterBar = '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:2px">'
      + '<div style="display:flex;gap:4px;flex-wrap:wrap">'
      + [['all', T("全部", "All")], ['running', T("运行中", "Running")], ['failed', T("失败", "Failed")], ['completed', T("已完成", "Done")]].map(function(it){
          var act = boardFilter === it[0] ? ' active' : '';
          return '<button class="btn ghost btn-lb-filter' + act + '" data-lb-filter="' + it[0] + '" style="padding:2px 8px;font-size:11px">' + esc(it[1] + ' (' + counts[it[0]] + ')') + '</button>';
        }).join('')
      + '</div>'
      + (filtered.length > 6 ? '<button class="btn ghost btn-lb-showall" style="padding:2px 8px;font-size:11px">' + esc(boardShowAll ? T("仅看最近 6 条", "Show latest 6") : T("查看全部 (" + filtered.length + ")", "View all (" + filtered.length + ")")) + '</button>' : '')
      + '</div>';
    box.innerHTML = filterBar + (visible.length ? visible.map(renderCard).join("") : '<div class="dim" style="padding:8px 0">' + esc(T("当前筛选下无任务", "No runs match filter")) + '</div>');
    bindBoardDetails(box);
  }
  function bindBoardDetails(box){
    if (!box) return;
    box.querySelectorAll(".btn-lb-filter").forEach(function(b){
      b.addEventListener("click", function(){ boardFilter = b.getAttribute("data-lb-filter") || "all"; renderLiveBoardList(); });
    });
    box.querySelectorAll(".btn-lb-showall").forEach(function(b){
      b.addEventListener("click", function(){ boardShowAll = !boardShowAll; renderLiveBoardList(); });
    });
    box.querySelectorAll(".btn-orch-toggle-row").forEach(function(b){
      b.addEventListener("click", function(){
        var rid = b.getAttribute("data-run-id") || "";
        if (!rid) return;
        if (openDetails[rid + ":row"]) delete openDetails[rid + ":row"];
        else openDetails[rid + ":row"] = true;
        renderLiveBoardList();
      });
    });
    box.querySelectorAll("details[data-lb-role]").forEach(function(el){
      el.addEventListener("toggle", function(){
        var rid = el.getAttribute("data-run-id") || "";
        var role = el.getAttribute("data-lb-role") || "";
        if (!rid || !role) return;
        if (el.open) openDetails[rid + ":" + role] = true;
        else delete openDetails[rid + ":" + role];
        if (role === "reason" && el.open && el.getAttribute("data-has-reason") === "1" && !reasoningCache[rid]) {
          reasoningCache[rid] = { loading: true };
          var bodyEl = el.querySelector("div, pre");
          if (bodyEl) bodyEl.textContent = T("加载思考过程中…", "Loading reasoning...");
          jf("/api/orch/run-reasoning?runId=" + encodeURIComponent(rid)).then(function(res){
            reasoningCache[rid] = { content: res.reasoningContent || "", truncated: Boolean(res.reasoningTruncated) };
            renderLiveBoardList();
          }).catch(function(err){
            reasoningCache[rid] = { error: err.message || String(err) };
            renderLiveBoardList();
          });
        }
      });
    });
  }
  function fillVerifyRuns(list){
    var sel = $id("orch-verify-run-select"); if (!sel) return;
    var cur = sel.value;
    var opts = ['<option value="">' + esc(T("最近一次运行", "Latest run")) + "</option>"];
    list.forEach(function(r){ var id = r.runId || r.id || ""; if (!id) return; var label = String(r.task || r.title || r.summary || id).slice(0, 42); opts.push('<option value="' + esc(id) + '">' + esc(label + " · " + (r.status || "unknown")) + "</option>"); });
    sel.innerHTML = opts.join("");
    if (cur) sel.value = cur;
  }
  function loadLiveBoard(){
    var box = $id("orch-live-board-cards"); if (!box) return;
    return jf("/api/orch/live-board").then(function(d){
      var active = Array.isArray(d.activeRuns) ? d.activeRuns : [];
      var recent = Array.isArray(d.recentRuns) ? d.recentRuns : [];
      var seen = {}; var list = [];
      active.concat(recent).forEach(function(r){ if (!r) return; var k = r.runId || r.id || ""; if (k && seen[k]) return; if (k) seen[k] = 1; list.push(r); });
      lastRuns = list; fillVerifyRuns(list);
      if (window.HaGemiSwimlane) {
        try { window.HaGemiSwimlane.render($id("orch-swimlane-box"), list); } catch (e) {}
      }
      renderLiveBoardList();
      var meta = $id("orch-live-board-meta"); if (meta) meta.textContent = T("并发 ", "Active ") + active.length + T(" · 近期 ", " · Recent ") + recent.length + (d.budgetGuard ? " · GUARD" : "");
      var up = $id("orch-live-board-updated"); if (up) up.textContent = T("刷新于 ", "Updated ") + new Date().toLocaleTimeString();
    }).catch(function(e){ box.innerHTML = '<div class="dim">' + esc(T("实时看板加载失败：", "Live board load failed: ") + e.message) + "</div>"; });
  }
  function setVal(id, v){ var el = $id(id); if (el && document.activeElement !== el) el.value = (v == null ? "" : v); }
  function loadBudgetCfg(){
    return jf("/api/orch/state").catch(function(){ return {}; }).then(function(d){
      var w = d.worker || (d.config && d.config.worker) || (d.settings && d.settings.worker) || (d.data && d.data.worker) || {};
      setVal("orch-budget-hour-tokens", w.budgetMaxTokensPerHour);
      setVal("orch-budget-fail-cap", w.budgetMaxConsecutiveFailures ?? w.budgetFailCap);
    });
  }
  function saveBudget(){
    var hourEl = $id("orch-budget-hour-tokens"), capEl = $id("orch-budget-fail-cap"), st = $id("orch-budget-status");
    var hour = Number((hourEl && hourEl.value) || 0) || 0;
    var cap = Number((capEl && capEl.value) || 0) || 0;
    return jf("/api/orch/state").catch(function(){ return {}; }).then(function(g){
      var cur = (g && (g.config || g.settings)) || g || {};
      var worker = Object.assign({}, cur.worker || {}, { budgetMaxTokensPerHour: hour, budgetMaxConsecutiveFailures: cap });
      return jf("/api/orch/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ worker: worker })
      });
    }).then(function(){
      if (st) st.textContent = T("预算已保存", "Budget saved");
    }).catch(function(e){
      if (st) st.textContent = T("保存失败：", "Save failed: ") + e.message;
    });
  }
  function resetBudget(){
    var st = $id("orch-budget-status");
    return jf("/api/orch/budget/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).then(function(d){ if (st) st.textContent = T("预算熔断已重置", "Budget breaker reset") + (d && d.fallback ? " (" + T("回退熔断器", "fallback breaker") + ")" : ""); loadLiveBoard(); }).catch(function(e){ if (st) st.textContent = T("重置失败：", "Reset failed: ") + e.message; });
  }
  function verifyCitations(runId, inlineMode){
    var out = $id("orch-verify-out");
    var sel = $id("orch-verify-run-select");
    var rid = runId || (sel && sel.value) || "";
    if (!rid) {
      if (typeof toast === "function") toast(T("请先选择一条运行记录", "Select a run first"), "err");
      if (out) out.textContent = T("请先选择一条运行记录", "Select a run first");
      return;
    }
    if (inlineMode) {
      openDetails[rid + ":row"] = true;
      verifyCache[rid] = '<span class="dim">' + esc(T("正在校验引用…", "Verifying citations...")) + '</span>';
      renderLiveBoardList();
    }
    if (out) out.textContent = T("正在校验引用…", "Verifying citations...");
    return jf("/api/orch/verify-citations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runId: rid }) }).then(function(d){
      var res = d && d.result && typeof d.result === "object" ? d.result : (d || {});
      var invalid = Array.isArray(res.invalidCitations) ? res.invalidCitations : (Array.isArray(d.results) ? d.results : Array.isArray(d.citations) ? d.citations : []);
      var warnings = Array.isArray(res.warnings) ? res.warnings : [];
      var total = Number.isFinite(res.totalChecked) ? res.totalChecked : invalid.length;
      var valid = Number.isFinite(res.validCount) ? res.validCount : 0;
      var summary = res.error
        ? T("校验失败：", "Verification error: ") + res.error
        : T("引用校验完成：共 " + total + " 条，有效 " + valid + " 条，无效 " + invalid.length + " 条", "Checked " + total + " citations: " + valid + " valid, " + invalid.length + " invalid");
      var html = '<div style="margin-bottom:4px"><b>' + esc(summary) + '</b></div>';
      if (invalid.length) {
        html += invalid.map(function(it){
          var ref = it.raw || it.file || it.citation || "";
          var note = it.reason || it.detail || it.message || "";
          return '<div style="padding:3px 0;border-bottom:1px dashed var(--border)"><span class="tag warn">invalid</span> ' + esc(ref) + ' <span class="dim">' + esc(note) + '</span></div>';
        }).join('');
      }
      if (warnings.length) {
        html += warnings.map(function(w){
          return '<div class="dim" style="padding:2px 0">⚠ ' + esc(w) + '</div>';
        }).join('');
      }
      if (out) out.innerHTML = html;
      if (inlineMode) { verifyCache[rid] = html; renderLiveBoardList(); }
      if (typeof toast === "function") toast(summary, invalid.length ? "err" : "ok");
    }).catch(function(e){
      var errHtml = '<span class="tag warn">error</span> ' + esc(T("引用校验失败：", "Citation verification failed: ") + e.message);
      if (out) out.textContent = T("引用校验失败：", "Citation verification failed: ") + e.message;
      if (inlineMode) { verifyCache[rid] = errHtml; renderLiveBoardList(); }
      if (typeof toast === "function") toast(T("引用校验失败：", "Citation verification failed: ") + e.message, "err");
    });
  }
  function init(){
    var rb = $id("btn-orch-live-board-refresh");
    if (rb) rb.addEventListener("click", function(e){
      if (e) { e.preventDefault(); e.stopPropagation(); }
      loadLiveBoard();
    });
    var hEl = $id("orch-budget-hour-tokens"); if (hEl) hEl.addEventListener("change", saveBudget);
    var cEl = $id("orch-budget-fail-cap"); if (cEl) cEl.addEventListener("change", saveBudget);
    var br = $id("btn-orch-budget-reset"); if (br) br.addEventListener("click", resetBudget);
    var pb = $id("btn-export-weekly-poster");
    if (pb) pb.addEventListener("click", function(e){
      if (e) { e.preventDefault(); }
      if (window.HaGemiPoster && typeof window.HaGemiPoster.exportWeeklyPng === "function") window.HaGemiPoster.exportWeeklyPng();
    });
    var bv = $id("btn-orch-verify-citations"); if (bv) bv.addEventListener("click", function(){ verifyCitations(""); });
    var cards = $id("orch-live-board-cards"); if (cards) cards.addEventListener("click", function(ev){
      var wb = ev.target && ev.target.closest ? ev.target.closest(".btn-orch-wide-read") : null;
      if (wb) { openWideReader(wb.getAttribute("data-run-id") || ""); return; }
      var b = ev.target && ev.target.closest ? ev.target.closest(".btn-orch-verify-one") : null;
      if (b) verifyCitations(b.getAttribute("data-run-id") || "", true);
    });
    var panel = $id("orch-live-board-panel");
    if (panel) panel.addEventListener("toggle", function(){ if (panel.open) loadLiveBoard(); });
    try {
      window.HagemiApp?.on?.("lang:changed", function(){
        if (lastRuns.length && window.HaGemiSwimlane) {
          try { window.HaGemiSwimlane.render($id("orch-swimlane-box"), lastRuns); } catch (e) {}
        }
        var persp = $id("persp-cockpit");
        if (!persp || persp.classList.contains("active")) loadLiveBoard();
      });
    } catch (e) {}
    loadBudgetCfg(); loadLiveBoard();
    try { setInterval(function(){
      if (document.hidden || wideReaderOpen) return;
      var p = $id("orch-live-board-panel");
      if (!p || !p.open) return;
      var persp = $id("persp-cockpit");
      if (persp && !persp.classList.contains("active")) return;
      loadLiveBoard();
    }, 15000); } catch (e) {}
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();

try {
  window.HagemiApp?.on?.('lang:changed', () => {
    try { if (typeof refreshModelsHub === 'function') refreshModelsHub(); } catch {}
  });
} catch {}
