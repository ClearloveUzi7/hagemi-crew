/* assets/modules/host-quota.js — P1-5 宿主 5 小时 / 每周额度卡片
 * 安全约束：打开页面只 GET /api/host-quota 读本地快照；只有用户点击「↻ 刷新宿主额度」才 POST /api/host-quota/refresh。
 * 刷新失败时保留旧快照并显示「暂不可用（保留旧快照）」。
 */
(function initHostQuotaCard() {
  let started = false;
  let lastPayload = null;

  function q(sel) { return document.querySelector(sel); }
  function safeEsc(v) {
    if (window.HagemiUtil && typeof window.HagemiUtil.esc === 'function') return window.HagemiUtil.esc(v);
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function notify(msg, kind) {
    if (window.HagemiUtil && typeof window.HagemiUtil.toast === 'function') return window.HagemiUtil.toast(msg, kind || 'ok');
    if (typeof toast === 'function') return toast(msg, kind || 'ok');
  }

  const WINDOW_LABEL = { '5h': '5 小时', weekly: '每周' };
  function windowLabel(w) { return WINDOW_LABEL[w] || w || '额度'; }
  function pctValue(b) {
    const n = Number(b && b.remainingPct);
    return Number.isFinite(n) ? n : null;
  }
  function pctText(b) {
    const n = pctValue(b);
    return n === null ? '未知' : n.toFixed(1) + '%';
  }
  function pctTagClass(b) {
    const n = pctValue(b);
    if (n === null) return '';
    if (n >= 50) return 'ok';
    if (n >= 20) return 'warn';
    return 'err';
  }
  function calcPacing(b) {
    if (b && b.pacing && typeof b.pacing === 'object') return b.pacing;
    if (!b || typeof b !== 'object') return null;
    const win = String(b.window || '').trim();
    const windowMs = win === '5h' ? 5 * 3600 * 1000 : (win === 'weekly' ? 7 * 86400 * 1000 : 0);
    if (!windowMs || !b.resetTime) return null;
    const resetMs = Date.parse(b.resetTime);
    const rem = pctValue(b);
    if (!Number.isFinite(resetMs) || rem === null) return null;
    const remFrac = Math.min(1, Math.max(0, rem / 100));
    const leftMs = Math.min(windowMs, Math.max(0, resetMs - Date.now()));
    const elapsed = Math.min(1, Math.max(0, 1 - (leftMs / windowMs)));
    const expected = Math.min(1, Math.max(0, 1 - elapsed));
    const delta = remFrac - expected;
    return {
      expectedRemainingPct: Math.round(expected * 1000) / 10,
      deltaPct: Math.round(delta * 1000) / 10,
      status: delta >= 0.08 ? 'ahead' : (delta <= -0.08 ? 'behind' : 'on-track'),
    };
  }
  function pacingPillHtml(pacing) {
    if (!pacing) return '';
    const d = Number(pacing.deltaPct);
    const sign = d > 0 ? '+' : '';
    if (pacing.status === 'ahead') {
      return '<span class="tag ok" style="font-size:10px;padding:0 5px">富裕 ' + sign + d.toFixed(1) + '%</span>';
    }
    if (pacing.status === 'behind') {
      return '<span class="tag warn" style="font-size:10px;padding:0 5px">偏快 ' + d.toFixed(1) + '%</span>';
    }
    return '<span class="tag" style="font-size:10px;padding:0 5px">匀速</span>';
  }
  function fmtTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    try { return d.toLocaleString('zh-CN', { hour12: false }); } catch { return iso; }
  }
  function fmtAge(sec) {
    const n = Number(sec);
    if (!Number.isFinite(n) || n < 0) return '';
    if (n < 60) return Math.round(n) + ' 秒前';
    if (n < 3600) return Math.round(n / 60) + ' 分钟前';
    if (n < 86400) return Math.round(n / 3600) + ' 小时前';
    return Math.round(n / 86400) + ' 天前';
  }
  function collectBuckets(snapshot) {
    const out = [];
    for (const g of (snapshot && Array.isArray(snapshot.groups) ? snapshot.groups : [])) {
      for (const b of (g && Array.isArray(g.buckets) ? g.buckets : [])) out.push(b);
    }
    return out;
  }
  function headline(snapshot) {
    const buckets = collectBuckets(snapshot);
    const five = buckets.filter((b) => b && b.window === '5h');
    if (!five.length) return '';
    return five.map((b) => windowLabel(b.window) + ' ' + pctText(b)).join(' · ');
  }

  function apply(payload, opts) {
    const options = opts || {};
    const failed = Boolean(options.failed);
    const errorText = options.errorText || (payload && (payload.error || payload.code)) || '';
    const card = q('#host-quota-card');
    const badge = q('#host-quota-badge');
    const meta = q('#host-quota-meta');
    const body = q('#host-quota-body');
    if (!card || !badge || !meta || !body) return;

    const snapshot = payload && payload.snapshot ? payload.snapshot : null;
    if (snapshot) {
      lastPayload = payload;
    } else {
      const cacheErr = !failed && payload && payload.cacheError ? String(payload.cacheError) : '';
      if (cacheErr) {
        card.dataset.quotaState = 'corrupt';
        badge.className = 'tag err';
        badge.textContent = '缓存损坏';
        meta.textContent = cacheErr;
        body.innerHTML = '<div class="dim" style="font-size:12px">缓存损坏/不可读（' + safeEsc(payload.cacheErrorDetail || cacheErr) + '）。请点击右上角「↻ 刷新宿主额度」重新查询 <code>agy usage --json</code>。</div>';
        return;
      }
      card.dataset.quotaState = failed ? 'unavailable' : 'empty';
      badge.className = 'tag ' + (failed ? 'err' : 'warn');
      badge.textContent = failed ? '暂不可用' : '暂无快照';
      meta.textContent = failed ? '刷新失败' : '仅点击刷新时查询 CLI';
      body.innerHTML = failed
        ? '<div class="dim" style="font-size:12px">暂不可用：' + safeEsc(errorText || '刷新失败') + '。后台不会自动重试。</div>'
        : '<div class="dim" style="font-size:12px">暂无额度快照。点击右上角「↻ 刷新宿主额度」手动查询一次 <code>agy usage --json</code>（后台不会自动调用）。</div>';
      return;
    }

    const stale = Boolean(payload && payload.stale);
    const state = failed ? 'unavailable' : (stale ? 'stale' : 'ok');
    card.dataset.quotaState = state;
    badge.className = 'tag ' + (failed ? 'err' : (stale ? 'warn' : 'ok'));
    badge.textContent = failed
      ? '暂不可用（保留旧快照）'
      : (stale ? '缓存已过期' : '已就绪');
    const age = payload && payload.ageSec !== undefined && payload.ageSec !== null ? fmtAge(payload.ageSec) : '';
    const when = fmtTime(snapshot.fetchedAt);
    meta.textContent = [when ? '更新于 ' + when : '', age ? '(' + age + ')' : '']
      .filter(Boolean).join(' ') || '已缓存';

    let html = '';
    if (failed) {
      html += '<div class="tag err" style="margin-bottom:6px">暂不可用（保留旧快照）：' + safeEsc(errorText || '刷新失败') + '</div>';
    } else if (stale) {
      const staleMin = Math.round(Number(payload && payload.staleMs || 0) / 60000);
      html += '<div class="tag warn" style="margin-bottom:6px">快照已超过 ' + staleMin + ' 分钟，点击「↻ 刷新宿主额度」更新</div>';
    }
    const head = headline(snapshot);
    if (head) html += '<div style="font-size:12px;font-weight:600;margin-bottom:4px">' + safeEsc(head) + '</div>';

    const groups = Array.isArray(snapshot.groups) ? snapshot.groups : [];
    for (const g of groups) {
      const buckets = g && Array.isArray(g.buckets) ? g.buckets : [];
      html += '<div style="margin-bottom:7px">';
      html += '<div style="font-size:12px;font-weight:600;margin-bottom:2px">' + safeEsc(g.name || '额度分组') + '</div>';
      for (const b of buckets) {
        const reset = fmtTime(b.resetTime);
        const pacing = calcPacing(b);
        const pct = pctValue(b);
        const barColor = pct === null ? '#64748b' : (pct >= 50 ? '#10b981' : (pct >= 20 ? '#f59e0b' : '#ef4444'));
        const title = [b.name || b.id || '', b.description || '', reset ? '重置 ' + reset : '重置时间未知', pacing ? '匀速参考应剩 ' + pacing.expectedRemainingPct + '%' : ''].filter(Boolean).join(' · ');
        html += '<div style="margin-bottom:5px">';
        html += '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:1px 0;font-size:12px">'
          + '<span class="tag ' + pctTagClass(b) + '" data-quota-bucket="' + safeEsc(b.id || '') + '" data-quota-window="' + safeEsc(b.window || '') + '" title="' + safeEsc(title) + '">'
          + safeEsc(windowLabel(b.window)) + ' ' + safeEsc(pctText(b)) + '</span>'
          + pacingPillHtml(pacing)
          + '<span class="dim">' + safeEsc(b.name || b.id || '') + (reset ? ' · 重置 ' + safeEsc(reset) : ' · 重置时间未知') + '</span>'
          + '</div>';
        if (pct !== null) {
          const tick = pacing
            ? '<div title="匀速参考刻度: 应剩 ' + safeEsc(String(pacing.expectedRemainingPct)) + '%" style="position:absolute;left:' + Math.min(99, Math.max(1, pacing.expectedRemainingPct)) + '%;top:-2px;bottom:-2px;width:2px;background:var(--fg,#e2e8f0);border-radius:1px"></div>'
            : '';
          html += '<div style="position:relative;height:6px;border-radius:999px;background:var(--border);margin-top:3px;overflow:visible">'
            + '<div style="height:100%;width:' + Math.min(100, Math.max(0, pct)) + '%;background:' + barColor + ';border-radius:999px"></div>'
            + tick
            + '</div>';
        }
        html += '</div>';
      }
      html += '</div>';
    }
    body.innerHTML = html || '<div class="dim" style="font-size:12px">快照里没有可显示的额度分组。</div>';
  }

  async function loadSnapshot() {
    const card = q('#host-quota-card');
    if (!card) return;
    try {
      const r = await API.hostQuota();
      apply(r, { failed: false });
    } catch (e) {
      const fallback = lastPayload && lastPayload.snapshot ? lastPayload : null;
      apply(fallback, { failed: true, errorText: e && e.message ? e.message : String(e) });
    }
  }

  async function refreshSnapshot() {
    const btn = q('#btn-host-quota-refresh');
    if (!btn || btn.disabled) return;
    const oldText = btn.textContent;
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.textContent = '⏳ 刷新中…';
    try {
      const r = await API.hostQuotaRefresh();
      if (r && r.ok === false) {
        const fallback = (r.snapshot ? r : null) || (lastPayload && lastPayload.snapshot ? lastPayload : null);
        apply(fallback, { failed: true, errorText: r.error || r.code || '刷新失败' });
        notify('刷新宿主额度失败：' + (r.error || r.code || '未知错误'), 'err');
        return;
      }
      apply(r, { failed: false });
      notify('已刷新宿主额度');
    } catch (e) {
      const data = e && e.data ? e.data : null;
      const fallback = (data && data.snapshot ? data : null) || (lastPayload && lastPayload.snapshot ? lastPayload : null);
      apply(fallback, { failed: true, errorText: (data && data.error) || (e && e.message) || '刷新失败' });
      notify('刷新宿主额度失败：' + ((data && data.error) || (e && e.message) || '未知错误'), 'err');
    } finally {
      btn.disabled = false;
      btn.setAttribute('aria-busy', 'false');
      btn.textContent = oldText;
    }
  }

  function start() {
    if (started) return;
    started = true;
    const btn = q('#btn-host-quota-refresh');
    if (btn) btn.addEventListener('click', refreshSnapshot);
    if (q('#host-quota-card')) loadSnapshot();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
