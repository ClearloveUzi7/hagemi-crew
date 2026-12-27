// Extracted from core/spa-proxy.mjs (Wave 2.4): /api/system/* and Context HUD
import { spawn, execFile } from 'node:child_process';
import { readFileSync, existsSync, statSync, readdirSync, openSync, readSync, closeSync, fstatSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import {
  readProxyConfig,
  saveProxyConfig,
  detectLocalProxies,
  testProxyDualChannel,
  manageProxyShortcut,
} from '../proxy-manager.mjs';
import { buildChiefOfStaffBriefing } from '../chief-of-staff.mjs';
import { discoverCompanionMods, resolveSiblingPluginsDir } from '../companion-mods.mjs';
import { readUpdateChannel, saveUpdateChannel, selectReleaseForChannel } from '../update-channels.mjs';
import {
  buildSanitizedSyncSnapshot,
  exportSnapshotToDirectory,
  importSnapshotsFromDirectory,
  pushSnapshotWebDav,
  pullSnapshotWebDav,
} from '../usage-sync.mjs';
import { inspectWorkspaceLocks } from '../cli-bridges/runtime-busy.mjs';

export function createSystemRoutes({ spaDir }) {
  // ── 模块 C：主会话上下文进度 HUD（GET /api/system/context-hud）────────────────────
  // 扫描 ~/.gemini/antigravity/brain/<conversationId>/.system_generated/logs/transcript.jsonl
  // 取最近修改的会话，仅读文件尾部解析最新一条含 token 统计的记录；按 mtime+size + 5 秒 TTL 内存缓存。
  const CONTEXT_HUD_DEFAULT_LIMIT = 512000;
  const CONTEXT_HUD_CACHE_TTL_MS = 5000;
  const CONTEXT_HUD_TAIL_BYTES = 512 * 1024;
  const CONTEXT_HUD_WARN_PERCENT = 70;
  const CONTEXT_HUD_CRITICAL_PERCENT = 90;
  let contextHudCache = null; // { ts, file, conversationId, mtimeMs, size, stats }

  function findLatestTranscriptFile() {
    const brainDir = join(homedir(), '.gemini', 'antigravity', 'brain');
    if (!existsSync(brainDir)) return null;
    let entries = [];
    try { entries = readdirSync(brainDir, { withFileTypes: true }); } catch { return null; }
    let best = null;
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const file = join(brainDir, ent.name, '.system_generated', 'logs', 'transcript.jsonl');
      try {
        const st = statSync(file);
        if (!st.isFile() || st.size <= 0) continue;
        if (!best || st.mtimeMs > best.mtimeMs) {
          best = { file, conversationId: ent.name, mtimeMs: st.mtimeMs, size: st.size };
        }
      } catch { /* 该会话无 transcript 或不可读，跳过 */ }
    }
    return best;
  }

  // 只读文件尾部 maxBytes 字节（避免 40MB+ transcript 全量读入内存）
  function readFileTail(filePath, maxBytes) {
    let fd = -1;
    try {
      fd = openSync(filePath, 'r');
      const size = fstatSync(fd).size;
      const len = Math.min(size, maxBytes);
      if (len <= 0) return '';
      const start = size - len;
      const buf = Buffer.allocUnsafe(len);
      let readTotal = 0;
      while (readTotal < len) {
        const n = readSync(fd, buf, readTotal, len - readTotal, start + readTotal);
        if (n <= 0) break;
        readTotal += n;
      }
      return buf.subarray(0, readTotal).toString('utf8');
    } catch {
      return '';
    } finally {
      if (fd >= 0) { try { closeSync(fd); } catch { /* ignore */ } }
    }
  }

  // 逆序查找最新一条带 token 计数的记录；找不到时按末尾记录字节数粗估（约 4 字节/token）
  function extractContextHudStats(tailText) {
    const lines = String(tailText || '').split(/\r?\n/);
    let lastLineBytes = 0;
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (!line) continue;
      if (!lastLineBytes) lastLineBytes = Buffer.byteLength(line, 'utf8');
      if (!line.includes('_tokens')) continue;
      let rec = null;
      try { rec = JSON.parse(line); } catch { continue; /* 尾部截断的半行跳过 */ }
      if (!rec || typeof rec !== 'object') continue;
      const inputTokens = Number(rec.input_tokens) || 0;
      const cacheReadTokens = Number(rec.cache_read_tokens) || 0;
      const outputTokens = Number(rec.output_tokens) || 0;
      // 口径与 PreInvocation 上下文监工一致：input + cache_read（不含本轮输出）
      const usedTokens = inputTokens + cacheReadTokens;
      if (usedTokens <= 0) continue;
      return {
        usedTokens,
        cachedRate: Math.round((cacheReadTokens / usedTokens) * 10000) / 10000,
        outputTokens,
        updatedAt: rec.created_at || new Date().toISOString(),
        estimated: false,
      };
    }
    if (lastLineBytes > 0) {
      return { usedTokens: Math.round(lastLineBytes / 4), cachedRate: 0, outputTokens: 0, updatedAt: new Date().toISOString(), estimated: true };
    }
    return null;
  }

  function getContextHud(limitOverride) {
    const maxTokens = (Number.isFinite(limitOverride) && limitOverride > 0) ? Math.round(limitOverride) : CONTEXT_HUD_DEFAULT_LIMIT;
    const unavailable = { ok: true, available: false, conversationId: null, usedTokens: 0, maxTokens, percent: 0, level: 'safe', cachedRate: 0, updatedAt: null };
    const latest = findLatestTranscriptFile();
    if (!latest) return unavailable;
    const now = Date.now();
    let cache = contextHudCache;
    const cacheHit = cache
      && cache.file === latest.file
      && cache.mtimeMs === latest.mtimeMs
      && cache.size === latest.size
      && (now - cache.ts) < CONTEXT_HUD_CACHE_TTL_MS;
    if (!cacheHit) {
      const stats = extractContextHudStats(readFileTail(latest.file, CONTEXT_HUD_TAIL_BYTES));
      if (!stats) return { ...unavailable, conversationId: latest.conversationId };
      cache = { ts: now, file: latest.file, conversationId: latest.conversationId, mtimeMs: latest.mtimeMs, size: latest.size, stats };
      contextHudCache = cache;
    }
    const usedTokens = cache.stats.usedTokens;
    const percent = Math.round((usedTokens / maxTokens) * 1000) / 10;
    const level = percent >= CONTEXT_HUD_CRITICAL_PERCENT ? 'critical' : (percent >= CONTEXT_HUD_WARN_PERCENT ? 'warn' : 'safe');
    return {
      ok: true,
      available: true,
      conversationId: cache.conversationId,
      usedTokens,
      maxTokens,
      percent,
      level,
      cachedRate: cache.stats.cachedRate,
      updatedAt: cache.stats.updatedAt,
      estimated: !!cache.stats.estimated,
    };
  }

  return async function handleSystemRoutes(ctx) {
    const { req, path, url, send, readBody } = ctx;
    if (!path.startsWith('/api/system/')) {
      return false;
    }
      if (path === '/api/system/open-url') {
        if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true; }
        const body = await readBody(req);
        const target = String(body?.url || '').trim();
        // 拒绝 shell 元字符（& ^ % < > | 等）与 CRLF：Windows cmd.exe 会把 & | ^ 当命令分隔/转义符，
        // 例如 https://x.com/?a=1&calc 可导致本地任意命令执行。
        if (!/^(https:\/\/|mailto:)/i.test(target) || /[\r\n\0]/.test(target) || /[&^%<>|"`$!]/.test(target)) {
          { send(400, { ok: false, error: '仅支持 https:// 或 mailto: 链接，且不允许包含 & ^ % < > | 等特殊字符' }); return true; }
        }
        try {
          if (process.platform === 'win32') {
            // 走 shell:false 直接执行，不经过 cmd.exe 解析（避免引号/元字符注入）
            const opener = spawn(target, [], { detached: true, stdio: 'ignore', windowsHide: true, shell: false });
            opener.on('error', () => {
              // 回退：rundll32 打开外链，仍为 shell:false 直接调用（不经 cmd 解析）
              try {
                spawn('rundll32.exe', ['url.dll,FileProtocolHandler', target], { detached: true, stdio: 'ignore', windowsHide: true, shell: false }).unref();
              } catch { /* 打开失败静默 */ }
            });
            opener.unref();
          } else if (process.platform === 'darwin') {
            spawn('open', [target], { detached: true, stdio: 'ignore', shell: false }).unref();
          } else {
            spawn('xdg-open', [target], { detached: true, stdio: 'ignore', shell: false }).unref();
          }
          { send(200, { ok: true, url: target }); return true; }
        } catch (e) {
          { send(500, { ok: false, error: e.message }); return true; }
        }
      }
      // GET /api/system/update/check — 检查 GitHub 仓库更新
      // GET /api/system/context-hud?limit=512000 — 主会话上下文进度 HUD（读最近会话 transcript 尾部的 token 统计）
      if (path === '/api/system/context-hud') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
        const sp = new URL('http://localhost' + url).searchParams;
        const limitRaw = Number(sp.get('limit'));
        const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : 0;
        { send(200, getContextHud(limit)); return true; }
      }
      if (path === '/api/system/update/check') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
        const runGit = (args, timeoutMs = 12000) => new Promise((resolveGit) => {
          execFile('git', ['-C', spaDir, ...args], { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
            resolveGit({ ok: !err, stdout: String(stdout || '').trim(), stderr: String(stderr || '').trim(), err: err ? err.message : '' });
          });
        });
        let currentVersion = 'unknown';
        for (const pjPath of [join(spaDir, 'plugin.json'), join(spaDir, 'plugin', 'plugin.json')]) {
          try {
            if (existsSync(pjPath)) {
              const pj = JSON.parse(readFileSync(pjPath, 'utf8'));
              if (pj && pj.version) { currentVersion = pj.version; break; }
            }
          } catch {}
        }
        const compareSemver = (a, b) => {
          const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
          const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
          const len = Math.max(pa.length, pb.length, 3);
          for (let i = 0; i < len; i++) {
            const d = (pa[i] || 0) - (pb[i] || 0);
            if (d !== 0) return d;
          }
          return 0;
        };
        const channelInfo = readUpdateChannel();
        const isRepo = existsSync(join(spaDir, '.git'));
        if (!isRepo) {
          try {
            const ac = new AbortController();
            const timer = setTimeout(() => ac.abort(), 10000);
            const ghUrl = channelInfo.channel === 'beta'
              ? 'https://api.github.com/repos/ClearloveUzi7/hagemi-crew/releases?per_page=10'
              : 'https://api.github.com/repos/ClearloveUzi7/hagemi-crew/releases/latest';
            const ghRes = await fetch(ghUrl, {
              headers: { 'Accept': 'application/vnd.github+json', 'User-Agent': 'hagemi-crew' },
              signal: ac.signal,
            });
            clearTimeout(timer);
            if (!ghRes.ok) {
              { send(200, { ok: false, hasRepo: false, source: 'github-release', channel: channelInfo.channel, currentVersion, error: `GitHub Releases 查询失败（HTTP ${ghRes.status}）` }); return true; }
            }
            const rawRel = await ghRes.json();
            const rel = Array.isArray(rawRel) ? selectReleaseForChannel(rawRel, channelInfo.channel) : rawRel;
            const latestTag = String(rel?.tag_name || '').trim();
            const latestVersion = latestTag.replace(/^v/i, '');
            const hasUpdate = Boolean(latestVersion && currentVersion !== 'unknown' && compareSemver(latestVersion, currentVersion) > 0);
            { send(200, {
              ok: true,
              hasRepo: false,
              source: 'github-release',
              channel: channelInfo.channel,
              currentVersion,
              latestVersion,
              releaseUrl: String(rel?.html_url || 'https://github.com/ClearloveUzi7/hagemi-crew/releases/latest'),
              hasUpdate,
              behindCount: hasUpdate ? 1 : 0,
              latestSubject: String(rel?.name || latestTag),
            }); return true; }
          } catch (e) {
            { send(200, { ok: false, hasRepo: false, source: 'github-release', channel: channelInfo.channel, currentVersion, error: `无法连接 GitHub Releases 检查更新：${e?.message || e}` }); return true; }
          }
        }
        const headR = await runGit(['rev-parse', '--short', 'HEAD']);
        const branchR = await runGit(['branch', '--show-current']);
        const remoteR = await runGit(['remote', 'get-url', 'origin']);
        const branch = branchR.stdout || 'main';
        const currentCommit = headR.stdout || '';
        const remoteUrl = remoteR.stdout || '';
        if (!remoteUrl) {
          { send(200, { ok: false, hasRepo: true, currentVersion, currentCommit, branch, remoteUrl: '', error: '未配置 origin 远程仓库' }); return true; }
        }
        const fetchR = await runGit(['fetch', 'origin', branch, '--quiet'], 15000);
        if (!fetchR.ok) {
          { send(200, { ok: false, hasRepo: true, currentVersion, currentCommit, branch, remoteUrl, error: fetchR.stderr || fetchR.err || '拉取远端状态失败' }); return true; }
        }
        const behindR = await runGit(['rev-list', '--count', `HEAD..origin/${branch}`]);
        const remHeadR = await runGit(['rev-parse', '--short', `origin/${branch}`]);
        const remMsgR = await runGit(['log', '-1', '--format=%s', `origin/${branch}`]);
        const behindCount = parseInt(behindR.stdout || '0', 10) || 0;
        { send(200, {
          ok: true,
          hasRepo: true,
          currentVersion,
          currentCommit,
          remoteCommit: remHeadR.stdout || '',
          behindCount,
          hasUpdate: behindCount > 0,
          branch,
          remoteUrl,
          latestSubject: remMsgR.stdout || '',
        }); return true; }
      }
      // POST /api/system/update/apply — 一键拉取最新代码并同步插件清单
      if (path === '/api/system/update/apply') {
        if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true; }
        if (!existsSync(join(spaDir, '.git'))) {
          { send(400, { ok: false, hasRepo: false, error: '当前为 AGY Market / 压缩包安装（无 .git），请在 AGY Market 面板更新，或前往 GitHub Releases 下载最新版' }); return true; }
        }
        const runGit = (args, timeoutMs = 20000) => new Promise((resolveGit) => {
          execFile('git', ['-C', spaDir, ...args], { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
            resolveGit({ ok: !err, stdout: String(stdout || '').trim(), stderr: String(stderr || '').trim(), err: err ? err.message : '' });
          });
        });
        const branchR = await runGit(['branch', '--show-current']);
        const branch = branchR.stdout || 'main';
        const pullR = await runGit(['pull', '--ff-only', 'origin', branch], 25000);
        if (!pullR.ok) {
          { send(500, { ok: false, error: pullR.stderr || pullR.err || 'git pull 失败（可能存在本地未提交修改）' }); return true; }
        }
        const headR = await runGit(['rev-parse', '--short', 'HEAD']);
        { send(200, {
          ok: true,
          updated: !/Already up to date/i.test(pullR.stdout),
          commit: headR.stdout || '',
          output: pullR.stdout,
          needRestart: !/Already up to date/i.test(pullR.stdout),
        }); return true; }
      }
      // Wave 2 (W2.2): 免 TUN 独立进程代理管理（严格遵循 NET-01，不改系统代理/TUN/DNS）
      if (path === '/api/system/proxy/config') {
        if (req.method === 'GET') {
          { send(200, { ok: true, config: readProxyConfig() }); return true; }
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          const saved = saveProxyConfig(undefined, body || {});
          { send(saved.ok ? 200 : 400, saved); return true; }
        }
        { send(405, { error: 'method not allowed' }); return true; }
      }
      if (path === '/api/system/proxy/detect') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
        const detected = await detectLocalProxies();
        { send(200, detected); return true; }
      }
      if (path === '/api/system/proxy/test') {
        if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true; }
        const body = await readBody(req);
        const tested = await testProxyDualChannel(body?.proxyUrl || '');
        { send(200, tested); return true; }
      }
      if (path === '/api/system/proxy/shortcut') {
        if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true; }
        const body = await readBody(req);
        const action = body?.action === 'remove' ? 'remove' : 'create';
        const cfg = readProxyConfig();
        const res = await manageProxyShortcut({
          action,
          proxyUrl: body?.proxyUrl || cfg.proxyUrl || '',
          extraBypass: body?.extraBypass || cfg.extraBypass || [],
        });
        { send(res.ok ? 200 : 400, res); return true; }
      }
      // Wave 4 (v2.9.0): Chief of Staff 巡检晨报 + RELEASES.md 放行闸门
      if (path === '/api/system/briefing') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
        const locks = inspectWorkspaceLocks({});
        const briefing = buildChiefOfStaffBriefing({
          cwd: spaDir,
          cleanedZombieLocks: locks.cleaned,
        });
        { send(200, briefing); return true; }
      }
      // Wave 4 (v2.9.0): 伴生插件共存协议（扫描 hagemi-crew-mods-*）
      if (path === '/api/system/companions') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
        const pluginsDir = resolveSiblingPluginsDir(spaDir);
        const discovered = discoverCompanionMods(pluginsDir);
        { send(200, discovered); return true; }
      }
      // Wave 4 (v2.9.0): 双更新渠道（stable / beta）
      if (path === '/api/system/update/channel') {
        if (req.method === 'GET') {
          { send(200, { ok: true, ...readUpdateChannel() }); return true; }
        }
        if (req.method === 'POST') {
          const body = await readBody(req);
          const saved = saveUpdateChannel(body?.channel || 'stable');
          { send(200, saved); return true; }
        }
        { send(405, { error: 'method not allowed' }); return true; }
      }
      // Wave 4 (v2.9.0): 多设备脱敏同步（共享目录 / WebDAV，零 API Key）
      if (path === '/api/system/sync/export') {
        if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true; }
        const body = await readBody(req);
        const ch = readUpdateChannel();
        const snapshot = buildSanitizedSyncSnapshot({
          deviceId: body?.deviceId,
          updateChannel: ch.channel,
          usage: body?.usage || {},
          providers: Array.isArray(body?.providers) ? body.providers : [],
        });
        if (body?.mode === 'webdav' && body?.url) {
          const r = await pushSnapshotWebDav(snapshot, { url: body.url, username: body.username, password: body.password });
          { send(r.ok ? 200 : 400, { ...r, snapshot }); return true; }
        }
        if (body?.targetDir) {
          const r = exportSnapshotToDirectory(snapshot, body.targetDir);
          { send(r.ok ? 200 : 400, { ...r, snapshot }); return true; }
        }
        { send(200, { ok: true, snapshot }); return true; }
      }
      if (path === '/api/system/sync/import') {
        if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true; }
        const body = await readBody(req);
        if (body?.mode === 'webdav' && body?.url) {
          const r = await pullSnapshotWebDav({ url: body.url, username: body.username, password: body.password });
          { send(r.ok ? 200 : 400, r); return true; }
        }
        if (body?.targetDir) {
          const r = importSnapshotsFromDirectory(body.targetDir);
          { send(r.ok ? 200 : 400, r); return true; }
        }
        { send(400, { ok: false, error: '请提供 targetDir 或 WebDAV url' }); return true; }
      }
      { send(404, { error: `unknown endpoint: ${url}` }); return true; }
    return false;
  };
}
