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
  var CFG = window.__agyAcmToolbarCfg || {};
  var SIG = JSON.stringify(CFG);
  if (window.__agyAcmToolbar && window.__agyAcmToolbar.v === 'v10' && window.__agyAcmToolbar.sig === SIG) return;

  // Clean up any previous version's observers, listeners, buttons, and panel
  if (typeof window.__agyAcmToolbarCleanup === 'function') {
    try { window.__agyAcmToolbarCleanup(); } catch (e) {}
  }

  var URLS = Array.isArray(CFG.urls) && CFG.urls.length
    ? CFG.urls.slice()
    : ['http://127.0.0.1:18797/', 'http://127.0.0.1:18796/'];
  var TITLE = CFG.title || '哈基米快捷台';
  var MAIN_URL = CFG.mainUrl || '';
  var BTN_ID = 'auto-continue';
  var PANEL_ID = 'agy-acm-panel';
  var LOGO_SRC = 'data:image/jpeg;base64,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';
  var LOGO_SVG = '<img src="' + LOGO_SRC + '" alt="" style="width:18px;height:18px;border-radius:5px;object-fit:cover;flex:0 0 auto;display:block"/>';

  window.__agyAcmToolbar = { v: 'v10', sig: SIG };
  // replace any stale button/panel injected by an older version
  try {
    var oldBtn = document.querySelector('[data-agy-ext-btn="' + BTN_ID + '"]');
    if (oldBtn && oldBtn.parentNode) oldBtn.parentNode.removeChild(oldBtn);
    var oldPanel = document.getElementById(PANEL_ID);
    if (oldPanel && oldPanel.parentNode) oldPanel.parentNode.removeChild(oldPanel);
  } catch (e) {}

  function detectTheme() {
    try {
      var bg = window.getComputedStyle(document.body).backgroundColor || '';
      var m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m) {
        var lum = (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) / 255;
        return lum > 0.6 ? 'light' : 'dark';
      }
    } catch (e) {}
    return 'dark';
  }

  function dotColorForSummary(tier, acEnabled) {
    if (!acEnabled && tier === 'off') return '#64748b';
    if (tier === 'supreme') return '#a78bfa';
    if (tier === 'collab') return '#60a5fa';
    return '#34d399';
  }

  var uiLang = 'zh';
  function applyToolbarLang(lang) {
    if (lang === 'en' || lang === 'zh') uiLang = lang;
    var en = uiLang === 'en';
    var tEl = panel && panel.querySelector('[data-agy-title="1"]');
    if (tEl) tEl.textContent = en ? 'HaGemi Quick Panel' : TITLE;
    var mEl = panel && panel.querySelector('[data-agy-main="1"]');
    if (mEl) mEl.textContent = en ? '\u2197 Console' : '\u2197 \u4e3b\u63a7\u5236\u53f0';
    var sEl = panel && panel.querySelector('[data-agy-size="1"]');
    if (sEl) sEl.textContent = isWide ? (en ? 'Compact' : '\u7d27\u51d1') : (en ? 'Wide' : '\u5bbd\u5c4f');
  }

  function applyStatusDot(color, title) {
    var btn = document.querySelector('[data-agy-ext-btn="' + BTN_ID + '"]');
    var dot = btn && btn.querySelector('[data-agy-dot="1"]');
    if (dot && color) dot.style.background = String(color);
    if (btn && title) btn.title = String(title);
  }

  function withTheme(target) {
    try {
      var u = new URL(target);
      if (u.pathname.indexOf('/mini') === 0) {
        u.searchParams.set('theme', detectTheme());
        return u.href;
      }
    } catch (e) {}
    return target;
  }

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
    var skip = '[role="menu"],[role="listbox"],[role="dialog"],#mini-tabs,#' + PANEL_ID;
    var btns = Array.prototype.slice.call(document.querySelectorAll('button'));
    var i, b, al, t, p;
    // Priority 1: aria-label like "Select model, current: ..." (model-name agnostic)
    for (i = 0; i < btns.length; i++) {
      b = btns[i];
      if (b.closest(skip) || b.hasAttribute('data-agy-ext-btn') || b.hasAttribute('data-tab')) continue;
      al = (b.getAttribute('aria-label') || '').trim();
      if (/^select model/i.test(al) && isVisible(b)) return b;
    }
    // Priority 2: legacy text heuristics (known model families / reasoning level)
    for (i = 0; i < btns.length; i++) {
      b = btns[i];
      if (b.closest(skip) || b.hasAttribute('data-agy-ext-btn') || b.hasAttribute('data-tab')) continue;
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
    border: '1px solid rgba(129,140,248,.42)', background: 'linear-gradient(135deg,rgba(79,70,229,.22),rgba(8,145,178,.16))',
    color: 'inherit', fontSize: '13px', fontWeight: '600', lineHeight: '1', cursor: 'pointer'
  };

  var panel = null;
  var panelFrame = null;
  var isWide = false;
  function closePanel() {
    if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
    panel = null;
    panelFrame = null;
  }

  function applySize(anchor) {
    if (!panel) return;
    var W = Math.min(isWide ? 600 : 460, window.innerWidth - 24);
    var H = Math.min(isWide ? 680 : 600, window.innerHeight - 72);
    var rect = anchor ? anchor.getBoundingClientRect() : null;
    var left = rect ? Math.max(12, Math.min(window.innerWidth - W - 12, rect.left)) : 16;
    var bottom = rect ? Math.max(56, window.innerHeight - rect.top + 8) : 64;
    style(panel, { left: left + 'px', bottom: bottom + 'px', width: W + 'px', height: H + 'px' });
  }

  function pickUrlAndFrame(frame) {
    // Best-effort: probe candidates (/api/mini/ping for /mini, /api/state for legacy dashboard), use first ok.
    var idx = 0;
    function tryNext() {
      if (idx >= URLS.length) {
        // Fallback: never leave a blank iframe when all probes fail
        if (frame && URLS.length) frame.src = withTheme(URLS[URLS.length - 1]);
        return;
      }
      var target = URLS[idx];
      var probe;
      try {
        var u = new URL(target);
        probe = u.pathname.indexOf('/mini') === 0
          ? (u.origin + '/api/mini/ping')
          : (u.origin + '/healthz');
      } catch (e) { probe = target; }
      var advance = function () { idx++; tryNext(); };
      try {
        fetch(probe, { cache: 'no-store' }).then(function (r) {
          if (r && r.ok) {
            r.json().then(function (d) {
              if (d && d.lang) applyToolbarLang(d.lang);
              if (d && d.tier) {
                var acOn = d.acEnabled !== false;
                applyStatusDot(dotColorForSummary(d.tier, acOn), (uiLang === 'en' ? 'HaGemi Quick Panel' : TITLE) + ' · ' + (uiLang === 'en' ? 'Tier:' : '档位:') + d.tier + ' · ' + (uiLang === 'en' ? 'Resume:' : '续跑:') + (acOn ? (uiLang === 'en' ? 'ON' : '开') : (uiLang === 'en' ? 'OFF' : '关')));
              }
            }).catch(function () {});
            if (frame) frame.src = withTheme(target);
          } else advance();
        }).catch(advance);
      } catch (e) { advance(); }
    }
    tryNext();
  }

  function probeInitialDot() {
    for (var i = 0; i < URLS.length; i++) {
      var target = URLS[i];
      try {
        var u = new URL(target);
        if (u.pathname.indexOf('/mini') !== 0) continue;
        fetch(u.origin + '/api/mini/ping', { cache: 'no-store' }).then(function (r) {
          if (!r || !r.ok) return;
          return r.json();
        }).then(function (d) {
          if (!d || !d.ok) return;
          if (d.lang) applyToolbarLang(d.lang);
          var tier = d.tier || 'smart';
          var acOn = d.acEnabled !== false;
          var lbl = uiLang === 'en'
            ? ('HaGemi Quick Panel · Tier:' + tier + ' · Resume:' + (acOn ? 'ON' : 'OFF'))
            : (TITLE + ' · 档位:' + tier + ' · 续跑:' + (acOn ? '开' : '关'));
          applyStatusDot(dotColorForSummary(tier, acOn), lbl);
        }).catch(function () {});
        break;
      } catch (e) {}
    }
  }

  function copyFallback(text, btn) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          if (btn) { var old = btn.textContent; btn.textContent = '已复制地址'; setTimeout(function () { btn.textContent = old; }, 1600); }
        }).catch(function () { window.prompt('复制主控制台地址：', text); });
        return;
      }
    } catch (e) {}
    try { window.prompt('复制主控制台地址：', text); } catch (e) {}
  }

  function openPanel(anchor) {
    closePanel();
    panel = document.createElement('div');
    panel.id = PANEL_ID;
    var light = detectTheme() === 'light';
    style(panel, {
      position: 'fixed', zIndex: '2147483001', display: 'flex', flexDirection: 'column', borderRadius: '14px', overflow: 'hidden',
      background: light ? '#f5f6fa' : '#07080c', color: light ? '#0f172a' : '#f4f4f6',
      border: '1px solid rgba(129,140,248,.28)',
      boxShadow: '0 18px 48px rgba(0,0,0,.45), inset 0 1px 0 rgba(255,255,255,.08)', fontFamily: 'system-ui,"Microsoft YaHei UI",sans-serif'
    });
    applySize(anchor);
    var head = style(document.createElement('div'), {
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '7px 10px', gap: '8px',
      fontSize: '12.5px', fontWeight: '600',
      background: light ? 'linear-gradient(90deg,rgba(79,70,229,.10),rgba(8,145,178,.06) 60%,#ffffff)' : 'linear-gradient(90deg,rgba(79,70,229,.18),rgba(8,145,178,.10) 60%,#0e1017)',
      borderBottom: light ? '1px solid rgba(15,23,42,.10)' : '1px solid rgba(255,255,255,.085)'
    });
    var titleWrap = style(document.createElement('div'), { display: 'flex', alignItems: 'center', gap: '7px', minWidth: '0', flex: '1 1 auto' });
    titleWrap.innerHTML = LOGO_SVG;
    var title = document.createElement('div');
    title.setAttribute('data-agy-title', '1');
    title.textContent = uiLang === 'en' ? 'HaGemi Quick Panel' : TITLE;
    title.style.cssText = 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
    titleWrap.appendChild(title);

    var actions = style(document.createElement('div'), { display: 'flex', alignItems: 'center', gap: '4px', flex: '0 0 auto' });
    if (MAIN_URL) {
      var openMain = style(document.createElement('button'), {
        height: '22px', padding: '0 8px', border: '1px solid rgba(129,140,248,.35)', borderRadius: '6px',
        background: 'rgba(99,102,241,.18)', color: light ? '#312e81' : '#e0e7ff', cursor: 'pointer', fontSize: '11px', fontWeight: '600'
      });
      openMain.setAttribute('data-agy-main', '1');
      openMain.textContent = uiLang === 'en' ? '\u2197 Console' : '\u2197 \u4e3b\u63a7\u5236\u53f0';
      openMain.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation();
        var w = null;
        try { w = window.open(MAIN_URL, '_blank', 'noopener'); } catch (err) { w = null; }
        if (!w) copyFallback(MAIN_URL, openMain);
      });
      actions.appendChild(openMain);
    }

    var sizeBtn = style(document.createElement('button'), {
      height: '22px', padding: '0 7px', border: light ? '1px solid rgba(15,23,42,.15)' : '1px solid rgba(255,255,255,.14)', borderRadius: '6px',
      background: light ? 'rgba(15,23,42,.04)' : 'rgba(255,255,255,.05)', color: light ? '#334155' : '#d4d6e2', cursor: 'pointer', fontSize: '11px'
    });
    sizeBtn.setAttribute('data-agy-size', '1');
    sizeBtn.textContent = isWide ? (uiLang === 'en' ? 'Compact' : '\u7d27\u51d1') : (uiLang === 'en' ? 'Wide' : '\u5bbd\u5c4f');
    sizeBtn.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      isWide = !isWide;
      sizeBtn.textContent = isWide ? (uiLang === 'en' ? 'Compact' : '\u7d27\u51d1') : (uiLang === 'en' ? 'Wide' : '\u5bbd\u5c4f');
      applySize(anchor);
    });
    actions.appendChild(sizeBtn);

    var x = style(document.createElement('button'), { width: '24px', height: '24px', border: '0', borderRadius: '6px', background: 'transparent', color: light ? '#0f172a' : '#f4f4f6', cursor: 'pointer', fontSize: '15px', lineHeight: '1' });
    x.textContent = '\u00d7'; x.title = 'Close';
    x.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); closePanel(); });
    actions.appendChild(x);

    head.appendChild(titleWrap); head.appendChild(actions);

    var body = style(document.createElement('div'), { flex: '1 1 auto', position: 'relative', background: light ? '#f5f6fa' : '#07080c' });
    var frame = document.createElement('iframe');
    panelFrame = frame;
    frame.setAttribute('frameborder', '0');
    style(frame, { width: '100%', height: '100%', border: '0', background: light ? '#f5f6fa' : '#07080c' });
    body.appendChild(frame);
    panel.appendChild(head); panel.appendChild(body);
    document.body.appendChild(panel);
    if (URLS.length > 1) { pickUrlAndFrame(frame); } else { frame.src = withTheme(URLS[0]); }
  }

  function togglePanel(anchor) { if (panel) { closePanel(); return; } openPanel(anchor); }

  function inject() {
    if (!document.body) return;
    // Never inject composer button into the mini-workbench page itself (avoids matching the "⚡ Quick" tab)
    if ((location.pathname || '').indexOf('/mini') === 0 || document.getElementById('mini-tabs')) return;
    if (document.querySelector('[data-agy-ext-btn="' + BTN_ID + '"]')) return;
    var trigger = findModelTrigger();
    if (!trigger || !trigger.parentElement) return;
    var b = style(document.createElement('button'), BTN_CSS);
    b.type = 'button';
    b.setAttribute('data-agy-ext-btn', BTN_ID);
    b.setAttribute('aria-label', TITLE);
    b.title = TITLE;
    b.innerHTML = '<span>\u21bb</span><span data-agy-dot="1" style="width:6px;height:6px;border-radius:50%;background:#64748b;display:inline-block"></span>';
    b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); togglePanel(b); });
    trigger.parentElement.insertBefore(b, trigger);
    probeInitialDot();
  }

  function findComposerInput() {
    var candidates = Array.prototype.slice.call(document.querySelectorAll('[contenteditable="true"],[role="textbox"],textarea'))
      .filter(function (el) { return isVisible(el) && !(panel && panel.contains(el)); });
    if (!candidates.length) return null;
    candidates.sort(function (a, b) {
      var ar = a.getBoundingClientRect();
      var br = b.getBoundingClientRect();
      return (br.bottom - ar.bottom) || (br.width - ar.width);
    });
    return candidates[0];
  }

  function insertIntoComposer(text) {
    var el = findComposerInput();
    if (!el) return false;
    try { el.focus(); } catch (e) {}
    if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
      try {
        var start = el.selectionStart != null ? el.selectionStart : el.value.length;
        var end = el.selectionEnd != null ? el.selectionEnd : el.value.length;
        var nextVal = el.value.slice(0, start) + text + el.value.slice(end);
        var proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
        var setter = Object.getOwnPropertyDescriptor(proto, 'value');
        if (setter && setter.set) setter.set.call(el, nextVal);
        else el.value = nextVal;
        el.selectionStart = el.selectionEnd = start + text.length;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      } catch (e) { return false; }
    }
    try {
      var sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
        // Keep user caret
      } else if (sel) {
        var r = document.createRange();
        r.selectNodeContents(el);
        r.collapse(false);
        sel.removeAllRanges();
        sel.addRange(r);
      }
      if (document.execCommand('insertText', false, text)) return true;
    } catch (e) {}
    try {
      var ev = new InputEvent('beforeinput', { inputType: 'insertText', data: text, bubbles: true, cancelable: true });
      el.dispatchEvent(ev);
      if ((el.textContent || '').indexOf(text) >= 0) return true;
    } catch (e) {}
    try {
      el.textContent = (el.textContent || '') + text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    } catch (e2) { return false; }
  }

  function onMessage(ev) {
    var d = ev && ev.data;
    if (!d || !panelFrame || ev.source !== panelFrame.contentWindow) return;
    if (d.type === 'hagemi-mini-status') {
      if (d.lang) applyToolbarLang(d.lang);
      applyStatusDot(d.color, d.title);
      return;
    }
    if (d.type === 'hagemi-mini-insert' && typeof d.text === 'string') {
      var ok = false;
      try { ok = insertIntoComposer(d.text); } catch (e) { ok = false; }
      try { ev.source.postMessage({ type: 'hagemi-mini-insert-ack', reqId: d.reqId, ok: ok }, '*'); } catch (e) {}
    }
  }
  function onKeydown(ev) {
    if (ev && ev.key === 'Escape' && panel) closePanel();
  }
  function onDomReady() { try { inject(); } catch (e) {} }

  var pending = null;
  function schedule() { if (pending) return; pending = setTimeout(function () { pending = null; try { inject(); } catch (e) {} }, 150); }

  var mo = null;
  try { inject(); } catch (e) {}
  try {
    mo = new MutationObserver(schedule);
    mo.observe(document.documentElement, { childList: true, subtree: true });
  } catch (e) {}
  window.addEventListener('message', onMessage);
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('DOMContentLoaded', onDomReady);
  var tries = 0;
  var iv = setInterval(function () { try { inject(); } catch (e) {} if (++tries > 60) clearInterval(iv); }, 500);

  window.__agyAcmToolbarCleanup = function () {
    try { if (mo) mo.disconnect(); } catch (e) {}
    try { clearInterval(iv); } catch (e) {}
    try { clearTimeout(pending); } catch (e) {}
    try { window.removeEventListener('message', onMessage); } catch (e) {}
    try { window.removeEventListener('keydown', onKeydown); } catch (e) {}
    try { window.removeEventListener('DOMContentLoaded', onDomReady); } catch (e) {}
    closePanel();
  };
}

export const TOOLBAR_SOURCE = '(' + agyAcmToolbarMain.toString() + ')();';
export const TOOLBAR_VERSION = 'v10';
