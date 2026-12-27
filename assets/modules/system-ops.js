// Extracted from stitu_console.html (Wave 3): Init, UI Hints, System Update & HUD Settings

/* ===== 按钮悬停详细解释引擎（2026-12-14 新增；事件委托，动态按钮同样生效） ===== */
(function () {
  var BY_ID = {
    'btn-toggle-lang': { t: '切换语言', d: '在中文 / 英文之间切换整个界面。' },
    'btn-toggle-fx': { t: '背景动效开关', d: '开关背景的星空 / 雪花粒子动画。电脑卡顿时可关闭。' },
    'btn-toggle-theme': { t: '深色 / 浅色主题', d: '切换深色主题与冰原护眼浅色主题。' },
    'btn-zoom-out': { t: '缩小界面', d: '将工作台整体画面与字体缩小 10%（最低 85%）。' },
    'btn-zoom-reset': { t: '重置界面缩放', d: '一键恢复默认 100% 缩放比例。' },
    'btn-zoom-in': { t: '放大界面', d: '将工作台整体画面与字体放大 10%（最高 150%）。' },
    'btn-open-cmdk': { t: '全局命令面板', d: '模糊搜索并直达各功能页、哈基米、技能、能力。', k: '快捷键 Ctrl+K' },
    'btn-emergency-fuse': { t: '紧急熔断', d: '立即暂停自动续跑与所有派工，防止继续消耗额度。' },

    'btn-recipe-1': { t: '填入「自动重试」方案', d: '把"任务失败时自动换模型重试"的配置填进执行台，不立即运行。' },
    'btn-recipe-1-sim': { t: '跑一次故障演练', d: '真的触发一次失败，演示自动换模型 + 找哈基米会诊的全过程。' },
    'btn-recipe-2': { t: '启动「拆解→执行」流程', d: '架构哈基米拆解任务 → 执行子任务 → 审查复核，分步推进。' },
    'btn-recipe-2-gate': { t: '查看安全检查', d: '预览哪些操作会停下来等你确认（写文件 / 执行命令等）。' },
    'btn-recipe-3-check': { t: '检查防死循环', d: '读取当前健康度，确认防死循环与省额度保护是否正常。' },
    'btn-recipe-4': { t: '去保存避坑规则', d: '跳到规则区，把这次的排错经验存成避坑规则。' },

    'btn-recommend': { t: '推荐哈基米', d: '根据任务描述，从 442 位哈基米里推荐最合适的。' },
    'btn-direct-dispatch-jump': { t: '跳过评审直接执行', d: '不做哈基米评审，直接跳到执行步骤自己填参数。' },
    'btn-flow-summon': { t: '生成哈基米方案', d: '让选定哈基米先做只读分析、产出方案（不改任何文件）。' },
    'btn-flow-handoff': { t: '填入「执行」步骤', d: '把上一步的哈基米方案带到 Step 03 执行台。' },
    'btn-flow-clear-handoff': { t: '清除', d: '清除已带入的哈基米方案。' },
    'btn-flow-dispatch': { t: '开始执行', d: '用当前参数真正执行任务。默认只读；edit / 全量模式会改文件或跑命令。', k: '高风险：edit / 全量模式会改动文件' },

    'btn-refresh-models-hub': { t: '刷新', d: '重新拉取模型与渠道状态。' },
    'btn-check-patch': { t: '查看补丁状态', d: '只读检查反重力客户端运行时底层补丁是否已生效。' },
    'btn-mount-model': { t: '挂载到反重力客户端', d: '把当前输入的模型挂载到反重力客户端左下角模型列表。' },
    'btn-unmount-model': { t: '卸载', d: '从反重力客户端左下角模型列表移除当前模型。' },
    'btn-test-provider': { t: '全部测速', d: '对全部或指定渠道测试连通性与响应耗时（ms）。' },
    'btn-refresh-routing': { t: '刷新', d: '重新拉取角色路由与熔断状态。' },
    'btn-refresh-history': { t: '刷新', d: '重新拉取执行历史。' },

    'btn-translate-experts': { t: '翻译成中文', d: '把当前哈基米卡片的简介用模型翻译成中文。' },
    'btn-search': { t: '搜索', d: '按关键词或描述搜索哈基米。' },
    'btn-load-all-experts': { t: '加载全部 442 位', d: '一次性加载全部哈基米（数量多，稍慢）。' },
    'btn-expert-load-more': { t: '加载更多', d: '继续加载更多哈基米。' },
    'btn-refresh-teams': { t: '刷新', d: '重新拉取哈基米大队列表。' },
    'btn-team-exec-go': { t: '全团协作执行', d: '让整个哈基米大队按协作模式一起执行任务。' },
    'btn-team-to-cockpit': { t: '把结论填入执行步骤', d: '把团队结论带到执行控制台的执行步骤。' },
    'btn-team-to-prompt': { t: '送去优化提示词', d: '把团队结论送去提示词优化优化。' },
    'btn-create-expert': { t: '保存自定义哈基米', d: '保存你新建的专属哈基米。' },
    'btn-create-team': { t: '保存自定义哈基米大队', d: '保存你新建的专属哈基米大队。' },
    'btn-reload-rules': { t: '刷新', d: '重新拉取规则列表。' },
    'btn-add-rule': { t: '保存规则', d: '把上面输入的规则保存进规则库。' },

    'btn-translate-skills': { t: '翻译成中文', d: '把当前技能卡片的简介翻译成中文。' },
    'btn-skill-search': { t: '搜索技能', d: '按关键词搜索技能包。' },
    'btn-po-run': { t: '编译并优化提示词', d: '把一句需求编译成结构化、可复用的高质量提示词。' },
    'btn-po-import-cockpit': { t: '从执行控制台导入', d: '把执行控制台的当前任务导入到这里优化。' },
    'btn-po-iterate': { t: '在当前版上继续改', d: '以当前提示词为基础继续迭代改进。' },
    'btn-po-copy': { t: '复制提示词', d: '把提示词复制到剪贴板。' },
    'btn-po-to-rule': { t: '保存为避坑规则', d: '把提示词里的避坑点保存成规则。' },
    'btn-po-to-cockpit': { t: '直接去执行', d: '把提示词直接送去执行控制台执行。' },

    'btn-ac-refresh': { t: '刷新', d: '重新拉取自动续跑状态。' },
    'btn-ac-toggle': { t: '自动续跑：开 / 关', d: '总开关：是否启用自动续跑。' },
    'btn-ac-rac-toggle': { t: '压缩后自动续跑：开 / 关', d: '上下文被压缩后，是否自动继续跑。' },
    'btn-ac-reset-stats': { t: '重置统计', d: '把今日的续跑统计计数清零。' },
    'btn-ac-save-whitelist': { t: '保存放行白名单', d: '保存"自动放行工具"白名单；终端 / 写文件 / 凭据类仍会硬拦截。' },
    'btn-refresh-traces': { t: '同步执行记录', d: '从服务端同步最新的执行轨迹（Traces）。' },
    'btn-trace-to-prompt': { t: '送去重写提示词', d: '拿这次失败记录去重写提示词，避免再犯同样错误。' },
    'btn-quick-precipitate': { t: '保存规则', d: '把当前经验一键保存为规则。' },
    'btn-run': { t: '运行', d: '运行当前选中的那一个底层能力（工具）。' },

    'btn-close-drawer': { t: '关闭', d: '关闭这个侧边抽屉。' },
    'btn-drawer-summon-clip': { t: '复制召唤指令', d: '复制召唤该哈基米的指令到剪贴板。' },
    'btn-drawer-mount-session': { t: '挂到当前会话', d: '把该哈基米设为当前会话的默认哈基米。' },
    'btn-drawer-to-prompt': { t: '送去优化提示词', d: '把哈基米档案送去提示词优化。' },
    'btn-drawer-use-cockpit': { t: '交给执行控制台执行', d: '指派该哈基米到执行控制台执行任务。' }
  };
  var BY_TEXT = {
    '选用': { t: '选用该模型', d: '把它作为当前使用的模型。' },
    '挂载': { t: '挂载到菜单', d: '挂到 IDE 原生模型菜单。' },
    '卸载': { t: '卸载', d: '从 IDE 原生菜单移除该模型。' },
    '⚡ 测速': { t: '渠道测速', d: '测试该渠道默认模型的连通性与往返延迟（ms）。' },
    '一键召唤(复制)': { t: '复制召唤指令', d: '把召唤该哈基米/团队的指令复制到剪贴板。' },
    '挂载会话': { t: '挂载到当前项目规则库', d: '将该哈基米规范写入「哈基米与规则 → 当前项目规则库」，后续派工自动注入。' },
    '设为派工模型': { t: '选为派工用模型', d: '把它设为下一步派工执行用的模型。' },
    '置顶': { t: '置顶收藏', d: '置顶后下次排在最前面。' },
    '已置顶': { t: '已置顶', d: '点击取消置顶。' },
    '全团协同执行 ▶': { t: '全团一起执行', d: '让整个哈基米大队协同执行任务。' },
    '注入当前会话': { t: '设为当前会话', d: '把它注入为当前会话的默认设定。' },
    '送入执行控制台': { t: '交给执行控制台执行', d: '把它带到执行控制台去执行。' },
    '送入提示词优化': { t: '送去优化提示词', d: '把它送去提示词优化优化。' },
    '装入项目': { t: '加入本项目规则', d: '作为本项目范围内的规则保存。' },
    '装入全局': { t: '加入全局规则', d: '作为所有项目通用的规则保存。' },
    '清零': { t: '重置计数', d: '把这一项的计数清零。' },
    '移除': { t: '清除', d: '清除这项内容。' }
  };

  var tip = document.createElement('div');
  tip.id = 'ui-tip';
  tip.innerHTML = '<div class="ut-t"></div><div class="ut-d"></div><div class="ut-k"></div>';
  function ensure() { if (!tip.isConnected) document.body.appendChild(tip); }
  var curBtn = null;

  function resolve(btn) {
    if (btn.id === 'sel-orch-reinforce-mode') {
      var isEn = (typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en');
      var cur = btn.value || 'smart';
      var tiers = isEn ? [
        ['off', '0 · OFF — No hook injection; main model acts freely'],
        ['smart', '1 · Smart (Default) — Delegates only on multi-file, refactor, debug, or audit tasks'],
        ['collab', '2 · Strong Collab — Main plans & reviews; workers handle coding, multi-file reads & peer audit'],
        ['supreme', '3 · Zero-Burn — Main plans, dispatches & verifies only; zero hand-edits, full worker loop + compact ≤20-line return']
      ] : [
        ['off', '0 · 协作关闭：不注入协作提醒（彻底禁派请关「调度总开关」）'],
        ['smart', '1 · 智能按需（默认）：跳过闲聊，仅多文件/重构/排错/审计时提醒外派'],
        ['collab', '2 · 强力协作：主脑定案抽查，编码、多文件扫描与异构审计全外派'],
        ['supreme', '3 · 极核零耗：主脑专注定案派单与对抗性终审；零手写零通读，外派闭环+≤20行硬压缩回传']
      ];
      return {
        t: isEn ? 'Collaboration Intensity Tiers (0–3)' : '四档协作强度说明（0–3 档）',
        d: tiers.map(function (it) { return (it[0] === cur ? '▶ ' : '   ') + it[1]; }).join('\n'),
        k: isEn ? 'Current: ' + cur.toUpperCase() : '当前选中：' + cur
      };
    }
    if (btn.id && BY_ID[btn.id]) return BY_ID[btn.id];
    var txt = (btn.textContent || '').replace(/\s+/g, ' ').trim();
    if (BY_TEXT[txt]) return BY_TEXT[txt];
    return null;
  }
  function place(btn) {
    var r = btn.getBoundingClientRect();
    tip.style.visibility = 'hidden';
    tip.classList.add('show');
    var tw = tip.offsetWidth, th = tip.offsetHeight;
    var left = Math.min(Math.max(8, r.left + r.width / 2 - tw / 2), window.innerWidth - tw - 8);
    var top = r.bottom + 8;
    if (top + th > window.innerHeight - 8) top = Math.max(8, r.top - th - 8);
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
    tip.style.visibility = '';
  }
  function showFor(btn) {
    var h = resolve(btn);
    if (!h) return;
    ensure();
    tip.querySelector('.ut-t').textContent = h.t;
    tip.querySelector('.ut-d').textContent = h.d || '';
    var k = tip.querySelector('.ut-k');
    if (h.k) { k.textContent = '· ' + h.k; k.style.display = ''; } else { k.textContent = ''; k.style.display = 'none'; }
    place(btn);
    curBtn = btn;
  }
  function hide() { if (curBtn) { tip.classList.remove('show'); curBtn = null; } }

  document.addEventListener('mouseover', function (e) {
    var btn = e.target.closest && e.target.closest('button, #sel-orch-reinforce-mode');
    if (!btn || btn.disabled) return;
    if (btn === curBtn) return;
    showFor(btn);
  }, true);
  document.addEventListener('mouseout', function (e) {
    var btn = e.target.closest && e.target.closest('button, #sel-orch-reinforce-mode');
    if (!btn) return;
    var to = e.relatedTarget;
    if (to && btn.contains(to)) return;
    hide();
  }, true);
  document.addEventListener('focusin', function (e) {
    var btn = e.target.closest && e.target.closest('button, #sel-orch-reinforce-mode');
    if (btn) showFor(btn);
  }, true);
  document.addEventListener('focusout', hide, true);
  window.addEventListener('scroll', hide, true);
  window.addEventListener('resize', hide);
  document.addEventListener('click', hide, true);
})();

/* ===== 新功能前端接线：上下文进度胶囊 / 派单自动装配约束 / 假绿守卫 ===== */
(function () {
  try {
    if (typeof WORD_MAP !== 'undefined' && Array.isArray(WORD_MAP)) {
      WORD_MAP.push(
        ['上下文进度', 'Context'],
        ['点击复制 /compact 命令', 'Click to copy /compact command'],
        ['已用 ', 'Used '],
        [' 上限', ' limit'],
        ['已复制 /compact 命令', 'Copied /compact command'],
        ['复制失败，请手动执行 /compact', 'Copy failed, please run /compact manually'],
        ['派单自动装配哈基米与 Skill 约束', 'Auto-attach Specialist & Skill Constraints on Dispatch'],
        ['开启后每次派单自动装配匹配的哈基米与 Skill 约束并写入执行约束', 'Auto-attaches matched Specialist and Skill constraints to each dispatch'],
        ['已开启派单自动装配哈基米与 Skill 约束', 'Auto-attach constraints enabled'],
        ['已关闭派单自动装配哈基米与 Skill 约束', 'Auto-attach constraints disabled'],
        ['已装配约束', 'Matched Constraints'],
        ['装配约束:', 'Matched Constraints:'],
        ['未装配', 'None'],
        ['假绿守卫（Fake-green Guard）', 'Fake-green Guard'],
        ['假绿守卫', 'Fake-green Guard'],
        ['启用假绿守卫', 'Enable Fake-green Guard'],
        ['假绿守卫已开启', 'Fake-green Guard enabled'],
        ['假绿守卫已关闭', 'Fake-green Guard disabled'],
        ['拦截未真实运行的假通过结果，命中时告警并可在确认后单次放行', 'Blocks false-green passes; warns on hit and allows one-time override'],
        ['拦截「未真实执行却报通过」的假绿结果：命中时在此告警，可在确认后单次放行并留痕。', 'Blocks false-green results (passing without real execution): warns here and allows one-time override with audit trail.'],
        ['假绿守卫已命中：检测到疑似假通过', 'Fake-green Guard hit: suspected false-green detected'],
        ['检测到疑似假通过结果，请确认后放行或重跑。', 'Suspected false-green result detected; confirm to allow once or re-run.'],
        ['单次放行', 'Allow Once'],
        ['确认后单次放行本次假绿拦截并记录留痕', 'Allow this fake-green block once after confirmation and keep an audit record'],
        ['已单次放行假绿守卫', 'Fake-green guard allowed once'],
        ['放行失败：', 'Allow failed: '],
        ['待命中', 'Standby'],
        ['刷新状态', 'Refresh Status'],
        ['重新拉取假绿守卫状态与命中告警', 'Re-fetch fake-green guard status and hit alerts'],
        ['保存失败：', 'Save failed: '],
        ['未找到保存接口', 'No save endpoint found'],
        ['今日拦截', 'Blocked Today'],
        ['今日告警', 'Warned Today'],
        ['已拦截', 'Blocked'],
        ['已放行', 'Allowed'],
        ['超限告警', 'Over-cap Warn'],
        ['暂无假绿拦截/放行记录', 'No fake-green records yet'],
        ['下次命中将单次放行', 'Next hit will be allowed once'],
        ['未启用', 'Disabled'],
        ['已命中', 'Hit']
      );
    }
  } catch (e) {}

  const q = (s) => document.querySelector(s);
  const fmtTok = (n) => { n = Number(n) || 0; return n >= 1000 ? ((Math.round(n / 100) / 10) + 'k') : String(n); };
  window.__fmtMatchedConstraint = function (m) {
    if (!m) return '未装配';
    if (typeof m === 'string') return m;
    const parts = [];
    const ex = m.expert || m.expertName || m.persona || m.hagemi || m.haki;
    if (ex) parts.push('哈基米: ' + (typeof ex === 'string' ? ex : (ex.name || ex.id || '')));
    const sk = m.skills || m.skill || m.skillNames;
    if (sk) parts.push('Skills: ' + (Array.isArray(sk) ? sk.map(x => typeof x === 'string' ? x : (x.name || x.id || '')).join(', ') : String(sk)));
    if (!parts.length) { try { parts.push(JSON.stringify(m)); } catch (e) { parts.push(String(m)); } }
    return parts.join(' | ');
  };

  /* ---------- 1) 上下文进度胶囊（Context Donut） ---------- */
  const pill = q('#hud-context-pill');
  const pctEl = q('#hud-context-pct');
  const ringEl = q('#hud-context-ring-fill');
  const CIRC = 2 * Math.PI * 9;
  function setDonut(pct, used, limit) {
    if (!pill) return;
    const p = Math.max(0, Math.min(100, Math.round(Number(pct) || 0)));
    if (pctEl) pctEl.textContent = p + '%';
    if (ringEl) {
      ringEl.style.strokeDasharray = CIRC.toFixed(2);
      ringEl.style.strokeDashoffset = (CIRC * (1 - p / 100)).toFixed(2);
      ringEl.style.stroke = p >= 90 ? 'var(--err)' : (p >= 70 ? 'var(--warn)' : 'var(--indigo)');
    }
    pill.dataset.pct = String(p);
    pill.title = '上下文进度 · 已用 ' + fmtTok(used) + ' / ' + fmtTok(limit) + ' 上限 · 点击复制 /compact 命令';
  }
  pill?.addEventListener('click', async () => {
    await copyWithToast('/compact', '已复制 /compact 命令');
  });

  const fgT = q('#ac-fake-green-toggle');
  const fgWarn = q('#ac-fake-green-warn');
  const fgReason = q('#ac-fake-green-reason');
  function toggleFakeGreenWarn(hit, reason) {
    if (!fgWarn) return;
    fgWarn.style.display = hit ? 'flex' : 'none';
    if (fgReason) fgReason.textContent = hit ? (reason || '检测到疑似假通过结果，请确认后放行或重跑。') : '';
  }
  async function refreshContextHud() {
    try {
      const r = await fetch('/api/system/context-hud', { headers: { 'Accept': 'application/json' } });
      if (r.ok) {
        const d = await r.json();
        const used = Number(d.used ?? d.usedTokens ?? d.contextUsed ?? d.tokens ?? (d.usage && d.usage.used) ?? 0);
        const limit = Number(d.limit ?? d.maxTokens ?? d.contextLimit ?? d.max ?? 512000);
        const pct = d.pct ?? d.percent ?? d.usagePercent ?? (limit ? (used / limit) * 100 : 0);
        setDonut(pct, used, limit);
      }
    } catch (e) {}
    try {
      let s = null;
      try {
        const rr = await fetch('/api/autocontinue/state', { headers: { 'Accept': 'application/json' } });
        if (rr.ok) s = await rr.json();
      } catch (e) {}
      if (!s) return;
      const cfg = (s && s.config && typeof s.config === 'object') ? s.config : {};
      const fg = (s && (s.fakeGreenGuard || s.fakeGreen)) || {};
      const blocks = Array.isArray(fg.blocks) ? fg.blocks : [];
      const lastRec = fg.last || blocks[0] || null;
      const blockedToday = Number(fg.blockedToday ?? (s.stats && s.stats.fakeGreenBlocked) ?? 0) || 0;
      const warnedToday = Number(fg.warnedToday ?? (s.stats && s.stats.fakeGreenWarned) ?? 0) || 0;
      const allowedToday = Number(fg.allowedOnceToday ?? (s.stats && s.stats.fakeGreenAllowedOnce) ?? 0) || 0;
      const fgDisabled = cfg.fakeGreenGuard === false || fg.enabled === false;
      const allowOnce = fg.allowOnce === true || cfg.fakeGreenAllowOnce === true;
      // 「当前命中」只看最新一条记录：仅当最新记录仍是未放行的真实拦截(blocked:true)且在 10 分钟内才算命中；
      // 不再从历史 blocks 里捞旧拦截（否则点「单次放行」或超限降级后，旧记录仍会让告警条反复重现）。
      const newestRec = lastRec || null;
      const newestTs = newestRec && Number(newestRec.t) ? Number(newestRec.t) : 0;
      const newestBlocked = !!(newestRec && newestRec.blocked === true && !newestRec.allowed);
      const recentHit = !!(newestBlocked && newestTs && (Date.now() - newestTs) < 10 * 60 * 1000);
      // 已武装单次放行时不再弹告警条；后端返回显式 fg.hit 时以它为准（已含 allowOnce 与时限判定）
      const hit = !fgDisabled && !allowOnce && (typeof fg.hit === 'boolean' ? fg.hit : recentHit);
      const reason = (newestBlocked && newestRec.reason) || (newestRec && newestRec.reason) || fg.reason || '';
      toggleFakeGreenWarn(hit, reason);
      const badge = q('#ac-fake-green-badge');
      if (badge) {
        if (fgDisabled) { badge.textContent = '未启用'; badge.className = 'tag'; }
        else if (hit) { badge.textContent = '已命中'; badge.className = 'tag err'; }
        else if (allowOnce) { badge.textContent = '单次放行已就绪'; badge.className = 'tag warn'; }
        else if (blockedToday > 0) { badge.textContent = `今日拦截 ${blockedToday}`; badge.className = 'tag err'; }
        else if (warnedToday > 0 || allowedToday > 0) { badge.textContent = `今日告警 ${warnedToday} · 单次放行 ${allowedToday}`; badge.className = 'tag warn'; }
        else { badge.textContent = '待命中'; badge.className = 'tag warn'; }
      }
      const statsEl = q('#ac-fake-green-stats');
      if (statsEl) {
        const lastTime = lastRec && lastRec.t ? new Date(Number(lastRec.t)).toLocaleString() : '-';
        const lastState = lastRec ? (lastRec.allowed ? '已放行' : (lastRec.blocked ? '已拦截' : '超限告警')) : '暂无记录';
        statsEl.textContent = `今日拦截 ${blockedToday} · 告警 ${warnedToday} · 单次放行 ${allowedToday} · 最近：${lastState}${reason ? '（' + reason + '）' : ''} · ${lastTime}` + (allowOnce ? ' · 下次命中将单次放行' : '');
      }
      const listEl = q('#ac-fake-green-list');
      if (listEl) {
        if (!blocks.length) {
          listEl.innerHTML = '<div class="dim" style="font-size:11.5px">暂无假绿拦截/放行记录</div>';
        } else {
          listEl.innerHTML = blocks.slice(0, 5).map(r => {
            const t = r && r.t ? new Date(Number(r.t)).toLocaleString() : '-';
            const st = r && r.allowed ? '已放行' : (r && r.blocked ? '已拦截' : '超限告警');
            const cls = r && r.allowed ? 'ok' : (r && r.blocked ? 'err' : 'warn');
            return `<div style="display:flex;justify-content:space-between;gap:8px;padding:4px 0;border-bottom:1px dashed var(--border);font-size:11.5px">
              <span><span class="tag ${cls}" style="font-size:10px;padding:0 5px">${st}</span> ${esc(r.reason || '')}${r.count ? ` ×${r.count}` : ''}</span>
              <span class="dim" style="white-space:nowrap">${esc(t)}</span>
            </div>`;
          }).join('');
        }
      }
      if (fgT) {
        if (typeof fg.enabled === 'boolean') fgT.checked = fg.enabled;
        else if (typeof cfg.fakeGreenGuard === 'boolean') fgT.checked = cfg.fakeGreenGuard;
      }
    } catch (e) {}
  }
  window.refreshContextHud = refreshContextHud;
  refreshContextHud();
  setInterval(() => { if (!document.hidden) refreshContextHud(); }, 15000);

  /* ---------- 2) 派单自动装配哈基米与 Skill 约束 ---------- */
  const amt = q('#orch-auto-match-toggle');
  amt?.addEventListener('change', async () => {
    const val = !!amt.checked;
    try {
      if (typeof API !== 'undefined' && typeof API.orchSaveSettings === 'function') {
        await API.orchSaveSettings({ worker: { autoMatchConstraints: val } });
      }
      if (typeof toast === 'function') toast(val ? '已开启派单自动装配哈基米与 Skill 约束' : '已关闭派单自动装配哈基米与 Skill 约束');
      if (typeof refreshModelsHub === 'function') refreshModelsHub();
    } catch (e) { if (typeof toast === 'function') toast('保存失败：' + e.message); }
  });

  /* ---------- 3) 假绿守卫（Fake-green Guard） ---------- */
  async function acStateFetch() {
    try {
      const g = await fetch('/api/autocontinue/state', { headers: { 'Accept': 'application/json' } });
      if (g.ok) {
        const d = await g.json();
        return (d && d.config && typeof d.config === 'object') ? d.config : (d && typeof d === 'object' ? d : null);
      }
    } catch (e) {}
    return null;
  }
  async function acConfigPatch(patch) {
    // 只发增量 patch，避免并发下整包覆盖其他配置
    const bodyStr = JSON.stringify(patch);
    if (typeof API !== 'undefined' && typeof API.j === 'function') {
      return await API.j('/api/autocontinue/config', { method: 'POST', body: bodyStr });
    }
    const r = await fetch('/api/autocontinue/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: bodyStr });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  }
  fgT?.addEventListener('change', async () => {
    const val = !!fgT.checked;
    try {
      await acConfigPatch({ fakeGreenGuard: val });
      if (typeof toast === 'function') toast(val ? '假绿守卫已开启' : '假绿守卫已关闭');
      await refreshContextHud();
    } catch (e) {
      fgT.checked = !val;
      if (typeof toast === 'function') toast('保存失败：' + e.message);
    }
  });
  async function loadFakeGreenCfg() {
    try {
      const cfg = await acStateFetch();
      if (!cfg) return;
      const v = cfg.fakeGreenGuard ?? (cfg.settings && cfg.settings.fakeGreenGuard);
      if (fgT && typeof v === 'boolean') fgT.checked = v;
    } catch (e) {}
  }
  q('#btn-fake-green-refresh')?.addEventListener('click', async () => {
    await loadFakeGreenCfg();
    await refreshContextHud();
    if (typeof toast === 'function') toast('已刷新假绿守卫状态');
  });
  q('#btn-fg-allow-once')?.addEventListener('click', async () => {
    try {
      let res = null;
      const fgPost = async (ep, bodyStr = '{}') => {
        if (typeof API !== 'undefined' && typeof API.j === 'function') return API.j(ep, { method: 'POST', body: bodyStr });
        const r = await fetch(ep, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: bodyStr });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      };
      try {
        res = await fgPost('/api/autocontinue/fake-green/allow-once');
      } catch (e1) {
        // 服务端别名路由未部署时，回退到配置接口落盘放行标记
        const allowBody = JSON.stringify({ fakeGreenAllowOnce: true });
        res = await fgPost('/api/autocontinue/config', allowBody);
      }
      toggleFakeGreenWarn(false, '');
      if (typeof toast === 'function') toast('已单次放行假绿守卫');
      if (res && res.hit === true) toggleFakeGreenWarn(true, res.reason || '');
      await refreshContextHud();
    } catch (e) { if (typeof toast === 'function') toast('放行失败：' + e.message); }
  });

  async function loadAutoMatchState() {
    if (!amt) return;
    try {
      // 后端只有 POST /api/orch/settings，无 GET 分支；复用已存在的 GET /api/orch/state
      // 从返回的 config.worker.autoMatchConstraints 读取真实开关态
      const r = await fetch('/api/orch/state', { headers: { 'Accept': 'application/json' } });
      if (!r.ok) return;
      const d = await r.json();
      const w = (d && d.config && (d.config.worker || (d.config.settings && d.config.settings.worker))) || {};
      if (typeof w.autoMatchConstraints === 'boolean') amt.checked = w.autoMatchConstraints;
    } catch (e) {}
  }
  loadAutoMatchState();
  loadFakeGreenCfg();
})();

(function(){
  async function checkSystemUpdate(autoApply, opts = {}) {
    const silent = !!(opts && opts.silent);
    const topBadge = document.getElementById('topbar-update-badge');
    const topApply = document.getElementById('btn-topbar-apply-update');
    const isEn = (typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en');
    const setBadges = (txt, cls) => {
      if (topBadge) { topBadge.textContent = txt; topBadge.className = cls; }
    };
    setBadges(isEn ? 'Checking…' : '检测中…', 'tag ice');
    try {
      const r = await fetch('/api/system/update/check').then(x => x.json());
      window._sysUpdateCheckedOnce = true;
      if (!r.ok) {
        setBadges(isEn ? 'Not Linked' : '未就绪', 'tag warn');
        if (topApply) topApply.style.display = 'none';
        if (!silent && typeof toast === 'function') toast(r.error || '检查更新失败', 'err');
        return;
      }
      if (r.hasUpdate) {
        window._sysLatestReleaseUrl = r.releaseUrl || '';
        window._sysUpdateHasRepo = r.hasRepo !== false;
        const verLabel = r.hasRepo === false && r.latestVersion ? ('v' + r.latestVersion) : ('+' + r.behindCount);
        setBadges((isEn ? 'Update ' : '可更新 ') + verLabel, 'tag warn');
        if (topApply) {
          topApply.style.display = 'inline-flex';
          topApply.textContent = r.hasRepo === false
            ? (isEn ? '↗ View Release' : '↗ 查看新版')
            : (isEn ? '⬇ Update Now' : '⬇ 一键更新');
        }
        if (autoApply && r.hasRepo !== false) {
          await applySystemUpdate();
        } else if (!silent && typeof toast === 'function') {
          toast((isEn ? 'Update available: ' : '可更新：发现新版本 ') + (r.latestVersion ? ('v' + r.latestVersion) : (r.remoteCommit + '（+' + r.behindCount + '）')), 'ok');
        }
      } else {
        window._sysLatestReleaseUrl = '';
        window._sysUpdateHasRepo = r.hasRepo !== false;
        const verStr = r.currentVersion ? 'v' + r.currentVersion : (r.currentCommit || '');
        const suffix = r.currentCommit ? ' (' + r.currentCommit + ')' : '';
        setBadges((isEn ? 'Up to Date ' : '已是最新 ') + verStr, 'tag ok');
        if (topApply) topApply.style.display = 'none';
        if (!silent && typeof toast === 'function') toast((isEn ? 'Already up to date: ' : '已是最新版本：') + verStr + suffix, 'ok');
      }
    } catch (e) {
      setBadges(isEn ? 'Check Failed' : '检查失败', 'tag err');
      if (!silent && typeof toast === 'function') toast('检查更新失败: ' + e.message, 'err');
    }
  }
  async function applySystemUpdate() {
    const topApply = document.getElementById('btn-topbar-apply-update');
    const isEn = (typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en');
    if (window._sysUpdateHasRepo === false && window._sysLatestReleaseUrl) {
      try {
        const rr = await fetch('/api/system/open-url', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: window._sysLatestReleaseUrl }) }).then(x => x.json());
        if (!rr.ok) window.open(window._sysLatestReleaseUrl, '_blank', 'noopener');
      } catch {
        window.open(window._sysLatestReleaseUrl, '_blank', 'noopener');
      }
      if (typeof toast === 'function') toast(isEn ? 'Opened GitHub Release page. Update via AGY Market or download.' : '已打开 GitHub Release 页面；可在 AGY Market 点击更新或下载新版', 'ok');
      return;
    }
    [topApply].forEach(b => { if (b) { b.disabled = true; b.textContent = isEn ? 'Updating…' : '更新中…'; } });
    try {
      const r = await fetch('/api/system/update/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(x => x.json());
      if (!r.ok) {
        if (typeof toast === 'function') toast((isEn ? 'Update failed: ' : '一键更新失败：') + (r.error || ''), 'err');
        return;
      }
      if (r.updated) {
        if (typeof toast === 'function') toast((isEn ? 'Updated to ' : '已更新至 ') + (r.commit || '') + (isEn ? '. Press Ctrl+R to reload.' : '，请按 Ctrl+R 刷新界面'), 'ok');
        await checkSystemUpdate(false, { silent: true });
      } else {
        if (typeof toast === 'function') toast(isEn ? 'Already up to date.' : '当前已是最新版本，无需更新', 'ok');
      }
    } catch (e) {
      if (typeof toast === 'function') toast('更新异常: ' + e.message, 'err');
    } finally {
      [topApply].forEach(b => { if (b) { b.disabled = false; b.textContent = isEn ? '⬇ Update Now' : '⬇ 一键更新'; } });
    }
  }
  window.checkSystemUpdate = checkSystemUpdate;
  window.applySystemUpdate = applySystemUpdate;
  document.addEventListener('DOMContentLoaded', () => {
    const tb = document.getElementById('btn-topbar-update');
    const ta = document.getElementById('btn-topbar-apply-update');
    if (tb) tb.addEventListener('click', (e) => { e.stopPropagation(); checkSystemUpdate(false, { silent: false }); });
    if (ta) ta.addEventListener('click', (e) => { e.stopPropagation(); applySystemUpdate(); });

    async function openExternalUrl(u) {
      try {
        const r = await fetch('/api/system/open-url', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: u }) }).then(x => x.json());
        if (!r.ok) window.open(u, '_blank', 'noopener');
      } catch {
        window.open(u, '_blank', 'noopener');
      }
    }
    function buildDiagText() {
      const modelsTxt = document.getElementById('mon-models')?.textContent?.trim() || '-';
      const runsTxt = document.getElementById('mon-runs')?.textContent?.trim() || '-';
      const acTxt = document.getElementById('hud-ac')?.textContent?.trim() || '-';
      const theme = (typeof CUR_THEME !== 'undefined' ? CUR_THEME : 'dark');
      const lang = (typeof CUR_LANG !== 'undefined' ? CUR_LANG : 'zh');
      return [
        '【哈基米工程队 / HaGemi Crew 诊断信息】',
        '- 版本：v2.3.3',
        `- 外观与语言：theme=${theme}, lang=${lang}`,
        `- 挂载模型：${modelsTxt} | 累计运行：${runsTxt} | 续跑状态：${acTxt}`,
        `- 平台 UA：${navigator.userAgent}`,
        '--- 请在下方描述您遇到的问题或建议 ---',
        ''
      ].join('\n');
    }
    document.getElementById('brand-github-link')?.addEventListener('click', () => openExternalUrl('https://github.com/ClearloveUzi7/hagemi-crew'));
    document.getElementById('btn-feedback-copy')?.addEventListener('click', async () => {
      await copyWithToast(buildDiagText(), '已复制脱敏诊断信息到剪贴板！');
    });
    document.getElementById('btn-feedback-email')?.addEventListener('click', () => {
      const subj = encodeURIComponent('[HaGemi Crew v2.3.3] 问题反馈 / 功能建议');
      const body = encodeURIComponent(buildDiagText());
      openExternalUrl(`mailto:adversity_e@proton.me?subject=${subj}&body=${body}`);
    });
    document.getElementById('btn-feedback-github')?.addEventListener('click', () => {
      const title = encodeURIComponent('[Feedback] ');
      const body = encodeURIComponent(buildDiagText());
      openExternalUrl(`https://github.com/ClearloveUzi7/hagemi-crew/issues/new?title=${title}&body=${body}`);
    });
    document.querySelectorAll('#orch-modal-view-tabs [data-omview]').forEach(b => b.addEventListener('click', () => {
      document.querySelectorAll('#orch-modal-view-tabs [data-omview]').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      window._ORCH_MODAL_VIEW = b.dataset.omview || 'grouped';
      if (typeof window.renderOrchModalChips === 'function') window.renderOrchModalChips();
    }));
    document.getElementById('orch-modal-filter-q')?.addEventListener('input', () => {
      if (typeof window.renderOrchModalChips === 'function') window.renderOrchModalChips();
    });
  });
})();

(function(){
  document.addEventListener('DOMContentLoaded', () => {
    const btn = document.getElementById('btn-hud-settings');
    const menu = document.getElementById('hud-settings-menu');
    if (btn && menu) {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const opening = (menu.style.display !== 'flex');
        menu.style.display = opening ? 'flex' : 'none';
        if (opening && typeof window.checkSystemUpdate === 'function' && !window._sysUpdateCheckedOnce) {
          window.checkSystemUpdate(false, { silent: true });
        }
      });
      document.addEventListener('click', (e) => {
        if (!menu.contains(e.target) && e.target !== btn) menu.style.display = 'none';
      });
    }
    const exp = document.getElementById('btn-hud-export-cfg');
    const imp = document.getElementById('btn-hud-import-cfg');
    if (exp) exp.addEventListener('click', () => { if (menu) menu.style.display = 'none'; if (typeof window.stituExportConfig === 'function') window.stituExportConfig(); });
    if (imp) imp.addEventListener('click', () => { if (menu) menu.style.display = 'none'; if (typeof window.stituImportConfig === 'function') window.stituImportConfig(); });

    // Wave 2: 系统凭据库迁移 + 免 TUN 独立代理控制绑定
    const vaultBtn = document.getElementById('btn-orch-vault-migrate');
    if (vaultBtn && vaultBtn.dataset.bound !== '1') {
      vaultBtn.dataset.bound = '1';
      vaultBtn.addEventListener('click', async () => {
        vaultBtn.disabled = true;
        try {
          const r = await API.j('/api/orch/vault/migrate', { method: 'POST', body: '{}' });
          if (r && r.ok) {
            toast(`凭据库迁移完成：已保护 ${r.migrated || 0} 个渠道，跳过 ${r.skipped || 0} 个`, 'ok');
            if (typeof refreshModelsHub === 'function') refreshModelsHub();
          } else {
            toast('凭据库迁移失败：' + (r?.error || '未知错误'), 'err');
          }
        } catch (e) {
          toast('凭据库迁移异常：' + (e?.message || e), 'err');
        } finally {
          vaultBtn.disabled = false;
        }
      });
    }
    const proxyUrlInp = document.getElementById('sys-proxy-url');
    const proxyStatus = document.getElementById('sys-proxy-status');
    document.getElementById('btn-sys-proxy-detect')?.addEventListener('click', async () => {
      try {
        const r = await API.j('/api/system/proxy/detect');
        const hit = Array.isArray(r?.reachable) && r.reachable[0];
        if (hit && proxyUrlInp) {
          proxyUrlInp.value = hit.url;
          if (proxyStatus) proxyStatus.textContent = `探测到可用本机代理：${hit.url} (${hit.latencyMs ?? 0}ms) · 强制回环/内网直连已锁定`;
          toast(`已自动填入可用代理：${hit.url}`, 'ok');
        } else {
          if (proxyStatus) proxyStatus.textContent = '未探测到常见本机代理端口（7897/7890/10808/10809/1080/20171），请手动输入。';
        }
      } catch (e) {
        toast('扫描本机代理失败：' + (e?.message || e), 'err');
      }
    });
    document.getElementById('btn-sys-proxy-test')?.addEventListener('click', async () => {
      const urlVal = (proxyUrlInp?.value || '').trim();
      try {
        const r = await API.j('/api/system/proxy/test', { method: 'POST', body: JSON.stringify({ proxyUrl: urlVal }) });
        if (r?.ok) {
          await API.j('/api/system/proxy/config', { method: 'POST', body: JSON.stringify({ enabled: true, proxyUrl: r.proxyUrl }) });
          if (proxyStatus) proxyStatus.textContent = `✓ 双通道测活通过：直连回环正常 · 代理 ${r.proxyUrl} 可达 (${r.latencyMs ?? 0}ms)`;
          toast('双通道测活通过并已保存配置', 'ok');
        } else {
          if (proxyStatus) proxyStatus.textContent = `✕ 测活未通过：${r?.error || '端口不可达'}`;
          toast('代理测活失败：' + (r?.error || ''), 'err');
        }
      } catch (e) {
        toast('代理测活异常：' + (e?.message || e), 'err');
      }
    });
    document.getElementById('btn-sys-proxy-shortcut-create')?.addEventListener('click', async () => {
      const urlVal = (proxyUrlInp?.value || '').trim();
      try {
        const r = await API.j('/api/system/proxy/shortcut', { method: 'POST', body: JSON.stringify({ action: 'create', proxyUrl: urlVal }) });
        if (r?.ok) {
          if (proxyStatus) proxyStatus.textContent = `✓ 已生成独立直启快捷方式：${r.shortcutPath}`;
          toast('已生成桌面独立代理快捷方式（未改动系统代理/TUN）', 'ok');
        } else {
          toast('生成快捷方式失败：' + (r?.error || ''), 'err');
        }
      } catch (e) {
        toast('生成快捷方式异常：' + (e?.message || e), 'err');
      }
    });
    document.getElementById('btn-sys-proxy-shortcut-remove')?.addEventListener('click', async () => {
      try {
        const r = await API.j('/api/system/proxy/shortcut', { method: 'POST', body: JSON.stringify({ action: 'remove' }) });
        if (r?.ok) {
          if (proxyStatus) proxyStatus.textContent = '已移除桌面独立代理快捷方式，回到原生启动方式。';
          toast('已移除独立代理快捷方式', 'ok');
        }
      } catch (e) {
        toast('移除快捷方式异常：' + (e?.message || e), 'err');
      }
    });

    // Wave 4 (v2.9.0): Chief of Staff 晨报 + 伴生插件 + 更新渠道 + 多设备脱敏同步
    const w4Out = document.getElementById('sys-wave4-out');
    const showW4 = (txt) => {
      if (!w4Out) return;
      w4Out.style.display = 'block';
      w4Out.textContent = txt;
    };
    document.getElementById('btn-sys-briefing')?.addEventListener('click', async () => {
      try {
        const r = await API.j('/api/system/briefing');
        showW4(r?.markdown || JSON.stringify(r, null, 2));
      } catch (e) { toast('生成晨报失败：' + (e?.message || e), 'err'); }
    });
    document.getElementById('btn-sys-companions')?.addEventListener('click', async () => {
      try {
        const r = await API.j('/api/system/companions');
        const list = (r?.companions || []).map(c => `✓ ${c.id} (${c.name} v${c.version})`).join('\n') || '（未发现同级 hagemi-crew-mods-* 伴生插件）';
        const rej = (r?.rejected || []).map(x => `✕ ${x.id}: ${x.reason}`).join('\n');
        showW4(`扫描目录: ${r?.pluginsDir || '-'}\n\n[已加载伴生插件]\n${list}${rej ? `\n\n[安全拦截]\n${rej}` : ''}`);
      } catch (e) { toast('扫描伴生插件失败：' + (e?.message || e), 'err'); }
    });
    const chSel = document.getElementById('sys-update-channel');
    if (chSel) {
      API.j('/api/system/update/channel').then(r => {
        if (r?.channel) chSel.value = r.channel;
      }).catch(() => {});
      chSel.addEventListener('change', async () => {
        try {
          const r = await API.j('/api/system/update/channel', { method: 'POST', body: JSON.stringify({ channel: chSel.value }) });
          toast(`更新渠道已切换为 ${r?.channel || chSel.value}`, 'ok');
        } catch (e) { toast('切换渠道失败：' + (e?.message || e), 'err'); }
      });
    }
    document.getElementById('btn-sys-sync-export')?.addEventListener('click', async () => {
      const targetDir = (document.getElementById('sys-sync-dir')?.value || '').trim();
      try {
        const r = await API.j('/api/system/sync/export', { method: 'POST', body: JSON.stringify({ targetDir: targetDir || undefined }) });
        showW4(r?.filePath ? `✓ 已写入脱敏快照（零 API Key）：${r.filePath} (${r.bytes || 0} bytes)` : JSON.stringify(r?.snapshot || r, null, 2));
        toast('脱敏快照导出成功', 'ok');
      } catch (e) { toast('导出失败：' + (e?.message || e), 'err'); }
    });
    document.getElementById('btn-sys-sync-import')?.addEventListener('click', async () => {
      const targetDir = (document.getElementById('sys-sync-dir')?.value || '').trim();
      if (!targetDir) return toast('请先填入共享同步目录路径', 'warn');
      try {
        const r = await API.j('/api/system/sync/import', { method: 'POST', body: JSON.stringify({ targetDir }) });
        showW4(JSON.stringify(r, null, 2));
        toast(`已汇总 ${r?.deviceCount || 0} 台设备的脱敏快照`, 'ok');
      } catch (e) { toast('汇总导入失败：' + (e?.message || e), 'err'); }
    });

    const backBtn = document.getElementById('btn-skills-back-top');
    const ps = document.getElementById('persp-skills');
    if (backBtn && ps && backBtn.dataset.backTopBound !== '1') {
      const syncBackTop = () => {
        const inSkills = ps.classList.contains('active');
        backBtn.style.display = (inSkills && ps.scrollTop > 120) ? 'inline-flex' : 'none';
      };
      ps.addEventListener('scroll', syncBackTop, { passive: true });
      document.querySelectorAll('[data-perspective]').forEach(t => t.addEventListener('click', () => setTimeout(syncBackTop, 80)));
      backBtn.addEventListener('click', () => {
        ps.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }
  });
})();

/* ===== 启动初始化 ===== */
(async function init() {
  applyTheme(CUR_THEME);
  applyLang(CUR_LANG);
  updateFxButton();
  if (typeof applyUiScale === 'function') applyUiScale(typeof CUR_UI_SCALE !== 'undefined' ? CUR_UI_SCALE : 100);
  renderPresetTiles('');
  await refreshHealth();
  await loadTools();
  loadExpertsCatalog('', '', 60);
  loadRules();
  loadAutocontinue();
  refreshModelsHub();
  setInterval(() => { if (!document.hidden) refreshHealth(); }, 8000);
  setInterval(async () => {
    if (document.visibilityState !== 'visible') return;
    const panel = $('#persp-models');
    if (!panel || !panel.classList.contains('active')) return;
    const ae = document.activeElement;
    if (ae && panel.contains(ae) && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName)) return;
    if (window._modelsHubAutoRefreshing) return;
    window._modelsHubAutoRefreshing = true;
    try { await refreshModelsHub(); } catch {} finally { window._modelsHubAutoRefreshing = false; }
  }, 10000);
})();
