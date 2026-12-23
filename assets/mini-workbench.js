(function () {
  // 主题跟随：读取宿主传入的 ?theme=light|dark
  try {
    const t = new URLSearchParams(location.search).get('theme');
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  } catch {}

  // 语言同步：与主控制台共享同源 localStorage('stitu_lang')，零按钮实时跟随
  const DICT = {
    zh: {
      docTitle: '哈基米快捷台',
      tabQuick: '⚡ 控制', tabGuard: '🛡️ 保障', tabMatrix: '🐾 矩阵', tabRules: '🧩 规则', tabStatus: '📊 状态',
      telMatrixLoading: '矩阵就绪',
      telMatrixCount: (e, tm) => `${e} 哈基米 · ${tm} 大队`,
      telHealth: (ok, total) => `健康 ${ok}/${total}`,
      telAcOn: '续跑 开', telAcOff: '续跑 关',
      tierTitle: '外派强化档位', tierOff: '关闭', tierSmart: '智能按需', tierCollab: '强力协作', tierSupreme: '极核零耗',
      tierNotes: {
        off: '不注入外派提示，完全由主模型直接处理。',
        smart: '常规任务主脑直办；大改、通读与批量任务按需外派。',
        collab: '主脑定方案拆目标，检索、改码、测试与交叉审计全量外派。',
        supreme: '极核零耗模式：最大化卸载到外接渠道，严控主脑消耗。',
      },
      routeTitle: '子代理路由', routeWorker: '仅外派 Worker', routeAuto: '智能分流', routeNative: '允许原生',
      switchesTitle: '核心开关',
      swAc: '自动续跑', swAcDesc: '断线/限流自动恢复执行',
      swRac: '压缩后续跑', swRacDesc: '/compact 后自动衔接未完任务',
      swConfirm: '安全工具自动确认', swConfirmDesc: '自动放行白名单只读工具',
      swMem: '项目记忆自动召回', swMemDesc: '外派派单前自动附带避坑记忆',
      emergencyTitle: '应急动作', allowFg: '放行一次假绿拦截', resetBudget: '重置预算熔断器',
      recentSessions: '最近活跃会话续跑控制', guardPlaceholder: '筛选会话标题或 ID…', refresh: '刷新', refreshing: '刷新中…',
      refreshedAt: (hm) => `已刷新（${hm}）`,
      routerTitle: '不知道找谁？', routerSub: '本地匹配 · 零额度',
      routerPlaceholder: '例：帮我全量审计代码安全漏洞并给修复优先级',
      routerBtn: '帮我选',
      routerExamples: ['全量审计代码安全漏洞', '重构前端界面提升质感', '排查线上性能与内存泄漏'],
      routerMatched: '匹配意图',
      routerEmpty: '未匹配到合适的哈基米，试试更具体的关键词',
      routerRecTeams: '推荐哈基米大队',
      routerRecExperts: '推荐哈基米',
      subExperts: '哈基米', subTeams: '哈基米大队',
      allDivisions: '全部',
      matrixPlaceholder: '搜索名称、领域或 slug…',
      emptyMatrix: '未找到匹配的哈基米', emptyTeams: '未找到匹配的哈基米大队',
      insertBtn: '插入对话框', copyBtn: '复制', summonBtn: '召唤',
      summonTeamCmd: (id, name, mode) => `请组建哈基米大队「${name}」（${id}，模式：${mode || 'review'}）协同评审当前任务。`,
      summonCmd: (slug, name) => `请以哈基米「${name}」（${slug}）的视角协助处理当前任务。`,
      insertedToast: (name) => `已将 ${name} 插入聊天框`,
      copiedToast: (name) => `已复制 ${name} 的召唤词`,
      manualToast: (name) => `已生成 ${name} 的召唤词`,
      wakePrefix: (slug, copied) => `已注入 ${slug}${copied ? '（已复制）' : '（请手动复制）'}：`,
      expertWakePrefix: (name, inserted, copied) => `${name}${inserted ? '（已插入聊天框）' : copied ? '（已复制召唤词）' : '（请手动复制）'}：`,
      rulesTitle: '当前已注入会话规则', skillsTitle: '本地已安装 Skill 快搜',
      skillsPlaceholder: '输入关键词过滤本地 Skill…',
      healthTitle: '渠道健康与概览（1级最优先）',
      trendTitle: '省流账本走势（按小时）',
      liveBoardTitle: '后台 Worker 实时看板',
      xrayTitle: '最近会话 Token X 光速览',
      kpiHealth: '健康渠道', kpiRuns: '累计调用', kpiSaved: '累计省流',
      kpiHookPct: '钩子占比', kpiDupReads: '重复读', kpiCacheDrops: '缓存断崖',
      emptySessions: '暂无近期会话记录', emptyRules: '当前未注入会话规则',
      emptySkills: '无匹配的本地 Skill', emptyHealth: '暂无渠道健康记录',
      emptyTrend: '暂无省流走势数据', emptyRuns: '当前无活跃或近期外派任务',
      emptyXray: '暂无本地会话日志',
      resume: '恢复', pause: '暂停', remove: '移出', inject: '注入并插入',
      rulesUnit: (n) => `${n} 条`,
      skillsUnit: (n) => `${n} 个`,
      modeLabels: { parallel: '并行', review: '会审', relay: '接力' },
      tierChanged: (v) => `已切换档位：${v}`,
      routeChanged: (v) => `子代理路由：${v}`,
      acOn: '已开启自动续跑', acOff: '已关闭自动续跑',
      racOn: '已开启压缩后续跑', racOff: '已关闭压缩后续跑',
      confirmOn: '已开启安全工具自动确认', confirmOff: '已关闭自动确认',
      memOn: '已开启记忆自动召回', memOff: '已关闭记忆召回',
      fgAllowed: '已放行一次假绿拦截', budgetReset: '预算熔断器已重置',
      convPaused: '已暂停本会话续跑', convResumed: '已恢复本会话续跑',
      ruleRemoved: (id) => `已移出 ${id}`,
      wakeToastCopied: (slug) => `已注入 ${slug}，唤醒词已复制`,
      wakeToastManual: (slug, txt) => `已注入 ${slug}：${txt}`,
      wakeCmd: (slug) => `使用技能 @${slug} 协助执行当前任务。`,
      prioTitle: (n) => `设为 ${n} 级优先（1级最优先）`,
      prioSet: (n) => `已设为 ${n} 级优先`,
      trendMeta: (hit, peak) => (hit !== null ? `命中率 ${hit}% · 峰值 ${peak}` : `峰值 ${peak}`),
      trendTip: (hm, saved, runs) => `${hm} · 省流 ${saved} · ${runs} 次`,
      dotTitle: (tier, ac) => `哈基米快捷台 · 档位:${tier} · 续跑:${ac ? '开' : '关'}`,
      membersMore: (n) => `+${n} 位`,
    },
    en: {
      docTitle: 'HaGemi Quick Panel',
      tabQuick: '⚡ Quick', tabGuard: '🛡️ Guard', tabMatrix: '🐾 Matrix', tabRules: '🧩 Rules', tabStatus: '📊 Status',
      telMatrixLoading: 'Matrix Ready',
      telMatrixCount: (e, tm) => `${e} HaGemi · ${tm} Squads`,
      telHealth: (ok, total) => `Health ${ok}/${total}`,
      telAcOn: 'Resume ON', telAcOff: 'Resume OFF',
      tierTitle: 'Delegation Tier', tierOff: 'Off', tierSmart: 'Smart', tierCollab: 'Collab', tierSupreme: 'Supreme',
      tierNotes: {
        off: 'No delegation hint injected; handled directly by host model.',
        smart: 'Host handles small tasks; large edits and scans delegate on demand.',
        collab: 'Host plans & breaks down; search, edits, tests & audits delegate out.',
        supreme: 'Zero-drain mode: maximize external delegation and protect host quota.',
      },
      routeTitle: 'Subagent Routing', routeWorker: 'Worker Only', routeAuto: 'Smart Split', routeNative: 'Allow Native',
      switchesTitle: 'Core Switches',
      swAc: 'Auto-Resume Guard', swAcDesc: 'Auto-recover on drop or rate limit',
      swRac: 'Resume After Compact', swRacDesc: 'Continue pending work after /compact',
      swConfirm: 'Auto-Confirm Safe Tools', swConfirmDesc: 'Allow whitelisted read-only tools',
      swMem: 'Auto Memory Recall', swMemDesc: 'Attach pitfall memory before delegation',
      emergencyTitle: 'Emergency Actions', allowFg: 'Allow Fake-Green Once', resetBudget: 'Reset Budget Breaker',
      recentSessions: 'Recent Session Auto-Resume', guardPlaceholder: 'Filter session title or ID…', refresh: 'Refresh', refreshing: 'Refreshing…',
      refreshedAt: (hm) => `Refreshed (${hm})`,
      routerTitle: 'Not sure who to ask?', routerSub: 'Local match · 0 quota',
      routerPlaceholder: 'e.g. Full security audit of this codebase with priorities',
      routerBtn: 'Match',
      routerExamples: ['Full security audit', 'Redesign frontend UI polish', 'Diagnose memory leak & perf'],
      routerMatched: 'Intents',
      routerEmpty: 'No strong HaGemi match — try more specific keywords',
      routerRecTeams: 'Recommended Squads',
      routerRecExperts: 'Recommended HaGemi',
      subExperts: 'HaGemi', subTeams: 'Squads',
      allDivisions: 'All',
      matrixPlaceholder: 'Search name, division or slug…',
      emptyMatrix: 'No matching HaGemi found', emptyTeams: 'No matching squads found',
      insertBtn: 'Insert', copyBtn: 'Copy', summonBtn: 'Summon',
      summonTeamCmd: (id, name, mode) => `Please convene HaGemi squad "${name}" (${id}, mode: ${mode || 'review'}) to collaborate on this task.`,
      summonCmd: (slug, name) => `Please assist with the current task as HaGemi "${name}" (${slug}).`,
      insertedToast: (name) => `Inserted ${name} into composer`,
      copiedToast: (name) => `Copied summon prompt for ${name}`,
      manualToast: (name) => `Prepared summon prompt for ${name}`,
      wakePrefix: (slug, copied) => `Injected ${slug}${copied ? ' (copied)' : ' (copy below)'}:`,
      expertWakePrefix: (name, inserted, copied) => `${name}${inserted ? ' (inserted)' : copied ? ' (copied)' : ' (copy below)'}:`,
      rulesTitle: 'Active Injected Rules', skillsTitle: 'Installed Local Skills',
      skillsPlaceholder: 'Filter local skills by keyword…',
      healthTitle: 'Channel Health & Overview (P1 first)',
      trendTitle: 'Savings Ledger Trend (Hourly)',
      liveBoardTitle: 'Worker Live Board',
      xrayTitle: 'Latest Session Token X-Ray',
      kpiHealth: 'Healthy', kpiRuns: 'Total Runs', kpiSaved: 'Saved Tokens',
      kpiHookPct: 'Hook %', kpiDupReads: 'Dup Reads', kpiCacheDrops: 'Cache Drops',
      emptySessions: 'No recent sessions', emptyRules: 'No injected session rules',
      emptySkills: 'No matching local skills', emptyHealth: 'No channel health records',
      emptyTrend: 'No savings trend data', emptyRuns: 'No active or recent worker runs',
      emptyXray: 'No local session logs',
      resume: 'Resume', pause: 'Pause', remove: 'Remove', inject: 'Inject & Insert',
      rulesUnit: (n) => `${n}`,
      skillsUnit: (n) => `${n}`,
      modeLabels: { parallel: 'Parallel', review: 'Review', relay: 'Relay' },
      tierChanged: (v) => `Tier set: ${v}`,
      routeChanged: (v) => `Routing set: ${v}`,
      acOn: 'Auto-resume enabled', acOff: 'Auto-resume disabled',
      racOn: 'Resume-after-compact enabled', racOff: 'Resume-after-compact disabled',
      confirmOn: 'Auto-confirm enabled', confirmOff: 'Auto-confirm disabled',
      memOn: 'Memory recall enabled', memOff: 'Memory recall disabled',
      fgAllowed: 'Fake-green gate bypassed once', budgetReset: 'Budget breaker reset',
      convPaused: 'Session auto-resume paused', convResumed: 'Session auto-resume resumed',
      ruleRemoved: (id) => `Removed ${id}`,
      wakeToastCopied: (slug) => `Injected ${slug}, wake prompt copied`,
      wakeToastManual: (slug, txt) => `Injected ${slug}: ${txt}`,
      wakeCmd: (slug) => `Use skill @${slug} to assist with the current task.`,
      prioTitle: (n) => `Set priority P${n} (P1 highest)`,
      prioSet: (n) => `Priority set to P${n}`,
      trendMeta: (hit, peak) => (hit !== null ? `Cache ${hit}% · Peak ${peak}` : `Peak ${peak}`),
      trendTip: (hm, saved, runs) => `${hm} · Saved ${saved} · ${runs} runs`,
      dotTitle: (tier, ac) => `HaGemi Quick Panel · Tier:${tier} · Resume:${ac ? 'ON' : 'OFF'}`,
      membersMore: (n) => `+${n} more`,
    },
  };

  function readLang() {
    try {
      const q = new URLSearchParams(location.search).get('lang');
      if (q === 'en' || q === 'zh') return q;
    } catch {}
    try {
      const v = localStorage.getItem('stitu_lang');
      if (v === 'en' || v === 'zh') return v;
    } catch {}
    return 'zh';
  }
  let LANG = readLang();
  const L = () => DICT[LANG] || DICT.zh;
  const pick = (zh, en) => (LANG === 'en' ? (en || zh || '') : (zh || en || ''));

  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }
  async function api(url, opts) {
    const r = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...opts });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.ok === false) throw new Error(d.error || `HTTP ${r.status}`);
    return d;
  }
  async function callTool(name, args) {
    const d = await api('/api/tool', { method: 'POST', body: JSON.stringify({ name, args }) });
    const raw = d.result?.content?.[0]?.text;
    return raw ? JSON.parse(raw) : (d.result || {});
  }
  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return Boolean(ok);
    } catch { return false; }
  }

  // 通过 postMessage 请求宿主 toolbar.mjs 直接插入聊天输入框，无响应则降级复制
  let insertSeq = 0;
  const insertPending = new Map();
  window.addEventListener('message', (ev) => {
    const d = ev && ev.data;
    if (!d || d.type !== 'hagemi-mini-insert-ack') return;
    const cb = insertPending.get(d.reqId);
    if (cb) { insertPending.delete(d.reqId); cb(Boolean(d.ok)); }
  });
  function tryInsertIntoHost(text) {
    return new Promise((resolve) => {
      if (window.parent === window) return resolve(false);
      const reqId = `ins-${++insertSeq}-${Date.now()}`;
      const timer = setTimeout(() => { insertPending.delete(reqId); resolve(false); }, 350);
      insertPending.set(reqId, (ok) => { clearTimeout(timer); resolve(ok); });
      try {
        window.parent.postMessage({ type: 'hagemi-mini-insert', reqId, text }, '*');
      } catch {
        clearTimeout(timer); insertPending.delete(reqId); resolve(false);
      }
    });
  }
  async function deliverPrompt(text, label, wakeBoxEl) {
    const inserted = await tryInsertIntoHost(text);
    const copied = inserted ? false : await copyText(text);
    if (wakeBoxEl) {
      wakeBoxEl.innerHTML = `${esc(L().expertWakePrefix(label, inserted, copied))}<div style="margin-top:4px;font-family:var(--mono);font-size:10.5px">${esc(text)}</div>`;
      wakeBoxEl.classList.add('show');
    }
    if (inserted) toast(L().insertedToast(label));
    else if (copied) toast(L().copiedToast(label));
    else toast(L().manualToast(label));
  }

  function bindClearBtn(inputEl, clearEl, onChange) {
    const sync = () => clearEl.classList.toggle('show', Boolean(inputEl.value));
    inputEl.addEventListener('input', () => { sync(); onChange(); });
    clearEl.addEventListener('click', () => { inputEl.value = ''; sync(); onChange(); inputEl.focus(); });
  }

  function applyStaticI18n() {
    const t = L();
    document.title = t.docTitle;
    document.documentElement.lang = LANG === 'en' ? 'en' : 'zh-CN';
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const k = el.dataset.i18n;
      if (typeof t[k] === 'string') el.textContent = t[k];
    });
    document.querySelectorAll('[data-i18n-ph]').forEach((el) => {
      const k = el.dataset.i18nPh;
      if (typeof t[k] === 'string') el.placeholder = t[k];
    });
    renderRouterExamples();
    updateTierNote(currentTier);
    if (lastHealthTotal > 0) {
      const hp = $('#tel-health');
      if (hp) hp.textContent = t.telHealth(lastHealthOk, lastHealthTotal);
    }
  }

  let currentTier = 'smart';
  let currentAcOn = true;
  let lastHealthOk = 0;
  let lastHealthTotal = 0;
  function updateTierNote(tier) {
    const t = L();
    const noteEl = $('#tier-note');
    if (noteEl) noteEl.textContent = t.tierNotes[tier] || '';
    const labels = { off: t.tierOff, smart: t.tierSmart, collab: t.tierCollab, supreme: t.tierSupreme };
    const telTier = $('#tel-tier');
    if (telTier) telTier.textContent = labels[tier] || tier;
  }
  function syncStatusDot(tier, acOn) {
    currentTier = tier || currentTier;
    currentAcOn = Boolean(acOn);
    const color = (!acOn && tier === 'off') ? '#64748b' : tier === 'supreme' ? '#a78bfa' : tier === 'collab' ? '#60a5fa' : '#34d399';
    updateTierNote(currentTier);
    const telAc = $('#tel-ac');
    if (telAc) {
      telAc.textContent = currentAcOn ? L().telAcOn : L().telAcOff;
      telAc.className = `pill ${currentAcOn ? 'ok' : 'warn'}`;
    }
    try {
      window.parent.postMessage({ type: 'hagemi-mini-status', color, title: L().dotTitle(currentTier, currentAcOn), lang: LANG }, '*');
    } catch {}
  }

  // 主动同步后端持久化语言（解决主页面在独立浏览器窗口与宿主 iframe 不共享 localStorage 事件的问题）
  async function syncLangFromServer() {
    try {
      const r = await fetch('/api/ui-lang', { cache: 'no-store' });
      if (!r.ok) return;
      const d = await r.json();
      const next = d && d.lang === 'en' ? 'en' : (d && d.lang === 'zh' ? 'zh' : '');
      if (!next || next === LANG) return;
      LANG = next;
      try { localStorage.setItem('stitu_lang', next); } catch {}
      applyStaticI18n();
      syncStatusDot(currentTier, currentAcOn);
      reloadActiveTab();
    } catch {}
  }

  // Tab 切换
  let activeTab = 'quick';
  function reloadActiveTab() {
    if (activeTab === 'quick') loadQuick();
    else if (activeTab === 'guard') loadGuard();
    else if (activeTab === 'matrix') loadMatrix();
    else if (activeTab === 'rules') loadRules();
    else if (activeTab === 'status') loadStatus();
  }
  document.querySelectorAll('#mini-tabs .tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeTab = btn.dataset.tab;
      document.querySelectorAll('#mini-tabs .tab').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('active', p.id === `pane-${activeTab}`));
      reloadActiveTab();
    });
  });

  // 同源实时监听主控制台语言切换（localStorage 'stitu_lang'）
  window.addEventListener('storage', (e) => {
    if (e.key !== 'stitu_lang') return;
    const next = e.newValue === 'en' ? 'en' : 'zh';
    if (next === LANG) return;
    LANG = next;
    applyStaticI18n();
    syncStatusDot(currentTier, currentAcOn);
    reloadActiveTab();
  });

  // ===== Tab 1: 快捷控制 =====
  async function loadQuick() {
    const [orch, ac, mem, health] = await Promise.all([
      api('/api/orch/state').catch(() => ({})),
      api('/api/autocontinue/state').catch(() => ({})),
      api('/api/orch/memory-candidates').catch(() => ({})),
      api('/api/orch/health').catch(() => ({})),
    ]);
    const tier = orch.config?.worker?.reinforceMode || 'smart';
    const route = orch.config?.worker?.subagentRoute || 'worker';
    document.querySelectorAll('#seg-tier button').forEach((b) => b.classList.toggle('active', b.dataset.v === tier));
    document.querySelectorAll('#seg-route button').forEach((b) => b.classList.toggle('active', b.dataset.v === route));
    const labels = { off: L().tierOff, smart: L().tierSmart, collab: L().tierCollab, supreme: L().tierSupreme };
    $('#tier-hint').textContent = labels[tier] || tier;
    const acCfg = ac.config || {};
    const acOn = acCfg.enabled !== false;
    const racVal = typeof acCfg.resumeAfterCompact === 'object' ? acCfg.resumeAfterCompact?.enabled : acCfg.resumeAfterCompact;
    const confirmVal = typeof acCfg.autoConfirm === 'object' ? acCfg.autoConfirm?.enabled : acCfg.autoConfirm;
    $('#sw-ac').checked = acOn;
    $('#sw-rac').checked = Boolean(racVal);
    $('#sw-confirm').checked = confirmVal !== false;
    $('#sw-mem').checked = mem.enabled !== false;
    updateHealthPill(orch.config?.providers || [], health);
    syncStatusDot(tier, acOn);
  }
  function updateHealthPill(cfgProviders, health) {
    const pill = $('#tel-health');
    if (!pill) return;
    const healthMap = (health.health && typeof health.health === 'object') ? health.health : {};
    const enabled = cfgProviders.filter((p) => p.enabled !== false);
    if (!enabled.length) { pill.textContent = '—'; return; }
    const ok = enabled.filter((p) => {
      const h = healthMap[p.id];
      return !h || h.state === 'healthy' || h.status === 'healthy' || h.ok === true;
    }).length;
    lastHealthOk = ok;
    lastHealthTotal = enabled.length;
    pill.textContent = L().telHealth(ok, enabled.length);
    pill.className = `pill ${ok === enabled.length ? 'ok' : ok > 0 ? 'warn' : 'err'}`;
  }
  $('#seg-tier').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-v]'); if (!b) return;
    try {
      await api('/api/orch/reinforce', { method: 'POST', body: JSON.stringify({ mode: b.dataset.v }) });
      toast(L().tierChanged(b.textContent));
      loadQuick();
    } catch (err) { toast(err.message); }
  });
  $('#seg-route').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-v]'); if (!b) return;
    try {
      await api('/api/orch/settings', { method: 'POST', body: JSON.stringify({ worker: { subagentRoute: b.dataset.v } }) });
      toast(L().routeChanged(b.textContent));
      loadQuick();
    } catch (err) { toast(err.message); }
  });
  $('#sw-ac').addEventListener('change', async (e) => {
    try {
      await api('/api/autocontinue/toggle', { method: 'POST', body: JSON.stringify({ enabled: e.target.checked }) });
      toast(e.target.checked ? L().acOn : L().acOff);
      syncStatusDot(currentTier, e.target.checked);
    } catch (err) { toast(err.message); e.target.checked = !e.target.checked; }
  });
  $('#sw-rac').addEventListener('change', async (e) => {
    try {
      await api('/api/autocontinue/resume-after-compact', { method: 'POST', body: JSON.stringify({ enabled: e.target.checked }) });
      toast(e.target.checked ? L().racOn : L().racOff);
    } catch (err) { toast(err.message); e.target.checked = !e.target.checked; }
  });
  $('#sw-confirm').addEventListener('change', async (e) => {
    try {
      await api('/api/autocontinue/config', { method: 'POST', body: JSON.stringify({ autoConfirm: e.target.checked }) });
      toast(e.target.checked ? L().confirmOn : L().confirmOff);
    } catch (err) { toast(err.message); e.target.checked = !e.target.checked; }
  });
  $('#sw-mem').addEventListener('change', async (e) => {
    try {
      await api('/api/orch/memory-recall-toggle', { method: 'POST', body: JSON.stringify({ enabled: e.target.checked }) });
      toast(e.target.checked ? L().memOn : L().memOff);
    } catch (err) { toast(err.message); e.target.checked = !e.target.checked; }
  });

  // ===== Tab 2: 保障 =====
  let guardCache = [];
  function renderGuardList() {
    const t = L();
    const kw = ($('#guard-q').value || '').trim().toLowerCase();
    const list = guardCache.filter((s) => {
      if (!kw) return true;
      const cid = String(s.conversationId || s.id || '').toLowerCase();
      const title = String(s.title || '').toLowerCase();
      return cid.includes(kw) || title.includes(kw);
    }).slice(0, 12);
    const box = $('#guard-sessions');
    if (!list.length) { box.innerHTML = `<div class="row-desc" style="padding:6px 0">${esc(t.emptySessions)}</div>`; return; }
    box.innerHTML = list.map((s) => {
      const cid = s.conversationId || s.id || '';
      const mode = s.mode || 'default';
      const paused = mode === 'off' || mode === 'paused';
      const badgeCls = paused ? 'warn' : 'ok';
      return `<div class="item">
        <div class="item-main"><span class="dot ${badgeCls}" style="margin-right:6px;vertical-align:middle"></span>${esc(s.title || cid.slice(0, 18))}<div class="row-desc" style="font-family:var(--mono);font-size:10px">${esc(mode)} · ${esc(cid.slice(0, 12))}</div></div>
        <button class="btn sm${paused ? ' primary' : ''}" data-cid="${esc(cid)}" data-next="${paused ? 'default' : 'off'}">${esc(paused ? t.resume : t.pause)}</button>
      </div>`;
    }).join('');
  }
  async function loadGuard() {
    const data = await api('/api/autocontinue/sessions').catch(() => ({ sessions: [] }));
    guardCache = Array.isArray(data.sessions) ? data.sessions : (Array.isArray(data) ? data : []);
    renderGuardList();
  }
  bindClearBtn($('#guard-q'), $('#guard-clear'), renderGuardList);
  $('#guard-sessions').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-cid]'); if (!b) return;
    try {
      await api('/api/autocontinue/mode', { method: 'POST', body: JSON.stringify({ conversationId: b.dataset.cid, mode: b.dataset.next }) });
      toast(b.dataset.next === 'off' ? L().convPaused : L().convResumed);
      loadGuard();
    } catch (err) { toast(err.message); }
  });
  $('#btn-allow-fg').addEventListener('click', async () => {
    try { await api('/api/autocontinue/fake-green/allow-once', { method: 'POST', body: '{}' }); toast(L().fgAllowed); }
    catch (err) { toast(err.message); }
  });
  $('#btn-reset-budget').addEventListener('click', async () => {
    try { await api('/api/orch/budget/reset', { method: 'POST', body: '{}' }); toast(L().budgetReset); }
    catch (err) { toast(err.message); }
  });
  $('#btn-reload-guard').addEventListener('click', async () => {
    const btn = $('#btn-reload-guard');
    btn.disabled = true; btn.textContent = L().refreshing;
    try {
      await loadGuard();
      const now = new Date();
      toast(L().refreshedAt(`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`));
    } catch (err) { toast(err.message); }
    finally { btn.disabled = false; btn.textContent = L().refresh; }
  });

  // ===== Tab 3: 哈基米矩阵（参照原专家工作台） =====
  let expertCache = [];
  let teamCache = [];
  let avatarMap = {};
  let matrixSubTab = 'experts';
  let activeDivision = 'all';
  let matrixLoaded = false;

  function resolveAvatarUrl(slug, rawAvatar) {
    if (slug && avatarMap[slug]) return avatarMap[slug];
    if (!rawAvatar) return '';
    if (/^(https?:|data:|\/)/i.test(rawAvatar)) return rawAvatar;
    return `/${String(rawAvatar).replace(/^\.?\//, '')}`;
  }

  function avatarHtml(slug, rawAvatar, fallbackEmoji) {
    const src = resolveAvatarUrl(slug, rawAvatar);
    const fb = esc(fallbackEmoji || '🐾');
    if (!src) return fb;
    return `<img src="${esc(src)}" alt="" loading="lazy" decoding="async" data-fb="${fb}" onerror="this.parentNode.textContent=this.dataset.fb||'🐾'">`;
  }

  function renderRouterExamples() {
    const box = $('#router-examples');
    if (!box) return;
    box.innerHTML = L().routerExamples.map((ex) =>
      `<button class="chip" type="button" data-ex="${esc(ex)}">✦ ${esc(ex)}</button>`
    ).join('');
  }

  function renderExpertCard(x, extraBadge) {
    const t = L();
    const name = pick(x.name, x.nameEn) || x.slug;
    const desc = pick(x.description, x.descriptionEn);
    const divLabel = pick(x.divisionZh, x.divisionEn) || x.division || '';
    const emoji = x.emoji || '🐾';
    const prompt = t.summonCmd(x.slug, name);
    return `<div class="exp-card">
      <div class="exp-avatar" style="${x.color ? `border-color:${esc(x.color)}66` : ''}">${avatarHtml(x.slug, x.avatar, emoji)}</div>
      <div class="exp-body">
        <div class="exp-top">
          <span class="exp-name">${esc(name)}</span>
          ${divLabel ? `<span class="exp-badge">${esc(divLabel)}</span>` : ''}
          ${extraBadge ? `<span class="exp-badge mode">${esc(extraBadge)}</span>` : ''}
        </div>
        ${desc ? `<div class="exp-desc">${esc(desc)}</div>` : ''}
        <div class="exp-slug">${esc(x.slug)}</div>
        <div class="exp-actions">
          <button class="btn primary sm" data-action="insert" data-team-id="${esc(tm.id)}" data-team-mode="${esc(tm.mode || 'review')}" data-label="${esc(name)}" data-prompt="${esc(prompt)}">${esc(t.insertBtn)}</button>
          <button class="btn sm" data-action="copy" data-team-id="${esc(tm.id)}" data-team-mode="${esc(tm.mode || 'review')}" data-label="${esc(name)}" data-prompt="${esc(prompt)}">${esc(t.copyBtn)}</button>
        </div>
      </div>
    </div>`;
  }

  function renderTeamCard(tm) {
    const t = L();
    const name = pick(tm.name, tm.nameEn) || tm.id;
    const desc = pick(tm.description, tm.descriptionEn);
    const modeLabel = t.modeLabels[tm.mode] || tm.mode || 'review';
    const members = Array.isArray(tm.members) ? tm.members : [];
    const shownMembers = members.slice(0, 4).map((m) =>
      `<span class="member-tag">${esc(pick(m.name, m.nameEn) || m.slug)}</span>`
    ).join('');
    const more = members.length > 4 ? `<span class="member-tag">${esc(t.membersMore(members.length - 4))}</span>` : '';
    const prompt = t.summonTeamCmd(tm.id, name, modeLabel);
    const firstMemberSlug = members[0]?.slug || '';
    return `<div class="exp-card">
      <div class="exp-avatar">${avatarHtml(firstMemberSlug, '', '👥')}</div>
      <div class="exp-body">
        <div class="exp-top">
          <span class="exp-name">${esc(name)}</span>
          <span class="exp-badge mode">${esc(modeLabel)}</span>
          <span class="exp-badge">${members.length}</span>
        </div>
        ${desc ? `<div class="exp-desc">${esc(desc)}</div>` : ''}
        <div class="exp-members">${shownMembers}${more}</div>
        <div class="exp-actions">
          <button class="btn primary sm" data-action="insert" data-team-id="${esc(tm.id)}" data-team-mode="${esc(tm.mode || 'review')}" data-label="${esc(name)}" data-prompt="${esc(prompt)}">${esc(t.insertBtn)}</button>
          <button class="btn sm" data-action="copy" data-team-id="${esc(tm.id)}" data-team-mode="${esc(tm.mode || 'review')}" data-label="${esc(name)}" data-prompt="${esc(prompt)}">${esc(t.copyBtn)}</button>
        </div>
      </div>
    </div>`;
  }

  function renderDivisionStrip() {
    const strip = $('#div-strip');
    if (matrixSubTab !== 'experts') { strip.style.display = 'none'; return; }
    strip.style.display = 'flex';
    const counts = new Map();
    for (const x of expertCache) {
      const key = x.division || 'other';
      const label = pick(x.divisionZh, x.divisionEn) || key;
      const prev = counts.get(key);
      counts.set(key, { key, label, n: (prev?.n || 0) + 1 });
    }
    const items = Array.from(counts.values()).sort((a, b) => b.n - a.n);
    strip.innerHTML = `<button class="chip${activeDivision === 'all' ? ' active' : ''}" data-div="all">${esc(L().allDivisions)} <span class="n">${expertCache.length}</span></button>`
      + items.map((d) => `<button class="chip${activeDivision === d.key ? ' active' : ''}" data-div="${esc(d.key)}">${esc(d.label)} <span class="n">${d.n}</span></button>`).join('');
  }

  function renderMatrixList() {
    const t = L();
    const q = ($('#expert-q').value || '').trim().toLowerCase();
    $('#cnt-experts').textContent = String(expertCache.length);
    $('#cnt-teams').textContent = String(teamCache.length);
    renderDivisionStrip();

    const box = $('#matrix-list');
    if (matrixSubTab === 'teams') {
      const list = teamCache.filter((tm) => {
        if (!q) return true;
        return `${tm.id} ${tm.name} ${tm.nameEn} ${tm.description} ${tm.descriptionEn}`.toLowerCase().includes(q);
      });
      box.innerHTML = list.length ? list.map(renderTeamCard).join('') : `<div class="row-desc" style="padding:10px 0">${esc(t.emptyTeams)}</div>`;
      return;
    }

    const list = expertCache.filter((x) => {
      if (activeDivision !== 'all' && x.division !== activeDivision) return false;
      if (!q) return true;
      return `${x.slug} ${x.name} ${x.nameEn} ${x.division} ${x.divisionZh} ${x.divisionEn} ${x.description}`.toLowerCase().includes(q);
    }).slice(0, 60);
    box.innerHTML = list.length ? list.map((x) => renderExpertCard(x)).join('') : `<div class="row-desc" style="padding:10px 0">${esc(t.emptyMatrix)}</div>`;
  }

  async function loadMatrix(force) {
    if (matrixLoaded && !force) { renderMatrixList(); return; }
    try {
      const [expRes, teamRes, avRes] = await Promise.all([
        callTool('so_agency_search_experts', { limit: 500 }).catch(() => ({ items: [] })),
        callTool('so_agency_list_teams', {}).catch(() => ({ items: [] })),
        api('/api/avatars').catch(() => ({ avatars: {} })),
      ]);
      expertCache = Array.isArray(expRes.items) ? expRes.items : [];
      teamCache = Array.isArray(teamRes.items) ? teamRes.items : [];
      avatarMap = (avRes.avatars && typeof avRes.avatars === 'object') ? avRes.avatars : {};
      matrixLoaded = true;
      const tel = $('#tel-matrix');
      if (tel) tel.textContent = L().telMatrixCount(expertCache.length, teamCache.length);
      renderMatrixList();
    } catch (err) {
      toast(err.message);
    }
  }

  async function runRecommend() {
    const task = ($('#router-input').value || '').trim();
    if (!task) return;
    const resBox = $('#router-results');
    const btn = $('#router-submit');
    btn.disabled = true;
    try {
      const data = await callTool('so_agency_recommend_experts', { task });
      const intents = Array.isArray(data.intents) ? data.intents : [];
      const teams = Array.isArray(data.teams) ? data.teams.slice(0, 2) : [];
      const experts = Array.isArray(data.experts) ? data.experts.slice(0, 3) : [];
      if (!teams.length && !experts.length) {
        resBox.innerHTML = `<div class="row-desc">${esc(L().routerEmpty)}</div>`;
        resBox.classList.add('show');
        return;
      }
      const intentHtml = intents.length
        ? `<div class="rec-intents">${intents.map((it) => `<span class="exp-badge mode">${esc(it.label || it.id)}</span>`).join('')}</div>`
        : '';
      const teamsHtml = teams.length
        ? `<div class="row-desc" style="margin-top:4px;font-weight:700">${esc(L().routerRecTeams)}</div>${teams.map(renderTeamCard).join('')}`
        : '';
      const expertsHtml = experts.length
        ? `<div class="row-desc" style="margin-top:6px;font-weight:700">${esc(L().routerRecExperts)}</div>${experts.map((x) => renderExpertCard(x)).join('')}`
        : '';
      resBox.innerHTML = intentHtml + teamsHtml + expertsHtml;
      resBox.classList.add('show');
    } catch (err) {
      toast(err.message);
    } finally {
      btn.disabled = false;
    }
  }

  $('#router-submit').addEventListener('click', runRecommend);
  $('#router-input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || !e.shiftKey)) { e.preventDefault(); runRecommend(); } });
  $('#router-examples').addEventListener('click', (e) => {
    const c = e.target.closest('button[data-ex]'); if (!c) return;
    $('#router-input').value = c.dataset.ex;
    runRecommend();
  });
  document.querySelectorAll('[data-mtab]').forEach((b) => {
    b.addEventListener('click', () => {
      matrixSubTab = b.dataset.mtab;
      document.querySelectorAll('[data-mtab]').forEach((x) => x.classList.toggle('active', x === b));
      renderMatrixList();
    });
  });
  $('#div-strip').addEventListener('click', (e) => {
    const c = e.target.closest('button[data-div]'); if (!c) return;
    activeDivision = c.dataset.div;
    renderMatrixList();
  });
  bindClearBtn($('#expert-q'), $('#expert-clear'), renderMatrixList);

  $('#pane-matrix').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-action]'); if (!b) return;
    const prompt = b.dataset.prompt || '';
    const label = b.dataset.label || '';
    const slug = b.dataset.slug || '';
    const teamId = b.dataset.teamId || '';
    const teamMode = b.dataset.teamMode || 'review';
    if (b.dataset.action === 'copy') {
      const ok = await copyText(prompt);
      toast(ok ? L().copiedToast(label) : L().manualToast(label));
      if (!ok) {
        const wb = $('#expert-wake-box');
        wb.textContent = prompt; wb.classList.add('show');
      }
      return;
    }
    // 仅在「插入对话框」时挂载单槽位规范（固定 ID expert-mount-active 覆盖写入，防止无限堆积挤爆规则预算）
    if (slug) {
      callTool('so_agency_summon_expert', { expert: slug })
        .then((d) => {
          const body = d?.prompt || d?.text || '';
          if (!body) return;
          return api('/api/rules', {
            method: 'POST',
            body: JSON.stringify({ id: 'expert-mount-active', scope: ['*'], content: body, storage: 'project' }),
          }).catch(() => {});
        })
        .catch(() => {});
    } else if (teamId) {
      callTool('so_agency_summon_team', { team: teamId, mode: teamMode })
        .then((d) => {
          const body = d?.prompt || d?.text || '';
          if (!body) return;
          return api('/api/rules', {
            method: 'POST',
            body: JSON.stringify({ id: 'expert-mount-active', scope: ['*'], content: body, storage: 'project' }),
          }).catch(() => {});
        })
        .catch(() => {});
    }
    await deliverPrompt(prompt, label, $('#expert-wake-box'));
  });

  // ===== Tab 4: 规则 & 本地 Skill =====
  let localSkillsCache = [];
  function renderLocalSkills() {
    const t = L();
    const q = ($('#skill-q').value || '').trim().toLowerCase();
    const filtered = localSkillsCache.filter((s) => !q || String(s.slug || s.name || '').toLowerCase().includes(q));
    $('#skills-count').textContent = t.skillsUnit(localSkillsCache.length);
    const list = filtered.slice(0, 30);
    $('#skills-list').innerHTML = list.length
      ? list.map((s) => {
        const slug = s.slug || s.name;
        const src = s.scope || s.source || '';
        return `<div class="item">
          <div class="item-main">${esc(slug)}${src ? ` <span class="exp-badge">${esc(src)}</span>` : ''}</div>
          <button class="btn primary sm" data-inject="${esc(slug)}">${esc(t.inject)}</button>
        </div>`;
      }).join('')
      : `<div class="row-desc" style="padding:8px 0">${esc(t.emptySkills)}</div>`;
  }
  async function loadRules() {
    const t = L();
    const [rules, skills] = await Promise.all([
      api('/api/rules').catch(() => ({ rules: [] })),
      api('/api/skills/installed').catch(() => ({ global: [], project: [] })),
    ]);
    const rl = Array.isArray(rules.rules) ? rules.rules : (Array.isArray(rules) ? rules : []);
    $('#rules-count').textContent = t.rulesUnit(rl.length);
    $('#rules-list').innerHTML = rl.length
      ? rl.map((r) => `<div class="item"><span class="item-main">${esc(r.name || r.id || '')}</span><button class="btn danger sm" data-del="${esc(r.id || r.name || '')}">${esc(t.remove)}</button></div>`).join('')
      : `<div class="row-desc">${esc(t.emptyRules)}</div>`;
    const mergedSkills = Array.isArray(skills.items) ? skills.items
      : (Array.isArray(skills.skills) ? skills.skills : [...(skills.global || []), ...(skills.project || [])]);
    localSkillsCache = mergedSkills;
    renderLocalSkills();
  }
  bindClearBtn($('#skill-q'), $('#skill-clear'), renderLocalSkills);
  $('#rules-list').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-del]'); if (!b) return;
    try {
      await api('/api/rules/delete', { method: 'POST', body: JSON.stringify({ id: b.dataset.del }) });
      toast(L().ruleRemoved(b.dataset.del));
      loadRules();
    } catch (err) { toast(err.message); }
  });
  $('#skills-list').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-inject]'); if (!b) return;
    const slug = b.dataset.inject;
    try {
      const res = await api('/api/skills/install', {
        method: 'POST',
        body: JSON.stringify({ slug, source: 'local', scope: 'project', mode: 'session-inject' }),
      });
      const wake = res.wakeWord || res.wake || L().wakeCmd(slug);
      await deliverPrompt(wake, `@${slug}`, $('#wake-box'));
      loadRules();
    } catch (err) { toast(err.message); }
  });

  // ===== Tab 5: 实时状态 HUD =====
  async function loadStatus() {
    const t = L();
    const [board, orch, health, ledger, sess] = await Promise.all([
      api('/api/orch/live-board').catch(() => ({})),
      api('/api/orch/state').catch(() => ({})),
      api('/api/orch/health').catch(() => ({})),
      api('/api/orch/ledger').catch(() => ({})),
      api('/api/orch/xray/sessions?limit=3').catch(() => ({})),
    ]);
    const cfgProviders = Array.isArray(orch.config?.providers) ? orch.config.providers : [];
    const nameMap = new Map(cfgProviders.map((p) => [String(p.id), p.name || p.id]));
    const healthMap = (health.health && typeof health.health === 'object') ? health.health : (health.providers || health || {});
    updateHealthPill(cfgProviders, health);

    let providers;
    if (cfgProviders.length) {
      providers = cfgProviders
        .filter((p) => p.enabled !== false)
        .map((p) => {
          const h = healthMap[p.id] || {};
          return {
            id: p.id,
            name: p.name || p.id,
            priority: [1, 2, 3].includes(Number(p.priority)) ? Number(p.priority) : 2,
            state: h.state || h.status || (h.ok === false ? 'quarantined' : 'healthy'),
            score: h.score,
          };
        });
    } else {
      providers = Object.entries(healthMap)
        .filter(([, v]) => v && typeof v === 'object' && ('status' in v || 'state' in v || 'ok' in v || 'score' in v || 'consecutiveFails' in v))
        .map(([id, v]) => ({ id: v.providerId || id, name: nameMap.get(String(id)) || v.name || id, ...v }));
    }

    const totals = ledger.analytics?.totals || ledger.summary || ledger.today || ledger || {};
    const calls = totals.totalRuns ?? totals.calls ?? totals.totalCalls ?? totals.runs ?? 0;
    const savedTotal = Number(totals.estimatedSavedMainTokens ?? 0);
    const fmtTok = (n) => {
      const v = Number(n) || 0;
      if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
      if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
      return String(Math.round(v));
    };
    const okCount = providers.filter((p) => p.state === 'healthy' || p.status === 'healthy' || p.ok === true).length;
    $('#ledger-kpis').innerHTML = `
      <div class="kpi"><span class="row-desc">${esc(t.kpiHealth)}</span><b>${providers.length ? `${okCount}/${providers.length}` : '—'}</b></div>
      <div class="kpi"><span class="row-desc">${esc(t.kpiRuns)}</span><b>${esc(calls)}</b></div>
      <div class="kpi"><span class="row-desc">${esc(t.kpiSaved)}</span><b>${esc(fmtTok(savedTotal))}</b></div>`;

    const hourly = Array.isArray(ledger.analytics?.hourlyTimeline) ? ledger.analytics.hourlyTimeline : [];
    const chartEl = $('#ledger-chart');
    const trendMeta = $('#ledger-trend-meta');
    if (chartEl) {
      if (hourly.length) {
        const vals = hourly.map((h) => Math.max(0, Number(h.savedMainTokens || 0)));
        const maxV = Math.max(1, ...vals);
        const W = 396, H = 98, padX = 8, padTop = 10, padBot = 20;
        const innerW = W - padX * 2, innerH = H - padTop - padBot;
        const stepX = vals.length > 1 ? innerW / (vals.length - 1) : 0;
        const pts = vals.map((v, i) => ({
          x: padX + (vals.length > 1 ? i * stepX : innerW / 2),
          y: padTop + innerH - (v / maxV) * innerH,
          v, ts: hourly[i].ts, runs: hourly[i].runs || 0,
        }));
        const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        const areaPath = pts.length > 1
          ? `${linePath} L${pts[pts.length - 1].x.toFixed(1)},${(padTop + innerH).toFixed(1)} L${pts[0].x.toFixed(1)},${(padTop + innerH).toFixed(1)} Z`
          : '';
        const fmtHm = (ts) => {
          const d = new Date(Number(ts) || Date.now());
          return `${String(d.getHours()).padStart(2, '0')}:00`;
        };
        const dots = pts.map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.3" fill="var(--accent)"><title>${esc(t.trendTip(fmtHm(p.ts), fmtTok(p.v), p.runs))}</title></circle>`).join('');
        const hitRate = Number.isFinite(Number(totals.cacheHitRate)) ? Number(totals.cacheHitRate) : null;
        if (trendMeta) trendMeta.textContent = t.trendMeta(hitRate, fmtTok(maxV));
        chartEl.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" style="display:block;overflow:visible">
          <defs><linearGradient id="hgMiniArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--accent)" stop-opacity="0.38"/>
            <stop offset="100%" stop-color="var(--cyan)" stop-opacity="0.02"/>
          </linearGradient></defs>
          <line x1="${padX}" y1="${padTop + innerH}" x2="${W - padX}" y2="${padTop + innerH}" stroke="var(--border)" stroke-width="1"/>
          ${areaPath ? `<path d="${areaPath}" fill="url(#hgMiniArea)"/>` : ''}
          <path d="${linePath}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
          ${dots}
          <text x="${padX}" y="${H - 4}" fill="var(--muted)" font-size="9.5">${esc(fmtHm(pts[0].ts))}</text>
          <text x="${W - padX}" y="${H - 4}" text-anchor="end" fill="var(--muted)" font-size="9.5">${esc(fmtHm(pts[pts.length - 1].ts))}</text>
        </svg>`;
      } else {
        if (trendMeta) trendMeta.textContent = '';
        chartEl.innerHTML = `<div class="row-desc">${esc(t.emptyTrend)}</div>`;
      }
    }

    $('#health-list').innerHTML = providers.length
      ? providers.sort((a, b) => (a.priority || 2) - (b.priority || 2)).map((p) => {
        const st = p.state || p.status || 'healthy';
        const cls = st === 'healthy' ? 'ok' : (st === 'degraded' ? 'warn' : 'err');
        const label = p.name || p.id || 'provider';
        const prio = [1, 2, 3].includes(Number(p.priority)) ? Number(p.priority) : 2;
        const prioBtns = [1, 2, 3].map((n) =>
          `<button class="btn sm${n === prio ? ' primary' : ''}" data-prio-id="${esc(p.id)}" data-prio="${n}" title="${esc(t.prioTitle(n))}" style="padding:2px 6px;font-size:10px">P${n}</button>`
        ).join('');
        return `<div class="item"><span style="display:flex;align-items:center;gap:7px;min-width:0;flex:1 1 auto"><span class="dot ${cls}"></span><span class="item-main">${esc(label)}</span></span><span style="display:flex;align-items:center;gap:3px;flex:0 0 auto">${prioBtns}</span></div>`;
      }).join('')
      : `<div class="row-desc">${esc(t.emptyHealth)}</div>`;

    const runs = [...(board.activeRuns || []), ...(board.recentRuns || [])].slice(0, 5);
    $('#live-runs').innerHTML = runs.length
      ? runs.map((r) => `<div class="item"><span class="item-main">${esc(r.model || r.providerId || 'worker')}</span><span class="exp-badge">${esc(r.status || '')}</span></div>`).join('')
      : `<div class="row-desc">${esc(t.emptyRuns)}</div>`;

    const firstId = sess?.sessions?.[0]?.id;
    if (firstId) {
      const xr = await api(`/api/orch/xray?sessionId=${encodeURIComponent(firstId)}`).catch(() => null);
      if (xr) {
        $('#xray-kpis').innerHTML = `
          <div class="kpi"><span class="row-desc">${esc(t.kpiHookPct)}</span><b>${xr.breakdown?.hookPct ?? 0}%</b></div>
          <div class="kpi"><span class="row-desc">${esc(t.kpiDupReads)}</span><b>${xr.dupReads?.extraReads ?? 0}</b></div>
          <div class="kpi"><span class="row-desc">${esc(t.kpiCacheDrops)}</span><b>${xr.cacheDropsTotal ?? xr.cacheDrops?.length ?? 0}</b></div>`;
        $('#xray-tip').textContent = xr.suggestions?.[0] || '';
      }
    } else {
      $('#xray-kpis').innerHTML = '';
      $('#xray-tip').textContent = t.emptyXray;
    }
  }
  $('#btn-reload-status').addEventListener('click', async () => {
    const btn = $('#btn-reload-status');
    btn.disabled = true; btn.textContent = L().refreshing;
    try {
      await loadStatus();
      const now = new Date();
      toast(L().refreshedAt(`${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`));
    } catch (err) { toast(err.message); }
    finally { btn.disabled = false; btn.textContent = L().refresh; }
  });
  $('#health-list').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-prio-id]');
    if (!b) return;
    const id = b.dataset.prioId;
    const priority = Number(b.dataset.prio);
    try {
      await api('/api/orch/provider/priority', { method: 'POST', body: JSON.stringify({ id, priority }) });
      toast(L().prioSet(priority));
      loadStatus();
    } catch (err) { toast(err.message); }
  });
  setInterval(() => { if (!document.hidden && activeTab === 'status') loadStatus(); }, 10000);
  setInterval(() => { if (!document.hidden) syncLangFromServer(); }, 4000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncLangFromServer(); });

  // 初始化
  applyStaticI18n();
  syncLangFromServer();
  loadQuick();
  // 后台预加载专家/专家团计数，让顶栏微条立即显示真实数量
  loadMatrix(true);
})();
