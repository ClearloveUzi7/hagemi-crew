// lib/cdp.mjs
// Attach to a running Antigravity (Electron) via the Chrome DevTools Protocol and
// inject the auto-approve responder into the page MAIN WORLD. No app.asar changes.
//
// Cross-platform: reads DevToolsActivePort from the Antigravity user-data dir.
// Requires Antigravity launched with --remote-debugging-port=0 (see scripts/install).
//
// Programmatic API:
//   import { readPort, findChatPage, CdpSession, install } from './cdp.mjs';
//   const info = await install(cfg)   // attach + inject + keep config updated
// CLI:
//   node lib/cdp.mjs --probe          // dump projects + pending + inject once, print stats

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { RESPONDER_SOURCE, RESPONDER_VERSION } from './responder.js';
import { TOOLBAR_SOURCE } from './toolbar.mjs';

export function devToolsPortPath() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const base = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return path.join(base, 'Antigravity', 'DevToolsActivePort');
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort');
  }
  return path.join(home, '.config', 'Antigravity', 'DevToolsActivePort');
}

export function readPort() {
  const p = devToolsPortPath();
  if (!fs.existsSync(p)) return null;
  const lines = fs.readFileSync(p, 'utf8').trim().split(/\r?\n/);
  const port = parseInt(lines[0], 10);
  return Number.isFinite(port) ? port : null;
}

function getJson(port, reqPath, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: reqPath }, (res) => {
      let d = '';
      res.on('data', (c) => { d += c; });
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => { req.destroy(); reject(new Error('timeout')); });
  });
}

export async function findChatPage(port) {
  const targets = await getJson(port, '/json/list');
  const list = Array.isArray(targets) ? targets : [];
  return list.find((t) => t.type === 'page' && /^http:\/\/127\.0\.0\.1:\d+\/c\//.test(t.url || '')) || null;
}

export async function findChatPageForConv(port, convId) {
  const id = String(convId || '').trim();
  if (!id) return null;
  const targets = await getJson(port, '/json/list');
  const list = Array.isArray(targets) ? targets : [];
  return list.find((t) => t.type === 'page' && String(t.url || '').includes('/c/' + id)) || null;
}

export class CdpSession {
  constructor(page, opts = {}) {
    this.page = page;
    this.ws = null;
    this.id = 0;
    this.pending = new Map();
    this.closed = true;
    this.connectTimeoutMs = Number(opts.connectTimeoutMs) > 0 ? Number(opts.connectTimeoutMs) : 5000;
    this.sendTimeoutMs = Number(opts.sendTimeoutMs) > 0 ? Number(opts.sendTimeoutMs) : 5000;
  }
  isOpen() {
    return !this.closed && !!this.ws && this.ws.readyState === 1;
  }
  _failPending(err) {
    for (const [, p] of this.pending) {
      try { clearTimeout(p.timer); } catch (e) {}
      try { p.reject(err); } catch (e) {}
    }
    this.pending.clear();
  }
  async connect() {
    const WebSocket = globalThis.WebSocket;
    if (!WebSocket) throw new Error('WebSocket global not available');
    this.closed = false;
    const ws = new WebSocket(this.page.webSocketDebuggerUrl, { maxPayload: 64 * 1024 * 1024 });
    this.ws = ws;
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg && msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        p.resolve(msg);
      }
    });
    ws.addEventListener('close', () => {
      this.closed = true;
      this._failPending(new Error('CDP websocket closed'));
    });
    ws.addEventListener('error', () => {
      this.closed = true;
      this._failPending(new Error('CDP websocket error'));
    });
    await new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch (e) {}
        reject(new Error('CDP connect timeout'));
      }, this.connectTimeoutMs);
      if (timer.unref) timer.unref();
      const onOpen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const onErr = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error('CDP ws error'));
      };
      const onClose = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error('CDP ws closed during connect'));
      };
      ws.addEventListener('open', onOpen, { once: true });
      ws.addEventListener('error', onErr, { once: true });
      ws.addEventListener('close', onClose, { once: true });
    });
    if (this.closed || ws.readyState !== 1) throw new Error('CDP websocket not open');
    await this.send('Runtime.enable', {});
    try { await this.send('Page.enable', {}); } catch (e) {}
    return this;
  }
  send(method, params, timeoutMs) {
    return new Promise((resolve, reject) => {
      if (this.closed || !this.ws || this.ws.readyState !== 1) {
        reject(new Error('CDP websocket not open'));
        return;
      }
      const mid = ++this.id;
      const ms = Number(timeoutMs) > 0 ? Number(timeoutMs) : this.sendTimeoutMs;
      const timer = setTimeout(() => {
        if (this.pending.has(mid)) {
          this.pending.delete(mid);
          reject(new Error(`CDP send timeout: ${method}`));
        }
      }, ms);
      if (timer.unref) timer.unref();
      this.pending.set(mid, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(mid);
        reject(e);
      }
    });
  }
  async evaluate(expression, timeoutMs) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, timeoutMs);
    if (r && r.result && r.result.exceptionDetails) {
      throw new Error('eval exception: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 300));
    }
    return r && r.result && r.result.result ? r.result.result.value : undefined;
  }
  // Install responder now AND on every future document load.
  async installResponder(cfg) {
    const pre = 'window.__agyAcMwConfig = ' + JSON.stringify(cfg) + ';\n';
    try {
      if (this._responderScriptId) {
        try { await this.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this._responderScriptId }); } catch (e) {}
      }
      const added = await this.send('Page.addScriptToEvaluateOnNewDocument', { source: pre + RESPONDER_SOURCE });
      if (added && added.result && added.result.identifier) this._responderScriptId = added.result.identifier;
    } catch (e) {}
    const cfgJson = JSON.stringify(cfg);
    await this.evaluate(pre + 'if(window.__agyAcMw && window.__agyAcMw.setConfig) window.__agyAcMw.setConfig(' + cfgJson + ');\n' + RESPONDER_SOURCE);
    return this.evaluate(STATUS_EXPR);
  }
  async updateConfig(cfg) {
    return this.evaluate('window.__agyAcMwConfig = ' + JSON.stringify(cfg) + '; window.__agyAcMw && window.__agyAcMw.setConfig && window.__agyAcMw.setConfig(' + JSON.stringify(cfg) + '); true');
  }
  // Inject the "↻" toolbar button into the chat composer (model-name agnostic),
  // now and on every future document load. Idempotent (guarded in-page by v flag).
  async installToolbar(cfg) {
    const pre = 'window.__agyAcmToolbarCfg = ' + JSON.stringify(cfg || {}) + ';\n';
    if (!this._toolbarScriptAdded) {
      try {
        const added = await this.send('Page.addScriptToEvaluateOnNewDocument', { source: pre + TOOLBAR_SOURCE });
        if (added && added.result && added.result.identifier) this._toolbarScriptId = added.result.identifier;
        this._toolbarScriptAdded = true;
      } catch (e) {}
    }
    await this.evaluate(pre + TOOLBAR_SOURCE);
    return true;
  }
  async status() { return this.evaluate(STATUS_EXPR); }
  async probe() { return this.evaluate(PROBE_EXPR); }
  async sessions() { return this.evaluate(SESSIONS_EXPR); }
  async insertText(text) {
    const payload = JSON.stringify(String(text || ''));
    const expr = `(() => {
      const text = ${payload};
      const isVis = (n) => {
        if (!n || !n.isConnected) return false;
        for (let x = n; x; x = x.parentElement) {
          if (x.hidden || x.getAttribute('aria-hidden') === 'true') return false;
          const s = window.getComputedStyle(x);
          if (s.display === 'none' || s.visibility === 'hidden') return false;
        }
        return true;
      };
      const panel = document.getElementById('agy-acm-panel');
      const cands = Array.from(document.querySelectorAll('[contenteditable="true"],[role="textbox"],textarea'))
        .filter((el) => isVis(el) && !(panel && panel.contains(el)));
      if (!cands.length) return false;
      cands.sort((a, b) => {
        const ar = a.getBoundingClientRect(), br = b.getBoundingClientRect();
        return (br.bottom - ar.bottom) || (br.width - ar.width);
      });
      const el = cands[0];
      try { el.focus(); } catch {}
      if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
        try {
          const st = el.selectionStart != null ? el.selectionStart : el.value.length;
          const en = el.selectionEnd != null ? el.selectionEnd : el.value.length;
          const next = el.value.slice(0, st) + text + el.value.slice(en);
          const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
          const desc = Object.getOwnPropertyDescriptor(proto, 'value');
          if (desc && desc.set) desc.set.call(el, next); else el.value = next;
          el.selectionStart = el.selectionEnd = st + text.length;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        } catch { return false; }
      }
      try {
        const sel = window.getSelection();
        if (sel && !(sel.rangeCount > 0 && el.contains(sel.anchorNode))) {
          const r = document.createRange();
          r.selectNodeContents(el);
          r.collapse(false);
          sel.removeAllRanges();
          sel.addRange(r);
        }
        if (document.execCommand('insertText', false, text)) return true;
      } catch {}
      try {
        el.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: text, bubbles: true, cancelable: true }));
        if ((el.textContent || '').indexOf(text) >= 0) return true;
      } catch {}
      try {
        el.textContent = (el.textContent || '') + text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      } catch { return false; }
    })()`;
    const r = await this.evaluate(expr);
    return r === true;
  }
  close() {
    this.closed = true;
    const ws = this.ws;
    this.ws = null;
    try { if (ws) ws.close(); } catch (e) {}
    this._failPending(new Error('CDP session closed'));
  }
}

export const STATUS_EXPR = `(()=>{const m=window.__agyAcMw;if(!m)return null;return JSON.stringify({v:m.v,ok:m.ok,stats:m.stats,lastTool:m.lastTool,lastAt:m.lastAt});})()`;

// Read project list (with archived/active counts) + pending permission cards from the renderer store.
// A project is "visible" iff it has >=1 non-archived session (annotation.archived !== true), which is
// exactly what Antigravity's sidebar shows. Archived projects are still returned (visible:false) so the UI
// can explain why the count dropped, but they carry 0 active sessions.
export const PROBE_EXPR = `(()=>{
  const out={ok:false,projects:[],visibleProjects:[],pending:[],totalSessions:0,pendingCount:0,error:null};
  function getRoot(){const el=document.querySelector('#root')||document.body;if(!el)return null;const k=Object.keys(el).find(x=>x.indexOf('__reactFiber$')===0||x.indexOf('__reactContainer$')===0);if(!k)return null;let f=el[k];if(!f)return null;while(f.return)f=f.return;return f;}
  function findStore(){const root=getRoot();if(!root)return null;const st=[root],seen=new Set();while(st.length){const f=st.pop();if(!f||seen.has(f))continue;seen.add(f);const v=f.memoizedProps&&f.memoizedProps.value;if(v&&v.store&&typeof v.store.getState==='function')return v.store;if(f.child)st.push(f.child);if(f.sibling)st.push(f.sibling);}return null;}
  function normName(s){if(typeof s!=='string')return '';var t=s.trim();if(!t)return '';if(t.indexOf('default_api:')===0)t=t.slice(12);return t.toLowerCase();}
  function parseCustomTargets(target){var out=[];if(typeof target!=='string')return out;var t=target.trim();if(!t)return out;var head=t;var lp=t.indexOf('(');if(lp>=0&&t.charAt(t.length-1)===')'){head=t.slice(0,lp);if(/[\\s\\\\/]/.test(head))return out;if(!/^[A-Za-z0-9_.:-]+$/.test(head))return out;}else if(!/^[A-Za-z0-9_.:-]+$/.test(head)){return out;}if(head.indexOf('default_api:')===0){out.push(head);return out;}if(head.indexOf('default_api.')===0){out.push(head.slice(12));return out;}var dot=head.lastIndexOf('.');if(dot>0){out.push(head.slice(0,dot));out.push(head.slice(dot+1));}else{out.push(head);}return out;}
  function toolName(res,step,value){
    var cands=[];function add(x){var n=normName(x);if(n&&cands.indexOf(n)===-1)cands.push(n);}
    var action=res&&typeof res.action==='string'?res.action:'';var target=res&&typeof res.target==='string'?res.target.trim():'';
    if(action==='custom'&&target){if(/^(computer\\.|computer_confirm:|computer\\.control_app:|browser_action:)/.test(target))return '';if(target.indexOf('tool:')===0)add(target.slice(5));else{var parsed=parseCustomTargets(target);for(var p=0;p<parsed.length;p++)add(parsed[p]);}}
    else if(action==='mcp'&&target){if(!/\\/\\*$/.test(target)){add(target);var slash=target.lastIndexOf('/');if(slash>0)add(target.slice(slash+1));}}
    else if(action){add(action);}
    var wf=value&&value.workflowCall;if(wf&&typeof wf.toolName==='string')add(wf.toolName);
    var tc=step&&step.metadata&&step.metadata.toolCall;if(tc&&typeof tc.name==='string')add(tc.name);
    if(step&&step.metadata&&typeof step.metadata.toolName==='string')add(step.metadata.toolName);
    for(var i=0;i<cands.length;i++){if(cands[i]==='ask_permission'||cands[i]==='ask_custom_permission')return '';}
    return cands.join(',');
  }
  function dec(u){try{return decodeURIComponent(String(u));}catch(e){return String(u);}}
  function folder(sum){try{const ws=sum.workspaces||(sum.summary&&sum.summary.workspaces)||[];for(const w of ws){if(w&&w.workspaceFolderAbsoluteUri)return w.workspaceFolderAbsoluteUri;}}catch(e){}return '';}
  try{
    const store=findStore();if(!store){out.error='no store';return JSON.stringify(out);}
    const st=store.getState();out.ok=true;
    const sums=(st.trajectorySummaries||{}).summaries||{};
    const keys=Array.isArray(sums)?sums.map((_,i)=>i):Object.keys(sums);
    out.totalSessions=keys.length;
    const byFolder={};
    for(const key of keys){const s=sums[key];if(!s)continue;const f=dec(folder(s));const arch=!!(s.annotations&&s.annotations.archived);
      const rec=byFolder[f]||(byFolder[f]={total:0,active:0,archived:0});rec.total++;if(arch)rec.archived++;else rec.active++;
      const w2=s.waitingSteps||(s.summary&&s.summary.waitingSteps)||[];for(const w of w2){const ri=w&&w.step&&w.step.requestedInteraction&&w.step.requestedInteraction.interaction;if(!ri||ri.case!=='permission')continue;const res=ri.value&&ri.value.resource;const name=toolName(res,w.step,ri.value);if(name)out.pending.push({cid:String(key).slice(0,8),tool:name,folder:folder(s),projectId:(s.trajectoryMetadata&&s.trajectoryMetadata.projectId)||s.projectId||''});}
    }
    out.pendingCount=out.pending.length;
    const sp=(st.sidebarProjects&&st.sidebarProjects.projects)||[];const arr=Array.isArray(sp)?sp:Object.values(sp);
    for(const p of arr){if(!p)continue;const fu=(p.folderUris||[]).filter(Boolean);if(!fu.length)continue;const c=byFolder[dec(fu[0])]||{total:0,active:0,archived:0};const rec={id:p.id,name:p.name,folderUris:fu,total:c.total,active:c.active,archived:c.archived,visible:c.active>0};out.projects.push(rec);if(rec.visible)out.visibleProjects.push(rec);}
    out.projects.sort((a,b)=>b.active-a.active);out.visibleProjects.sort((a,b)=>b.active-a.active);
  }catch(e){out.error=String(e&&e.stack||e);}
  return JSON.stringify(out);
})()`;

// Heavy: full list of ACTIVE (non-archived) sessions with title/project/recency.
// Used on-demand by /api/sessions (server caches it); never on the 2s supervisor loop.
export const SESSIONS_EXPR = `(()=>{
  function getRoot(){const el=document.querySelector('#root')||document.body;if(!el)return null;const k=Object.keys(el).find(x=>x.indexOf('__reactFiber$')===0||x.indexOf('__reactContainer$')===0);if(!k)return null;let f=el[k];if(!f)return null;while(f.return)f=f.return;return f;}
  function findStore(){const root=getRoot();if(!root)return null;const st=[root],seen=new Set();while(st.length){const f=st.pop();if(!f||seen.has(f))continue;seen.add(f);const v=f.memoizedProps&&f.memoizedProps.value;if(v&&v.store&&typeof v.store.getState==='function')return v.store;if(f.child)st.push(f.child);if(f.sibling)st.push(f.sibling);}return null;}
  function dec(u){try{return decodeURIComponent(String(u));}catch(e){return String(u);}}
  function folder(sum){try{const ws=sum.workspaces||(sum.summary&&sum.summary.workspaces)||[];for(const w of ws){if(w&&w.workspaceFolderAbsoluteUri)return w.workspaceFolderAbsoluteUri;}}catch(e){}return '';}
  try{
    const store=findStore();if(!store)return JSON.stringify({ok:false,error:'no store',sessions:[]});
    const st=store.getState();
    const sums=(st.trajectorySummaries||{}).summaries||{};
    const keys=Array.isArray(sums)?sums.map((_,i)=>i):Object.keys(sums);
    const sp=(st.sidebarProjects&&st.sidebarProjects.projects)||[];const arr=Array.isArray(sp)?sp:Object.values(sp);
    const projByFolder={};
    for(const p of arr){const fu=(p.folderUris||[]).filter(Boolean);if(fu.length)projByFolder[dec(fu[0]).replace(/\\/+$/,'').toLowerCase()]={id:p.id,name:p.name};}
    const out=[];
    for(const key of keys){const s=sums[key];if(!s)continue;if(s.annotations&&s.annotations.archived)continue;
      const f=dec(folder(s));const pid=(s.trajectoryMetadata&&s.trajectoryMetadata.projectId)||s.projectId||'';const pinfo=projByFolder[f.replace(/\\/+$/,'').toLowerCase()]||{id:pid,name:''};
      const title=(s.annotations&&s.annotations.title)||s.summary||'';
      const mod=(s.lastModifiedTime&&Number(s.lastModifiedTime.seconds))||0;
      out.push({id:key,title:title,projectId:pinfo.id||pid,projectName:pinfo.name||'',folder:f,lastModified:mod,w:(s.waitingSteps||[]).length});
    }
    out.sort((a,b)=>b.lastModified-a.lastModified);
    return JSON.stringify({ok:true,total:out.length,sessions:out});
  }catch(e){return JSON.stringify({ok:false,error:String(e&&e.stack||e),sessions:[]});}
})()`;

// High-level: attach + inject, keep config in sync via a watcher callback.
export async function install(cfg, { keepAlive = false } = {}) {
  const port = readPort();
  if (!port) {
    const e = new Error('DevToolsActivePort not found — Antigravity not running with --remote-debugging-port=0');
    e.code = 'NO_PORT';
    throw e;
  }
  const page = await findChatPage(port);
  if (!page) {
    const e = new Error('no chat page target found on port ' + port);
    e.code = 'NO_PAGE';
    throw e;
  }
  const sess = await new CdpSession(page).connect();
  const status = await sess.installResponder(cfg);
  return { port, session: sess, status };
}

// CLI --probe
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))) {
  const args = process.argv.slice(2);
  if (args.includes('--probe')) {
    (async () => {
      const port = readPort();
      console.log('DevToolsActivePort:', devToolsPortPath());
      console.log('CDP port:', port);
      if (!port) process.exit(1);
      const page = await findChatPage(port);
      console.log('chat page:', page ? page.url.slice(0, 80) : '(none)');
      if (!page) process.exit(1);
      const sess = await new CdpSession(page).connect();
      const probe = await sess.probe();
      const data = JSON.parse(probe || '{}');
      console.log('store ok:', data.ok, '| total sessions:', data.totalSessions);
      console.log('visible projects:', (data.visibleProjects || data.realProjects || []).map((p) => p.name + ' [active=' + p.active + ' arch=' + p.archived + ']').join('; ') || '(none)');
      console.log('pending cards:', (data.pending || []).length, JSON.stringify(data.pending || []));
      // inject once with a demo config (all mode, the 6 tools)
      const cfg = { enabled: true, mode: 'all', projects: [], tools: ['manage_task', 'search_web', 'update_focus', 'update_steps', 'invoke_subagent', 'send_message'] };
      const st = await sess.installResponder(cfg);
      console.log('responder after inject:', st);
      await new Promise((r) => setTimeout(r, 2500));
      console.log('responder after 2.5s:', await sess.status());
      console.log('pending after:', JSON.parse((await sess.probe()) || '{}').pending);
      sess.close();
    })().catch((e) => { console.error('PROBE ERROR:', e && e.message || e); process.exit(1); });
  }
}
