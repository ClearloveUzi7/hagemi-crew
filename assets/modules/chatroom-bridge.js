/* assets/modules/chatroom-bridge.js — HaGemi Chatroom bridge: Cockpit dispatch, project rules vault, room budget info */
(function () {
  const isEn = () => (window.HagemiUtil ? window.HagemiUtil.isEn() : document.documentElement.lang === 'en');
  const notify = (m, k) => { if (typeof window.toast === 'function') window.toast(m, k || 'ok'); };

  /** 1. Consensus summary -> Execution Console (cockpit) */
  function sendSummaryToCockpit(summaryText, roomTitle) {
    const en = isEn();
    const text = String(summaryText || '').trim();
    if (!text) return notify(en ? 'No consensus summary to dispatch yet' : '当前没有可派发的共识纪要', 'err');
    const title = roomTitle || (en ? 'Design Review' : '方案评审');
    const taskPrompt = en
      ? `[Consensus Dispatch from HaGemi Roundtable "${title}"]\n${text.slice(0, 1800)}\n\nFollow this consensus: define exact edit boundaries first, apply changes, and run corresponding tests to verify.`
      : `【来自哈基米圆桌「${title}」的共识派单】\n${text.slice(0, 1800)}\n\n请按共识先定精确修改边界，再执行改动并运行对应测试验证。`;
    const taskInp = document.querySelector('#flow-task') || document.querySelector('#dispatch-task');
    if (taskInp) {
      taskInp.value = taskPrompt;
      try { taskInp.dispatchEvent(new Event('input', { bubbles: true })); } catch {}
    }
    if (typeof window.switchPerspective === 'function') window.switchPerspective('cockpit');
    notify(en ? 'Filled roundtable consensus into the Execution Console' : '已将圆桌共识填入执行控制台，可直接派单');
  }

  /** 2. Single message -> project pitfall rules vault (.agy/rules/rules.json via /api/rules) */
  async function saveMessageToAvoidRules(msgContent, senderName) {
    const en = isEn();
    const clean = String(msgContent || '').replace(/\s+/g, ' ').trim().slice(0, 220);
    if (!clean) return;
    const ruleText = en
      ? `[From Roundtable ${senderName || 'Red Team'}] ${clean}`
      : `[来自圆桌 ${senderName || '红队'}] ${clean}`;
    try {
      const r = await fetch('/api/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: ruleText, scope: 'project', source: 'chatroom' })
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok !== false) {
        notify(en ? 'Saved to project rules (.agy/rules/rules.json)' : '已沉淀至项目避坑规则库 (.agy/rules/rules.json)');
      } else {
        notify(j.error || (en ? 'Failed to save rule' : '写入避坑规则失败，请检查后端接口'), 'err');
      }
    } catch (e) {
      notify(String(e?.message || e), 'err');
    }
  }

  /** 3. Room budget single source of truth: rules.roomBudgetTokens (default 0 = unlimited) vs state totals */
  function budgetInfo(room) {
    const capRaw = room?.rules?.roomBudgetTokens;
    const cap = capRaw === undefined || capRaw === null ? 0 : Number(capRaw);
    const used = Number(room?.state?.totalInputTokens || 0) + Number(room?.state?.totalOutputTokens || 0);
    const enabled = Number.isFinite(cap) && cap > 0;
    const pct = enabled ? Math.min(100, Math.round((used / cap) * 100)) : 0;
    const over = enabled && used >= cap;
    const col = over ? 'var(--err)' : pct >= 80 ? 'var(--warn)' : 'var(--ok)';
    return { used, cap: enabled ? cap : 0, rawCap: cap, enabled, pct, over, col };
  }

  /** 4. Host message feedback: boost (👍 dig deeper) / skip (⏭️ collapse) */
  async function setMessageFeedback(roomId, messageId, kind) {
    const r = await fetch(`/api/chatrooms/${encodeURIComponent(roomId)}/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messageId, kind })
    });
    return r.ok;
  }

  /** 5. Mount/unmount room Git Diff evidence mode */
  async function setRoomGitDiffMode(roomId, mode) {
    const en = isEn();
    const r = await fetch(`/api/chatrooms/${encodeURIComponent(roomId)}/git-diff`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode })
    });
    if (r.ok) {
      notify(mode
        ? (en ? `Mounted Git Diff (${mode})` : `已挂载 Git Diff (${mode})`)
        : (en ? 'Unmounted Git Diff' : '已取消 Git Diff 挂载'));
    }
    return r.ok;
  }

  /** 6. Trigger red-team verification round from current workspace Git Diff */
  async function triggerVerifyRound(roomId, testSummary = '') {
    const en = isEn();
    notify(en ? 'Collecting Git Diff and calling red-team verification…' : '正在拉取当前 Git Diff 并召集红队验收…');
    const r = await fetch(`/api/chatrooms/${encodeURIComponent(roomId)}/verify-round`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ testSummary, diffMode: 'unstaged' })
    });
    if (!r.ok) notify(en ? 'Failed to trigger verification round' : '触发验收轮失败', 'err');
    return r.ok;
  }

  /** 7. Direct Worktree dispatch from chatroom message/decision card */
  async function dispatchRoomTask(roomId, task, opts = {}) {
    const en = isEn();
    const clean = String(task || '').trim();
    if (!clean) {
      notify(en ? 'Dispatch task cannot be empty' : '派单任务内容不能为空', 'err');
      return { ok: false };
    }
    notify(en ? 'Dispatching task to Worktree worker…' : '正在将任务直派至 Worktree 外派执行…');
    const r = await fetch(`/api/chatrooms/${encodeURIComponent(roomId)}/dispatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        task: clean,
        mode: opts.mode || 'edit',
        useWorktree: opts.useWorktree !== false,
        profile: opts.profile || 'coder',
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.ok) {
      notify(en ? 'Worktree task completed; receipt posted to room' : 'Worktree 执行完成，回执已回贴进聊天室');
    } else {
      notify(j.error || (en ? 'Worktree dispatch failed' : 'Worktree 直派失败'), 'err');
    }
    return j;
  }

  /** 8. Run chatroom slash command (/grill /spec /ticket /verify /arena /dispatch) */
  async function runSlashCommand(roomId, content) {
    const r = await fetch(`/api/chatrooms/${encodeURIComponent(roomId)}/slash`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: String(content || '').trim() }),
    });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, ok: r.ok && j.ok !== false, data: j };
  }

  /** 9. Invoke Web Brain (Azure Lens) inside chatroom (free research / arena judge) */
  async function lensReply(roomId, prompt = '', opts = {}) {
    const en = isEn();
    const r = await fetch(`/api/chatrooms/${encodeURIComponent(roomId)}/lens-reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: String(prompt || '').trim(), ...(opts || {}) }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.ok) {
      notify(j.completed
        ? (en ? 'Web Brain posted reply to chatroom' : '网页副脑已将结论回贴进聊天室')
        : (j.hint || (en ? 'Web Brain running in background' : '网页副脑后台生成中')));
    } else {
      notify(j.error || (en ? 'Web Brain call failed' : '网页副脑调用失败'), 'err');
    }
    return j;
  }

  window.HaGemiChatBridge = {
    sendSummaryToCockpit,
    saveMessageToAvoidRules,
    budgetInfo,
    setMessageFeedback,
    setRoomGitDiffMode,
    triggerVerifyRound,
    dispatchRoomTask,
    runSlashCommand,
    lensReply,
  };
})();
