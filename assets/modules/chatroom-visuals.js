/* assets/modules/chatroom-visuals.js — Bespoke SVG Avatars, Mini Roundtable SVG, Stance Bar, Paste-Image Lightbox & SillyTavern Card UI */
(function () {
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const notify = (msg, kind) => { if (typeof window.toast === 'function') window.toast(msg, kind || 'ok'); };

  /* ===== 1. Bespoke Crisp SVG Avatar Pack for Builtin Personas ===== */
  const AVATAR_GLYPHS = {
    architect: '<path d="M12 26L20 11L28 26Z" fill="none" stroke="#fff" stroke-width="2.2" stroke-linejoin="round"/><circle cx="20" cy="21" r="2.2" fill="#fff"/>',
    redteam: '<path d="M20 9L29 14V21C29 26 25 29.5 20 31C15 29.5 11 26 11 21V14Z" fill="none" stroke="#fff" stroke-width="2.1"/><path d="M16 17L24 25M24 17L16 25" stroke="#fff" stroke-width="2"/>',
    pragmatist: '<rect x="11" y="13" width="18" height="14" rx="3" fill="none" stroke="#fff" stroke-width="2.1"/><path d="M15 20L18.5 23.5L25.5 16.5" fill="none" stroke="#fff" stroke-width="2.1" stroke-linecap="round"/>',
    creative: '<path d="M20 9L22.5 16.5L30 19L22.5 21.5L20 29L17.5 21.5L10 19L17.5 16.5Z" fill="#fff" opacity="0.95"/>',
    skeptic: '<circle cx="18.5" cy="18.5" r="7" fill="none" stroke="#fff" stroke-width="2.2"/><path d="M23.8 23.8L29.5 29.5" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>',
    pm: '<rect x="11" y="11" width="7" height="7" rx="1.5" fill="#fff"/><rect x="22" y="11" width="7" height="7" rx="1.5" fill="#fff" opacity="0.75"/><rect x="11" y="22" width="18" height="7" rx="1.5" fill="#fff" opacity="0.88"/>',
    security: '<rect x="13" y="18" width="14" height="11" rx="2.5" fill="none" stroke="#fff" stroke-width="2.1"/><path d="M16 18V14.5A4 4 0 0 1 24 14.5V18" fill="none" stroke="#fff" stroke-width="2.1"/>',
    philosopher: '<circle cx="20" cy="20" r="9.5" fill="none" stroke="#fff" stroke-width="2"/><path d="M20 10.5A4.75 4.75 0 0 1 20 20A4.75 4.75 0 0 0 20 29.5" fill="none" stroke="#fff" stroke-width="2"/>',
    companion: '<path d="M20 29C20 29 11 23.5 11 16.8A4.8 4.8 0 0 1 20 14.2A4.8 4.8 0 0 1 29 16.8C29 23.5 20 29 20 29Z" fill="#fff" opacity="0.92"/>',
    host: '<circle cx="20" cy="20" r="9" fill="none" stroke="#fff" stroke-width="2"/><circle cx="20" cy="20" r="3.5" fill="#fff"/>'
  };

  function matchGlyphKey(personaId) {
    const id = String(personaId || '').toLowerCase();
    if (!id) return '';
    if (id.includes('arch') || id.includes('system')) return 'architect';
    if (id.includes('red') || id.includes('devil') || id.includes('critic') || id.includes('audit')) return 'redteam';
    if (id.includes('prag') || id.includes('impl') || id.includes('eng') || id.includes('code')) return 'pragmatist';
    if (id.includes('crea') || id.includes('idea') || id.includes('brain') || id.includes('wild')) return 'creative';
    if (id.includes('skep') || id.includes('qa') || id.includes('test')) return 'skeptic';
    if (id.includes('pm') || id.includes('prod') || id.includes('plan')) return 'pm';
    if (id.includes('sec') || id.includes('guard')) return 'security';
    if (id.includes('phil') || id.includes('psy') || id.includes('think')) return 'philosopher';
    if (id.includes('comp') || id.includes('friend') || id.includes('warm') || id.includes('cat')) return 'companion';
    if (id.includes('host') || id.includes('mod') || id.includes('gemini')) return 'host';
    return '';
  }

  function getPersonaSvg(personaId, accentColor) {
    const key = matchGlyphKey(personaId);
    if (!key) return '';
    const bg = esc(accentColor || '#6366f1');
    const uid = 'av_' + key + '_' + Math.abs(bg.split('').reduce((a, c) => ((a << 5) - a + c.charCodeAt(0)) | 0, 0));
    return `<svg viewBox="0 0 40 40" xmlns="http://www.w3.org/2000/svg">
      <defs><linearGradient id="${uid}" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bg}"/><stop offset="100%" stop-color="#0f172a" stop-opacity="0.82"/></linearGradient></defs>
      <rect width="40" height="40" rx="10" fill="url(#${uid})"/>
      ${AVATAR_GLYPHS[key]}
    </svg>`;
  }

  window.HagemiVisuals = { getPersonaSvg };

  /* ===== 2. Mini Roundtable SVG + Stance Spectrum Bar ===== */
  let rtCollapsed = true;

  function computeStanceCounts(messages) {
    let pro = 0, mid = 0, con = 0;
    const recent = (messages || []).filter(m => m.role !== 'user' && m.senderType !== 'user' && m.status !== 'passed').slice(-12);
    for (const m of recent) {
      const txt = String(m.content || '');
      if (/(反对|风险|漏洞|不可行|质疑|问题在于|但是|然而|reject|risk|flaw|disagree|concern)/i.test(txt)) con++;
      else if (/(赞同|支持|可行|推荐|优势|agree|support|recommend|solid)/i.test(txt)) pro++;
      else mid++;
    }
    return { pro, mid, con, total: Math.max(1, pro + mid + con) };
  }

  function buildRoundtableSvg(room, messages) {
    const members = (room?.members || []).filter(m => !m.muted).slice(0, 8);
    const W = 210, H = 96, cx = 105, cy = 48, rx = 74, ry = 32;
    const lastMsg = [...(messages || [])].reverse().find(m => m.role !== 'user' && m.senderType !== 'user');
    const lastMid = lastMsg?.memberId || '';
    const blindUnrevealed = Boolean(room?.rules?.blindRound1 && !room?.state?.blindRevealed);

    const nodes = members.map((m, i) => {
      const mid = m.memberId || m.id;
      const ang = (Math.PI * 2 * i) / Math.max(1, members.length) - Math.PI / 2;
      const x = (cx + rx * Math.cos(ang)).toFixed(1);
      const y = (cy + ry * Math.sin(ang)).toFixed(1);
      const active = mid === lastMid;
      const col = esc(m.color || '#6366f1');
      const short = esc(String(m.displayName || mid).slice(0, 4));
      return `
        <g>
          <title>${esc(m.displayName || mid)}</title>
          ${active ? `<circle cx="${x}" cy="${y}" r="15" fill="none" stroke="var(--cyan)" stroke-width="2" class="pipe-stage-pulse" />` : ''}
          <circle cx="${x}" cy="${y}" r="11" fill="${col}" stroke="var(--bg)" stroke-width="1.5" />
          <text x="${x}" y="${(Number(y) + 3.5).toFixed(1)}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#fff">${short.slice(0, 2)}</text>
          ${blindUnrevealed ? `<text x="${(Number(x) + 8).toFixed(1)}" y="${(Number(y) - 6).toFixed(1)}" font-size="8">🔒</text>` : ''}
        </g>`;
    }).join('');

    return `
      <svg viewBox="0 0 ${W} ${H}" width="170" height="76" xmlns="http://www.w3.org/2000/svg">
        <ellipse cx="${cx}" cy="${cy}" rx="${rx - 14}" ry="${ry - 8}" fill="var(--brand-soft)" stroke="var(--border-top)" stroke-dasharray="3 3" />
        <text x="${cx}" y="${cy + 3}" text-anchor="middle" font-size="9.5" fill="var(--sub)">${members.length} 席圆桌</text>
        ${nodes}
      </svg>`;
  }

  function injectRoundtableAndCards(payload) {
    const { root, room, messages, personas, rightTab, isEn } = payload || {};
    if (!root || !room) return;

    // A. Mini Roundtable + Stance Spectrum above #cr-messages
    const msgBox = root.querySelector('#cr-messages');
    if (msgBox) {
      let strip = root.querySelector('#cr-roundtable-strip');
      if (!strip) {
        strip = document.createElement('div');
        strip.id = 'cr-roundtable-strip';
        strip.className = 'cr-roundtable-strip';
        msgBox.parentNode.insertBefore(strip, msgBox);
      }
      const st = computeStanceCounts(messages);
      const pPro = Math.round((st.pro / st.total) * 100);
      const pMid = Math.round((st.mid / st.total) * 100);
      const pCon = Math.max(0, 100 - pPro - pMid);
      strip.innerHTML = `
        <div class="cr-rt-header">
          <span>🪑 <b>${isEn ? 'Roundtable & Stance Spectrum' : '迷你圆桌态势 & 立场光谱'}</b></span>
          <button type="button" class="cr-mini-btn" id="cr-btn-rt-toggle">${rtCollapsed ? (isEn ? 'Expand ▾' : '展开 ▾') : (isEn ? 'Collapse ▴' : '收起 ▴')}</button>
        </div>
        <div class="cr-rt-body ${rtCollapsed ? 'collapsed' : ''}">
          ${buildRoundtableSvg(room, messages)}
          <div class="cr-stance-wrap">
            <div style="font-size:11px;color:var(--sub)">${isEn ? 'Live Stance Distribution (recent 12 replies)' : '近期发言立场分布（建设性支持 / 中立补充 / 红队质疑）'}</div>
            <div class="cr-stance-bar">
              <div class="cr-stance-pro" style="width:${pPro}%"></div>
              <div class="cr-stance-mid" style="width:${pMid}%"></div>
              <div class="cr-stance-con" style="width:${pCon}%"></div>
            </div>
            <div class="cr-stance-legend">
              <span style="color:var(--ok)">● ${isEn ? 'Support' : '支持'} ${pPro}%</span>
              <span style="color:var(--indigo)">● ${isEn ? 'Neutral' : '中立'} ${pMid}%</span>
              <span style="color:var(--err)">● ${isEn ? 'Challenge' : '红队质疑'} ${pCon}%</span>
            </div>
          </div>
        </div>`;
      strip.querySelector('#cr-btn-rt-toggle')?.addEventListener('click', () => {
        rtCollapsed = !rtCollapsed;
        injectRoundtableAndCards(payload);
      });
    }

    // B. Ctrl+V Image Paste in #cr-input
    const ta = root.querySelector('#cr-input');
    if (ta && !ta.dataset.pasteBound) {
      ta.dataset.pasteBound = '1';
      ta.addEventListener('paste', (e) => {
        const items = Array.from(e.clipboardData?.items || []);
        const imgItem = items.find(it => it.type && it.type.startsWith('image/'));
        if (!imgItem) return;
        const file = imgItem.getAsFile();
        if (!file) return;
        if (file.size > 2 * 1024 * 1024) {
          notify(isEn ? 'Pasted image exceeds 2MB limit' : '粘贴的图片超过 2MB 上限', 'err');
          return;
        }
        e.preventDefault();
        const fr = new FileReader();
        fr.onload = () => {
          const dataUrl = String(fr.result || '');
          if (dataUrl && window.HaGemiChatroom?.addPendingAttachment) {
            window.HaGemiChatroom.addPendingAttachment({
              type: 'image',
              name: `screenshot-${Date.now().toString(36)}.png`,
              size: file.size,
              mimeType: file.type || 'image/png',
              dataUrl
            });
            notify(isEn ? 'Screenshot attached for multimodal models' : '已粘贴截图附件，支持多模态模型直接看图');
          }
        };
        fr.readAsDataURL(file);
      });
    }

    // C. SillyTavern Character Card v2/v3 Import & Export in Personas Tab
    if (rightTab === 'personas') {
      // 挂到页签下方的内容滚动区，避免 prepend 到 .cr-right 后跑到页签栏上面
      const rightPane = root.querySelector('.cr-right .cr-scroll') || root.querySelector('.cr-right-body') || root.querySelector('.cr-side-body') || root.querySelector('.cr-right');
      if (rightPane && !rightPane.querySelector('#cr-card-bar')) {
        const bar = document.createElement('div');
        bar.id = 'cr-card-bar';
        bar.className = 'cr-card-bar';
        bar.innerHTML = `
          <div class="cc-hint">🃏 ${isEn ? 'SillyTavern Character Card v2/v3 (PNG / JSON)' : 'SillyTavern 角色卡生态（支持 PNG 隐写卡 / JSON 一键导入导出）'}</div>
          <input type="file" id="cr-card-file-inp" accept=".png,.json,image/png,application/json" style="display:none" />
          <button type="button" class="btn primary" id="cr-btn-import-card" style="padding:4px 10px;font-size:11.5px">📥 ${isEn ? 'Import PNG/JSON Card' : '导入角色卡 (PNG/JSON)'}</button>
          <select id="cr-sel-export-card" class="inp" style="padding:3px 7px;font-size:11.5px;max-width:140px">
            ${(personas || []).map(p => `<option value="${esc(p.id)}">${esc(typeof p.name === 'string' ? p.name : (isEn ? (p.name?.en || p.name?.zh) : (p.name?.zh || p.name?.en)) || p.id)}</option>`).join('')}
          </select>
          <button type="button" class="btn ghost" id="cr-btn-export-png" style="padding:4px 8px;font-size:11px">🖼 PNG</button>
          <button type="button" class="btn ghost" id="cr-btn-export-json" style="padding:4px 8px;font-size:11px">📄 JSON</button>`;
        rightPane.prepend(bar);

        bar.querySelector('#cr-btn-import-card')?.addEventListener('click', () => bar.querySelector('#cr-card-file-inp')?.click());
        bar.querySelector('#cr-card-file-inp')?.addEventListener('change', async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          try {
            let body;
            if (/\.json$/i.test(f.name) || f.type === 'application/json') {
              const txt = await f.text();
              body = { format: 'json', card: JSON.parse(txt), filename: f.name };
            } else {
              const dataUrl = await new Promise((resolve, reject) => {
                const fr = new FileReader();
                fr.onload = () => resolve(String(fr.result || ''));
                fr.onerror = reject;
                fr.readAsDataURL(f);
              });
              body = { format: 'png', pngBase64: dataUrl, filename: f.name };
            }
            const r = await fetch('/api/chatrooms/personas/import-card', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body)
            });
            const j = await r.json();
            if (!r.ok || !j.ok) throw new Error(j.error || 'Import failed');
            notify(isEn ? `Imported persona card: ${j.persona?.id}` : `已导入角色卡「${j.persona?.name?.zh || j.persona?.id}」`);
            window.HaGemiChatroom?.refresh();
          } catch (err) {
            notify(err.message, 'err');
          } finally {
            e.target.value = '';
          }
        });
        const doExport = (fmt) => {
          const pid = bar.querySelector('#cr-sel-export-card')?.value;
          if (!pid) return;
          window.open(`/api/chatrooms/personas/${encodeURIComponent(pid)}/export-card?format=${fmt}`, '_blank');
        };
        bar.querySelector('#cr-btn-export-png')?.addEventListener('click', () => doExport('png'));
        bar.querySelector('#cr-btn-export-json')?.addEventListener('click', () => doExport('json'));
      }
    }
  }

  /* ===== 3. Global Image Lightbox ===== */
  function ensureLightbox() {
    let lb = document.getElementById('cr-img-lightbox');
    if (!lb) {
      lb = document.createElement('div');
      lb.id = 'cr-img-lightbox';
      lb.className = 'cr-lightbox';
      lb.innerHTML = '<img id="cr-img-lightbox-img" alt="preview" />';
      lb.addEventListener('click', () => lb.classList.remove('open'));
      document.body.appendChild(lb);
    }
    return lb;
  }

  document.addEventListener('click', (e) => {
    const img = e.target.closest && e.target.closest('img[data-cr-lightbox]');
    if (!img) return;
    const lb = ensureLightbox();
    lb.querySelector('#cr-img-lightbox-img').src = img.src;
    lb.classList.add('open');
  });

  if (window.HagemiApp) {
    window.HagemiApp.on('chatroom:rendered', injectRoundtableAndCards);
    window.HagemiApp.on('chatroom:messages', injectRoundtableAndCards);
  }
})();
