// lib/toolbar.mjs
// Runtime toolbar-button injector for Auto Continue (方案 A).
// Injected into the page MAIN WORLD by lib/cdp.mjs via CDP — no app.asar changes.
//
// It places a "↻" button next to the Antigravity MODEL PICKER inside the chat
// composer, and clicking it opens the Auto Continue dashboard in a floating
// overlay (iframe). The model picker is located primarily by its aria-label
// ("Select model, current: …"), so it is DECOUPLED from the model name — custom
// models mounted via 苍蓝星轨 (e.g. codearts-plugin/openpangu-*) work too.
//
// Config comes from window.__agyAcmToolbarCfg = { urls: string[], title?: string }.

function agyAcmToolbarMain() {
  if (window.__agyAcmToolbar && window.__agyAcmToolbar.v === 'v1') return;

  var CFG = window.__agyAcmToolbarCfg || {};
  var URLS = Array.isArray(CFG.urls) && CFG.urls.length
    ? CFG.urls.slice()
    : ['http://127.0.0.1:18797/', 'http://127.0.0.1:18796/'];
  var TITLE = CFG.title || 'AGY-Auto-Continue 控制台';
  var BTN_ID = 'auto-continue';
  var PANEL_ID = 'agy-acm-panel';

  window.__agyAcmToolbar = { v: 'v1' };

  function isVisible(node) {
    if (!node || !node.isConnected) return false;
    for (var n = node; n; n = n.parentElement) {
      if (n.hidden || n.getAttribute('aria-hidden') === 'true') return false;
      var s = window.getComputedStyle(n);
      if (s.display === 'none' || s.visibility === 'hidden') return false;
    }
    return true;
  }

  var MODEL_RE = /\b(medium|high|low|auto|fast|minimal|max|thinking|none|quick|xhigh)\b\s*$/i;
  var NAME_RE = /^\s*(glim|gemini|claude|gpt|o[134]\b|deepseek|qwen|kimi|glm|grok|mistral|llama|moonshot)/i;

  // Locate the model picker button in the composer.
  function findModelTrigger() {
    var skip = '[role="menu"],[role="listbox"],[role="dialog"],#' + PANEL_ID;
    var btns = Array.prototype.slice.call(document.querySelectorAll('button'));
    var i, b, al, t, p;
    // Priority 1: aria-label like "Select model, current: ..." (model-name agnostic)
    for (i = 0; i < btns.length; i++) {
      b = btns[i];
      if (b.closest(skip) || b.hasAttribute('data-agy-ext-btn')) continue;
      al = (b.getAttribute('aria-label') || '').trim();
      if (/^select model/i.test(al) && isVisible(b)) return b;
    }
    // Priority 2: legacy text heuristics (known model families / reasoning level)
    for (i = 0; i < btns.length; i++) {
      b = btns[i];
      if (b.closest(skip) || b.hasAttribute('data-agy-ext-btn')) continue;
      t = (b.textContent || '').trim();
      if (!t || t.length > 60) continue;
      if ((MODEL_RE.test(t) || NAME_RE.test(t)) && isVisible(b)) {
        p = b.parentElement;
        if (p && p.querySelectorAll('button').length >= 2) return b;
      }
    }
    return null;
  }

  function style(node, css) { for (var k in css) { if (Object.prototype.hasOwnProperty.call(css, k)) node.style[k] = css[k]; } return node; }

  var BTN_CSS = {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '4px',
    flex: '0 0 auto', height: '28px', padding: '0 9px', margin: '0 4px', borderRadius: '999px',
    border: '1px solid rgba(128,128,128,.35)', background: 'rgba(128,128,128,.12)',
    color: 'inherit', fontSize: '13px', fontWeight: '600', lineHeight: '1', cursor: 'pointer'
  };

  var panel = null;
  function closePanel() { if (panel && panel.parentNode) panel.parentNode.removeChild(panel); panel = null; }

  function pickUrlAndFrame(frame) {
    // Best-effort: probe candidates (server replies with ACAO:*), use the first that answers.
    var idx = 0;
    function tryNext() {
      if (idx >= URLS.length) return;
      var base = URLS[idx];
      var probe;
      try { probe = new URL('api/state', base).href; } catch (e) { probe = base + 'api/state'; }
      var advance = function () { idx++; tryNext(); };
      try {
        fetch(probe, { cache: 'no-store' }).then(function (r) {
          if (r && r.ok) { if (frame) frame.src = base; }
          else advance();
        }).catch(advance);
      } catch (e) { advance(); }
    }
    tryNext();
  }

  function openPanel(anchor) {
    closePanel();
    panel = document.createElement('div');
    panel.id = PANEL_ID;
    var rect = anchor ? anchor.getBoundingClientRect() : null;
    var W = 540, H = 660;
    var left = rect ? Math.max(12, Math.min(window.innerWidth - W - 12, rect.left)) : 16;
    var bottom = rect ? Math.max(56, window.innerHeight - rect.top + 8) : 64;
    style(panel, {
      position: 'fixed', left: left + 'px', bottom: bottom + 'px', width: W + 'px', height: H + 'px',
      zIndex: '2147483001', display: 'flex', flexDirection: 'column', borderRadius: '14px', overflow: 'hidden',
      background: '#18181b', color: '#f4f4f5', border: '1px solid rgba(255,255,255,.14)',
      boxShadow: '0 14px 44px rgba(0,0,0,.55)', fontFamily: 'system-ui,"Microsoft YaHei",sans-serif'
    });
    var head = style(document.createElement('div'), {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 10px',
      fontSize: '12.5px', fontWeight: '600', background: 'rgba(255,255,255,.04)', borderBottom: '1px solid rgba(255,255,255,.08)'
    });
    var title = document.createElement('div');
    title.textContent = TITLE;
    title.style.cssText = 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
    var x = style(document.createElement('button'), { width: '24px', height: '24px', border: '0', borderRadius: '6px', background: 'transparent', color: '#f4f4f5', cursor: 'pointer', fontSize: '15px', lineHeight: '1' });
    x.textContent = '\u00d7'; x.title = 'Close';
    x.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); closePanel(); });
    head.appendChild(title); head.appendChild(x);

    var body = style(document.createElement('div'), { flex: '1 1 auto', position: 'relative', background: '#0f1320' });
    var frame = document.createElement('iframe');
    frame.setAttribute('frameborder', '0');
    style(frame, { width: '100%', height: '100%', border: '0', background: '#0f1320' });
    body.appendChild(frame);
    panel.appendChild(head); panel.appendChild(body);
    document.body.appendChild(panel);
    if (URLS.length > 1) { pickUrlAndFrame(frame); } else { frame.src = URLS[0]; }
  }

  function togglePanel(anchor) { if (panel) { closePanel(); return; } openPanel(anchor); }

  function inject() {
    if (!document.body) return;
    if (document.querySelector('[data-agy-ext-btn="' + BTN_ID + '"]')) return;
    var trigger = findModelTrigger();
    if (!trigger || !trigger.parentElement) return;
    var b = style(document.createElement('button'), BTN_CSS);
    b.type = 'button';
    b.setAttribute('data-agy-ext-btn', BTN_ID);
    b.setAttribute('aria-label', TITLE);
    b.title = TITLE;
    b.textContent = '\u21bb'; // ↻
    b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); togglePanel(b); });
    trigger.parentElement.insertBefore(b, trigger);
  }

  var pending = null;
  function schedule() { if (pending) return; pending = setTimeout(function () { pending = null; try { inject(); } catch (e) {} }, 150); }

  try { inject(); } catch (e) {}
  try { new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true }); } catch (e) {}
  window.addEventListener('DOMContentLoaded', function () { try { inject(); } catch (e) {} });
  var tries = 0;
  var iv = setInterval(function () { try { inject(); } catch (e) {} if (++tries > 60) clearInterval(iv); }, 500);
}

export const TOOLBAR_SOURCE = '(' + agyAcmToolbarMain.toString() + ')();';
export const TOOLBAR_VERSION = 'v1';
