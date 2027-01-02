/**
 * core/routes/chatroom.mjs
 * 哈基米聊天室独立路由处理器（Wave 2.1 从 core/spa-proxy.mjs 拆出）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { callSingleProvider } from '../../vendor/external-orchestrator/lib/llm-client.mjs';
import { parseCharacterCardFromPng, embedCharacterCardInPng, cardToPersona, personaToCard } from '../character-card.mjs';
import { collectGitDiffEvidence } from '../chatroom-evidence.mjs';
import { parseSlashCommand, buildSlashPrompt, pickArenaJudge, SLASH_COMMANDS } from '../chatroom-commands.mjs';
import { executeWorkerTask } from '../../vendor/external-orchestrator/lib/executor.mjs';
import { getLensRuntime, startLensAsk } from '../lens-mcp.mjs';

// ---------- Markdown 导出目录选择辅助 ----------
function expandHomePath(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  if (s === '~') return os.homedir();
  if (s.startsWith('~/') || s.startsWith('~\\')) return path.join(os.homedir(), s.slice(2));
  return s;
}

function getExportShortcuts() {
  const home = os.homedir();
  const out = [{ key: 'home', path: home }];
  const candidates = [
    ['desktop', ['Desktop', '桌面']],
    ['documents', ['Documents', '文档']],
    ['downloads', ['Downloads', '下载']],
  ];
  for (const [key, names] of candidates) {
    for (const name of names) {
      const p = path.join(home, name);
      try {
        if (fs.statSync(p).isDirectory()) { out.push({ key, path: p }); break; }
      } catch {}
    }
  }
  return out;
}

function getExportDrives() {
  if (process.platform !== 'win32') return [];
  const drives = [];
  for (let code = 67; code <= 90; code++) {
    const drive = `${String.fromCharCode(code)}:\\`;
    try {
      if (fs.statSync(drive).isDirectory()) drives.push(drive);
    } catch {}
  }
  return drives;
}

function resolveExistingDir(input) {
  const raw = expandHomePath(input) || os.homedir();
  const abs = path.resolve(raw);
  let st;
  try { st = fs.statSync(abs); } catch { return { ok: false, error: 'directory not found' }; }
  if (!st.isDirectory()) return { ok: false, error: 'not a directory' };
  return { ok: true, dir: abs };
}

export async function handleChatroomRoutes(ctx) {
  const { req, res, path: urlPath, url, send, readBody, spaDir, adapter, traceId, getChatroomBundle } = ctx;
  const spaDirAbs = path.resolve(spaDir);
  const safeDecode = (value) => {
    try { return decodeURIComponent(value); }
    catch { const err = new Error('invalid URI component'); err.statusCode = 400; throw err; }
  };
  if (urlPath !== '/api/chatrooms' && !urlPath.startsWith('/api/chatrooms/')) return false;
      if (urlPath === '/api/chatrooms' || urlPath.startsWith('/api/chatrooms/')) {
        try {
          const { storeMod, engineMod, evalMod, crStore, evalStore, orchStore, memoryIndex, crEngine } = await getChatroomBundle();
          const sub = urlPath.slice('/api/chatrooms'.length) || '/';

          if (sub === '/eval-matrix' && req.method === 'GET') {
            send(200, { ok: true, matrix: evalStore.getMatrix(), slots: evalMod.SLOT_META || {} }); return true;
          }
          if (sub === '/eval/benchmark' && req.method === 'POST') {
            const body = await readBody(req);
            const providerId = String(body?.providerId || '').trim();
            const model = String(body?.model || '').trim();
            const slot = String(body?.slot || 'redteam').trim();
            if (!providerId || !model) { send(400, { ok: false, error: 'providerId and model required' }); return true; }
            const provider = orchStore.getProviderWithSecret(providerId);
            if (!provider) { send(404, { ok: false, error: `provider not found: ${providerId}` }); return true; }
            
            const out = await evalStore.runModelBenchmark({
              providerId,
              model,
              slot,
              orchStore,
              callLlm: ({ model: m, messages, temperature, maxTokens }) =>
                callSingleProvider({ provider, model: m, messages, temperature, maxTokens })
            });
            send(200, { ok: true, ...out }); return true;
          }
          if (sub === '/backup' && req.method === 'GET') {
            send(200, { ok: true, backup: crStore.exportBackupBundle() }); return true;
          }
          if (sub === '/restore' && req.method === 'POST') {
            const body = await readBody(req);
            const restored = crStore.importBackupBundle(body?.backup || body || {});
            send(200, { ok: true, restored }); return true;
          }
          if (sub === '/experts' && req.method === 'GET') {
            const q = String(new URL('http://localhost' + url).searchParams.get('q') || '').trim();
            let experts = [];
            try {
              if (adapter && typeof adapter.callTool === 'function') {
                const r = await adapter.callTool('so_agency_search_experts', { query: q || '架构 产品 心理 写 设 运', limit: 24 }, traceId);
                const txt = r?.result?.content?.[0]?.text || '';
                const parsed = JSON.parse(txt);
                experts = Array.isArray(parsed) ? parsed : (parsed?.experts || parsed?.results || []);
              }
            } catch {}
            send(200, { ok: true, experts }); return true;
          }

          if (sub === '/' && req.method === 'GET') {
            const rooms = crStore.listRooms().map((r) => ({
              ...r,
              messageCount: crStore.listMessages(r.id).length,
            }));
            send(200, {
              ok: true,
              rooms,
              templates: storeMod.ROOM_TEMPLATES || [],
              personas: crStore.listPersonas(),
              modePresets: storeMod.MODE_PRESETS || {},
              userProfile: typeof crStore.getUserProfile === 'function' ? crStore.getUserProfile() : null,
              hostProfile: typeof crStore.getHostProfile === 'function' ? crStore.getHostProfile() : null,
              modelHealth: typeof crEngine.getModelHealthSnapshot === 'function' ? crEngine.getModelHealthSnapshot() : {},
            }); return true;
          }
          if (sub === '/user-profile' && req.method === 'GET') {
            send(200, { ok: true, userProfile: crStore.getUserProfile() }); return true;
          }
          if (sub === '/user-profile' && (req.method === 'PUT' || req.method === 'POST')) {
            const body = await readBody(req);
            const userProfile = crStore.saveUserProfile(body || {});
            send(200, { ok: true, userProfile }); return true;
          }
          if (sub === '/host-profile' && req.method === 'GET') {
            send(200, { ok: true, hostProfile: crStore.getHostProfile() }); return true;
          }
          if (sub === '/host-profile' && (req.method === 'PUT' || req.method === 'POST')) {
            const body = await readBody(req);
            const hostProfile = crStore.saveHostProfile(body || {});
            send(200, { ok: true, hostProfile }); return true;
          }
          if (sub === '/' && req.method === 'POST') {
            const body = await readBody(req);
            let room;
            if (body?.templateId && typeof crStore.createRoomFromTemplate === 'function') {
              room = crStore.createRoomFromTemplate(body.templateId, {
                title: body.title || undefined,
                workspacePath: body.workspacePath || spaDirAbs,
              });
            } else {
              room = crStore.createRoom({
                title: body?.title || '新建讨论组',
                mode: body?.mode || 'debate',
                rules: body?.rules || undefined,
                members: Array.isArray(body?.members) ? body.members : undefined,
                workspacePath: body?.workspacePath || spaDirAbs,
              });
            }
            if (body?.autoAssign !== false && Array.isArray(room.members) && room.members.length) {
              const assigned = engineMod.autoAssignHeterogeneousModels(room.members, orchStore);
              room = crStore.updateRoomMeta(room.id, (r) => ({ ...r, members: assigned }));
            }
            send(200, { ok: true, room }); return true;
          }
          if (sub === '/personas' && req.method === 'POST') {
            const body = await readBody(req);
            const persona = crStore.upsertPersona(body || {});
            send(200, { ok: true, persona, personas: crStore.listPersonas() }); return true;
          }
          if (sub === '/personas/import-card' && req.method === 'POST') {
            const body = await readBody(req, 8 * 1024 * 1024);
            let card = null;
            let avatarDataUrl = String(body?.avatarDataUrl || '');
            if (body?.pngBase64) {
              const rawB64 = String(body.pngBase64).replace(/^data:image\/png;base64,/i, '');
              const pngBuf = Buffer.from(rawB64, 'base64');
              const parsed = parseCharacterCardFromPng(pngBuf);
              if (!parsed.ok) { send(400, { ok: false, error: parsed.error }); return true; }
              card = parsed.card;
              if (!avatarDataUrl && rawB64.length <= 1.5 * 1024 * 1024) {
                avatarDataUrl = `data:image/png;base64,${rawB64}`;
              }
            } else if (body?.card && typeof body.card === 'object') {
              card = body.card;
            } else if (typeof body?.jsonText === 'string') {
              try { card = JSON.parse(body.jsonText); } catch (e) { send(400, { ok: false, error: `JSON 解析失败: ${e.message}` }); return true; }
            } else {
              send(400, { ok: false, error: '请提供 pngBase64 或 card JSON' }); return true;
            }
            const mapped = cardToPersona(card, avatarDataUrl);
            const saved = crStore.upsertPersona(mapped);
            send(200, { ok: true, persona: saved, personas: crStore.listPersonas() }); return true;
          }
          const expCardMatch = sub.match(/^\/personas\/([^/]+)\/export-card$/);
          if (expCardMatch && req.method === 'GET') {
            const pid = safeDecode(expCardMatch[1]);
            const target = crStore.listPersonas().find((p) => p.id === pid);
            if (!target) { send(404, { ok: false, error: 'persona not found' }); return true; }
            const sp = new URL('http://localhost' + url).searchParams;
            const fmt = String(sp.get('format') || 'json').toLowerCase();
            const cardObj = personaToCard(target);
            if (fmt === 'png') {
              let basePng = null;
              if (typeof target.avatarUrl === 'string' && /^data:image\/png;base64,/i.test(target.avatarUrl)) {
                try { basePng = Buffer.from(target.avatarUrl.replace(/^data:image\/png;base64,/i, ''), 'base64'); } catch {}
              }
              const outPng = embedCharacterCardInPng(basePng, cardObj);
              // pid 来自 decodeURIComponent，可能含引号/空格/非 ASCII，需清洗后再放进响应头
              const safeName = String(pid).replace(/[^a-zA-Z0-9_-]/g, '_') || 'character';
              res.writeHead(200, {
                'Content-Type': 'image/png',
                'Content-Disposition': `attachment; filename="${safeName}.png"`
              });
              res.end(outPng);
              return true;
            }
            send(200, { ok: true, card: cardObj }); return true;
          }
          if (sub === '/personas/trash' && req.method === 'GET') {
            send(200, { ok: true, trash: crStore.listTrashPersonas() }); return true;
          }
          if (sub === '/personas/restore' && req.method === 'POST') {
            const body = await readBody(req);
            const restored = crStore.restorePersonaFromTrash(body?.file || '');
            send(200, { ok: true, persona: restored, personas: crStore.listPersonas(), trash: crStore.listTrashPersonas() }); return true;
          }
          if (sub.startsWith('/personas/') && req.method === 'DELETE') {
            const pid = safeDecode(sub.slice('/personas/'.length));
            const deleted = crStore.deletePersona(pid);
            send(200, { ok: true, deleted, personas: crStore.listPersonas() }); return true;
          }
          if (sub === '/memory/search' && req.method === 'GET') {
            const sp = new URL('http://localhost' + url).searchParams;
            const q = String(sp.get('q') || '').trim();
            const qRoom = String(sp.get('roomId') || '').trim();
            const qSource = String(sp.get('source') || '').trim();
            const incIntimate = sp.get('includeIntimate') === '1';
            try { memoryIndex.syncChatroomStore(crStore); } catch {}
            const hits = memoryIndex.search(q, {
              roomId: qRoom,
              source: qSource,
              includeIntimate: incIntimate,
              limit: 20
            });
            send(200, { ok: true, hits, stats: memoryIndex.stats() }); return true;
          }
          if (sub === '/memory/stats' && req.method === 'GET') {
            send(200, { ok: true, stats: memoryIndex.stats() }); return true;
          }
          if (sub.startsWith('/journal/') && sub.endsWith('/star') && req.method === 'POST') {
            const eid = safeDecode(sub.slice('/journal/'.length, -'/star'.length));
            const updated = crStore.toggleJournalStar(eid);
            send(200, { ok: true, entry: updated }); return true;
          }
          if (sub === '/workspace-snippet' && req.method === 'POST') {
            const body = await readBody(req);
            const workspaceRoot = path.resolve(ctx.workspaceDir || ctx.cwd || process.cwd());
            if (body?.kind === 'git-diff') {
              let diff = '';
              try {
                const { execFileSync } = await import('node:child_process');
                diff = execFileSync('git', ['diff', '--stat', '--', '.'], { cwd: workspaceRoot, encoding: 'utf8', timeout: 4000 });
              } catch (e) {
                diff = String(e?.message || 'git diff unavailable');
              }
              send(200, { ok: true, name: 'git-diff-stat.txt', content: diff.slice(0, 6000) });
              return true;
            }
            const rel = String(body?.filePath || '').trim();
            if (!rel) { send(400, { ok: false, error: 'filePath required' }); return true; }
            const abs = path.resolve(workspaceRoot, rel);
            const check = path.relative(workspaceRoot, abs);
            if (!check || check === '..' || check.startsWith('..' + path.sep) || path.isAbsolute(check)) {
              send(403, { ok: false, error: 'path outside workspace is forbidden' }); return true;
            }
            let st = null;
            let realAbs = '';
            let rootReal = '';
            try {
              st = fs.statSync(abs);
              realAbs = fs.realpathSync(abs);
              rootReal = fs.realpathSync(workspaceRoot);
            } catch { send(404, { ok: false, error: 'file not found' }); return true; }
            const realCheck = path.relative(rootReal, realAbs);
            if (!realCheck || realCheck === '..' || realCheck.startsWith('..' + path.sep) || path.isAbsolute(realCheck)) {
              send(403, { ok: false, error: 'path outside workspace is forbidden' }); return true;
            }
            if (!st.isFile()) { send(400, { ok: false, error: 'not a file' }); return true; }
            if (typeof engineMod?.isBlockedContextFile === 'function' && engineMod.isBlockedContextFile(realCheck)) {
              send(403, { ok: false, error: 'sensitive file is forbidden' }); return true;
            }
            const startLine = Math.max(1, Math.floor(Number(body?.startLine) || 1));
            const maxLines = Math.min(150, Math.max(10, Math.floor(Number(body?.maxLines) || 120)));
            const raw = fs.readFileSync(abs, 'utf8');
            const sliced = raw.split(/\r?\n/).slice(startLine - 1, startLine - 1 + maxLines).join('\n').slice(0, 8192);
            send(200, { ok: true, name: `${path.basename(abs)}#L${startLine}`, content: sliced });
            return true;
          }
          // Markdown 导出：目录浏览 / 新建文件夹（供前端自选保存目录）
          if (sub === '/fs/dirs' && req.method === 'GET') {
            const sp = new URL('http://localhost' + url).searchParams;
            const resolved = resolveExistingDir(sp.get('path') || '');
            if (!resolved.ok) { send(400, { ok: false, error: resolved.error, path: String(sp.get('path') || '') }); return true; }
            const dir = resolved.dir;
            const dirs = [];
            let truncated = false;
            try {
              const entries = fs.readdirSync(dir, { withFileTypes: true });
              for (const ent of entries) {
                if (dirs.length >= 500) { truncated = true; break; }
                const name = String(ent.name || '');
                if (!name || name.startsWith('.')) continue;
                let isDir = ent.isDirectory();
                if (!isDir && ent.isSymbolicLink()) {
                  try { isDir = fs.statSync(path.join(dir, name)).isDirectory(); } catch { isDir = false; }
                }
                if (isDir) dirs.push({ name, path: path.join(dir, name) });
              }
            } catch (e) {
              send(400, { ok: false, error: `cannot read directory: ${e.message}`, path: dir }); return true;
            }
            dirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
            const parentDir = path.dirname(dir);
            send(200, {
              ok: true,
              path: dir,
              parent: parentDir !== dir ? parentDir : null,
              dirs,
              truncated,
              shortcuts: getExportShortcuts(),
              drives: getExportDrives(),
            });
            return true;
          }
          if (sub === '/fs/mkdir' && req.method === 'POST') {
            const body = await readBody(req);
            const baseRes = resolveExistingDir(body?.path);
            if (!baseRes.ok) { send(400, { ok: false, error: baseRes.error }); return true; }
            const name = String(body?.name || '').trim();
            if (!name || name === '.' || name === '..' || /[\\/:*?"<>|]/.test(name)) {
              send(400, { ok: false, error: 'invalid folder name' }); return true;
            }
            const target = path.join(baseRes.dir, name);
            if (path.dirname(target) !== baseRes.dir) { send(400, { ok: false, error: 'invalid folder name' }); return true; }
            if (fs.existsSync(target)) { send(409, { ok: false, error: 'folder already exists', path: target }); return true; }
            try { fs.mkdirSync(target); } catch (e) { send(500, { ok: false, error: e.message }); return true; }
            send(200, { ok: true, path: target });
            return true;
          }
          if (sub === '/abort-all' && req.method === 'POST') {
            crEngine.abortAllRooms();
            send(200, { ok: true }); return true;
          }

          // ===== 房间回收站路由（7 天保留）=====
          if (sub === '/trash' && req.method === 'GET') {
            send(200, { ok: true, trash: crStore.listTrashRooms(), ttlDays: 7 }); return true;
          }
          if (sub === '/trash/restore' && req.method === 'POST') {
            const body = await readBody(req);
            const trashId = String(body?.trashId || '').trim();
            if (!trashId || trashId === '.' || trashId === '..' || trashId.includes('..') || /[\\/]/.test(trashId)) {
              send(400, { ok: false, error: 'invalid trashId' }); return true;
            }
            try {
              const room = crStore.restoreRoomFromTrash(trashId);
              send(200, { ok: true, room, rooms: crStore.listRooms(), trash: crStore.listTrashRooms() });
            } catch (err) {
              send(404, { ok: false, error: String(err?.message || err) });
            }
            return true;
          }
          if (sub === '/trash/empty' && req.method === 'POST') {
            const cleared = crStore.emptyTrashRooms();
            send(200, { ok: true, cleared, trash: [] }); return true;
          }
          const trashDelMatch = sub.match(/^\/trash\/([^/]+)$/);
          if (trashDelMatch && req.method === 'DELETE') {
            const trashId = safeDecode(trashDelMatch[1] || '').trim();
            if (!trashId || trashId === '.' || trashId === '..' || trashId.includes('..') || /[\\/]/.test(trashId)) {
              send(400, { ok: false, error: 'invalid trashId' }); return true;
            }
            const deleted = crStore.purgeTrashRoom(trashId);
            send(200, { ok: true, deleted, trash: crStore.listTrashRooms() }); return true;
          }

          const segs = sub.replace(/^\/+/, '').split('/');
          const roomId = safeDecode(segs[0] || '');
          const action = segs[1] || '';
          if (!roomId) { send(400, { ok: false, error: 'roomId required' }); return true; }

          if (!action && req.method === 'GET') {
            const room = crStore.getRoom(roomId);
            if (!room) { send(404, { ok: false, error: 'room not found' }); return true; }
            send(200, {
              ok: true,
              room,
              messages: crStore.listMessages(roomId),
              summaries: crStore.listSummaries(roomId),
              snapshot: crEngine.getActiveSnapshot(roomId),
            }); return true;
          }
          if (!action && req.method === 'PATCH') {
            const body = await readBody(req);
            const cur = crStore.getRoom(roomId);
            if (!cur) { send(404, { ok: false, error: 'room not found' }); return true; }
            const nextMode = body?.mode || cur.mode;
            const preset = (storeMod.MODE_PRESETS || {})[nextMode];
            const nextRules = body?.rules
              ? { ...(cur.rules || {}), ...body.rules }
              : (body?.mode && preset ? { ...preset.rules } : cur.rules);
            const room = crStore.updateRoomMeta(roomId, (r) => {
              const nextState = { ...(r.state || {}) };
              if (body?.resetBudget === true) {
                nextState.totalInputTokens = 0;
                nextState.totalOutputTokens = 0;
              }
              return {
                ...r,
                title: body?.title !== undefined ? body.title : r.title,
                pinned: body?.pinned !== undefined ? Boolean(body.pinned) : Boolean(r.pinned),
                pinnedAt: body?.pinned !== undefined ? (body.pinned ? Date.now() : null) : r.pinnedAt,
                mode: nextMode,
                billingMode: body?.billingMode !== undefined ? body.billingMode : (body?.mode && preset ? preset.billingMode : r.billingMode),
                rules: nextRules,
                members: Array.isArray(body?.members) ? body.members : r.members,
                contextRefs: Array.isArray(body?.contextRefs) ? body.contextRefs : r.contextRefs,
                lorebook: Array.isArray(body?.lorebook) ? body.lorebook : r.lorebook,
                workspacePath: body?.workspacePath !== undefined ? body.workspacePath : r.workspacePath,
                state: nextState,
              };
            });
            send(200, { ok: true, room }); return true;
          }
          if (!action && req.method === 'DELETE') {
            crEngine.abortRoom(roomId);
            const deleted = crStore.deleteRoom(roomId);
            send(200, { ok: true, deleted }); return true;
          }
          if (action === 'fork' && req.method === 'POST') {
            const body = await readBody(req);
            if (!crStore.getRoom(roomId)) { send(404, { ok: false, error: 'room not found' }); return true; }
            const forked = crStore.forkRoomFromMessage(roomId, body?.msgId || '', body?.title || '');
            send(200, { ok: true, ...forked }); return true;
          }
          if (action === 'vote' && req.method === 'POST') {
            const body = await readBody(req);
            const topic = String(body?.topic || '').trim();
            if (!topic) { send(400, { ok: false, error: 'topic required' }); return true; }
            const room = crStore.getRoom(roomId);
            if (!room) { send(404, { ok: false, error: 'room not found' }); return true; }
            const active = (room.members || []).filter((m) => m && !m.muted && !m.disabled);
            if (!active.length) { send(400, { ok: false, error: 'no active members' }); return true; }
            const votePrompt = `针对议题「${topic}」，请严格只输出一行 JSON（不要 Markdown 代码块）：{"stance":"support|oppose|abstain","confidence":1到5整数,"reason":"不超过35字的核心理由"}`;
            const results = await Promise.all(active.map(async (m) => {
              const mid = m.memberId || m.id;
              const displayName = m.displayName || m.name || mid;
              try {
                const raw = await crEngine.callSingleMemberQuick(room, m, votePrompt, { maxTokens: 160 });
                const cleaned = String(raw || '').replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
                const match = cleaned.match(/\{[\s\S]*\}/);
                let parsed = {};
                try { parsed = match ? JSON.parse(match[0]) : {}; } catch { parsed = {}; }
                return {
                  memberId: mid,
                  displayName,
                  stance: ['support', 'oppose', 'abstain'].includes(parsed.stance) ? parsed.stance : 'abstain',
                  confidence: Math.max(1, Math.min(5, Math.round(Number(parsed.confidence) || 3))),
                  reason: String(parsed.reason || cleaned || '').replace(/\s+/g, ' ').slice(0, 80)
                };
              } catch (err) {
                return { memberId: mid, displayName, stance: 'abstain', confidence: 1, reason: `投票失败：${String(err?.message || err).slice(0, 60)}` };
              }
            }));
            const msg = crStore.appendMessage(roomId, {
              role: 'system',
              senderType: 'vote',
              senderName: '圆桌投票',
              content: JSON.stringify({ topic, results }),
              visibility: 'public',
              round: room?.state?.round || 0,
              turn: room?.state?.turnSeq || 0,
              createdAt: Date.now()
            });
            try { crEngine._emit?.(roomId, { type: 'member_message', message: msg }); } catch {}
            send(200, { ok: true, topic, results, message: msg }); return true;
          }
          if (action === 'events' && req.method === 'GET') {
            res.writeHead(200, {
              'Content-Type': 'text/event-stream; charset=utf-8',
              'Cache-Control': 'no-cache',
              'Connection': 'keep-alive',
            });
            const snap = crEngine.getActiveSnapshot(roomId);
            if (snap) res.write(`data: ${JSON.stringify({ type: 'snapshot', snapshot: snap })}\n\n`);
            const unsub = crEngine.subscribeEvents(roomId, (ev) => {
              if (!res.destroyed && !res.writableEnded) {
                try { res.write(`data: ${JSON.stringify(ev)}\n\n`); } catch {}
              }
            });
            const keepAlive = setInterval(() => {
              if (!res.destroyed && !res.writableEnded) {
                try { res.write(': ping\n\n'); } catch {}
              }
            }, 25000);
            req.on('close', () => { clearInterval(keepAlive); try { unsub(); } catch {} });
            return true;
          }
          if (action === 'turn' && req.method === 'POST') {
            const body = await readBody(req);
            const result = await crEngine.runUserTurn(roomId, {
              content: String(body?.content || ''),
              mentions: Array.isArray(body?.mentions) ? body.mentions : [],
              attachments: Array.isArray(body?.attachments) ? body.attachments : [],
              replyTo: body?.replyTo || null,
            });
            send(200, { ok: true, ...result, modelHealth: crEngine.getModelHealthSnapshot() }); return true;
          }
          if (action === 'check-health' && req.method === 'POST') {
            const modelHealth = await crEngine.checkRoomMembersHealth(roomId);
            send(200, { ok: true, modelHealth }); return true;
          }
          if (action === 'next-round' && req.method === 'POST') {
            const result = await crEngine.runNextRound(roomId);
            send(200, { ok: true, ...result }); return true;
          }
          if (action === 'auto-chat' && req.method === 'POST') {
            const body = await readBody(req);
            const result = await crEngine.runAutoChat(roomId, { rounds: Number(body?.rounds) || 3 });
            send(200, { ok: true, result }); return true;
          }
          if (action === 'abort' && req.method === 'POST') {
            const aborted = crEngine.abortRoom(roomId);
            send(200, { ok: true, aborted }); return true;
          }
          if (action === 'summarize' && req.method === 'POST') {
            const body = await readBody(req);
            const summary = await crEngine.summarizeRoom(roomId, { chairMemberId: body?.chairMemberId || null });
            send(200, { ok: true, summary }); return true;
          }
          if (action === 'regenerate' && req.method === 'POST') {
            const body = await readBody(req);
            const message = await crEngine.regenerateMessage(roomId, body?.msgId, {
              providerId: body?.providerId,
              model: body?.model,
            });
            send(200, { ok: true, message }); return true;
          }
          if (action === 'truncate' && req.method === 'POST') {
            const body = await readBody(req);
            const resTrunc = crStore.truncateMessagesFrom(roomId, body?.msgId);
            send(200, { ok: true, ...resTrunc }); return true;
          }
          if (action === 'feedback' && req.method === 'POST') {
            const body = await readBody(req);
            const msgId = String(body?.messageId || body?.msgId || '');
            const kind = body?.kind === 'boost' || body?.kind === 'skip' ? body.kind : '';
            const updated = typeof crStore.updateMessage === 'function'
              ? crStore.updateMessage(roomId, msgId, (m) => ({ ...m, hostFeedback: kind }))
              : null;
            send(200, { ok: Boolean(updated), messageId: msgId, hostFeedback: kind }); return true;
          }
          if (action === 'git-diff' && req.method === 'POST') {
            const body = await readBody(req);
            const mode = ['unstaged', 'staged', 'last_commit', ''].includes(body?.mode) ? body.mode : '';
            const room = crStore.updateRoomMeta(roomId, (r) => ({ ...r, rules: { ...(r.rules || {}), gitDiffMode: mode } }));
            send(200, { ok: true, gitDiffMode: mode, room }); return true;
          }
          if (action === 'verify-round' && req.method === 'POST') {
            const body = await readBody(req);
            const testSummary = String(body?.testSummary || '').trim().slice(0, 3000);
            const diffMode = ['unstaged', 'staged', 'last_commit'].includes(body?.diffMode) ? body.diffMode : 'unstaged';
            const goldfish = body?.goldfish === true;
            const cur = crStore.getRoom(roomId);
            if (!cur) { send(404, { ok: false, error: 'room not found' }); return true; }
            if (cur.rules?.intimate) { send(403, { ok: false, error: 'intimate room blocks git diff verify' }); return true; }
            const diffEv = collectGitDiffEvidence(cur.workspacePath, {
              mode: diffMode,
              isBlockedFile: engineMod.isBlockedContextFile,
              sanitize: engineMod.sanitizeContextText,
            });
            const prompt = [
              goldfish ? '【🐟 金鱼零前文盲审 · 红队验收】' : '【执行结果回流 · 红队验收】',
              goldfish
                ? '你处于金鱼零前文盲审模式（已清空过往讨论记录）。请仅基于下方客观代码变更与测试输出独立挑刺，核查潜在缺陷、遗漏边界与回归风险：'
                : '已按上一阶段圆桌共识完成代码修改，请对照你们之前提出的风险与假设逐条核销（通过/未覆盖/新引入风险）：',
              testSummary ? `\n【测试输出摘要】\n${testSummary}` : '',
              diffEv.ok ? `\n${diffEv.block}` : '\n（当前工作区未检测到新的 Git Diff）',
            ].filter(Boolean).join('\n');
            const redTeam = (cur.members || [])
              .filter((m) => !m.muted && /devil|skeptic|ops|architect/i.test(String(m.personaId || m.id || '')))
              .map((m) => m.id);
            const result = await crEngine.runUserTurn(roomId, {
              content: prompt,
              mentions: redTeam.length ? redTeam : ['__all__'],
              goldfish,
            });
            send(200, { ok: true, goldfish, result }); return true;
          }
          if (action === 'dispatch' && req.method === 'POST') {
            const body = await readBody(req);
            const cur = crStore.getRoom(roomId);
            if (!cur) { send(404, { ok: false, error: 'room not found' }); return true; }
            if (cur.rules?.intimate) { send(403, { ok: false, error: 'intimate room blocks workspace dispatch' }); return true; }
            const taskText = String(body?.task || '').trim();
            if (!taskText) { send(400, { ok: false, error: 'task required' }); return true; }
            const cwd = String(body?.cwd || cur.workspacePath || '').trim();
            if (!cwd || !fs.existsSync(cwd)) {
              send(400, { ok: false, error: '房间未绑定有效工作区目录，请先在设置中指定工作区路径' });
              return true;
            }
            const mode = ['readonly', 'edit', 'full'].includes(body?.mode) ? body.mode : 'edit';
            const useWorktree = body?.useWorktree !== false && mode !== 'readonly';
            const profile = String(body?.profile || 'coder').trim() || 'coder';
            const resExec = await executeWorkerTask(orchStore, {
              cwd,
              task: taskText,
              mode,
              profile,
              useWorktree,
              maxTurns: Math.min(20, Math.max(2, Number(body?.maxTurns) || 10)),
            });
            const modified = [...(resExec?.modifiedFiles || []), ...(resExec?.createdFiles || [])];
            const receiptLines = [
              `【🚀 聊天室直派 Worktree 执行回执】`,
              `- 状态：${resExec?.ok ? '✅ 完成' : '❌ 失败/中止'}（mode=${mode}, worktree=${useWorktree}）`,
              `- 变动文件（${modified.length}）：${modified.length ? modified.slice(0, 10).join(', ') : '无'}`,
              `- 摘要：${String(resExec?.summary || resExec?.error || '无输出').slice(0, 1200)}`,
              `（可点击顶栏「🐟 盲审验收」直接召集红队核查本次改动）`,
            ];
            const receiptMsg = crStore.appendMessage(roomId, {
              role: 'assistant',
              senderType: 'system',
              senderName: '🚀 执行回执',
              avatar: '🚀',
              content: receiptLines.join('\n'),
              createdAt: Date.now(),
            });
            send(200, { ok: Boolean(resExec?.ok), result: resExec, message: receiptMsg });
            return true;
          }
          if (action === 'slash' && req.method === 'POST') {
            const body = await readBody(req);
            const cur = crStore.getRoom(roomId);
            if (!cur) { send(404, { ok: false, error: 'room not found' }); return true; }
            const parsed = parseSlashCommand(body?.content || '');
            if (!parsed) {
              send(400, { ok: false, error: 'unsupported slash command', supported: SLASH_COMMANDS });
              return true;
            }
            const msgs = crStore.listMessages(roomId) || [];
            const built = buildSlashPrompt(parsed, { roomTitle: cur.title, recentMessages: msgs });
            if (built?.mode === 'local_spec') {
              const specMsg = crStore.appendMessage(roomId, {
                role: 'assistant',
                senderType: 'system',
                senderName: '📋 ToSpec 规格书',
                avatar: '📋',
                content: built.markdown,
                createdAt: Date.now(),
              });
              send(200, { ok: true, command: 'spec', markdown: built.markdown, message: specMsg });
              return true;
            }
            if (built?.mode === 'verify') {
              if (cur.rules?.intimate) { send(403, { ok: false, error: 'intimate room blocks git diff verify' }); return true; }
              const diffEv = collectGitDiffEvidence(cur.workspacePath, {
                mode: 'unstaged',
                isBlockedFile: engineMod.isBlockedContextFile,
                sanitize: engineMod.sanitizeContextText,
              });
              const prompt = [
                '【🐟 /verify 金鱼零前文盲审 · 红队验收】',
                built.testSummary ? `\n【测试摘要】\n${built.testSummary}` : '',
                diffEv.ok ? `\n${diffEv.block}` : '\n（当前工作区未检测到新的 Git Diff）',
              ].filter(Boolean).join('\n');
              const redTeam = (cur.members || [])
                .filter((m) => !m.muted && /devil|skeptic|ops|architect/i.test(String(m.personaId || m.id || '')))
                .map((m) => m.id);
              const result = await crEngine.runUserTurn(roomId, {
                content: prompt,
                mentions: redTeam.length ? redTeam : ['__all__'],
                goldfish: true,
              });
              send(200, { ok: true, command: 'verify', goldfish: true, result });
              return true;
            }
            if (built?.mode === 'arena') {
              const arenaPlan = pickArenaJudge(cur.members || []);
              const candIds = arenaPlan.candidates.map((m) => m.memberId || m.id).filter(Boolean);
              const result = await crEngine.runUserTurn(roomId, {
                content: built.prompt,
                mentions: candIds.length ? candIds : ['__all__'],
              });
              send(200, {
                ok: true,
                command: 'arena',
                judge: arenaPlan.judge ? { id: arenaPlan.judge.memberId || arenaPlan.judge.id, name: arenaPlan.judge.displayName || arenaPlan.judge.id } : null,
                crossVendor: arenaPlan.crossVendor,
                sameVendorFallback: arenaPlan.sameVendorFallback,
                result,
              });
              return true;
            }
            if (built?.mode === 'dispatch') {
              send(200, { ok: true, command: 'dispatch', delegateTo: 'dispatch', task: built.task });
              return true;
            }
            const result = await crEngine.runUserTurn(roomId, { content: built.prompt });
            send(200, { ok: true, command: parsed.command, result });
            return true;
          }
          if (action === 'auto-assign' && req.method === 'POST') {
            const cur = crStore.getRoom(roomId);
            if (!cur) { send(404, { ok: false, error: 'room not found' }); return true; }
            const assigned = engineMod.autoAssignHeterogeneousModels(cur.members || [], orchStore);
            const room = crStore.updateRoomMeta(roomId, (r) => ({ ...r, members: assigned }));
            send(200, { ok: true, room }); return true;
          }
          if (action === 'smart-seat' && req.method === 'POST') {
            const cur = crStore.getRoom(roomId);
            if (!cur) { send(404, { ok: false, error: 'room not found' }); return true; }
            const seated = evalStore.recommendSeating(cur.members || [], orchStore, { mode: cur.mode });
            const room = crStore.updateRoomMeta(roomId, (r) => ({ ...r, members: seated }));
            send(200, { ok: true, room, matrix: evalStore.getMatrix() }); return true;
          }
          if (action === 'memory' && req.method === 'GET') {
            const cur = crStore.getRoom(roomId);
            const globalNotes = {};
            for (const m of (cur?.members || [])) {
              const gk = m?.personaId || m?.expertId || '';
              if (gk && typeof crStore.getPersonaGlobalNotes === 'function') {
                globalNotes[m.memberId || m.id] = { key: gk, notes: crStore.getPersonaGlobalNotes(gk) };
              }
            }
            send(200, {
              ok: true,
              memory: crStore.getRoomMemory(roomId),
              episodes: crStore.listEpisodes(roomId),
              globalNotes,
            }); return true;
          }
          if (action === 'memory' && segs[2] === 'pin-message' && req.method === 'POST') {
            const body = await readBody(req);
            const text = String(body?.text || '').trim();
            if (!text) { send(400, { ok: false, error: 'text required' }); return true; }
            const memory = crStore.addSharedFact(roomId, text, 'pinned_message', { layer: 'knowledge', importance: 0.8 });
            crEngine.invalidateMemoryCache(roomId);
            try {
              const curRoom = crStore.getRoom(roomId);
              const latest = (memory.sharedFacts || []).slice(-1)[0];
              if (latest) {
                memoryIndex.upsert({
                  id: `room_fact:${roomId}:${latest.id}`,
                  source: 'chatroom_mem',
                  roomId,
                  layer: 'knowledge',
                  importance: 0.8,
                  intimate: Boolean(curRoom?.rules?.intimate),
                  title: curRoom?.title || roomId,
                  content: latest.text
                });
              }
            } catch {}
            send(200, { ok: true, memory }); return true;
          }
          if (action === 'memory' && segs[2] === 'fact' && req.method === 'POST') {
            const body = await readBody(req);
            const memory = crStore.addSharedFact(roomId, body?.text || '', body?.source || 'manual', {
              layer: body?.layer,
              importance: body?.importance
            });
            crEngine.invalidateMemoryCache(roomId);
            try {
              const curRoom = crStore.getRoom(roomId);
              const latest = (memory.sharedFacts || []).slice(-1)[0];
              if (latest) {
                memoryIndex.upsert({
                  id: `room_fact:${roomId}:${latest.id}`,
                  source: 'chatroom_mem',
                  roomId,
                  layer: latest.layer || 'structural',
                  importance: latest.importance ?? 0.65,
                  intimate: Boolean(curRoom?.rules?.intimate),
                  supersedes: body?.supersedes || '',
                  title: curRoom?.title || roomId,
                  content: latest.text
                });
              }
            } catch {}
            send(200, { ok: true, memory }); return true;
          }
          if (action === 'memory' && segs[2] === 'fact' && segs[3] && req.method === 'DELETE') {
            const force = new URL('http://localhost' + url).searchParams.get('force') === '1';
            const fid = safeDecode(segs[3]);
            const memory = crStore.removeSharedFact(roomId, fid, { force });
            crEngine.invalidateMemoryCache(roomId);
            try { memoryIndex.remove(`room_fact:${roomId}:${fid}`, { force }); } catch {}
            send(200, { ok: true, memory }); return true;
          }
          if (action === 'journal' && req.method === 'GET') {
            const pk = String(new URL('http://localhost' + url).searchParams.get('personaKey') || '').trim();
            send(200, { ok: true, entries: crStore.listPersonaJournal(pk) }); return true;
          }
          if (action === 'journal' && req.method === 'POST') {
            const body = await readBody(req);
            const entry = crStore.addPersonaJournal(body?.personaKey || '', {
              text: body?.text || '',
              starred: Boolean(body?.starred),
              roomId
            });
            crEngine.invalidateMemoryCache(roomId);
            send(200, { ok: true, entry }); return true;
          }
          if (action === 'memory' && segs[2] === 'note' && req.method === 'POST') {
            const body = await readBody(req);
            const memory = crStore.addMemberNote(roomId, body?.memberId || '', body?.text || '');
            if (body?.crossRoom === true) {
              const cur = crStore.getRoom(roomId);
              const mem = (cur?.members || []).find((m) => (m.memberId || m.id) === body?.memberId);
              const gk = mem?.personaId || mem?.expertId || '';
              if (gk && typeof crStore.addPersonaGlobalNote === 'function') {
                crStore.addPersonaGlobalNote(gk, body?.text || '', roomId);
              }
            }
            send(200, { ok: true, memory }); return true;
          }
          if (action === 'memory' && segs[2] === 'note' && segs[3] && segs[4] && req.method === 'DELETE') {
            const memory = crStore.removeMemberNote(roomId, safeDecode(segs[3]), safeDecode(segs[4]));
            send(200, { ok: true, memory }); return true;
          }
          if (action === 'memory' && segs[2] === 'global-note' && segs[3] && segs[4] && req.method === 'DELETE') {
            const notes = crStore.removePersonaGlobalNote(safeDecode(segs[3]), safeDecode(segs[4]));
            send(200, { ok: true, notes }); return true;
          }
          if (action === 'export-md' && req.method === 'GET') {
            const lang = String(new URL('http://localhost' + url).searchParams.get('lang') || '').trim().toLowerCase();
            const md = crStore.exportRoomMarkdown(roomId, { lang: lang.startsWith('en') ? 'en' : 'zh' });
            res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
            res.end(md);
            return true;
          }
          if (action === 'export-md' && req.method === 'POST') {
            const body = await readBody(req);
            if (!crStore.getRoom(roomId)) { send(404, { ok: false, error: 'room not found' }); return true; }
            const dirInput = String(body?.dir || '').trim();
            if (!dirInput) { send(400, { ok: false, error: 'dir required' }); return true; }
            const resolved = resolveExistingDir(dirInput);
            if (!resolved.ok) { send(400, { ok: false, error: resolved.error }); return true; }
            const lang = String(body?.lang || '').trim().toLowerCase();
            let fileName = String(body?.fileName || '').trim() || `${roomId}.md`;
            fileName = fileName.replace(/[\\/:*?"<>|]/g, '_').replace(/[\x00-\x1f]/g, '').replace(/[. ]+$/g, '');
            if (!fileName || fileName === '.md') fileName = 'chatroom.md';
            if (!/\.md$/i.test(fileName)) fileName += '.md';
            if (fileName.length > 140) fileName = fileName.slice(0, 137) + '.md';
            const fullPath = path.join(resolved.dir, fileName);
            if (path.dirname(fullPath) !== resolved.dir) { send(400, { ok: false, error: 'invalid file name' }); return true; }
            if (fs.existsSync(fullPath) && body?.overwrite !== true) {
              send(409, { ok: false, error: 'file already exists', exists: true, path: fullPath });
              return true;
            }
            const md = crStore.exportRoomMarkdown(roomId, { lang: lang.startsWith('en') ? 'en' : 'zh' });
            if (!md || !String(md).trim()) { send(400, { ok: false, error: 'empty export' }); return true; }
            try { fs.writeFileSync(fullPath, md, 'utf8'); } catch (e) { send(500, { ok: false, error: e.message }); return true; }
            send(200, { ok: true, path: fullPath, dir: resolved.dir, fileName, bytes: Buffer.byteLength(md, 'utf8') });
            return true;
          }
          if (action === 'lens-reply' && req.method === 'POST') {
            const body = await readBody(req);
            const room = crStore.getRoom(roomId);
            if (!room) { send(404, { ok: false, error: 'room not found' }); return true; }
            const recentMsgs = crStore.listMessages(roomId).slice(-10);
            const historyText = recentMsgs
              .map(m => `[${m.senderName || m.role}]: ${String(m.content || '').slice(0, 600)}`)
              .join('\n\n');
            const userPrompt = String(body?.prompt || '').trim();
            const isJudge = body?.role === 'arena_judge' || (room.mode === 'arena' && !userPrompt);
            const finalPrompt = isJudge
              ? `你是独立跨厂商免费裁判（Gemini Web）。请阅读以下群聊讨论/打擂台方案（主题：${room.title || roomId}），逐项点评优缺点、选出最佳底座并指出落选方案中值得嫁接的 1-2 个亮点：\n\n${historyText}`
              : `当前群聊主题：${room.title || roomId}\n\n近期讨论记录：\n${historyText || '(暂无历史消息)'}\n\n请以「网页副脑 (Gemini Web)」身份直接回答或补充联网调研结论：\n${userPrompt || '请总结上述讨论的盲区并给出独立建议。'}`;
            const rt = getLensRuntime();
            const started = await startLensAsk(rt, {
              prompt: finalPrompt,
              mode: body?.mode || 'default',
              account: body?.account || '',
              files: Array.isArray(body?.files) ? body.files : [],
            }, 'chatroom');
            if (!started?.ok || !started.runId) {
              send(200, { ok: false, error: started?.error || '网页副脑未能启动', started });
              return true;
            }
            if (body?.wait === false) {
              send(200, { ok: true, pending: true, runId: started.runId, started });
              return true;
            }
            const waited = await rt.bgRuns.wait(rt.store, { runIds: [started.runId], mode: 'all', timeoutSec: Math.min(110, Math.max(10, Number(body?.timeoutSec) || 85)) });
            const doneItem = (waited?.completed || []).find(x => x.runId === started.runId) || rt.store.getRunRecord(started.runId);
            const answer = String(doneItem?.answer || '').trim();
            if (answer) {
              const appended = crStore.appendMessage(roomId, {
                role: 'assistant',
                senderId: 'azure-lens',
                senderName: isJudge ? '👁 网页副脑 · 免费裁判' : '👁 网页副脑 (Gemini Web)',
                model: `azure-lens:${body?.mode || 'default'}`,
                content: answer,
                meta: { source: 'azure-lens', runId: started.runId, mode: body?.mode || 'default' },
              });
              send(200, { ok: true, runId: started.runId, message: appended, completed: true });
              return true;
            }
            send(200, {
              ok: true,
              pending: true,
              runId: started.runId,
              hint: '网页副脑仍在后台生成中，可稍后在「模型与协作 → 👁 网页副脑」查看完整结果。',
            });
            return true;
          }
          send(404, { ok: false, error: `unknown chatroom endpoint: ${sub}` }); return true;
        } catch (e) {
          send(Number(e?.statusCode) || 500, { ok: false, error: e.message }); return true;
        }
      }
  return true;
}
