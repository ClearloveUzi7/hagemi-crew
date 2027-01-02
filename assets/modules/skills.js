// Extracted from stitu_console.html (Wave 3): Skills Marketplace

/* ===== 域 4：Skills 市场 (agenticskills.io · 多分类聚合 + 模型翻译中文检索) ===== */
let LAST_SKILLS_LIST = [];
let SKILL_CN_TRANS = {};
let SKILL_DOMAINS = [];
function seedSkillZh(list) {
  for (const s of (list || [])) {
    if (s && s.slug && s.descriptionZh && !SKILL_CN_TRANS[s.slug]) SKILL_CN_TRANS[s.slug] = s.descriptionZh;
  }
}
// ===== Skill 注入预算仪表盘（53,200 字符） =====
async function refreshSkillBudgetBar() {
  const box = document.getElementById('skill-budget-bar');
  if (!box) return;
  try {
    const cwd = (document.getElementById('flow-cwd')?.value || '').trim();
    const qs = cwd ? '?projectRoot=' + encodeURIComponent(cwd) : '';
    const d = await API.j('/api/skills/pool/budget' + qs);
    const pct = Math.min(100, Number(d.pct) || 0);
    const color = d.level === 'critical' ? '#ef4444' : (d.level === 'warn' ? '#f59e0b' : '#10b981');
    const top = (d.items || []).slice(0, 5).map(it => {
      const sc = String(it.scope || (String(it.path || '').replace(/\\/g, '/').includes('/.agy/skills/') ? 'project' : 'global'));
      return `<span class="tag" style="font-size:10.5px;display:inline-flex;align-items:center;gap:4px" title="${esc(it.path)}">${esc(it.slug)}${it.isSymlink ? ' ↗' : ''} · ${it.estChars}<button type="button" class="btn ghost" data-budget-uninst="${esc(it.slug)}" data-budget-scope="${esc(sc)}" title="卸载此 Skill 腾出预算" style="padding:0 4px;font-size:10px;line-height:1.2;min-height:0;color:var(--err,#f87171)">×</button></span>`;
    }).join(' ');
    box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:5px">
        <span><b>Skill 注入预算估算</b>：<b style="color:${color}">${Number(d.totalChars || 0).toLocaleString()}</b> / ${Number(d.limitChars || 53200).toLocaleString()} 字符（${d.pct || 0}% · ${d.count || 0} 个）</span>
        <span class="dim" style="font-size:11px">${esc(d.note || '')}</span>
      </div>
      <div style="height:8px;border-radius:4px;overflow:hidden;background:rgba(128,138,160,0.18);margin-bottom:6px">
        <div style="height:100%;width:${pct}%;background:${color};transition:width 0.2s"></div>
      </div>
      <div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center"><span class="dim" style="font-size:11px">占用 Top 5：</span>${top || '<span class="dim">暂无</span>'}</div>`;
    box.querySelectorAll('[data-budget-uninst]').forEach(btn => {
      btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        if (btn.dataset.confirm !== '1') {
          btn.dataset.confirm = '1';
          btn.textContent = '确认×';
          return;
        }
        const slug = btn.dataset.budgetUninst || '';
        const scope = btn.dataset.budgetScope || 'global';
        btn.disabled = true;
        try {
          await API.skillsUninstall({ slug, scope, cwd });
          toast(`已卸载 [${slug}]（${scope === 'project' ? '项目' : '全局'}）`);
          await refreshSkillBudgetBar();
        } catch (err) {
          toast('卸载失败：' + (err?.message || err), 'err');
          btn.disabled = false;
          btn.textContent = '×';
          delete btn.dataset.confirm;
        }
      });
    });
  } catch (e) {
    box.innerHTML = `<span class="dim">预算检查失败：${esc(e?.message || e)}</span>`;
  }
}
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('btn-scan-installed-skills')?.addEventListener('click', refreshSkillBudgetBar);
  document.querySelector('[data-ssub="installed"]')?.addEventListener('click', () => setTimeout(refreshSkillBudgetBar, 120));
});
function updateSkillSourceSummary(r) {
  const el = $('#skills-source-summary');
  if (!el) return;
  const sc = r && r.sourceCounts;
  const isEn = typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en';
  if (sc) {
    const parts = [
      ['Anthropic', sc.anthropic],
      ['Google', sc.google],
      ['GitHub', sc.copilot],
      ['OpenAI', sc.openai],
      ['AGY', sc.antigravity],
      ['Addy', sc.addy],
      ['TLC', sc.tlc],
      ['Go', sc.samberGo],
      ['SEO', sc.illySeo],
      ['ASH', sc.ash],
      ['Awesome', sc.awesome],
      ['AgenticSkills', sc.agenticskills],
      ['skills.sh', sc.skillsSh],
      ['ClawHub', sc.clawhub],
      ['SkillForge', sc.skillforge],
      ['Custom', sc.custom],
    ].filter(([, v]) => Number(v) > 0).map(([k, v]) => `${k} ${v}`);
    el.textContent = (isEn ? 'Sources: ' : '多源聚合：')
      + (parts.length ? parts.join(' · ') : (isEn ? '0 results' : '暂无命中'))
      + (isEn ? ' (merged & deduped)' : '（已去重合并）');
  } else {
    el.textContent = isEn
      ? '15 Built-in Sources: Anthropic · Google · GitHub · OpenAI · AGY · Addy · TLC · Go · SEO · ASH · Awesome · AgenticSkills · skills.sh · ClawHub · SkillForge + Custom Taps'
      : '15 源聚合：Anthropic · Google · GitHub · OpenAI 官方 + AGY · Addy · TLC · Go · SEO · ASH · Awesome · AgenticSkills · skills.sh · ClawHub · SkillForge + 自定义订阅源';
  }
}

async function loadSkillTapsPanel() {
  const customEl = $('#tap-list-custom');
  const builtinEl = $('#tap-list-builtin');
  if (!customEl || !builtinEl) return;
  const isEn = typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en';
  try {
    const r = await fetch('/api/skills/sources').then((x) => x.json());
    const builtin = Array.isArray(r.builtin) ? r.builtin : [];
    const custom = Array.isArray(r.custom) ? r.custom : [];
    builtinEl.textContent = (isEn ? 'Built-in: ' : '内置源：') + builtin.map((b) => `${b.label} (${b.tier})`).join(' · ');
    customEl.innerHTML = custom.length
      ? custom.map((c) => `<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 8px;border:1px solid var(--border);border-radius:7px;margin-top:4px;font-size:12px">
          <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"><b>${esc(c.name)}</b> <span class="tag">${esc(c.tier || 'B')}</span> <span class="dim">${esc(c.repo || c.urls?.[0] || '')} · ${Number(c.lastCount) || 0}</span></span>
          <button class="btn ghost" data-tap-del="${esc(c.id)}" style="padding:2px 8px;font-size:11px;color:var(--err,#f87171)">${isEn ? 'Remove' : '移除'}</button>
        </div>`).join('')
      : `<div class="dim" style="font-size:11.5px">${isEn ? 'No custom tap sources yet. Enter owner/repo or https://.../index.json above.' : '暂未添加自定义订阅源，可在上方输入 owner/repo 或 https://.../index.json。'}</div>`;
    customEl.querySelectorAll('[data-tap-del]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await fetch('/api/skills/sources/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: btn.dataset.tapDel }),
          });
          toast(isEn ? 'Tap removed' : '已移除订阅源');
          loadSkillTapsPanel();
        } catch (e) { toast(e.message, 'err'); }
      });
    });
  } catch (e) {
    builtinEl.textContent = (isEn ? 'Failed to load sources: ' : '加载订阅源失败：') + e.message;
  }
}
document.addEventListener('DOMContentLoaded', () => {
  const panel = document.getElementById('skill-taps-panel');
  document.getElementById('btn-skill-taps')?.addEventListener('click', () => {
    if (!panel) return;
    const show = panel.style.display === 'none';
    panel.style.display = show ? 'block' : 'none';
    if (show) loadSkillTapsPanel();
  });
  document.getElementById('btn-skill-taps-close')?.addEventListener('click', () => {
    if (panel) panel.style.display = 'none';
  });
  document.getElementById('btn-tap-add')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget;
    const input = document.getElementById('tap-input')?.value?.trim() || '';
    const name = document.getElementById('tap-name')?.value?.trim() || '';
    const tier = document.getElementById('tap-tier')?.value || 'B';
    if (!input) { toast('请输入 owner/repo 或 https:// 索引地址', 'warn'); return; }
    btn.disabled = true;
    const old = btn.textContent;
    btn.textContent = '试拉中…';
    try {
      const r = await fetch('/api/skills/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input, name, tier }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) throw new Error(d.error || `HTTP ${r.status}`);
      toast(`已添加订阅源【${d.source?.name || input}】（收录 ${d.count} 个 Skill）`);
      document.getElementById('tap-input').value = '';
      document.getElementById('tap-name').value = '';
      loadSkillTapsPanel();
      if (typeof searchSkills === 'function') searchSkills(true);
    } catch (e) {
      toast('添加失败：' + e.message, 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = old;
    }
  });
});
async function loadSkillDomains() {
  const sel = $('#skill-domain-filter');
  if (!sel) return;
  try {
    const r = await API.skillsSfDomains();
    SKILL_DOMAINS = Array.isArray(r.domains) ? r.domains : [];
    const isEn = typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en';
    const cur = sel.value;
    sel.innerHTML = `<option value="">${isEn ? 'All Domains (SkillForge)' : '全部领域 (SkillForge)'}</option>`
      + SKILL_DOMAINS.map(d => `<option value="${esc(d.id)}">${esc((isEn ? (d.nameEn || d.name) : (d.name || d.nameEn)) || d.id)}${d.skillCount ? ` (${d.skillCount})` : ''}</option>`).join('');
    if (cur && SKILL_DOMAINS.some(d => d.id === cur)) sel.value = cur;
  } catch {}
}

// ── 技能使用状态徽章（「正在用」「今天用过」「昨天用过」「N 天前用过」，超 30 天不写）与更新时间徽章 ──
const SKILL_USAGE_LOCAL = { activeSlugs: new Set(), lastUsedAt: {} };

function formatSkillUsageBadge(item, isEn) {
  if (!item || !item.slug) return '';
  const slug = String(item.slug).trim();
  const inUse = Boolean(item.inUse || SKILL_USAGE_LOCAL.activeSlugs.has(slug));
  if (inUse) {
    return `<span class="tag ok" data-usage-slug="${esc(slug)}" title="${isEn ? 'Currently injected in active session rules' : '当前已注入并激活在会话规则中'}">${isEn ? 'In use' : '正在用'}</span>`;
  }
  const ts = Number(SKILL_USAGE_LOCAL.lastUsedAt[slug] || item.lastUsedAt) || 0;
  if (!ts) return '';
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const d = new Date(ts);
  const usedDayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((todayStart - usedDayStart) / 86400000);
  if (dayDiff > 30) return '';
  let label = '';
  if (dayDiff <= 0) label = isEn ? 'Used today' : '今天用过';
  else if (dayDiff === 1) label = isEn ? 'Used yesterday' : '昨天用过';
  else label = isEn ? `Used ${dayDiff}d ago` : `${dayDiff} 天前用过`;
  const exact = d.toISOString().slice(0, 10);
  return `<span class="tag ice" data-usage-slug="${esc(slug)}" title="${isEn ? `Last used: ${exact}` : `最近使用：${exact}`}">${label}</span>`;
}

function formatSkillUpdatedBadge(updatedAt, isEn, idxAttr = '') {
  const s = String(updatedAt || '').trim().slice(0, 10);
  const attr = idxAttr ? ` data-updated-idx="${idxAttr}"` : '';
  if (!s) {
    return idxAttr ? `<span class="tag"${attr} style="display:none;white-space:nowrap"></span>` : '';
  }
  const d = new Date(s + 'T00:00:00Z');
  if (!Number.isFinite(d.getTime())) {
    return idxAttr ? `<span class="tag"${attr} style="display:none;white-space:nowrap"></span>` : '';
  }
  const ageDays = Math.max(0, Math.floor((Date.now() - d.getTime()) / 86400000));
  let label = '';
  if (ageDays <= 0) label = isEn ? 'Updated today' : '今天更新';
  else if (ageDays < 30) label = isEn ? `Updated ${ageDays}d ago` : `${ageDays}天前更新`;
  else if (ageDays < 365) label = isEn ? `Updated ${Math.floor(ageDays / 30)}mo ago` : `${Math.floor(ageDays / 30)}个月前更新`;
  else label = isEn ? `Updated ${Math.floor(ageDays / 365)}y ago` : `${Math.floor(ageDays / 365)}年前更新`;
  const isStale = ageDays >= 180;
  const isVeryStale = ageDays >= 365;
  if (isVeryStale) label += isEn ? ' · Stale' : ' · 较久未更新';
  const cls = isStale ? 'tag warn' : 'tag';
  const tip = isStale
    ? (isEn ? `Last updated: ${s} (over 6 months ago — verify compatibility)` : `最后更新：${s}（已超过 6 个月未更新，使用前请确认是否仍适用）`)
    : (isEn ? `Last updated: ${s}` : `最后更新：${s}`);
  return `<span class="${cls}"${attr} title="${esc(tip)}" style="display:inline-flex;align-items:center;white-space:nowrap">🕒 ${esc(label)}</span>`;
}

function markSkillUsedLocal(slug, { active = false, syncServer = true } = {}) {
  const key = String(slug || '').trim();
  if (!key) return;
  const now = Date.now();
  SKILL_USAGE_LOCAL.lastUsedAt[key] = now;
  if (active) SKILL_USAGE_LOCAL.activeSlugs.add(key);
  for (const s of LAST_SKILLS_LIST) {
    if (s && s.slug === key) {
      s.lastUsedAt = now;
      if (active) s.inUse = true;
    }
  }
  const isEn = typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en';
  const html = formatSkillUsageBadge({ slug: key, inUse: active || SKILL_USAGE_LOCAL.activeSlugs.has(key), lastUsedAt: now }, isEn);
  document.querySelectorAll(`[data-usage-slot="${CSS.escape(key)}"]`).forEach(slot => {
    slot.innerHTML = html;
  });
  if (syncServer && typeof API !== 'undefined' && typeof API.skillsMarkUsed === 'function') {
    API.skillsMarkUsed(key).catch(() => {});
  }
}

// 卡片简介 HTML：中文优先（内置译文），英文小字备查
function skillDescHtml(s) {
  const isEn = (typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en');
  if (!s) return '<span class="dim">' + (isEn ? 'Loading description…' : '简介获取中…') + '</span>';
  const zh = SKILL_CN_TRANS[s.slug] || s.descriptionZh || '';
  const en = s.description || '';
  // 英文模式：只显示英文简介（不附中文、不重复英文小字）
  if (isEn) {
    return en
      ? `<div style="color:var(--txt);line-height:1.5">${esc(en)}</div>`
      : '<span class="dim">No description</span>';
  }
  // 中文模式：以完整中文为主；无译文时先显示英文并提示译文生成中（不重复英文大段）
  const main = zh || en;
  if (!main) {
    if (s._descLoaded) {
      return '<span class="dim" style="opacity:.8">暂无公开简介，点击卡片可查看 SKILL.md</span>';
    }
    return '<span class="dim">简介获取中…</span>';
  }
  if (zh) {
    return `<div title="${esc(en ? (zh + '\n\n[English]\n' + en) : zh)}" style="color:var(--txt);line-height:1.55;word-break:break-word">${esc(zh)}</div>`;
  }
  return `<div title="${esc(en)}" style="color:var(--sub);line-height:1.5;word-break:break-word">${esc(en)}</div><div class="dim" style="font-size:10.5px;margin-top:3px;opacity:.75">中文译文后台生成中，点击卡片可立即模型精译…</div>`;
}

// 本地收藏 & 自定义导入持久化
const FAV_SKILLS_KEY = 'stitu_fav_skills_v1';
let FAV_SKILLS_LIST = (() => {
  try { return JSON.parse(localStorage.getItem(FAV_SKILLS_KEY) || '[]') || []; } catch { return []; }
})();
function saveFavSkills() {
  try { localStorage.setItem(FAV_SKILLS_KEY, JSON.stringify(FAV_SKILLS_LIST)); } catch {}
  const b = $('#skill-fav-badge');
  if (b) b.textContent = String(FAV_SKILLS_LIST.length);
}
function isFavSkill(slug) {
  return FAV_SKILLS_LIST.some(x => x.slug === slug);
}
function toggleFavSkill(skillObj) {
  if (!skillObj || !skillObj.slug) return false;
  const idx = FAV_SKILLS_LIST.findIndex(x => x.slug === skillObj.slug);
  let added = false;
  if (idx >= 0) {
    FAV_SKILLS_LIST.splice(idx, 1);
  } else {
    FAV_SKILLS_LIST.unshift({
      id: skillObj.id || `${skillObj.source || 'custom'}/${skillObj.slug}`,
      slug: skillObj.slug,
      name: skillObj.name || skillObj.slug,
      source: skillObj.source || 'custom',
      sfId: skillObj.sfId || '',
      description: skillObj.description || '',
      descriptionZh: skillObj.descriptionZh || '',
      installs: skillObj.installs ?? null,
      stars: skillObj.stars ?? null,
      rating: skillObj.rating ?? null,
      ratingCount: skillObj.ratingCount ?? 0,
      domain: skillObj.domain || '',
      tier: skillObj.tier || '',
      url: skillObj.url || '',
      githubUrl: skillObj.githubUrl || skillRepoUrl(skillObj),
      custom: !!skillObj.custom,
    });
    added = true;
  }
  saveFavSkills();
  return added;
}

function skillWakeText(slug, source) {
  const isEn = typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en';
  if (isEn) return source ? `Use skill @${slug} (source ${source}) to help with the current task.` : `Use skill @${slug} to help with the current task.`;
  return source ? `使用技能 @${slug}（来源 ${source}）协助执行当前任务。` : `使用技能 @${slug} 协助执行当前任务。`;
}

// 统一「注入会话」入口：须在点击事件同步栈内调用（内部先同步写剪贴板，再等后端）
async function injectSkillToSession(opts = {}) {
  const { slug, source = '', sfId = '', cwd = '', eco = '', local = false, button = null, toastSuccess = true, fallbackDesc = '' } = opts;
  const isEn = typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en';
  const displaySource = local ? '' : source;
  const wakeText = skillWakeText(slug, displaySource);
  const clipPromise = copyToClipboard(wakeText);
  const insertPromise = typeof tryInsertToComposer === 'function' ? tryInsertToComposer(wakeText) : Promise.resolve(false);
  const oldLabel = button ? button.textContent : '';
  if (button) {
    button.disabled = true;
    button.textContent = isEn ? 'Injecting…' : '注入中…';
  }
  try {
    const payload = {
      slug,
      source: local ? 'local' : source,
      sfId,
      scope: 'project',
      mode: 'session-inject',
      cwd: cwd || ($('#skill-target-cwd')?.value?.trim() || 'E:/AGY-Office/AGY-Tools'),
    };
    if (eco) payload.eco = eco;
    payload.fallbackDesc = String(fallbackDesc || '').slice(0, 1200);
    const res = await API.skillsInstall(payload);
    const [copied, inserted] = await Promise.all([clipPromise, insertPromise]);
    const len = Number(res?.chars || (res?.skillMd ? String(res.skillMd).length : 0)) || 0;
    const ruleId = res?.ruleId || ('skill-' + slug);
    const degraded = Boolean(res?.degraded);
    if (toastSuccess) {
      const degradeHintEn = 'remote SKILL.md unreachable — injected brief description only (not the full spec)';
      const degradeHintZh = '远端 SKILL.md 不可达，本次注入的是简略描述（非完整规范）';
      if (isEn) {
        toast(inserted
          ? `Injected ${ruleId} (${len} chars) & inserted @${slug} into chat box${degraded ? ` — ${degradeHintEn}` : ''}`
          : (copied
            ? `Injected rule ${ruleId} (${len} chars) & copied @${slug}${degraded ? ` — ${degradeHintEn}` : ''}`
            : `Injected rule ${ruleId} (${len} chars), but clipboard copy failed — please type @${slug} manually${degraded ? ` — ${degradeHintEn}` : ''}`),
          degraded ? 'warn' : ((inserted || copied) ? undefined : 'err'));
      } else {
        toast(inserted
          ? `已注入规则 ${ruleId}（${len} 字符），并已直接将 @${slug} 插入聊天框${degraded ? ` —— ${degradeHintZh}` : ''}`
          : (copied
            ? `已注入规则 ${ruleId}（${len} 字符），并复制唤醒词 @${slug} 到剪贴板${degraded ? ` —— ${degradeHintZh}` : ''}`
            : `已注入规则 ${ruleId}（${len} 字符），但剪贴板写入失败，请手动输入 @${slug}${degraded ? ` —— ${degradeHintZh}` : ''}`),
          degraded ? 'warn' : ((inserted || copied) ? undefined : 'err'));
      }
    }
    if (typeof loadRules === 'function') loadRules();
    markSkillUsedLocal(slug, { active: true, syncServer: false });
    return { ok: true, copied, inserted, len, ruleId, degraded, res };
  } catch (e) {
    const copied = await clipPromise;
    if (toastSuccess) {
      if (isEn) {
        toast(`Inject session failed: ${e.message || e}${copied ? ' (wake prompt copied to clipboard)' : ''}`, 'err');
      } else {
        toast(`注入会话失败：${e.message || e}${copied ? '（唤醒词已复制到剪贴板）' : ''}`, 'err');
      }
    }
    return { ok: false, copied, error: e };
  } finally {
    if (button) {
      button.disabled = false;
      if (oldLabel) button.textContent = oldLabel;
    }
  }
}

let INSTALLED_SKILL_MAP = { global: new Set(), project: new Set(), globalList: [], projectList: [] };
async function scanInstalledSkills() {
  const cwd = $('#skill-target-cwd')?.value?.trim() || 'E:/AGY-Office/AGY-Tools';
  try {
    const res = await API.skillsInstalled(cwd);
    const gl = Array.isArray(res.global) ? res.global : [];
    const pj = Array.isArray(res.project) ? res.project : [];
    INSTALLED_SKILL_MAP = {
      global: new Set(gl.map(x => x.slug)),
      project: new Set(pj.map(x => x.slug)),
      globalList: gl,
      projectList: pj,
    };
    const b = $('#skill-installed-badge');
    if (b) b.textContent = String(gl.length + pj.length);
    if ($('#global-skills-cnt')) $('#global-skills-cnt').textContent = String(gl.length);
    if ($('#project-skills-cnt')) $('#project-skills-cnt').textContent = String(pj.length);
    const renderInstalledList = (list, scope) => {
      const box = $(scope === 'global' ? '#installed-global-list' : '#installed-project-list');
      if (!box) return;
      if (!list.length) {
        box.innerHTML = `<div class="muted" style="font-size:12px;padding:10px">该目录下暂未扫描到已安装的 Skill</div>`;
        return;
      }
      const isEn = typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en';
      box.innerHTML = list.map(it => {
        const usageTag = formatSkillUsageBadge(it, isEn);
        const updTag = formatSkillUpdatedBadge(it.updatedAt, isEn);
        return `
        <div style="padding:9px 10px;border:1px solid var(--border);border-radius:8px;background:var(--glass-card);display:flex;flex-direction:column;gap:5px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">
            <b style="font-size:13px">${esc(it.name || it.slug)}</b>
            <div style="display:flex;align-items:center;gap:4px;flex-wrap:wrap">
              <span data-usage-slot="${esc(it.slug)}" style="display:contents">${usageTag}</span>
              ${updTag}
              <span class="tag ${scope === 'global' ? 'ice' : 'ok'}" style="font-size:10.5px">${scope === 'global' ? '全局' : '项目'}</span>
            </div>
          </div>
          <div class="dim" style="font-family:var(--mono);font-size:10.5px;word-break:break-all">${esc(it.path)}</div>
          <div class="muted" style="font-size:12px;line-height:1.45">${esc(it.description || '本地已安装 Skill')}</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:2px">
            <button class="btn ghost" style="padding:2px 8px;font-size:11px" data-inst-view="${esc(scope)}:${esc(it.slug)}">查看 SKILL.md</button>
            <button class="btn ghost" style="padding:2px 8px;font-size:11px" data-inst-session="${esc(it.slug)}">注入会话</button>
            <button class="btn ghost" style="padding:2px 8px;font-size:11px;color:var(--err,#f87171)" data-inst-uninst="${esc(scope)}:${esc(it.slug)}">卸载</button>
          </div>
        </div>`;
      }).join('');
      box.querySelectorAll('[data-inst-view]').forEach(btn => btn.addEventListener('click', () => {
        const [sc, sl] = btn.dataset.instView.split(':');
        const hit = (sc === 'global' ? gl : pj).find(x => x.slug === sl);
        if (hit) openSkillModal({ id: hit.slug, slug: hit.slug, name: hit.name, source: hit.path, description: hit.description, _localContent: hit.content, _isLocal: true, githubUrl: hit.githubUrl || '', url: hit.url || '', sfId: hit.sfId || '' });
      }));
      box.querySelectorAll('[data-inst-session]').forEach(btn => btn.addEventListener('click', () => {
        const sl = btn.dataset.instSession;
        injectSkillToSession({ slug: sl, local: true, cwd, button: btn });
      }));
      box.querySelectorAll('[data-inst-uninst]').forEach(btn => btn.addEventListener('click', async () => {
        const [sc, sl] = btn.dataset.instUninst.split(':');
        btn.disabled = true;
        try {
          await API.skillsUninstall({ slug: sl, scope: sc, cwd });
          toast(`已从${sc === 'global' ? '全局' : '项目'}卸载 Skill [${sl}]`);
          await scanInstalledSkills();
          if (LAST_SKILLS_LIST.length) renderSkillCards();
        } catch (e) {
          toast('卸载失败: ' + e.message, 'err');
          btn.disabled = false;
        }
      }));
    };
    renderInstalledList(gl, 'global');
    renderInstalledList(pj, 'project');
  } catch {}
}

async function loadSkillsProjects() {
  const sel = $('#skill-target-cwd');
  if (!sel) return;
  try {
    const r = await API.projectsList();
    const list = Array.isArray(r.projects) ? r.projects : [];
    let customList = [];
    try { customList = JSON.parse(localStorage.getItem('stitu_custom_projects_v1') || '[]') || []; } catch {}
    const seen = new Set();
    const all = [...list, ...customList.map(p => ({ name: p.split('/').pop() || p, path: p, current: false }))].filter(p => {
      const k = (p.path || '').toLowerCase();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    if (all.length) {
      const curVal = sel.value;
      sel.innerHTML = all.map(p => `<option value="${esc(p.path)}"${p.current ? ' selected' : ''}>${esc(p.name)}${p.current ? ' (当前项目)' : ''} · ${esc(p.path)}</option>`).join('');
      if (curVal && all.some(p => p.path === curVal)) sel.value = curVal;
    }
  } catch {}
}

function formatCompactNum(n) {
  const num = Number(n);
  if (!Number.isFinite(num)) return '';
  const isEn = typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en';
  if (isEn) {
    if (num >= 1000000) return (num / 1000000).toFixed(1) + 'M';
    if (num >= 1000) return (num / 1000).toFixed(1) + 'k';
    return num.toLocaleString();
  }
  if (num >= 10000) return (num / 10000).toFixed(1) + '万';
  if (num >= 1000) return (num / 1000).toFixed(1) + 'k';
  return num.toLocaleString();
}

let MODAL_SKILL = null;
// 从 SKILL.md 原文提取 frontmatter 字段；兼容 [label](url) Markdown 链接写法
function fmFieldFromMd(md, key) {
  const m = String(md || '').match(new RegExp('^' + key + ':\\s*(.+)$', 'm'));
  if (!m) return '';
  let v = m[1].trim().replace(/^["']|["']$/g, '');
  const lm = v.match(/\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/);
  if (lm) v = lm[2] || lm[1];
  return v.trim();
}
function skillRepoUrl(s) {
  if (!s) return '';
  if (/^https?:\/\//i.test(s.githubUrl || '')) return s.githubUrl;
  if (/^[\w.-]+\/[\w.-]+$/.test(s.source || '')) return `https://github.com/${s.source}`;
  if (s.sfId || s.source === 'skillforge') return `https://skills.yangsir.net/skill/${encodeURIComponent(s.sfId || s.slug || s.id || '')}`;
  if (/^https?:\/\//i.test(s.url || '')) return s.url;
  // 本地已安装 Skill 兜底：从 SKILL.md frontmatter 提取 github / url / id
  const md = s._localContent || s._fullContent || s.content || '';
  if (md) {
    const gh = fmFieldFromMd(md, 'github');
    if (/^https?:\/\//i.test(gh)) return gh;
    const uu = fmFieldFromMd(md, 'url');
    if (/^https?:\/\//i.test(uu)) return uu;
    const fid = fmFieldFromMd(md, 'id');
    if (/^[\w.-]+$/.test(fid)) return `https://skills.yangsir.net/skill/${encodeURIComponent(fid)}`;
  }
  return '';
}
async function copySkillRepoUrlValue(url) {
  const tt = (k) => (typeof t === 'function' ? t(k) : k);
  if (!url) { toast(tt('该 Skill 暂无公开项目地址'), 'err'); return; }
  await copyWithToast(url, tt('已复制项目地址：') + url);
}
function renderSafeMarkdown(md) {
  const raw = String(md || '').replace(/\r\n?/g, '\n');
  if (!raw.trim()) return '';
  const escH = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const codeBlocks = [];
  const text = raw.replace(/```([^\n`]*)\n([\s\S]*?)```/g, (_, _lang, code) => {
    codeBlocks.push(`<pre><code>${escH(code.replace(/\n$/, ''))}</code></pre>`);
    return `\n\u0000CODE${codeBlocks.length - 1}\u0000\n`;
  });
  const inline = (s) => {
    const parts = String(s).split(/(`[^`]+`)/g);
    return parts.map(part => {
      if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) return `<code>${escH(part.slice(1, -1))}</code>`;
      return escH(part)
        .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, alt, src) => /^https?:\/\//i.test(src) ? `<a href="${escH(src)}" target="_blank" rel="noopener">🖼 ${alt || src}</a>` : (alt || ''))
        .replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, label, href) => /^(https?:\/\/|#)/i.test(href) ? `<a href="${escH(href)}" target="_blank" rel="noopener">${label}</a>` : label)
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/__([^_]+)__/g, '<strong>$1</strong>')
        .replace(/~~([^~]+)~~/g, '<del>$1</del>')
        .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    }).join('');
  };
  const lines = text.split('\n');
  const out = [];
  let i = 0;
  const isTableSep = (ln) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(ln || '');
  const splitRow = (ln) => String(ln || '').trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const codeM = line.trim().match(/^\u0000CODE(\d+)\u0000$/);
    if (codeM) { out.push(codeBlocks[Number(codeM[1])] || ''); i++; continue; }
    const hM = line.match(/^(#{1,6})\s+(.*)$/);
    if (hM) {
      const lvl = Math.min(4, hM[1].length);
      out.push(`<h${lvl}>${inline(hM[2].trim())}</h${lvl}>`);
      i++; continue;
    }
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
    if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      const head = splitRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) { rows.push(splitRow(lines[i])); i++; }
      out.push(`<table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      const quote = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) { quote.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
      out.push(`<blockquote>${quote.map(q => inline(q)).join('<br>')}</blockquote>`);
      continue;
    }
    if (/^\s*([-*+]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line);
      const items = [];
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*+]|\d+\.)\s+/, ''));
        i++;
      }
      out.push(`<${ordered ? 'ol' : 'ul'}>${items.map(it => `<li>${inline(it)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`);
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6})\s+/.test(lines[i]) && !/^\s*([-*+]|\d+\.)\s+/.test(lines[i]) && !/^\s*>\s?/.test(lines[i]) && !/^\s*([-*_])\1{2,}\s*$/.test(lines[i]) && !/^\u0000CODE\d+\u0000$/.test(lines[i].trim())) {
      if (lines[i].includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) break;
      para.push(lines[i]); i++;
    }
    if (para.length) out.push(`<p>${para.map(p => inline(p)).join('<br>')}</p>`);
    else i++;
  }
  return out.join('\n');
}
let MODAL_README = { slug: '', raw: '', translated: '', showingTranslated: false, htmlUrl: '', loading: false, source: '', error: '', translating: false };
let MODAL_UPDATES = { slug: '', data: null, loading: false };
function renderModalReadme() {
  const view = $('#sm-readme-view');
  const link = $('#sm-readme-link');
  const toggle = $('#sm-btn-toggle-readme');
  const trBtn = $('#sm-btn-translate-readme');
  if (link) {
    if (MODAL_README.htmlUrl) { link.style.display = 'inline-flex'; link.href = MODAL_README.htmlUrl; }
    else link.style.display = 'none';
  }
  if (toggle) {
    if (MODAL_README.translated) {
      toggle.style.display = 'inline-flex';
      toggle.textContent = MODAL_README.showingTranslated ? '查看原文' : '查看译文';
    } else toggle.style.display = 'none';
  }
  if (trBtn) {
    trBtn.disabled = MODAL_README.loading || MODAL_README.translating || !MODAL_README.raw;
    trBtn.textContent = MODAL_README.translating ? 'README 翻译中…' : '🤖 用模型翻译 README';
  }
  if (!view) return;
  if (MODAL_README.loading && !MODAL_README.raw) { view.innerHTML = '<div class="sm-empty">正在加载主页 README…</div>'; return; }
  if (!MODAL_README.raw) { view.innerHTML = `<div class="sm-empty">${esc(MODAL_README.error || '未找到公开 README')}</div>`; return; }
  const showTr = MODAL_README.showingTranslated && MODAL_README.translated;
  const banner = showTr ? '<div class="dim" style="font-size:10.5px;margin-bottom:6px">由所选模型按需翻译，原文未改动</div>' : '';
  view.innerHTML = banner + renderSafeMarkdown(showTr ? MODAL_README.translated : MODAL_README.raw);
}
async function loadModalReadme(s, force = false) {
  if (!s) return;
  const slug = s.slug || s.id || '';
  if (MODAL_README.slug !== slug || force) {
    MODAL_README = { slug, raw: '', translated: '', showingTranslated: false, htmlUrl: '', loading: true, source: '', error: '', translating: false };
    if (MODAL_SKILL && MODAL_SKILL.slug === slug) delete MODAL_SKILL._readmeTranslated;
  }
  MODAL_README.loading = true;
  renderModalReadme();
  const btn = $('#sm-btn-load-readme');
  if (btn) { btn.disabled = true; btn.textContent = '加载中…'; }
  try {
    const r = await API.skillsRepoReadme(s.source || '', s.slug || '', s.sfId || '', s.githubUrl || '');
    if (!MODAL_SKILL || (MODAL_SKILL.slug || MODAL_SKILL.id) !== slug) return;
    MODAL_README = {
      ...MODAL_README,
      raw: r.content || '',
      htmlUrl: r.htmlUrl || '',
      source: r.source || '',
      error: r.ok ? '' : (r.error || '未找到公开 README'),
      loading: false,
    };
  } catch (e) {
    if (!MODAL_SKILL || (MODAL_SKILL.slug || MODAL_SKILL.id) !== slug) return;
    MODAL_README.loading = false;
    MODAL_README.error = 'README 加载失败：' + (e?.message || e);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '刷新 README'; }
    renderModalReadme();
  }
}
async function translateModalReadme() {
  if (!MODAL_SKILL || !MODAL_README.raw) { toast('请先加载 README 原文', 'err'); return; }
  if (MODAL_README.translating) return;
  const picked = ($('#sm-translate-model')?.value || '').trim();
  let prov = '';
  let mod = '';
  if (picked && picked.includes('::')) {
    const idx = picked.indexOf('::');
    prov = picked.slice(0, idx); mod = picked.slice(idx + 2);
  }
  MODAL_README.translating = true;
  renderModalReadme();
  try {
    const r = await API.skillsTranslateMd({ text: MODAL_README.raw, provider: prov, model: mod, targetLang: 'zh' });
    if (r && r.translation) {
      MODAL_README.translated = r.translation;
      MODAL_README.showingTranslated = true;
      if (MODAL_SKILL) MODAL_SKILL._readmeTranslated = r.translation;
      toast('README 已用模型翻译完成（可切换查看原文 / 译文）');
    } else toast('未返回有效译文', 'err');
  } catch (e) { toast('README 翻译失败：' + (e?.message || e), 'err'); }
  finally { MODAL_README.translating = false; renderModalReadme(); }
}
function renderModalUpdates(r) {
  const view = $('#sm-updates-view');
  const link = $('#sm-releases-link');
  if (!view) return;
  const data = r || {};
  const repo = data.repo || '';
  if (link) {
    const href = repo ? `https://github.com/${repo}/releases` : (data.skillforgeUrl || '');
    if (href) { link.style.display = 'inline-flex'; link.href = href; link.textContent = repo ? '查看 Releases ↗' : '打开 SkillForge ↗'; }
    else link.style.display = 'none';
  }
  const parts = [];
  const releases = Array.isArray(data.releases) ? data.releases : [];
  const commits = Array.isArray(data.commits) ? data.commits : [];
  if (repo) parts.push(`<div class="dim" style="font-size:11px;font-family:var(--mono)">仓库：${esc(repo)}${data.updatedAt ? ` · 最近更新 ${esc(data.updatedAt)}` : ''}</div>`);
  if (releases.length) {
    parts.push(releases.map(rel => {
      const dt = rel.publishedAt ? String(rel.publishedAt).slice(0, 10) : '';
      const title = rel.url ? `<a href="${esc(rel.url)}" target="_blank" rel="noopener" style="color:var(--txt);text-decoration:none">${esc(rel.tag || rel.name)}${rel.name && rel.name !== rel.tag ? ` · ${esc(rel.name)}` : ''} ↗</a>` : esc(rel.tag || rel.name || 'Release');
      return `<div class="sm-release-card"><div class="sm-release-head"><b style="font-size:12px">${title}</b><span class="dim" style="font-size:10.5px">${esc(dt)}${rel.author ? ` · ${esc(rel.author)}` : ''}</span></div>${rel.body ? `<div class="sm-release-body">${esc(rel.body)}</div>` : ''}</div>`;
    }).join(''));
  } else if (repo) {
    parts.push('<div class="sm-empty">该仓库暂未发布 GitHub Release。</div>');
  }
  if (commits.length) {
    parts.push(`<div class="sm-release-card"><div class="dim" style="font-size:11px;font-weight:600;margin-bottom:4px">最近提交</div>${commits.map(c => {
      const dt = c.date ? String(c.date).slice(0, 10) : '';
      const sha = c.url ? `<a class="sm-commit-sha" href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.shortSha || String(c.sha || '').slice(0, 7))}</a>` : `<span class="sm-commit-sha">${esc(c.shortSha || '')}</span>`;
      return `<div class="sm-commit-row">${sha}<span class="sm-commit-msg">${esc(c.message || '')}</span><span class="sm-commit-date">${esc(dt)}</span></div>`;
    }).join('')}</div>`);
  }
  const sf = data.sfMeta;
  if (!releases.length && !commits.length) {
    if (sf && (sf.version || sf.updatedAt)) {
      parts.push(`<div class="sm-release-card"><div class="sm-release-head"><b>SkillForge 版本：${esc(sf.version || '-')}</b><span class="dim">更新 ${esc(String(sf.updatedAt || '').slice(0, 10) || '-')}</span></div><div class="dim" style="font-size:11.5px;margin-top:4px">安装 ${Number(sf.installCount || 0).toLocaleString()} 次${sf.rating ? ` · 评分 ★ ${Number(sf.rating).toFixed(1)} (${sf.ratingCount || 0})` : ''}${sf.githubUrl ? ` · <a href="${esc(sf.githubUrl)}" target="_blank" rel="noopener">GitHub 仓库 ↗</a>` : ''}</div></div>`);
    } else {
      parts.push('<div class="sm-empty">暂无公开 Release / Commit 信息（可能是 SkillForge 独立收录技能）。</div>');
    }
  } else if (sf && sf.version) {
    parts.push(`<div class="dim" style="font-size:11px">SkillForge 版本：${esc(sf.version)}${sf.updatedAt ? ` · 更新 ${esc(String(sf.updatedAt).slice(0, 10))}` : ''}</div>`);
  }
  view.innerHTML = parts.join('');
}
async function loadModalUpdates(s, force = false) {
  if (!s) return;
  const slug = s.slug || s.id || '';
  MODAL_UPDATES = { slug, loading: true };
  const view = $('#sm-updates-view');
  if (view) view.innerHTML = '<div class="sm-empty">正在加载 Releases / 最近提交…</div>';
  const link = $('#sm-releases-link'); if (link) link.style.display = 'none';
  const btn = $('#sm-btn-load-updates');
  if (btn) { btn.disabled = true; btn.textContent = '加载中…'; }
  try {
    const r = await API.skillsRepoUpdates(s.source || '', s.slug || '', s.sfId || '', s.githubUrl || '');
    if (!MODAL_SKILL || (MODAL_SKILL.slug || MODAL_SKILL.id) !== slug) return;
    MODAL_UPDATES = { slug, loading: false, data: r };
    renderModalUpdates(r);
  } catch (e) {
    if (!MODAL_SKILL || (MODAL_SKILL.slug || MODAL_SKILL.id) !== slug) return;
    if (view) view.innerHTML = `<div class="sm-empty">更新页加载失败：${esc(e?.message || e)}</div>`;
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '刷新更新'; }
  }
}
function openSkillModal(s) {
  if (!s) return;
  MODAL_SKILL = s;
  const modal = $('#skill-detail-modal');
  if (!modal) return;
  $('#sm-name').textContent = s.name || s.slug;
  $('#sm-source').textContent = s.source || '-';
  const isGhRepo = /^[\w.-]+\/[\w.-]+$/.test(s.source || '');
  const ghLink = /^https?:\/\//i.test(s.githubUrl || '') ? s.githubUrl : (isGhRepo ? `https://github.com/${s.source}` : (/^https?:\/\//.test(s.url || '') ? s.url : ''));
  const ghA = $('#sm-gh-link');
  if (ghA) {
    ghA.style.display = ghLink ? 'inline-flex' : 'none';
    if (ghLink) { ghA.href = ghLink; ghA.textContent = (isGhRepo || /github\.com/i.test(ghLink)) ? 'GitHub ↗' : 'SkillForge ↗'; }
  }
  const stEl = $('#sm-stars');
  if (stEl) {
    if (typeof s.stars === 'number') { stEl.style.display = 'inline-flex'; stEl.textContent = `★ ${formatCompactNum(s.stars)}`; }
    else stEl.style.display = 'none';
  }
  const tierEl = $('#sm-tier');
  if (tierEl) {
    const tr = s.tier || 'B';
    tierEl.style.display = 'inline-flex';
    tierEl.className = `tag ${tr === 'S' ? 'warn' : (tr === 'A' ? 'ok' : '')}`;
    tierEl.textContent = `${tr}级 · ${tr === 'S' ? '精选推荐' : (tr === 'A' ? '高品质' : '功能性')}`;
  }
  const rtEl = $('#sm-rating');
  if (rtEl) {
    if (s.rating != null) {
      rtEl.style.display = 'inline-flex';
      rtEl.textContent = `★ ${Number(s.rating).toFixed(1)}${s.ratingCount ? ` (${s.ratingCount})` : ''}`;
      rtEl.title = 'SkillForge 评分';
    } else rtEl.style.display = 'none';
  }
  const dmEl = $('#sm-domain');
  if (dmEl) {
    if (s.domain) { dmEl.style.display = 'inline-flex'; dmEl.textContent = `领域: ${s.domain}`; }
    else dmEl.style.display = 'none';
  }
  const inEl = $('#sm-installs');
  if (inEl) {
    if (s.installs != null) { inEl.style.display = 'inline-flex'; inEl.textContent = `↓ ${formatCompactNum(s.installs)}`; }
    else inEl.style.display = 'none';
  }
  if ($('#sm-meta-stars')) $('#sm-meta-stars').textContent = typeof s.stars === 'number' ? Number(s.stars).toLocaleString() : '-';
  if ($('#sm-meta-forks')) $('#sm-meta-forks').textContent = '-';
  if ($('#sm-meta-updated')) $('#sm-meta-updated').textContent = '-';
  if ($('#sm-meta-license')) $('#sm-meta-license').textContent = '-';
  if ($('#sm-meta-author')) $('#sm-meta-author').textContent = s.author || (String(s.source || '').split('/')[0] || '-');
  const cliTxt = isGhRepo ? `npx skills add ${s.source} --skill ${s.slug}` : (s.url || (s.sfId ? `https://skills.yangsir.net/skill/${s.sfId}` : '-'));
  if ($('#sm-meta-cli')) $('#sm-meta-cli').textContent = cliTxt;
  if (isGhRepo) {
    API.skillsRepoMeta(s.source).then(m => {
      if (!MODAL_SKILL || MODAL_SKILL.slug !== s.slug) return;
      if ($('#sm-meta-stars')) $('#sm-meta-stars').textContent = typeof m.stars === 'number' ? Number(m.stars).toLocaleString() : '-';
      if ($('#sm-meta-forks')) $('#sm-meta-forks').textContent = typeof m.forks === 'number' ? Number(m.forks).toLocaleString() : '-';
      if ($('#sm-meta-updated')) $('#sm-meta-updated').textContent = m.updatedAt || '-';
      if ($('#sm-meta-license')) $('#sm-meta-license').textContent = m.license || '-';
      if ($('#sm-meta-author')) $('#sm-meta-author').textContent = m.owner || '-'; 
      if ($('#sm-meta-cli')) $('#sm-meta-cli').textContent = m.cliCommand || `npx skills add ${s.source}`;
    }).catch(() => {});
  }
  const zh = SKILL_CN_TRANS[s.slug] || s.descriptionZh || '';
  const en = s.description || '';
  const zhWrap = $('#sm-desc-zh-wrap');
  const hasEnText = /[a-zA-Z]{10,}/.test(en);
  if (zhWrap) zhWrap.style.display = (CUR_LANG !== 'zh' && hasEnText) ? 'none' : 'block';
  $('#sm-desc-zh').textContent = zh || '暂无中文译文（可点击右上角「用模型翻译 / 精译」立即生成）';
  $('#sm-desc-en').textContent = en || 'No English description';
  const favBtn = $('#sm-btn-fav');
  if (favBtn) favBtn.textContent = isFavSkill(s.slug) ? '♥ 已收藏' : '♡ 收藏';
  const isProj = INSTALLED_SKILL_MAP.project.has(s.slug);
  const isGlob = INSTALLED_SKILL_MAP.global.has(s.slug);
  if ($('#sm-btn-unproj')) $('#sm-btn-unproj').style.display = isProj ? 'inline-flex' : 'none';
  if ($('#sm-btn-unglob')) $('#sm-btn-unglob').style.display = isGlob ? 'inline-flex' : 'none';
  const selTransModel = $('#sm-translate-model');
  if (selTransModel) {
    const fillTransOpts = (provsList) => {
      const curVal = selTransModel.value;
      const enabled = (provsList || []).filter(p => p.enabled !== false);
      const opts = ['<option value="">跟随当前主力模型</option>'];
      enabled.forEach(p => {
        (p.models || []).slice(0, 30).forEach(m => {
          opts.push(`<option value="${esc(p.id)}::${esc(m)}">${esc(p.name || p.id)} / ${esc(m)}</option>`);
        });
      });
      selTransModel.innerHTML = opts.join('');
      if (curVal && [...selTransModel.options].some(o => o.value === curVal)) selTransModel.value = curVal;
    };
    if (Array.isArray(window._ORCH_PROVIDERS_CACHE) && window._ORCH_PROVIDERS_CACHE.length) {
      fillTransOpts(window._ORCH_PROVIDERS_CACHE);
    } else if (typeof API !== 'undefined' && API.orchState) {
      API.orchState().then(ost => {
        const provs = ost?.config?.providers || [];
        window._ORCH_PROVIDERS_CACHE = provs;
        fillTransOpts(provs);
      }).catch(() => {});
    }
  }
  const localMd = s._localContent || '';
  $('#sm-md-raw').textContent = localMd || '// 点击右上角「加载完整 SKILL.md」拉取完整技能规范原文';
  const mdMeta = $('#sm-md-meta');
  if (mdMeta) mdMeta.textContent = localMd ? `本地已安装 · ${localMd.length} 字符` : '';
  const mdBtnReset = $('#sm-btn-load-md');
  if (mdBtnReset) {
    mdBtnReset._loadReqToken = (mdBtnReset._loadReqToken || 0) + 1;
    mdBtnReset._loadToken = (mdBtnReset._loadToken || 0) + 1;
    mdBtnReset.disabled = false;
    mdBtnReset.textContent = (typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en') ? 'Load Full SKILL.md' : '加载完整 SKILL.md';
  }
  MODAL_README = { slug: s.slug || s.id || '', raw: '', translated: '', showingTranslated: false, htmlUrl: '', loading: true, source: '', error: '', translating: false };
  renderModalReadme();
  loadModalReadme(s, false);
  loadModalUpdates(s, false);
  modal.classList.add('open');
}

function renderCustomAndFavSkills() {
  saveFavSkills();
  const grid = $('#custom-fav-skills-grid');
  if (!grid) return;
  if (!FAV_SKILLS_LIST.length) {
    grid.innerHTML = `<div class="muted" style="grid-column:1/-1;padding:12px">暂无收藏或自定义导入的 Skill。可在「全网市场」卡片右上角点 ♡ 收藏，或通过上方表单导入列表外的 GitHub Skill。</div>`;
    return;
  }
  const cwd = $('#skill-target-cwd')?.value?.trim() || 'E:/AGY-Office/AGY-Tools';
  grid.innerHTML = FAV_SKILLS_LIST.map((s, idx) => `
    <div class="skill-card">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px">
        <div>
          <b style="font-size:13.5px">${esc(s.name || s.slug)}</b>
          <div class="agent-slug">${esc(s.source || 'custom')}${s.custom ? ' · 自定义' : ''}</div>
        </div>
        <button class="btn ghost" style="padding:2px 7px;font-size:12px;color:var(--err,#f87171)" data-fav-rm="${idx}" title="取消收藏">♥</button>
      </div>
      <div class="muted" style="font-size:12px;line-height:1.5">${esc(SKILL_CN_TRANS[s.slug] || s.description || '已收藏 Skill')}</div>
      <div class="skill-actions">
        <button class="btn primary" style="padding:4px 9px;font-size:11px" data-fav-act="session" data-fidx="${idx}">注入会话</button>
        <button class="btn ghost" style="padding:4px 9px;font-size:11px" data-fav-act="project" data-fidx="${idx}">装入项目</button>
        <button class="btn ghost" style="padding:4px 9px;font-size:11px" data-fav-act="global" data-fidx="${idx}">装入全局</button>
        ${skillRepoUrl(s) ? `<button class="btn ghost" style="padding:4px 9px;font-size:11px" data-fav-copy="${esc(skillRepoUrl(s))}" title="一键复制项目地址">📋 复制地址</button>` : ''}
      </div>
    </div>`).join('');
  grid.querySelectorAll('[data-fav-rm]').forEach(b => b.addEventListener('click', () => {
    FAV_SKILLS_LIST.splice(Number(b.dataset.favRm), 1);
    renderCustomAndFavSkills();
    if (LAST_SKILLS_LIST.length) renderSkillCards();
    toast('已从收藏移除');
  }));
  grid.querySelectorAll('[data-fav-copy]').forEach(b => b.addEventListener('click', () => {
    copySkillRepoUrlValue(b.dataset.favCopy || '');
  }));
  grid.querySelectorAll('[data-fav-act]').forEach(b => b.addEventListener('click', async () => {
    const s = FAV_SKILLS_LIST[Number(b.dataset.fidx)];
    if (!s) return;
    const act = b.dataset.favAct;
    const cwd = $('#skill-target-cwd')?.value?.trim() || 'E:/AGY-Office/AGY-Tools';
    if (act === 'session') {
      await injectSkillToSession({ slug: s.slug, source: s.source, sfId: s.sfId || '', cwd, local: s.source === 'local', button: b, fallbackDesc: s.description || '' });
      return;
    }
    b.disabled = true;
    try {
      const r = await API.skillsInstall({ slug: s.slug, source: s.source, sfId: s.sfId || '', scope: act === 'global' ? 'global' : 'project', mode: 'install', cwd });
      toast(`已安装至 ${r.installedPath}`);
      await scanInstalledSkills();
    } catch (e) { toast('操作失败: ' + e.message, 'err'); }
    finally { b.disabled = false; }
  }));
}

// 批量补齐每张卡的真实简介（英文来自 skills.sh 详情页，中文来自预翻译缓存）；支持代次取消与 SSE 逐张流式渲染
let _hydrateDescGen = 0;
let _hydrateDescAbort = null;
let _zhRepollTimer = 0;
async function hydrateSkillDescs() {
  const myGen = ++_hydrateDescGen;
  if (_hydrateDescAbort) {
    try { _hydrateDescAbort.abort(); } catch {}
    _hydrateDescAbort = null;
  }
  if (_zhRepollTimer) {
    clearTimeout(_zhRepollTimer);
    _zhRepollTimer = 0;
  }
  seedSkillZh(LAST_SKILLS_LIST);
  const needEnTargets = [];
  const needZhTargets = [];
  LAST_SKILLS_LIST.forEach((s, i) => {
    if (!s || !s.id) return;
    if (!s.description && !s._descLoaded) {
      needEnTargets.push({ id: s.id, idx: i, slug: s.slug });
    } else if ((s.description || s.descriptionZh) && !SKILL_CN_TRANS[s.slug]) {
      needZhTargets.push({ id: s.id, idx: i, slug: s.slug });
    }
  });
  // 缺英文简介的空卡最高优（首屏立刻出字），已有英文仅缺译文的放第二梯队
  const targets = [...needEnTargets, ...needZhTargets];
  if (!targets.length) return;
  const ctrl = new AbortController();
  _hydrateDescAbort = ctrl;
  let stillNeedZh = 0;

  const targetById = new Map();
  for (const t of targets) {
    if (!targetById.has(t.id)) targetById.set(t.id, []);
    targetById.get(t.id).push(t);
  }

  const applyOne = (id, desc, zhv) => {
    if (myGen !== _hydrateDescGen) return;
    const list = targetById.get(id) || [];
    for (const t of list) {
      const item = LAST_SKILLS_LIST[t.idx] || LAST_SKILLS_LIST.find(x => x.slug === t.slug);
      if (!item) continue;
      if (desc) item.description = desc;
      item._descLoaded = true;
      if (zhv) SKILL_CN_TRANS[t.slug] = zhv;
      else if (item.description && !SKILL_CN_TRANS[t.slug]) stillNeedZh++;
      const el = document.querySelector(`[data-desc-idx="${t.idx}"]`);
      if (el) el.innerHTML = skillDescHtml(item);
    }
  };

  const streamChunk = async (chunk) => {
    const idsParam = encodeURIComponent(chunk.map(t => t.id).join(','));
    const resp = await fetch(`/api/skills/descs/stream?ids=${idsParam}`, {
      signal: ctrl.signal,
      headers: { Accept: 'text/event-stream' },
    });
    if (!resp.ok || !resp.body || typeof resp.body.getReader !== 'function') {
      throw new Error(`stream unavailable (${resp.status})`);
    }
    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buf = '';
    const handleFrame = (rawFrame) => {
      if (myGen !== _hydrateDescGen) return;
      let ev = 'message';
      let dataStr = '';
      for (const line of rawFrame.split(/\r?\n/)) {
        if (line.startsWith('event:')) ev = line.slice(6).trim();
        else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
      }
      if (!dataStr) return;
      try {
        const payload = JSON.parse(dataStr);
        if (ev === 'batch' && Array.isArray(payload.items)) {
          for (const it of payload.items) applyOne(it.id, it.desc || '', it.zh || '');
        } else if (ev === 'item' && payload.id) {
          applyOne(payload.id, payload.desc || '', payload.zh || '');
        }
      } catch { /* 忽略半截帧 */ }
    };
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (myGen !== _hydrateDescGen) {
        reader.cancel().catch(() => {});
        return;
      }
      buf += decoder.decode(value, { stream: true });
      const parts = buf.split(/\r?\n\r?\n/);
      buf = parts.pop() || '';
      for (const frame of parts) handleFrame(frame);
    }
    if (buf.trim()) handleFrame(buf);
  };

  const fallbackChunk = async (chunk) => {
    const r = await API.skillDescs(chunk.map(t => t.id));
    if (myGen !== _hydrateDescGen) return;
    const descs = r.descs || {};
    const zh = r.zh || {};
    for (const t of chunk) applyOne(t.id, descs[t.id] || '', zh[t.id] || '');
  };

  try {
    // 每次最多 40 张走 SSE 流式逐张渲染（先扫空卡，再补译文）
    const STREAM_BATCH = 40;
    for (let k = 0; k < targets.length; k += STREAM_BATCH) {
      if (myGen !== _hydrateDescGen || ctrl.signal.aborted) break;
      const chunk = targets.slice(k, k + STREAM_BATCH);
      try {
        await streamChunk(chunk);
      } catch (e) {
        if (myGen !== _hydrateDescGen || ctrl.signal.aborted || e?.name === 'AbortError') break;
        // 降级为小批并行，避免 12 张绑定互相卡死
        for (let j = 0; j < chunk.length; j += 6) {
          if (myGen !== _hydrateDescGen || ctrl.signal.aborted) break;
          try { await fallbackChunk(chunk.slice(j, j + 6)); } catch { /* 单批失败继续 */ }
        }
      }
    }
  } finally {
    if (_hydrateDescAbort === ctrl) _hydrateDescAbort = null;
  }
  // 首次打开时译文可能还在后台烘焙：约 3 秒后再拉一次缓存（幂等、只对缺失项）
  if (myGen === _hydrateDescGen && stillNeedZh && !_zhRepollTimer) {
    _zhRepollTimer = setTimeout(() => {
      _zhRepollTimer = 0;
      if (myGen !== _hydrateDescGen) return;
      const miss = LAST_SKILLS_LIST.filter(s => s.description && !SKILL_CN_TRANS[s.slug]).slice(0, 40);
      if (miss.length) hydrateSkillDescs();
    }, 3000);
  }
}

let _hydrateStarsGen = 0;
async function hydrateSkillStars() {
  const myGen = ++_hydrateStarsGen;
  const repos = [...new Set(LAST_SKILLS_LIST.filter(s => (typeof s.stars !== 'number' || !s.updatedAt) && /^[\w.-]+\/[\w.-]+$/.test(s.source || '')).map(s => s.source))];
  if (!repos.length) return;
  const isEn = typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en';
  for (let k = 0; k < repos.length; k += 30) {
    if (myGen !== _hydrateStarsGen) return;
    const chunk = repos.slice(k, k + 30);
    try {
      const r = await API.skillsStars(chunk);
      if (myGen !== _hydrateStarsGen) return;
      const stMap = r.stars || {};
      const updMap = r.updatedAt || {};
      LAST_SKILLS_LIST.forEach((s, idx) => {
        if (typeof stMap[s.source] === 'number') {
          s.stars = stMap[s.source];
          const el = document.querySelector(`[data-star-idx="${idx}"]`);
          if (el) {
            el.style.display = 'inline-flex';
            el.textContent = `★ ${formatCompactNum(s.stars)}`;
            el.title = `GitHub Star: ${Number(s.stars).toLocaleString()}`;
          }
        }
        if (updMap[s.source]) {
          s.updatedAt = updMap[s.source];
          const uel = document.querySelector(`[data-updated-idx="${idx}"]`);
          if (uel) {
            const tmp = document.createElement('div');
            tmp.innerHTML = formatSkillUpdatedBadge(s.updatedAt, isEn, String(idx));
            if (tmp.firstElementChild) uel.replaceWith(tmp.firstElementChild);
          }
        }
      });
    } catch {}
  }
}

function renderSkillCards() {
  const box = $('#skills-results');
  if (!LAST_SKILLS_LIST.length) return;
  const tierFilter = $('#skill-tier-filter')?.value || '';
  const sortMode = $('#skill-sort')?.value || 'installs';
  const tierRank = { S: 3, A: 2, B: 1 };
  let viewList = LAST_SKILLS_LIST.map((s, idx) => ({ s, idx }));
  if (tierFilter) viewList = viewList.filter(x => (x.s.tier || 'B') === tierFilter);
  if (sortMode === 'stars') {
    viewList.sort((a, b) => (Number(b.s.stars) || 0) - (Number(a.s.stars) || 0));
  } else if (sortMode === 'tier') {
    viewList.sort((a, b) => (tierRank[b.s.tier || 'B'] || 0) - (tierRank[a.s.tier || 'B'] || 0) || (Number(b.s.installs) || 0) - (Number(a.s.installs) || 0));
  } else {
    viewList.sort((a, b) => (Number(b.s.installs) || 0) - (Number(a.s.installs) || 0));
  }
  const cntTag = $('#skills-count-tag');
  if (cntTag) cntTag.textContent = `共 ${viewList.length} 个结果`;
  if (!viewList.length) {
    box.innerHTML = `<div class="muted" style="grid-column:1/-1;padding:12px">当前筛选条件下暂无结果</div>`;
    return;
  }
  box.innerHTML = viewList.map(({ s, idx: _i }) => {
    const desc = SKILL_CN_TRANS[s.slug] || s.descriptionZh || s.description || '';
    const isGhRepo = /^[\w.-]+\/[\w.-]+$/.test(s.source || '');
    const ghLink = isGhRepo ? `https://github.com/${s.source}` : '';
    const titleHref = ghLink || (/^https?:\/\//.test(s.url || '') ? s.url : '');
    const faved = isFavSkill(s.slug);
    const hasProj = INSTALLED_SKILL_MAP.project.has(s.slug);
    const hasGlob = INSTALLED_SKILL_MAP.global.has(s.slug);
    const isEn = typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en';
    const tr = s.tier || 'B';
    const trCls = tr === 'S' ? 'warn' : (tr === 'A' ? 'ok' : '');
    const trLabel = isEn ? `Tier ${tr}` : `${tr}级`;
    const trTitle = isEn ? (tr === 'S' ? 'Tier S · Featured' : (tr === 'A' ? 'Tier A · High Quality' : 'Tier B · Functional')) : (tr === 'S' ? 'S级 · 精选推荐' : (tr === 'A' ? 'A级 · 高品质' : 'B级 · 功能性'));
    const srcs = Array.isArray(s.sources) ? s.sources : [];
    const hasAg = srcs.includes('antigravity') || s.source === 'rmyndharis/antigravity-skills';
    const hasAddy = srcs.includes('addy') || s.source === 'addyosmani/agent-skills';
    const hasTlc = srcs.includes('tlc') || s.source === 'tech-leads-club/agent-skills';
    const hasSamberGo = srcs.includes('samberGo') || s.source === 'samber/cc-skills-golang';
    const hasIllySeo = srcs.includes('illySeo') || s.source === 'Illyism/seo-skills';
    const hasAnthropic = srcs.includes('anthropic') || s.source === 'anthropics/skills';
    const hasGoogle = srcs.includes('google') || s.source === 'google/skills';
    const hasCopilot = srcs.includes('copilot') || s.source === 'github/awesome-copilot';
    const hasOpenai = srcs.includes('openai') || s.source === 'openai/skills';
    const hasAsh = srcs.includes('ash') || s.source === 'agent-skills-hub/agent-skills-hub';
    const hasAwesome = srcs.includes('awesome') || s.source === 'sickn33/agentic-awesome-skills';
    const hasAgentic = srcs.includes('agenticskills') || s.source === 'agenticskills.io';
    const hasClaw = srcs.includes('clawhub') || String(s.source || '').startsWith('clawhub/');
    const hasCustom = srcs.includes('custom');
    const hasSh = srcs.includes('skills.sh');
    const hasSf = srcs.includes('skillforge') || s.source === 'skillforge' || !!s.sfId;
    const repoUrl = skillRepoUrl(s);
    const srcLine = (s.source === 'skillforge'
      ? `skillforge${s.author ? ' · ' + s.author : ''}`
      : `${s.source}${s.author && !String(s.source || '').includes(s.author) ? ' · ' + s.author : ''}`)
      + (s.attribution ? ` · ${s.attribution}` : '');
    return `
      <div class="skill-card" data-open-slug="${esc(s.slug)}" style="cursor:pointer">
        <div class="skill-card-head">
          <div class="skill-card-title">
            ${titleHref ? `<a href="${esc(titleHref)}" target="_blank" rel="noopener" onclick="event.stopPropagation()" title="${ghLink ? '打开 GitHub 仓库' : '打开 SkillForge 详情'}">${esc(s.name)} <span class="dim" style="font-weight:400">↗</span></a>` : `<span title="该技能无公开链接">${esc(s.name)}</span>`}
          </div>
          <button class="btn ghost" data-skill-fav="${_i}" onclick="event.stopPropagation()" title="${faved ? '取消收藏' : '收藏到本地'}" style="padding:2px 6px;font-size:12px;flex:none;color:${faved ? 'var(--err,#f87171)' : 'var(--sub)'}">${faved ? '♥' : '♡'}</button>
        </div>
        <div class="skill-card-meta">
          <span class="tag ${trCls}" title="${trTitle}">${trLabel}</span>
          ${hasAnthropic ? '<span class="tag ok" title="Anthropic 官方技能库 (anthropics/skills)">Anthropic 官方</span>' : ''}
          ${hasGoogle ? '<span class="tag ok" title="Google 官方技能库 (google/skills)">Google 官方</span>' : ''}
          ${hasCopilot ? '<span class="tag ok" title="GitHub 官方 Copilot 技能库 (github/awesome-copilot)">GitHub 官方</span>' : ''}
          ${hasOpenai ? '<span class="tag ok" title="OpenAI 官方 Codex 精选技能库 (openai/skills)">OpenAI 官方</span>' : ''}
          ${hasAg ? '<span class="tag violet" title="Antigravity 专属精编技能包">AGY 专属</span>' : ''}
          ${hasAddy ? `<span class="tag ok" title="Addy Osmani Production Engineering Skills">${isEn ? 'Addy Eng' : 'Addy 工程'}</span>` : ''}
          ${hasTlc ? `<span class="tag ok" title="Tech Leads Club · Snyk Verified (CC-BY-4.0)">${isEn ? 'TLC Verified' : 'TLC 安全认证'}</span>` : ''}
          ${hasSamberGo ? `<span class="tag ice" title="samber/cc-skills-golang Production Go Skills">${isEn ? 'Go Pro' : 'Go 专精'}</span>` : ''}
          ${hasIllySeo ? '<span class="tag violet" title="Illyism SEO & GEO/AEO Skills">SEO/GEO</span>' : ''}
          ${hasAsh ? '<span class="tag ice" title="Agent Skills Hub 跨平台注册表">ASH</span>' : ''}
          ${hasAwesome ? '<span class="tag warn" title="Agentic Awesome Skills 社区技能集">Awesome</span>' : ''}
          ${hasAgentic ? '<span class="tag ice" title="AgenticSkills 已验证目录">AgenticSkills</span>' : ''}
          ${hasClaw ? '<span class="tag violet" title="ClawHub (OpenClaw 生态)">ClawHub</span>' : ''}
          ${hasCustom ? '<span class="tag" title="自定义订阅源 (Tap)">Tap</span>' : ''}
          ${hasSh ? '<span class="tag ice" title="来自 skills.sh">skills.sh</span>' : ''}
          ${hasSf ? '<span class="tag ok" title="来自 SkillForge (skills.yangsir.net)">SkillForge</span>' : ''}
          ${s.risk && s.risk !== 'safe' ? `<span class="tag" title="社区标记风险级别">${esc(s.risk)}</span>` : ''}
          ${s.domain ? `<span class="tag" title="SkillForge 领域">${esc(s.domain)}</span>` : ''}
          ${s.rating != null ? `<span class="tag warn" title="SkillForge 评分 (${Number(s.ratingCount) || 0} 人)">★ ${Number(s.rating).toFixed(1)}${Number(s.ratingCount) ? ` (${Number(s.ratingCount)})` : ''}</span>` : ''}
        </div>
        <div class="skill-card-repo" title="${esc(srcLine)}">${esc(srcLine)}</div>
        <div class="skill-card-stats">
          <span data-usage-slot="${esc(s.slug)}" style="display:contents">${formatSkillUsageBadge(s, isEn)}</span>
          <span class="tag warn" data-star-idx="${_i}" title="GitHub Star 数" style="display:${typeof s.stars === 'number' ? 'inline-flex' : 'none'};align-items:center;gap:3px;white-space:nowrap">★ ${typeof s.stars === 'number' ? formatCompactNum(s.stars) : ''}</span>
          ${s.installs != null ? `<span class="tag ice" title="全网累计安装次数：${Number(s.installs).toLocaleString()} 次" style="display:inline-flex;align-items:center;gap:4px;white-space:nowrap"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>${formatCompactNum(s.installs)}</span>` : '<span class="tag">SKILL</span>'}
          ${formatSkillUpdatedBadge(s.updatedAt, isEn, String(_i))}
          ${s.estDescTokens ? `<span class="tag" title="${isEn ? 'Estimated startup context cost (frontmatter)' : '预计常驻上下文开销（frontmatter）'}">~${Number(s.estDescTokens)} tok</span>` : ''}
          ${repoUrl ? `<button class="btn ghost skill-copy-url" data-copy-repo="${esc(repoUrl)}" onclick="event.stopPropagation()" title="一键复制项目地址：${esc(repoUrl)}">📋 复制地址</button>` : ''}
        </div>
        <div class="muted skill-desc" data-desc-idx="${_i}" style="min-height:36px">${skillDescHtml(s)}</div>
        <div class="skill-actions" onclick="event.stopPropagation()">
          ${CUR_SKILL_ECO === 'mcp'
            ? `<button class="btn primary" style="padding:4px 9px;font-size:11.5px" data-open-mcp-guide="${esc(s.slug)}">查看 MCP 指南</button>
               <button class="btn ghost" style="padding:4px 9px;font-size:11.5px" data-skill-cockpit="${esc(s.slug)}" data-ssrc="${esc(s.source)}" data-sdesc="${esc(desc)}">送入执行控制台</button>
               <button class="btn ghost" style="padding:4px 9px;font-size:11.5px" data-skill-prompt="${esc(s.slug)}" data-ssrc="${esc(s.source)}" data-sdesc="${esc(desc)}">送入提示词优化</button>`
            : (CUR_SKILL_ECO === 'workflows'
                ? `<button class="btn primary" style="padding:4px 9px;font-size:11.5px" data-skill-act="session" data-sslug="${esc(s.slug)}" data-ssrc="${esc(s.source)}">注入当前会话</button>
                   <button class="btn ghost" style="padding:4px 9px;font-size:11.5px" data-skill-cockpit="${esc(s.slug)}" data-ssrc="${esc(s.source)}" data-sdesc="${esc(desc)}">送入执行控制台</button>
                   <button class="btn ghost" style="padding:4px 9px;font-size:11.5px" data-skill-prompt="${esc(s.slug)}" data-ssrc="${esc(s.source)}" data-sdesc="${esc(desc)}">送入提示词优化</button>
                   <button class="btn ghost" style="padding:4px 9px;font-size:11.5px" data-skill-act="project" data-sslug="${esc(s.slug)}" data-ssrc="${esc(s.source)}" title="写入 .agent/workflows/${esc(s.slug)}.md，可直接 /${esc(s.slug)} 呼出">装入工作流</button>
                   <button class="btn ghost" style="padding:4px 9px;font-size:11.5px" data-skill-act="global" data-sslug="${esc(s.slug)}" data-ssrc="${esc(s.source)}" title="写入全局 global_workflows">装入全局工作流</button>`
                : `<button class="btn primary" style="padding:4px 9px;font-size:11.5px" data-skill-act="session" data-sslug="${esc(s.slug)}" data-ssrc="${esc(s.source)}">注入当前会话</button>
                   <button class="btn ghost" style="padding:4px 9px;font-size:11.5px" data-skill-cockpit="${esc(s.slug)}" data-ssrc="${esc(s.source)}" data-sdesc="${esc(desc)}">送入执行控制台</button>
                   <button class="btn ghost" style="padding:4px 9px;font-size:11.5px" data-skill-prompt="${esc(s.slug)}" data-ssrc="${esc(s.source)}" data-sdesc="${esc(desc)}">送入提示词优化</button>
                   <button class="btn ghost" style="padding:4px 9px;font-size:11.5px" data-skill-act="${hasProj ? 'uninstall-project' : 'project'}" data-sslug="${esc(s.slug)}" data-ssrc="${esc(s.source)}"${hasProj ? ' style="padding:4px 9px;font-size:11.5px;color:var(--err,#f87171)"' : ''}>${hasProj ? (isEn ? 'Uninstall Project' : '卸载项目') : (isEn ? 'Install to Project' : '装入项目')}</button>
                   <button class="btn ghost" style="padding:4px 9px;font-size:11.5px" data-skill-act="${hasGlob ? 'uninstall-global' : 'global'}" data-sslug="${esc(s.slug)}" data-ssrc="${esc(s.source)}"${hasGlob ? ' style="padding:4px 9px;font-size:11.5px;color:var(--err,#f87171)"' : ''}>${hasGlob ? (isEn ? 'Uninstall Global' : '卸载全局') : (isEn ? 'Install Global' : '装入全局')}</button>`)}
        </div>
      </div>`;
  }).join('');

  seedSkillZh(LAST_SKILLS_LIST);
  hydrateSkillDescs();
  hydrateSkillStars();
  $$('[data-open-slug]').forEach(card => card.addEventListener('click', () => {
    const slug = card.dataset.openSlug;
    const s = LAST_SKILLS_LIST.find(x => x.slug === slug);
    if (s) openSkillModal(s);
  }));
  $$('[data-open-mcp-guide]').forEach(btn => btn.addEventListener('click', () => {
    const s = LAST_SKILLS_LIST.find(x => x.slug === btn.dataset.openMcpGuide);
    if (s) openSkillModal(s);
  }));
  $$('[data-skill-fav]').forEach(btn => btn.addEventListener('click', () => {
    const s = LAST_SKILLS_LIST[Number(btn.dataset.skillFav)];
    if (!s) return;
    const added = toggleFavSkill(s);
    btn.textContent = added ? '♥' : '♡';
    btn.style.color = added ? 'var(--err,#f87171)' : 'var(--sub)';
    renderCustomAndFavSkills();
    toast(added ? `已收藏 Skill [${s.slug}]` : `已取消收藏 [${s.slug}]`);
  }));
  $$('[data-copy-repo]').forEach(btn => btn.addEventListener('click', (e) => {
    e.stopPropagation();
    copySkillRepoUrlValue(btn.dataset.copyRepo || '');
  }));
  $$('[data-skill-act]').forEach(btn => btn.addEventListener('click', async () => {
    const act = btn.dataset.skillAct;
    const slug = btn.dataset.sslug;
    const source = btn.dataset.ssrc;
    const item = LAST_SKILLS_LIST.find(x => x.slug === slug);
    const sfId = item?.sfId || '';
    const cwd = $('#skill-target-cwd').value.trim() || 'E:/AGY-Office/AGY-Tools';
    if (act === 'session') {
      await injectSkillToSession({ slug, source, sfId, cwd, eco: CUR_SKILL_ECO, button: btn, fallbackDesc: item?.description || '' });
      return;
    }
    btn.disabled = true;
    try {
      if (act === 'uninstall-project' || act === 'uninstall-global') {
        const sc = act === 'uninstall-global' ? 'global' : 'project';
        await API.skillsUninstall({ slug, scope: sc, cwd });
        toast(`已从${sc === 'global' ? '全局' : '项目'}卸载 Skill [${slug}]`);
        await scanInstalledSkills();
        renderSkillCards();
        return;
      }
      const res = await API.skillsInstall({
        slug,
        source,
        sfId,
        eco: CUR_SKILL_ECO,
        scope: act === 'global' ? 'global' : 'project',
        mode: 'install',
        cwd,
      });
      toast(`Skill [${slug}] 已安装至：${res.installedPath}`);
      await scanInstalledSkills();
      renderSkillCards();
    } catch (e) {
      toast('Skill 操作失败: ' + e.message, 'err');
    } finally {
      btn.disabled = false;
    }
  }));

  // 一键将 Skill 带入执行控制台（同时自动注入会话规则并预填执行控制台任务）
  $$('[data-skill-cockpit]').forEach(btn => btn.addEventListener('click', () => {
    const slug = btn.dataset.skillCockpit;
    markSkillUsedLocal(slug);
    const source = btn.dataset.ssrc;
    const desc = btn.dataset.sdesc || '';
    const item = LAST_SKILLS_LIST.find(x => x.slug === slug);
    const cwd = $('#skill-target-cwd')?.value?.trim() || 'E:/AGY-Office/AGY-Tools';
    // 同步先切控制台 + 预填任务，保证 UI 立即响应（<500ms），不被网络阻塞
    const taskEl = $('#flow-task');
    if (taskEl) {
      const curTask = taskEl.value.trim();
      const skillPrefix = `[挂载技能规范: @${slug} (${source})] ${desc}\n`;
      taskEl.value = curTask ? `${skillPrefix}\n当前任务：${curTask}` : `${skillPrefix}\n请按该技能标准工作流执行任务：`;
    }
    switchPerspective('cockpit');
    toast(`已带入执行控制台：@${slug}（会话注入后台进行中…）`);
    // 后台异步注入，失败只轻提示，绝不阻塞按钮
    injectSkillToSession({
      slug, source, sfId: item?.sfId || '', cwd, eco: CUR_SKILL_ECO,
      toastSuccess: false, fallbackDesc: desc, button: btn,
    }).then((injectRes) => {
      if (!injectRes?.ok) {
        toast(`会话注入失败（不影响控制台执行）：${injectRes?.error?.message || injectRes?.error || '未知错误'}`, 'err');
      } else if (injectRes?.degraded) {
        toast(`已注入规则 ${injectRes.ruleId}，但远端 SKILL.md 不可达，本次注入的是简略描述（非完整规范）`, 'warn');
      }
    }).catch((err) => {
      toast(`会话注入失败（不影响控制台执行）：${err?.message || err}`, 'err');
    });
  }));

  // 六维互相赋能：Skill 市场 -> 提示词优化二次编译
  $$('[data-skill-prompt]').forEach(btn => btn.addEventListener('click', () => {
    const slug = btn.dataset.skillPrompt;
    markSkillUsedLocal(slug);
    const source = btn.dataset.ssrc;
    const desc = btn.dataset.sdesc || '';
    $('#po-raw-input').value = `基于 Agent Skill [@${slug}] (${source}) 的能力规范，结合当前工作区需求编译定制化 Gemini/Antigravity 执行指令：\n技能简介：${desc}\n`;
    $('#po-template').value = 'agy-skill';
    switchPerspective('prompt');
    if (typeof syncPromptOptimizerFrame === 'function') syncPromptOptimizerFrame();
    toast(`已将 Skill [${slug}] 送入提示词优化，可直接选择 Gemini 模板编译或试跑！`);
  }));
}

let CUR_SKILL_ECO = 'skills';
const SKILL_ECO_CACHE = new Map();
async function searchSkillsRegistry(q, forceRefresh = false) {
  const box = $('#skills-results');
  const tag = $('#skills-count-tag');
  const hint = $('#skills-query-hint');
  const sfDomain = (CUR_SKILL_ECO === 'skills') ? ($('#skill-domain-filter')?.value || '') : '';
  const rawInput = (q || '').trim();
  // 选定领域且未输入关键词时浏览该领域；否则留空回退全局热门
  const query = rawInput || (sfDomain ? '' : 'agent');
  const cacheKey = `${CUR_SKILL_ECO}::${sfDomain}::${query}`;
  if (!forceRefresh && SKILL_ECO_CACHE.has(cacheKey)) {
    const cached = SKILL_ECO_CACHE.get(cacheKey);
    LAST_SKILLS_LIST = cached.skills || [];
    seedSkillZh(LAST_SKILLS_LIST);
    updateSkillSourceSummary(cached);
    tag.textContent = `共 ${LAST_SKILLS_LIST.length} 个结果（已缓存）`;
    if (cached.translatedFrom) {
      hint.style.display = 'inline-flex';
      hint.textContent = `中文意图已译为: "${cached.effectiveQuery}"`;
    } else {
      hint.style.display = 'none';
    }
    renderSkillCards();
    return;
  }
  const model = $('#skill-ai-model')?.value || '';
  const hasZh = /[\u4e00-\u9fa5]/.test(query);

  tag.textContent = hasZh ? '模型翻译检索中…' : '检索中…';
  hint.style.display = 'none';
  box.innerHTML = `<div class="muted" style="grid-column:1/-1">${hasZh ? `正在调用 ${esc(model)} 将「${esc(query)}」翻译为英文检索词并搜索 ${esc(CUR_SKILL_ECO)}…` : `正在聚合检索 ${esc(CUR_SKILL_ECO)} 生态（Antigravity Catalog · skills.sh · SkillForge）…`}</div>`;

  try {
    const r = await API.skillsSearch(query, 100, model, hasZh, CUR_SKILL_ECO, sfDomain);
    SKILL_ECO_CACHE.set(cacheKey, r);
    LAST_SKILLS_LIST = r.skills || [];
    seedSkillZh(LAST_SKILLS_LIST);
    updateSkillSourceSummary(r);
    tag.textContent = `共 ${LAST_SKILLS_LIST.length} 个结果`;
    if (r.translatedFrom) {
      hint.style.display = 'inline-flex';
      hint.textContent = `中文意图已译为: "${r.effectiveQuery}"`;
    }
    if (!LAST_SKILLS_LIST.length) {
      box.innerHTML = `<div class="muted" style="grid-column:1/-1">未找到匹配 "${esc(query)}" 的 Skill，可尝试点击上方分类标签浏览。</div>`;
      return;
    }
    renderSkillCards();
  } catch (e) {
    tag.textContent = '检索异常';
    box.innerHTML = `<div class="tag err" style="grid-column:1/-1">${esc(e.message)}</div>`;
  }
}

$('#btn-translate-skills')?.addEventListener('click', async () => {
  if (!LAST_SKILLS_LIST.length) { toast('请先搜索出技能列表', 'err'); return; }
  if (!Array.isArray(window._ORCH_PROVIDERS_CACHE) || !window._ORCH_PROVIDERS_CACHE.length) {
    try {
      const ost = await API.orchState();
      window._ORCH_PROVIDERS_CACHE = ost?.config?.providers || [];
    } catch {}
  }
  const hasEnabledProv = (window._ORCH_PROVIDERS_CACHE || []).some(p => p && p.enabled !== false && p.baseUrl);
  if (!hasEnabledProv) {
    toast('未检测到已启用的外接模型渠道，请先在「模型与协作 → 模型渠道」配置后再使用模型翻译（不会消耗内置 Gemini 额度）', 'err');
    return;
  }
  toast('正在使用外接渠道补译缺失的中文简介…');
  // 先补齐英文真实简介（否则没东西可翻）
  await hydrateSkillDescs();
  const missing = LAST_SKILLS_LIST.filter(s => s.description && s.id && !SKILL_CN_TRANS[s.slug]).slice(0, 60);
  if (!missing.length) { toast('当前列表已全部内置中文简介 ✅'); return; }
  const BATCH = 15;
  for (let i = 0; i < missing.length; i += BATCH) {
    const slice = missing.slice(i, i + BATCH);
    const chunk = slice.map(s => ({ id: s.id, text: s.description }));
    try {
      const res = await API.skillPretranslate(chunk);
      const tr = res.translations || {};
      for (const s of slice) { if (tr[s.id]) SKILL_CN_TRANS[s.slug] = tr[s.id]; }
    } catch { /* 继续下一批 */ }
  }
  renderSkillCards();
  toast(`中文简介已就绪（已内置 ${Object.keys(SKILL_CN_TRANS).length} 条）`);
});

$('#btn-skill-search').addEventListener('click', () => searchSkillsRegistry($('#skill-q').value.trim()));
$('#skill-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') searchSkillsRegistry($('#skill-q').value.trim()); });
$$('[data-skill-cat]').forEach(b => b.addEventListener('click', () => {
  $('#skill-q').value = b.dataset.skillCat;
  searchSkillsRegistry(b.dataset.skillCat);
}));


/* ===== Skills 市场子标签、项目下拉、详情弹窗与自定义导入交互绑定 ===== */
(function initSkillsExtensions() {
  saveFavSkills();
  loadSkillsProjects().then(() => { scanInstalledSkills(); loadSkillPool(); });
  renderCustomAndFavSkills();
  loadSkillDomains();
  updateSkillSourceSummary(null);

  $$('#skill-subtabs .view-tab').forEach(b => b.addEventListener('click', () => {
    const sub = b.dataset.ssub;
    $$('#skill-subtabs .view-tab').forEach(x => x.classList.toggle('active', x === b));
    if ($('#ssub-market')) $('#ssub-market').style.display = sub === 'market' ? 'block' : 'none';
    if ($('#ssub-installed')) $('#ssub-installed').style.display = sub === 'installed' ? 'block' : 'none';
    if ($('#ssub-custom')) $('#ssub-custom').style.display = sub === 'custom' ? 'block' : 'none';
    if ($('#ssub-pool')) $('#ssub-pool').style.display = sub === 'pool' ? 'block' : 'none';
    if (sub === 'installed') scanInstalledSkills();
    if (sub === 'custom') renderCustomAndFavSkills();
    if (sub === 'pool') loadSkillPool();
  }));

  $('#skill-target-cwd')?.addEventListener('change', () => {
    scanInstalledSkills().then(() => { if (LAST_SKILLS_LIST.length) renderSkillCards(); });
    if ($('#ssub-pool') && $('#ssub-pool').style.display !== 'none') loadSkillPool();
  });
  $('#btn-scan-installed-skills')?.addEventListener('click', scanInstalledSkills);
  $('#btn-skill-add-project')?.addEventListener('click', () => {
    const p = prompt('输入本地项目根目录路径（如 E:/反重力工作区/my-app）：');
    if (!p || !p.trim()) return;
    const clean = p.trim().replace(/\\/g, '/');
    try {
      const cur = JSON.parse(localStorage.getItem('stitu_custom_projects_v1') || '[]') || [];
      if (!cur.includes(clean)) { cur.push(clean); localStorage.setItem('stitu_custom_projects_v1', JSON.stringify(cur)); }
    } catch {}
    loadSkillsProjects().then(() => {
      if ($('#skill-target-cwd')) $('#skill-target-cwd').value = clean;
      scanInstalledSkills();
    });
  });

  $('#sm-btn-copy-cli')?.addEventListener('click', async () => {
    const cmd = $('#sm-meta-cli')?.textContent || '';
    if (cmd && cmd !== '-') { await copyToClipboard(cmd); toast('已复制安装命令：' + cmd); }
  });
  $('#sm-btn-copy-repo')?.addEventListener('click', () => {
    if (!MODAL_SKILL) return;
    copySkillRepoUrlValue(skillRepoUrl(MODAL_SKILL));
  });
  $('#sm-btn-load-readme')?.addEventListener('click', () => {
    if (MODAL_SKILL) loadModalReadme(MODAL_SKILL, true);
  });
  $('#sm-btn-load-updates')?.addEventListener('click', () => {
    if (MODAL_SKILL) loadModalUpdates(MODAL_SKILL, true);
  });
  $('#sm-btn-translate-readme')?.addEventListener('click', translateModalReadme);
  $('#sm-btn-toggle-readme')?.addEventListener('click', () => {
    if (!MODAL_README.translated) return;
    MODAL_README.showingTranslated = !MODAL_README.showingTranslated;
    renderModalReadme();
  });
  $$('#skill-eco-tabs .view-tab').forEach(b => b.addEventListener('click', () => {
    CUR_SKILL_ECO = b.dataset.eco || 'skills';
    $$('#skill-eco-tabs .view-tab').forEach(x => x.classList.toggle('active', x === b));
    const df = $('#skill-domain-filter');
    if (df) { df.disabled = CUR_SKILL_ECO !== 'skills'; df.style.opacity = CUR_SKILL_ECO === 'skills' ? '1' : '0.5'; }
    searchSkillsRegistry($('#skill-q')?.value?.trim() || '', false);
  }));
  $('#skill-domain-filter')?.addEventListener('change', () => {
    if (CUR_SKILL_ECO === 'skills') searchSkillsRegistry($('#skill-q')?.value?.trim() || '', true);
  });
  $('#btn-skill-eco-refresh')?.addEventListener('click', () => {
    searchSkillsRegistry($('#skill-q')?.value?.trim() || '', true);
  });
  (function initSkillsBackTop() {
    const btn = $('#btn-skills-back-top');
    if (!btn) return;
    btn.dataset.backTopBound = '1';
    let lastScroller = null;
    const syncVis = (ev) => {
      const inSkills = $('#persp-skills')?.classList.contains('active');
      const t = ev?.target;
      if (t && t.scrollTop > 0) lastScroller = t;
      const sc = Math.max(
        window.scrollY || 0,
        document.documentElement.scrollTop || 0,
        document.body.scrollTop || 0,
        $('.workspace')?.scrollTop || 0,
        $('#persp-skills')?.scrollTop || 0,
        lastScroller?.scrollTop || 0
      );
      btn.style.display = (inSkills && sc > 120) ? 'inline-flex' : 'none';
    };
    document.addEventListener('scroll', syncVis, { passive: true, capture: true });
    window.addEventListener('scroll', syncVis, { passive: true });
    $('#persp-skills')?.addEventListener('scroll', syncVis, { passive: true });
    $$('[data-perspective]').forEach(t => t.addEventListener('click', () => setTimeout(syncVis, 80)));
    btn.addEventListener('click', () => {
      try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch {}
      try { document.documentElement.scrollTo({ top: 0, behavior: 'smooth' }); } catch {}
      try { document.body.scrollTo({ top: 0, behavior: 'smooth' }); } catch {}
      try { $('.workspace')?.scrollTo({ top: 0, behavior: 'smooth' }); } catch {}
      try { $('#persp-skills')?.scrollTo({ top: 0, behavior: 'smooth' }); } catch {}
      try { if (lastScroller && lastScroller.scrollTo) lastScroller.scrollTo({ top: 0, behavior: 'smooth' }); } catch {}
    });
    syncVis();
  })();
  $('#skill-tier-filter')?.addEventListener('change', () => { if (LAST_SKILLS_LIST.length) renderSkillCards(); });
  $('#skill-sort')?.addEventListener('change', () => { if (LAST_SKILLS_LIST.length) renderSkillCards(); });
  // 详情弹窗事件
  $('#btn-close-skill-modal')?.addEventListener('click', () => $('#skill-detail-modal')?.classList.remove('open'));
  $('#skill-detail-modal')?.addEventListener('click', (e) => { if (e.target.id === 'skill-detail-modal') e.target.classList.remove('open'); });
  $('#sm-btn-fav')?.addEventListener('click', () => {
    if (!MODAL_SKILL) return;
    const added = toggleFavSkill(MODAL_SKILL);
    $('#sm-btn-fav').textContent = added ? '♥ 已收藏' : '♡ 收藏';
    renderCustomAndFavSkills();
    if (LAST_SKILLS_LIST.length) renderSkillCards();
    toast(added ? `已收藏 [${MODAL_SKILL.slug}]` : `已取消收藏 [${MODAL_SKILL.slug}]`);
  });
  $('#sm-btn-translate')?.addEventListener('click', async () => {
    if (!MODAL_SKILL || !MODAL_SKILL.description) { toast('该 Skill 暂无英文简介可翻译', 'err'); return; }
    const btn = $('#sm-btn-translate');
    btn.disabled = true; btn.textContent = '模型翻译中…';
    try {
      const picked = ($('#sm-translate-model')?.value || '').trim();
      let prov = $('#flow-provider')?.value || '';
      let mod = $('#flow-model')?.value || '';
      if (picked && picked.includes('::')) {
        const idx = picked.indexOf('::');
        prov = picked.slice(0, idx);
        mod = picked.slice(idx + 2);
      }
      const r = await API.translateCards([{ id: MODAL_SKILL.id || MODAL_SKILL.slug, text: MODAL_SKILL.description }], mod, prov);
      const zh = (r.translations && (r.translations[MODAL_SKILL.id] || r.translations[MODAL_SKILL.slug])) || '';
      if (zh) {
        SKILL_CN_TRANS[MODAL_SKILL.slug] = zh;
        $('#sm-desc-zh').textContent = zh;
        const idx = LAST_SKILLS_LIST.findIndex(x => x.slug === MODAL_SKILL.slug);
        if (idx >= 0) {
          const el = document.querySelector(`[data-desc-idx="${idx}"]`);
          if (el) el.innerHTML = skillDescHtml(LAST_SKILLS_LIST[idx]);
        }
        toast('已完成模型精译');
      } else { toast('未返回有效译文', 'err'); }
    } catch (e) { toast('翻译失败: ' + e.message, 'err'); }
    finally { btn.disabled = false; btn.textContent = '🤖 用模型翻译 / 精译'; }
  });
  $('#sm-btn-load-md')?.addEventListener('click', async () => {
    if (!MODAL_SKILL) return;
    const isEn = typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en';
    const btn = $('#sm-btn-load-md');
    const pre = $('#sm-md-raw');
    const meta = $('#sm-md-meta');
    if (!btn || !pre) return;
    const targetSkill = MODAL_SKILL;
    const reqToken = (btn._loadReqToken = (btn._loadReqToken || 0) + 1);
    const showLoaded = (content, originLabel) => {
      pre.textContent = content;
      pre.scrollTop = 0;
      const len = content.length;
      if (meta) meta.textContent = `${originLabel ? originLabel + ' · ' : ''}${len} ${isEn ? 'chars' : '字符'}`;
      const token = (btn._loadToken = (btn._loadToken || 0) + 1);
      btn.textContent = isEn ? 'Loaded ✓' : '已加载 ✓';
      toast(isEn ? `Loaded full SKILL.md (${len} chars)` : `已加载完整 SKILL.md（${len} 字符）`);
      setTimeout(() => { if (btn._loadToken === token && btn.textContent.includes('✓')) btn.textContent = isEn ? 'Load Full SKILL.md' : '加载完整 SKILL.md'; }, 1600);
    };
    if (MODAL_SKILL._localContent) { showLoaded(MODAL_SKILL._localContent, isEn ? 'Local installed' : '本地已安装'); return; }
    if (MODAL_SKILL._fullContent) { showLoaded(MODAL_SKILL._fullContent, isEn ? 'Loaded' : '已缓存'); return; }
    const cwd = $('#skill-target-cwd')?.value?.trim() || 'E:/AGY-Office/AGY-Tools';
    btn.disabled = true;
    btn.textContent = isEn ? 'Loading…' : '拉取中…';
    if (meta) meta.textContent = isEn ? 'Fetching…' : '正在拉取…';
    const stale = () => MODAL_SKILL !== targetSkill || btn._loadReqToken !== reqToken;
    try {
      const r = await API.skillsReadme(targetSkill.source, targetSkill.slug, targetSkill.sfId || '', cwd, !!targetSkill._isLocal);
      if (stale()) return;
      const content = String(r.content || '');
      if (!content.trim()) throw new Error(isEn ? 'Empty SKILL.md content' : '返回内容为空');
      MODAL_SKILL._fullContent = content;
      btn.disabled = false;
      showLoaded(content, r.local ? (isEn ? 'Local' : '本地') : (isEn ? 'Remote' : '远端'));
    } catch (e) {
      if (stale()) return;
      const msg = String(e.message || e);
      pre.textContent = `// ${isEn ? 'Failed to load SKILL.md: ' : '拉取失败：'}${msg}`;
      pre.scrollTop = 0;
      if (meta) meta.textContent = isEn ? 'Failed' : '失败';
      btn.textContent = isEn ? 'Retry' : '重试';
      toast((isEn ? 'Failed to load SKILL.md: ' : '加载 SKILL.md 失败：') + msg, 'err');
    } finally {
      if (!stale()) {
        btn.disabled = false;
        if (btn.textContent.includes('…')) btn.textContent = isEn ? 'Load Full SKILL.md' : '加载完整 SKILL.md';
      }
    }
  });
  const modalAction = async (act) => {
    if (!MODAL_SKILL) return;
    const isEn = typeof CUR_LANG !== 'undefined' && CUR_LANG === 'en';
    const cwd = $('#skill-target-cwd')?.value?.trim() || 'E:/AGY-Office/AGY-Tools';
    const desc = SKILL_CN_TRANS[MODAL_SKILL.slug] || MODAL_SKILL.description || '';
    if (act === 'cockpit') {
      const curTask = $('#flow-task').value.trim();
      $('#flow-task').value = `[挂载技能规范: @${MODAL_SKILL.slug} (${MODAL_SKILL.source})] ${desc}\n${curTask ? '\n当前任务：' + curTask : '\n请按该技能标准工作流执行任务：'}`;
      $('#skill-detail-modal').classList.remove('open');
      switchPerspective('cockpit');
      toast(`已将 [${MODAL_SKILL.slug}] 送入执行控制台`);
      return;
    }
    if (act === 'prompt') {
      $('#po-raw-input').value = `基于 Agent Skill [@${MODAL_SKILL.slug}] (${MODAL_SKILL.source}) 编译定制化 Gemini/Antigravity 执行指令：\n技能简介：${desc}\n`;
      $('#skill-detail-modal').classList.remove('open');
      switchPerspective('prompt');
      if (typeof syncPromptOptimizerFrame === 'function') syncPromptOptimizerFrame();
      toast(`已将 [${MODAL_SKILL.slug}] 送入提示词优化`);
      return;
    }
    if (act === 'session') {
      await injectSkillToSession({
        slug: MODAL_SKILL.slug,
        source: MODAL_SKILL.source,
        sfId: MODAL_SKILL.sfId || '',
        cwd,
        local: !!MODAL_SKILL._isLocal,
        button: $('#sm-btn-session'),
        fallbackDesc: desc || MODAL_SKILL.description || '',
      });
      return;
    }
    const btn = $(act === 'uninstall-project' ? '#sm-btn-unproj' : act === 'uninstall-global' ? '#sm-btn-unglob' : act === 'global' ? '#sm-btn-glob' : '#sm-btn-proj');
    const oldLabel = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = isEn ? 'Working…' : '处理中…'; }
    try {
      if (act === 'uninstall-project' || act === 'uninstall-global') {
        const sc = act === 'uninstall-global' ? 'global' : 'project';
        await API.skillsUninstall({ slug: MODAL_SKILL.slug, scope: sc, cwd });
        toast(`已卸载 [${MODAL_SKILL.slug}]`);
        await scanInstalledSkills();
        openSkillModal(MODAL_SKILL);
        if (LAST_SKILLS_LIST.length) renderSkillCards();
        return;
      }
      const r = await API.skillsInstall({ slug: MODAL_SKILL.slug, source: MODAL_SKILL.source, sfId: MODAL_SKILL.sfId || '', scope: act === 'global' ? 'global' : 'project', mode: 'install', cwd });
      toast(`已安装至：${r.installedPath}`);
      await scanInstalledSkills();
      openSkillModal(MODAL_SKILL);
      if (LAST_SKILLS_LIST.length) renderSkillCards();
    } catch (e) {
      toast('操作失败：' + (e.message || e), 'err');
    } finally {
      if (btn) { btn.disabled = false; if (oldLabel) btn.textContent = oldLabel; }
    }
  };
  $('#sm-btn-session')?.addEventListener('click', () => modalAction('session'));
  $('#sm-btn-cockpit')?.addEventListener('click', () => modalAction('cockpit'));
  $('#sm-btn-prompt')?.addEventListener('click', () => modalAction('prompt'));
  $('#sm-btn-proj')?.addEventListener('click', () => modalAction('project'));
  $('#sm-btn-unproj')?.addEventListener('click', () => modalAction('uninstall-project'));
  $('#sm-btn-glob')?.addEventListener('click', () => modalAction('global'));
  $('#sm-btn-unglob')?.addEventListener('click', () => modalAction('uninstall-global'));

  // 自定义 Skill 导入
  const doImportCustom = async (scope) => {
    const source = $('#custom-skill-source')?.value?.trim() || '';
    const slug = $('#custom-skill-slug')?.value?.trim() || '';
    const description = $('#custom-skill-desc')?.value?.trim() || '';
    const content = $('#custom-skill-md')?.value?.trim() || '';
    const cwd = $('#skill-target-cwd')?.value?.trim() || 'E:/AGY-Office/AGY-Tools';
    if (!source && !slug) { toast('请填写 GitHub 仓库/链接 或 Skill Slug', 'err'); return; }
    try {
      const res = await API.skillsImportCustom({ source, slug, description, content, scope, cwd });
      if (res.skill) {
        if (!isFavSkill(res.skill.slug)) toggleFavSkill(res.skill);
        renderCustomAndFavSkills();
      }
      if (scope === 'project' || scope === 'global') await scanInstalledSkills();
      toast(res.installedPath ? `已导入并安装至：${res.installedPath}` : `已导入并收藏 [${res.skill?.slug}]`);
    } catch (e) { toast('导入失败: ' + e.message, 'err'); }
  };
  $('#btn-import-skill-fav')?.addEventListener('click', () => doImportCustom('favorite'));
  $('#btn-import-skill-proj')?.addEventListener('click', () => doImportCustom('project'));
  $('#btn-import-skill-glob')?.addEventListener('click', () => doImportCustom('global'));
})();


/* ===== P2-3 项目插件池（本地转换预览 / 导入 / 挂载 / 卸载 / 移除） ===== */
let POOL_ENTRIES = [];
let POOL_MOUNTS = [];
const POOL_ECO_LABELS = { cursor: 'Cursor', claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' };

function poolCwd() {
  return $('#skill-target-cwd')?.value?.trim() || 'E:/AGY-Office/AGY-Tools';
}

function poolShortSha(v) {
  const s = String(v || '');
  return s.length > 12 ? s.slice(0, 12) + '…' : s;
}

function renderSkillPool() {
  const box = $('#pool-list');
  const statusEl = $('#pool-status');
  const badge = $('#skill-pool-badge');
  if (badge) badge.textContent = String(POOL_ENTRIES.length);
  if (!box) return;
  const cwd = poolCwd();
  if (!POOL_ENTRIES.length) {
    box.innerHTML = '<div class="muted" style="grid-column:1/-1;padding:12px">插件池为空：在上方填写本地规则 / Skill 路径，先「预览转换」确认后「导入插件池」。</div>';
    if (statusEl) statusEl.textContent = `当前目标项目：${cwd}`;
    return;
  }
  const mountsBySkill = new Map();
  for (const m of POOL_MOUNTS) {
    if (!m) continue;
    const k = m.id || m.slug;
    if (!mountsBySkill.has(k)) mountsBySkill.set(k, []);
    mountsBySkill.get(k).push(m);
  }
  if (statusEl) statusEl.textContent = `当前目标项目：${cwd}（挂载/卸载作用于该项目；共 ${POOL_MOUNTS.length} 处挂载）`;
  box.innerHTML = POOL_ENTRIES.map((e) => {
    const id = String(e.id || '');
    const slug = String(e.slug || '');
    const eco = String(e.source?.ecosystem || '');
    const desc = String(e.description || '');
    const verifyOk = !e.verify || e.verify.ok === true;
    const verifyCode = e.verify && e.verify.ok === false ? String(e.verify.code || 'POOL_VERIFY_FAILED') : '';
    const mounts = mountsBySkill.get(id) || [];
    const mountLines = mounts.map((m) => `<div class="pool-mount-line" title="${esc(m.linkPath || '')}" style="font-family:var(--mono);font-size:10.5px;color:var(--sub)">🔗 ${esc(m.projectRoot || '')}</div>`).join('');
    const warnList = Array.isArray(e.warnings) ? e.warnings : [];
    return `
      <div class="skill-card pool-card" data-pool-id="${esc(id)}">
        <div class="skill-card-head">
          <div class="skill-card-title">${esc(e.name || slug)}</div>
          <span class="tag ${verifyOk ? 'ok' : 'err'}" title="${verifyOk ? 'SKILL.md SHA256 校验通过' : esc('校验未通过：' + verifyCode)}">${verifyOk ? '校验通过' : '校验异常'}</span>
        </div>
        <div class="skill-card-meta">
          <span class="tag ice">${esc(POOL_ECO_LABELS[eco] || eco || 'unknown')}</span>
          ${mounts.length ? `<span class="tag warn">已挂载 · 当前项目</span>` : '<span class="tag">未挂载</span>'}
          ${warnList.length ? `<span class="tag warn" title="${esc(warnList.join('\n'))}">告警 ${warnList.length}</span>` : ''}
        </div>
        <div class="skill-card-repo" title="${esc(id)}">${esc(id)} · sha ${esc(poolShortSha(e.source?.outputSha256 || ''))}</div>
        <div class="muted skill-desc">${esc(desc)}</div>
        ${mounts.length ? `<div style="display:flex;flex-direction:column;gap:2px">${mountLines}</div>` : ''}
        <div class="skill-actions">
          <button class="btn primary" data-pool-act="mount" data-pool-id="${esc(id)}" style="padding:4px 9px;font-size:11.5px" title="挂载到当前目标项目的 .agy/skills/${esc(slug)}">挂载到当前项目</button>
          ${mounts.length ? `<button class="btn ghost" data-pool-act="unmount" data-pool-id="${esc(id)}" style="padding:4px 9px;font-size:11.5px" title="只卸载当前目标项目中的池挂载点，池内原文保留">卸载当前项目</button>` : ''}
          <button class="btn ghost" data-pool-act="remove" data-pool-id="${esc(id)}" style="padding:4px 9px;font-size:11.5px;color:var(--err,#f87171)" title="从池中移除技能（仍挂载时会被拒绝，需先卸载）">移除</button>
        </div>
      </div>`;
  }).join('');
}

async function loadSkillPool(showToast = false) {
  try {
    const r = await API.skillPoolList(poolCwd());
    POOL_ENTRIES = Array.isArray(r.entries) ? r.entries : [];
    POOL_MOUNTS = Array.isArray(r.mounts) ? r.mounts : [];
    renderSkillPool();
    if (showToast) toast(`插件池已刷新：${POOL_ENTRIES.length} 个 Skill，当前项目 ${POOL_MOUNTS.length} 处挂载`);
  } catch (e) {
    POOL_ENTRIES = [];
    POOL_MOUNTS = [];
    renderSkillPool();
    const statusEl = $('#pool-status');
    if (statusEl) statusEl.textContent = '插件池接口暂不可用：' + (e.message || e);
    if (showToast) toast('刷新插件池失败：' + (e.message || e), 'err');
  }
}

let LAST_POOL_PREVIEW_SEC = { inputPath: '', risk: 'low' };

function renderPoolPreview(r, reqInputPath = '') {
  const box = $('#pool-preview-box');
  const meta = $('#pool-preview-meta');
  const warn = $('#pool-preview-warnings');
  const pre = $('#pool-preview-md');
  if (!box || !meta || !warn || !pre) return;
  box.style.display = 'block';
  meta.textContent = `slug: ${r.slug} · 生态: ${r.source?.ecosystem || '-'} · ${r.skillMdBytes} B · output sha256: ${poolShortSha(r.source?.outputSha256 || '')}`;
  const ws = Array.isArray(r.warnings) ? r.warnings : [];
  const sec = r.securityAudit && typeof r.securityAudit === 'object' ? r.securityAudit : { risk: 'low', findings: [] };
  const risk = String(sec.risk || 'low');
  const findings = Array.isArray(sec.findings) ? sec.findings : [];
  LAST_POOL_PREVIEW_SEC = { inputPath: reqInputPath || ($('#pool-input-path')?.value?.trim() || ''), risk };
  const secBadge = risk === 'high'
    ? `<span class="tag err" style="margin:0 4px 4px 0">安全体检：高危 (${findings.length})</span>`
    : (risk === 'medium'
      ? `<span class="tag warn" style="margin:0 4px 4px 0">安全体检：中危提示 (${findings.length})</span>`
      : '<span class="tag ok" style="margin:0 4px 4px 0">安全体检：通过</span>');
  const confirmHtml = risk === 'high'
    ? '<label style="display:flex;align-items:center;gap:6px;margin-top:4px;cursor:pointer;color:var(--err,#f87171)"><input type="checkbox" id="pool-sec-confirm" style="margin:0" /> 我已核阅上述高危项，确认仍要导入插件池</label>'
    : '';
  const secList = (findings.length || risk === 'high')
    ? `<div style="margin:6px 0;padding:6px 8px;border:1px solid ${risk === 'high' ? 'var(--err,#f87171)' : 'var(--border)'};border-radius:6px;font-size:11px;display:flex;flex-direction:column;gap:3px">${findings.slice(0, 8).map(f =>
      `<div style="overflow-wrap:anywhere"><b>[${esc(f.severity)}] L${esc(f.line)} ${esc(f.label)}</b>：<span class="dim" style="font-family:var(--mono)">${esc(f.snippet || '')}</span></div>`
    ).join('')}${confirmHtml}</div>`
    : '';
  warn.innerHTML = secBadge + (ws.length
    ? ws.map((w) => `<span class="tag warn" style="margin:0 4px 4px 0">${esc(String(w))}</span>`).join('')
    : '<span class="tag ok">无转换告警</span>') + secList;
  pre.textContent = String(r.skillMd || '');
}

(function initSkillPoolUi() {
  const poolForm = () => ({
    inputPath: $('#pool-input-path')?.value?.trim() || '',
    ecosystem: $('#pool-ecosystem')?.value || '',
    slug: $('#pool-slug')?.value?.trim() || '',
    replace: !!$('#pool-replace')?.checked,
  });

  $('#btn-pool-preview')?.addEventListener('click', async () => {
    const f = poolForm();
    if (!f.inputPath) { toast('请先填写本地规则 / Skill 路径', 'err'); return; }
    const btn = $('#btn-pool-preview');
    const old = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '转换中…'; }
    try {
      const payload = { inputPath: f.inputPath };
      if (f.ecosystem) payload.ecosystem = f.ecosystem;
      if (f.slug) payload.slug = f.slug;
      const r = await API.skillPoolPreview(payload);
      renderPoolPreview(r, f.inputPath);
      toast(`转换预览完成：${r.slug}`);
    } catch (e) {
      const box = $('#pool-preview-box');
      const meta = $('#pool-preview-meta');
      const warn = $('#pool-preview-warnings');
      const pre = $('#pool-preview-md');
      if (box && meta && warn && pre) {
        box.style.display = 'block';
        meta.textContent = '转换失败';
        warn.innerHTML = `<span class="tag err">${esc(e.message || String(e))}</span>`;
        pre.textContent = '';
      }
      toast('转换预览失败：' + (e.message || e), 'err');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = old; }
    }
  });

  $('#btn-pool-import')?.addEventListener('click', async () => {
    const f = poolForm();
    if (!f.inputPath) { toast('请先填写本地规则 / Skill 路径', 'err'); return; }
    if (LAST_POOL_PREVIEW_SEC.inputPath === f.inputPath && LAST_POOL_PREVIEW_SEC.risk === 'high' && !$('#pool-sec-confirm')?.checked) {
      toast('检测到高危项，请先在预览区勾选确认后再导入', 'err');
      return;
    }
    const btn = $('#btn-pool-import');
    const old = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '导入中…'; }
    try {
      const payload = { inputPath: f.inputPath, replace: f.replace };
      if (f.ecosystem) payload.ecosystem = f.ecosystem;
      if (f.slug) payload.slug = f.slug;
      const r = await API.skillPoolImport(payload);
      const slug = r.entry?.slug || f.slug || '';
      if (r.deduped) toast(`池中已存在相同内容 [${slug}]（未重复写入）`);
      else if (r.replaced) toast(`已备份旧版本并替换 [${slug}]${r.backupDir ? '，备份：' + r.backupDir : ''}`);
      else toast(`已导入插件池 [${slug}]`);
      await loadSkillPool();
    } catch (e) {
      toast('导入插件池失败：' + (e.message || e), 'err');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = old; }
    }
  });

  $('#btn-pool-refresh')?.addEventListener('click', () => loadSkillPool(true));

  $('#pool-list')?.addEventListener('click', async (ev) => {
    const btn = ev.target && ev.target.closest ? ev.target.closest('[data-pool-act]') : null;
    if (!btn) return;
    const act = btn.dataset.poolAct || '';
    const id = btn.dataset.poolId || '';
    if (!id || !act) return;
    const entry = POOL_ENTRIES.find((e) => e && e.id === id);
    const slug = entry?.slug || id;
    if (act === 'remove' && btn.dataset.poolConfirm !== '1') {
      btn.dataset.poolConfirm = '1';
      btn.textContent = '再点确认移除';
      return;
    }
    if (act === 'remove') delete btn.dataset.poolConfirm;
    const cwd = poolCwd();
    const old = btn.textContent;
    btn.disabled = true;
    btn.textContent = '处理中…';
    try {
      if (act === 'mount') {
        const r = await API.skillPoolMount({ id, projectRoot: cwd });
        toast(r.alreadyMounted ? `[${slug}] 已挂载在当前项目` : `已挂载 [${slug}] 到 ${r.linkPath}`);
      } else if (act === 'unmount') {
        const r = await API.skillPoolUnmount({ id, projectRoot: cwd });
        toast(r.alreadyGone ? `[${slug}] 挂载点已不存在，已清理记录` : `已卸载 [${slug}]（池内原文保留）`);
      } else if (act === 'remove') {
        await API.skillPoolRemove({ id });
        toast(`已从插件池移除 [${slug}]`);
      }
      await loadSkillPool();
    } catch (e) {
      const verb = act === 'mount' ? '挂载' : (act === 'unmount' ? '卸载' : '移除');
      toast(`${verb}失败：` + (e.message || e), 'err');
    } finally {
      btn.disabled = false;
      btn.textContent = act === 'remove' ? '移除' : old;
    }
  });
})();
