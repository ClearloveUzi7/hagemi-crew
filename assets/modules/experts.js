// Extracted from stitu_console.html (Wave 3): Expert avatars, 442 HaGemi market & teams

/* ===== 符合哈基米角色调性的拟物/矢量职业徽章头像生成器（可合理复用角色原型） ===== */
const ROLE_ARCHETYPES = [
  {
    // 1. 架构师 / 系统设计 (蓝靛建筑蓝图徽标)
    match: /architect|system|backend|infra|cloud|distributed|架构|后端|系统|基础/,
    bg: ['#1e3a8a', '#3b82f6'],
    icon: `<path d="M12 22L22 16V8L12 2L2 8V16L12 22Z" stroke="#fff" stroke-width="1.8" fill="rgba(255,255,255,0.14)"/><path d="M12 22V12M22 8L12 12L2 8" stroke="#93c5fd" stroke-width="1.6"/>`,
  },
  {
    // 2. 前端 / UI / 视觉设计 (紫粉创意棱镜徽标)
    match: /frontend|ui|ux|design|css|web|visual|artist|前端|设计|视觉|交互|审美/,
    bg: ['#6d28d9', '#ec4899'],
    icon: `<rect x="4" y="4" width="16" height="16" rx="4" stroke="#fff" stroke-width="1.8" fill="rgba(255,255,255,0.14)"/><circle cx="9.5" cy="9.5" r="2" fill="#fbcfe8"/><path d="M4 16L9 11L13 15L16 12L20 16" stroke="#fff" stroke-width="1.6"/>`,
  },
  {
    // 3. 安全 / 审计 / 合规 / 法律 (翡翠盾牌守护徽标)
    match: /security|audit|legal|compliance|privacy|sec|安全|审计|合规|风控|法务/,
    bg: ['#065f46', '#10b981'],
    icon: `<path d="M12 21C12 21 19 17.5 19 11.5V5.5L12 3L5 5.5V11.5C5 17.5 12 21 12 21Z" stroke="#fff" stroke-width="1.8" fill="rgba(255,255,255,0.14)"/><path d="M9 12L11 14L15.5 9.5" stroke="#a7f3d0" stroke-width="1.9" stroke-linecap="round"/>`,
  },
  {
    // 4. AI / 算法 / 数据科学 (青蓝神经网络徽标)
    match: /ai|ml|data|llm|prompt|model|science|算法|数据|智能|模型|科研/,
    bg: ['#0e7490', '#06b6d4'],
    icon: `<circle cx="12" cy="12" r="3.2" fill="#fff"/><circle cx="5.5" cy="6.5" r="2" fill="#a5f3fc"/><circle cx="18.5" cy="6.5" r="2" fill="#a5f3fc"/><circle cx="5.5" cy="17.5" r="2" fill="#a5f3fc"/><circle cx="18.5" cy="17.5" r="2" fill="#a5f3fc"/><path d="M7.2 7.8L10 10.2M16.8 7.8L14 10.2M7.2 16.2L10 13.8M16.8 16.2L14 13.8" stroke="#fff" stroke-width="1.5"/>`,
  },
  {
    // 5. 测试 / 运维 / 性能 / QA (琥珀齿轮与仪表徽标)
    match: /test|qa|devops|perf|sre|ops|debug|测试|运维|性能|排错|质量/,
    bg: ['#92400e', '#f59e0b'],
    icon: `<circle cx="12" cy="12" r="4" stroke="#fff" stroke-width="1.8" fill="rgba(255,255,255,0.14)"/><path d="M12 3V5.5M12 18.5V21M3 12H5.5M18.5 12H21M5.6 5.6L7.4 7.4M16.6 16.6L18.4 18.4M18.4 5.6L16.6 7.4M7.4 16.6L5.6 18.4" stroke="#fde68a" stroke-width="1.8" stroke-linecap="round"/>`,
  },
  {
    // 6. 产品 / 商业 / 增长 / 写作 (玫瑰金罗盘与星标)
    match: /product|growth|market|writer|content|pm|ceo|产品|增长|运营|营销|文案|商业/,
    bg: ['#9f1239', '#f43f5e'],
    icon: `<polygon points="12,3 14.6,9 21,9.6 16.1,13.9 17.6,20.2 12,16.8 6.4,20.2 7.9,13.9 3,9.6 9.4,9" stroke="#fff" stroke-width="1.7" fill="rgba(255,255,255,0.16)"/>`,
  },
];

function avatarSVG(seed, extraText = '') {
  const hay = `${seed} ${extraText}`.toLowerCase();
  let arch = ROLE_ARCHETYPES.find(a => a.match.test(hay));
  if (!arch) {
    let h = 0;
    for (let i = 0; i < hay.length; i++) h = (h * 31 + hay.charCodeAt(i)) | 0;
    arch = ROLE_ARCHETYPES[Math.abs(h) % ROLE_ARCHETYPES.length];
  }
  const gid = 'av_' + Math.abs(hay.split('').reduce((a, c) => ((a << 5) - a + c.charCodeAt(0)) | 0, 0));
  return `<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id="${gid}" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${arch.bg[0]}"/><stop offset="100%" stop-color="${arch.bg[1]}"/>
    </linearGradient></defs>
    <rect width="24" height="24" rx="6" fill="url(#${gid})"/>
    ${arch.icon}
  </svg>`;
}

const EXPERT_AVATARS = {
  'testing-accessibility-auditor': '/branding/testing/testing-accessibility-auditor.jpg',
  'testing-api-tester': '/branding/testing/testing-api-tester.jpg',
  'testing-embedded-qa-engineer': '/branding/testing/testing-embedded-qa-engineer.jpg',
  'testing-evidence-collector': '/branding/testing/testing-evidence-collector.jpg',
  'testing-performance-benchmarker': '/branding/testing/testing-performance-benchmarker.jpg',
  'testing-reality-checker': '/branding/testing/testing-reality-checker.jpg',
  'testing-test-automation-engineer': '/branding/testing/testing-test-automation-engineer.jpg',
  'testing-test-results-analyzer': '/branding/testing/testing-test-results-analyzer.jpg',
  'testing-tool-evaluator': '/branding/testing/testing-tool-evaluator.jpg',
  'testing-workflow-optimizer': '/branding/testing/testing-workflow-optimizer.jpg',
};

function avatarNode(seed, extraText = '') {
  const src = EXPERT_AVATARS[seed];
  if (!src) return avatarSVG(seed, extraText);
  return `<img src="${src}" alt="" loading="lazy" decoding="async" data-av-seed="${esc(seed)}" data-av-text="${esc(extraText)}" onerror="avatarFallback(this)">`;
}

function avatarFallback(img) {
  const seed = img.dataset.avSeed || '';
  const text = img.dataset.avText || '';
  img.parentNode.innerHTML = avatarSVG(seed, text);
}

fetch('/api/avatars').then(r => r.json()).then(d => {
  if (!d || !d.avatars) return;
  Object.assign(EXPERT_AVATARS, d.avatars);
  if (typeof ALL_EXPERTS_CACHE !== 'undefined' && ALL_EXPERTS_CACHE.length) renderExpertCards();
  if (typeof DRAWER_EXPERT !== 'undefined' && DRAWER_EXPERT) {
    $('#drawer-avatar').innerHTML = avatarNode(DRAWER_EXPERT.slug, `${DRAWER_EXPERT.name} ${DRAWER_EXPERT.div || ''}`);
  }
}).catch(() => {});

const DOMAIN_LABELS = {
  'azure-orbit': '原生模型菜单',
  'external-orchestrator': '沙箱执行器',
  'agy-agency-agents': '哈基米大队',
  'auto-continue': '续跑保障器',
};
function domainLabel(src) { return DOMAIN_LABELS[src] || src; }

const API = {
  async j(path, opts = {}) {
    const r = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
    const text = await r.text();
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
    if (!r.ok) throw Object.assign(new Error(data.error || ('HTTP ' + r.status)), { status: r.status, data });
    return data;
  },
  health: () => API.j('/api/health'),
  tools: () => API.j('/api/tools'),
  callTool: (name, args, traceId) => API.j('/api/tool', { method: 'POST', body: JSON.stringify({ name, args, traceId }) }),
  traces: () => API.j('/api/traces'),
  preset: (preset) => API.j('/api/preset', { method: 'POST', body: JSON.stringify({ preset }) }),
  rules: () => API.j('/api/rules'),
  addRule: (rule) => API.j('/api/rules', { method: 'POST', body: JSON.stringify(rule) }),
  fuseCheck: (payload) => API.j('/api/fuse-check', { method: 'POST', body: JSON.stringify(payload) }),
  acState: () => API.j('/api/autocontinue/state'),
  acToggle: () => API.j('/api/autocontinue/toggle', { method: 'POST', body: '{}' }),
  acRacToggle: (enabled) => API.j('/api/autocontinue/resume-after-compact', { method: 'POST', body: JSON.stringify({ enabled }) }),
  skillsSearch: (q, limit = 60, model = '', translate = false, eco = 'skills') =>
    API.j(`/api/skills/search?q=${encodeURIComponent(q)}&limit=${limit}${model ? `&model=${encodeURIComponent(model)}` : ''}${translate ? '&translate=1' : ''}&eco=${encodeURIComponent(eco || 'skills')}`),
  skillsRepoMeta: (source) => API.j(`/api/skills/repo-meta?source=${encodeURIComponent(source || '')}`),
  skillDescs: (ids) => API.j(`/api/skills/descs?ids=${encodeURIComponent((ids || []).join(','))}`),
  skillPretranslate: (items) => API.j('/api/skills/pretranslate', { method: 'POST', body: JSON.stringify({ items }) }),
  skillsInstall: (payload) => API.j('/api/skills/install', { method: 'POST', body: JSON.stringify(payload) }),
  skillsUninstall: (payload) => API.j('/api/skills/uninstall', { method: 'POST', body: JSON.stringify(payload) }),
  skillsInstalled: (cwd) => API.j(`/api/skills/installed?cwd=${encodeURIComponent(cwd || '')}`),
  skillsStars: (repos) => API.j(`/api/skills/stars?repos=${encodeURIComponent((repos || []).join(','))}`),
  skillsReadme: (source, slug) => API.j(`/api/skills/readme?source=${encodeURIComponent(source || '')}&slug=${encodeURIComponent(slug || '')}`),
  skillsImportCustom: (payload) => API.j('/api/skills/import-custom', { method: 'POST', body: JSON.stringify(payload) }),
  projectsList: () => API.j('/api/projects'),
  translateCards: (items, model = '', provider = '', targetLang = 'zh') => API.j('/api/skills/translate-cards', { method: 'POST', body: JSON.stringify({ items, model, provider, targetLang }) }),
  promptOptimize: (payload) => API.j('/api/prompt/optimize', { method: 'POST', body: JSON.stringify(payload) }),
  promptPlayground: (payload) => API.j('/api/prompt/playground', { method: 'POST', body: JSON.stringify(payload) }),
  orchState: () => API.j('/api/orch/state'),
  orchMasterSwitch: (enabled) => API.j('/api/orch/master-switch', { method: 'POST', body: JSON.stringify({ enabled: !!enabled }) }),
  orchProviderSave: (payload) => API.j('/api/orch/provider', { method: 'POST', body: JSON.stringify(payload) }),
  orchProviderToggle: (id, enabled) => API.j('/api/orch/provider/toggle', { method: 'POST', body: JSON.stringify({ id, enabled: !!enabled }) }),
  orchProviderDelete: (id) => API.j('/api/orch/provider/delete', { method: 'POST', body: JSON.stringify({ id }) }),
  orchProviderTest: (provider, model) => API.j('/api/orch/provider/test', { method: 'POST', body: JSON.stringify({ provider, model }) }),
  orchProviderTestModels: (provider) => API.j('/api/orch/provider/test-models', { method: 'POST', body: JSON.stringify({ provider }) }),
  orchProviderFetchModels: (id) => API.j('/api/orch/provider/models', { method: 'POST', body: JSON.stringify({ id }) }),
  orchSaveRole: (payload) => API.j('/api/orch/routing/profile', { method: 'POST', body: JSON.stringify(payload) }),
  orchDeleteRole: (role) => API.j('/api/orch/routing/profile/delete', { method: 'POST', body: JSON.stringify({ role }) }),
  orchSaveSettings: (payload) => API.j('/api/orch/settings', { method: 'POST', body: JSON.stringify(payload) }),
  orchReinforce: (modeOrEnabled) => API.j('/api/orch/reinforce', {
    method: 'POST',
    body: JSON.stringify(typeof modeOrEnabled === 'string'
      ? { mode: modeOrEnabled, enabled: modeOrEnabled !== 'off' }
      : { enabled: !!modeOrEnabled }),
  }),
  orchRunDetail: (id) => API.j('/api/orch/run?id=' + encodeURIComponent(id)),
  orchBreakerReset: (id) => API.j('/api/orch/breaker/reset', { method: 'POST', body: JSON.stringify({ id }) }),
  orchBreakerResetAll: () => API.j('/api/orch/breaker/reset', { method: 'POST', body: JSON.stringify({ all: true }) }),
  orchPlayground: (payload) => API.j('/api/orch/playground', { method: 'POST', body: JSON.stringify(payload) }),
  orchClearRuns: () => API.j('/api/orch/runs/clear', { method: 'POST', body: '{}' }),
  orchArchiveRuns: (ids) => API.j('/api/orch/runs/archive', { method: 'POST', body: JSON.stringify({ ids }) }),
  orchUnarchiveRuns: (ids) => API.j('/api/orch/runs/unarchive', { method: 'POST', body: JSON.stringify({ ids }) }),
  orchDeleteRuns: (ids) => API.j('/api/orch/runs/delete', { method: 'POST', body: JSON.stringify({ ids }) }),
  orchClearArchived: () => API.j('/api/orch/runs/clear-archived', { method: 'POST', body: '{}' }),
  orchRunAbort: (runId, reason = '') => API.j('/api/orch/run/abort', { method: 'POST', body: JSON.stringify({ runId, reason }) }),
  orchRunRollback: (runId, force = false) => API.j('/api/orch/run/rollback', { method: 'POST', body: JSON.stringify({ runId, force }) }),
  orchSaveRouting: (payload) => API.j('/api/orch/routing', { method: 'POST', body: JSON.stringify(payload) }),
  orchSavePricing: (id, pricing) => API.j('/api/orch/provider/pricing', { method: 'POST', body: JSON.stringify({ id, pricing }) }),
  orbitState: () => API.j('/api/orbit/state'),
  orbitUpdateModel: (payload) => API.j('/api/orbit/native/update', { method: 'POST', body: JSON.stringify(payload) }),
  orbitRefreshMenu: () => API.j('/api/orbit/native/refresh', { method: 'POST', body: '{}' }),
  orbitProbeModel: (name) => API.j('/api/orbit/native/probe', { method: 'POST', body: JSON.stringify({ name }) }),
  orbitGenerateBat: (action, resourcesDir = '') => API.j('/api/orbit/patch/generate-bat', { method: 'POST', body: JSON.stringify({ action, resourcesDir }) }),
  orbitOpenFile: () => API.j('/api/orbit/open-custom-models', { method: 'POST', body: '{}' }),
  orbitSyncFromOrch: () => API.j('/api/orbit/sync-orchestrator', { method: 'POST', body: JSON.stringify({ removeDemos: true, alsoMountModels: true }) }),
  orbitPruneOrphans: () => API.j('/api/orbit/native/prune-orphans', { method: 'POST', body: '{}' }),
  orbitCleanDemos: () => API.j('/api/orbit/native/clean-demos', { method: 'POST', body: '{}' }),
  expertPin: (kind, slug, pinned) => API.j('/api/pin', { method: 'POST', body: JSON.stringify({ kind, slug, pinned: !!pinned }) }),
  teamDelete: (id) => API.j(`/api/teams/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  // 哈基米矩阵深度融合接口（直连上游 data layer，保留 MCP fallback）
  expertsList: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.query) qs.set('query', params.query);
    if (params.division) qs.set('division', params.division);
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    return API.j('/api/experts' + (qs.toString() ? '?' + qs.toString() : ''));
  },
  expertDetail: (slug, locale = 'zh') => API.j(`/api/experts/${encodeURIComponent(slug)}?locale=${encodeURIComponent(locale)}`),
  expertToggle: (slug, enabled) => API.j(`/api/experts/${encodeURIComponent(slug)}/toggle`, { method: 'POST', body: JSON.stringify({ enabled: !!enabled }) }),
  expertDivisionToggle: (division, enabled) => API.j('/api/experts/division-toggle', { method: 'POST', body: JSON.stringify({ division, enabled: !!enabled }) }),
  expertBindModel: (slug, providerId, model) => API.j(`/api/experts/${encodeURIComponent(slug)}/model`, { method: 'POST', body: JSON.stringify({ providerId: providerId || '', model: model || '' }) }),
  expertDelete: (slug) => API.j(`/api/experts/custom/${encodeURIComponent(slug)}`, { method: 'DELETE' }),
  providersList: () => API.j('/api/providers'),
  providerSave: (payload) => API.j('/api/providers', { method: 'POST', body: JSON.stringify(payload) }),
};


/* ===== 442 哈基米市场（全量可滑动浏览 + 语义职业头像 + 挂载会话 + 一键召唤复制剪贴板兜底） ===== */
let DRAWER_EXPERT = null;
let ALL_EXPERTS_CACHE = [];
let DISPLAYED_EXPERT_LIMIT = 48;
let EXPERT_CN_TRANS = {};

window._AGENCY_EVAL_INDEX = window._AGENCY_EVAL_INDEX || null;
(async function loadAgencyEvalIndex() {
  try {
    const r = await fetch('/api/agency/eval-index').then(x => x.json());
    if (r && r.entries) {
      window._AGENCY_EVAL_INDEX = r.entries;
      if (typeof renderExpertCards === 'function' && ALL_EXPERTS_CACHE?.length) renderExpertCards();
    }
  } catch {}
})();
function renderExpertCards() {
  const box = $('#expert-results');
  const slice = ALL_EXPERTS_CACHE.slice(0, DISPLAYED_EXPERT_LIMIT);
  $('#expert-count-badge').textContent = `已加载 ${slice.length} / ${ALL_EXPERTS_CACHE.length} 位`;
  const isEn = (typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en');
  box.innerHTML = slice.map((e, idx) => {
    const slug = e.slug || e.id || e.name || '';
    const nm = isEn ? (e.nameEn || e.name || e.title || slug) : (e.name || e.title || slug);
    const divLabel = isEn ? (e.divisionEn || e.division || '') : (e.divisionZh || e.division || '');
    const rawDesc = isEn
      ? (e.descriptionEn || e.description || e.summary || (divLabel ? `Division: ${divLabel}` : slug))
      : (e.description || e.summary || (divLabel ? `所属领域：${divLabel}` : slug));
    const desc = isEn ? rawDesc : (EXPERT_CN_TRANS[slug] || rawDesc);
    const isEnabled = e.enabled !== false;
    const evLocal = window._AGENCY_EVAL_INDEX?.[slug];
    const grade = e.evalGrade || evLocal?.grade || '';
    const scoreVal = e.evalScore ?? evLocal?.mean ?? evLocal?.worstTotal;
    const gradeCls = grade === 'S' || grade === 'A' ? 'ok' : (grade === 'B' ? 'ice' : (grade === 'C' ? 'warn' : (grade ? 'err' : '')));
    const boundM = (e.modelBinding && e.modelBinding.model) || STITU_STORE.expertModelMap[slug] || '';
    const badges = [
      grade ? `<span class="tag ${gradeCls}" title="行为纪律测评等级">${esc(grade)}级${scoreVal != null ? ' ' + esc(scoreVal) : ''}</span>` : '',
      !isEnabled ? '<span class="tag err">已停用</span>' : '',
      e.needsTools ? '<span class="tag violet">需工具</span>' : '',
      boundM ? `<span class="tag ice" title="专属绑定模型">${esc(boundM)}</span>` : '',
    ].filter(Boolean).join('');
    return `<div class="agent-card" data-open-expert="${esc(slug)}" data-eidx="${idx}" style="flex-direction:column;gap:8px;${isEnabled ? '' : 'opacity:.62;'}">
      <div style="display:flex;gap:11px;align-items:flex-start">
        <div class="agent-avatar">${avatarNode(slug, `${nm} ${divLabel}`)}</div>
        <div class="agent-info">
          <div class="agent-name" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">${esc(nm)}${badges}</div>
          <div class="agent-slug">${esc(slug)} ${divLabel ? `· ${esc(divLabel)}` : ''}</div>
          <div class="agent-desc">${esc(desc)}</div>
        </div>
      </div>
      <div style="display:flex;gap:5px;padding-top:6px;border-top:1px solid var(--border);flex-wrap:wrap;margin-top:auto" onclick="event.stopPropagation()">
        <button class="btn primary" style="padding:3px 8px;font-size:11px;flex:1" data-exp-clip="${esc(slug)}" data-exp-nm="${esc(nm)}">一键召唤(复制)</button>
        <button class="btn ghost" style="padding:3px 8px;font-size:11px" data-exp-mount="${esc(slug)}" data-exp-nm="${esc(nm)}">挂载会话</button>
        <button class="btn ghost" style="padding:3px 8px;font-size:11px" data-exp-toggle="${esc(slug)}" data-exp-enabled="${isEnabled ? '1' : '0'}">${isEnabled ? '停用' : '启用'}</button>
        ${e.isCustom ? `<button class="btn ghost" style="padding:3px 8px;font-size:11px;color:var(--err,#f87171)" data-exp-del="${esc(slug)}" data-exp-nm="${esc(nm)}">删除</button>` : ''}
      </div>
    </div>`;
  }).join('');
  $$('[data-open-expert]').forEach(card => card.addEventListener('click', () => {
    const raw = slice[Number(card.dataset.eidx)] || {};
    openExpertDrawer({
      ...raw,
      slug: raw.slug || card.dataset.openExpert,
      name: raw.name || raw.title || card.dataset.openExpert,
      desc: raw.description || raw.summary || '',
      div: raw.divisionZh || raw.division || '',
    });
  }));
  $$('[data-exp-toggle]').forEach(btn => btn.addEventListener('click', async () => {
    const slug = btn.dataset.expToggle;
    const nextEnabled = btn.dataset.expEnabled !== '1';
    btn.disabled = true;
    try {
      await API.expertToggle(slug, nextEnabled);
      const hit = ALL_EXPERTS_CACHE.find(x => x.slug === slug);
      if (hit) hit.enabled = nextEnabled;
      renderExpertCards();
      toast(`哈基米 [${slug}] 已${nextEnabled ? '启用' : '停用'}`);
    } catch (e) {
      toast(`启停失败：${e.message}`, 'err');
      btn.disabled = false;
    }
  }));
  $$('[data-exp-del]').forEach(btn => btn.addEventListener('click', async () => {
    const slug = btn.dataset.expDel;
    const nm = btn.dataset.expNm;
    btn.disabled = true;
    try {
      await API.expertDelete(slug);
      ALL_EXPERTS_CACHE = ALL_EXPERTS_CACHE.filter(x => x.slug !== slug);
      renderExpertCards();
      toast(`已删除自定义哈基米【${nm}】`);
    } catch (e) {
      toast(`删除失败：${e.message}`, 'err');
      btn.disabled = false;
    }
  }));

  $$('[data-exp-clip]').forEach(btn => btn.addEventListener('click', async () => {
    const slug = btn.dataset.expClip;
    const nm = btn.dataset.expNm;
    btn.disabled = true;
    try {
      const r = await API.callTool('so_agency_summon_expert', { expert: slug });
      const txt = extractText(r.result);
      let promptBody = txt;
      try {
        const parsed = JSON.parse(txt);
        promptBody = parsed.prompt || parsed.text || txt;
      } catch {}
      const clipText = `请以哈基米【${nm}】(${slug}) 的身份与规范为我执行当前任务：\n\n${promptBody}`;
      await copyToClipboard(clipText);
      toast(`已复制哈基米【${nm}】召唤指令到剪贴板，直接 Ctrl+V 粘贴到对话框即可！`);
    } catch (e) {
      const fallback = `召唤哈基米 @${slug}（${nm}）：请按照该领域哈基米的最佳实践协助我处理当前任务。`;
      await copyToClipboard(fallback);
      toast(`已复制快捷召唤语到剪贴板：@${slug}`);
    } finally {
      btn.disabled = false;
    }
  }));

  $$('[data-exp-mount]').forEach(btn => btn.addEventListener('click', async () => {
    const slug = btn.dataset.expMount;
    const nm = btn.dataset.expNm;
    await API.addRule({
      id: `expert-mount-${slug}`,
      scope: ['*'],
      content: `[已挂载会话哈基米：${nm} (${slug})] 处理相关问题时优先遵循该哈基米的架构与审查标准。`,
      storage: 'project',
    });
    loadRules();
    toast(`已将哈基米【${nm}】挂载到「哈基米与规则 → 当前项目规则库」，后续派工自动注入！`);
  }));

  const moreBtn = $('#btn-expert-load-more');
  if (DISPLAYED_EXPERT_LIMIT < ALL_EXPERTS_CACHE.length) {
    moreBtn.style.display = 'inline-flex';
    moreBtn.textContent = `加载更多哈基米（还有 ${ALL_EXPERTS_CACHE.length - DISPLAYED_EXPERT_LIMIT} 位）↓`;
  } else {
    moreBtn.style.display = 'none';
  }
}

async function loadExpertsCatalog(query = '', division = '', initialLimit = 60) {
  const box = $('#expert-results');
  box.innerHTML = '<div class="muted">正在检索哈基米库…</div>';
  try {
    let effectiveQ = query;
    let list = [];
    let txt = '';
    // 优先走原生透传 /api/experts（带测评等级/启用态/工具边界/绑定模型完整字段）
    try {
      const apiRes = await API.expertsList({ query: effectiveQ, division, pageSize: 500 });
      if (apiRes && Array.isArray(apiRes.items)) {
        list = apiRes.items;
        list.forEach(item => {
          if (item.modelBinding && item.modelBinding.model && !STITU_STORE.expertModelMap[item.slug]) {
            dispatchAction('BIND_EXPERT_MODEL', { slug: item.slug, model: item.modelBinding.model });
          }
        });
      }
    } catch {}

    if (!list.length) {
      const params = { limit: 500 };
      if (effectiveQ) params.query = effectiveQ;
      if (division) params.division = division;
      let r = await API.callTool('so_agency_search_experts', params);
      txt = extractText(r.result);
      try {
        const parsed = JSON.parse(txt);
        list = parsed.experts || parsed.results || parsed.items || (Array.isArray(parsed) ? parsed : []);
      } catch {}
    }

    if (!list.length && effectiveQ && /[\u4e00-\u9fa5]/.test(effectiveQ)) {
      const model = $('#expert-ai-model')?.value || '';
      const gen = await API.callTool('so_worker_generate', {
        prompt: `Translate this Chinese role/skill search query into 1-2 English keywords for searching developer/designer agent personas. Output ONLY English words.\nQuery: ${effectiveQ}`,
        provider: 'local-gateway',
        ...(model ? { model } : {}),
        maxTokens: 24,
      });
      const enKw = extractText(gen.result).replace(/[^a-zA-Z\s-]/g, '').trim();
      if (enKw) {
        try {
          const apiRes2 = await API.expertsList({ query: enKw, pageSize: 500 });
          if (apiRes2 && Array.isArray(apiRes2.items)) list = apiRes2.items;
        } catch {}
        if (!list.length) {
          const r2 = await API.callTool('so_agency_search_experts', { query: enKw, limit: 500 });
          txt = extractText(r2.result);
          try {
            const parsed = JSON.parse(txt);
            list = parsed.experts || parsed.results || parsed.items || (Array.isArray(parsed) ? parsed : []);
          } catch {}
        }
      }
    }

    if (!list.length) {
      $('#expert-count-badge').textContent = '0 条匹配';
      box.innerHTML = `<pre class="term" style="grid-column:1/-1">${esc(txt || '暂无匹配哈基米')}</pre>`;
      $('#btn-expert-load-more').style.display = 'none';
      return;
    }
    ALL_EXPERTS_CACHE = list;
    DISPLAYED_EXPERT_LIMIT = Math.min(initialLimit, list.length);
    renderExpertCards();
  } catch (e) {
    box.innerHTML = `<div class="tag err">${esc(e.message)}</div>`;
  }
}

$('#btn-translate-experts')?.addEventListener('click', async () => {
  const slice = ALL_EXPERTS_CACHE.slice(0, Math.min(DISPLAYED_EXPERT_LIMIT, 20));
  if (!slice.length) return;
  const model = $('#expert-ai-model')?.value || '';
  toast(`正在调用 ${model || '默认模型'} 翻译当前哈基米卡片…`);
  const items = slice.map(e => ({ id: e.slug || e.name, text: e.description || e.summary || e.name }));
  const res = await API.translateCards(items, model);
  Object.assign(EXPERT_CN_TRANS, res.translations || {});
  renderExpertCards();
  toast('哈基米卡片中文翻译完成');
});

$('#btn-expert-load-more').addEventListener('click', () => {
  DISPLAYED_EXPERT_LIMIT = Math.min(DISPLAYED_EXPERT_LIMIT + 60, ALL_EXPERTS_CACHE.length);
  renderExpertCards();
});
$('#btn-load-all-experts').addEventListener('click', () => {
  DISPLAYED_EXPERT_LIMIT = ALL_EXPERTS_CACHE.length || 500;
  if (!ALL_EXPERTS_CACHE.length) loadExpertsCatalog('', '', 500);
  else renderExpertCards();
});
$('#btn-search').addEventListener('click', () => loadExpertsCatalog($('#expert-q').value.trim(), '', 60));
$$('[data-quick-div]').forEach(b => b.addEventListener('click', () => {
  $('#expert-q').value = '';
  loadExpertsCatalog('', b.dataset.quickDiv, 60);
}));

function renderDrawerEvalAndBoundary(detail) {
  const needsTools = detail?.needsTools;
  $('#drawer-tool-boundary').textContent = needsTools === true
    ? '工具边界：需要工具（文件/终端/检索权限）'
    : (needsTools === false ? '工具边界：纯思考只读（无需外部工具）' : `工具边界：${detail?.tools || detail?.toolBoundary || '只读/受限默认'}`);
  const ev = detail?.evaluation || {};
  const evLocal = window._AGENCY_EVAL_INDEX?.[slug];
  const grade = ev.grade || detail?.evalGrade || evLocal?.grade || '';
  const score = ev.score ?? detail?.evalScore ?? evLocal?.mean ?? evLocal?.worstTotal;
  const qCount = ev.questions ?? detail?.evalQuestions;
  const strikes = ev.strikes ?? detail?.evalStrikes;
  if (grade) {
    $('#drawer-eval-score').textContent = `行为纪律测评：${grade}级${score != null ? `（得分 ${score}）` : ''}${qCount != null ? ` · ${qCount}题` : ''}${strikes ? ` · 违规${strikes}` : ''}`;
  } else {
    $('#drawer-eval-score').textContent = `行为纪律测评：${detail?.disciplineScore || detail?.evalScore || '已校准'}`;
  }
}

async function openExpertDrawer(exp) {
  DRAWER_EXPERT = exp;
  STITU_STORE.activeExpert = exp.slug;
  $('#drawer-avatar').innerHTML = avatarNode(exp.slug, `${exp.name} ${exp.div || ''}`);
  $('#drawer-name').textContent = exp.name;
  $('#drawer-slug').textContent = exp.slug;
  $('#drawer-desc').textContent = exp.desc || '';
  renderDrawerEvalAndBoundary(exp);
  const storedModel = STITU_STORE.expertModelMap[exp.slug] || exp.modelBinding?.model || '';
  if ($('#drawer-bind-model')) $('#drawer-bind-model').value = storedModel;
  const hist = STITU_STORE.sessionsByTarget['expert:' + exp.slug] || [];
  if ($('#drawer-session-out')) {
    $('#drawer-session-out').textContent = hist.length
      ? hist.map(h => `[问] ${h.q}\n[答] ${h.a}`).join('\n\n---\n\n')
      : '// 独立会话记录将显示在此';
  }
  $('#drawer-raw').textContent = '// 正在拉取哈基米完整档案…';
  $('#expert-drawer').classList.add('open');
  try {
    let detail = null;
    try {
      detail = await API.expertDetail(exp.slug, CUR_LANG === 'en' ? 'en' : 'zh');
    } catch {}
    if (detail && (detail.prompt || detail.slug)) {
      DRAWER_EXPERT = { ...exp, ...detail };
      renderDrawerEvalAndBoundary(DRAWER_EXPERT);
      if (detail.modelBinding?.model && $('#drawer-bind-model') && !$('#drawer-bind-model').value) {
        $('#drawer-bind-model').value = detail.modelBinding.model;
        dispatchAction('BIND_EXPERT_MODEL', { slug: exp.slug, model: detail.modelBinding.model });
      }
      $('#drawer-raw').textContent = detail.prompt || JSON.stringify(detail, null, 2);
    } else {
      const r = await API.callTool('so_agency_get_expert', { expert: exp.slug });
      $('#drawer-raw').textContent = extractText(r.result) || JSON.stringify(r, null, 2);
    }
  } catch (e) {
    $('#drawer-raw').textContent = e.message;
  }
}

$('#btn-close-drawer').addEventListener('click', () => $('#expert-drawer').classList.remove('open'));
$('#expert-drawer').addEventListener('click', (e) => { if (e.target.id === 'expert-drawer') $('#expert-drawer').classList.remove('open'); });
$('#btn-drawer-use-cockpit').addEventListener('click', () => {
  if (!DRAWER_EXPERT) return;
  $('#flow-slug').value = DRAWER_EXPERT.slug;
  const boundModel = localStorage.getItem(`stitu_exp_model_${DRAWER_EXPERT.slug}`) || '';
  if (boundModel && $('#flow-model')) $('#flow-model').value = boundModel;
  const lastSession = ($('#drawer-session-out')?.textContent || '').trim();
  if (lastSession && !lastSession.startsWith('//') && $('#flow-task') && !$('#flow-task').value.trim()) {
    $('#flow-task').value = lastSession.slice(0, 1600);
  }
  $('#expert-drawer').classList.remove('open');
  switchPerspective('cockpit');
  toast(`已指派哈基米 [${DRAWER_EXPERT.slug}]${boundModel ? '（模型:' + boundModel + '）' : ''}到执行控制台 Step 02`);
});
$('#btn-drawer-summon-clip').addEventListener('click', async () => {
  if (!DRAWER_EXPERT) return;
  const r = await API.callTool('so_agency_summon_expert', { expert: DRAWER_EXPERT.slug });
  const txt = extractText(r.result);
  let promptBody = txt;
  try { const parsed = JSON.parse(txt); promptBody = parsed.prompt || parsed.text || txt; } catch {}
  await copyToClipboard(`请以哈基米【${DRAWER_EXPERT.name}】(${DRAWER_EXPERT.slug}) 的身份与规范执行任务：\n\n${promptBody}`);
  toast(`已复制【${DRAWER_EXPERT.name}】完整召唤提示词到剪贴板，去对话框 Ctrl+V 粘贴即可！`);
});
$('#btn-drawer-mount-session').addEventListener('click', async () => {
  if (!DRAWER_EXPERT) return;
  await API.addRule({
    id: `expert-mount-${DRAWER_EXPERT.slug}`,
    scope: ['*'],
    content: `[已挂载会话哈基米：${DRAWER_EXPERT.name} (${DRAWER_EXPERT.slug})] 处理相关问题时遵循该哈基米方法论。`,
    storage: 'project',
  });
  loadRules();
  toast(`已将【${DRAWER_EXPERT.name}】挂载到当前会话规则`);
});
$('#btn-drawer-to-prompt')?.addEventListener('click', () => {
  if (!DRAWER_EXPERT) return;
  const rawDef = $('#drawer-raw').textContent || DRAWER_EXPERT.desc || DRAWER_EXPERT.name;
  $('#po-raw-input').value = `基于哈基米【${DRAWER_EXPERT.name}】(${DRAWER_EXPERT.slug}) 的方法论编译任务指令：\n${rawDef.slice(0, 1200)}`;
  $('#po-template').value = 'agy-expert';
  $('#expert-drawer').classList.remove('open');
  switchPerspective('prompt');
  toast(`已将哈基米【${DRAWER_EXPERT.name}】档案送入提示词优化！`);
});
$('#btn-drawer-bind-model')?.addEventListener('click', async () => {
  if (!DRAWER_EXPERT) return;
  const model = ($('#drawer-bind-model')?.value || '').trim();
  dispatchAction('BIND_EXPERT_MODEL', { slug: DRAWER_EXPERT.slug, model });
  let providerId = STITU_STORE.defaultProvider || ($('#team-exec-provider')?.value || '').trim();
  if (model && !providerId) {
    try {
      const pRes = await API.providersList();
      providerId = pRes?.items?.[0]?.id || '';
    } catch {}
  }
  try {
    await API.expertBindModel(DRAWER_EXPERT.slug, model ? providerId : '', model);
    const hit = ALL_EXPERTS_CACHE.find(x => x.slug === DRAWER_EXPERT.slug);
    if (hit) hit.modelBinding = model && providerId ? { providerId, model } : null;
    renderExpertCards();
    toast(model ? `已为【${DRAWER_EXPERT.name}】绑定模型：${model}` : `已清除【${DRAWER_EXPERT.name}】专属模型绑定`);
  } catch (e) {
    toast(`本地已记录模型，后端同步失败：${e.message}`, 'err');
  }
});
$('#btn-drawer-session-send')?.addEventListener('click', async () => {
  if (!DRAWER_EXPERT) return;
  const q = ($('#drawer-session-input')?.value || '').trim();
  if (!q) { toast('请先输入对该哈基米的专项问题', 'err'); return; }
  const injectRules = !!$('#drawer-inject-rules')?.checked;
  const boundModel = STITU_STORE.expertModelMap[DRAWER_EXPERT.slug] || ($('#expert-ai-model')?.value || '');
  const hist = STITU_STORE.sessionsByTarget['expert:' + DRAWER_EXPERT.slug] || [];
  const ctxPrefix = hist.slice(-3).map(h => `前情问：${h.q}\n前情答：${String(h.a).slice(0, 300)}`).join('\n');
  const fullTask = `${ctxPrefix ? ctxPrefix + '\n\n' : ''}当前问题（注入避坑规则:${injectRules ? '是' : '否'}）：${q}`;
  $('#drawer-session-out').textContent = '// 正在和这位哈基米单独沟通…';
  try {
    let out = '';
    const providerId = STITU_STORE.defaultProvider || '';
    try {
      const r = await API.callTool('so_agency_summon_expert', {
        expert: DRAWER_EXPERT.slug,
        task: fullTask,
        ...(providerId ? { providerId } : {}),
        ...(boundModel ? { model: boundModel } : {}),
      });
      out = extractText(r.result) || JSON.stringify(r, null, 2);
      try { const p = JSON.parse(out); out = p.output || p.text || p.response || p.prompt || out; } catch {}
    } catch {
      const r2 = await API.callTool('so_worker_generate', {
        prompt: `[哈基米单独沟通 · ${DRAWER_EXPERT.name} (${DRAWER_EXPERT.slug})]\n${fullTask}`,
        provider: 'local-gateway',
        ...(boundModel ? { model: boundModel } : {}),
      });
      out = extractText(r2.result) || JSON.stringify(r2, null, 2);
    }
    dispatchAction('APPEND_SESSION', { targetKey: 'expert:' + DRAWER_EXPERT.slug, q, a: out });
    const latestHist = STITU_STORE.sessionsByTarget['expert:' + DRAWER_EXPERT.slug] || [];
    $('#drawer-session-out').textContent = latestHist.map(h => `[问] ${h.q}\n[答] ${h.a}`).join('\n\n---\n\n');
    if ($('#drawer-session-input')) $('#drawer-session-input').value = '';
  } catch (e) {
    $('#drawer-session-out').textContent = e.message;
  }
});

/* ===== 哈基米子标签（领域哈基米 | 跨职能哈基米大队 | 新建自定义） + 哈基米大队完整交互 + 置顶收藏 ===== */
let ALL_TEAMS_CACHE = [];
// PINNED_TEAMS 统一由 STITU_STORE.pinnedTeams 托管

function switchExpertSubtab(sub) {
  $$('#expert-subtabs .view-tab').forEach(b => b.classList.toggle('active', b.dataset.esub === sub));
  ['personas', 'teams', 'create'].forEach(k => {
    const el = $('#esub-' + k);
    if (el) el.style.display = k === sub ? 'block' : 'none';
  });
  if (sub === 'teams' && !ALL_TEAMS_CACHE.length) loadTeamsCatalog();
}
$$('#expert-subtabs .view-tab').forEach(b => b.addEventListener('click', () => switchExpertSubtab(b.dataset.esub)));

async function loadTeamsCatalog(query = '') {
  const box = $('#teams-grid');
  if (!box) return;
  box.innerHTML = '<div class="muted">正在加载跨职能哈基米大队…</div>';
  try {
    const r = await API.callTool('so_agency_list_teams', query ? { query } : {});
    const txt = extractText(r.result);
    let parsed = {};
    try { parsed = JSON.parse(txt); } catch {}
    ALL_TEAMS_CACHE = parsed.items || parsed.teams || (Array.isArray(parsed) ? parsed : []);
    renderTeamCards();
  } catch (e) {
    box.innerHTML = `<div class="tag err">${esc(e.message)}</div>`;
  }
}

function renderTeamCards() {
  const box = $('#teams-grid');
  if (!box) return;
  const kw = ($('#team-q')?.value || '').trim().toLowerCase();
  const list = [...ALL_TEAMS_CACHE]
    .filter(t => !kw || JSON.stringify(t).toLowerCase().includes(kw))
    .sort((a, b) => (STITU_STORE.pinnedTeams.includes(b.id) ? 1 : 0) - (STITU_STORE.pinnedTeams.includes(a.id) ? 1 : 0));

  if (!list.length) {
    box.innerHTML = '<div class="muted">暂无匹配的哈基米大队</div>';
    return;
  }
  box.innerHTML = list.map(t => {
    const pinned = STITU_STORE.pinnedTeams.includes(t.id);
    const nm = CUR_LANG === 'en' ? (t.nameEn || t.name || t.id) : (t.name || t.id);
    const desc = CUR_LANG === 'en' ? (t.descriptionEn || t.description || t.briefEn || t.brief || '') : (t.description || t.brief || '');
    const modeTag = t.mode === 'relay' ? 'ok' : (t.mode === 'review' ? 'warn' : 'ice');
    const members = Array.isArray(t.members) ? t.members : [];
    return `<div class="recipe-tile">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
        <div>
          <b style="font-size:13.5px">${pinned ? '★ ' : ''}${esc(nm)}</b>
          <div class="agent-slug">${esc(t.id)}</div>
        </div>
        <div style="display:flex;gap:5px;align-items:center">
          <span class="tag ${modeTag}">${esc(t.mode || 'parallel')}</span>
          <button class="btn ghost" style="padding:2px 7px;font-size:11px" data-team-pin="${esc(t.id)}">${pinned ? '已置顶' : '置顶'}</button>
        </div>
      </div>
      <div class="muted">${esc(desc)}</div>
      <div style="display:flex;flex-wrap:wrap;gap:4px">
        ${members.map(m => `<span class="tag">${esc(typeof m === 'string' ? m : (m.slug || m.role || ''))}</span>`).join('')}
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:auto;padding-top:6px;border-top:1px solid var(--border)">
        <button class="btn primary" style="padding:4px 9px;font-size:11.5px" data-team-run="${esc(t.id)}" data-team-nm="${esc(nm)}">全团协同执行 ▶</button>
        <button class="btn ghost" style="padding:4px 9px;font-size:11.5px" data-team-clip="${esc(t.id)}" data-team-nm="${esc(nm)}">一键召唤(复制)</button>
        <button class="btn ghost" style="padding:4px 9px;font-size:11.5px" data-team-prompt="${esc(t.id)}" data-team-nm="${esc(nm)}">送入提示词优化</button>
        ${(t.custom || t.isCustom) ? `<button class="btn ghost" style="padding:4px 9px;font-size:11.5px;color:var(--err,#f87171)" data-team-del="${esc(t.id)}">删除</button>` : ''}
      </div>
    </div>`;
  }).join('');
  $$('[data-team-pin]').forEach(b => b.addEventListener('click', () => {
    const tid = b.dataset.teamPin;
    const wasPinned = STITU_STORE.pinnedTeams.includes(tid);
    dispatchAction('TOGGLE_PIN_TEAM', { id: tid });
    API.expertPin('team', tid, !wasPinned).catch(() => {});
    renderTeamCards();
  }));
  $$('[data-team-del]').forEach(b => b.addEventListener('click', async () => {
    const tid = b.dataset.teamDel;
    if (!confirm(`确认删除自定义哈基米大队 [${tid}]？`)) return;
    try {
      await API.teamDelete(tid);
      toast(`已删除哈基米大队 [${tid}]`);
      loadTeamsCatalog();
    } catch (e) { toast('删除失败：' + e.message, 'err'); }
  }));
  $$('[data-team-clip]').forEach(b => b.addEventListener('click', async () => {
    const cmd = `[哈基米大队召唤] ${b.dataset.teamNm}（${b.dataset.teamClip}）：`;
    await copyToClipboard(cmd);
    toast(`已复制团队召唤指令到剪贴板：${cmd}`);
  }));
  $$('[data-team-prompt]').forEach(b => b.addEventListener('click', () => {
    const team = ALL_TEAMS_CACHE.find(x => x.id === b.dataset.teamPrompt);
    const members = (team?.members || []).map(m => typeof m === 'string' ? m : `${m.slug}(${m.role || ''})`).join(', ');
    $('#po-raw-input').value = `组织跨职能哈基米大队【${b.dataset.teamNm}】（协作模式: ${team?.mode || 'parallel'}，成员: ${members}）共同执行以下目标：\n`;
    switchPerspective('prompt');
    toast(`已将哈基米大队【${b.dataset.teamNm}】编排模板送入提示词优化！`);
  }));
  $$('[data-team-run]').forEach(b => b.addEventListener('click', () => {
    $('#team-run-panel').style.display = 'block';
    $('#team-run-id').value = b.dataset.teamRun;
    $('#team-run-title').textContent = `全团协同执行 · ${b.dataset.teamNm} (${b.dataset.teamRun})`;
    $('#team-run-panel').scrollIntoView({ behavior: 'smooth' });
    loadAgencyProviders();
  }));
}

$('#btn-refresh-teams')?.addEventListener('click', () => loadTeamsCatalog($('#team-q')?.value.trim() || ''));
$('#team-q')?.addEventListener('input', renderTeamCards);

// 哈基米大队执行渠道：读 agency 自己的 providers 注册表（与 orc 列表不同源，避免 providerId 错配导致必失败）
let AGENCY_PROVIDERS = [];
async function loadAgencyProviders() {
  if (AGENCY_PROVIDERS.length) return;
  try {
    const r = await API.callTool('so_agency_manage', { action: 'list_providers' });
    const txt = extractText(r.result);
    let parsed = {};
    try { parsed = JSON.parse(txt); } catch {}
    AGENCY_PROVIDERS = Array.isArray(parsed.items) ? parsed.items : [];
  } catch { AGENCY_PROVIDERS = []; }
  const sel = $('#team-exec-provider');
  if (!sel) return;
  const opts = ['<option value="">不指定渠道 → 原生 subagent（推荐，无需 API Key）</option>']
    .concat(AGENCY_PROVIDERS.map(p => `<option value="${esc(p.id)}">${esc(p.name || p.id)} (${esc(p.protocol || 'openai')})</option>`));
  sel.innerHTML = opts.join('');
}
function syncTeamExecModels() {
  const pid = $('#team-exec-provider')?.value || '';
  const prov = AGENCY_PROVIDERS.find(p => p.id === pid);
  const models = prov ? (Array.isArray(prov.models) && prov.models.length ? prov.models : (prov.model ? [prov.model] : [])) : [];
  const mEl = $('#team-exec-model');
  if (!mEl) return;
  mEl.innerHTML = ['<option value="">默认模型</option>']
    .concat(models.map(m => `<option value="${esc(m)}">${esc(m)}</option>`)).join('');
}
$('#team-exec-provider')?.addEventListener('change', syncTeamExecModels);

$('#btn-team-exec-go')?.addEventListener('click', async () => {
  const team = $('#team-run-id').value.trim();
  const task = $('#team-run-task').value.trim();
  if (!team || !task) { toast('请先输入交给哈基米大队的任务', 'err'); return; }
  const btn = $('#btn-team-exec-go');
  btn.disabled = true;
  $('#team-run-status').className = 'tag ice';
  $('#team-run-status').textContent = '协同执行中…';
  $('#team-run-out').textContent = '// 正在按团队协作模式调度成员执行…';
  try {
    const providerId = $('#team-exec-provider')?.value || '';
    const model = $('#team-exec-model')?.value || '';
    const r = await API.callTool('so_agency_summon_team', {
      team,
      task,
      ...(providerId ? { providerId } : {}),
      ...(model ? { model } : {}),
      locale: CUR_LANG === 'en' ? 'en' : 'zh',
    });
    const out = extractText(r.result) || JSON.stringify(r, null, 2);
    $('#team-run-status').className = 'tag ' + (r.ok ? 'ok' : 'err');
    $('#team-run-status').textContent = r.ok ? '协同完成' : '执行异常';
    $('#team-run-out').textContent = out;
    recordTrace({ tool: 'so_agency_summon_team', ok: !!r.ok, ms: r.durationMs, traceId: r.traceId, detail: `${team}:${task.slice(0, 20)}`, chain: r.causalChain, payload: r });
  } catch (e) {
    $('#team-run-status').className = 'tag err';
    $('#team-run-status').textContent = '失败';
    $('#team-run-out').textContent = e.message;
  } finally {
    btn.disabled = false;
  }
});

$('#btn-team-to-cockpit')?.addEventListener('click', () => {
  const out = $('#team-run-out').textContent || '';
  if (!out || out.startsWith('//')) { toast('请先执行一次全团协同', 'err'); return; }
  const teamModel = $('#team-exec-model')?.value || '';
  if (teamModel && $('#flow-model')) $('#flow-model').value = teamModel;
  attachAdviceToWorker('team:' + $('#team-run-id').value, $('#team-run-task').value.trim(), out);
});
$('#btn-team-to-prompt')?.addEventListener('click', () => {
  const out = $('#team-run-out').textContent || '';
  if (!out || out.startsWith('//')) { toast('请先执行一次全团协同', 'err'); return; }
  $('#po-raw-input').value = out.slice(0, 2200);
  switchPerspective('prompt');
  toast('已将哈基米大队结论送入提示词优化编译！');
});
$('#btn-team-session-send')?.addEventListener('click', async () => {
  const team = $('#team-run-id')?.value.trim();
  const task = $('#team-run-task')?.value.trim();
  if (!team || !task) { toast('请先选择哈基米大队并输入独立会话追问内容', 'err'); return; }
  const logEl = $('#team-session-log');
  if (logEl) logEl.textContent = `[独立会话追问中 · ${team}] ${task}`;
  try {
    const providerId = ($('#team-exec-provider')?.value || STITU_STORE.defaultProvider || '').trim();
    const model = ($('#team-exec-model')?.value || '').trim();
    const hist = STITU_STORE.sessionsByTarget['team:' + team] || [];
    const ctx = hist.slice(-2).map(h => `前情：${h.q} -> ${String(h.a).slice(0, 260)}`).join('\n');
    const r = await API.callTool('so_agency_summon_team', {
      team,
      task: ctx ? `${ctx}\n\n追问：${task}` : task,
      locale: CUR_LANG === 'en' ? 'en' : 'zh',
      ...(providerId ? { providerId } : {}),
      ...(model ? { model } : {}),
    });
    const out = extractText(r.result) || JSON.stringify(r, null, 2);
    dispatchAction('APPEND_SESSION', { targetKey: 'team:' + team, q: task, a: out });
    $('#team-run-out').textContent = out;
    if (logEl) logEl.textContent = `[独立会话完成 · ${team} · 共${(STITU_STORE.sessionsByTarget['team:' + team] || []).length}轮] 最近追问：${task.slice(0, 48)}`;
  } catch (e) {
    if (logEl) logEl.textContent = `会话失败：${e.message}`;
  }
});

// 22 领域批量启停与渠道 / API Key 配置（使用上游真源 22 个 division key + 真实后端调用）
const MATRIX_22_LABELS = {
  engineering: '工程', design: '设计', security: '安全', product: '产品',
  testing: '测试', marketing: '营销', finance: '财务', legal: '法务',
  hr: '人力', research: '研究', academic: '学术', company: '公司运营',
  'game-development': '游戏开发', gis: '地理信息', healthcare: '医疗健康', 'paid-media': '付费媒体',
  'project-management': '项目管理', sales: '销售', 'spatial-computing': '空间计算', specialized: '垂直专项',
  'supply-chain': '供应链', support: '客户支持'
};
const MATRIX_22_DIVISIONS = Object.keys(MATRIX_22_LABELS);
// 初始化回填默认渠道与 API Key
if ($('#matrix-provider-id') && STITU_STORE.defaultProvider) $('#matrix-provider-id').value = STITU_STORE.defaultProvider;
if ($('#matrix-api-key') && STITU_STORE.defaultApiKey) $('#matrix-api-key').value = STITU_STORE.defaultApiKey;

function renderMatrix22Toggles() {
  const box = $('#matrix-22-toggles');
  if (!box) return;
  MATRIX_22_DIVISIONS.forEach(d => {
    if (typeof STITU_STORE.divisions[d] !== 'boolean') STITU_STORE.divisions[d] = true;
  });
  box.innerHTML = MATRIX_22_DIVISIONS.map(d => {
    const on = !!STITU_STORE.divisions[d];
    const lbl = CUR_LANG === 'en' ? d : (MATRIX_22_LABELS[d] || d);
    return `<button class="btn ${on ? 'primary' : 'ghost'}" style="padding:3px 8px;font-size:11.5px" data-m22-div="${esc(d)}" title="${esc(d)}">${on ? '✓ ' : '✕ '}${esc(lbl)}</button>`;
  }).join('');
  if ($('#matrix-22-status')) {
    const activeCount = MATRIX_22_DIVISIONS.filter(d => STITU_STORE.divisions[d]).length;
    $('#matrix-22-status').textContent = `${activeCount}/22 领域已启用`;
  }
  $$('[data-m22-div]').forEach(b => b.addEventListener('click', async () => {
    const d = b.dataset.m22Div;
    const next = !STITU_STORE.divisions[d];
    b.disabled = true;
    try {
      await API.expertDivisionToggle(d, next);
      dispatchAction('SET_DIVISION', { division: d, enabled: next });
      renderMatrix22Toggles();
      if (ALL_EXPERTS_CACHE.length) loadExpertsCatalog($('#expert-q')?.value.trim() || '', '', DISPLAYED_EXPERT_LIMIT);
      toast(`领域【${MATRIX_22_LABELS[d] || d}】已${next ? '启用' : '停用'}`);
    } catch (e) {
      toast(`领域切换失败：${e.message}`, 'err');
      b.disabled = false;
    }
  }));
}
renderMatrix22Toggles();
$('#btn-batch-enable-22')?.addEventListener('click', async () => {
  await Promise.allSettled(MATRIX_22_DIVISIONS.map(d => API.expertDivisionToggle(d, true)));
  dispatchAction('SET_ALL_DIVISIONS', { divisions: MATRIX_22_DIVISIONS, enabled: true });
  renderMatrix22Toggles();
  if (ALL_EXPERTS_CACHE.length) loadExpertsCatalog($('#expert-q')?.value.trim() || '', '', DISPLAYED_EXPERT_LIMIT);
  toast('已全部启用 22 个哈基米领域（已同步后端）');
});
$('#btn-batch-disable-22')?.addEventListener('click', async () => {
  await Promise.allSettled(MATRIX_22_DIVISIONS.map(d => API.expertDivisionToggle(d, false)));
  dispatchAction('SET_ALL_DIVISIONS', { divisions: MATRIX_22_DIVISIONS, enabled: false });
  renderMatrix22Toggles();
  if (ALL_EXPERTS_CACHE.length) loadExpertsCatalog($('#expert-q')?.value.trim() || '', '', DISPLAYED_EXPERT_LIMIT);
  toast('已全部停用 22 个哈基米领域（已同步后端）');
});
$('#btn-save-matrix-provider')?.addEventListener('click', async () => {
  const providerId = ($('#matrix-provider-id')?.value || '').trim();
  const apiKey = ($('#matrix-api-key')?.value || '').trim();
  dispatchAction('SET_DEFAULT_PROVIDER', { providerId, apiKey });
  if (providerId) {
    try {
      await API.providerSave({
        id: providerId,
        name: providerId,
        protocol: 'openai',
        baseUrl: providerId === 'local-gateway' ? 'http://127.0.0.1:8788/v1' : '',
        ...(apiKey ? { apiKey } : {}),
        enabled: true,
      });
      if (typeof loadAgencyProviders === 'function') loadAgencyProviders();
      toast('已保存默认执行渠道与凭据（已同步后端）');
    } catch (e) {
      toast(`已保存到本地状态，后端渠道同步提示：${e.message}`, 'err');
    }
  } else {
    toast('已清除默认执行渠道');
  }
});

// 新建自定义哈基米与哈基米大队（so_agency_manage）
$('#btn-create-expert')?.addEventListener('click', async () => {
  const slug = $('#new-exp-slug').value.trim();
  const name = $('#new-exp-name').value.trim();
  const division = $('#new-exp-div').value.trim() || 'engineering';
  const prompt = $('#new-exp-prompt').value.trim();
  if (!slug || !name || !prompt) { toast('请填写 slug、名称与提示词', 'err'); return; }
  const r = await API.callTool('so_agency_manage', { action: 'upsert_expert', payload: { slug, name, division, prompt, description: name } });
  toast(r.ok ? `已创建自定义哈基米：${name}` : (r.error || '创建失败'), r.ok ? 'ok' : 'err');
  if (r.ok) { loadExpertsCatalog('', '', 60); switchExpertSubtab('personas'); }
});
$('#btn-create-team')?.addEventListener('click', async () => {
  const id = $('#new-team-id').value.trim();
  const name = $('#new-team-name').value.trim();
  const mode = $('#new-team-mode').value;
  const members = $('#new-team-members').value.split(',').map(s => s.trim()).filter(Boolean).map(slug => ({ slug, role: slug }));
  const description = $('#new-team-desc').value.trim();
  if (!id || !name || !members.length) { toast('请填写团队 ID、名称与至少 1 位成员 slug', 'err'); return; }
  const r = await API.callTool('so_agency_manage', { action: 'upsert_team', payload: { id, name, mode, members, description } });
  toast(r.ok ? `已创建自定义哈基米大队：${name}` : (r.error || '创建失败'), r.ok ? 'ok' : 'err');
  if (r.ok) { loadTeamsCatalog(); switchExpertSubtab('teams'); }
});

// 教程页子标签切换（新手教程 | 进阶教程）
$$('#guide-subtabs .view-tab').forEach(b => b.addEventListener('click', () => {
  const sub = b.dataset.gsub;
  $$('#guide-subtabs .view-tab').forEach(x => x.classList.toggle('active', x === b));
  $('#gsub-beginner').style.display = sub === 'beginner' ? 'block' : 'none';
  $('#gsub-advanced').style.display = sub === 'advanced' ? 'block' : 'none';
}));

