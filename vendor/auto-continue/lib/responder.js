// lib/responder.js
// Main-world auto-approve responder for Antigravity permission cards.
// Injected into the page MAIN WORLD by lib/cdp.mjs (no app.asar surgery).
// Reads its config from window.__agyAcMwConfig (set by the sidecar via CDP).
// For each conversation in the global Redux store, finds pending permission
// interactions and, for whitelisted built-in tools (and, in "selected" mode,
// only for allowed project folders / project ids / sessions), calls the app's own
// AgentService.handleCascadeUserInteraction(allow=true, scope=ONCE) — the same
// call the "Allow" button makes. Fail-closed: never touches non-whitelisted tools.
//
// Exposes: window.__agyAcMw = { v, ok, stats, setConfig(cfg), lastTool }
// Config shape: { enabled:bool, tools:string[]|string, mode:'all'|'selected', projects:string[], sessions:string[] }

function agyAcMwMain() {
  if (window.__agyAcMw && window.__agyAcMw.v === 'mw v4') return;
  // 危险工具硬黑名单（fail-closed）：即使配置里被塞进白名单，也绝不自动放行。
  var MW_DENY = { command:1, unsandboxed:1, escalate_admin:1, run_command:1, run_workflow:1, run_checks:1, run_in_terminal:1, terminal:1, bash:1, shell:1, powershell:1, pwsh:1, cmd:1, exec:1, execute:1, execute_command:1, spawn:1, process:1, write_file:1, write_to_file:1, edit_file:1, replace_file_content:1, multi_replace_file_content:1, apply_patch:1, apply_edits:1, delete_file:1, remove_file:1, create_file:1, move_file:1, rename_file:1, write:1, git:1, git_commit:1, git_push:1, hook:1, hooks:1, credential:1, credentials:1, secret:1, secrets:1, password:1, token:1, api_key:1, apikey:1, private_key:1 };
  // 词根子串黑名单（fail-closed）：工具名以 fs_ / os_ / process 等词根开头，或以魔法/文件系统改写类词根结尾，同样一律拦截，防止前缀/子串变体绕过。
  var MW_DENY_RE = /^(run_|write_|edit_|replace_|multi_replace_|apply_|delete_|remove_|create_|move_|rename_|git|bash|shell|powershell|pwsh|terminal|exec|credential|secret|password|token|hook|fs_|fs\.|os_|os\.|process|child_process|node:|spawn|execfile|fork|eval|require|import|system|registry|reg_|regedit|chmod|chown|mkfs|format|shutdown|reboot|kill|wmic|netsh|schtasks|crontab|sudo|su_|writefile|editfile|deletefile|removefile|runcommand|oscommand|execcommand|command$|unsandboxed|escalate_admin)/i;
  var MW = {
    v: 'mw v4',
    ok: false,
    stats: { approved: 0, scans: 0, errors: 0 },
    lastTool: '',
    lastAt: 0,
  };

  function decodeUri(u) { try { return decodeURIComponent(String(u)); } catch (e) { return String(u); } }

  function normName(s) {
    if (typeof s !== 'string') return '';
    var t = s.trim();
    if (!t) return '';
    if (t.indexOf('default_api:') === 0) t = t.slice(12);
    return t.toLowerCase();
  }

  function parseCustomTargets(target) {
    var out = [];
    if (typeof target !== 'string') return out;
    var t = target.trim();
    if (!t) return out;
    var head = t;
    var lp = t.indexOf('(');
    if (lp >= 0 && t.charAt(t.length - 1) === ')') {
      head = t.slice(0, lp);
      if (/[\s\\/]/.test(head)) return out;
      if (!/^[A-Za-z0-9_.:-]+$/.test(head)) return out;
    } else if (!/^[A-Za-z0-9_.:-]+$/.test(head)) {
      return out;
    }
    if (head.indexOf('default_api:') === 0) { out.push(head); return out; }
    if (head.indexOf('default_api.') === 0) { out.push(head.slice(12)); return out; }
    var dot = head.lastIndexOf('.');
    if (dot > 0) {
      out.push(head.slice(0, dot));
      out.push(head.slice(dot + 1));
    } else {
      out.push(head);
    }
    return out;
  }

  function readCfg() {
    var c = window.__agyAcMwConfig;
    if (!c) return { enabled: false, tools: [], mode: 'all', projects: [], sessions: [] };
    var tools = c.tools || [];
    if (typeof tools === 'string') tools = tools.split(/[\n,]+/);
    tools = tools.map(function (s) { return normName(String(s)); }).filter(Boolean);
    var projects = c.projects || [];
    if (typeof projects === 'string') projects = projects.split(/[\n,]+/).filter(Boolean);
    var sessions = c.sessions || [];
    if (typeof sessions === 'string') sessions = sessions.split(/[\n,]+/).filter(Boolean);
    projects = projects.map(function (s) { return String(s).trim(); }).filter(Boolean);
    sessions = sessions.map(function (s) { return String(s).trim(); }).filter(Boolean);
    return { enabled: !!c.enabled, tools: tools, mode: c.mode === 'selected' ? 'selected' : 'all', projects: projects, sessions: sessions };
  }

  function findRoot() {
    var el = document.querySelector('#root') || document.body;
    if (!el) return null;
    var k = Object.keys(el).find(function (x) { return x.indexOf('__reactFiber$') === 0 || x.indexOf('__reactContainer$') === 0; });
    if (!k) return null;
    var f = el[k];
    if (!f) return null;
    while (f.return) f = f.return;
    return f;
  }

  var store = null, svc = null;
  function locate() {
    var root = findRoot();
    if (!root) { MW.ok = false; return false; }
    if (store && (typeof store.getState !== 'function')) store = null;
    if (svc && (typeof svc.handleCascadeUserInteraction !== 'function')) svc = null;
    var st = [root], seen = new Set();
    while (st.length) {
      var f = st.pop();
      if (!f || seen.has(f)) continue;
      seen.add(f);
      var v = f.memoizedProps && f.memoizedProps.value;
      if (v && v.store && typeof v.store.getState === 'function' && !store) store = v.store;
      if (v && typeof v.getState === 'function' && typeof v.dispatch === 'function' && typeof v.subscribe === 'function' && !store) store = v;
      if (v && typeof v.handleCascadeUserInteraction === 'function' && !svc) svc = v;
      if (f.child) st.push(f.child);
      if (f.sibling) st.push(f.sibling);
    }
    MW.ok = !!(store && svc);
    return MW.ok;
  }

  // 解析权限卡对应的真实工具名候选列表（fail-closed：任一候选命中黑名单即跳过；
  // 任一候选命中白名单才放行）。兼容 Antigravity 当前版本：
  // - resource.action === 'custom'：target 可能是 tool:xxx / xxx(...) / default_api:xxx(...)
  // - resource.action === 'mcp'：target 可能是 serverName/toolName 或 serverName/*
  // - workflowCall.toolName / step.metadata.toolCall.name（可能带 default_api: 前缀）
  function resolveTool(res, step, value) {
    var out = { skip: false, candidates: [] };
    function add(x) {
      var n = normName(x);
      if (n && out.candidates.indexOf(n) === -1) out.candidates.push(n);
    }
    var action = res && typeof res.action === 'string' ? res.action : '';
    var target = res && typeof res.target === 'string' ? res.target.trim() : '';
    if (action === 'custom' && target) {
      if (/^(computer\.|computer_confirm:|computer\.control_app:|browser_action:)/.test(target)) {
        out.skip = true;
        return out;
      }
      if (target.indexOf('tool:') === 0) {
        add(target.slice(5));
      } else {
        var parsed = parseCustomTargets(target);
        for (var p = 0; p < parsed.length; p++) add(parsed[p]);
      }
    } else if (action === 'mcp' && target) {
      if (!/\/\*$/.test(target)) {
        add(target);
        var slash = target.lastIndexOf('/');
        if (slash > 0) add(target.slice(slash + 1));
      }
    } else if (action) {
      add(action);
    }
    var wf = value && value.workflowCall;
    if (wf && typeof wf.toolName === 'string') add(wf.toolName);
    var tc = step && step.metadata && step.metadata.toolCall;
    if (tc && typeof tc.name === 'string') add(tc.name);
    if (step && step.metadata && typeof step.metadata.toolName === 'string') add(step.metadata.toolName);
    for (var i = 0; i < out.candidates.length; i++) {
      if (out.candidates[i] === 'ask_permission' || out.candidates[i] === 'ask_custom_permission') {
        out.skip = true;
        return out;
      }
    }
    return out;
  }

  function sessionFolders(sum) {
    var out = [];
    try {
      var ws = sum.workspaces || (sum.summary && sum.summary.workspaces) || [];
      for (var i = 0; i < ws.length; i++) {
        var u = ws[i] && ws[i].workspaceFolderAbsoluteUri;
        if (u) out.push(String(u));
      }
    } catch (e) {}
    return out;
  }

  function normFolder(u) {
    var s = decodeUri(u || '').trim().replace(/\\/g, '/');
    s = s.replace(/^file:\/\/\//i, '');
    s = s.replace(/\/+$/g, '');
    return s.toLowerCase();
  }

  // 是否允许自动放行本会话：all 模式直接放行；selected 模式下，会话 id 命中 autoConfirmSessions，
  // 或会话所属项目（projectId / 文件夹 URI）命中 autoConfirmProjects，任一即放行。
  function allowed(sum, cid, c) {
    if (c.mode === 'all') return true;
    if (c.sessions && c.sessions.length) {
      for (var s = 0; s < c.sessions.length; s++) {
        if (String(c.sessions[s]) === String(cid)) return true;
      }
    }
    if (!c.projects || !c.projects.length) return false;
    var pid = '';
    try {
      pid = String((sum.trajectoryMetadata && sum.trajectoryMetadata.projectId) || sum.projectId || '').trim();
    } catch (e) {}
    var folders = sessionFolders(sum).map(normFolder).filter(Boolean);
    for (var i = 0; i < c.projects.length; i++) {
      var raw = String(c.projects[i] || '').trim();
      if (!raw) continue;
      if (pid && raw.toLowerCase() === pid.toLowerCase()) return true;
      var nf = normFolder(raw);
      if (nf && folders.length) {
        for (var j = 0; j < folders.length; j++) {
          if (folders[j] === nf) return true;
        }
      }
    }
    return false;
  }

  var done = {};
  function rescan() {
    var c = readCfg();
    if (!c.enabled || !c.tools.length) return;
    if (!store || !svc || typeof store.getState !== 'function' || typeof svc.handleCascadeUserInteraction !== 'function') {
      store = null;
      svc = null;
      if (!locate()) return;
    }
    var sums;
    try { sums = (store.getState().trajectorySummaries || {}).summaries || {}; } catch (e) {
      MW.stats.errors++;
      store = null; svc = null; MW.ok = false;
      return;
    }
    MW.stats.scans++;
    for (var cid in sums) {
      var sum = sums[cid];
      if (!sum) continue;
      var w2 = sum.waitingSteps || (sum.summary && sum.summary.waitingSteps) || [];
      if (!w2.length) continue;
      var allowThis = allowed(sum, cid, c);
      for (var i = 0; i < w2.length; i++) {
        var w = w2[i];
        var ri = w && w.step && w.step.requestedInteraction && w.step.requestedInteraction.interaction;
        if (!ri || ri.case !== 'permission') continue;
        var res = ri.value && ri.value.resource;
        var info = resolveTool(res, w.step, ri.value);
        if (info.skip || !info.candidates.length) continue;
        var denied = false, matched = '';
        for (var k = 0; k < info.candidates.length; k++) {
          var cand = info.candidates[k];
          if (MW_DENY[cand] || MW_DENY_RE.test(cand)) { denied = true; break; }
          if (!matched && c.tools.indexOf(cand) !== -1) matched = cand;
        }
        if (denied || !matched) continue;
        if (!allowThis) continue;
        var wf = ri.value && ri.value.workflowCall;
        var ci = wf && wf.callIndex != null ? wf.callIndex : '';
        var key = cid + '|' + (sum.trajectoryId || '') + '|' + w.stepIndex + '|' + ci + '|' + matched;
        if (done[key]) continue;
        try {
          done[key] = 1;
          var ret = svc.handleCascadeUserInteraction(cid, {
            trajectoryId: sum.trajectoryId,
            stepIndex: w.stepIndex,
            interaction: { case: 'permission', value: { allow: true, scope: 1 } },
          });
          if (ret && typeof ret.catch === 'function') {
            ret.catch(function () { delete done[key]; MW.stats.errors++; });
          }
          MW.stats.approved++;
          MW.lastTool = matched;
          MW.lastAt = Date.now();
          try { console.log('[agy-mw] approved ' + matched + ' ' + String(cid).slice(0, 8)); } catch (e) {}
        } catch (e) { delete done[key]; MW.stats.errors++; }
      }
    }
  }

  MW.setConfig = function (cfg) {
    try { window.__agyAcMwConfig = cfg; } catch (e) {}
    try { setTimeout(rescan, 50); } catch (e) {}
  };
  window.__agyAcMw = MW;
  try { locate(); } catch (e) {}
  setInterval(rescan, 1200);
  setTimeout(rescan, 1200);
  try { console.log('[agy-mw] installed mw v4 (cdp, robust toolName + projectId/folder/session gating)'); } catch (e) {}
}

export const RESPONDER_SOURCE = '(' + agyAcMwMain.toString() + ')();';
export const RESPONDER_VERSION = 'mw v4';
