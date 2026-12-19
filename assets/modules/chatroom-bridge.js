/* assets/modules/chatroom-bridge.js — HaGemi Chatroom bridge: Cockpit dispatch, project rules vault, room budget meter */
(function () {
  const notify = (m, k) => { if (typeof window.toast === 'function') window.toast(m, k || 'ok'); };
  const isEnNow = () => {
    if (typeof window.CUR_LANG === 'string') return window.CUR_LANG === 'en';
    return document.documentElement.lang === 'en';
  };

  /** 1. Consensus summary -> Execution Console (cockpit) */
  function sendSummaryToCockpit(summaryText, roomTitle) {
    const text = String(summaryText || '').trim();
    if (!text) return notify(isEnNow() ? 'No consensus summary to dispatch yet' : '当前没有可派发的共识纪要', 'err');
    const taskPrompt = `【来自哈基米圆桌「${roomTitle || '方案评审'}」的共识派单】\n${text.slice(0, 1800)}\n\n请按共识先定精确修改边界，再执行改动并运行对应测试验证。`;
    const taskInp = document.querySelector('#flow-task') || document.querySelector('#dispatch-task');
    if (taskInp) {
      taskInp.value = taskPrompt;
      try { taskInp.dispatchEvent(new Event('input', { bubbles: true })); } catch {}
    }
    if (typeof window.switchPerspective === 'function') window.switchPerspective('cockpit');
    notify(isEnNow() ? 'Filled roundtable consensus into the Execution Console' : '已将圆桌共识填入执行控制台，可直接派单');
  }

  /** 2. Single message -> project pitfall rules vault (.agy/rules/rules.json via /api/rules) */
  async function saveMessageToAvoidRules(msgContent, senderName) {
    const clean = String(msgContent || '').replace(/\s+/g, ' ').trim().slice(0, 220);
    if (!clean) return;
    const ruleText = `[来自圆桌 ${senderName || '红队'}] ${clean}`;
    try {
      const r = await fetch('/api/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: ruleText, scope: 'project', source: 'chatroom' })
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok !== false) {
        notify(isEnNow() ? 'Saved to project rules (.agy/rules/rules.json)' : '已沉淀至项目避坑规则库 (.agy/rules/rules.json)');
      } else {
        notify(j.error || (isEnNow() ? 'Failed to save rule' : '写入避坑规则失败，请检查后端接口'), 'err');
      }
    } catch (e) {
      notify(String(e?.message || e), 'err');
    }
  }

  /** 3. Room budget single source of truth: rules.roomBudgetTokens (default 60000) vs state totals */
  function budgetInfo(room) {
    const capRaw = room?.rules?.roomBudgetTokens;
    const cap = capRaw === undefined || capRaw === null ? 60000 : Number(capRaw);
    const used = Number(room?.state?.totalInputTokens || 0) + Number(room?.state?.totalOutputTokens || 0);
    const enabled = Number.isFinite(cap) && cap > 0;
    const pct = enabled ? Math.min(100, Math.round((used / cap) * 100)) : 0;
    const over = enabled && used >= cap;
    const col = over ? 'var(--err)' : pct >= 80 ? 'var(--warn)' : 'var(--ok)';
    return { used, cap: enabled ? cap : 0, rawCap: cap, enabled, pct, over, col };
  }

  function renderBudgetMeter(room) {
    const info = budgetInfo(room);
    if (!info.enabled) return '';
    return `<div class="cr-budget-meter" title="${isEnNow() ? 'Room token budget' : '房间 Token 预算'}: ${info.used.toLocaleString()} / ${info.cap.toLocaleString()}">
      <span style="font-size:10.5px;color:var(--sub)">${info.pct}%</span>
      <span class="cr-budget-track"><span class="cr-budget-fill" style="width:${info.pct}%;background:${info.col}"></span></span>
    </div>`;
  }

  window.HaGemiChatBridge = { sendSummaryToCockpit, saveMessageToAvoidRules, renderBudgetMeter, budgetInfo };
})();
