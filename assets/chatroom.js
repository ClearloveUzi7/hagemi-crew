/* assets/chatroom.js — HaGemi Chatroom Frontend Module (zero external deps, ZH/EN, Dark/Light) */
(function () {
  const I18N = {
    zh: {
      rooms: '讨论房间', templates: '一键开房模板', newRoom: '+ 空白房间',
      emptyHint: '从左侧选择一个模板一键开房，自动异构分配当前已启用模型。',
      send: '发送 ▶', nextRound: '▶ 再来一轮', autoChat: '🔥 自己聊3轮', pause: '⏹ 暂停本轮',
      summarize: '📋 一键总结', exportMd: '📄 导出 MD',
      blind: '首轮盲答', antiSyc: '防附和', allowPass: '允许 [PASS]', autoDiscuss: '盲答后自动互评', followUp: '互@追麦',
      lenLabel: '字数', lenShort: '简短(微信风)', lenMedium: '适中', lenDetailed: '详尽',
      spkLabel: '发言', spkAll: '全员', spk3: '3人', spk2: '2人',
      autoAssign: '⚡ 一键异构分配', smartSeat: '🎯 5槽智能排座', checkOnline: '📡 检测在线', addMember: '+ 添加成员', inviteExpert: '+ 召唤哈基米',
      tabMembers: '成员', tabMemory: '长期记忆', tabSummary: '纪要', tabPersonas: '人格卡',
      sharedFacts: 'L3 房间长期记忆（共同事实/约定）', addFactPh: '新增一条长期记忆（如：我们偏好极简方案）…',
      memberNotes: '角色个人小本本（仅该成员可见）', addNotePh: '写给该成员的私密备忘…',
      episodesTitle: 'L2 往期讨论回顾', evalBoard: '三层评测榜单（独立性/增量/互动）',
      expertSearchPh: '搜哈基米（如：心理 / 科幻 / 架构 / 金融）…',
      myProfile: '👤 我的身份与人设', myNamePh: '你的昵称（如：思图 / 群主）', myAvatarPh: '头像 Emoji', myBioPh: '你的个人人设（哈基米会记住并顺着聊）…',
      hostProfile: '🧠 主脑 (Gemini) 进群身份', hostPersonaPh: '（默认：🧠 主脑 Gemini，或套用角色）', hostNamePh: '主脑显示昵称',
      placeholder: '输入话题或消息…（Enter 发送，Shift+Enter 换行，输入 @ 可点名）',
      mentionHint: '@点名：', mentionAll: '所有人',
      regen: '🔄 重说', truncate: '🗑 从此撤回',
      passLabel: '本轮无新增观点，已 [PASS] 跳过',
      blindPending: '🔒 盲答已交卷，等待全员揭牌…',
      sendCockpit: '🚀 送入执行控制台', saveRule: '📌 沉淀避坑规则',
      noSummary: '尚未生成纪要。点击「📋 一键总结」提炼共识、分歧与行动项。',
      tldr: '一句话结论 (TL;DR)', consensus: '已达成共识', disagreements: '核心分歧',
      actions: '可执行行动项', ruleCands: '避坑规则候选',
      createPersona: '+ 新建自定义人格', pName: '人格名称', pTag: '一句话风格', pPrompt: '人格行为指令', save: '保存',
      personaModeLabel: '演绎', pmCompanion: '工作陪伴', pmImmersive: '全沉浸', intimateLabel: '🔒 私密分区',
      memSearchPh: '🔍 FTS5 检索聊天/记忆/避坑规则…', memSearchBtn: '检索',
      memEnable: '启用跨房长期记忆', insertAnchor: '⚓ 插入身份锚', trashTitle: '🗑️ 人格卡回收站', restoreBtn: '恢复',
      replyBtn: '↩ 引用', copyBtn: '📋 复制', copied: '已复制', pinBtn: '📌 记住', pinnedMem: '已存入本房间长期记忆',
      thinkLabel: '💭 深度思考过程（点击展开/收起）', filterPh: '🔍 筛选本房消息…', filterAll: '全部成员',
      budgetLabel: '房间预算', resetBudget: '重置', benchmarkBtn: '🧪 摸底考卷',
      rulesBtn: '⚙️ 讨论规则',
      rtBtn: '圆桌', rtTitle: '展开/收起迷你圆桌态势与立场光谱',
      filterBtn: '筛选', filterTitle: '筛选消息与房间预算',
      memberCfg: '模型与人设配置', blindSealed: '盲答密封中 · 等待全员交卷后统一揭牌',
      pickAvatar: '🎨 挑哈基米立绘', clearAvatar: '清除立绘',
      avatarPickerHint: '点击立绘换装（复用 branding/ 现有 442 张哈基米）',
      avatarSearchPh: '搜索立绘名称…', avatarEmpty: '暂无匹配立绘',
      personaLabel: '人格', modelLabel: '模型', noModel: '未绑定模型',
      ruleTips: {
        blind: '首轮各自独立作答，互不可见；全员交卷后统一揭牌，防止从众附和。',
        auto: '首轮盲答揭牌后，自动衔接一轮互相交锋讨论，无需手动点下一轮。',
        anti: '严禁空泛说“我同意楼上”，必须给出新论据、边界反例或可验证质疑。',
        follow: '当某位哈基米在回复中 @ 了另一位成员时，自动唤醒对方接话回应。',
        pass: '允许没有新观点的成员回复 [PASS] 跳过本轮，全员跳过即判定观点收敛。',
        intimate: '私密分区：所有对话严格锁在本房间内，禁止沉淀跨房记忆或全局规则。',
        len: '控制成员回复的字数风格：简短（微信群聊风）/ 适中 / 详尽深度。',
        spk: '控制每轮自动挑选发言的人数：全员参与更热闹，2~3 人更省额度。',
        pmode: '工作陪伴：技术结论严谨，仅首尾带人格口吻；全沉浸：全程完全代入人设。'
      },
      modes: { casual: '🛋️ 自由闲聊', debate: '⚔️ 圆桌辩论', warroom: '🏗️ 项目研讨会', brainstorm: '🎭 灵感脑暴' },
      billingOffload: '计入主脑省流', billingDirect: '仅记外接消耗',
      voteBtn: '🗳️ 投票', voteTitle: '发起全员结构化投票', voteTopicPh: '输入投票议题（如：是否采用方案 A？）', voteRun: '开始投票',
      voteSupport: '赞成', voteOppose: '反对', voteAbstain: '弃权', voteCardTitle: '圆桌投票', voteConfidence: '信心',
      voteDone: '全员投票完成', voting: '全员正在投票…', noVoteTopic: '请先输入投票议题',
      podcastBtn: '🎧 听圆桌', podcastOn: '播客模式已开启：新发言将自动朗读', podcastOff: '播客模式已关闭',
      snippetBtn: '📎 挂代码', snippetTitle: '挂入工作区代码切片 / git diff', snippetPathPh: '工作区相对路径，如 assets/chatroom.js',
      snippetStart: '起始行', snippetLines: '行数', snippetFile: '挂入文件切片', snippetDiff: '挂入 git diff',
      snippetAttached: '已挂入工作区切片：', snippetFail: '挂入代码切片失败',
      budgetChipTitle: '房间 Token 预算（点击调高预算或重置计数）', budgetCapLabel: '累计预算上限 (tokens，0 = 不限)',
      budgetSave: '保存预算', budgetReset: '重置已用计数', budgetResetDone: '已重置本房间累计 Token 计数',
      budgetSaved: '已更新房间预算上限', budgetExhaustedHint: '已达上限：点此调高预算或重置计数',
      forkBtn: '🌿 分叉', forkTitleSuffix: ' (分叉)', forkedNotify: '已从该消息分叉出平行房间',
      saveRuleMsg: '🛡️ 入避坑库', deleteConfirm: '确定删除该房间？将移入回收站保留 7 天，期间可随时还原。',
      autoStoppedBudget: '已达房间预算上限，提前停止',
      exportDone: '已导出 Markdown', exportFailed: '导出失败：', exportEmpty: '导出内容为空', exportDownloadHint: '（浏览器默认下载目录）',
      exportMdTitle: '📄 导出 Markdown', exportDirLabel: '保存目录', exportGo: '前往', exportUp: '⬆ 上级目录',
      exportDesktop: '桌面', exportDocuments: '文档', exportDownloads: '下载', exportHome: '主目录',
      exportFileName: '文件名', exportNewFolder: '+ 新建文件夹', exportNewFolderPh: '新文件夹名称', exportCreate: '创建',
      exportCancel: '取消', exportSave: '保存', exportSaving: '保存中…', exportLoading: '读取目录中…',
      exportEmptyDirs: '此目录下没有子文件夹', exportLoadDirsFail: '读取目录失败：', exportNoDir: '请先选择一个目录',
      exportOverwriteConfirm: '目标文件已存在，是否覆盖？',
      loadFailed: '聊天室加载失败', loadFailedPrefix: '聊天室加载失败：', openRoomFailed: '打开房间失败：', renderFailedPrefix: '渲染失败：', retry: '重试',
      triggerLabels: { mention: '被 @点名', blind: '首轮盲答', topic: '命中话题关键词', follow: '交叉反驳接力', round: '轮值补位' }
    },
    en: {
      rooms: 'Chatrooms', templates: '1-Click Templates', newRoom: '+ Blank Room',
      emptyHint: 'Pick a template on the left to start a multi-model room with auto heterogeneous model assignment.',
      send: 'Send ▶', nextRound: '▶ Next Round', autoChat: '🔥 Auto-Chat ×3', pause: '⏹ Pause',
      summarize: '📋 Summarize', exportMd: '📄 Export MD',
      blind: 'Blind R1', antiSyc: 'Anti-Sycophancy', allowPass: 'Allow [PASS]', autoDiscuss: 'Auto Cross-Discuss', followUp: 'Mutual @ Relay',
      lenLabel: 'Length', lenShort: 'Short (Chat)', lenMedium: 'Medium', lenDetailed: 'Detailed',
      spkLabel: 'Speakers', spkAll: 'All', spk3: '3', spk2: '2',
      autoAssign: '⚡ Auto-Assign', smartSeat: '🎯 Smart Seat', checkOnline: '📡 Check Online', addMember: '+ Member', inviteExpert: '+ Summon HaGemi',
      tabMembers: 'Members', tabMemory: 'Memory', tabSummary: 'Summary', tabPersonas: 'Personas',
      sharedFacts: 'L3 Shared Room Memory', addFactPh: 'Add a durable fact or rule for this room…',
      memberNotes: 'Per-Member Notebook (private)', addNotePh: 'Private note for this member…',
      episodesTitle: 'L2 Past Episodes', evalBoard: '3-Layer Eval Leaderboard',
      expertSearchPh: 'Search HaGemi (e.g. architect, writer, coach)…',
      myProfile: '👤 My Identity & Persona', myNamePh: 'Your nickname', myAvatarPh: 'Emoji', myBioPh: 'Your persona/bio (HaGemi remembers this)…',
      hostProfile: '🧠 Host (Gemini) Bubble Identity', hostPersonaPh: '(Default: 🧠 Host Gemini, or pick role)', hostNamePh: 'Host display name',
      placeholder: 'Type a message… (Enter to send, Shift+Enter for newline, type @ to mention)',
      mentionHint: '@Mention:', mentionAll: 'All',
      regen: '🔄 Retry', truncate: '🗑 Truncate',
      passLabel: 'Skipped with [PASS] (no new points)',
      blindPending: '🔒 Blind answer submitted, waiting for reveal…',
      sendCockpit: '🚀 Send to Cockpit', saveRule: '📌 Save as Rule',
      noSummary: 'No summary yet. Click "Summarize" to extract consensus, disagreements & actions.',
      tldr: 'TL;DR', consensus: 'Consensus', disagreements: 'Disagreements',
      actions: 'Action Items', ruleCands: 'Rule Candidates',
      createPersona: '+ New Persona', pName: 'Persona Name', pTag: 'Tagline', pPrompt: 'Persona System Prompt', save: 'Save',
      personaModeLabel: 'Mode', pmCompanion: 'Companion', pmImmersive: 'Immersive', intimateLabel: '🔒 Private',
      memSearchPh: '🔍 FTS5 search chats, memory & rules…', memSearchBtn: 'Search',
      memEnable: 'Cross-room memory', insertAnchor: '⚓ Insert Anchor', trashTitle: '🗑️ Persona Trash', restoreBtn: 'Restore',
      replyBtn: '↩ Reply', copyBtn: '📋 Copy', copied: 'Copied', pinBtn: '📌 Remember', pinnedMem: 'Pinned to room memory',
      thinkLabel: '💭 Reasoning Process (click to toggle)', filterPh: '🔍 Filter messages…', filterAll: 'All Members',
      budgetLabel: 'Budget', resetBudget: 'Reset', benchmarkBtn: '🧪 Benchmark',
      rulesBtn: '⚙️ Rules',
      rtBtn: 'Roundtable', rtTitle: 'Toggle mini roundtable & stance spectrum',
      filterBtn: 'Filter', filterTitle: 'Filter messages & room budget',
      memberCfg: 'Model & persona settings', blindSealed: 'Blind answer sealed · reveals when everyone submits',
      pickAvatar: '🎨 Pick HaGemi Portrait', clearAvatar: 'Clear Portrait',
      avatarPickerHint: 'Click a portrait to dress up (reuses 442 branding/ HaGemi portraits)',
      avatarSearchPh: 'Search portraits…', avatarEmpty: 'No matching portraits',
      personaLabel: 'Persona', modelLabel: 'Model', noModel: 'No model bound',
      ruleTips: {
        blind: 'Round 1 answers are hidden from peers until everyone submits, preventing groupthink.',
        auto: 'Automatically run a cross-discussion round right after Blind Round 1 reveals.',
        anti: 'Forbids empty agreement; members must add new evidence, edge cases, or challenges.',
        follow: 'Automatically triggers a follow-up turn when a member @mentions a peer.',
        pass: 'Allows members with nothing new to reply [PASS]; all-pass marks convergence.',
        intimate: 'Private partition: locks conversation inside this room, blocking cross-room memory export.',
        len: 'Controls reply verbosity: Short (chat-style), Medium, or Detailed.',
        spk: 'Limits how many members speak per round (All vs. 2-3 to save tokens).',
        pmode: 'Companion keeps tech analysis crisp; Immersive stays 100% in character.'
      },
      modes: { casual: '🛋️ Casual Lounge', debate: '⚔️ Council Debate', warroom: '🏗️ Project War Room', brainstorm: '🎭 Brainstorm' },
      billingOffload: 'Counts as Main-Model Savings', billingDirect: 'Direct External Usage',
      voteBtn: '🗳️ Vote', voteTitle: 'Structured vote for all members', voteTopicPh: 'Vote topic (e.g. Adopt Plan A?)', voteRun: 'Start Vote',
      voteSupport: 'Support', voteOppose: 'Oppose', voteAbstain: 'Abstain', voteCardTitle: 'Roundtable Vote', voteConfidence: 'Confidence',
      voteDone: 'Vote finished', voting: 'All members are voting…', noVoteTopic: 'Please enter a vote topic',
      podcastBtn: '🎧 Listen', podcastOn: 'Podcast mode on: new replies will be read aloud', podcastOff: 'Podcast mode off',
      snippetBtn: '📎 Snippet', snippetTitle: 'Attach workspace code snippet / git diff', snippetPathPh: 'Workspace-relative path, e.g. assets/chatroom.js',
      snippetStart: 'Start line', snippetLines: 'Lines', snippetFile: 'Attach File Slice', snippetDiff: 'Attach git diff',
      snippetAttached: 'Attached workspace snippet: ', snippetFail: 'Failed to attach snippet',
      budgetChipTitle: 'Room token budget (click to raise budget or reset counter)', budgetCapLabel: 'Budget cap (tokens, 0 = unlimited)',
      budgetSave: 'Save Budget', budgetReset: 'Reset Counter', budgetResetDone: 'Room token counter reset',
      budgetSaved: 'Room budget cap updated', budgetExhaustedHint: 'Limit reached: raise budget or reset counter here',
      forkBtn: '🌿 Fork', forkTitleSuffix: ' (Fork)', forkedNotify: 'Forked a parallel room from this message',
      saveRuleMsg: '🛡️ To Rules', deleteConfirm: 'Delete this room? It will move to Trash and be kept for 7 days (restorable anytime).',
      autoStoppedBudget: 'Stopped early: room budget reached',
      exportDone: 'Markdown exported', exportFailed: 'Export failed: ', exportEmpty: 'Export returned empty content', exportDownloadHint: ' (browser download folder)',
      exportMdTitle: '📄 Export Markdown', exportDirLabel: 'Save to folder', exportGo: 'Go', exportUp: '⬆ Parent folder',
      exportDesktop: 'Desktop', exportDocuments: 'Documents', exportDownloads: 'Downloads', exportHome: 'Home',
      exportFileName: 'File name', exportNewFolder: '+ New Folder', exportNewFolderPh: 'New folder name', exportCreate: 'Create',
      exportCancel: 'Cancel', exportSave: 'Save', exportSaving: 'Saving…', exportLoading: 'Loading folders…',
      exportEmptyDirs: 'No subfolders here', exportLoadDirsFail: 'Failed to load folder: ', exportNoDir: 'Please choose a folder first',
      exportOverwriteConfirm: 'The file already exists. Overwrite it?',
      loadFailed: 'Failed to load chatroom', loadFailedPrefix: 'Failed to load chatroom: ', openRoomFailed: 'Failed to open room: ', renderFailedPrefix: 'Render failed: ', retry: 'Retry',
      triggerLabels: { mention: '@mentioned', blind: 'Blind R1', topic: 'Topic keyword', follow: 'Cross-rebuttal', round: 'Round-robin' }
    }
  };

  function isEn() {
    if (state.lang) return state.lang === 'en';
    return (document.documentElement.lang === 'en') || (typeof window.CUR_LANG !== 'undefined' && window.CUR_LANG === 'en');
  }
  function t(k) { const d = I18N[isEn() ? 'en' : 'zh']; return d[k] || k; }
  function loc(obj) {
    if (!obj) return '';
    if (typeof obj === 'string') return obj;
    return isEn() ? (obj.en || obj.zh || '') : (obj.zh || obj.en || '');
  }
  // 页内确认弹窗优先（内嵌 sidecar 页面会静默压制原生 window.confirm 返回 false）
  function hasUsableConfirmModal() {
    if (typeof window.stituConfirm !== 'function') return false;
    const modal = document.getElementById('stitu-confirm-modal');
    if (!modal) return false;
    if (!document.getElementById('stitu-confirm-ok') || !document.getElementById('stitu-confirm-cancel')) return false;
    // 上一次确认弹窗仍未收尾（open 残留）属于非预期状态，退回原生 confirm 以免并发点击串台
    if (modal.classList.contains('open')) return false;
    return true;
  }
  async function confirmDialog(message, opts = {}) {
    const o = opts || {};
    const msg = String(message == null ? '' : message);
    const title = o.title || (isEn() ? 'Confirm' : '确认操作');
    const okText = o.okText || (isEn() ? 'Confirm' : '确认');
    const cancelText = o.cancelText || (isEn() ? 'Cancel' : '取消');
    const danger = o.danger !== false; // 默认危险操作样式
    if (hasUsableConfirmModal()) {
      try {
        const res = await window.stituConfirm({ title, message: msg, okText, cancelText, danger });
        return !!res;
      } catch (err) {
        console.warn('[chatroom] stituConfirm failed, fallback to window.confirm', err);
      }
    }
    try { return !!window.confirm(msg); } catch { return false; }
  }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function notify(msg, type) {
    if (typeof window.toast === 'function') window.toast(msg, type || 'ok');
  }
  const API_TIMEOUT_MS = 15000;
  async function api(url, opts) {
    const { timeoutMs = API_TIMEOUT_MS, signal: extSignal, ...rest } = opts || {};
    const ctrl = new AbortController();
    let timer = null;
    let timedOut = false;
    const onExtAbort = () => { try { ctrl.abort(extSignal?.reason); } catch { try { ctrl.abort(); } catch {} } };
    if (extSignal) {
      if (extSignal.aborted) onExtAbort();
      else { try { extSignal.addEventListener('abort', onExtAbort, { once: true }); } catch {} }
    }
    if (typeof timeoutMs === 'number' && timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        try { ctrl.abort(new Error('timeout')); } catch { try { ctrl.abort(); } catch {} }
      }, timeoutMs);
    }
    try {
      const r = await fetch(url, {
        headers: { 'Content-Type': 'application/json' },
        ...rest,
        signal: ctrl.signal
      });
      const j = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
      if (!r.ok || j.ok === false) throw new Error(j.error || ('HTTP ' + r.status));
      return j;
    } catch (err) {
      if (timedOut) {
        const te = new Error(`请求超时（${timeoutMs}ms）：${url}`);
        te.name = 'TimeoutError';
        throw te;
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
      if (extSignal) { try { extSignal.removeEventListener('abort', onExtAbort); } catch {} }
    }
  }
  function renderFatal(err) {
    const el = state.root;
    if (!el) return;
    const msg = esc(err?.message || String(err || ''));
    el.innerHTML = `<div class="cr-col cr-fatal">
      <div class="cr-fatal-title">${esc(t('loadFailed'))}</div>
      <div class="cr-fatal-msg">${msg}</div>
      <button type="button" class="cr-mini-btn" style="padding:5px 14px" onclick="window.HaGemiChatroom && window.HaGemiChatroom.refresh()">${esc(t('retry'))}</button>
    </div>`;
  }

  const state = {
    root: null,
    lang: null,
    rooms: [],
    templates: [],
    personas: [],
    modePresets: {},
    providers: [],
    activeRoomId: null,
    room: null,
    messages: [],
    summaries: [],
    memory: { sharedFacts: [], memberNotes: {} },
    globalNotes: {},
    episodes: [],
    evalMatrix: [],
    experts: [],
    expertPickerOpen: false,
    userProfile: { name: '群主', avatar: '😎', avatarUrl: '', bio: '' },
    hostProfile: { name: '主脑 Gemini', avatar: '🧠', avatarUrl: '', color: '#6366f1', personaId: '' },
    modelHealth: {},
    pendingAttachments: [],
    pendingQueue: [],
    queuePaused: false,
    inFlightTurn: false,
    memSearchQuery: '',
    memSearchResults: [],
    trashPersonas: [],
    trashRooms: [],
    roomTrashOpen: false,
    journalEntries: [],
    replyTo: null,
    msgFilterText: '',
    msgFilterMember: '',
    rulesMenuOpen: false,
    filterMenuOpen: false,
    rtOpen: false,
    avatarLibrary: null,
    expandedMembers: {},
    delegatedBound: false,
    lastSeenCounts: (() => {
      try {
        const parsed = JSON.parse(localStorage.getItem('cr_last_seen_v1') || '{}');
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
      } catch { return {}; }
    })(),
    unreadTimer: null,
    snapshot: null,
    selectedMentions: new Set(),
    atOpen: false,
    atItems: [],
    atIndex: 0,
    atStartPos: -1,
    rightTab: 'members',
    sse: null,
    sseRoomId: null,
    roomLoadSeq: 0,
    roomLoadAbort: null,
    statusText: '',
    budgetMenuOpen: false,
    snippetMenuOpen: false,
    voteMenuOpen: false,
    podcastOn: false,
    blindRevealAnim: false,
    blindRevealTimer: null
  };

  function closeSse() {
    if (state.sse) { try { state.sse.close(); } catch {} state.sse = null; }
    state.sseRoomId = null;
  }

  function saveLastSeen() {
    try { localStorage.setItem('cr_last_seen_v1', JSON.stringify(state.lastSeenCounts || {})); } catch {}
  }

  function markRoomRead(roomId, msgCount) {
    if (!roomId) return;
    state.lastSeenCounts[roomId] = Math.max(Number(msgCount) || 0, Number(state.lastSeenCounts[roomId]) || 0);
    saveLastSeen();
    const rm = state.rooms.find(x => x.id === roomId);
    if (rm) rm.messageCount = state.lastSeenCounts[roomId];
  }

  function getUnreadCount(rm) {
    if (!rm || rm.id === state.activeRoomId) return 0;
    const total = Number(rm.messageCount) || 0;
    if (state.lastSeenCounts[rm.id] === undefined) {
      // 首次见到该房间时以当前消息数为基线，只对后续新消息亮红点
      state.lastSeenCounts[rm.id] = total;
      saveLastSeen();
      return 0;
    }
    return Math.max(0, total - (Number(state.lastSeenCounts[rm.id]) || 0));
  }

  function startUnreadPoller() {
    if (state.unreadTimer) return;
    state.unreadTimer = setInterval(async () => {
      if (document.hidden) return;
      if (!state.root || !document.body.contains(state.root)) return;
      try {
        const res = await api('/api/chatrooms');
        state.rooms = res.rooms || [];
        renderRoomsOnly();
        if (state.activeRoomId) {
          const curRoom = state.rooms.find(r => r.id === state.activeRoomId);
          if (curRoom && Number(curRoom.messageCount || 0) > (state.messages || []).length) {
            await refreshMessagesQuietly(state.activeRoomId);
          }
        }
      } catch {}
    }, 8000);
  }

  function connectSse(roomId) {
    closeSse();
    if (!roomId) return;
    try {
      const es = new EventSource('/api/chatrooms/' + encodeURIComponent(roomId) + '/events');
      state.sse = es;
      state.sseRoomId = roomId;
      es.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          if (data.type === 'member_start') {
            state.statusText = `⏳ ${data.senderName || data.memberId}${data.model ? ' (' + data.model + ')' : ''} 思考中…`;
            updateStatusStrip();
          } else if (data.type === 'member_delta') {
            upsertStreamingBubble(data);
          } else if (data.type === 'budget_exceeded') {
            state.statusText = '';
            updateStatusStrip();
            notify(isEn() ? `Room budget exceeded (${data.usedTokens}/${data.budgetTokens})` : `本房间累计预算已用尽（${data.usedTokens} / ${data.budgetTokens} tokens）`, 'err');
          } else if (data.type === 'round_started') {
            state.statusText = isEn() ? `Round ${data.round || ''} started…` : `第 ${data.round || ''} 轮讨论进行中…`;
            updateStatusStrip();
          } else if ((data.type === 'user_message' || data.type === 'member_message') && data.message) {
            appendOrReplaceMessage(data.message);
            if (data.type === 'member_message' && data.message.role !== 'user' && data.message.senderType !== 'vote') {
              const memIdx = Math.max(0, (state.room?.members || []).findIndex(x => (x.memberId || x.id) === data.message.memberId));
              window.HaGemiTheater?.speakMessage?.(data.message.content, memIdx);
            }
          } else if (
            data.type === 'blind_reveal' || data.type === 'blind_revealed' ||
            data.type === 'round_done' || data.type === 'converged' ||
            data.type === 'aborted' || data.type === 'round_aborted' ||
            data.type === 'summary_done' || data.type === 'summary_created' ||
            data.type === 'member_done' ||
            data.type === 'member_pass' || data.type === 'member_error' ||
            data.type === 'message_regenerated'
          ) {
            if (data.type === 'blind_reveal' || data.type === 'blind_revealed') state.blindRevealAnim = true;
            if (data.type === 'converged') notify(isEn() ? 'All members passed — discussion converged.' : '全员 [PASS]，观点已收敛，可点击一键总结');
            if (data.type === 'round_done' || data.type === 'aborted' || data.type === 'round_aborted' || data.type === 'summary_done' || data.type === 'summary_created') {
              state.statusText = '';
              updateStatusStrip();
            }
            refreshMessagesQuietly(roomId);
          }
        } catch {}
      };
    } catch {}
  }

  function formatMessageBody(txt) {
    const raw = String(txt || '');
    const openIdx = raw.indexOf('<think>');
    if (openIdx >= 0) {
      let html = '';
      const before = raw.slice(0, openIdx);
      if (before) html += esc(before);
      const afterOpen = raw.slice(openIdx + 7);
      const closeIdx = afterOpen.indexOf('</think>');
      if (closeIdx >= 0) {
        const thinkTxt = afterOpen.slice(0, closeIdx).trim();
        const tailTxt = afterOpen.slice(closeIdx + 8).trim();
        if (thinkTxt) {
          html += `<details class="cr-think-box"><summary>${esc(t('thinkLabel'))}</summary><div class="cr-think-body">${esc(thinkTxt)}</div></details>`;
        }
        if (tailTxt) html += esc(tailTxt);
      } else {
        html += `<details class="cr-think-box" open><summary>${esc(t('thinkLabel'))}</summary><div class="cr-think-body">${esc(afterOpen)}</div></details>`;
      }
      return html;
    }
    return esc(raw);
  }

  function upsertStreamingBubble(data) {
    const box = state.root && state.root.querySelector('#cr-messages');
    if (!box || !data?.memberId) return;
    const nearBottom = (box.scrollHeight - box.scrollTop - box.clientHeight) < 100;
    const sel = `[data-cr-stream="${CSS.escape(String(data.memberId))}"]`;
    let row = box.querySelector(sel);
    if (!row) {
      const color = data.color || pickColor(data.senderName || data.memberId);
      const avHtml = renderAvatarHtml({ avatarUrl: data.avatarUrl || '', avatar: data.avatar || '', name: data.senderName || data.memberId, color, isSelf: false, personaId: data.personaId || '', speaking: true });
      const wrap = document.createElement('div');
      wrap.className = 'cr-msg-row other cr-streaming-row';
      wrap.style.setProperty('--role-col', color);
      wrap.setAttribute('data-cr-stream', String(data.memberId));
      wrap.innerHTML = `
        ${avHtml}
        <div class="cr-msg-col">
          <div class="cr-msg-namebar">
            <span class="cr-msg-sender">${esc(data.senderName || data.memberId)}</span>
            <span class="cr-msg-meta">⏳ streaming…</span>
          </div>
          <div class="cr-msg" style="--role-col:${esc(color)}">
            <div class="cr-msg-body"></div>
          </div>
        </div>
      `;
      box.appendChild(wrap);
      row = wrap;
    }
    const bodyEl = row.querySelector('.cr-msg-body');
    if (bodyEl) {
      const content = data.content || '';
      const cleanContent = window.HaGemiTheater?.extractMood ? window.HaGemiTheater.extractMood(content).cleanText : content;
      bodyEl.innerHTML = cleanContent ? formatMessageBody(cleanContent) : '<span class="cr-typing-dots"><span></span><span></span><span></span></span>';
    }
    if (nearBottom) box.scrollTop = box.scrollHeight;
  }

  function appendOrReplaceMessage(msg) {
    if (!msg || !state.room) return;
    const box = state.root && state.root.querySelector('#cr-messages');
    if (msg.memberId && box) {
      const streamRow = box.querySelector(`[data-cr-stream="${CSS.escape(String(msg.memberId))}"]`);
      if (streamRow) streamRow.remove();
    }
    if (msg.role === 'user') {
      const optIdx = state.messages.findIndex(x => String(x.id || '').startsWith('opt_') && x.content === msg.content);
      if (optIdx >= 0) {
        state.messages[optIdx] = msg;
        renderMessagesOnly(false);
        return;
      }
    }
    const idx = state.messages.findIndex(x => x.id && x.id === msg.id);
    if (idx >= 0) state.messages[idx] = msg;
    else state.messages.push(msg);
    markRoomRead(state.room.id, state.messages.length);
    renderMessagesOnly(false);
  }

  async function refreshMessagesQuietly(roomId) {
    if (!roomId || roomId !== state.activeRoomId) return;
    try {
      const res = await api('/api/chatrooms/' + encodeURIComponent(roomId));
      if (roomId !== state.activeRoomId) return;
      state.room = res.room;
      state.messages = res.messages || [];
      state.summaries = res.summaries || [];
      markRoomRead(roomId, state.messages.length);
      renderMessagesOnly(false);
    } catch {}
  }

  function updateStatusStrip() {
    const el = state.root && state.root.querySelector('#cr-status-strip');
    if (!el) return;
    if (state.statusText) {
      el.classList.add('show');
      const sp = el.querySelector('.cr-st-txt');
      if (sp) sp.textContent = state.statusText;
    } else {
      el.classList.remove('show');
    }
  }

  async function loadProviders() {
    try {
      const st = await fetch('/api/orch/state').then(x => x.json());
      state.providers = (st?.config?.providers || []).filter(p => p.enabled);
    } catch { state.providers = []; }
  }

  async function loadAvatarLibrary() {
    if (Array.isArray(state.avatarLibrary) && state.avatarLibrary.length) return state.avatarLibrary;
    try {
      const res = await api('/api/avatars');
      const map = res?.avatars || {};
      state.avatarLibrary = Object.entries(map)
        .map(([slug, url]) => ({ slug, url }))
        .sort((a, b) => a.slug.localeCompare(b.slug));
      window._HAGEMI_AVATAR_LIBRARY = { avatars: map };
    } catch { state.avatarLibrary = []; }
    return state.avatarLibrary;
  }

  function resolveAvatarUrl(opts) {
    if (window.HagemiVisuals && typeof window.HagemiVisuals.resolveAvatarUrl === 'function') {
      return window.HagemiVisuals.resolveAvatarUrl(opts || {});
    }
    return String(opts?.avatarUrl || '').trim();
  }

  async function loadOverview() {
    try {
      await loadProviders();
      await loadAvatarLibrary();
      const res = await api('/api/chatrooms');
      state.rooms = res.rooms || [];
      state.templates = res.templates || [];
      state.personas = res.personas || [];
      state.modePresets = res.modePresets || {};
      if (res.userProfile) state.userProfile = res.userProfile;
      if (res.hostProfile) state.hostProfile = res.hostProfile;
      if (res.modelHealth) state.modelHealth = res.modelHealth;
      if (state.activeRoomId && !state.rooms.some(r => r.id === state.activeRoomId)) {
        state.activeRoomId = null; state.room = null; state.messages = []; state.summaries = [];
        closeSse();
      }
      if (!state.activeRoomId && state.rooms.length) {
        try {
          await loadRoomDetail(state.rooms[0].id, false);
        } catch (detailErr) {
          console.error('[chatroom] loadRoomDetail failed', detailErr);
          notify(t('openRoomFailed') + (detailErr?.message || String(detailErr)), 'err');
          state.room = null; state.messages = []; state.summaries = [];
          render();
        }
      } else {
        render();
      }
      startUnreadPoller();
      api('/api/chatrooms/trash').then(r => {
        state.trashRooms = r.trash || [];
        renderRoomsOnly();
      }).catch(() => {});
    } catch (err) {
      console.error('[chatroom] loadOverview failed', err);
      notify(t('loadFailedPrefix') + (err?.message || String(err)), 'err');
      renderFatal(err);
    }
  }

  async function loadRoomDetail(roomId, quiet) {
    if (!roomId) return;
    const prevId = state.activeRoomId;
    const seq = ++state.roomLoadSeq;
    if (state.roomLoadAbort) { try { state.roomLoadAbort.abort(); } catch {} }
    const abort = new AbortController();
    state.roomLoadAbort = abort;
    const signal = abort.signal;
    // 切换房间前先断开旧 SSE，释放 HTTP/1.1 连接（同一 origin 连接数有限，否则并发请求会被饿死）
    if (prevId !== roomId) closeSse();
    try {
      let res;
      try {
        res = await api('/api/chatrooms/' + encodeURIComponent(roomId), { signal });
      } catch (err) {
        if (seq !== state.roomLoadSeq) return;
        throw err;
      }
      if (seq !== state.roomLoadSeq) return;
      state.activeRoomId = roomId;
      state.room = res.room;
      state.messages = res.messages || [];
      state.summaries = res.summaries || [];
      state.snapshot = res.snapshot || null;
      markRoomRead(roomId, state.messages.length);
      try {
        const [memRes, evRes] = await Promise.all([
          api('/api/chatrooms/' + encodeURIComponent(roomId) + '/memory', { signal }).catch(() => null),
          api('/api/chatrooms/eval-matrix', { signal }).catch(() => null)
        ]);
        if (seq !== state.roomLoadSeq) return;
        if (memRes) {
          state.memory = memRes.memory || { sharedFacts: [], memberNotes: {} };
          state.episodes = memRes.episodes || [];
          state.globalNotes = memRes.globalNotes || {};
        }
        if (evRes) { state.evalMatrix = evRes.matrix?.entries || []; }
      } catch {}
      if (seq !== state.roomLoadSeq) return;
      if (prevId !== roomId) {
        state.selectedMentions.clear();
        state.rulesMenuOpen = false;
        state.filterMenuOpen = false;
        state.budgetMenuOpen = false;
        state.snippetMenuOpen = false;
        state.voteMenuOpen = false;
        state.blindRevealAnim = false;
        window.HaGemiTheater?.stopSpeaking?.();
        connectSse(roomId);
        render();
        const box = state.root && state.root.querySelector('#cr-messages');
        if (box) box.scrollTop = box.scrollHeight;
      } else {
        // 快速 A→B→A 切回原 active 房间时 SSE 已在切离时关闭，此处补连
        if (state.sseRoomId !== roomId) connectSse(roomId);
        if (quiet) {
          renderMessagesOnly(false);
        } else {
          render();
          const box = state.root && state.root.querySelector('#cr-messages');
          if (box) box.scrollTop = box.scrollHeight;
        }
      }
    } finally {
      if (state.roomLoadAbort === abort) state.roomLoadAbort = null;
    }
  }

  async function createFromTemplate(templateId) {
    const res = await api('/api/chatrooms', {
      method: 'POST',
      body: JSON.stringify({ templateId, autoAssign: true })
    });
    notify(isEn() ? 'Room created with heterogeneous models' : '已按模板开房并完成异构模型分配');
    await loadOverview();
    if (res.room?.id) await loadRoomDetail(res.room.id, false);
  }

  async function createBlankRoom() {
    const res = await api('/api/chatrooms', {
      method: 'POST',
      body: JSON.stringify({ title: isEn() ? 'New Discussion' : '新建讨论组', mode: 'debate', autoAssign: true })
    });
    await loadOverview();
    if (res.room?.id) await loadRoomDetail(res.room.id, false);
  }

  function renderQueueBar() {
    const bar = state.root && state.root.querySelector('#cr-queue-bar');
    if (!bar) return;
    const q = state.pendingQueue || [];
    if (!q.length) { bar.innerHTML = ''; return; }
    const en = isEn();
    const pauseTag = state.queuePaused
      ? `<span style="color:var(--warn);font-weight:600">${en ? '⏸ Paused (error)' : '⏸ 已暂停（上轮异常）'}</span><button type="button" class="cr-mini-btn" data-cr-queue-resume="1">${en ? 'Resume' : '继续发送'}</button>`
      : `<span>${en ? `Queued (${q.length})` : `待发队列 (${q.length})`}</span>`;
    bar.innerHTML = `<div class="cr-reply-bar" style="gap:6px;flex-wrap:wrap">
      ${pauseTag}
      ${q.map((item, idx) => `<span class="cr-att-chip" title="${esc(item.content)}">${esc(item.content.slice(0, 28))}${item.content.length > 28 ? '…' : ''} <button type="button" data-cr-queue-rm="${idx}">✕</button></span>`).join('')}
      <button type="button" class="cr-mini-btn" data-cr-queue-clear="1">${en ? 'Clear' : '清空'}</button>
    </div>`;
  }

  async function sendTurn(overridePayload = null) {
    if (!state.room) return;
    const ta = state.root.querySelector('#cr-input');
    const content = overridePayload ? String(overridePayload.content || '').trim() : (ta?.value || '').trim();
    const attachments = overridePayload ? (overridePayload.attachments || []) : state.pendingAttachments.slice();
    if (!content && attachments.length === 0) return;
    if (!overridePayload && ta) ta.value = '';
    const mentions = overridePayload ? (overridePayload.mentions || []) : Array.from(state.selectedMentions);
    if (!overridePayload) {
      state.selectedMentions.clear();
      state.pendingAttachments = [];
      state.root.querySelectorAll('[data-cr-mention]').forEach(ch => ch.classList.remove('active'));
      const attBar = state.root.querySelector('#cr-att-list');
      if (attBar) attBar.innerHTML = '';
    }
    const roomId = state.room.id;

    // 运行中发送自动入待发队列（不丢消息、不盲目并发撞车）
    if (state.inFlightTurn && !overridePayload) {
      state.pendingQueue.push({ content, mentions, attachments });
      renderQueueBar();
      notify(isEn() ? `Queued (${state.pendingQueue.length})` : `当前回合进行中，已加入待发队列（第 ${state.pendingQueue.length} 条）`);
      return;
    }

    // /lens 快捷召唤网页副脑（免 API Key 联网调研 / 打擂台免费裁判）
    if (/^\/lens(?:\s|$)/i.test(content) && window.HaGemiChatBridge?.lensReply) {
      state.inFlightTurn = true;
      state.statusText = isEn() ? 'Calling Web Brain (Gemini Web)…' : '正在召唤网页副脑 (Gemini Web)…';
      updateStatusStrip();
      let okLens = false;
      try {
        const promptArg = content.replace(/^\/lens\s*/i, '').trim();
        const lRes = await window.HaGemiChatBridge.lensReply(roomId, promptArg);
        okLens = Boolean(lRes?.ok);
        await loadRoomDetail(roomId, false);
      } catch (e) {
        notify(e.message, 'err');
      } finally {
        state.inFlightTurn = false;
        state.statusText = '';
        updateStatusStrip();
        if (okLens) {
          setTimeout(() => { drainQueue(); }, 0);
        } else if (state.pendingQueue.length) {
          state.queuePaused = true;
          renderQueueBar();
        }
      }
      return;
    }

    // 斜杠命令拦截（/grill /spec /ticket /verify /arena /dispatch）
    if (/^\/(grill|spec|ticket|verify|arena|dispatch)(?:\s|$)/i.test(content) && window.HaGemiChatBridge?.runSlashCommand) {
      state.inFlightTurn = true;
      state.statusText = isEn() ? `Running ${content.split(/\s+/)[0]}…` : `正在执行指令 ${content.split(/\s+/)[0]}…`;
      updateStatusStrip();
      let okSlash = false;
      try {
        const res = await window.HaGemiChatBridge.runSlashCommand(roomId, content);
        if (res.ok && res.data?.delegateTo === 'dispatch') {
          const dRes = await window.HaGemiChatBridge.dispatchRoomTask(roomId, res.data.task || '');
          okSlash = Boolean(dRes?.ok);
        } else if (res.ok) {
          okSlash = true;
          notify(isEn() ? `Executed /${res.data?.command}` : `已执行 /${res.data?.command}`);
        } else {
          notify(res.data?.error || (isEn() ? 'Slash command failed' : '斜杠指令执行失败'), 'err');
        }
        await loadRoomDetail(roomId, false);
      } catch (e) {
        notify(e.message, 'err');
      } finally {
        state.inFlightTurn = false;
        state.statusText = '';
        updateStatusStrip();
        if (!okSlash && state.pendingQueue.length) {
          state.queuePaused = true;
          renderQueueBar();
        } else if (!state.queuePaused && state.pendingQueue.length) {
          const next = state.pendingQueue.shift();
          renderQueueBar();
          setTimeout(() => sendTurn(next), 50);
        }
      }
      return;
    }

    // 乐观上屏：按回车瞬间立刻在聊天流里渲染用户自己的气泡，无需等模型返回！
    const mentionNames = mentions.map(id => {
      if (id === '__ALL__' || id === '__all__') return t('mentionAll');
      const found = (state.room.members || []).find(x => (x.memberId || x.id) === id);
      return found ? (found.displayName || id) : id;
    });
    const replyTo = state.replyTo ? { id: state.replyTo.id, senderName: state.replyTo.senderName || state.replyTo.memberName || '', snippet: String(state.replyTo.content || '').slice(0, 80) } : null;
    state.replyTo = null;
    state.messages.push({
      id: 'opt_' + Date.now(),
      role: 'user',
      senderType: 'user',
      senderName: state.userProfile?.name || '群主',
      avatar: state.userProfile?.avatar || '😎',
      avatarUrl: state.userProfile?.avatarUrl || '',
      content: content || (attachments.length ? `[发送了 ${attachments.length} 个文件]` : ''),
      mentions,
      mentionNames,
      attachments,
      replyTo,
      createdAt: Date.now()
    });
    renderMessagesOnly(true);
    const rqEl = state.root && state.root.querySelector('#cr-reply-bar');
    if (rqEl) rqEl.innerHTML = '';
    state.inFlightTurn = true;
    state.statusText = isEn() ? 'Running discussion round…' : '正在驱动哈基米发言…';
    updateStatusStrip();
    let hadErr = false;
    try {
      const turnRes = await api('/api/chatrooms/' + encodeURIComponent(roomId) + '/turn', {
        method: 'POST',
        body: JSON.stringify({ content, mentions, attachments, replyTo }),
        timeoutMs: 0
      });
      if (turnRes?.modelHealth) state.modelHealth = turnRes.modelHealth;
      api('/api/chatrooms').then(r => { state.rooms = r.rooms || []; renderRoomsOnly(); }).catch(() => {});
    } catch (e) {
      hadErr = true;
      notify(e.message, 'err');
    } finally {
      state.inFlightTurn = false;
      state.statusText = '';
      updateStatusStrip();
      if (hadErr && state.pendingQueue.length) {
        state.queuePaused = true;
        renderQueueBar();
      } else if (!state.queuePaused && state.pendingQueue.length) {
        const next = state.pendingQueue.shift();
        renderQueueBar();
        setTimeout(() => sendTurn(next), 50);
      }
    }
  }

  async function nextRound() {
    if (!state.room) return;
    state.statusText = isEn() ? 'Running next round…' : '正在进行下一轮交锋…';
    updateStatusStrip();
    try {
      await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/next-round', { method: 'POST', body: '{}', timeoutMs: 0 });
      await loadRoomDetail(state.room.id, false);
    } catch (e) { notify(e.message, 'err'); }
    finally { state.statusText = ''; updateStatusStrip(); }
  }

  async function runAutoChat() {
    if (!state.room) return;
    state.statusText = isEn() ? 'HaGemi members are chatting on their own (3 rounds)…' : '🔥 哈基米们正在自由热聊（连聊 3 轮，随时可点暂停）…';
    updateStatusStrip();
    try {
      const res = await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/auto-chat', { method: 'POST', body: JSON.stringify({ rounds: 3 }), timeoutMs: 0 });
      const r = res?.result || {};
      if (r.stoppedByBudget) {
        notify(isEn()
          ? `${t('autoStoppedBudget')}${r.usedTokens ? ` (${r.usedTokens}/${r.budgetTokens})` : ''}`
          : `已达房间预算上限，提前停止${r.usedTokens ? `（${r.usedTokens} / ${r.budgetTokens} tokens）` : ''}，可在顶栏调高预算或重置计数`, 'err');
      }
      await loadRoomDetail(state.room.id, false);
    } catch (e) { notify(e.message, 'err'); }
    finally { state.statusText = ''; updateStatusStrip(); }
  }

  async function abortCurrent() {
    if (!state.room) return;
    try {
      await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/abort', { method: 'POST', body: '{}' });
      notify(isEn() ? 'Round paused' : '已立即暂停本轮讨论');
      state.statusText = '';
      updateStatusStrip();
    } catch (e) { notify(e.message, 'err'); }
  }

  async function doSummarize() {
    if (!state.room) return;
    state.statusText = isEn() ? 'Synthesizing summary…' : '主席正在提炼结构化纪要…';
    updateStatusStrip();
    try {
      await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/summarize', { method: 'POST', body: '{}', timeoutMs: 0 });
      state.rightTab = 'summary';
      notify(isEn() ? 'Summary generated' : '结构化纪要已生成');
      await loadRoomDetail(state.room.id, true);
    } catch (e) { notify(e.message, 'err'); }
    finally { state.statusText = ''; updateStatusStrip(); }
  }

  let exportModalCleanup = null;
  function closeExportModal() {
    if (exportModalCleanup) { try { exportModalCleanup(); } catch {} exportModalCleanup = null; }
    const old = document.getElementById('cr-export-modal');
    if (old) old.remove();
  }

  function openExportDirModal({ roomId, fileName: defaultFileName }) {
    closeExportModal();
    const sep = isEn() ? ': ' : '：';
    const SHORTCUT_LABEL = {
      desktop: t('exportDesktop'), documents: t('exportDocuments'),
      downloads: t('exportDownloads'), home: t('exportHome')
    };
    let currentDir = '';
    let saving = false;
    let loadSeq = 0;
    let lastDirSaved = '';
    try { lastDirSaved = localStorage.getItem('hagemi_export_dir') || ''; } catch {}

    const overlay = document.createElement('div');
    overlay.id = 'cr-export-modal';
    overlay.className = 'cr-export-overlay';
    overlay.innerHTML = `
      <div class="cr-export-box" role="dialog" aria-modal="true" aria-label="${esc(t('exportMdTitle'))}">
        <div class="cr-export-hdr">
          <span class="cr-export-title">${esc(t('exportMdTitle'))}</span>
          <button type="button" class="cr-export-x" id="cr-exp-close" title="${esc(t('exportCancel'))}">✕</button>
        </div>
        <div class="cr-export-body">
          <div class="cr-exp-field">
            <label class="cr-exp-label" for="cr-exp-path">${esc(t('exportDirLabel'))}</label>
            <div class="cr-exp-path-row">
              <input id="cr-exp-path" class="cr-exp-input" type="text" spellcheck="false" autocomplete="off" />
              <button type="button" class="cr-mini-btn" id="cr-exp-go">${esc(t('exportGo'))}</button>
            </div>
          </div>
          <div class="cr-exp-shortcuts" id="cr-exp-shortcuts"></div>
          <div class="cr-exp-list" id="cr-exp-list"><div class="cr-exp-empty">${esc(t('exportLoading'))}</div></div>
          <div class="cr-exp-mkdir" id="cr-exp-mkdir" style="display:none">
            <input id="cr-exp-mkdir-name" class="cr-exp-input" type="text" maxlength="80" autocomplete="off" placeholder="${esc(t('exportNewFolderPh'))}" />
            <button type="button" class="cr-mini-btn primary" id="cr-exp-mkdir-ok">${esc(t('exportCreate'))}</button>
            <button type="button" class="cr-mini-btn" id="cr-exp-mkdir-cancel">${esc(t('exportCancel'))}</button>
          </div>
          <div class="cr-exp-field">
            <label class="cr-exp-label" for="cr-exp-filename">${esc(t('exportFileName'))}</label>
            <input id="cr-exp-filename" class="cr-exp-input" type="text" spellcheck="false" autocomplete="off" value="${esc(defaultFileName)}" />
          </div>
          <div class="cr-exp-error" id="cr-exp-error"></div>
        </div>
        <div class="cr-export-ftr">
          <button type="button" class="cr-mini-btn" id="cr-exp-newdir">${esc(t('exportNewFolder'))}</button>
          <span class="cr-export-spacer"></span>
          <button type="button" class="cr-mini-btn" id="cr-exp-cancel">${esc(t('exportCancel'))}</button>
          <button type="button" class="cr-mini-btn primary" id="cr-exp-save">${esc(t('exportSave'))}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    const q = (sel) => overlay.querySelector(sel);
    const pathInput = q('#cr-exp-path');
    const listEl = q('#cr-exp-list');
    const shortcutsEl = q('#cr-exp-shortcuts');
    const errorEl = q('#cr-exp-error');
    const fileNameInput = q('#cr-exp-filename');
    const mkdirBar = q('#cr-exp-mkdir');
    const mkdirName = q('#cr-exp-mkdir-name');
    const saveBtn = q('#cr-exp-save');
    const setError = (msg) => { errorEl.textContent = msg || ''; };

    function renderDirs(data) {
      currentDir = data.path || '';
      pathInput.value = currentDir;
      const chips = [];
      for (const s of (Array.isArray(data.shortcuts) ? data.shortcuts : [])) {
        chips.push(`<button type="button" class="cr-exp-chip${s.path === currentDir ? ' active' : ''}" data-exp-nav="${esc(s.path)}">${esc(SHORTCUT_LABEL[s.key] || s.key)}</button>`);
      }
      for (const d of (Array.isArray(data.drives) ? data.drives : [])) {
        chips.push(`<button type="button" class="cr-exp-chip${d === currentDir ? ' active' : ''}" data-exp-nav="${esc(d)}" title="${esc(d)}">${esc(d.replace(/\\$/, ''))}</button>`);
      }
      shortcutsEl.innerHTML = chips.join('');
      const rows = [];
      if (data.parent) {
        rows.push(`<button type="button" class="cr-exp-row" data-exp-nav="${esc(data.parent)}"><span class="cr-exp-ico">↩</span><span class="cr-exp-name">${esc(t('exportUp'))}</span></button>`);
      }
      for (const d of (Array.isArray(data.dirs) ? data.dirs : [])) {
        rows.push(`<button type="button" class="cr-exp-row" data-exp-nav="${esc(d.path)}"><span class="cr-exp-ico">📁</span><span class="cr-exp-name">${esc(d.name)}</span></button>`);
      }
      if (!rows.length) rows.push(`<div class="cr-exp-empty">${esc(t('exportEmptyDirs'))}</div>`);
      if (data.truncated) rows.push(`<div class="cr-exp-empty">…</div>`);
      listEl.innerHTML = rows.join('');
      listEl.scrollTop = 0;
    }

    async function loadDir(dir) {
      const seq = ++loadSeq;
      setError('');
      listEl.innerHTML = `<div class="cr-exp-empty">${esc(t('exportLoading'))}</div>`;
      try {
        const res = await api('/api/chatrooms/fs/dirs' + (dir ? ('?path=' + encodeURIComponent(dir)) : ''));
        if (seq !== loadSeq) return;
        renderDirs(res);
      } catch (e) {
        if (seq !== loadSeq) return;
        if (dir) { return loadDir(''); }
        setError(t('exportLoadDirsFail') + (e.message || ''));
        listEl.innerHTML = `<div class="cr-exp-empty">${esc(t('exportEmptyDirs'))}</div>`;
      }
    }

    async function doSave() {
      if (saving) return;
      setError('');
      if (!currentDir) { setError(t('exportNoDir')); return; }
      const fileName = String(fileNameInput.value || '').trim() || defaultFileName;
      saving = true;
      const label = saveBtn.textContent;
      saveBtn.disabled = true;
      saveBtn.textContent = t('exportSaving');
      try {
        const lang = isEn() ? 'en' : 'zh';
        const payload = { dir: currentDir, fileName, lang };
        let res;
        try {
          res = await api('/api/chatrooms/' + encodeURIComponent(roomId) + '/export-md', { method: 'POST', body: JSON.stringify(payload) });
        } catch (e) {
          if (/already exists/i.test(String(e.message || ''))) {
            const okOverwrite = await confirmDialog(t('exportOverwriteConfirm'), {
              title: isEn() ? 'Overwrite File' : '覆盖文件',
              okText: isEn() ? 'Overwrite' : '覆盖',
              cancelText: isEn() ? 'Cancel' : '取消',
              danger: true
            });
            if (!okOverwrite) return;
            res = await api('/api/chatrooms/' + encodeURIComponent(roomId) + '/export-md', { method: 'POST', body: JSON.stringify({ ...payload, overwrite: true }) });
          } else {
            throw e;
          }
        }
        try { localStorage.setItem('hagemi_export_dir', currentDir); } catch {}
        closeExportModal();
        notify(`${t('exportDone')}${sep}${res.path || fileName}`);
      } catch (e) {
        setError(String(e.message || e));
      } finally {
        saving = false;
        saveBtn.disabled = false;
        saveBtn.textContent = label;
      }
    }

    async function doMkdir() {
      const name = mkdirName.value.trim();
      if (!name) return;
      setError('');
      try {
        const res = await api('/api/chatrooms/fs/mkdir', { method: 'POST', body: JSON.stringify({ path: currentDir, name }) });
        mkdirBar.style.display = 'none';
        mkdirName.value = '';
        await loadDir(res.path || currentDir);
      } catch (e) {
        setError(String(e.message || e));
      }
    }

    listEl.addEventListener('click', (e) => {
      const row = e.target.closest('[data-exp-nav]');
      if (row) loadDir(row.dataset.expNav);
    });
    shortcutsEl.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-exp-nav]');
      if (chip) loadDir(chip.dataset.expNav);
    });
    q('#cr-exp-go').addEventListener('click', () => loadDir(pathInput.value.trim()));
    pathInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); loadDir(pathInput.value.trim()); }
    });
    q('#cr-exp-newdir').addEventListener('click', () => {
      mkdirBar.style.display = 'flex';
      mkdirName.value = '';
      mkdirName.focus();
    });
    q('#cr-exp-mkdir-cancel').addEventListener('click', () => { mkdirBar.style.display = 'none'; });
    q('#cr-exp-mkdir-ok').addEventListener('click', doMkdir);
    mkdirName.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); doMkdir(); }
    });
    saveBtn.addEventListener('click', doSave);
    fileNameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); doSave(); }
    });
    q('#cr-exp-close').addEventListener('click', closeExportModal);
    q('#cr-exp-cancel').addEventListener('click', closeExportModal);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closeExportModal(); });
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeExportModal();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    exportModalCleanup = () => document.removeEventListener('keydown', onKeyDown, true);
    loadDir(lastDirSaved || '');
  }

  async function exportMd() {
    if (!state.room) return;
    const roomId = state.room.id;
    const safeTitle = String(state.room.title || roomId || 'chatroom').replace(/[\\/:*?"<>|]/g, '_').trim().slice(0, 60) || 'chatroom';
    const fileName = `${safeTitle}.md`;
    const sep = isEn() ? ': ' : '：';
    const lang = isEn() ? 'en' : 'zh';
    let fileHandle = null;
    // 浏览器支持原生文件选择器时优先弹出系统「另存为」，可自选目录；
    // 嵌入式 WebView（无该 API 或调用被拒绝）则打开应用内目录选择器，由后端写入用户所选目录。
    if (typeof window.showSaveFilePicker === 'function') {
      try {
        fileHandle = await window.showSaveFilePicker({
          suggestedName: fileName,
          types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md'] } }]
        });
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        fileHandle = null;
      }
    }
    if (!fileHandle) {
      openExportDirModal({ roomId, fileName });
      return;
    }
    try {
      const r = await fetch('/api/chatrooms/' + encodeURIComponent(roomId) + '/export-md?lang=' + lang);
      if (!r.ok) {
        const errTxt = await r.text().catch(() => '');
        throw new Error(t('exportFailed') + ('HTTP ' + r.status) + (errTxt ? ' ' + errTxt.slice(0, 120) : ''));
      }
      const md = await r.text();
      if (!md || !md.trim()) throw new Error(t('exportEmpty'));
      const writable = await fileHandle.createWritable();
      await writable.write(md);
      await writable.close();
      notify(`${t('exportDone')}${sep}${fileHandle.name || fileName}`);
    } catch (e) { notify(e.message, 'err'); }
  }

  async function saveRoomPatch(patch) {
    if (!state.room) return;
    const res = await api('/api/chatrooms/' + encodeURIComponent(state.room.id), {
      method: 'PATCH',
      body: JSON.stringify(patch)
    });
    state.room = res.room;
    render();
  }

  const AVATAR_PALETTE = ['#6366f1', '#ef4444', '#10b981', '#f59e0b', '#ec4899', '#06b6d4', '#8b5cf6'];
  function pickColor(seed) {
    let h = 0;
    const s = String(seed || 'm');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return AVATAR_PALETTE[h % AVATAR_PALETTE.length];
  }
  function renderAvatarHtml({ avatarUrl, avatar, name, color, isSelf, size, personaId, speaking, extraClass, member }) {
    const col = color || pickColor(name || personaId || 'm');
    const url = resolveAvatarUrl({ avatarUrl: avatarUrl || '', personaId: isSelf ? '' : (personaId || ''), member: member || null });
    const cls = `cr-avatar${isSelf ? ' self' : ''}${size === 'sm' ? ' sm' : ''}${speaking ? ' speaking' : ''}${extraClass ? ' ' + extraClass : ''}`;
    if (url) {
      return `<div class="${cls}" style="--role-col:${esc(col)}" title="${esc(name || '')}"><span class="cr-avatar-inner"><img src="${esc(url)}" alt="${esc(name || '')}" loading="lazy" /></span></div>`;
    }
    if (!isSelf && personaId && window.HagemiVisuals && typeof window.HagemiVisuals.getPersonaSvg === 'function') {
      const svg = window.HagemiVisuals.getPersonaSvg(personaId, col);
      if (svg) return `<div class="${cls} cr-avatar-svg" style="--role-col:${esc(col)}" title="${esc(name || '')}"><span class="cr-avatar-inner">${svg}</span></div>`;
    }
    const glyph = isSelf
      ? (avatar || state.userProfile?.avatar || (isEn() ? 'Me' : '我'))
      : (avatar || (String(name || 'H').trim().slice(0, 1)));
    const innerBg = isSelf ? 'var(--brand-grad)' : esc(col);
    return `<div class="${cls}" style="--role-col:${esc(col)}" title="${esc(name || '')}"><span class="cr-avatar-inner" style="background:${innerBg}">${esc(glyph)}</span></div>`;
  }

  function updateAvatarPreview(el, opts) {
    if (el) el.innerHTML = renderAvatarHtml(opts || {});
  }

  function renderAvatarPicker(container, selectedUrl, onPick) {
    if (!container) return;
    const lib = state.avatarLibrary || [];
    let current = selectedUrl || '';
    container.innerHTML = `
      <input type="text" class="cr-av-search" placeholder="${esc(t('avatarSearchPh'))}" />
      <div class="cr-av-picker-grid"></div>
      <div class="cr-av-picker-foot"><span>${esc(t('avatarPickerHint'))}</span><span>${lib.length}</span></div>`;
    const searchEl = container.querySelector('.cr-av-search');
    const grid = container.querySelector('.cr-av-picker-grid');
    const draw = (q) => {
      const query = String(q || '').trim().toLowerCase();
      const list = query ? lib.filter(it => it.slug.toLowerCase().includes(query)) : lib;
      grid.innerHTML = list.length ? list.map(it => `
        <button type="button" class="cr-av-pick-item ${it.url === current ? 'selected' : ''}" data-cr-av-url="${esc(it.url)}" title="${esc(it.slug)}">
          <img src="${esc(it.url)}" alt="${esc(it.slug)}" loading="lazy" />
        </button>`).join('') : `<div style="grid-column:1/-1;font-size:11px;color:var(--sub);text-align:center;padding:10px 0">${esc(t('avatarEmpty'))}</div>`;
    };
    grid.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cr-av-url]');
      if (!btn) return;
      const url = btn.dataset.crAvUrl || '';
      current = url;
      grid.querySelectorAll('.cr-av-pick-item').forEach(x => x.classList.toggle('selected', x === btn));
      onPick(url);
    });
    searchEl?.addEventListener('input', () => draw(searchEl.value));
    draw('');
  }

  function getAtCandidates(query) {
    const q = String(query || '').trim().toLowerCase();
    const list = [
      { id: '__ALL__', name: t('mentionAll'), sub: isEn() ? 'Notify all active members' : '唤醒全员依次讨论', avatar: '📢', color: '#6366f1' }
    ];
    for (const m of (state.room?.members || []).filter(x => !x.muted)) {
      const mid = m.memberId || m.id;
      const p = state.personas.find(x => x.id === m.personaId);
      list.push({
        id: mid,
        name: m.displayName || mid,
        sub: p ? loc(p.tagline) : '',
        avatar: m.avatar || p?.avatar || '',
        personaId: m.personaId || p?.id || '',
        avatarUrl: resolveAvatarUrl({ avatarUrl: m.avatarUrl || p?.avatarUrl || '', personaId: m.personaId || p?.id || '', persona: p, member: m }),
        color: m.color || p?.color || pickColor(m.displayName || mid)
      });
    }
    if (!q) return list;
    return list.filter(it => it.name.toLowerCase().includes(q) || it.id.toLowerCase().includes(q));
  }

  function updateAtPopup() {
    const pop = state.root && state.root.querySelector('#cr-at-popup');
    if (!pop) return;
    if (!state.atOpen || !state.atItems.length) {
      pop.classList.remove('show');
      pop.innerHTML = '';
      return;
    }
    pop.classList.add('show');
    pop.innerHTML = state.atItems.map((it, idx) => `
      <button type="button" class="cr-at-opt ${idx === state.atIndex ? 'active' : ''}" data-cr-at-idx="${idx}">
        ${renderAvatarHtml({ avatarUrl: it.avatarUrl, personaId: it.personaId || '', avatar: it.avatar, name: it.name, color: it.color, size: 'sm' })}
        <b>@${esc(it.name)}</b>
        <span class="at-sub">${esc(it.sub || '')}</span>
      </button>
    `).join('');
    pop.querySelectorAll('[data-cr-at-idx]').forEach(btn => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        applyAtSelection(Number(btn.dataset.crAtIdx));
      });
    });
  }

  function applyAtSelection(idx) {
    const it = state.atItems[idx];
    const ta = state.root && state.root.querySelector('#cr-input');
    if (!it || !ta) return;
    const val = ta.value || '';
    const caret = ta.selectionStart ?? val.length;
    const start = state.atStartPos >= 0 ? state.atStartPos : caret;
    const inserted = `@${it.name} `;
    ta.value = val.slice(0, start) + inserted + val.slice(caret);
    const nextPos = start + inserted.length;
    ta.focus();
    ta.setSelectionRange(nextPos, nextPos);
    if (it.id === '__ALL__') {
      state.selectedMentions.clear();
      state.selectedMentions.add('__ALL__');
    } else {
      state.selectedMentions.delete('__ALL__');
      state.selectedMentions.add(it.id);
    }
    state.atOpen = false;
    state.atItems = [];
    state.atStartPos = -1;
    updateAtPopup();
    // 同步芯片高亮而不重绘整棵 DOM（避免打断光标）
    state.root.querySelectorAll('[data-cr-mention]').forEach(ch => {
      ch.classList.toggle('active', state.selectedMentions.has(ch.dataset.crMention));
    });
  }

  function buildRoomsHtml() {
    const modes = t('modes');
    const roomsHtml = state.rooms.length ? state.rooms.map(rm => {
      const unread = getUnreadCount(rm);
      return `
      <div class="cr-room-item ${rm.id === state.activeRoomId ? 'active' : ''} ${rm.pinned ? 'pinned' : ''}" data-cr-room="${esc(rm.id)}">
        <div style="min-width:0;flex:1">
          <div class="r-title">${rm.pinned ? '📌 ' : ''}${esc(rm.title || rm.id)}</div>
          <div class="r-meta">${esc(modes[rm.mode] || rm.mode)}</div>
        </div>
        ${unread > 0 ? `<span class="cr-unread-dot" title="${unread} 条新消息">${unread > 99 ? '99+' : unread}</span>` : ''}
        <button class="cr-room-pin ${rm.pinned ? 'pinned' : ''}" data-cr-pin="${esc(rm.id)}" data-cr-pinned="${rm.pinned ? '1' : '0'}" title="${rm.pinned ? '取消置顶' : '置顶房间'}">📌</button>
        <button class="cr-room-del" data-cr-del="${esc(rm.id)}" title="Delete">✕</button>
      </div>
    `;
    }).join('') : `<div class="cr-empty">${esc(t('emptyHint'))}</div>`;
    return roomsHtml + buildRoomTrashHtml();
  }

  function buildRoomTrashHtml() {
    const items = state.trashRooms || [];
    const title = isEn() ? `Trash (${items.length})` : `回收站 (${items.length})`;
    const hint = isEn() ? 'Kept up to 7 days' : '最多保留 7 天';
    const body = !state.roomTrashOpen ? '' : (
      items.length
        ? `<div class="cr-trash-list" style="display:flex;flex-direction:column;gap:6px;margin-top:6px">
             <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;color:var(--sub)">
               <span>${esc(hint)}</span>
               <button type="button" class="cr-mini-btn" data-cr-trash-empty="1" style="color:var(--err,#f87171)">${isEn() ? 'Empty' : '清空'}</button>
             </div>
             ${items.map(tr => `
               <div class="cr-trash-item" data-cr-trash-row="${esc(tr.trashId)}" style="opacity:.82;padding:6px 8px;display:flex;gap:6px;align-items:center;border-radius:8px">
                 <div style="min-width:0;flex:1">
                   <div class="r-title" style="font-size:12px">${esc(tr.title || tr.roomId)}</div>
                   <div class="r-meta">${isEn() ? `${esc(tr.remainDays)}d left` : `剩 ${esc(tr.remainDays)} 天`} · ${esc(tr.messageCount || 0)} ${isEn() ? 'msgs' : '条消息'}</div>
                 </div>
                 <button type="button" class="cr-mini-btn" data-cr-trash-restore="${esc(tr.trashId)}" title="${isEn() ? 'Restore' : '还原房间'}">↩</button>
                 <button type="button" class="cr-mini-btn" data-cr-trash-purge="${esc(tr.trashId)}" style="color:var(--err,#f87171)" title="${isEn() ? 'Delete permanently' : '彻底删除'}">✕</button>
               </div>
             `).join('')}
           </div>`
        : `<div class="cr-empty" style="padding:8px 4px;font-size:11.5px">${isEn() ? 'Trash is empty (kept 7 days)' : '回收站为空（删除的房间最多保留 7 天）'}</div>`
    );
    return `<div style="margin-top:10px;border-top:1px dashed var(--border);padding-top:8px">
      <button type="button" class="cr-mini-btn" data-cr-trash-toggle="1" style="width:100%;display:flex;justify-content:space-between;align-items:center">
        <span>🗑 ${esc(title)}</span>
        <span>${state.roomTrashOpen ? '▾' : '▸'}</span>
      </button>
      ${body}
    </div>`;
  }

  function renderRoomsOnly() {
    const listEl = state.root && state.root.querySelector('#cr-rooms-list');
    if (!listEl) return;
    listEl.innerHTML = buildRoomsHtml();
  }

  function formatTriggerReason(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (!isEn()) return s;
    const map = {
      '被 @点名': '@mentioned',
      '首轮盲答': 'Blind R1',
      '命中话题关键词': 'Topic keyword',
      '轮值补位': 'Round-robin',
      '交叉反驳接力': 'Cross-rebuttal'
    };
    return map[s] || s;
  }

  function buildVoteCardHtml(m) {
    let data = null;
    try { data = JSON.parse(String(m.content || '{}')); } catch { data = null; }
    const topic = data?.topic || (isEn() ? 'Roundtable Vote' : '圆桌投票');
    const results = Array.isArray(data?.results) ? data.results : [];
    const cnt = { support: 0, oppose: 0, abstain: 0 };
    for (const r of results) { if (cnt[r?.stance] !== undefined) cnt[r.stance] += 1; else cnt.abstain += 1; }
    const stanceLabel = (s) => s === 'support' ? t('voteSupport') : s === 'oppose' ? t('voteOppose') : t('voteAbstain');
    const stanceIcon = (s) => s === 'support' ? '✅' : s === 'oppose' ? '❌' : '⚪';
    const rows = results.map(r => {
      const conf = Math.max(1, Math.min(5, Number(r?.confidence) || 1));
      const cls = ['support', 'oppose'].includes(r?.stance) ? r.stance : 'abstain';
      return `<div class="cr-vote-row">
        <span class="cr-vote-name">${esc(r?.displayName || r?.memberId || '?')}</span>
        <span class="cr-vote-stance ${cls}">${stanceIcon(r?.stance)} ${esc(stanceLabel(r?.stance))}</span>
        <span class="cr-vote-conf" title="${esc(t('voteConfidence'))} ${conf}/5">${'<i class="on"></i>'.repeat(conf)}${'<i></i>'.repeat(5 - conf)}</span>
        <span class="cr-vote-reason" title="${esc(r?.reason || '')}">${esc(r?.reason || '')}</span>
      </div>`;
    }).join('');
    return `<div class="cr-msg-row other cr-vote-row-wrap" style="--role-col:#6366f1">
      <div class="cr-msg-col" style="width:100%">
        <div class="cr-msg-namebar"><span class="cr-msg-sender">🗳️ ${esc(t('voteCardTitle'))}</span><span class="cr-msg-meta">${m.round ? 'R' + esc(String(m.round)) : ''}</span></div>
        <div class="cr-msg cr-vote-card">
          <div class="cr-vote-topic">${esc(topic)}</div>
          <div class="cr-vote-tally">
            <span class="cr-vote-stance support">✅ ${esc(t('voteSupport'))} ${cnt.support}</span>
            <span class="cr-vote-stance oppose">❌ ${esc(t('voteOppose'))} ${cnt.oppose}</span>
            <span class="cr-vote-stance abstain">⚪ ${esc(t('voteAbstain'))} ${cnt.abstain}</span>
          </div>
          <div class="cr-vote-rows">${rows || '<div style="font-size:11px;color:var(--sub)">—</div>'}</div>
          <div class="cr-msg-actions">
            <button class="cr-mini-btn" data-cr-copy="${esc(m.id)}">${esc(t('copyBtn'))}</button>
            <button class="cr-mini-btn" data-cr-fork="${esc(m.id)}">${esc(t('forkBtn'))}</button>
          </div>
        </div>
      </div>
    </div>`;
  }

  function triggerBlindRevealAnim(box) {
    if (!state.blindRevealAnim || !box) return;
    const els = box.querySelectorAll('.cr-msg.blind-revealing');
    if (els.length) {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        els.forEach(el => el.classList.remove('blind-revealing'));
      }));
    }
    clearTimeout(state.blindRevealTimer);
    state.blindRevealTimer = setTimeout(() => { state.blindRevealAnim = false; }, 900);
  }

  function buildMessagesHtml(r) {
    if (!r) return `<div class="cr-empty">${esc(t('placeholder'))}</div>`;
    const fTxt = String(state.msgFilterText || '').trim().toLowerCase();
    const fMem = String(state.msgFilterMember || '').trim();
    const list = (state.messages || []).filter(m => {
      if (fMem && (m.memberId || (m.role === 'user' ? '__USER__' : '')) !== fMem) return false;
      if (fTxt && !String(m.content || '').toLowerCase().includes(fTxt) && !String(m.senderName || '').toLowerCase().includes(fTxt)) return false;
      return true;
    });
    if (!list.length) return `<div class="cr-empty">${esc(t('placeholder'))}</div>`;
    let prevKey = null;
    let prevPassed = false;
    return list.map(m => {
      if (m.senderType === 'vote') {
        prevKey = '__VOTE__';
        prevPassed = false;
        return buildVoteCardHtml(m);
      }
      const isUser = m.role === 'user' || m.senderType === 'user';
      const memObj = !isUser ? (r.members || []).find(x => (x.memberId || x.id) === m.memberId) : null;
      const pObj = memObj ? state.personas.find(x => x.id === memObj.personaId) : null;
      const senderLabel = isUser
        ? (m.senderName || state.userProfile?.name || (isEn() ? 'Host' : '群主'))
        : (m.memberName || m.senderName || memObj?.displayName || m.memberId || '哈基米');
      const senderKey = isUser ? '__USER__' : String(m.memberId || senderLabel || 'sys');
      if (m.status === 'passed') {
        prevKey = senderKey;
        prevPassed = true;
        return `<div class="cr-msg-row passed" style="--role-col:${esc(m.color || memObj?.color || pObj?.color || '#818cf8')}"><div class="cr-msg passed"><span>⏭ <b>${esc(senderLabel)}</b> · ${esc(t('passLabel'))}</span></div></div>`;
      }
      const grouped = !prevPassed && prevKey === senderKey;
      prevKey = senderKey;
      prevPassed = false;
      const blindSealed = m.visibility === 'blind' && !r.state?.blindRevealed;
      const revealAnim = state.blindRevealAnim && m.visibility === 'blind' && !blindSealed ? ' blind-revealing' : '';
      const stateCls = blindSealed ? 'blind blind-sealed' : (m.status === 'error' || m.status === 'timeout' ? 'error' : '') + revealAnim;
      const rawBody = blindSealed ? t('blindSealed') : (m.content || '');
      const moodInfo = (!blindSealed && window.HaGemiTheater?.extractMood) ? window.HaGemiTheater.extractMood(rawBody) : { mood: '', emoji: '', cleanText: rawBody };
      const bodyTxt = moodInfo.cleanText;
      const moodBadge = moodInfo.emoji ? `<span class="cr-mood-badge" title="${esc(moodInfo.mood)}">${moodInfo.emoji}</span>` : '';
      const triggerTag = (!isUser && m.triggerReason) ? `<span class="cr-trigger-tag" title="${esc(formatTriggerReason(m.triggerReason))}">🎯 ${esc(formatTriggerReason(m.triggerReason))}</span>` : '';
      const mProv = m.modelInfo?.providerId || m.providerId || m.model?.providerId || '';
      const mMod = m.modelInfo?.model || (typeof m.model === 'string' ? m.model : m.model?.model) || '';
      const modelTag = mMod ? (mProv ? `${mProv}/${mMod}` : mMod) : '';
      const outTok = m.usage?.outputTokens || m.usage?.completionTokens || 0;
      const roundTag = m.round ? `R${m.round}` : '';
      const pLabel = m.personaName || (pObj ? loc(pObj.name) : '');
      const personaBadge = (!isUser && pLabel && pLabel !== senderLabel)
        ? `<span class="cr-role-pill" style="--role-col:${esc(m.color || memObj?.color || pObj?.color || pickColor(senderLabel))}">${esc(pLabel)}</span>`
        : '';
      const accentColor = m.color || memObj?.color || pObj?.color || pickColor(senderLabel);
      const avatarHtml = renderAvatarHtml({
        avatarUrl: isUser ? (m.avatarUrl || state.userProfile?.avatarUrl || '') : (m.avatarUrl || memObj?.avatarUrl || pObj?.avatarUrl || ''),
        avatar: isUser ? (m.avatar || state.userProfile?.avatar || '😎') : (m.avatar || memObj?.avatar || pObj?.avatar || ''),
        name: senderLabel,
        color: isUser ? '#6366f1' : accentColor,
        isSelf: isUser,
        personaId: !isUser ? (memObj?.personaId || pObj?.id || '') : '',
        member: memObj
      });
      const mentionList = Array.isArray(m.mentionNames) && m.mentionNames.length
        ? m.mentionNames
        : (Array.isArray(m.mentions) ? m.mentions.map(id => {
            if (id === '__all__' || id === '__ALL__' || id === 'all') return t('mentionAll');
            const found = (r.members || []).find(x => (x.memberId || x.id) === id);
            return found ? (found.displayName || id) : id;
          }) : []);
      const mentionBadges = mentionList.length
        ? `<div class="cr-msg-mentions">${mentionList.map(nm => `<span class="cr-mention-badge">@${esc(nm)}</span>`).join('')}</div>`
        : '';
      const attBadges = Array.isArray(m.attachments) && m.attachments.length
        ? `<div class="cr-att-list">${m.attachments.map(a => (a.type === 'image' && a.dataUrl)
            ? `<div class="cr-att-img-wrap"><img class="cr-att-img" src="${esc(a.dataUrl)}" data-cr-lightbox="1" alt="${esc(a.name || 'image')}" title="${esc(a.name || 'image')}" /></div>`
            : `<span class="cr-att-chip">📎 ${esc(a.name)} (${Math.max(1, Math.round((a.size || 0) / 1024))}KB)</span>`).join('')}</div>`
        : '';
      const replyQuoteHtml = m.replyTo
        ? `<div class="cr-reply-quote">↩ <b>${esc(m.replyTo.senderName || '')}</b>: ${esc(m.replyTo.snippet || '')}</div>`
        : '';
      const timeTag = m.createdAt ? (() => { try { return new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch { return ''; } })() : '';
      const metaText = [roundTag, modelTag, outTok ? `${outTok} tok` : '', timeTag].filter(Boolean).join(' · ');
      const thinkDrawerHtml = (!blindSealed && m.reasoning && !/<think>/i.test(bodyTxt))
        ? `<details class="cr-think-box"><summary>${esc(t('thinkLabel'))}</summary><div class="cr-think-body">${esc(m.reasoning)}</div></details>`
        : '';
      const isSkipped = !isUser && m.hostFeedback === 'skip';
      const isBoosted = !isUser && m.hostFeedback === 'boost';
      const fbCls = isSkipped ? ' cr-msg-skipped' : (isBoosted ? ' cr-msg-boosted' : '');
      const enUi = isEn();
      const bodyInnerHtml = isSkipped
        ? `<details class="cr-skip-fold"><summary>${esc(enUi ? 'Collapsed by host (click to expand)' : '已折叠（点击展开）')}</summary><div class="cr-msg-body">${formatMessageBody(bodyTxt)}</div></details>`
        : `<div class="cr-msg-body">${formatMessageBody(bodyTxt)}</div>`;
      const bubbleInner = blindSealed
        ? `<div class="cr-blind-seal"><span class="cr-blind-lock">🔒</span><span>${esc(t('blindSealed'))}</span></div>`
        : `${replyQuoteHtml}${mentionBadges}${attBadges}${thinkDrawerHtml}${bodyInnerHtml}`;
      const actionsHtml = blindSealed ? '' : `
              <div class="cr-msg-actions">
                <button class="cr-mini-btn" data-cr-reply="${esc(m.id)}">${esc(t('replyBtn'))}</button>
                <button class="cr-mini-btn" data-cr-copy="${esc(m.id)}">${esc(t('copyBtn'))}</button>
                <button class="cr-mini-btn" data-cr-pin-mem="${esc(m.id)}">${esc(t('pinBtn'))}</button>
                ${!isUser ? `<button class="cr-mini-btn${isBoosted ? ' active' : ''}" data-cr-boost="${esc(m.id)}" title="${esc(enUi ? 'Dig deeper' : '深挖')}">👍</button>` : ''}
                ${!isUser ? `<button class="cr-mini-btn${isSkipped ? ' active' : ''}" data-cr-skip="${esc(m.id)}" title="${esc(enUi ? 'Collapse' : '折叠')}">⏭️</button>` : ''}
                ${!isUser ? `<button class="cr-mini-btn" data-cr-regen="${esc(m.id)}">${esc(t('regen'))}</button>` : ''}
                ${!isUser ? `<button class="cr-mini-btn" data-cr-to-rule="${esc(m.id)}">${esc(t('saveRuleMsg'))}</button>` : ''}
                ${!isUser ? `<button class="cr-mini-btn" data-cr-dispatch-wt="${esc(m.id)}" title="${esc(enUi ? 'Dispatch to Worktree' : '直派 Worktree 执行')}">🚀 ${esc(enUi ? 'Dispatch' : '派单')}</button>` : ''}
                <button class="cr-mini-btn" data-cr-fork="${esc(m.id)}">${esc(t('forkBtn'))}</button>
                <button class="cr-mini-btn" data-cr-trunc="${esc(m.id)}">${esc(t('truncate'))}</button>
              </div>`;
      return `
        <div class="cr-msg-row ${isUser ? 'self' : 'other'}${grouped ? ' cr-msg-grouped' : ''}" style="--role-col:${esc(accentColor)}">
          ${grouped ? '<div class="cr-avatar-slot"></div>' : avatarHtml}
          <div class="cr-msg-col">
            ${grouped ? '' : `<div class="cr-msg-namebar">
              <span class="cr-msg-sender">${esc(senderLabel)}</span>
              ${moodBadge}
              ${personaBadge}
              ${triggerTag}
              <span class="cr-msg-meta">${esc(metaText)}</span>
            </div>`}
            <div class="cr-msg ${stateCls}${fbCls}" title="${esc(metaText)}">
              ${bubbleInner}
              ${actionsHtml}
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderMessagesOnly(forceScroll) {
    const box = state.root && state.root.querySelector('#cr-messages');
    if (!box || !state.room) return;
    const nearBottom = (box.scrollHeight - box.scrollTop - box.clientHeight) < 90;
    box.innerHTML = buildMessagesHtml(state.room);
    triggerBlindRevealAnim(box);
    if (forceScroll || nearBottom) {
      box.scrollTop = box.scrollHeight;
    }
    window.HagemiApp?.emit('chatroom:messages', { root: state.root, room: state.room, messages: state.messages, personas: state.personas, isEn: isEn() });
  }

  function render() {
    if (!state.root) return;
    try {
    // 在完整重绘前保存聊天滚动位置与用户正在输入的内容、光标与焦点，彻底防止跳顶与打断输入！
    const prevMsgBox = state.root.querySelector('#cr-messages');
    const savedScroll = prevMsgBox ? {
      top: prevMsgBox.scrollTop,
      atBottom: (prevMsgBox.scrollHeight - prevMsgBox.scrollTop - prevMsgBox.clientHeight) < 40
    } : null;
    const prevTa = state.root.querySelector('#cr-input');
    const savedInput = prevTa ? {
      val: prevTa.value,
      start: prevTa.selectionStart,
      end: prevTa.selectionEnd,
      focused: document.activeElement === prevTa
    } : null;
    const r = state.room;
    const modes = t('modes');

    const tplHtml = state.templates.map(tp => `
      <button class="cr-tpl-btn" data-cr-tpl="${esc(tp.id)}">
        <div class="t-name">${esc(loc(tp.title))}</div>
        <div class="t-desc">${esc(loc(tp.description || tp.desc))}</div>
      </button>
    `).join('');

    const roomsHtml = buildRoomsHtml();

    let centerHtml = `<div class="cr-empty" style="margin:auto">${esc(t('emptyHint'))}</div>`;
    let rightHtml = `<div class="cr-empty">${esc(t('emptyHint'))}</div>`;

    if (r) {
      const rules = r.rules || {};
      const billingTxt = r.billingMode === 'offload' ? t('billingOffload') : t('billingDirect');
      const msgHtml = buildMessagesHtml(r);
      const activeMembers = (r.members || []).filter(m => !m.muted);
      const stackHtml = activeMembers.slice(0, 5).map(m => {
        const pObj = state.personas.find(x => x.id === m.personaId);
        const url = resolveAvatarUrl({ avatarUrl: m.avatarUrl, personaId: m.personaId || pObj?.id, persona: pObj, member: m });
        const col = m.color || pObj?.color || pickColor(m.displayName || m.memberId);
        return url
          ? `<img src="${esc(url)}" alt="${esc(m.displayName || '')}" title="${esc(m.displayName || '')}" loading="lazy" />`
          : `<span class="cr-stack-fallback" style="background:${esc(col)}" title="${esc(m.displayName || '')}">${esc(String(m.displayName || m.memberId || '?').slice(0, 1))}</span>`;
      }).join('');
      const roomAccent = activeMembers[0]?.color || state.personas.find(x => x.id === activeMembers[0]?.personaId)?.color || '#6366f1';
      const lenLabel = rules.replyLength === 'short' ? t('lenShort') : (rules.replyLength === 'detailed' ? t('lenDetailed') : t('lenMedium'));
      const spkLabel = (rules.speakersPerRound === 0 || rules.speakersPerRound === undefined) ? t('spkAll') : String(rules.speakersPerRound);
      const pMode = rules.personaMode || ((r.mode === 'casual' || r.mode === 'brainstorm') ? 'immersive' : 'companion');
      const rulesSummary = `${lenLabel} · ${spkLabel} · ${pMode === 'companion' ? t('pmCompanion') : t('pmImmersive')}${rules.intimate ? ' · 🔒' : ''}`;
      const budgetBridge = window.HaGemiChatBridge?.budgetInfo ? window.HaGemiChatBridge.budgetInfo(r) : null;
      const usedTok = budgetBridge ? budgetBridge.used : (Number(r.state?.totalInputTokens || 0) + Number(r.state?.totalOutputTokens || 0));
      const bCapRaw = rules.roomBudgetTokens;
      const bCapNum = bCapRaw === undefined || bCapRaw === null ? 60000 : Number(bCapRaw);
      const bCapEnabled = Number.isFinite(bCapNum) && bCapNum > 0;
      const bPct = budgetBridge ? budgetBridge.pct : (bCapEnabled ? Math.min(100, Math.round((usedTok / bCapNum) * 100)) : 0);
      const bOver = budgetBridge ? budgetBridge.over : (bCapEnabled && usedTok >= bCapNum);
      const bCol = budgetBridge ? budgetBridge.col : (bOver ? 'var(--err)' : bPct >= 80 ? 'var(--warn)' : 'var(--ok)');
      const fmtK = (n) => Number(n) >= 1000 ? (Math.round(Number(n) / 100) / 10) + 'k' : String(Math.round(Number(n) || 0));
      const budgetChip = `<button type="button" class="cr-budget-chip ${bOver ? 'over' : ''}" id="cr-btn-budget" title="${esc(t('budgetChipTitle'))}">
          <span class="cr-budget-ico">💰</span>
          <span class="cr-budget-num">${fmtK(usedTok)} / ${bCapEnabled ? fmtK(bCapNum) : '∞'}</span>
          <span class="cr-budget-track"><span class="cr-budget-fill" style="width:${bPct}%;background:${bCol}"></span></span>
        </button>`;
      const budgetTxt = `💰 ${esc(t('budgetLabel'))}: <b>${fmtK(usedTok)}</b> / ${bCapEnabled ? fmtK(bCapNum) : '∞'}${bOver ? ` · <span style="color:var(--err)">${esc(t('budgetExhaustedHint'))}</span>` : ''}`;

      const allChip = `<button type="button" class="cr-mention-chip ${state.selectedMentions.has('__ALL__') ? 'active' : ''}" data-cr-mention="__ALL__" data-cr-mention-name="${esc(t('mentionAll'))}"><span class="cr-chip-glyph" style="background:var(--brand-grad)">📢</span><span>@${esc(t('mentionAll'))}</span></button>`;
      const cliDispatchChips = [
        { tag: 'codex', label: '#codex' },
        { tag: 'claude', label: '#claude' },
        { tag: 'review', label: '#review' },
      ].map(c => `<button type="button" class="cr-mention-chip" data-cr-hash-dispatch="${c.tag}" title="行内插入 ${c.label} 派发标记"><span class="cr-chip-glyph" style="background:rgba(99,102,241,.25)">⚡</span><span>${c.label}</span></button>`).join('');
      const mentionChips = allChip + (r.members || []).filter(m => !m.muted).map(m => {
        const mid = m.memberId || m.id;
        const pObj = state.personas.find(x => x.id === m.personaId);
        const url = resolveAvatarUrl({ avatarUrl: m.avatarUrl, personaId: m.personaId || pObj?.id, persona: pObj, member: m });
        const col = m.color || pObj?.color || pickColor(m.displayName || mid);
        const av = url
          ? `<img src="${esc(url)}" alt="" loading="lazy" />`
          : `<span class="cr-chip-glyph" style="background:${esc(col)}">${esc(m.avatar || pObj?.avatar || String(m.displayName || mid).slice(0, 1))}</span>`;
        return `<button type="button" class="cr-mention-chip ${state.selectedMentions.has(mid) ? 'active' : ''}" data-cr-mention="${esc(mid)}" data-cr-mention-name="${esc(m.displayName || mid)}">${av}<span>@${esc(m.displayName || mid)}</span></button>`;
      }).join('') + cliDispatchChips;

      centerHtml = `
        <div class="cr-unified-bar" style="--ambient-col:${esc(roomAccent)}">
          <div class="cr-bar-main">
            <div class="room-title-main">
              <b title="${esc(r.title)}">${esc(r.title)}</b>
              <select id="cr-mode-sel" class="inp cr-mode-sel">
                ${Object.entries(modes).map(([k, v]) => `<option value="${k}" ${r.mode === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}
              </select>
              <span class="cr-mode-tag">${esc(billingTxt)}</span>
            </div>
            <span class="room-subtitle inline">${esc(`${activeMembers.length} ${isEn() ? 'HaGemi on stage' : '位哈基米在场'}`)}</span>
            <span class="cr-bar-spacer"></span>
            ${budgetChip}
            <button type="button" class="cr-avatar-stack-btn ${state.rtOpen ? 'open' : ''}" id="cr-btn-rt-toggle" title="${esc(t('rtTitle'))}">
              <span class="cr-stack-imgs">${stackHtml}</span>
              <span class="cr-stack-label">${esc(t('rtBtn'))} ${state.rtOpen ? '▴' : '▾'}</span>
            </button>
          </div>
          <div class="cr-bar-actions-row">
            <div class="cr-bar-actions">
              <button class="cr-icon-btn" id="cr-btn-rules-menu" title="${esc(t('rulesBtn'))}">${esc(t('rulesBtn'))}<span class="cr-rules-sum">${esc(rulesSummary)}</span> ▾</button>
              <button class="cr-icon-btn" id="cr-btn-filter-menu" title="${esc(t('filterTitle'))}">🔍 ${esc(t('filterBtn'))}</button>
              <button class="cr-icon-btn" id="cr-btn-snippet-menu" title="${esc(t('snippetTitle'))}">${esc(t('snippetBtn'))}</button>
              <button class="cr-icon-btn" id="cr-btn-vote-menu" title="${esc(t('voteTitle'))}">${esc(t('voteBtn'))}</button>
              <button class="cr-icon-btn ${state.podcastOn ? 'active' : ''}" id="cr-btn-podcast" title="${esc(t('podcastBtn'))}" aria-pressed="${state.podcastOn ? 'true' : 'false'}">${esc(t('podcastBtn'))}</button>
              <button class="cr-icon-btn primary" id="cr-btn-sum">${esc(t('summarize'))}</button>
              <button class="cr-icon-btn" id="cr-btn-next">${esc(t('nextRound'))}</button>
              <button class="cr-icon-btn" id="cr-btn-autochat">${esc(t('autoChat'))}</button>
              <button class="cr-icon-btn danger" id="cr-btn-abort">${esc(t('pause'))}</button>
              <button class="cr-icon-btn" id="cr-btn-md" title="${esc(t('exportMd'))}">📄 MD</button>
            </div>
          </div>
          <div class="cr-rules-popover ${state.rulesMenuOpen ? 'open' : ''}" id="cr-rules-popover">
            <div class="cr-rules-grid">
              <label title="${esc(t('ruleTips').blind)}"><input type="checkbox" id="cr-rule-blind" ${rules.blindRound1 ? 'checked' : ''} /> ${esc(t('blind'))} <span class="cr-tip-q" title="${esc(t('ruleTips').blind)}">?</span></label>
              <label title="${esc(t('ruleTips').auto)}"><input type="checkbox" id="cr-rule-auto" ${rules.autoCrossDiscuss ? 'checked' : ''} /> ${esc(t('autoDiscuss'))} <span class="cr-tip-q" title="${esc(t('ruleTips').auto)}">?</span></label>
              <label title="${esc(t('ruleTips').anti)}"><input type="checkbox" id="cr-rule-anti" ${rules.antiSycophancy ? 'checked' : ''} /> ${esc(t('antiSyc'))} <span class="cr-tip-q" title="${esc(t('ruleTips').anti)}">?</span></label>
              <label title="${esc(t('ruleTips').follow)}"><input type="checkbox" id="cr-rule-follow" ${rules.followUpMentions !== false ? 'checked' : ''} /> ${esc(t('followUp'))} <span class="cr-tip-q" title="${esc(t('ruleTips').follow)}">?</span></label>
              <label title="${esc(t('ruleTips').pass)}"><input type="checkbox" id="cr-rule-pass" ${rules.allowPass ? 'checked' : ''} /> ${esc(t('allowPass'))} <span class="cr-tip-q" title="${esc(t('ruleTips').pass)}">?</span></label>
              <label title="${esc(t('ruleTips').intimate)}"><input type="checkbox" id="cr-rule-intimate" ${rules.intimate ? 'checked' : ''} /> ${esc(t('intimateLabel'))} <span class="cr-tip-q" title="${esc(t('ruleTips').intimate)}">?</span></label>
              <label title="${esc(isEn() ? 'Structured 3-phase agenda (stance -> red-team -> vote)' : '开启三阶段结构化议程（立场→红队→表决）')}"><input type="checkbox" id="cr-rule-agenda" ${rules.structuredAgenda ? 'checked' : ''} /> ${esc(isEn() ? '3-phase agenda' : '分阶段议程')}</label>
            </div>
            <div class="cr-rules-selects">
              <div class="cr-rules-row">
                <span>${esc(isEn() ? 'Mount Git Diff' : '挂载 Git Diff')}</span>
                <select id="cr-rule-gitdiff" class="inp">
                  <option value="" ${!rules.gitDiffMode ? 'selected' : ''}>${esc(isEn() ? 'Off' : '关闭')}</option>
                  <option value="unstaged" ${rules.gitDiffMode === 'unstaged' ? 'selected' : ''}>${esc(isEn() ? 'Unstaged' : '未暂存')}</option>
                  <option value="staged" ${rules.gitDiffMode === 'staged' ? 'selected' : ''}>${esc(isEn() ? 'Staged' : '已暂存')}</option>
                  <option value="last_commit" ${rules.gitDiffMode === 'last_commit' ? 'selected' : ''}>${esc(isEn() ? 'Last commit' : '最近提交')}</option>
                </select>
              </div>
              <div class="cr-rules-row">
                <span>${esc(isEn() ? 'Red-team verify' : '执行结果验收')}</span>
                <button class="cr-mini-btn" id="cr-btn-verify-round" type="button">${esc(isEn() ? '✅ Verify diff' : '✅ 回流验收')}</button>
              </div>
              <div class="cr-rules-row" title="${esc(t('ruleTips').len)}">
                <span>${esc(t('lenLabel'))} <span class="cr-tip-q" title="${esc(t('ruleTips').len)}">?</span></span>
                <select id="cr-rule-len" class="inp">
                  <option value="short" ${(rules.replyLength || 'medium') === 'short' ? 'selected' : ''}>${esc(t('lenShort'))}</option>
                  <option value="medium" ${(rules.replyLength || 'medium') === 'medium' ? 'selected' : ''}>${esc(t('lenMedium'))}</option>
                  <option value="detailed" ${rules.replyLength === 'detailed' ? 'selected' : ''}>${esc(t('lenDetailed'))}</option>
                </select>
              </div>
              <div class="cr-rules-row" title="${esc(t('ruleTips').spk)}">
                <span>${esc(t('spkLabel'))} <span class="cr-tip-q" title="${esc(t('ruleTips').spk)}">?</span></span>
                <select id="cr-rule-spk" class="inp">
                  <option value="0" ${(rules.speakersPerRound === 0 || rules.speakersPerRound === undefined) ? 'selected' : ''}>${esc(t('spkAll'))}</option>
                  <option value="3" ${Number(rules.speakersPerRound) === 3 ? 'selected' : ''}>${esc(t('spk3'))}</option>
                  <option value="2" ${Number(rules.speakersPerRound) === 2 ? 'selected' : ''}>${esc(t('spk2'))}</option>
                </select>
              </div>
              <div class="cr-rules-row" title="${esc(t('ruleTips').pmode)}">
                <span>${esc(t('personaModeLabel'))} <span class="cr-tip-q" title="${esc(t('ruleTips').pmode)}">?</span></span>
                <select id="cr-rule-pmode" class="inp">
                  <option value="companion" ${(rules.personaMode || ((r.mode === 'casual' || r.mode === 'brainstorm') ? 'immersive' : 'companion')) === 'companion' ? 'selected' : ''}>${esc(t('pmCompanion'))}</option>
                  <option value="immersive" ${(rules.personaMode || ((r.mode === 'casual' || r.mode === 'brainstorm') ? 'immersive' : 'companion')) === 'immersive' ? 'selected' : ''}>${esc(t('pmImmersive'))}</option>
                </select>
              </div>
            </div>
          </div>
          <div class="cr-filter-popover ${state.filterMenuOpen ? 'open' : ''}" id="cr-filter-popover">
            <input id="cr-msg-filter" value="${esc(state.msgFilterText || '')}" placeholder="${esc(t('filterPh'))}" class="inp" />
            <select id="cr-msg-fmem" class="inp">
              <option value="">${esc(t('filterAll'))}</option>
              <option value="__USER__" ${state.msgFilterMember === '__USER__' ? 'selected' : ''}>${esc(state.userProfile?.name || '群主')}</option>
              ${(r.members || []).map(m => `<option value="${esc(m.memberId || m.id)}" ${state.msgFilterMember === (m.memberId || m.id) ? 'selected' : ''}>${esc(m.displayName || m.memberId)}</option>`).join('')}
            </select>
            <div class="cr-budget-line">${budgetTxt}</div>
          </div>
          <div class="cr-popover cr-budget-popover ${state.budgetMenuOpen ? 'open' : ''}" id="cr-budget-popover">
            <div class="cr-pop-title">💰 ${esc(t('budgetLabel'))}</div>
            <div class="cr-budget-line">${budgetTxt}</div>
            <label class="cr-pop-row">
              <span>${esc(t('budgetCapLabel'))}</span>
              <input type="number" id="cr-budget-cap" class="inp" min="0" step="1000" value="${bCapEnabled ? bCapNum : 0}" style="width:106px" />
            </label>
            <div class="cr-pop-actions">
              <button type="button" class="btn ghost" id="cr-btn-budget-reset">${esc(t('budgetReset'))}</button>
              <button type="button" class="btn primary" id="cr-btn-budget-save">${esc(t('budgetSave'))}</button>
            </div>
          </div>
          <div class="cr-popover cr-snippet-popover ${state.snippetMenuOpen ? 'open' : ''}" id="cr-snippet-popover">
            <div class="cr-pop-title">${esc(t('snippetTitle'))}</div>
            <input type="text" id="cr-snippet-path" class="inp" placeholder="${esc(t('snippetPathPh'))}" />
            <div class="cr-pop-row">
              <label>${esc(t('snippetStart'))} <input type="number" id="cr-snippet-start" class="inp" min="1" value="1" style="width:70px" /></label>
              <label>${esc(t('snippetLines'))} <input type="number" id="cr-snippet-lines" class="inp" min="10" max="150" value="120" style="width:70px" /></label>
            </div>
            <div class="cr-pop-actions">
              <button type="button" class="btn ghost" id="cr-btn-snippet-diff">${esc(t('snippetDiff'))}</button>
              <button type="button" class="btn primary" id="cr-btn-snippet-file">${esc(t('snippetFile'))}</button>
            </div>
          </div>
          <div class="cr-popover cr-vote-popover ${state.voteMenuOpen ? 'open' : ''}" id="cr-vote-popover">
            <div class="cr-pop-title">${esc(t('voteTitle'))}</div>
            <input type="text" id="cr-vote-topic" class="inp" placeholder="${esc(t('voteTopicPh'))}" />
            <div class="cr-pop-actions">
              <button type="button" class="btn primary" id="cr-btn-vote-run">${esc(t('voteRun'))}</button>
            </div>
          </div>
        </div>
        <div class="cr-rt-drawer ${state.rtOpen ? 'open' : ''}" id="cr-rt-drawer">
          <div class="cr-rt-mount" id="cr-roundtable-mount"></div>
          <div class="cr-stance-wrap" id="cr-stance-mount"></div>
        </div>
        <div class="cr-status-strip ${state.statusText ? 'show' : ''}" id="cr-status-strip">
          <span class="cr-st-txt">${esc(state.statusText)}</span>
        </div>
        <div class="cr-messages" id="cr-messages">${msgHtml}</div>
        <div class="cr-composer-wrap">
          <div class="cr-composer">
            <div class="cr-at-popup" id="cr-at-popup"></div>
            <div id="cr-queue-bar"></div>
            <div id="cr-reply-bar">${state.replyTo ? `<div class="cr-reply-bar"><span>↩ ${esc(state.replyTo.senderName || '')}: ${esc(String(state.replyTo.content || '').slice(0, 60))}</span><button type="button" class="cr-mini-btn" id="cr-btn-clear-reply">✕</button></div>` : ''}</div>
            <div class="cr-mentions-row"><span class="cr-mention-hint">${esc(t('mentionHint'))}</span>${mentionChips}<span style="opacity:.4;margin:0 4px">|</span><button type="button" class="cr-mini-btn" data-cr-slash-insert="/grill ">/grill</button><button type="button" class="cr-mini-btn" data-cr-slash-insert="/spec">/spec</button><button type="button" class="cr-mini-btn" data-cr-slash-insert="/ticket ">/ticket</button><button type="button" class="cr-mini-btn" data-cr-slash-insert="/arena ">/arena</button><button type="button" class="cr-mini-btn" data-cr-slash-insert="/verify">/verify</button><button type="button" class="cr-mini-btn" data-cr-slash-insert="/dispatch ">/dispatch</button><button type="button" class="cr-mini-btn" data-cr-slash-insert="/lens " title="免 API Key，召唤网页副脑（Gemini Web）联网调研或做打擂台免费裁判">👁 /lens</button></div>
            <div class="cr-att-list" id="cr-att-list">${state.pendingAttachments.map((a, i) => (a.type === 'image' && a.dataUrl)
              ? `<span class="cr-att-chip cr-att-chip-img"><img src="${esc(a.dataUrl)}" alt="${esc(a.name)}" /><span>${esc(a.name)}</span><button type="button" data-cr-rm-att="${i}">✕</button></span>`
              : `<span class="cr-att-chip">📎 ${esc(a.name)} <button type="button" data-cr-rm-att="${i}">✕</button></span>`).join('')}</div>
            <div class="cr-compose-row">
              <input type="file" id="cr-file-inp" multiple accept="image/png,image/jpeg,image/webp,image/gif,.txt,.md,.json,.js,.mjs,.ts,.py,.css,.html,.xml,.yaml,.yml,.log,.csv" style="display:none" />
              <button type="button" class="btn ghost" id="cr-btn-attach" title="附加图片/文本/代码文件（也支持直接 Ctrl+V 粘贴截图）" style="height:40px;padding:0 10px">📎/🖼️</button>
              <textarea id="cr-input" placeholder="${esc(t('placeholder'))}"></textarea>
              <button class="btn primary" id="cr-btn-send" style="height:40px;padding:0 14px">${esc(t('send'))}</button>
            </div>
          </div>
        </div>
      `;

      const modelOpts = [];
      for (const p of state.providers) {
        const ms = Array.isArray(p.models) && p.models.length ? p.models : [p.defaultModel].filter(Boolean);
        for (const m of ms) modelOpts.push({ providerId: p.id, model: m, label: `${p.id} / ${m}` });
      }

      if (state.rightTab === 'members') {
        const memHtml = (r.members || []).map((m, idx) => {
          const mid = m.memberId || m.id;
          const curVal = m.modelBinding?.providerId && m.modelBinding?.model ? `${m.modelBinding.providerId}::${m.modelBinding.model}` : '';
          const pObj = state.personas.find(x => x.id === m.personaId);
          const col = m.color || pObj?.color || pickColor(m.displayName || mid);
          const avHtml = renderAvatarHtml({
            avatarUrl: m.avatarUrl || '',
            avatar: m.avatar || pObj?.avatar || '',
            name: m.displayName || mid,
            color: col,
            personaId: m.personaId || pObj?.id || '',
            member: m
          });
          const hKey = `${m.modelBinding?.providerId || ''}::${m.modelBinding?.model || ''}`;
          const hInfo = state.modelHealth?.[hKey];
          const hCls = hInfo?.status === 'online' ? 'online' : (hInfo?.status === 'offline' ? 'offline' : '');
          const hTitle = hInfo?.status === 'online'
            ? `在线 (${hInfo.latencyMs || 0}ms)`
            : (hInfo?.status === 'offline' ? `离线: ${hInfo.error || '连接失败'}` : '未检测（点击「检测在线」或发消息自动更新）');
          const pLabel = pObj ? loc(pObj.name) : (m.expertSnapshot?.domain || (isEn() ? 'HaGemi' : '哈基米'));
          const mLabel = m.modelBinding?.model || t('noModel');
          const expanded = !!state.expandedMembers[mid || String(idx)];
          return `
            <div class="cr-member-card ${m.muted ? 'muted' : ''} ${expanded ? 'expanded' : ''}" style="--role-col:${esc(col)}">
              <div class="cr-member-top">
                ${avHtml}
                <div class="cr-mc-info">
                  <div class="cr-mc-name">
                    <span>${esc(m.displayName || mid)}</span>
                    <span class="cr-online-dot ${hCls}" title="${esc(hTitle)}"></span>
                    ${m.slot ? `<span class="cr-role-pill" style="--role-col:${esc(col)}">${esc(m.slot)}</span>` : ''}
                  </div>
                  <div class="cr-mc-sub" title="${esc(`${pLabel} · ${mLabel}`)}">${esc(pLabel)} · ${esc(mLabel)}</div>
                </div>
                <div class="cr-mc-actions">
                  <button class="cr-mini-btn" data-cr-mute="${idx}" title="${m.muted ? 'Unmute' : 'Mute'}">${m.muted ? '🔇' : '🔊'}</button>
                  <button class="cr-mini-btn" data-cr-mem-toggle="${idx}" title="${esc(t('memberCfg'))}" aria-expanded="${expanded ? 'true' : 'false'}">⚙️</button>
                </div>
              </div>
              <div class="cr-mem-drawer">
                <div class="cr-mem-field">
                  <label>${esc(t('personaLabel'))}</label>
                  <select data-cr-mem-persona="${idx}">
                    <option value="">${isEn() ? '(No persona)' : '(无独立人格)'}</option>
                    ${state.personas.map(p => `<option value="${esc(p.id)}" ${m.personaId === p.id ? 'selected' : ''}>${esc((p.avatar || '') + ' ' + loc(p.name))}</option>`).join('')}
                  </select>
                </div>
                <div class="cr-mem-field">
                  <label>${esc(t('modelLabel'))}</label>
                  <select data-cr-mem-model="${idx}">
                    <option value="">${isEn() ? '(Default model)' : '(默认模型)'}</option>
                    ${modelOpts.map(o => {
                      const v = `${o.providerId}::${o.model}`;
                      return `<option value="${esc(v)}" ${v === curVal ? 'selected' : ''}>${esc(o.label)}</option>`;
                    }).join('')}
                  </select>
                </div>
                <div class="cr-mem-field" style="grid-column:1/-1;display:flex;justify-content:flex-end">
                  <button class="cr-mini-btn" data-cr-rm-mem="${idx}">✕ ${isEn() ? 'Remove from room' : '移出房间'}</button>
                </div>
              </div>
            </div>
          `;
        }).join('');
        const expertBox = state.expertPickerOpen ? `
          <div class="cr-member-card" style="margin-bottom:8px;border-color:var(--border-glow)">
            <div style="display:flex;gap:4px">
              <input id="cr-exp-q" placeholder="${esc(t('expertSearchPh'))}" />
              <button class="cr-mini-btn" id="cr-btn-exp-search">🔍</button>
            </div>
            <div style="max-height:150px;overflow-y:auto;display:flex;flex-direction:column;gap:4px">
              ${(state.experts || []).slice(0, 12).map((ex, i) => `
                <button type="button" class="cr-at-opt" data-cr-pick-exp="${i}" style="padding:4px 6px;border:1px solid var(--border)">
                  <b style="font-size:11.5px">${esc(ex.name || ex.title || ex.id)}</b>
                  <span class="at-sub">${esc(ex.division || ex.domain || '')}</span>
                </button>
              `).join('') || `<div style="font-size:11px;color:var(--sub)">输入关键词搜索 366 位哈基米</div>`}
            </div>
          </div>
        ` : '';
        const hp = state.hostProfile || { name: '主脑 Gemini', avatar: '🧠', avatarUrl: '', color: '#6366f1', personaId: '' };
        const userAv = state.userProfile?.avatarUrl || '';
        const hostAv = hp.avatarUrl || '';
        const myProfBox = `
          <div class="cr-member-card" style="margin-bottom:8px;--role-col:#6366f1">
            <div class="cr-mp-head">
              <div id="cr-u-av-preview">${renderAvatarHtml({ avatarUrl: userAv, avatar: state.userProfile?.avatar || '😎', name: state.userProfile?.name || '群主', color: '#6366f1', isSelf: true })}</div>
              <div class="cr-mp-title">${esc(t('myProfile'))}</div>
            </div>
            <div class="cr-mp-actions">
              <input id="cr-u-avatar" value="${esc(state.userProfile?.avatar || '😎')}" placeholder="${esc(t('myAvatarPh'))}" style="width:52px;text-align:center;flex:0 0 52px" />
              <input id="cr-u-name" value="${esc(state.userProfile?.name || '群主')}" placeholder="${esc(t('myNamePh'))}" style="flex:1;min-width:0" />
              <button type="button" class="cr-mini-btn" data-cr-av-toggle="user">🖼️ ${esc(t('pickAvatar'))}</button>
              <button type="button" class="cr-mini-btn" data-cr-av-clear="user">${esc(t('clearAvatar'))}</button>
            </div>
            <input id="cr-u-bio" value="${esc(state.userProfile?.bio || '')}" placeholder="${esc(t('myBioPh'))}" />
            <input type="hidden" id="cr-u-avatar-url" value="${esc(userAv)}" />
            <div class="cr-av-picker" id="cr-u-av-picker" data-cr-av-picker="user"></div>
            <button class="btn ghost" id="cr-btn-save-profile" style="font-size:11px;padding:3px 8px">${esc(t('save'))}</button>
          </div>
          <div class="cr-member-card" style="margin-bottom:8px;--role-col:${esc(hp.color || '#6366f1')}">
            <div class="cr-mp-head">
              <div id="cr-h-av-preview">${renderAvatarHtml({ avatarUrl: hostAv, avatar: hp.avatar || '🧠', name: hp.name || '主脑 Gemini', color: hp.color || '#6366f1', personaId: hp.personaId || '' })}</div>
              <div class="cr-mp-title">${esc(t('hostProfile'))}</div>
            </div>
            <select id="cr-h-persona" style="font-size:11px">
              <option value="">${esc(t('hostPersonaPh'))}</option>
              ${state.personas.map(p => `<option value="${esc(p.id)}" ${hp.personaId === p.id ? 'selected' : ''}>${esc((p.avatar || '🎭') + ' ' + loc(p.name))}</option>`).join('')}
            </select>
            <div class="cr-mp-actions">
              <input id="cr-h-avatar" value="${esc(hp.avatar || '🧠')}" style="width:48px;text-align:center;flex:0 0 48px" />
              <input id="cr-h-name" value="${esc(hp.name || '主脑 Gemini')}" placeholder="${esc(t('hostNamePh'))}" style="flex:1;min-width:0" />
              <input id="cr-h-color" type="color" value="${esc(hp.color || '#6366f1')}" style="width:36px;padding:1px;flex:0 0 36px" />
              <button type="button" class="cr-mini-btn" data-cr-av-toggle="host">🖼️ ${esc(t('pickAvatar'))}</button>
              <button type="button" class="cr-mini-btn" data-cr-av-clear="host">${esc(t('clearAvatar'))}</button>
            </div>
            <input type="hidden" id="cr-h-avatar-url" value="${esc(hostAv)}" />
            <div class="cr-av-picker" id="cr-h-av-picker" data-cr-av-picker="host"></div>
            <button class="btn ghost" id="cr-btn-save-host" style="font-size:11px;padding:3px 8px">${esc(t('save'))}</button>
          </div>
        `;
        const evalHtml = state.evalMatrix.length ? `
          <div class="cr-member-card" style="margin-top:8px">
            <b style="font-size:11.5px">📊 ${esc(t('evalBoard'))}</b>
            ${state.evalMatrix.slice(0, 5).map(e => `
              <div style="display:flex;justify-content:space-between;font-size:11px;color:var(--sub)">
                <span>${esc(e.model)} · <span class="tag ice" style="font-size:9.5px">${esc(e.slot)}</span></span>
                <b>${e.avgOverall}分 (${e.samples})</b>
              </div>
            `).join('')}
          </div>
        ` : '';
        rightHtml = `
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:6px">
            <button class="btn primary" id="cr-btn-smart-seat" style="flex:1;font-size:11px;padding:4px 7px">${esc(t('smartSeat'))}</button>
            <button class="btn ghost" id="cr-btn-bench" style="flex:1;font-size:11px;padding:4px 7px">${esc(t('benchmarkBtn'))}</button>
            <button class="btn ghost" id="cr-btn-check-online" style="font-size:11px;padding:4px 7px">${esc(t('checkOnline'))}</button>
            <button class="btn ghost" id="cr-btn-auto-assign" style="font-size:11px;padding:4px 7px">${esc(t('autoAssign'))}</button>
            <button class="btn ghost" id="cr-btn-invite-exp" style="font-size:11px;padding:4px 7px">${esc(t('inviteExpert'))}</button>
            <button class="btn ghost" id="cr-btn-add-mem" style="font-size:11px;padding:4px 7px">${esc(t('addMember'))}</button>
          </div>
          ${myProfBox}
          ${expertBox}
          ${memHtml}
          ${evalHtml}
        `;
      } else if (state.rightTab === 'memory') {
        const facts = state.memory?.sharedFacts || [];
        const notesMap = state.memory?.memberNotes || {};
        const eps = state.episodes || [];
        const members = r.members || [];
        rightHtml = `
          <div class="cr-member-card" style="margin-bottom:8px">
            <b style="font-size:12px">🔍 FTS5 ${isEn() ? 'Unified Search' : '全局记忆与规则检索'}</b>
            <div style="display:flex;gap:4px">
              <input id="cr-fts-inp" value="${esc(state.memSearchQuery || '')}" placeholder="${esc(t('memSearchPh'))}" />
              <button class="btn primary" id="cr-btn-fts" style="font-size:11px;padding:3px 8px">${esc(t('memSearchBtn'))}</button>
            </div>
            ${(state.memSearchResults || []).length ? state.memSearchResults.map(h => `
              <div style="font-size:11px;padding:4px 6px;border-radius:6px;background:var(--bg-elev);margin-top:3px">
                <div style="display:flex;justify-content:space-between;color:var(--sub)">
                  <span><b>[${esc(h.source)}]</b> ${esc(h.title || '')}</span>
                  <span>${h.importance >= 0.7 ? '🔒' : '🌊'} ${esc(h.layer || '')}</span>
                </div>
                <div style="margin-top:2px">${esc(String(h.content || '').slice(0, 140))}</div>
              </div>
            `).join('') : ''}
          </div>
          <div class="cr-member-card" style="margin-bottom:8px">
            <b style="font-size:12px">🧠 ${esc(t('sharedFacts'))}</b>
            <div style="display:flex;gap:4px">
              <input id="cr-mem-fact-inp" placeholder="${esc(t('addFactPh'))}" />
              <button class="btn primary" id="cr-btn-add-fact" style="font-size:11px;padding:3px 8px">+</button>
            </div>
            ${facts.length ? facts.map(f => `
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px;font-size:11.5px;padding:4px 6px;border-radius:6px;background:var(--bg-elev)">
                <span>${(f.importance >= 0.7 || f.layer === 'anchor') ? '🔒 ' : '· '}${esc(f.text)}</span>
                <button class="cr-mini-btn" data-cr-del-fact="${esc(f.id)}" data-cr-hard="${(f.importance >= 0.7 || f.layer === 'anchor') ? '1' : '0'}">✕</button>
              </div>
            `).join('') : `<div style="font-size:11px;color:var(--sub)">暂无共享长期记忆</div>`}
          </div>
          <div class="cr-member-card" style="margin-bottom:8px">
            <b style="font-size:12px">📓 ${esc(t('memberNotes'))}</b>
            <div style="display:flex;gap:4px">
              <select id="cr-mem-note-mid" style="max-width:110px">
                ${members.map(m => `<option value="${esc(m.memberId || m.id)}">${esc(m.displayName || m.memberId)}</option>`).join('')}
              </select>
              <input id="cr-mem-note-inp" placeholder="${esc(t('addNotePh'))}" />
              <button class="btn primary" id="cr-btn-add-note" style="font-size:11px;padding:3px 8px">+</button>
            </div>
            <label style="display:flex;align-items:center;gap:5px;font-size:11px;color:var(--sub);cursor:pointer">
              <input type="checkbox" id="cr-mem-note-cross" checked /> 🌐 ${isEn() ? 'Carry into future rooms (cross-room persona memory)' : '同步到跨房间记忆（带入后续新讨论组）'}
            </label>
            ${members.map(m => {
              const mid = m.memberId || m.id;
              const ns = notesMap[mid] || [];
              const gObj = state.globalNotes?.[mid];
              const gns = gObj?.notes || [];
              if (!ns.length && !gns.length) return '';
              return `<div style="font-size:11px;margin-top:4px"><b>${esc(m.displayName || mid)}</b>
                ${ns.map(n => `
                  <div style="display:flex;justify-content:space-between;gap:4px;margin-top:2px;color:var(--sub)">
                    <span>· ${esc(n.text)}</span>
                    <button class="cr-mini-btn" data-cr-del-note="${esc(mid)}::${esc(n.id)}">✕</button>
                  </div>
                `).join('')}
                ${gns.map(gn => `
                  <div style="display:flex;justify-content:space-between;gap:4px;margin-top:2px;color:var(--indigo)">
                    <span>🌐 ${esc(gn.text)}</span>
                    <button class="cr-mini-btn" data-cr-del-gnote="${esc(gObj.key)}::${esc(gn.id)}">✕</button>
                  </div>
                `).join('')}
              </div>`;
            }).join('')}
          </div>
          <div class="cr-member-card">
            <b style="font-size:12px">📜 ${esc(t('episodesTitle'))} (${eps.length})</b>
            ${eps.slice(-6).reverse().map(ep => `<div style="font-size:11px;color:var(--sub)">· [R${ep.round || 0}] ${esc(ep.summary)}</div>`).join('') || `<div style="font-size:11px;color:var(--sub)">点击「一键总结」自动沉淀往期回顾</div>`}
          </div>
        `;
      } else if (state.rightTab === 'summary') {
        const latest = state.summaries[state.summaries.length - 1];
        if (!latest) {
          rightHtml = `<div class="cr-empty">${esc(t('noSummary'))}</div>`;
        } else {
          rightHtml = `
            <div class="cr-sum-box">
              <div><div class="cr-sum-sec-title">${esc(t('tldr'))}</div><div>${esc(latest.tldr || '')}</div></div>
              ${(latest.consensus || []).length ? `<div><div class="cr-sum-sec-title">${esc(t('consensus'))}</div><ul>${latest.consensus.map(c => `<li>${esc(c)}</li>`).join('')}</ul></div>` : ''}
              ${(latest.decisionCard?.openDisputes || []).length
                ? `<div><div class="cr-sum-sec-title">${esc(t('disagreements'))}</div><table class="cr-dispute-table"><thead><tr><th>${esc(isEn() ? 'Topic' : '分歧点')}</th><th>${esc(isEn() ? 'Pro' : '正方')}</th><th>${esc(isEn() ? 'Con' : '反方')}</th><th>${esc(isEn() ? 'Verify' : '验证动作')}</th></tr></thead><tbody>${latest.decisionCard.openDisputes.map(d => `<tr><td>${esc(d?.topic || '')}</td><td>${esc(d?.pro || '')}</td><td>${esc(d?.con || '')}</td><td>${esc(d?.verifyAction || '')}</td></tr>`).join('')}</tbody></table></div>`
                : ((latest.disagreements || []).length ? `<div><div class="cr-sum-sec-title">${esc(t('disagreements'))}</div>${latest.disagreements.map(d => `<div style="margin-bottom:4px"><b>${esc(typeof d === 'string' ? d : (d?.topic || ''))}</b></div>`).join('')}</div>` : '')}
              ${(latest.actionItems || []).length ? `<div><div class="cr-sum-sec-title">${esc(t('actions'))}</div><ul>${latest.actionItems.map(a => `<li>${esc(typeof a === 'string' ? a : (a.title || ''))}</li>`).join('')}</ul></div>` : ''}
              <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">
                <button class="btn primary" id="cr-btn-to-cockpit" style="flex:1;font-size:11.5px;padding:5px 8px">${esc(t('sendCockpit'))}</button>
                <button class="btn ghost" id="cr-btn-to-rule" style="flex:1;font-size:11.5px;padding:5px 8px">${esc(t('saveRule'))}</button>
              </div>
            </div>
          `;
        }
      } else {
        const pList = state.personas.map(p => {
          const col = p.color || pickColor(p.id);
          const av = renderAvatarHtml({ avatarUrl: p.avatarUrl || '', personaId: p.id, avatar: p.avatar || '🎭', name: loc(p.name), color: col, size: 'sm' });
          return `
          <div class="cr-member-card" style="--role-col:${esc(col)}">
            <div class="cr-member-top">
              <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1">
                <div data-cr-persona-av-preview="${esc(p.id)}">${av}</div>
                <div class="cr-mc-info">
                  <div class="cr-mc-name"><span>${esc(loc(p.name))}</span></div>
                  <div class="cr-mc-sub">${esc(loc(p.tagline))}</div>
                </div>
              </div>
              ${!p.builtin
                ? `<div class="cr-mc-actions"><button class="cr-mini-btn" data-cr-persona-av-toggle="${esc(p.id)}" title="${esc(t('pickAvatar'))}">🖼️</button><button class="cr-mini-btn" data-cr-del-persona="${esc(p.id)}">✕</button></div>`
                : `<span class="tag ice" style="font-size:10px">${isEn() ? 'Built-in' : '内置'}</span>`}
            </div>
            ${!p.builtin ? `<div class="cr-av-picker" data-cr-persona-av-picker="${esc(p.id)}"></div>` : ''}
          </div>
        `;
        }).join('');
        rightHtml = `
          <div class="cr-member-card" style="margin-bottom:8px;--role-col:#8b5cf6">
            <div class="cr-mp-head">
              <div id="cr-p-av-preview">${renderAvatarHtml({ avatarUrl: '', personaId: '', avatar: '🎭', name: t('createPersona'), color: '#8b5cf6' })}</div>
              <div class="cr-mp-title">${esc(t('createPersona'))}（${isEn() ? 'max 8,000 chars' : '最高 8,000 字'}）</div>
            </div>
            <div class="cr-mp-actions">
              <input id="cr-p-avatar" placeholder="🎭" style="width:46px;text-align:center;flex:0 0 46px" />
              <input id="cr-p-name" placeholder="${esc(t('pName'))}" style="flex:1;min-width:0" />
              <button type="button" class="cr-mini-btn" data-cr-av-toggle="persona">🖼️ ${esc(t('pickAvatar'))}</button>
              <button type="button" class="cr-mini-btn" data-cr-av-clear="persona">${esc(t('clearAvatar'))}</button>
            </div>
            <input type="hidden" id="cr-p-avatar-url" value="" />
            <div class="cr-av-picker" id="cr-p-av-picker" data-cr-av-picker="persona"></div>
            <input id="cr-p-tag" placeholder="${esc(t('pTag'))}" />
            <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px">
              <label style="display:flex;align-items:center;gap:4px;cursor:pointer"><input type="checkbox" id="cr-p-mem" checked /> 🧠 ${esc(t('memEnable'))}</label>
              <button type="button" class="cr-mini-btn" id="cr-btn-insert-anchor">${esc(t('insertAnchor'))}</button>
            </div>
            <textarea id="cr-p-prompt" maxlength="8000" rows="5" placeholder="${esc(t('pPrompt'))}（支持 <!-- anchor-start --> 核心身份锚 <!-- anchor-end -->，最高 8000 字）" style="width:100%;font-size:11.5px;padding:6px;border-radius:6px;border:1px solid var(--border);background:var(--bg-elev);color:var(--txt);resize:vertical"></textarea>
            <div style="display:flex;justify-content:space-between;align-items:center">
              <span id="cr-p-count" style="font-size:10.5px;color:var(--sub)">0 / 8000</span>
              <button class="btn primary" id="cr-btn-save-persona" style="font-size:11.5px;padding:4px 10px">${esc(t('save'))}</button>
            </div>
          </div>
          ${pList}
          <div class="cr-member-card" style="margin-top:8px">
            <div style="display:flex;justify-content:space-between;align-items:center">
              <b style="font-size:11.5px">${esc(t('trashTitle'))}</b>
              <button class="cr-mini-btn" id="cr-btn-load-trash">↻</button>
            </div>
            ${(state.trashPersonas || []).length ? state.trashPersonas.map(tr => `
              <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;margin-top:3px">
                <span>${esc((tr.persona?.avatar || '🎭') + ' ' + loc(tr.persona?.name))}</span>
                <button class="cr-mini-btn" data-cr-restore-trash="${esc(tr.file)}">${esc(t('restoreBtn'))}</button>
              </div>
            `).join('') : `<div style="font-size:10.5px;color:var(--sub)">${isEn() ? 'Empty' : '暂无已删除人格'}</div>`}
          </div>
        `;
      }
    }

    state.root.innerHTML = `
      <div class="cr-shell">
        <div class="cr-col cr-left">
          <div class="cr-col-hdr">
            <span class="cr-col-title">${esc(t('rooms'))}</span>
            <button class="cr-mini-btn" id="cr-btn-new-room">${esc(t('newRoom'))}</button>
          </div>
          <div class="cr-scroll">
            <div style="font-size:11px;font-weight:700;color:var(--sub)">${esc(t('templates'))}</div>
            <div class="cr-tpl-grid">${tplHtml}</div>
            <div style="font-size:11px;font-weight:700;color:var(--sub);margin-top:4px">${esc(t('rooms'))} (${state.rooms.length})</div>
            <div id="cr-rooms-list" style="display:flex;flex-direction:column;gap:8px">${roomsHtml}</div>
          </div>
        </div>
        <div class="cr-col cr-center">${centerHtml}</div>
        <div class="cr-col cr-right">
          <div class="cr-right-tabs">
            <button class="cr-rtab ${state.rightTab === 'members' ? 'active' : ''}" data-cr-rtab="members">${esc(t('tabMembers'))}</button>
            <button class="cr-rtab ${state.rightTab === 'memory' ? 'active' : ''}" data-cr-rtab="memory">${esc(t('tabMemory'))}</button>
            <button class="cr-rtab ${state.rightTab === 'summary' ? 'active' : ''}" data-cr-rtab="summary">${esc(t('tabSummary'))}</button>
            <button class="cr-rtab ${state.rightTab === 'personas' ? 'active' : ''}" data-cr-rtab="personas">${esc(t('tabPersonas'))}</button>
          </div>
          <div class="cr-scroll">${rightHtml}</div>
        </div>
      </div>
    `;
    bindEvents();
    triggerBlindRevealAnim(state.root.querySelector('#cr-messages'));
    // 恢复聊天滚动位置（切换右侧页签绝不跳回顶部）
    if (savedScroll) {
      const nextBox = state.root.querySelector('#cr-messages');
      if (nextBox) nextBox.scrollTop = savedScroll.atBottom ? nextBox.scrollHeight : savedScroll.top;
    }
    // 恢复用户正在输入的草稿与焦点
    if (savedInput) {
      const nextTa = state.root.querySelector('#cr-input');
      if (nextTa) {
        nextTa.value = savedInput.val;
        if (savedInput.focused) {
          nextTa.focus();
          try { nextTa.setSelectionRange(savedInput.start, savedInput.end); } catch {}
        }
      }
    }
    } catch (err) {
      console.error('[chatroom] render failed', err);
      notify(t('renderFailedPrefix') + (err?.message || String(err)), 'err');
      renderFatal(err);
    }
  }

  function bindEvents() {
    const root = state.root;
    if (!root) return;
    root.querySelectorAll('[data-cr-tpl]').forEach(b => b.addEventListener('click', () => createFromTemplate(b.dataset.crTpl).catch(e => notify(e.message, 'err'))));
    root.querySelector('#cr-btn-new-room')?.addEventListener('click', () => createBlankRoom().catch(e => notify(e.message, 'err')));
    // [data-cr-room] / [data-cr-pin] / [data-cr-del] 统一由 ensureDelegatedListeners() 在 root 上事件委托处理，
    // 此处不可再直接绑定，否则一次点击会并发触发两次 loadRoomDetail。
    root.querySelectorAll('[data-cr-rtab]').forEach(b => b.addEventListener('click', () => { state.rightTab = b.dataset.crRtab; render(); }));
    root.querySelector('#cr-btn-attach')?.addEventListener('click', () => {
      root.querySelector('#cr-file-inp')?.click();
    });
    root.querySelector('#cr-file-inp')?.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []).slice(0, 5);
      for (const f of files) {
        if (/^image\/(png|jpeg|jpg|webp|gif)$/i.test(f.type || '')) {
          if (f.size > 2 * 1024 * 1024) {
            notify(`${f.name} 超过 2MB 图片上限，已跳过`, 'err');
            continue;
          }
          try {
            const dataUrl = await new Promise((resolve, reject) => {
              const fr = new FileReader();
              fr.onload = () => resolve(String(fr.result || ''));
              fr.onerror = reject;
              fr.readAsDataURL(f);
            });
            if (dataUrl) state.pendingAttachments.push({ type: 'image', name: f.name, size: f.size, mimeType: f.type, dataUrl });
          } catch {}
          continue;
        }
        if (f.size > 200 * 1024) {
          notify(`${f.name} 超过 200KB，已跳过`, 'err');
          continue;
        }
        try {
          const text = await f.text();
          state.pendingAttachments.push({ name: f.name, size: f.size, content: text.slice(0, 20000) });
        } catch {}
      }
      e.target.value = '';
      render();
    });
    root.querySelectorAll('[data-cr-rm-att]').forEach(b => b.addEventListener('click', () => {
      state.pendingAttachments.splice(Number(b.dataset.crRmAtt), 1);
      render();
    }));
    root.querySelector('#cr-btn-check-online')?.addEventListener('click', async () => {
      if (!state.room) return;
      notify(isEn() ? 'Checking member models…' : '正在检测各成员模型在线状态…');
      try {
        const res = await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/check-health', { method: 'POST', body: '{}', timeoutMs: 0 });
        state.modelHealth = res.modelHealth || {};
        notify(isEn() ? 'Online status updated' : '在线状态检测完成');
        render();
      } catch (e) { notify(e.message, 'err'); }
    });
    root.querySelector('#cr-h-persona')?.addEventListener('change', (e) => {
      const pid = e.target.value || '';
      const pObj = state.personas.find(x => x.id === pid);
      const avEl = root.querySelector('#cr-h-avatar');
      const nmEl = root.querySelector('#cr-h-name');
      const clEl = root.querySelector('#cr-h-color');
      const urlEl = root.querySelector('#cr-h-avatar-url');
      if (pObj) {
        if (avEl) avEl.value = pObj.avatar || '🎭';
        if (nmEl) nmEl.value = loc(pObj.name) || '主脑 Gemini';
        if (clEl && pObj.color) clEl.value = pObj.color;
        if (urlEl) urlEl.value = pObj.avatarUrl || '';
      } else {
        if (avEl) avEl.value = '🧠';
        if (nmEl) nmEl.value = '主脑 Gemini';
        if (clEl) clEl.value = '#6366f1';
        if (urlEl) urlEl.value = '';
      }
      updateAvatarPreview(root.querySelector('#cr-h-av-preview'), {
        avatarUrl: urlEl?.value || '',
        avatar: avEl?.value?.trim() || '🧠',
        name: nmEl?.value?.trim() || '主脑 Gemini',
        color: clEl?.value || '#6366f1',
        personaId: pid
      });
    });
    root.querySelector('#cr-btn-save-host')?.addEventListener('click', async () => {
      const personaId = root.querySelector('#cr-h-persona')?.value || '';
      const avatar = root.querySelector('#cr-h-avatar')?.value?.trim() || '🧠';
      const avatarUrl = root.querySelector('#cr-h-avatar-url')?.value || '';
      const name = root.querySelector('#cr-h-name')?.value?.trim() || '主脑 Gemini';
      const color = root.querySelector('#cr-h-color')?.value?.trim() || '#6366f1';
      try {
        const res = await api('/api/chatrooms/host-profile', { method: 'PUT', body: JSON.stringify({ personaId, avatar, avatarUrl, name, color }) });
        state.hostProfile = res.hostProfile;
        notify(isEn() ? 'Host bubble identity saved' : `已更新主脑气泡身份「${avatar} ${name}」`);
        render();
      } catch (e) { notify(e.message, 'err'); }
    });
    root.querySelector('#cr-p-prompt')?.addEventListener('input', (e) => {
      const cnt = root.querySelector('#cr-p-count');
      if (cnt) cnt.textContent = `${(e.target.value || '').length} / 8000`;
    });
    root.querySelector('#cr-btn-send')?.addEventListener('click', sendTurn);
    const ta = root.querySelector('#cr-input');
    if (ta) {
      ta.addEventListener('input', () => {
        const val = ta.value || '';
        const caret = ta.selectionStart ?? val.length;
        const before = val.slice(0, caret);
        const m = before.match(/(?:^|\s)@([^\s@]*)$/);
        if (m) {
          state.atOpen = true;
          state.atStartPos = caret - m[1].length - 1;
          state.atItems = getAtCandidates(m[1]);
          state.atIndex = 0;
        } else {
          state.atOpen = false;
          state.atItems = [];
          state.atStartPos = -1;
        }
        updateAtPopup();
      });
      ta.addEventListener('keydown', (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        if (state.atOpen && state.atItems.length) {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            state.atIndex = (state.atIndex + 1) % state.atItems.length;
            updateAtPopup();
            return;
          }
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            state.atIndex = (state.atIndex - 1 + state.atItems.length) % state.atItems.length;
            updateAtPopup();
            return;
          }
          if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault();
            applyAtSelection(state.atIndex);
            return;
          }
          if (e.key === 'Escape') {
            e.preventDefault();
            state.atOpen = false;
            updateAtPopup();
            return;
          }
        }
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          sendTurn();
        }
      });
    }
    root.querySelector('#cr-btn-next')?.addEventListener('click', nextRound);
    root.querySelector('#cr-btn-autochat')?.addEventListener('click', runAutoChat);
    root.querySelector('#cr-btn-abort')?.addEventListener('click', abortCurrent);
    root.querySelector('#cr-btn-sum')?.addEventListener('click', doSummarize);
    root.querySelector('#cr-btn-md')?.addEventListener('click', exportMd);
    const closeAllMenus = () => {
      state.rulesMenuOpen = false; state.filterMenuOpen = false;
      state.budgetMenuOpen = false; state.snippetMenuOpen = false; state.voteMenuOpen = false;
      root.querySelectorAll('.cr-popover, #cr-rules-popover, #cr-filter-popover').forEach(p => p.classList.remove('open'));
    };
    const togglePop = (key, sel) => {
      const wasOpen = state[key];
      closeAllMenus();
      state[key] = !wasOpen;
      root.querySelector(sel)?.classList.toggle('open', state[key]);
    };
    root.querySelector('#cr-btn-budget')?.addEventListener('click', () => togglePop('budgetMenuOpen', '#cr-budget-popover'));
    root.querySelector('#cr-btn-snippet-menu')?.addEventListener('click', () => togglePop('snippetMenuOpen', '#cr-snippet-popover'));
    root.querySelector('#cr-btn-vote-menu')?.addEventListener('click', () => togglePop('voteMenuOpen', '#cr-vote-popover'));
    root.querySelector('#cr-btn-podcast')?.addEventListener('click', () => {
      const th = window.HaGemiTheater;
      if (!th) return notify(isEn() ? 'Web Speech API unavailable' : '当前浏览器不支持语音播报', 'err');
      const next = !th.isPodcastOn();
      th.setPodcastEnabled(next);
      state.podcastOn = next;
      notify(next ? t('podcastOn') : t('podcastOff'));
      const btn = root.querySelector('#cr-btn-podcast');
      if (btn) { btn.classList.toggle('active', next); btn.setAttribute('aria-pressed', next ? 'true' : 'false'); }
    });
    root.querySelector('#cr-btn-budget-save')?.addEventListener('click', async () => {
      if (!state.room) return;
      const raw = Number(root.querySelector('#cr-budget-cap')?.value);
      const cap = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
      state.budgetMenuOpen = false;
      try {
        await saveRoomPatch({ rules: { ...(state.room?.rules || {}), roomBudgetTokens: cap } });
        notify(t('budgetSaved'));
      } catch (e) { notify(e.message, 'err'); }
    });
    root.querySelector('#cr-btn-budget-reset')?.addEventListener('click', async () => {
      if (!state.room) return;
      state.budgetMenuOpen = false;
      try {
        await saveRoomPatch({ resetBudget: true });
        notify(t('budgetResetDone'));
      } catch (e) { notify(e.message, 'err'); }
    });
    const attachSnippet = (fallbackName, body) => api('/api/chatrooms/workspace-snippet', { method: 'POST', body: JSON.stringify(body) }).then((res) => {
      if (!res?.content || !String(res.content).trim()) throw new Error(t('exportEmpty'));
      state.pendingAttachments.push({ name: res.name || fallbackName || 'snippet', size: String(res.content).length, content: String(res.content) });
      state.snippetMenuOpen = false;
      notify(t('snippetAttached') + (res.name || fallbackName || ''));
      render();
    }).catch((e) => notify(`${t('snippetFail')}：${e.message}`, 'err'));
    root.querySelector('#cr-btn-snippet-file')?.addEventListener('click', () => {
      const filePath = root.querySelector('#cr-snippet-path')?.value?.trim() || '';
      if (!filePath) return notify(t('snippetPathPh'), 'err');
      const startLine = Math.max(1, Number(root.querySelector('#cr-snippet-start')?.value) || 1);
      const maxLines = Math.min(150, Math.max(10, Number(root.querySelector('#cr-snippet-lines')?.value) || 120));
      attachSnippet('snippet', { filePath, startLine, maxLines });
    });
    root.querySelector('#cr-btn-snippet-diff')?.addEventListener('click', () => {
      attachSnippet('git-diff-stat.txt', { kind: 'git-diff' });
    });
    root.querySelector('#cr-btn-vote-run')?.addEventListener('click', async () => {
      if (!state.room) return;
      const topic = root.querySelector('#cr-vote-topic')?.value?.trim() || '';
      if (!topic) return notify(t('noVoteTopic'), 'err');
      const btn = root.querySelector('#cr-btn-vote-run');
      if (btn) btn.disabled = true;
      state.statusText = t('voting');
      updateStatusStrip();
      try {
        await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/vote', { method: 'POST', body: JSON.stringify({ topic }), timeoutMs: 0 });
        state.voteMenuOpen = false;
        notify(t('voteDone'));
        await loadRoomDetail(state.room.id, false);
      } catch (e) { notify(e.message, 'err'); }
      finally { state.statusText = ''; updateStatusStrip(); }
    });
    root.querySelector('#cr-btn-rt-toggle')?.addEventListener('click', () => {
      state.rtOpen = !state.rtOpen;
      const drawer = root.querySelector('#cr-rt-drawer');
      if (drawer) drawer.classList.toggle('open', state.rtOpen);
      const btn = root.querySelector('#cr-btn-rt-toggle');
      if (btn) {
        btn.classList.toggle('open', state.rtOpen);
        const lbl = btn.querySelector('.cr-stack-label');
        if (lbl) lbl.textContent = `${t('rtBtn')} ${state.rtOpen ? '▴' : '▾'}`;
      }
      if (state.rtOpen) {
        state.rulesMenuOpen = false;
        state.filterMenuOpen = false;
        root.querySelector('#cr-rules-popover')?.classList.remove('open');
        root.querySelector('#cr-filter-popover')?.classList.remove('open');
        const mount = root.querySelector('#cr-roundtable-mount');
        if (mount && !mount.innerHTML.trim()) {
          window.HagemiApp?.emit('chatroom:rendered', { root: state.root, room: state.room, messages: state.messages, personas: state.personas, rightTab: state.rightTab, isEn: isEn() });
        }
      }
    });
    root.querySelector('#cr-btn-filter-menu')?.addEventListener('click', () => {
      state.filterMenuOpen = !state.filterMenuOpen;
      root.querySelector('#cr-filter-popover')?.classList.toggle('open', state.filterMenuOpen);
      if (state.filterMenuOpen) {
        state.rulesMenuOpen = false; state.budgetMenuOpen = false; state.snippetMenuOpen = false; state.voteMenuOpen = false;
        root.querySelector('#cr-rules-popover')?.classList.remove('open');
        root.querySelectorAll('.cr-popover').forEach(p => p.classList.remove('open'));
      }
    });
    root.querySelectorAll('[data-cr-av-toggle]').forEach(btn => btn.addEventListener('click', () => {
      const target = btn.dataset.crAvToggle || '';
      const panel = root.querySelector(`[data-cr-av-picker="${target}"]`);
      if (!panel) return;
      const willOpen = !panel.classList.contains('open');
      root.querySelectorAll('.cr-av-picker.open').forEach(p => { if (p !== panel) p.classList.remove('open'); });
      panel.classList.toggle('open', willOpen);
      if (!willOpen) return;
      const q = (sel) => root.querySelector(sel);
      if (target === 'user') {
        renderAvatarPicker(panel, q('#cr-u-avatar-url')?.value || '', (url) => {
          const hidden = q('#cr-u-avatar-url'); if (hidden) hidden.value = url;
          updateAvatarPreview(q('#cr-u-av-preview'), {
            avatarUrl: url, avatar: q('#cr-u-avatar')?.value?.trim() || '😎',
            name: q('#cr-u-name')?.value?.trim() || state.userProfile?.name || '群主',
            color: '#6366f1', isSelf: true
          });
        });
      } else if (target === 'host') {
        renderAvatarPicker(panel, q('#cr-h-avatar-url')?.value || '', (url) => {
          const hidden = q('#cr-h-avatar-url'); if (hidden) hidden.value = url;
          updateAvatarPreview(q('#cr-h-av-preview'), {
            avatarUrl: url, avatar: q('#cr-h-avatar')?.value?.trim() || '🧠',
            name: q('#cr-h-name')?.value?.trim() || '主脑 Gemini',
            color: q('#cr-h-color')?.value || '#6366f1',
            personaId: q('#cr-h-persona')?.value || ''
          });
        });
      } else if (target === 'persona') {
        renderAvatarPicker(panel, q('#cr-p-avatar-url')?.value || '', (url) => {
          const hidden = q('#cr-p-avatar-url'); if (hidden) hidden.value = url;
          updateAvatarPreview(q('#cr-p-av-preview'), {
            avatarUrl: url, avatar: q('#cr-p-avatar')?.value?.trim() || '🎭',
            name: q('#cr-p-name')?.value?.trim() || t('createPersona'), color: '#8b5cf6'
          });
        });
      }
    }));
    root.querySelectorAll('[data-cr-av-clear]').forEach(btn => btn.addEventListener('click', () => {
      const target = btn.dataset.crAvClear || '';
      const q = (sel) => root.querySelector(sel);
      if (target === 'user') {
        const hidden = q('#cr-u-avatar-url'); if (hidden) hidden.value = '';
        updateAvatarPreview(q('#cr-u-av-preview'), { avatarUrl: '', avatar: q('#cr-u-avatar')?.value?.trim() || '😎', name: q('#cr-u-name')?.value?.trim() || state.userProfile?.name || '群主', color: '#6366f1', isSelf: true });
      } else if (target === 'host') {
        const hidden = q('#cr-h-avatar-url'); if (hidden) hidden.value = '';
        updateAvatarPreview(q('#cr-h-av-preview'), { avatarUrl: '', avatar: q('#cr-h-avatar')?.value?.trim() || '🧠', name: q('#cr-h-name')?.value?.trim() || '主脑 Gemini', color: q('#cr-h-color')?.value || '#6366f1', personaId: q('#cr-h-persona')?.value || '' });
      } else if (target === 'persona') {
        const hidden = q('#cr-p-avatar-url'); if (hidden) hidden.value = '';
        updateAvatarPreview(q('#cr-p-av-preview'), { avatarUrl: '', avatar: q('#cr-p-avatar')?.value?.trim() || '🎭', name: q('#cr-p-name')?.value?.trim() || t('createPersona'), color: '#8b5cf6' });
      }
    }));
    root.querySelectorAll('[data-cr-persona-av-toggle]').forEach(btn => btn.addEventListener('click', () => {
      const pid = btn.dataset.crPersonaAvToggle || '';
      const p = state.personas.find(x => x.id === pid);
      const panel = root.querySelector(`[data-cr-persona-av-picker="${pid}"]`);
      if (!p || p.builtin || !panel) return;
      const willOpen = !panel.classList.contains('open');
      root.querySelectorAll('.cr-av-picker.open').forEach(x => { if (x !== panel) x.classList.remove('open'); });
      panel.classList.toggle('open', willOpen);
      if (!willOpen) return;
      renderAvatarPicker(panel, p.avatarUrl || '', async (url) => {
        try {
          const res = await api('/api/chatrooms/personas', {
            method: 'POST',
            body: JSON.stringify({ id: p.id, avatar: p.avatar, avatarUrl: url, name: p.name, tagline: p.tagline, prompt: p.prompt, traits: p.traits, temperature: p.temperature, memoryEnabled: p.memoryEnabled })
          });
          p.avatarUrl = url;
          if (res?.persona) Object.assign(p, res.persona);
          const prev = root.querySelector(`[data-cr-persona-av-preview="${pid}"]`);
          updateAvatarPreview(prev, { avatarUrl: url, personaId: p.id, avatar: p.avatar || '🎭', name: loc(p.name), color: p.color || pickColor(p.id), size: 'sm' });
          notify(isEn() ? 'Persona avatar updated' : '已更新人格立绘');
        } catch (e) { notify(e.message, 'err'); }
      });
    }));
    root.querySelectorAll('[data-cr-mem-toggle]').forEach(btn => btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.crMemToggle);
      const m = (state.room?.members || [])[idx];
      if (!m) return;
      const key = m.memberId || m.id || String(idx);
      state.expandedMembers[key] = !state.expandedMembers[key];
      const card = btn.closest('.cr-member-card');
      if (card) card.classList.toggle('expanded', !!state.expandedMembers[key]);
      btn.setAttribute('aria-expanded', state.expandedMembers[key] ? 'true' : 'false');
    }));
    root.querySelector('#cr-mode-sel')?.addEventListener('change', (e) => saveRoomPatch({ mode: e.target.value }).catch(err => notify(err.message, 'err')));
    ['blind', 'auto', 'anti', 'follow', 'pass'].forEach(k => {
      const map = { blind: 'blindRound1', auto: 'autoCrossDiscuss', anti: 'antiSycophancy', follow: 'followUpMentions', pass: 'allowPass' };
      root.querySelector('#cr-rule-' + k)?.addEventListener('change', (e) => {
        saveRoomPatch({ rules: { ...(state.room?.rules || {}), [map[k]]: e.target.checked } }).catch(err => notify(err.message, 'err'));
      });
    });
    root.querySelector('#cr-rule-len')?.addEventListener('change', (e) => {
      saveRoomPatch({ rules: { ...(state.room?.rules || {}), replyLength: e.target.value } }).catch(err => notify(err.message, 'err'));
    });
    root.querySelector('#cr-rule-spk')?.addEventListener('change', (e) => {
      saveRoomPatch({ rules: { ...(state.room?.rules || {}), speakersPerRound: Number(e.target.value) } }).catch(err => notify(err.message, 'err'));
    });
    root.querySelector('#cr-rule-pmode')?.addEventListener('change', (e) => {
      saveRoomPatch({ rules: { ...(state.room?.rules || {}), personaMode: e.target.value } }).catch(err => notify(err.message, 'err'));
    });
    root.querySelector('#cr-rule-intimate')?.addEventListener('change', (e) => {
      saveRoomPatch({ rules: { ...(state.room?.rules || {}), intimate: e.target.checked } }).catch(err => notify(err.message, 'err'));
    });
    root.querySelector('#cr-rule-agenda')?.addEventListener('change', (e) => {
      saveRoomPatch({ rules: { ...(state.room?.rules || {}), structuredAgenda: e.target.checked } }).catch(err => notify(err.message, 'err'));
    });
    root.querySelector('#cr-rule-gitdiff')?.addEventListener('change', async (e) => {
      if (!state.room) return;
      const mode = e.target.value;
      try {
        if (window.HaGemiChatBridge?.setRoomGitDiffMode) {
          await window.HaGemiChatBridge.setRoomGitDiffMode(state.room.id, mode);
          state.room.rules = { ...(state.room.rules || {}), gitDiffMode: mode };
        } else {
          await saveRoomPatch({ rules: { ...(state.room?.rules || {}), gitDiffMode: mode } });
        }
      } catch (err) { notify(err.message, 'err'); }
    });
    root.querySelector('#cr-btn-verify-round')?.addEventListener('click', async () => {
      if (!state.room) return;
      state.rulesMenuOpen = false;
      try {
        if (window.HaGemiChatBridge?.triggerVerifyRound) {
          await window.HaGemiChatBridge.triggerVerifyRound(state.room.id);
        } else {
          await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/verify-round', { method: 'POST', body: JSON.stringify({ diffMode: 'unstaged' }) });
        }
        await refreshMessagesQuietly(state.room.id);
      } catch (err) { notify(err.message, 'err'); }
    });
    root.querySelector('#cr-btn-save-profile')?.addEventListener('click', async () => {
      const name = root.querySelector('#cr-u-name')?.value?.trim() || '群主';
      const avatar = root.querySelector('#cr-u-avatar')?.value?.trim() || '😎';
      const avatarUrl = root.querySelector('#cr-u-avatar-url')?.value || '';
      const bio = root.querySelector('#cr-u-bio')?.value?.trim() || '';
      try {
        const res = await api('/api/chatrooms/user-profile', { method: 'PUT', body: JSON.stringify({ name, avatar, avatarUrl, bio }) });
        state.userProfile = res.userProfile;
        notify(isEn() ? 'Identity saved' : `已保存你的身份「${name}」`);
        render();
      } catch (e) { notify(e.message, 'err'); }
    });
    root.querySelectorAll('[data-cr-mention]').forEach(b => b.addEventListener('click', () => {
      const id = b.dataset.crMention;
      const name = b.dataset.crMentionName || id;
      const inputEl = root.querySelector('#cr-input');
      if (id === '__ALL__') {
        if (state.selectedMentions.has('__ALL__')) {
          state.selectedMentions.delete('__ALL__');
        } else {
          state.selectedMentions.clear();
          state.selectedMentions.add('__ALL__');
          if (inputEl && !inputEl.value.includes(`@${name}`)) {
            inputEl.value = `@${name} ` + inputEl.value;
          }
        }
      } else {
        state.selectedMentions.delete('__ALL__');
        if (state.selectedMentions.has(id)) {
          state.selectedMentions.delete(id);
        } else {
          state.selectedMentions.add(id);
          if (inputEl && !inputEl.value.includes(`@${name}`)) {
            inputEl.value = inputEl.value + (inputEl.value && !inputEl.value.endsWith(' ') ? ' ' : '') + `@${name} `;
          }
        }
      }
      root.querySelectorAll('[data-cr-mention]').forEach(ch => {
        ch.classList.toggle('active', state.selectedMentions.has(ch.dataset.crMention));
      });
      if (inputEl) inputEl.focus();
    }));
    root.querySelectorAll('[data-cr-hash-dispatch]').forEach(b => b.addEventListener('click', () => {
      const tag = `#${b.dataset.crHashDispatch} `;
      const inputEl = root.querySelector('#cr-input');
      if (!inputEl) return;
      if (!inputEl.value.includes(tag.trim())) {
        inputEl.value = tag + inputEl.value;
      }
      inputEl.focus();
    }));
    root.querySelectorAll('[data-cr-regen]').forEach(b => b.addEventListener('click', async () => {
      try {
        await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/regenerate', { method: 'POST', body: JSON.stringify({ msgId: b.dataset.crRegen }), timeoutMs: 0 });
        await loadRoomDetail(state.room.id, true);
      } catch (e) { notify(e.message, 'err'); }
    }));
    root.querySelectorAll('[data-cr-trunc]').forEach(b => b.addEventListener('click', async () => {
      try {
        await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/truncate', { method: 'POST', body: JSON.stringify({ msgId: b.dataset.crTrunc }) });
        await loadRoomDetail(state.room.id, true);
      } catch (e) { notify(e.message, 'err'); }
    }));
    root.querySelector('#cr-msg-filter')?.addEventListener('input', (e) => {
      state.msgFilterText = e.target.value || '';
      renderMessagesOnly(false);
    });
    root.querySelector('#cr-msg-fmem')?.addEventListener('change', (e) => {
      state.msgFilterMember = e.target.value || '';
      renderMessagesOnly(false);
    });
    root.querySelector('#cr-btn-bench')?.addEventListener('click', async () => {
      const m = (state.room?.members || []).find(x => x?.modelBinding?.providerId && x?.modelBinding?.model);
      if (!m) return notify(isEn() ? 'No model bound in this room' : '当前房间暂无已绑定模型的成员', 'err');
      try {
        notify(isEn() ? `Benchmarking ${m.modelBinding.model}…` : `正在用 3 道考卷摸底测试 ${m.modelBinding.model}…`);
        const res = await api('/api/chatrooms/eval/benchmark', {
          method: 'POST',
          body: JSON.stringify({ providerId: m.modelBinding.providerId, model: m.modelBinding.model, slot: m.slot || 'redteam' }),
          timeoutMs: 0
        });
        if (res.matrix?.entries) state.evalMatrix = res.matrix.entries;
        notify(isEn() ? 'Benchmark finished & saved to leaderboard' : '摸底考卷完成，已更新评测榜单');
        render();
      } catch (e) { notify(e.message, 'err'); }
    });
    root.querySelector('#cr-btn-smart-seat')?.addEventListener('click', async () => {
      try {
        const res = await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/smart-seat', { method: 'POST', body: '{}', timeoutMs: 0 });
        state.room = res.room;
        if (res.matrix?.entries) state.evalMatrix = res.matrix.entries;
        notify(isEn() ? '5-slot smart seating applied' : '已完成 5 槽位智能排座与异构模型分配');
        render();
      } catch (e) { notify(e.message, 'err'); }
    });
    root.querySelector('#cr-btn-invite-exp')?.addEventListener('click', async () => {
      state.expertPickerOpen = !state.expertPickerOpen;
      if (state.expertPickerOpen && !state.experts.length) {
        try {
          const res = await api('/api/chatrooms/experts?q=');
          state.experts = res.experts || [];
        } catch {}
      }
      render();
    });
    root.querySelector('#cr-btn-exp-search')?.addEventListener('click', async () => {
      const q = root.querySelector('#cr-exp-q')?.value?.trim() || '';
      try {
        const res = await api('/api/chatrooms/experts?q=' + encodeURIComponent(q));
        state.experts = res.experts || [];
        render();
      } catch (e) { notify(e.message, 'err'); }
    });
    root.querySelectorAll('[data-cr-pick-exp]').forEach(b => b.addEventListener('click', async () => {
      const ex = state.experts[Number(b.dataset.crPickExp)];
      if (!ex || !state.room) return;
      const members = [...(state.room.members || [])];
      const mid = 'm_' + Date.now().toString(36);
      const exAv = ex.avatarUrl || (typeof ex.avatar === 'string' && /^(\/|https?:|data:)/.test(ex.avatar) ? ex.avatar : '');
      members.push({
        id: mid,
        memberId: mid,
        displayName: ex.name || ex.title || ex.id,
        expertId: ex.id || null,
        expertSnapshot: { name: ex.name || ex.title || '', domain: ex.division || ex.domain || '', description: ex.description || '' },
        personaId: null,
        avatar: '🎓',
        avatarUrl: exAv,
        color: pickColor(ex.name || mid),
        role: 'member',
        muted: false
      });
      state.expertPickerOpen = false;
      await saveRoomPatch({ members }).catch(e => notify(e.message, 'err'));
      notify(isEn() ? `Summoned HaGemi ${ex.name}` : `已召唤哈基米「${ex.name || ex.id}」进房`);
    }));
    root.querySelector('#cr-btn-add-fact')?.addEventListener('click', async () => {
      const inp = root.querySelector('#cr-mem-fact-inp');
      const text = inp?.value?.trim();
      if (!text || !state.room) return;
      try {
        const res = await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/memory/fact', { method: 'POST', body: JSON.stringify({ text }) });
        state.memory = res.memory;
        notify(isEn() ? 'Memory saved' : '已写入房间长期记忆');
        render();
      } catch (e) { notify(e.message, 'err'); }
    });
    root.querySelector('#cr-btn-fts')?.addEventListener('click', async () => {
      const q = root.querySelector('#cr-fts-inp')?.value?.trim() || '';
      state.memSearchQuery = q;
      try {
        const res = await api('/api/chatrooms/memory/search?q=' + encodeURIComponent(q) + '&roomId=' + encodeURIComponent(state.room?.id || '') + (state.room?.rules?.intimate ? '&includeIntimate=1' : ''));
        state.memSearchResults = res.hits || [];
        render();
      } catch (e) { notify(e.message, 'err'); }
    });
    root.querySelectorAll('[data-cr-del-fact]').forEach(b => b.addEventListener('click', async () => {
      const isHard = b.dataset.crHard === '1';
      if (isHard) {
        const okHard = await confirmDialog(isEn() ? 'This memory has high importance (>=0.7). Confirm delete?' : '该记忆受重要度硬保护（>=0.7），确定要删除吗？', {
          title: isEn() ? 'Delete Protected Memory' : '删除受保护记忆',
          okText: isEn() ? 'Delete' : '删除',
          cancelText: isEn() ? 'Cancel' : '取消',
          danger: true
        });
        if (!okHard) return;
      }
      try {
        const res = await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/memory/fact/' + encodeURIComponent(b.dataset.crDelFact) + (isHard ? '?force=1' : ''), { method: 'DELETE' });
        state.memory = res.memory;
        render();
      } catch (e) { notify(e.message, 'err'); }
    }));
    root.querySelector('#cr-btn-add-note')?.addEventListener('click', async () => {
      const mid = root.querySelector('#cr-mem-note-mid')?.value;
      const text = root.querySelector('#cr-mem-note-inp')?.value?.trim();
      const crossRoom = root.querySelector('#cr-mem-note-cross')?.checked === true;
      if (!mid || !text || !state.room) return;
      try {
        await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/memory/note', {
          method: 'POST',
          body: JSON.stringify({ memberId: mid, text, crossRoom })
        });
        notify(isEn() ? 'Note saved' : (crossRoom ? '已写入角色小本本（同步跨房间）' : '已写入本房间角色小本本'));
        await loadRoomDetail(state.room.id, false);
      } catch (e) { notify(e.message, 'err'); }
    });
    root.querySelectorAll('[data-cr-del-note]').forEach(b => b.addEventListener('click', async () => {
      const [mid, nid] = (b.dataset.crDelNote || '').split('::');
      if (!mid || !nid) return;
      try {
        const res = await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/memory/note/' + encodeURIComponent(mid) + '/' + encodeURIComponent(nid), { method: 'DELETE' });
        state.memory = res.memory;
        render();
      } catch (e) { notify(e.message, 'err'); }
    }));
    root.querySelectorAll('[data-cr-del-gnote]').forEach(b => b.addEventListener('click', async () => {
      const [gk, nid] = (b.dataset.crDelGnote || '').split('::');
      if (!gk || !nid) return;
      try {
        await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/memory/global-note/' + encodeURIComponent(gk) + '/' + encodeURIComponent(nid), { method: 'DELETE' });
        await loadRoomDetail(state.room.id, false);
      } catch (e) { notify(e.message, 'err'); }
    }));
    root.querySelector('#cr-btn-auto-assign')?.addEventListener('click', async () => {
      try {
        const res = await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/auto-assign', { method: 'POST', body: '{}', timeoutMs: 0 });
        state.room = res.room;
        notify(isEn() ? 'Heterogeneous models assigned' : '已完成一键异构模型分配');
        render();
      } catch (e) { notify(e.message, 'err'); }
    });
    root.querySelector('#cr-btn-add-mem')?.addEventListener('click', async () => {
      const members = [...(state.room?.members || [])];
      const n = members.length + 1;
      const p = state.personas[n % state.personas.length];
      members.push({ memberId: 'm_' + Date.now().toString(36), displayName: loc(p?.name) || ('哈基米 ' + n), role: 'member', personaId: p?.id || null, avatar: p?.avatar || '', avatarUrl: p?.avatarUrl || '', color: p?.color || pickColor(p?.id || String(n)), muted: false });
      await saveRoomPatch({ members }).catch(e => notify(e.message, 'err'));
    });
    root.querySelectorAll('[data-cr-mute]').forEach(b => b.addEventListener('click', () => {
      const members = [...(state.room?.members || [])];
      const idx = Number(b.dataset.crMute);
      if (members[idx]) members[idx] = { ...members[idx], muted: !members[idx].muted };
      saveRoomPatch({ members }).catch(e => notify(e.message, 'err'));
    }));
    root.querySelectorAll('[data-cr-rm-mem]').forEach(b => b.addEventListener('click', () => {
      const members = [...(state.room?.members || [])];
      members.splice(Number(b.dataset.crRmMem), 1);
      saveRoomPatch({ members }).catch(e => notify(e.message, 'err'));
    }));
    root.querySelectorAll('[data-cr-mem-persona]').forEach(sel => sel.addEventListener('change', () => {
      const members = [...(state.room?.members || [])];
      const idx = Number(sel.dataset.crMemPersona);
      const pObj = state.personas.find(x => x.id === sel.value);
      if (members[idx]) members[idx] = { ...members[idx], personaId: sel.value || null, avatarUrl: '', avatar: pObj?.avatar || members[idx].avatar || '', color: pObj?.color || members[idx].color };
      saveRoomPatch({ members }).catch(e => notify(e.message, 'err'));
    }));
    root.querySelectorAll('[data-cr-mem-model]').forEach(sel => sel.addEventListener('change', () => {
      const members = [...(state.room?.members || [])];
      const idx = Number(sel.dataset.crMemModel);
      const [providerId, model] = (sel.value || '').split('::');
      if (members[idx]) members[idx] = { ...members[idx], modelBinding: providerId && model ? { providerId, model } : {} };
      saveRoomPatch({ members }).catch(e => notify(e.message, 'err'));
    }));
    root.querySelector('#cr-btn-insert-anchor')?.addEventListener('click', () => {
      const ta = root.querySelector('#cr-p-prompt');
      if (!ta) return;
      if (!ta.value.includes('<!-- anchor-start -->')) {
        ta.value = '<!-- anchor-start -->\n核心性格与口癖摘要（150字内，防长聊掉人设）\n<!-- anchor-end -->\n\n' + ta.value;
        ta.dispatchEvent(new Event('input'));
      }
      ta.focus();
    });
    root.querySelector('#cr-btn-save-persona')?.addEventListener('click', async () => {
      const avatar = root.querySelector('#cr-p-avatar')?.value?.trim() || '🎭';
      const avatarUrl = root.querySelector('#cr-p-avatar-url')?.value || '';
      const name = root.querySelector('#cr-p-name')?.value?.trim();
      const tagline = root.querySelector('#cr-p-tag')?.value?.trim();
      const prompt = root.querySelector('#cr-p-prompt')?.value?.trim();
      const memoryEnabled = root.querySelector('#cr-p-mem')?.checked !== false;
      if (!name || !prompt) return notify(isEn() ? 'Name and prompt required' : '请填写人格名称与行为指令', 'err');
      await api('/api/chatrooms/personas', { method: 'POST', body: JSON.stringify({ avatar, avatarUrl, name: { zh: name, en: name }, tagline: { zh: tagline, en: tagline }, prompt, memoryEnabled }) });
      await loadOverview();
      notify(isEn() ? 'Persona saved' : '自定义人格卡已保存');
    });
    root.querySelector('#cr-btn-load-trash')?.addEventListener('click', async () => {
      try {
        const res = await api('/api/chatrooms/personas/trash');
        state.trashPersonas = res.trash || [];
        render();
      } catch (e) { notify(e.message, 'err'); }
    });
    root.querySelectorAll('[data-cr-restore-trash]').forEach(b => b.addEventListener('click', async () => {
      try {
        const res = await api('/api/chatrooms/personas/restore', { method: 'POST', body: JSON.stringify({ file: b.dataset.crRestoreTrash }) });
        state.personas = res.personas || state.personas;
        state.trashPersonas = res.trash || [];
        notify(isEn() ? 'Persona restored' : '已从回收站恢复人格卡');
        render();
      } catch (e) { notify(e.message, 'err'); }
    }));
    root.querySelectorAll('[data-cr-del-persona]').forEach(b => b.addEventListener('click', async () => {
      await api('/api/chatrooms/personas/' + encodeURIComponent(b.dataset.crDelPersona), { method: 'DELETE' });
      await loadOverview();
    }));
    root.querySelector('#cr-btn-to-cockpit')?.addEventListener('click', () => {
      const latest = state.summaries[state.summaries.length - 1];
      if (!latest) return;
      const txt = `TL;DR: ${latest.tldr || ''}\n${t('actions')}:\n` + (latest.actionItems || []).map(a => '- ' + (typeof a === 'string' ? a : (a.title || a.action || ''))).join('\n');
      if (window.HaGemiChatBridge?.sendSummaryToCockpit) {
        window.HaGemiChatBridge.sendSummaryToCockpit(txt, state.room?.title || '');
      } else {
        const taskInp = document.getElementById('flow-task') || document.getElementById('dispatch-task');
        if (taskInp) taskInp.value = txt;
        if (typeof window.switchPerspective === 'function') window.switchPerspective('cockpit');
        notify(isEn() ? 'Filled into Execution Console' : '已将讨论纪要填入执行控制台');
      }
    });
    root.querySelector('#cr-btn-to-rule')?.addEventListener('click', async () => {
      const latest = state.summaries[state.summaries.length - 1];
      const cand = latest?.ruleCandidates?.[0];
      const text = cand ? (typeof cand === 'string' ? cand : cand.rule) : latest?.tldr;
      if (!text) return;
      try {
        await api('/api/rules', { method: 'POST', body: JSON.stringify({ content: text, scope: 'project', source: 'chatroom:' + state.room?.id }) });
        notify(isEn() ? 'Saved to project rules' : '已沉淀为项目避坑规则');
      } catch (e) { notify(e.message, 'err'); }
    });
    window.HagemiApp?.emit('chatroom:rendered', { root: state.root, room: state.room, messages: state.messages, personas: state.personas, rightTab: state.rightTab, isEn: isEn() });
  }

  function ensureDelegatedListeners() {
    if (!state.root || state.delegatedBound) return;
    state.delegatedBound = true;
    state.root.addEventListener('click', async (e) => {
      const target = e.target;
      if (target.closest('#cr-btn-rules-menu')) {
        state.rulesMenuOpen = !state.rulesMenuOpen;
        if (state.rulesMenuOpen) {
          state.filterMenuOpen = false;
          state.budgetMenuOpen = false; state.snippetMenuOpen = false; state.voteMenuOpen = false;
          state.root.querySelector('#cr-filter-popover')?.classList.remove('open');
          state.root.querySelectorAll('.cr-popover').forEach(p => p.classList.remove('open'));
        }
        const pop = state.root.querySelector('#cr-rules-popover');
        if (pop) pop.classList.toggle('open', state.rulesMenuOpen);
        return;
      }
      if (state.rulesMenuOpen && !target.closest('#cr-rules-popover') && !target.closest('#cr-btn-rules-menu')) {
        state.rulesMenuOpen = false;
        const pop = state.root.querySelector('#cr-rules-popover');
        if (pop) pop.classList.remove('open');
      }
      if (state.filterMenuOpen && !target.closest('#cr-filter-popover') && !target.closest('#cr-btn-filter-menu')) {
        state.filterMenuOpen = false;
        const pop = state.root.querySelector('#cr-filter-popover');
        if (pop) pop.classList.remove('open');
      }
      ['budgetMenuOpen::#cr-budget-popover::#cr-btn-budget', 'snippetMenuOpen::#cr-snippet-popover::#cr-btn-snippet-menu', 'voteMenuOpen::#cr-vote-popover::#cr-btn-vote-menu'].forEach((spec) => {
        const [key, popSel, btnSel] = spec.split('::');
        if (state[key] && !target.closest(popSel) && !target.closest(btnSel)) {
          state[key] = false;
          state.root.querySelector(popSel)?.classList.remove('open');
        }
      });
      const roomItem = target.closest('[data-cr-room]');
      if (roomItem && !target.closest('[data-cr-del]') && !target.closest('[data-cr-pin]')) {
        loadRoomDetail(roomItem.dataset.crRoom, false).catch(err => notify(err.message, 'err'));
        return;
      }
      const pinRoomBtn = target.closest('[data-cr-pin]');
      if (pinRoomBtn) {
        e.stopPropagation();
        const id = pinRoomBtn.dataset.crPin;
        const nextPinned = pinRoomBtn.dataset.crPinned !== '1';
        await api('/api/chatrooms/' + encodeURIComponent(id), { method: 'PATCH', body: JSON.stringify({ pinned: nextPinned }) });
        const res = await api('/api/chatrooms');
        state.rooms = res.rooms || [];
        renderRoomsOnly();
        return;
      }
      const delRoomBtn = target.closest('[data-cr-del]');
      if (delRoomBtn) {
        e.stopPropagation();
        const delRoomId = delRoomBtn.dataset.crDel;
        const okDel = await confirmDialog(t('deleteConfirm'), {
          title: isEn() ? 'Delete Room' : '删除房间',
          okText: isEn() ? 'Delete' : '删除',
          cancelText: isEn() ? 'Cancel' : '取消',
          danger: true
        });
        if (!okDel) return;
        try {
          await api('/api/chatrooms/' + encodeURIComponent(delRoomId), { method: 'DELETE' });
          await loadOverview();
          try {
            const trRes = await api('/api/chatrooms/trash');
            state.trashRooms = trRes.trash || [];
            renderRoomsOnly();
          } catch {}
        } catch (err) {
          notify((isEn() ? 'Delete failed: ' : '删除失败：') + (err?.message || String(err)), 'err');
        }
        return;
      }
      if (target.closest('[data-cr-trash-toggle]')) {
        state.roomTrashOpen = !state.roomTrashOpen;
        if (state.roomTrashOpen) {
          try {
            const r = await api('/api/chatrooms/trash');
            state.trashRooms = r.trash || [];
          } catch {}
        }
        renderRoomsOnly();
        return;
      }
      const restoreTrashBtn = target.closest('[data-cr-trash-restore]');
      if (restoreTrashBtn) {
        e.stopPropagation();
        try {
          const r = await api('/api/chatrooms/trash/restore', {
            method: 'POST',
            body: JSON.stringify({ trashId: restoreTrashBtn.dataset.crTrashRestore })
          });
          state.trashRooms = r.trash || [];
          notify(isEn() ? 'Room restored from trash' : '已从回收站还原房间');
          await loadOverview();
          if (r?.room?.id) await loadRoomDetail(r.room.id, false);
        } catch (err) { notify(err?.message || String(err), 'err'); }
        return;
      }
      const purgeTrashBtn = target.closest('[data-cr-trash-purge]');
      if (purgeTrashBtn) {
        e.stopPropagation();
        const okPurge = await confirmDialog(
          isEn() ? 'Permanently delete this room? This cannot be undone.' : '确定彻底删除该房间？此操作不可恢复。',
          {
            title: isEn() ? 'Delete Permanently' : '彻底删除',
            okText: isEn() ? 'Delete' : '彻底删除',
            cancelText: isEn() ? 'Cancel' : '取消',
            danger: true
          }
        );
        if (!okPurge) return;
        try {
          const r = await api('/api/chatrooms/trash/' + encodeURIComponent(purgeTrashBtn.dataset.crTrashPurge), { method: 'DELETE' });
          state.trashRooms = r.trash || [];
          notify(isEn() ? 'Room permanently deleted' : '已彻底删除房间');
          renderRoomsOnly();
        } catch (err) { notify(err?.message || String(err), 'err'); }
        return;
      }
      if (target.closest('[data-cr-trash-empty]')) {
        e.stopPropagation();
        const okEmpty = await confirmDialog(
          isEn() ? 'Empty room trash permanently?' : '确定清空房间回收站？清空后不可恢复。',
          {
            title: isEn() ? 'Empty Trash' : '清空回收站',
            okText: isEn() ? 'Empty' : '清空',
            cancelText: isEn() ? 'Cancel' : '取消',
            danger: true
          }
        );
        if (!okEmpty) return;
        try {
          await api('/api/chatrooms/trash/empty', { method: 'POST', body: '{}' });
          state.trashRooms = [];
          notify(isEn() ? 'Room trash emptied' : '已清空房间回收站');
          renderRoomsOnly();
        } catch (err) { notify(err?.message || String(err), 'err'); }
        return;
      }
      const replyBtn = target.closest('[data-cr-reply]');
      if (replyBtn) {
        const msg = state.messages.find(m => m.id === replyBtn.dataset.crReply);
        if (msg) {
          state.replyTo = msg;
          const rb = state.root.querySelector('#cr-reply-bar');
          if (rb) rb.innerHTML = `<div class="cr-reply-bar"><span>↩ ${esc(msg.senderName || msg.memberName || '')}: ${esc(String(msg.content || '').slice(0, 60))}</span><button type="button" class="cr-mini-btn" id="cr-btn-clear-reply">✕</button></div>`;
          state.root.querySelector('#cr-input')?.focus();
        }
        return;
      }
      if (target.closest('#cr-btn-clear-reply')) {
        state.replyTo = null;
        const rb = state.root.querySelector('#cr-reply-bar');
        if (rb) rb.innerHTML = '';
        return;
      }
      const copyBtn = target.closest('[data-cr-copy]');
      if (copyBtn) {
        const msg = state.messages.find(m => m.id === copyBtn.dataset.crCopy);
        if (msg?.content) {
          try {
            if (typeof copyWithToast === 'function') { await copyWithToast(msg.content, t('copied')); }
            else { await navigator.clipboard.writeText(msg.content); notify(t('copied')); }
          } catch {}
        }
        return;
      }
      const pinMemBtn = target.closest('[data-cr-pin-mem]');
      if (pinMemBtn && state.room) {
        const msg = state.messages.find(m => m.id === pinMemBtn.dataset.crPinMem);
        if (msg?.content) {
          try {
            const snippet = `[${msg.senderName || msg.memberName || ''}] ${String(msg.content).replace(/\s+/g, ' ').slice(0, 260)}`;
            const res = await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/memory/pin-message', { method: 'POST', body: JSON.stringify({ text: snippet }) });
            state.memory = res.memory;
            notify(t('pinnedMem'));
          } catch (err) { notify(err.message, 'err'); }
        }
        return;
      }
      const boostBtn = target.closest('[data-cr-boost]');
      const skipBtn = target.closest('[data-cr-skip]');
      if ((boostBtn || skipBtn) && state.room) {
        const msgId = boostBtn ? boostBtn.dataset.crBoost : skipBtn.dataset.crSkip;
        const msg = state.messages.find(m => m.id === msgId);
        const want = boostBtn ? 'boost' : 'skip';
        const nextKind = msg?.hostFeedback === want ? '' : want;
        try {
          const ok = window.HaGemiChatBridge?.setMessageFeedback
            ? await window.HaGemiChatBridge.setMessageFeedback(state.room.id, msgId, nextKind)
            : (await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/feedback', { method: 'POST', body: JSON.stringify({ messageId: msgId, kind: nextKind }) }))?.ok;
          if (ok && msg) {
            msg.hostFeedback = nextKind;
            renderMessagesOnly(false);
          }
        } catch (err) { notify(err.message, 'err'); }
        return;
      }
      const regenBtn = target.closest('[data-cr-regen]');
      if (regenBtn && state.room) {
        try {
          await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/regenerate', { method: 'POST', body: JSON.stringify({ msgId: regenBtn.dataset.crRegen }), timeoutMs: 0 });
          await refreshMessagesQuietly(state.room.id);
        } catch (err) { notify(err.message, 'err'); }
        return;
      }
      const truncBtn = target.closest('[data-cr-trunc]');
      if (truncBtn && state.room) {
        try {
          await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/truncate', { method: 'POST', body: JSON.stringify({ msgId: truncBtn.dataset.crTrunc }) });
          await refreshMessagesQuietly(state.room.id);
        } catch (err) { notify(err.message, 'err'); }
        return;
      }
      const forkBtn = target.closest('[data-cr-fork]');
      if (forkBtn && state.room) {
        try {
          const res = await api('/api/chatrooms/' + encodeURIComponent(state.room.id) + '/fork', {
            method: 'POST',
            body: JSON.stringify({ msgId: forkBtn.dataset.crFork, title: `${state.room.title || ''}${t('forkTitleSuffix')}` })
          });
          notify(t('forkedNotify'));
          await loadOverview();
          if (res?.room?.id) await loadRoomDetail(res.room.id, false);
        } catch (err) { notify(err.message, 'err'); }
        return;
      }
      const toRuleBtn = target.closest('[data-cr-to-rule]');
      if (toRuleBtn) {
        const msg = (state.messages || []).find(m => m.id === toRuleBtn.dataset.crToRule);
        if (msg && window.HaGemiChatBridge?.saveMessageToAvoidRules) {
          await window.HaGemiChatBridge.saveMessageToAvoidRules(msg.content, msg.senderName || msg.memberName || msg.memberId || '');
        }
        return;
      }
      const dispatchBtn = target.closest('[data-cr-dispatch-wt]');
      if (dispatchBtn && state.room) {
        const msg = (state.messages || []).find(m => m.id === dispatchBtn.dataset.crDispatchWt);
        if (msg && window.HaGemiChatBridge?.dispatchRoomTask) {
          await window.HaGemiChatBridge.dispatchRoomTask(state.room.id, `按以下圆桌结论落地修改并验证：\n${String(msg.content || '').slice(0, 1800)}`);
          await loadRoomDetail(state.room.id, false);
        }
        return;
      }
      const slashBtn = target.closest('[data-cr-slash-insert]');
      if (slashBtn) {
        const cmd = slashBtn.dataset.crSlashInsert || '';
        const inp = state.root && state.root.querySelector('#cr-input');
        if (inp) {
          if (cmd === '/spec' || cmd === '/verify') {
            inp.value = cmd;
            sendTurn();
          } else {
            inp.value = cmd + (inp.value || '').replace(/^\/[a-z]+\s*/i, '');
            inp.focus();
          }
        }
        return;
      }
      const qRm = target.closest('[data-cr-queue-rm]');
      if (qRm) {
        const idx = Number(qRm.dataset.crQueueRm);
        if (Number.isInteger(idx) && idx >= 0) state.pendingQueue.splice(idx, 1);
        renderQueueBar();
        return;
      }
      if (target.closest('[data-cr-queue-clear]')) {
        state.pendingQueue = [];
        state.queuePaused = false;
        renderQueueBar();
        return;
      }
      if (target.closest('[data-cr-queue-resume]')) {
        state.queuePaused = false;
        if (!state.inFlightTurn && state.pendingQueue.length) {
          const next = state.pendingQueue.shift();
          renderQueueBar();
          sendTurn(next);
        } else {
          renderQueueBar();
        }
        return;
      }
    });
  }

  window.HaGemiChatroom = {
    mount(el) { state.root = el; ensureDelegatedListeners(); loadOverview(); },
    refresh() { if (state.root) loadOverview(); },
    async reloadActive() {
      if (!state.root) return;
      if (state.activeRoomId) await loadRoomDetail(state.activeRoomId, false);
      else await loadOverview();
    },
    setLang(lang) { state.lang = lang === 'en' ? 'en' : 'zh'; if (state.root) render(); },
    getState() { return { room: state.room, messages: state.messages, personas: state.personas, rightTab: state.rightTab, isEn: isEn() }; },
    addPendingAttachment(att) { if (!att) return; state.pendingAttachments.push(att); render(); },
    async abortAll() {
      if (state.room) await abortCurrent();
    }
  };
})();
