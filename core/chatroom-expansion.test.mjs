/**
 * core/chatroom-expansion.test.mjs
 * 聊天室拓展批次回归：轻量世界书 / 内置人设立绘映射 / 平行宇宙分叉 / 预算统一硬刹车 / 前端零依赖模块
 * node --test core/chatroom-expansion.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";

import { matchLorebookEntries } from "./chatroom-lorebook.mjs";
import {
  DEFAULT_BUILTIN_AVATARS,
  BUILTIN_PERSONAS,
  hydratePersonaAvatar,
  ChatroomStore
} from "./chatroom-store.mjs";
import { ChatroomEngine } from "./chatroom-engine.mjs";

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chatroom-expansion-test-"));
}

function makeEngine(room, callLlm) {
  const rooms = new Map([[room.id, room]]);
  const messages = [];
  const store = {
    getRoom: (id) => rooms.get(id) || null,
    updateRoomMeta: (id, fn) => {
      const next = fn({ ...rooms.get(id) });
      rooms.set(id, next);
      return next;
    },
    listMessages: () => messages.slice(),
    appendMessage: (id, msg) => {
      const record = { id: `msg_${messages.length + 1}`, createdAt: Date.now(), ...msg };
      messages.push(record);
      return record;
    },
    truncateMessagesFrom: (id, msgId) => {
      const idx = messages.findIndex((m) => m.id === msgId);
      if (idx >= 0) messages.length = idx;
      return messages.slice();
    },
    listSummaries: () => [],
    appendSummary: (id, s) => s
  };
  const engine = new ChatroomEngine({ store, orchStore: null, callLlm });
  return { engine, store, messages };
}

function baseRoom(overrides = {}) {
  return {
    id: "room-exp",
    title: "拓展测试房",
    mode: "warroom",
    rules: {
      blindRound1: false,
      antiSycophancy: true,
      allowPass: true,
      speakersPerRound: 1,
      speakerPolicy: "local_relevance",
      maxRounds: 10,
      memberTimeoutMs: 5000
    },
    billingMode: "offload",
    members: [
      { id: "m1", memberId: "m1", displayName: "架构师", role: "member", modelBinding: { providerId: "p1", model: "m1" } }
    ],
    contextRefs: [],
    workspacePath: process.cwd(),
    state: { round: 0, status: "idle", turnSeq: 0 },
    ...overrides
  };
}

// ---------------------------------------------------------------------------
// 世界书（Lite Lorebook）
// ---------------------------------------------------------------------------

test("世界书按关键词按需触发，未命中返回空串零开销", () => {
  const entries = [
    { keys: ["冰原", "浅色"], title: "主题规范", content: "浅色使用 #e8f1fa", priority: 80 },
    { keys: ["数据库"], title: "DB规范", content: "禁止无索引全表扫", priority: 60 }
  ];
  const hit = matchLorebookEntries(entries, [{ content: "帮我调一下冰原浅色主题" }]);
  assert.match(hit, /主题规范/);
  assert.match(hit, /世界书触发设定/);
  assert.doesNotMatch(hit, /DB规范/);
  assert.equal(matchLorebookEntries(entries, [{ content: "今天吃什么" }]), "");
  assert.equal(matchLorebookEntries([], [{ content: "冰原" }]), "");
});

test("世界书 constant 常驻条目优先、按 maxEntries/maxChars 截断", () => {
  const entries = [
    { keys: ["无关"], title: "常驻", content: "固定设定", constant: true, priority: 10 },
    { keys: ["alpha"], title: "高优", content: "A".repeat(400), priority: 90 },
    { keys: ["alpha"], title: "次优", content: "B".repeat(400), priority: 50 }
  ];
  const out = matchLorebookEntries(entries, [{ content: "alpha 测试" }], 2, 500);
  assert.match(out, /高优/);
  assert.doesNotMatch(out, /常驻/); // maxEntries=2 且高优 + 次优按优先序先占位
  assert.ok(out.length < 700, "maxChars 应限制总长度");
});

// ---------------------------------------------------------------------------
// 内置人设 -> branding/ 哈基米立绘映射
// ---------------------------------------------------------------------------

test("13 个内置人设全部映射到 branding/ 立绘，hydrate 不覆盖自定义头像", () => {
  assert.equal(BUILTIN_PERSONAS.length, 13);
  for (const p of BUILTIN_PERSONAS) {
    assert.ok(DEFAULT_BUILTIN_AVATARS[p.id], `缺少内置立绘映射：${p.id}`);
    assert.match(DEFAULT_BUILTIN_AVATARS[p.id], /^\/branding\/.+\.jpg$/);
  }
  const p1 = hydratePersonaAvatar({ id: "persona-architect" });
  assert.equal(p1.avatarUrl, DEFAULT_BUILTIN_AVATARS["persona-architect"]);
  const p2 = hydratePersonaAvatar({ id: "persona-architect", avatarUrl: "/custom.png" });
  assert.equal(p2.avatarUrl, "/custom.png");
  const p3 = hydratePersonaAvatar({ id: "persona-unknown" });
  assert.equal(p3.avatarUrl, undefined);
});

test("store 播种的内置人设带默认 avatarUrl（复用 branding/ 不新增图片）", () => {
  const store = new ChatroomStore({ dataDir: tmpDir() });
  const personas = store.listPersonas();
  const arch = personas.find((p) => p.id === "persona-architect");
  assert.ok(arch);
  assert.equal(arch.avatarUrl, DEFAULT_BUILTIN_AVATARS["persona-architect"]);
});

// ---------------------------------------------------------------------------
// 平行宇宙分叉
// ---------------------------------------------------------------------------

test("forkRoomFromMessage：复制到锚点消息为止的历史并生成独立新房间", () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  const src = store.createRoom({
    id: "src-room",
    title: "源房间",
    mode: "debate",
    members: [{ id: "m1", memberId: "m1", displayName: "架构师", role: "member" }],
    lorebook: [{ keys: ["foo"], title: "设定", content: "bar" }]
  });
  const m1 = store.appendMessage(src.id, { role: "user", senderType: "user", content: "第一句" });
  store.appendMessage(src.id, { role: "assistant", memberId: "m1", content: "第二句" });
  store.appendMessage(src.id, { role: "assistant", memberId: "m1", content: "第三句" });

  const { room: forked, copiedMessages } = store.forkRoomFromMessage(src.id, m1.id, "分叉方案 B");
  assert.notEqual(forked.id, src.id);
  assert.equal(forked.title, "分叉方案 B");
  assert.equal(copiedMessages, 1);
  assert.equal(forked.forkedFrom?.roomId, src.id);
  assert.equal(forked.forkedFrom?.pivotMsgId, m1.id);
  assert.equal(forked.lorebook.length, 1);

  const copied = store.listMessages(forked.id);
  assert.equal(copied.length, 1);
  assert.equal(copied[0].content, "第一句");
  assert.ok(copied[0].id && copied[0].id !== m1.id, "分叉消息应重新分配 id");
  assert.equal(store.listMessages(src.id).length, 3, "源房间历史不受影响");
});

// ---------------------------------------------------------------------------
// 预算统一：runNextRound / runAutoChat 共用同一硬刹车
// ---------------------------------------------------------------------------

test("预算耗尽时 runAutoChat 与 runNextRound 同样拒绝（修复再来三轮仍能答）", async () => {
  const callLlm = async () => ({ content: "好", usage: { promptTokens: 300, completionTokens: 100, totalTokens: 400 } });
  const room = baseRoom({
    rules: { ...baseRoom().rules, roomBudgetTokens: 60000 },
    state: { round: 1, status: "idle", turnSeq: 1, totalInputTokens: 50000, totalOutputTokens: 31976 }
  });
  const { engine } = makeEngine(room, callLlm);
  await assert.rejects(() => engine.runNextRound("room-exp"), /累计预算已用尽（81976 \/ 60000 tokens）/);
  await assert.rejects(() => engine.runAutoChat("room-exp", { rounds: 3 }), /累计预算已用尽/);
});

test("默认单房预算 0 表示不限，显式传正数才启用上限", () => {
  const { engine } = makeEngine(baseRoom(), async () => ({ content: "x" }));
  const st1 = engine._roomBudgetStatus({ rules: {}, state: {} });
  assert.equal(st1.budget, 0);
  assert.equal(st1.capEnabled, false);
  assert.equal(st1.exceeded, false);
  const st2 = engine._roomBudgetStatus({ rules: { roomBudgetTokens: 0 }, state: { totalInputTokens: 999999 } });
  assert.equal(st2.capEnabled, false);
  assert.equal(st2.exceeded, false);
});

test("runAutoChat 中途超预算时提前停止并标记 stoppedByBudget", async () => {
  const events = [];
  const callLlm = async () => ({ content: "第一轮发言", usage: { promptTokens: 400, completionTokens: 200, totalTokens: 600 } });
  const room = baseRoom({ rules: { ...baseRoom().rules, roomBudgetTokens: 500 } });
  const { engine } = makeEngine(room, callLlm);
  engine.subscribeEvents("room-exp", (ev) => events.push(ev));
  const res = await engine.runAutoChat("room-exp", { rounds: 3 });
  assert.equal(res.stoppedByBudget, true);
  assert.ok(events.some((e) => e.type === "budget_exceeded"));
});

// ---------------------------------------------------------------------------
// 前端零依赖模块（vm 沙箱冒烟）
// ---------------------------------------------------------------------------

test("chatroom-theater.extractMood：识别 mood 注释并剥离正文", () => {
  const code = fs.readFileSync(path.join(process.cwd(), "assets", "modules", "chatroom-theater.js"), "utf8");
  const win = { addEventListener() {} };
  const sandbox = { window: win, document: { documentElement: { lang: "zh" } }, console };
  vm.runInNewContext(code, sandbox);
  const th = win.HaGemiTheater;
  assert.ok(th);
  const m = th.extractMood("<!-- mood:sharp --> 这里有风险");
  assert.equal(m.mood, "sharp");
  assert.equal(m.emoji, "⚡");
  assert.equal(m.cleanText, "这里有风险");
  const plain = th.extractMood("普通消息");
  assert.equal(plain.emoji, "");
  assert.equal(plain.cleanText, "普通消息");
  assert.equal(th.isPodcastOn(), false);
  th.setPodcastEnabled(true);
  assert.equal(th.isPodcastOn(), true);
  th.setPodcastEnabled(false);
  th.stopSpeaking();
});

test("chatroom-bridge.budgetInfo：读取 state 累计 + rules.roomBudgetTokens 并给出超限状态", () => {
  const code = fs.readFileSync(path.join(process.cwd(), "assets", "modules", "chatroom-bridge.js"), "utf8");
  const win = {};
  const sandbox = { window: win, document: { documentElement: { lang: "zh" }, querySelector: () => null }, console, fetch: () => {} };
  vm.runInNewContext(code, sandbox);
  const br = win.HaGemiChatBridge;
  assert.ok(br);
  const normal = br.budgetInfo({ rules: { roomBudgetTokens: 60000 }, state: { totalInputTokens: 10000, totalOutputTokens: 20000 } });
  assert.equal(normal.used, 30000);
  assert.equal(normal.pct, 50);
  assert.equal(normal.over, false);
  const over = br.budgetInfo({ rules: { roomBudgetTokens: 60000 }, state: { totalInputTokens: 50000, totalOutputTokens: 31976 } });
  assert.equal(over.cap, 60000);
  assert.equal(over.over, true);
  const defUnlim = br.budgetInfo({ rules: {}, state: { totalInputTokens: 50000, totalOutputTokens: 31976 } });
  assert.equal(defUnlim.cap, 0);
  assert.equal(defUnlim.enabled, false);
  assert.equal(defUnlim.over, false);
  const unlimited = br.budgetInfo({ rules: { roomBudgetTokens: 0 }, state: { totalInputTokens: 999999 } });
  assert.equal(unlimited.enabled, false);
  assert.equal(unlimited.over, false);
  assert.equal(unlimited.cap, 0);
  assert.equal(unlimited.pct, 0);
  assert.equal(unlimited.used, 999999);
  assert.equal(br.renderBudgetMeter, undefined);
});

test("handleChatroomRoutes 不劫持非聊天室 API 且不被 URL path 遮蔽 node:path", async () => {
  const { handleChatroomRoutes } = await import("./routes/chatroom.mjs");
  let bundleLoaded = false;
  const handled = await handleChatroomRoutes({
    req: { method: "GET" },
    res: {},
    path: "/api/orch/state",
    url: "/api/orch/state",
    send() { throw new Error("should not send for non-chatroom path"); },
    readBody: async () => ({}),
    spaDir: process.cwd(),
    adapter: null,
    traceId: "t",
    getChatroomBundle: async () => { bundleLoaded = true; return {}; },
  });
  assert.equal(handled, false);
  assert.equal(bundleLoaded, false);
});

test("导出 Markdown 目录选择与保存路由：fs/dirs、fs/mkdir、POST export-md", async () => {
  const { handleChatroomRoutes } = await import("./routes/chatroom.mjs");
  const root = tmpDir();
  const saveDir = path.join(root, "chosen dir");
  fs.mkdirSync(saveDir);
  fs.mkdirSync(path.join(saveDir, "sub-a"));
  fs.mkdirSync(path.join(saveDir, "sub-b"));
  const calls = [];
  const makeCtx = ({ method, path: p, url, body }) => ({
    req: { method },
    res: {},
    path: p,
    url: url || p,
    send(status, payload) { calls.push({ status, payload }); },
    readBody: async () => body || {},
    spaDir: process.cwd(),
    adapter: null,
    traceId: "t",
    getChatroomBundle: async () => ({
      crStore: {
        getRoom: (id) => (id === "room1" ? { id: "room1", title: "测试房" } : null),
        exportRoomMarkdown: (id, opts) => `# ${id}\n\n${opts?.lang || "zh"}\n`,
      },
    }),
  });

  let handled = await handleChatroomRoutes(makeCtx({
    method: "GET",
    path: "/api/chatrooms/fs/dirs",
    url: `/api/chatrooms/fs/dirs?path=${encodeURIComponent(saveDir)}`,
  }));
  assert.equal(handled, true);
  let r = calls.pop();
  assert.equal(r.status, 200);
  assert.equal(r.payload.path, saveDir);
  assert.deepEqual(r.payload.dirs.map((d) => d.name), ["sub-a", "sub-b"]);
  assert.ok(Array.isArray(r.payload.shortcuts));

  handled = await handleChatroomRoutes(makeCtx({
    method: "POST",
    path: "/api/chatrooms/fs/mkdir",
    body: { path: saveDir, name: "new-folder" },
  }));
  assert.equal(handled, true);
  r = calls.pop();
  assert.equal(r.status, 200);
  assert.ok(fs.statSync(path.join(saveDir, "new-folder")).isDirectory());

  handled = await handleChatroomRoutes(makeCtx({
    method: "POST",
    path: "/api/chatrooms/room1/export-md",
    body: { dir: saveDir, fileName: "我的纪要", lang: "zh" },
  }));
  assert.equal(handled, true);
  r = calls.pop();
  assert.equal(r.status, 200);
  assert.equal(r.payload.path, path.join(saveDir, "我的纪要.md"));
  assert.equal(fs.readFileSync(path.join(saveDir, "我的纪要.md"), "utf8"), "# room1\n\nzh\n");

  handled = await handleChatroomRoutes(makeCtx({
    method: "POST",
    path: "/api/chatrooms/room1/export-md",
    body: { dir: saveDir, fileName: "我的纪要", lang: "en" },
  }));
  r = calls.pop();
  assert.equal(r.status, 409);

  handled = await handleChatroomRoutes(makeCtx({
    method: "POST",
    path: "/api/chatrooms/room1/export-md",
    body: { dir: saveDir, fileName: "我的纪要", lang: "en", overwrite: true },
  }));
  r = calls.pop();
  assert.equal(r.status, 200);
  assert.equal(fs.readFileSync(path.join(saveDir, "我的纪要.md"), "utf8"), "# room1\n\nen\n");

  handled = await handleChatroomRoutes(makeCtx({
    method: "POST",
    path: "/api/chatrooms/room1/export-md",
    body: { dir: saveDir, fileName: "../../evil", lang: "zh" },
  }));
  r = calls.pop();
  assert.equal(r.status, 200);
  assert.equal(path.dirname(r.payload.path), saveDir);
  assert.ok(r.payload.path.endsWith(".md"));
});
