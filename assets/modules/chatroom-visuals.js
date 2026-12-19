/* assets/modules/chatroom-visuals.js — HaGemi Portrait Avatars, Mini Roundtable SVG (real portraits), Stance Bar, Paste-Image Lightbox & SillyTavern Card UI */
(function () {
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const notify = (msg, kind) => { if (typeof window.toast === 'function') window.toast(msg, kind || 'ok'); };

  /* ===== 1. Builtin Persona -> branding/ HaGemi Portrait Map (zero new image weight) ===== */
  const PERSONA_AVATARS = {
    'persona-architect': '/branding/engineering/engineering-software-architect.jpg',
    'persona-skeptic': '/branding/engineering/engineering-code-reviewer.jpg',
    'persona-operator': '/branding/engineering/engineering-sre.jpg',
    'persona-pragmatist': '/branding/engineering/engineering-rapid-prototyper.jpg',
    'persona-devil-advocate': '/branding/engineering/engineering-threat-detection-engineer.jpg',
    'persona-economist': '/branding/engineering/engineering-finops-engineer.jpg',
    'persona-synthesizer': '/branding/engineering/engineering-multi-agent-systems-architect.jpg',
    'persona-gemini-catgirl': '/branding/engineering/engineering-ai-engineer.jpg',
    'persona-snarky-friend': '/branding/marketing/marketing-social-media-strategist.jpg',
    'persona-warm-listener': '/branding/support/support-support-responder.jpg',
    'persona-wild-dreamer': '/branding/design/design-whimsy-injector.jpg',
    'persona-encyclopedia': '/branding/academic/academic-historian.jpg',
    'persona-zen-philosopher': '/branding/academic/academic-psychologist.jpg'
  };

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
    if (id.includes('red') || id.includes('devil') || id.includes('critic') || id.includes('audit') || id.includes('snark')) return 'redteam';
    if (id.includes('prag') || id.includes('impl') || id.includes('eng') || id.includes('code')) return 'pragmatist';
    if (id.includes('crea') || id.includes('idea') || id.includes('brain') || id.includes('wild') || id.includes('dream')) return 'creative';
    if (id.includes('skep') || id.includes('qa') || id.includes('test')) return 'skeptic';
    if (id.includes('pm') || id.includes('prod') || id.includes('plan')) return 'pm';
    if (id.includes('sec') || id.includes('guard') || id.includes('operator') || id.includes('sre')) return 'security';
    if (id.includes('phil') || id.includes('psy') || id.includes('think') || id.includes('zen') || id.includes('encycl')) return 'philosopher';
    if (id.includes('comp') || id.includes('friend') || id.includes('warm') || id.includes('cat') || id.includes('listen')) return 'companion';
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

  function resolveAvatarUrl(opts) {
    const { avatarUrl, personaId, persona, member } = opts || {};
    const direct = String(avatarUrl || '').trim();
    if (direct) return direct;
    const p = persona && typeof persona === 'object' ? persona : null;
    const pUrl = p ? String(p.avatarUrl || '').trim() : '';
    if (pUrl) return pUrl;
    const pid = String(personaId || p?.id || member?.personaId || '').trim();
    if (pid && PERSONA_AVATARS[pid]) return PERSONA_AVATARS[pid];
    const lib = window._HAGEMI_AVATAR_LIBRARY && window._HAGEMI_AVATAR_LIBRARY.avatars ? window._HAGEMI_AVATAR_LIBRARY.avatars : null;
    if (lib) {
      const exId = String(member?.expertId || member?.expertSnapshot?.id || '').trim();
      if (exId && lib[exId]) return lib[exId];
      if (pid && lib[pid]) return lib[pid];
    }
    return '';
  }

  window.HagemiVisuals = {
    getPersonaSvg,
    resolveAvatarUrl,
    PERSONA_AVATARS,
    buildRoundtableSvg,
    bindPngDropToSeat,
    injectRoundtableAndCards
  };

  /* ===== 2. Mini Roundtable SVG (real portraits via clipPath) + Stance Spectrum Bar ===== */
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

  function buildRoundtableSvg(room, messages, personas) {
    const members = (room?.members || []).filter(m => !m.muted).slice(0, 8);
    const W = 260, H = 128, cx = 130, cy = 64, rx = 92, ry = 42;
    const lastMsg = [...(messages || [])].reverse().find(m => m.role !== 'user' && m.senderType !== 'user');
    const lastMid = lastMsg?.memberId || '';
    const blindUnrevealed = Boolean(room?.rules?.blindRound1 && !room?.state?.blindRevealed);
    const roomKey = String(room?.id || 'room').replace(/[^a-zA-Z0-9_-]/g, '').slice(-8) || 'room';
    const pList = Array.isArray(personas) ? personas : [];

    const defs = [];
    const nodes = members.map((m, i) => {
      const mid = m.memberId || m.id;
      const ang = (Math.PI * 2 * i) / Math.max(1, members.length) - Math.PI / 2;
      const x = Number((cx + rx * Math.cos(ang)).toFixed(1));
      const y = Number((cy + ry * Math.sin(ang)).toFixed(1));
      const active = mid === lastMid;
      const pObj = pList.find(x => x && x.id === m.personaId);
      const col = esc(m.color || pObj?.color || '#6366f1');
      const url = resolveAvatarUrl({ avatarUrl: m.avatarUrl, personaId: m.personaId || pObj?.id, persona: pObj, member: m });
      const short = esc(String(m.displayName || mid).slice(0, 2)).toUpperCase();
      const clipId = `rtc_${roomKey}_${i}`;
      let nodeBody;
      if (url) {
        defs.push(`<clipPath id="${clipId}"><rect x="${x - 14}" y="${y - 14}" width="28" height="28" rx="9" /></clipPath>`);
        nodeBody = `<image href="${esc(url)}" x="${x - 14}" y="${y - 14}" width="28" height="28" preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})" />
          <rect x="${x - 14}" y="${y - 14}" width="28" height="28" rx="9" fill="none" stroke="${col}" stroke-width="1.6" />`;
      } else {
        nodeBody = `<rect x="${x - 14}" y="${y - 14}" width="28" height="28" rx="9" fill="${col}" />
          <text x="${x}" y="${(y + 3.5).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="#fff">${short}</text>`;
      }
      return `
        <g>
          <title>${esc(m.displayName || mid)}</title>
          ${active ? `<rect class="cr-rt-ring" x="${x - 18}" y="${y - 18}" width="36" height="36" rx="12" fill="none" stroke="var(--cyan)" stroke-width="2" />` : ''}
          ${nodeBody}
        </g>`;
    }).join('');

    const blindOverlay = blindUnrevealed ? `
      <g>
        <rect x="8" y="8" width="${W - 16}" height="${H - 16}" rx="16" fill="var(--glass-hi)" opacity="0.74" />
        <rect x="8" y="8" width="${W - 16}" height="${H - 16}" rx="16" fill="none" stroke="var(--warn)" stroke-width="1.2" stroke-dasharray="4 4" />
        <text x="${cx}" y="${cy - 2}" text-anchor="middle" font-size="14">🔒</text>
        <text x="${cx}" y="${cy + 14}" text-anchor="middle" font-size="9.5" fill="var(--warn)">${esc(room?.__isEn ? 'Blind round sealed' : '盲答密封中 · 等待揭牌')}</text>
      </g>` : '';

    return `
      <svg class="cr-rt-svg" viewBox="0 0 ${W} ${H}" width="230" height="113" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Mini Roundtable">
        <defs>${defs.join('')}</defs>
        <ellipse cx="${cx}" cy="${cy}" rx="66" ry="26" fill="var(--brand-soft)" stroke="var(--border)" stroke-dasharray="4 4" />
        <text x="${cx}" y="${cy + 3.5}" text-anchor="middle" font-size="9.5" fill="var(--sub)">${members.length} ${esc(room?.__isEn ? 'seats' : '席圆桌')}</text>
        ${nodes}
        ${blindOverlay}
      </svg>`;
  }

  /** SillyTavern PNG/JSON character card drag & drop -> import persona + seat directly in current room */
  function bindPngDropToSeat(root, getRoomFn, isEn) {
    if (!root) return;
    if (!root.dataset.pngDropBound) {
      root.dataset.pngDropBound = '1';
      let overlay = root.querySelector('#cr-drop-overlay');
      if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'cr-drop-overlay';
        overlay.className = 'cr-drop-overlay';
        if (!root.style.position) root.style.position = 'relative';
        root.appendChild(overlay);
      }
      root.addEventListener('dragover', (e) => {
        const items = Array.from(e.dataTransfer?.items || []);
        if (!items.some(it => it.kind === 'file')) return;
        e.preventDefault();
        overlay.classList.add('active');
      });
      root.addEventListener('dragleave', (e) => {
        if (!root.contains(e.relatedTarget)) overlay.classList.remove('active');
      });
      root.addEventListener('drop', async (e) => {
        overlay.classList.remove('active');
        const files = Array.from(e.dataTransfer?.files || []);
        const file = files.find(f => /\.png$/i.test(f.name) || f.type === 'image/png' || /\.json$/i.test(f.name) || f.type === 'application/json');
        if (!file) return;
        e.preventDefault();
        try {
          let body;
          if (/\.json$/i.test(file.name) || file.type === 'application/json') {
            body = { format: 'json', card: JSON.parse(await file.text()), filename: file.name };
          } else {
            const pngBase64 = await new Promise((res, rej) => {
              const fr = new FileReader();
              fr.onload = () => res(String(fr.result || ''));
              fr.onerror = rej;
              fr.readAsDataURL(file);
            });
            body = { format: 'png', pngBase64, filename: file.name };
          }
          const r = await fetch('/api/chatrooms/personas/import-card', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
          });
          const imp = await r.json().catch(() => ({}));
          if (!r.ok || !imp?.ok || !imp.persona) return notify(imp?.error || (isEn ? 'Card import failed' : '角色卡导入失败'), 'err');
          const room = typeof getRoomFn === 'function' ? getRoomFn() : null;
          const p = imp.persona;
          if (room?.id) {
            const mid = 'm_' + Date.now().toString(36);
            const newMember = {
              id: mid,
              memberId: mid,
              displayName: (p.name && (p.name.zh || p.name.en)) || p.id,
              personaId: p.id,
              avatarUrl: p.avatarUrl || '',
              color: p.color || '#818cf8',
              muted: false
            };
            const pr = await fetch(`/api/chatrooms/${encodeURIComponent(room.id)}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ members: [...(room.members || []), newMember] })
            });
            if (!pr.ok) throw new Error(isEn ? 'Failed to seat into room' : '加入房间失败');
          }
          notify(isEn ? `Imported card and seated: ${(p.name && (p.name.en || p.name.zh)) || p.id}` : `已导入角色卡「${(p.name && (p.name.zh || p.name.en)) || p.id}」并加入当前圆桌`);
          if (window.HaGemiChatroom?.reloadActive) await window.HaGemiChatroom.reloadActive();
          else window.HaGemiChatroom?.refresh?.();
        } catch (err) {
          notify(String(err?.message || err), 'err');
        }
      });
    }
    const overlay = root.querySelector('#cr-drop-overlay');
    if (overlay) {
      overlay.innerHTML = `<div style="font-size:26px">🃏</div><div style="font-weight:700">${isEn ? 'Drop SillyTavern PNG / JSON Character Card to Join Roundtable' : '松手即可导入 SillyTavern 角色卡并直接入座圆桌'}</div>`;
    }
  }

  function injectRoundtableAndCards(payload) {
    const { root, room, messages, personas, rightTab, isEn } = payload || {};
    if (!root || !room) return;
    if (room && typeof room === 'object') room.__isEn = Boolean(isEn);

    // SillyTavern PNG/JSON drop-to-seat overlay on the chatroom root
    bindPngDropToSeat(root, () => room, Boolean(isEn));

    // 清理旧版插入在消息流上方的圆桌条，统一收拢进顶栏下拉抽屉
    root.querySelectorAll('#cr-roundtable-strip').forEach(el => el.remove());

    // A. Mini Roundtable + Stance Spectrum mounted inside #cr-rt-drawer
    const rtMount = root.querySelector('#cr-roundtable-mount');
    if (rtMount) {
      rtMount.innerHTML = buildRoundtableSvg(room, messages, personas);
    }
    const stanceMount = root.querySelector('#cr-stance-mount');
    if (stanceMount) {
      const st = computeStanceCounts(messages);
      const pPro = Math.round((st.pro / st.total) * 100);
      const pMid = Math.round((st.mid / st.total) * 100);
      const pCon = Math.max(0, 100 - pPro - pMid);
      const activeCount = (room?.members || []).filter(m => !m.muted).length;
      stanceMount.innerHTML = `
        <div class="cr-stance-title">
          <span>🪑 ${isEn ? 'Live Stance Spectrum (recent 12 replies)' : '实时立场光谱（近期发言）'}</span>
          <span style="color:var(--indigo)">${activeCount} ${isEn ? 'seats' : '席在线'}</span>
        </div>
        <div class="cr-stance-bar">
          <div class="cr-stance-pro" style="width:${pPro}%"></div>
          <div class="cr-stance-mid" style="width:${pMid}%"></div>
          <div class="cr-stance-con" style="width:${pCon}%"></div>
        </div>
        <div class="cr-stance-legend">
          <span style="color:var(--ok)">● ${isEn ? 'Support' : '支持'} ${pPro}%</span>
          <span style="color:var(--indigo)">● ${isEn ? 'Neutral' : '中立补充'} ${pMid}%</span>
          <span style="color:var(--err)">● ${isEn ? 'Challenge' : '红队质疑'} ${pCon}%</span>
        </div>`;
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
