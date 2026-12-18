// Extracted from stitu_console.html (Wave 3): Auto-Continue Guard, 20 Tools, Rules & Command Palette

/* ===== 断点续跑保障控制（含 6 项统计、子标签、单会话模式、自动确认项目白名单、完整设置与压缩续跑日志） ===== */
let AC_RAC_CUR = false;
let AC_STATE_CACHE = null;

async function acPostJson(url, payload) {
  const r = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {}),
  });
  let j = {};
  try { j = await r.json(); } catch { /* non-json */ }
  if (!r.ok || (j && j.ok === false)) throw new Error((j && j.error) || ('HTTP ' + r.status));
  return j;
}

function renderAcResponderStatus(st) {
  const el = $('#ac-responder-status');
  if (!el) return;
  const sup = (st && (st.responder || st.supervisor)) || {};
  const resp = sup.responder || (st && st.responder && st.responder.responder) || null;
  const connected = !!sup.connected;
  const ok = !!sup.lastOk && !!resp && resp.ok === true;
  const ver = resp && resp.v ? resp.v : '';
  const approved = resp && resp.stats ? Number(resp.stats.approved) || 0 : 0;
  if (ok) {
    el.className = 'tag ok';
    el.textContent = '自动确认引擎: 在线' + (ver ? ' (' + ver + ')' : '') + ' · 已自动放行 ' + approved + ' 次';
  } else if (connected) {
    el.className = 'tag warn';
    el.textContent = '自动确认引擎: 已连 CDP，等待页面响应器就绪' + (sup.lastError ? '（' + sup.lastError + '）' : '');
  } else {
    el.className = 'tag err';
    el.textContent = '自动确认引擎: 离线' + (sup.lastError ? '（' + sup.lastError + '）' : '（CDP 未连接）');
  }
  if (sup.lastSyncAt) el.title = '最近同步: ' + new Date(sup.lastSyncAt).toLocaleTimeString();
}

function renderAcSessions(sessions) {
  const q = ($('#ac-sess-search')?.value || '').trim().toLowerCase();
  const isEn = typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en';
  const list = (sessions || []).filter(s => {
    if (!q) return true;
    const hay = [s.title, s.preview, s.projectName, s.id, s.conversationId].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(q);
  }).slice(0, 30);
  const box = $('#ac-session-list');
  if (!box) return;
  box.innerHTML = list.length
    ? list.map(s => {
        const sid = s.id || s.conversationId || '';
        const mode = s.mode || 'default';
        const label = s.title || s.preview || s.projectName || (sid ? sid.slice(0, 8) : (isEn ? 'Session' : '会话'));
        const metaParts = [];
        if (s.projectName && s.projectName !== label) metaParts.push(s.projectName);
        if (sid && !String(label).includes(sid.slice(0, 8))) metaParts.push(sid.slice(0, 8));
        metaParts.push(isEn ? `Resume ${s.count || 0} · Loop ${s.loopCount || 0}` : `续跑 ${s.count || 0} 次 · 循环 ${s.loopCount || 0} 次`);
        return `<div style="padding:8px 10px;border-bottom:1px solid var(--border);font-size:12px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <div style="min-width:0;flex:1">
            <b>${esc(label)}</b>
            <div class="dim">${esc(metaParts.join(' · '))}</div>
          </div>
          <div style="display:flex;gap:5px;align-items:center">
            <select class="inp" style="width:auto;padding:2px 6px;font-size:11px" data-sess-mode="${esc(sid)}">
              <option value="default" ${mode === 'default' ? 'selected' : ''}>${isEn ? 'Follow Default' : '跟随默认'}</option>
              <option value="off" ${mode === 'off' ? 'selected' : ''}>${isEn ? 'Off' : '关闭'}</option>
              <option value="loop" ${mode === 'loop' ? 'selected' : ''}>${isEn ? 'Auto Loop' : '自主循环'}</option>
            </select>
            <button class="btn ghost" style="padding:2px 7px;font-size:11px" data-sess-reset="${esc(sid)}" title="${isEn ? 'Reset retry and loop counters for this session' : '将此会话的续跑重试与循环计数清零'}">${isEn ? 'Reset' : '清零'}</button>
          </div>
        </div>`;
      }).join('')
    : '<div class="muted">暂无匹配会话</div>';

  $$('[data-sess-mode]').forEach(sel => sel.addEventListener('change', async () => {
    try {
      const r = await fetch('/api/autocontinue/mode', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: sel.dataset.sessMode, mode: sel.value }),
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      toast(`已切换会话模式为 ${sel.value}`, 'ok');
      await loadAutocontinue();
    } catch (e) {
      toast('切换会话模式失败：' + (e?.message || e), 'err');
    }
  }));
  $$('[data-sess-reset]').forEach(btn => btn.addEventListener('click', async () => {
    try {
      const r = await fetch('/api/autocontinue/session/reset', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId: btn.dataset.sessReset }),
      });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      toast('已清零会话续跑计数', 'ok');
      await loadAutocontinue();
    } catch (e) {
      toast('清零会话续跑计数失败：' + (e?.message || e), 'err');
    }
  }));
}

async function loadAcProjectsWhitelist() {
  const box = $('#ac-projects-list');
  if (!box) return;
  box.innerHTML = '<div class="dim">正在读取项目列表…</div>';
  try {
    const r = await fetch('/api/autocontinue/projects').then(x => x.json());
    const projs = r.projects || r || [];
    const cfg = AC_STATE_CACHE?.config || {};
    const allowProjs = new Set(cfg.autoConfirmProjects || []);
    const allowSess = new Set(cfg.autoConfirmSessions || []);
    if (!Array.isArray(projs) || !projs.length) {
      box.innerHTML = '<div class="muted">暂无可配置项目</div>';
      return;
    }
    box.innerHTML = projs.slice(0, 30).map(p => {
      const pid = p.id || p.projectId || p.name || '';
      const chk = allowProjs.has(pid) ? 'checked' : '';
      return `<div style="border-bottom:1px solid var(--border);padding:6px 4px;font-size:12px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
            <input type="checkbox" data-acproj="${esc(pid)}" ${chk}>
            <b>${esc(p.name || pid)}</b>
          </label>
          <button class="btn ghost" style="padding:2px 8px;font-size:11px" data-acproj-exp="${esc(pid)}">展开会话</button>
        </div>
        <div id="acproj-sess-${esc(pid).replace(/[^a-zA-Z0-9_-]/g, '_')}" style="padding-left:18px;margin-top:4px"></div>
      </div>`;
    }).join('');
    box.querySelectorAll('[data-acproj]').forEach(cb => cb.addEventListener('change', async () => {
      const next = [...box.querySelectorAll('[data-acproj]:checked')].map(x => x.dataset.acproj);
      try {
        await acPostJson('/api/autocontinue/config', { autoConfirmProjects: next });
        toast('已更新项目自动放行白名单', 'ok');
        await loadAutocontinue();
      } catch (err) {
        cb.checked = !cb.checked;
        toast('更新项目白名单失败：' + (err?.message || err), 'err');
      }
    }));
    box.querySelectorAll('[data-acproj-exp]').forEach(btn => btn.addEventListener('click', async () => {
      const pid = btn.dataset.acprojExp;
      const target = box.querySelector('#acproj-sess-' + pid.replace(/[^a-zA-Z0-9_-]/g, '_'));
      if (!target) return;
      if (target.dataset.loaded) { target.hidden = !target.hidden; return; }
      target.innerHTML = '<span class="dim">加载会话中…</span>';
      const sr = await fetch('/api/autocontinue/sessions?limit=500&projectId=' + encodeURIComponent(pid)).then(x => x.json()).catch(() => ({}));
      const list = sr.sessions || sr || [];
      target.dataset.loaded = '1';
      target.innerHTML = Array.isArray(list) && list.length
        ? list.slice(0, 30).map(s => {
            const sid = s.id || s.conversationId || '';
            return `<label style="display:block;font-size:11px;margin:2px 0"><input type="checkbox" data-acsess="${esc(sid)}" ${allowSess.has(sid) ? 'checked' : ''}> ${esc(s.title || sid)}</label>`;
          }).join('')
        : '<span class="dim">该项目下暂无会话</span>';
      target.querySelectorAll('[data-acsess]').forEach(scb => scb.addEventListener('change', async () => {
        // 基于缓存增量更新，避免覆盖未展开项目的已勾选会话
        const cur = new Set(AC_STATE_CACHE?.config?.autoConfirmSessions || []);
        if (scb.checked) cur.add(scb.dataset.acsess); else cur.delete(scb.dataset.acsess);
        const next = [...cur];
        try {
          await acPostJson('/api/autocontinue/config', { autoConfirmSessions: next });
          if (AC_STATE_CACHE?.config) AC_STATE_CACHE.config.autoConfirmSessions = next;
          toast('已更新会话自动放行白名单', 'ok');
          await loadAutocontinue();
        } catch (err) {
          scb.checked = !scb.checked;
          toast('更新会话白名单失败：' + (err?.message || err), 'err');
        }
      }));
    }));
  } catch (e) {
    box.innerHTML = `<div class="dim">加载失败: ${esc(e.message)}</div>`;
  }
}

async function loadAutocontinue() {
  let st;
  try {
    st = await API.acState();
  } catch (e) {
    const msg = e?.message || String(e || '未知错误');
    AC_STATE_CACHE = null;
    const acEnabledEl = $('#ac-enabled');
    if (acEnabledEl) {
      acEnabledEl.className = 'tag err';
      acEnabledEl.textContent = '引擎离线';
    }
    const acToggleBtn = $('#btn-ac-toggle');
    if (acToggleBtn) {
      acToggleBtn.className = 'btn err';
      acToggleBtn.textContent = '续跑保障: 离线';
      acToggleBtn.setAttribute('aria-pressed', 'false');
    }
    const acRacEl = $('#ac-rac');
    if (acRacEl) {
      acRacEl.className = 'tag';
      acRacEl.textContent = '压缩后续跑: —';
    }
    const acRacBtn = $('#btn-ac-rac-toggle');
    if (acRacBtn) {
      acRacBtn.className = 'btn ghost';
      acRacBtn.textContent = '压缩后续跑: —';
      acRacBtn.setAttribute('aria-pressed', 'false');
    }
    if ($('#ac-stats')) $('#ac-stats').textContent = '// 引擎离线：' + msg;
    const respEl = $('#ac-responder-status');
    if (respEl) { respEl.className = 'tag err'; respEl.textContent = '自动确认引擎: 离线（控制台不可达）'; }
    const sessList = $('#ac-session-list');
    if (sessList) sessList.innerHTML = `<div class="muted">引擎离线：${esc(msg)}</div>`;
    const logPre = $('#ac-log-pre');
    if (logPre) logPre.textContent = '// 引擎离线：' + msg;
    return;
  }

  AC_STATE_CACHE = st || {};
  const cfg = st?.config || {};
  const stats = st?.stats || {};
  const en = cfg.enabled !== false;
  const rac = st?.resumeAfterCompact || {};
  const racCfg = rac.config || {};
  AC_RAC_CUR = !!racCfg.enabled;

  const acEnabledEl = $('#ac-enabled');
  if (acEnabledEl) {
    acEnabledEl.className = 'tag ' + (en ? 'ok' : 'warn');
    acEnabledEl.textContent = en ? '续跑保障: 开启' : '续跑保障: 暂停';
  }
  const acToggleBtn = $('#btn-ac-toggle');
  if (acToggleBtn) {
    acToggleBtn.className = 'btn ' + (en ? 'ok' : 'warn');
    acToggleBtn.textContent = (en ? '● ' : '○ ') + (en ? '续跑保障: 开启' : '续跑保障: 暂停');
    acToggleBtn.setAttribute('aria-pressed', en ? 'true' : 'false');
  }

  const n = v => Number(v) || 0;
  const todayCount = Number.isFinite(Number(stats.todayCount))
    ? Number(stats.todayCount)
    : (n(stats.errorRetries) + n(stats.maxTokenRetries) + n(stats.loopTurns) + n(stats.givenUp)) || n(stats.total);
  const acTodayEl = $('#ac-today');
  if (acTodayEl) {
    acTodayEl.textContent = '今日续跑: ' + todayCount;
    if (stats.day) acTodayEl.title = '今日自动续跑触发总次数 · 数据日期: ' + stats.day;
  }
  const acRacEl = $('#ac-rac');
  if (acRacEl) {
    acRacEl.className = 'tag ' + (AC_RAC_CUR ? 'ok' : 'warn');
    acRacEl.textContent = '压缩后续跑: ' + (AC_RAC_CUR ? '开' : '关');
  }
  const acRacBtn = $('#btn-ac-rac-toggle');
  if (acRacBtn) {
    acRacBtn.className = 'btn ' + (AC_RAC_CUR ? 'ok' : 'warn');
    acRacBtn.textContent = (AC_RAC_CUR ? '● ' : '○ ') + '压缩后续跑: ' + (AC_RAC_CUR ? '开' : '关');
    acRacBtn.setAttribute('aria-pressed', AC_RAC_CUR ? 'true' : 'false');
  }

  $$('[data-acstat]').forEach(el => {
    const k = el.dataset.acstat;
    el.textContent = stats[k] ?? 0;
  });
  const wlEl = $('#ac-whitelist-text');
  if (wlEl && document.activeElement !== wlEl && cfg.autoConfirmTools !== undefined) {
    wlEl.value = Array.isArray(cfg.autoConfirmTools) ? cfg.autoConfirmTools.join('\n') : String(cfg.autoConfirmTools || '');
  }
  const confEn = $('#ac-conf-enabled');
  if (confEn) confEn.checked = !!cfg.autoConfirm;
  $$('input[name="ac-conf-mode"]').forEach(r => { r.checked = (cfg.autoConfirmMode || 'selected') === r.value; });
  renderAcResponderStatus(st);
  $$('[data-ack]').forEach(inp => {
    const k = inp.dataset.ack;
    if (document.activeElement === inp) return;
    if (inp.type === 'checkbox') inp.checked = !!cfg[k];
    else if (cfg[k] !== undefined) inp.value = cfg[k];
  });
  if (!window._acRacDirty) {
    if ($('#ac-rac-dryrun')) $('#ac-rac-dryrun').checked = !!racCfg.dryRun;
    if ($('#ac-rac-mode') && racCfg.mode) $('#ac-rac-mode').value = racCfg.mode;
    if ($('#ac-rac-scope') && racCfg.scope) $('#ac-rac-scope').value = racCfg.scope;
  }

  try {
    const logPre = $('#ac-log-pre');
    if (logPre) {
      const racSummary = JSON.stringify({
        status: rac.status || (AC_RAC_CUR ? 'active' : 'idle'),
        config: racCfg,
        recentRecords: (rac.records || []).slice(0, 8),
      }, null, 2);
      let logLines = [];
      if (Array.isArray(st.log)) {
        // /api/state 返回的 log 已是新→旧顺序
        logLines = st.log.slice(0, 20).map(x => String(x ?? ''));
      } else if (Array.isArray(st.logs)) {
        logLines = st.logs.slice(-20).map(x => String(x ?? ''));
      } else if (typeof st.log === 'string' && st.log) {
        logLines = st.log.split(/\r?\n/).slice(-20);
      } else if (typeof st.logs === 'string' && st.logs) {
        logLines = st.logs.split(/\r?\n/).slice(-20);
      }
      const logText = logLines.length
        ? '\n\n--- Engine Logs (newest first) ---\n' + logLines.join('\n')
        : '';
      logPre.textContent = racSummary + logText;
    }
  } catch (logErr) {
    const logPre = $('#ac-log-pre');
    if (logPre) logPre.textContent = '// 日志渲染失败: ' + (logErr?.message || logErr);
  }

  if ($('#ac-stats')) $('#ac-stats').textContent = JSON.stringify({ stats, config: cfg }, null, 2);
  try {
    renderAcSessions(Array.isArray(st.sessions) ? st.sessions : []);
  } catch (sessErr) {
    const sessList = $('#ac-session-list');
    if (sessList) sessList.innerHTML = `<div class="tag err">会话列表渲染失败: ${esc(sessErr?.message || sessErr)}</div>`;
  }
}
window.loadAutocontinue = loadAutocontinue;
window.renderAcSessions = renderAcSessions;

$$('#ac-subtabs .ac-subtab').forEach(btn => btn.addEventListener('click', () => {
  const target = btn.dataset.acpane;
  $$('#ac-subtabs .ac-subtab').forEach(b => b.classList.toggle('primary', b === btn));
  $$('#persp-guard .ac-pane').forEach(p => { p.hidden = p.id !== 'ac-pane-' + target; });
  if (target === 'confirm' && !$('#ac-projects-list')?.innerHTML.trim()) loadAcProjectsWhitelist();
}));
$('#ac-sess-search')?.addEventListener('input', () => {
  if (AC_STATE_CACHE?.sessions) renderAcSessions(AC_STATE_CACHE.sessions);
});
$('#ac-conf-enabled')?.addEventListener('change', async (e) => {
  const desired = !!e.target.checked;
  try {
    await acPostJson('/api/autocontinue/config', { autoConfirm: desired });
    toast(desired ? '已开启自动确认' : '已关闭自动确认', 'ok');
    await loadAutocontinue();
  } catch (err) {
    e.target.checked = !desired;
    toast('切换自动确认失败：' + (err?.message || err), 'err');
  }
});
$$('input[name="ac-conf-mode"]').forEach(r => r.addEventListener('change', async () => {
  if (!r.checked) return;
  try {
    await acPostJson('/api/autocontinue/config', { autoConfirmMode: r.value });
    toast(`自动确认模式已设为 ${r.value}`, 'ok');
    await loadAutocontinue();
  } catch (err) {
    toast('切换自动确认模式失败：' + (err?.message || err), 'err');
    await loadAutocontinue();
  }
}));
$('#btn-ac-load-projects')?.addEventListener('click', loadAcProjectsWhitelist);
$('#btn-ac-save-cfg')?.addEventListener('click', async () => {
  const patch = {};
  $$('[data-ack]').forEach(inp => {
    const k = inp.dataset.ack;
    if (inp.type === 'checkbox') patch[k] = inp.checked;
    else if (inp.type === 'number') patch[k] = Number(inp.value);
    else patch[k] = inp.value;
  });
  try {
    await acPostJson('/api/autocontinue/config', patch);
    toast('已保存 Auto-Continue 设置', 'ok');
    await loadAutocontinue();
  } catch (err) {
    toast('保存设置失败：' + (err?.message || err), 'err');
  }
});
$('#btn-ac-reset-cfg')?.addEventListener('click', async () => {
  if (!confirm('确认将 Auto-Continue 所有设置恢复默认？')) return;
  try {
    await acPostJson('/api/autocontinue/config/reset', {});
    toast('已恢复默认设置', 'ok');
    await loadAutocontinue();
  } catch (err) {
    toast('恢复默认设置失败：' + (err?.message || err), 'err');
  }
});
['#ac-rac-dryrun', '#ac-rac-mode', '#ac-rac-scope'].forEach((sel) => {
  $(sel)?.addEventListener('change', () => { window._acRacDirty = true; });
});
$('#btn-ac-rac-save')?.addEventListener('click', async () => {
  const mode = $('#ac-rac-mode')?.value || 'notify';
  const dryRun = !!$('#ac-rac-dryrun')?.checked;
  const scope = $('#ac-rac-scope')?.value || 'loop-only';
  if (mode === 'inject-foreground' && !dryRun && !confirm('前台注入模式会在压缩后自动发送续跑指令，确认启用？')) return;
  const nextEnabled = (mode === 'inject-foreground' && !dryRun) ? true : AC_RAC_CUR;
  try {
    const r = await fetch('/api/autocontinue/resume-after-compact', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: nextEnabled, dryRun, mode, scope }),
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    window._acRacDirty = false;
    toast(nextEnabled ? '已保存并启用压缩后续跑策略' : '已保存压缩后续跑策略（当前总开关为关）');
    await loadAutocontinue();
  } catch (e) {
    toast('保存压缩后续跑策略失败：' + (e.message || e), 'err');
  }
});
$('#btn-ac-save-whitelist')?.addEventListener('click', async () => {
  const txt = $('#ac-whitelist-text')?.value || '';
  const toolsArr = txt.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const confEn = $('#ac-conf-enabled') ? !!$('#ac-conf-enabled').checked : undefined;
  const confMode = document.querySelector('input[name="ac-conf-mode"]:checked')?.value;
  try {
    await acPostJson('/api/autocontinue/config', {
      autoConfirmTools: toolsArr,
      ...(confEn !== undefined ? { autoConfirm: confEn } : {}),
      ...(confMode ? { autoConfirmMode: confMode } : {}),
    });
    toast('已保存自动放行工具白名单', 'ok');
    await loadAutocontinue();
  } catch (err) {
    toast('保存放行白名单失败：' + (err?.message || err), 'err');
  }
});
$('#btn-ac-reset-stats')?.addEventListener('click', async () => {
  try {
    await acPostJson('/api/autocontinue/stats/reset', {});
    toast('已清零续跑统计', 'ok');
    await loadAutocontinue();
  } catch (err) {
    toast('清零续跑统计失败：' + (err?.message || err), 'err');
  }
});
$('#btn-ac-refresh').addEventListener('click', loadAutocontinue);
$('#btn-ac-toggle').addEventListener('click', async () => {
  const btn = $('#btn-ac-toggle');
  if (btn) btn.disabled = true;
  try {
    const res = await API.acToggle();
    if (res && res.ok === false) throw new Error(res.error || '切换失败');
    const next = res?.state?.config?.enabled;
    const nowEn = typeof next === 'boolean' ? next : !(AC_STATE_CACHE?.config?.enabled !== false);
    toast(nowEn ? '续跑保障已开启' : '续跑保障已暂停', nowEn ? 'ok' : 'warn');
    await loadAutocontinue();
    if (typeof refreshHealth === 'function') await refreshHealth();
  } catch (e) {
    toast('切换续跑保障失败：' + (e?.message || e), 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
});
$('#btn-ac-rac-toggle').addEventListener('click', async () => {
  const btn = $('#btn-ac-rac-toggle');
  if (btn) btn.disabled = true;
  try {
    const res = await API.acRacToggle(!AC_RAC_CUR);
    if (res && res.ok === false) throw new Error(res.error || '切换失败');
    const next = res?.resumeAfterCompact?.config?.enabled ?? res?.state?.resumeAfterCompact?.config?.enabled;
    const nowEn = typeof next === 'boolean' ? next : !AC_RAC_CUR;
    toast(nowEn ? '压缩后续跑已开启' : '压缩后续跑已关闭', nowEn ? 'ok' : 'warn');
    await loadAutocontinue();
  } catch (e) {
    toast('切换压缩后续跑失败：' + (e?.message || e), 'err');
  } finally {
    if (btn) btn.disabled = false;
  }
});

/* ===== 底层 20 项原子能力直通台 ===== */
let TOOLS = [];
async function loadTools() {
  try {
    const { tools, count } = await API.tools();
    TOOLS = tools || [];
    const total = count ?? TOOLS.length;
    $('#tool-count').textContent = total + ' 项能力';
    $('#cockpit-tools-badge').textContent = total + ' 项能力就绪';
    const byDom = {};
    TOOLS.forEach(t => {
      const dom = domainLabel(t.source);
      (byDom[dom] = byDom[dom] || []).push(t);
    });
    $('#tool-select').innerHTML = Object.entries(byDom).map(([dom, list]) =>
      `<optgroup label="${esc(dom)}">${list.map(t => `<option value="${esc(t.name)}">${esc(t.name)}</option>`).join('')}</optgroup>`
    ).join('');
    renderToolArgs();
  } catch (e) {
    toast('能力列表加载失败: ' + e.message, 'err');
  }
}

function renderToolArgs() {
  const t = TOOLS.find(x => x.name === $('#tool-select').value);
  if (!t) return;
  $('#tool-desc').textContent = `${t.description || ''} [${domainLabel(t.source)} · ${t.transport}]`;
  const props = t.inputSchema?.properties || {};
  const keys = Object.keys(props);
  if (!keys.length) {
    $('#args-form').innerHTML = '<div class="dim" style="grid-column:1/-1">此能力无需额外参数，直接执行即可。</div>';
    return;
  }
  $('#args-form').innerHTML = keys.map(k => {
    const p = props[k] || {};
    return `<div><label class="lbl">${esc(k)} <span class="dim">(${esc(p.type || 'string')})</span></label><input type="text" data-targ="${esc(k)}" data-ttype="${esc(p.type || 'string')}" placeholder="${esc(p.description || '')}" /></div>`;
  }).join('');
}

$('#raw-toggle').addEventListener('change', e => { $('#raw-wrap').style.display = e.target.checked ? 'block' : 'none'; });
$('#tool-select').addEventListener('change', renderToolArgs);
$('#btn-run').addEventListener('click', async () => {
  const name = $('#tool-select').value;
  let args = {};
  if ($('#raw-toggle').checked) {
    try { args = JSON.parse($('#raw-args').value || '{}'); } catch (e) { toast('JSON 格式错误', 'err'); return; }
  } else {
    $$('[data-targ]').forEach(el => {
      if (!el.value) return;
      if (el.dataset.ttype === 'number') args[el.dataset.targ] = Number(el.value);
      else if (el.dataset.ttype === 'boolean') args[el.dataset.targ] = el.value === 'true';
      else args[el.dataset.targ] = el.value;
    });
  }
  $('#run-status').className = 'tag ice';
  $('#run-status').textContent = '执行中…';
  const t0 = performance.now();
  try {
    const r = await API.callTool(name, args);
    const ms = r.durationMs ?? Math.round(performance.now() - t0);
    $('#run-status').className = 'tag ' + (r.ok ? 'ok' : 'err');
    $('#run-status').textContent = r.ok ? '成功' : '失败';
    $('#run-meta').textContent = `${ms}ms · traceId=${r.traceId}`;
    $('#run-out').textContent = extractText(r.result) || JSON.stringify(r, null, 2);
    recordTrace({ tool: name, ok: !!r.ok, ms, traceId: r.traceId, detail: name, chain: r.causalChain, payload: r });
  } catch (e) {
    $('#run-status').className = 'tag err';
    $('#run-status').textContent = '错误';
    $('#run-out').textContent = JSON.stringify(e.data || { error: e.message }, null, 2);
  }
});

/* ===== 避坑规则库 ===== */
async function loadRules() {
  try {
    const { rules, activeRules, count, activeCount, cutCount, activePreset } = await API.rules();
    const list = activePreset ? (activeRules || rules || []) : (rules || []);
    $('#rules-count').textContent = activePreset
      ? `生效 ${activeCount} / 总计 ${count}（当前模式已裁 ${cutCount} 条）`
      : `共 ${count ?? list.length} 条`;
    $('#rules-list').innerHTML = list.map(r => `
      <div style="padding:11px 13px;border:1px solid var(--border);border-radius:10px;background:var(--input-bg);margin-bottom:8px">
        <div style="display:flex;justify-content:space-between;margin-bottom:4px">
          <span class="tag ice">${esc(r.id || 'rule')}</span>
          <span class="dim">${esc(r.storage || 'general')} · ${esc((r.scope || []).join(', '))}</span>
        </div>
        <div style="font-size:12.5px">${esc(r.content || '')}</div>
      </div>`).join('') || '<div class="muted">当前模式下无匹配规则</div>';
  } catch (e) {
    $('#rules-list').innerHTML = `<div class="tag err">${esc(e.message)}</div>`;
  }
}
$('#btn-reload-rules').addEventListener('click', loadRules);
$('#btn-add-rule').addEventListener('click', async () => {
  const content = $('#rule-content').value.trim();
  if (!content) { toast('请填写规则内容', 'err'); return; }
  const scope = $('#rule-scope').value.split(',').map(s => s.trim()).filter(Boolean);
  await API.addRule({ content, scope: scope.length ? scope : ['*'], storage: $('#rule-storage').value });
  $('#rule-content').value = '';
  $('#rule-status').className = 'tag ok';
  $('#rule-status').textContent = '已落盘';
  toast('避坑规则已持久化写入');
  loadRules();
});

/* ===== Ctrl+K 命令面板 ===== */
function openCmdk() {
  $('#cmdk-modal').classList.add('open');
  $('#cmdk-input').value = '';
  renderCmdkItems('');
  setTimeout(() => $('#cmdk-input').focus(), 20);
}
function closeCmdk() { $('#cmdk-modal').classList.remove('open'); }

function renderCmdkItems(q) {
  const kw = q.toLowerCase().trim();
  const baseActions = [
    { label: '切换域：执行控制台（协同配方与派工台）', tag: 'DOMAIN', fn: () => switchPerspective('cockpit') },
    { label: '切换域：模型与协作（原生挂载与渠道池）', tag: 'DOMAIN', fn: () => switchPerspective('models') },
    { label: '切换域：哈基米与规则（442 智囊与规则库）', tag: 'DOMAIN', fn: () => switchPerspective('experts') },
    { label: '切换域：Skills 市场（搜索全网 SKILL.md）', tag: 'SKILLS', fn: () => switchPerspective('skills') },
    { label: '切换域：提示词优化（Gemini & 反重力编译评估）', tag: 'PROMPT', fn: () => switchPerspective('prompt') },
    { label: '切换域：保障与回放（续跑引擎与因果追踪）', tag: 'DOMAIN', fn: () => switchPerspective('guard') },
    { label: '切换域：新手教程（3 分钟快速上手）', tag: 'GUIDE', fn: () => switchPerspective('guide') },
    { label: '主题切换：反重力深色星空 / 冰原雪地蓝浅色', tag: 'THEME', fn: () => applyTheme(CUR_THEME === 'dark' ? 'light' : 'dark') },
    { label: '背景动效：开启 / 关闭星空与雪花粒子', tag: 'FX', fn: () => $('#btn-toggle-fx')?.click() },
    { label: '语言切换：简体中文 / English 双语切换', tag: 'I18N', fn: () => applyLang(CUR_LANG === 'zh' ? 'en' : 'zh') },
    { label: '快捷操作：紧急熔断并暂停断点续跑', tag: 'GUARD', fn: () => $('#btn-emergency-fuse')?.click() },
    { label: '快捷操作：一键对齐同步执行渠道模型到原生菜单', tag: 'SYNC', fn: () => $('#btn-orbit-sync-from-orch')?.click() },
    ...PRESET_DEFS.map(p => ({ label: `工作流模式：${p.label}（${p.desc.slice(0, 18)}…）`, tag: 'MODE', fn: () => applyPreset(p.id) })),
    ...ALL_EXPERTS_CACHE.slice(0, 60).map(e => ({
      label: `召唤哈基米：${e.name || e.slug}（${e.slug}）`,
      tag: 'EXPERT',
      fn: () => { switchPerspective('experts'); openExpertDrawer({ slug: e.slug, name: e.name || e.slug, desc: e.description || '', div: e.division || '' }); },
    })),
    ...LAST_SKILLS_LIST.slice(0, 30).map(s => ({
      label: `装配 Skill：${s.name}（${s.source}）`,
      tag: 'SKILL',
      fn: () => { switchPerspective('skills'); $('#skill-q').value = s.slug; searchSkillsRegistry(s.slug); },
    })),
    ...TOOLS.map(t => ({ label: `执行原子能力：${t.name}`, tag: domainLabel(t.source), fn: () => { switchPerspective('guard'); $('#tool-select').value = t.name; renderToolArgs(); $('#tool-select').scrollIntoView({ behavior: 'smooth' }); } })),
  ];
  const filtered = kw ? baseActions.filter(a => a.label.toLowerCase().includes(kw) || a.tag.toLowerCase().includes(kw)) : baseActions.slice(0, 18);
  const box = $('#cmdk-list');
  box.innerHTML = filtered.map((item, i) => `
    <div class="cmdk-item ${i === 0 ? 'sel' : ''}" data-cidx="${i}">
      <span>${esc(item.label)}</span>
      <span class="tag">${esc(item.tag)}</span>
    </div>`).join('');
  box.querySelectorAll('.cmdk-item').forEach(el => el.addEventListener('click', () => {
    filtered[Number(el.dataset.cidx)].fn();
    closeCmdk();
  }));
}

$('#btn-open-cmdk').addEventListener('click', openCmdk);
$('#cmdk-modal').addEventListener('click', (e) => { if (e.target.id === 'cmdk-modal') closeCmdk(); });
$('#cmdk-input').addEventListener('input', (e) => renderCmdkItems(e.target.value));
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openCmdk(); }
  if (e.key === 'Escape') { closeCmdk(); $('#expert-drawer').classList.remove('open'); $('#skill-detail-modal')?.classList.remove('open'); $('#orch-provider-modal')?.classList.remove('open'); }
});

