/**
 * core/routes/chatroom.mjs
 * 哈基米聊天室独立路由处理器（Wave 2.1 从 core/spa-proxy.mjs 拆出）。
 */
import { resolve } from 'node:path';
import { callSingleProvider } from '../../vendor/external-orchestrator/lib/llm-client.mjs';
import { parseCharacterCardFromPng, embedCharacterCardInPng, cardToPersona, personaToCard } from '../character-card.mjs';

export async function handleChatroomRoutes(ctx) {
  const { req, res, path, url, send, readBody, spaDir, adapter, traceId, getChatroomBundle } = ctx;
  const spaDirAbs = resolve(spaDir);
  if (path !== '/api/chatrooms' && !path.startsWith('/api/chatrooms/')) return false;
      if (path === '/api/chatrooms' || path.startsWith('/api/chatrooms/')) {
        try {
          const { storeMod, engineMod, evalMod, crStore, evalStore, orchStore, memoryIndex, crEngine } = await getChatroomBundle();
          const sub = path.slice('/api/chatrooms'.length) || '/';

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
            const pid = decodeURIComponent(expCardMatch[1]);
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
            const pid = decodeURIComponent(sub.slice('/personas/'.length));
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
            const eid = decodeURIComponent(sub.slice('/journal/'.length, -'/star'.length));
            const updated = crStore.toggleJournalStar(eid);
            send(200, { ok: true, entry: updated }); return true;
          }
          if (sub === '/abort-all' && req.method === 'POST') {
            crEngine.abortAllRooms();
            send(200, { ok: true }); return true;
          }

          const segs = sub.replace(/^\/+/, '').split('/');
          const roomId = decodeURIComponent(segs[0] || '');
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
            const room = crStore.updateRoomMeta(roomId, (r) => ({
              ...r,
              title: body?.title !== undefined ? body.title : r.title,
              pinned: body?.pinned !== undefined ? Boolean(body.pinned) : Boolean(r.pinned),
              pinnedAt: body?.pinned !== undefined ? (body.pinned ? Date.now() : null) : r.pinnedAt,
              mode: nextMode,
              billingMode: body?.mode && preset ? preset.billingMode : r.billingMode,
              rules: body?.rules ? { ...(r.rules || {}), ...body.rules } : (body?.mode && preset ? { ...preset.rules } : r.rules),
              members: Array.isArray(body?.members) ? body.members : r.members,
              contextRefs: Array.isArray(body?.contextRefs) ? body.contextRefs : r.contextRefs,
            }));
            send(200, { ok: true, room }); return true;
          }
          if (!action && req.method === 'DELETE') {
            crEngine.abortRoom(roomId);
            const deleted = crStore.deleteRoom(roomId);
            send(200, { ok: true, deleted }); return true;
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
            const fid = decodeURIComponent(segs[3]);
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
            const memory = crStore.removeMemberNote(roomId, decodeURIComponent(segs[3]), decodeURIComponent(segs[4]));
            send(200, { ok: true, memory }); return true;
          }
          if (action === 'memory' && segs[2] === 'global-note' && segs[3] && segs[4] && req.method === 'DELETE') {
            const notes = crStore.removePersonaGlobalNote(decodeURIComponent(segs[3]), decodeURIComponent(segs[4]));
            send(200, { ok: true, notes }); return true;
          }
          if (action === 'export-md' && req.method === 'GET') {
            const md = crStore.exportRoomMarkdown(roomId);
            res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8' });
            res.end(md);
            return true;
          }
          send(404, { ok: false, error: `unknown chatroom endpoint: ${sub}` }); return true;
        } catch (e) {
          send(Number(e?.statusCode) || 500, { ok: false, error: e.message }); return true;
        }
      }
  return true;
}
