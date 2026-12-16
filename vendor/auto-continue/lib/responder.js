// lib/responder.js
// Main-world auto-approve responder for Antigravity permission cards.
// Injected into the page MAIN WORLD by lib/cdp.mjs (no app.asar surgery).
// Reads its config from window.__agyAcMwConfig (set by the sidecar via CDP).
// For each conversation in the global Redux store, finds pending permission
// interactions and, for whitelisted built-in tools (and, in "selected" mode,
// only for allowed project folders), calls the app's own
// AgentService.handleCascadeUserInteraction(allow=true, scope=ONCE) — the same
// call the "Allow" button makes. Fail-closed: never touches non-whitelisted tools.
//
// Exposes: window.__agyAcMw = { v, ok, stats, setConfig(cfg), lastTool }
// Config shape: { enabled:bool, tools:string[]|string, mode:'all'|'selected', projects:string[], sessions:string[] }

function agyAcMwMain() {
  if (window.__agyAcMw && window.__agyAcMw.v === 'mw v3') return;
  // 危险工具硬黑名单（fail-closed）：即使配置里被塞进白名单，也绝不自动放行。
  var MW_DENY = { run_command:1, run_workflow:1, run_checks:1, run_in_terminal:1, terminal:1, bash:1, shell:1, powershell:1, pwsh:1, cmd:1, exec:1, execute:1, execute_command:1, spawn:1, process:1, write_file:1, write_to_file:1, edit_file:1, replace_file_content:1, multi_replace_file_content:1, apply_patch:1, apply_edits:1, delete_file:1, remove_file:1, create_file:1, move_file:1, rename_file:1, write:1, git:1, git_commit:1, git_push:1, hook:1, hooks:1, credential:1, credentials:1, secret:1, secrets:1, password:1, token:1, api_key:1, apikey:1, private_key:1 };
  // 词根子串黑名单（fail-closed）：工具名以 fs_ / os_ / process 等词根开头，或以魔法/文件系统改写类词根结尾，同样一律拦截，防止前缀/子串变体绕过。
  var MW_DENY_RE = /^(run_|write_|edit_|replace_|multi_replace_|apply_|delete_|remove_|create_|move_|rename_|git|bash|shell|powershell|pwsh|terminal|exec|credential|secret|password|token|hook|fs_|fs\.|os_|os\.|process|child_process|node:|spawn|execfile|fork|eval|require|import|system|registry|reg_|regedit|chmod|chown|mkfs|format|shutdown|reboot|kill|wmic|netsh|schtasks|crontab|sudo|su_|writefile|editfile|deletefile|removefile|runcommand|oscommand|execcommand)/i;
  var MW = {
    v: 'mw v3',
    ok: false,
    stats: { approved: 0, scans: 0, errors: 0 },
    lastTool: '',
    lastAt: 0,
  };

  function decodeUri(u) { try { return decodeURIComponent(String(u)); } catch (e) { return String(u); } }

  function readCfg() {
    var c = window.__agyAcMwConfig;
    if (!c) return { enabled: false, tools: [], mode: 'all', projects: [] };
    var tools = c.tools || [];
    if (typeof tools === 'string') tools = tools.split(/[\n,]+/);
    tools = tools.map(function (s) { return String(s).trim().toLowerCase(); }).filter(Boolean);
    var projects = c.projects || [];
    if (typeof projects === 'string') projects = projects.split(/[\n,]+/).filter(Boolean);
    var sessions = c.sessions || [];
    if (typeof sessions === 'string') sessions = sessions.split(/[\n,]+/).filter(Boolean);
    sessions = sessions.map(function (s) { return String(s); });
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
    if (!root) return false;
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

  function toolName(res) {
    if (!res) return null;
    if (res.action === 'custom' && typeof res.target === 'string' && res.target.indexOf('tool:') === 0) return res.target.slice(5);
    if (res.action === 'mcp' && typeof res.target === 'string' && res.target) return res.target;
    return null;
  }

  function sessionFolder(sum) {
    try {
      var ws = sum.workspaces || (sum.summary && sum.summary.workspaces) || [];
      for (var i = 0; i < ws.length; i++) { var u = ws[i] && ws[i].workspaceFolderAbsoluteUri; if (u) return u; }
    } catch (e) {}
    return '';
  }

  // 是否允许自动放行本会话：all 模式直接放行；selected 模式下，会话 id 命中 autoConfirmSessions，
  // 或会话所属项目文件夹命中 autoConfirmProjects，任一即放行（会话级比项目级更精细，可叠加）。
  function allowed(sum, cid, c) {
    if (c.mode === 'all') return true;
    if (c.sessions && c.sessions.length) {
      for (var s = 0; s < c.sessions.length; s++) { if (String(c.sessions[s]) === String(cid)) return true; }
    }
    if (!c.projects || !c.projects.length) return false;
    var f = decodeUri(sessionFolder(sum));
    if (!f) return false;
    for (var i = 0; i < c.projects.length; i++) { if (decodeUri(c.projects[i]) === f) return true; }
    return false;
  }

  var done = {};
  function rescan() {
    var c = readCfg();
    if (!c.enabled || !c.tools.length) return;
    if (!store || !svc) { if (!locate()) return; }
    var sums;
    try { sums = (store.getState().trajectorySummaries || {}).summaries || {}; } catch (e) { MW.stats.errors++; return; }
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
        var name = toolName(res);
        if (!name) continue;
        var lname = String(name).toLowerCase();
        if (MW_DENY[lname] || MW_DENY_RE.test(lname)) continue; // 硬黑名单：危险工具直接跳过
        if (c.tools.indexOf(lname) === -1) continue;
        if (!allowThis) continue;
        var key = cid + '|' + (sum.trajectoryId || '') + '|' + w.stepIndex + '|' + name;
        if (done[key]) continue;
        try {
          svc.handleCascadeUserInteraction(cid, {
            trajectoryId: sum.trajectoryId,
            stepIndex: w.stepIndex,
            interaction: { case: 'permission', value: { allow: true, scope: 1 } },
          });
          done[key] = 1;
          MW.stats.approved++;
          MW.lastTool = name;
          MW.lastAt = Date.now();
          try { console.log('[agy-mw] approved ' + name + ' ' + String(cid).slice(0, 8)); } catch (e) {}
        } catch (e) { MW.stats.errors++; }
      }
    }
  }

  MW.setConfig = function (cfg) { try { window.__agyAcMwConfig = cfg; } catch (e) {} };
  window.__agyAcMw = MW;
  setInterval(rescan, 1200);
  setTimeout(rescan, 1200);
  try { console.log('[agy-mw] installed mw v3 (cdp, project+session gating)'); } catch (e) {}
}

export const RESPONDER_SOURCE = '(' + agyAcMwMain.toString() + ')();';
export const RESPONDER_VERSION = 'mw v3';
