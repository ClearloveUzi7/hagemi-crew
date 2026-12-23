/**
 * core/chatroom-engine.test.mjs
 * node --test core/chatroom-engine.test.mjs
 * 全部使用 mock callLlm，不发起真实网络请求。
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  sanitizeContextText,
  isBlockedContextFile,
  loadReadOnlyContext,
  selectSpeakers,
  autoAssignHeterogeneousModels,
  ChatroomEngine
} from "./chatroom-engine.mjs";

// ---------------------------------------------------------------------------
// 测试基建
// ---------------------------------------------------------------------------

function tmpWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chatroom-engine-test-"));
  return dir;
}

function makeMembers(n = 3, overrides = {}) {
  return Array.from({ length: n }, (_, i) => ({
    id: `m${i + 1}`,
    displayName: ["爱丽丝", "鲍勃", "查理", "黛安"][i] || `成员${i + 1}`,
    expertSnapshot: ["数据库", "前端", "运维"][i % 3] || "通才",
    muted: false,
    role: "member",
    modelBinding: {
      providerId: "prov-a",
      model: `model-${i + 1}`,
      fallbackProviderId: "prov-b",
      fallbackModel: `fb-model-${i + 1}`
    },
    ...(overrides[i] || {})
  }));
}

function makeMockStore(room) {
  const rooms = new Map([[room.id, room]]);
  const messages = [];
  const summaries = [];
  return {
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
    listSummaries: () => summaries.slice(),
    appendSummary: (id, s) => {
      const rec = { id: `sum_${summaries.length + 1}`, createdAt: Date.now(), ...s };
      summaries.push(rec);
      return rec;
    }
  };
}

function makeEngine(room, callLlm) {
  const store = makeMockStore(room);
  const engine = new ChatroomEngine({ store, orchStore: null, callLlm });
  return { engine, store };
}

function warRoom(overrides = {}) {
  return {
    id: "room-1",
    title: "测试讨论室",
    mode: "warroom",
    rules: {
      blindRound1: true,
      antiSycophancy: true,
      allowPass: true,
      speakerPolicy: "local_relevance",
      maxRounds: 10,
      memberTimeoutMs: 5000
    },
    billingMode: "offload",
    members: makeMembers(3),
    contextRefs: [],
    workspacePath: process.cwd(),
    state: { round: 0, status: "idle", turnSeq: 0 },
    ...overrides
  };
}

// ---------------------------------------------------------------------------
// sanitizeContextText / isBlockedContextFile
// ---------------------------------------------------------------------------

test("sanitizeContextText 掩码三类敏感令牌且幂等", () => {
  const raw = "key = sk-abc123 token = gho_9xYz12 token2 = Bearer eyJhbGciOiJIUzI1NiJ9";
  const masked = sanitizeContextText(raw);
  assert.ok(!masked.includes("sk-abc123"));
  assert.ok(!masked.includes("gho_9xYz12"));
  assert.ok(!masked.includes("Bearer eyJhbGciOiJIUzI1NiJ9"));
  assert.ok(masked.includes("[REDACTED]"));
  // 幂等
  assert.equal(sanitizeContextText(masked), masked);
  // 普通文本不变
  assert.equal(sanitizeContextText("hello 世界"), "hello 世界");
  // null 安全
  assert.equal(sanitizeContextText(null), "");
});

test("isBlockedContextFile 拦截隐私文件", () => {
  const blocked = [
    ".env", ".env.local", ".env.production",
    "config/secret.yaml", "secret-key.txt", "my-credentials.json", "credentials.txt",
    "id_rsa", "C:\\Users\\x\\.ssh\\id_rsa",
    "server.pem", "cert.key", "auth/.key"
  ];
  for (const f of blocked) assert.equal(isBlockedContextFile(f), true, `应拦截: ${f}`);
  const allowed = [
    "README.md", "src/index.js", ".agy/rules/rules.json", "notes.txt", "package.json"
  ];
  for (const f of allowed) assert.equal(isBlockedContextFile(f), false, `不应拦截: ${f}`);
  // 无法判定的输入按敏感处理
  assert.equal(isBlockedContextFile(null), true);
  assert.equal(isBlockedContextFile(""), true);
});

// ---------------------------------------------------------------------------
// loadReadOnlyContext
// ---------------------------------------------------------------------------

test("loadReadOnlyContext 正常加载、脱敏、拦截敏感文件、路径穿越拒绝", () => {
  const ws = tmpWorkspace();
  fs.writeFileSync(path.join(ws, "brief.txt"), "项目简介 gho_leak_token_here 结束");
  fs.mkdirSync(path.join(ws, "config"), { recursive: true });
  fs.writeFileSync(path.join(ws, "config", "secrets.json"), JSON.stringify({ a: 1 }));
  fs.writeFileSync(path.join(ws, ".env"), "API_KEY=xxx");

  // 正常文件 + 脱敏
  const res = loadReadOnlyContext(["brief.txt"], ws);
  assert.equal(res.files.length, 1);
  assert.equal(res.files[0].status, "loaded");
  assert.equal(res.files[0].masked, true);
  assert.ok(res.text.includes("[REDACTED]"));
  assert.ok(!res.text.includes("gho_leak_token_here"));

  // 敏感文件被拦截
  const res2 = loadReadOnlyContext(["brief.txt", ".env"], ws);
  assert.equal(res2.blocked.length, 1);
  assert.ok(res2.blocked.some((b) => b.includes(".env")));
  assert.ok(res2.text.includes("项目简介")); // 正常文件仍在

  // 路径穿越拒绝
  const res3 = loadReadOnlyContext(["../../etc/passwd"], ws);
  assert.equal(res3.files[0].status, "rejected");

  // 缺省 ref 时加载 .agy/rules/rules.json
  fs.mkdirSync(path.join(ws, ".agy", "rules"), { recursive: true });
  fs.writeFileSync(path.join(ws, ".agy", "rules", "rules.json"), '{"rule":"不要硬编码密钥"}');
  const res4 = loadReadOnlyContext([], ws);
  assert.ok(res4.text.includes("不要硬编码密钥"));

  // maxChars 截断
  fs.writeFileSync(path.join(ws, "long.txt"), "x".repeat(100));
  const res5 = loadReadOnlyContext(["long.txt"], ws, 10);
  assert.ok(res5.text.includes("[truncated]"));
  assert.ok(res5.text.length < 60);

  fs.rmSync(ws, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// selectSpeakers（0-LLM 选麦）
// ---------------------------------------------------------------------------

test("selectSpeakers: @mentions 优先点名未静音成员", () => {
  const room = warRoom({ members: makeMembers(3) });
  const picked = selectSpeakers(room, [], { mentions: ["@鲍勃", "查理"] });
  assert.equal(picked.length, 2);
  assert.deepEqual(picked.map((m) => m.id).sort(), ["m2", "m3"]);
});

test("selectSpeakers: 点名静音成员时忽略", () => {
  const members = makeMembers(2, { 0: { muted: true } });
  const room = warRoom({ members });
  const picked = selectSpeakers(room, [], { mentions: ["m1"] });
  // m1 被静音，落空后走 local_relevance 兜底（messages 为空 → 取 2 位保底成员）
  assert.ok(picked.every((m) => m.id !== "m1"));
});

test("selectSpeakers: isBlindRound1 返回所有非 chair 未静音成员", () => {
  const members = [
    ...makeMembers(3),
    { id: "chair1", displayName: "主席", role: "chair", muted: false },
    { id: "m4", displayName: "静音者", muted: true }
  ];
  const room = warRoom({ members });
  const picked = selectSpeakers(room, [], { isBlindRound1: true });
  assert.equal(picked.length, 3);
  assert.ok(picked.every((m) => m.id !== "chair1" && m.id !== "m4"));
});

test("selectSpeakers: local_relevance 按关键词本地打分最多 2 位", () => {
  const members = makeMembers(4, {
    0: { displayName: "数据库专家", expertSnapshot: "数据库与索引优化" },
    1: { displayName: "前端工程师", expertSnapshot: "React 与前端构建" },
    2: { displayName: "后端架构师", expertSnapshot: "数据库分库分表与后端" },
    3: { displayName: "设计师", expertSnapshot: "视觉与交互" }
  });
  const room = warRoom({ members });
  const messages = [{ role: "user", content: "数据库索引失效怎么排查？查询很慢。" }];
  const picked = selectSpeakers(room, messages, {});
  assert.equal(picked.length, 2);
  const ids = picked.map((m) => m.id);
  assert.ok(ids.includes("m1"));
  assert.ok(ids.includes("m3"));
  assert.ok(!ids.includes("m2"));
});

test("selectSpeakers: local_relevance 保底 1 位（无关键词命中）", () => {
  const room = warRoom({ members: makeMembers(1) });
  const picked = selectSpeakers(room, [], {});
  assert.equal(picked.length, 1);
});

test("selectSpeakers: round_robin 轮流发言", () => {
  const room = warRoom({
    rules: { speakerPolicy: "round_robin", blindRound1: false }
  });
  const messages = [];
  const p1 = selectSpeakers(room, messages, {});
  messages.push({ role: "assistant", memberId: p1[0].id, content: "第一轮" });
  const p2 = selectSpeakers(room, messages, {});
  assert.equal(p2[0].id, "m2");
  messages.push({ role: "assistant", memberId: "m2", content: "第二轮" });
  const p3 = selectSpeakers(room, messages, {});
  assert.equal(p3[0].id, "m3");
  messages.push({ role: "assistant", memberId: "m3", content: "第三轮" });
  const p4 = selectSpeakers(room, messages, {});
  assert.equal(p4[0].id, "m1"); // 回绕
});

// ---------------------------------------------------------------------------
// autoAssignHeterogeneousModels
// ---------------------------------------------------------------------------

test("autoAssignHeterogeneousModels 尽量为不同成员分配不同模型", () => {
  const orchStore = {
    getPublicConfig: () => ({
      providers: [
        { id: "p1", enabled: true, models: ["a-1", "a-2"], defaultModel: "a-1" },
        { id: "p2", enabled: true, models: ["b-1"], defaultModel: "b-1" },
        { id: "p3", enabled: false, models: ["c-1"], defaultModel: "c-1" } // 禁用渠道不参与
      ]
    })
  };
  const members = [{ id: "m1" }, { id: "m2" }, { id: "m3" }];
  const result = autoAssignHeterogeneousModels(members, orchStore);
  assert.equal(result.length, 3);
  const combos = result.map((m) => `${m.modelBinding.providerId}/${m.modelBinding.model}`);
  assert.equal(new Set(combos).size, 3); // 3 个候选全不同
  assert.ok(combos.every((c) => !c.startsWith("p3")));
  // 原 members 不被原地修改
  assert.equal(members[0].modelBinding, undefined);
});

test("autoAssignHeterogeneousModels 候选不足时轮转复用", () => {
  const orchStore = {
    getPublicConfig: () => ({ providers: [{ id: "p1", enabled: true, models: ["only-1"], defaultModel: "only-1" }] })
  };
  const result = autoAssignHeterogeneousModels([{ id: "m1" }, { id: "m2" }], orchStore);
  assert.equal(result.length, 2);
  assert.equal(result[0].modelBinding.model, "only-1");
  assert.equal(result[1].modelBinding.model, "only-1");
});

test("autoAssignHeterogeneousModels 无可用渠道时原样返回", () => {
  const result = autoAssignHeterogeneousModels([{ id: "m1" }], { getPublicConfig: () => ({ providers: [] }) });
  assert.equal(result.length, 1);
  assert.equal(result[0].modelBinding, undefined);
});

// ---------------------------------------------------------------------------
// ChatroomEngine: 盲答互不可见与 reveal
// ---------------------------------------------------------------------------

test("runUserTurn 首轮盲答：成员互相不可见、完成后统一 reveal", async () => {
  const seenContexts = [];
  const callLlm = async ({ memberId, messages }) => {
    seenContexts.push({ memberId, assistantContents: messages.filter((m) => m.role === "assistant").map((m) => m.content) });
    return { content: `${memberId} 的盲答`, usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 } };
  };
  const { engine, store } = makeEngine(warRoom(), callLlm);
  const events = [];
  engine.subscribeEvents("room-1", (e) => events.push(e));

  const result = await engine.runUserTurn("room-1", { content: "讨论一下缓存策略" });

  // 盲答阶段：每个成员看不到其他成员的本轮流发言
  assert.equal(seenContexts.length, 3);
  for (const { assistantContents } of seenContexts) {
    assert.equal(assistantContents.length, 0, "盲答时不应看到任何 assistant 消息");
  }
  // 用户消息可见
  for (const { assistantContents } of seenContexts) {
    const userMsgs = seenContexts[0];
    assert.ok(userMsgs);
  }

  // reveal：最终消息全部为 public
  const finalMessages = store.listMessages();
  const round1Ai = finalMessages.filter((m) => m.role === "assistant" && m.round === 1);
  assert.equal(round1Ai.length, 3);
  assert.ok(round1Ai.every((m) => m.visibility === "public"), "reveal 后应全部 public");

  // 事件序列包含 blind_revealed
  assert.ok(events.some((e) => e.type === "blind_revealed" && e.count === 3));
  assert.ok(events.some((e) => e.type === "round_started" && e.blind === true));
  assert.equal(result.converged, false);
});

test("runUserTurn 第二轮为常规轮：成员可见上一轮发言", async () => {
  let seenAssistantCount = -1;
  const callLlm = async ({ messages }) => {
    if (seenAssistantCount < 0) {
      seenAssistantCount = messages.filter((m) => m.role === "assistant").length;
    }
    return { content: "ok", usage: { totalTokens: 1 } };
  };
  const { engine } = makeEngine(warRoom(), callLlm);
  await engine.runUserTurn("room-1", { content: "第一轮" });
  seenAssistantCount = -1;
  await engine.runUserTurn("room-1", { content: "第二轮" });
  assert.ok(seenAssistantCount >= 3, `第二轮应看到第一轮的 3 条发言，实际 ${seenAssistantCount}`);
});

// ---------------------------------------------------------------------------
// [PASS] 收敛检测
// ---------------------------------------------------------------------------

test("全员 [PASS] 触发 converged 事件", async () => {
  const callLlm = async ({ memberId }) => ({ content: "[PASS]", usage: { totalTokens: 3 } });
  const { engine, store } = makeEngine(warRoom({ rules: { ...warRoom().rules, blindRound1: false } }), callLlm);
  const events = [];
  engine.subscribeEvents("room-1", (e) => events.push(e));

  const result = await engine.runUserTurn("room-1", { content: "直接收敛" });

  // speakerPolicy local_relevance 最多 2 位发言，第二轮全员 PASS
  assert.equal(result.converged, true);
  assert.ok(events.some((e) => e.type === "converged"));
  const aiMsgs = store.listMessages().filter((m) => m.role === "assistant");
  assert.ok(aiMsgs.every((m) => m.status === "passed"));
  // 房间状态
  const room = engine.store.getRoom("room-1");
  assert.equal(room.state.status, "converged");
});

test("部分 [PASS] 不算收敛", async () => {
  let call = 0;
  const callLlm = async () => ({ content: call++ === 0 ? "我有异议" : "[PASS]", usage: { totalTokens: 1 } });
  const { engine } = makeEngine(warRoom({ rules: { ...warRoom().rules, blindRound1: false } }), callLlm);
  const result = await engine.runUserTurn("room-1", { content: "议题" });
  assert.equal(result.converged, false);
});

// ---------------------------------------------------------------------------
// abortRoom 急停
// ---------------------------------------------------------------------------

test("abortRoom 急停：正在执行的回合被中断并发出 aborted 事件", async () => {
  const callLlm = ({ signal }) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve({ content: "迟到的回答", usage: { totalTokens: 1 } }), 5000);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new Error("aborted"));
    });
  });
  const { engine } = makeEngine(warRoom(), callLlm);
  const events = [];
  engine.subscribeEvents("room-1", (e) => events.push(e));

  const turnPromise = engine.runUserTurn("room-1", { content: "会被急停的问题" });
  // 等待回合真正开始
  await new Promise((r) => setTimeout(r, 60));
  engine.abortRoom("room-1");

  const result = await turnPromise;
  assert.equal(result.aborted, true);
  assert.ok(events.some((e) => e.type === "aborted"));
  assert.ok(events.some((e) => e.type === "round_aborted"));
  // 不应产生成员回答
  const aiMsgs = engine.store.listMessages().filter((m) => m.role === "assistant");
  assert.equal(aiMsgs.length, 0);
});

test("abortAllRooms 急停全部", async () => {
  const callLlm = ({ signal }) => new Promise((resolve, reject) => {
    const t = setTimeout(() => resolve({ content: "x", usage: {} }), 3000);
    signal?.addEventListener("abort", () => { clearTimeout(t); reject(new Error("aborted")); });
  });
  const store = makeMockStore(warRoom());
  const store2 = makeMockStore(warRoom({ id: "room-2" }));
  const combined = {
    getRoom: (id) => (id === "room-2" ? store2.getRoom(id) : store.getRoom(id)),
    updateRoomMeta: (id, fn) => (id === "room-2" ? store2.updateRoomMeta(id, fn) : store.updateRoomMeta(id, fn)),
    listMessages: (id) => (id === "room-2" ? store2.listMessages(id) : store.listMessages(id)),
    appendMessage: (id, m) => (id === "room-2" ? store2.appendMessage(id, m) : store.appendMessage(id, m)),
    truncateMessagesFrom: (id, mid) => (id === "room-2" ? store2.truncateMessagesFrom(id, mid) : store.truncateMessagesFrom(id, mid)),
    listSummaries: (id) => (id === "room-2" ? store2.listSummaries(id) : store.listSummaries(id)),
    appendSummary: (id, s) => (id === "room-2" ? store2.appendSummary(id, s) : store.appendSummary(id, s))
  };
  const engine = new ChatroomEngine({ store: combined, orchStore: null, callLlm });

  const p1 = engine.runUserTurn("room-1", { content: "a" });
  const p2 = engine.runUserTurn("room-2", { content: "b" });
  await new Promise((r) => setTimeout(r, 60));
  const { aborted } = engine.abortAllRooms();
  assert.equal(aborted.length, 2);
  await Promise.allSettled([p1, p2]);
  assert.equal(engine.store.listMessages("room-1").filter((m) => m.role === "assistant").length, 0);
  assert.equal(engine.store.listMessages("room-2").filter((m) => m.role === "assistant").length, 0);
});

// ---------------------------------------------------------------------------
// 预算熔断
// ---------------------------------------------------------------------------

test("runUserTurn 检查 checkBudgetGuard：熔断开启时拒绝执行", async () => {
  let called = 0;
  const callLlm = async () => { called++; return { content: "x", usage: {} }; };
  const orchStore = {
    checkBudgetGuard: () => ({ open: true, reason: "token 超限", tokensLastHour: 999, consecutiveFailures: 0 }),
    recordBudgetSample: () => ({})
  };
  const { engine } = makeEngine(warRoom(), callLlm);
  engine.orchStore = orchStore;
  await assert.rejects(
    () => engine.runUserTurn("room-1", { content: "test" }),
    /预算熔断/
  );
  assert.equal(called, 0);
});

test("billingMode offload 时通过 recordBudgetSample 记录用量", async () => {
  const samples = [];
  const orchStore = {
    checkBudgetGuard: () => ({ open: false }),
    recordBudgetSample: (s) => { samples.push(s); return s; }
  };
  const callLlm = async () => ({ content: "回答", usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 } });
  const { engine } = makeEngine(warRoom(), callLlm); // billingMode: offload
  engine.orchStore = orchStore;
  const events = [];
  engine.subscribeEvents("room-1", (e) => { if (e.type === "usage") events.push(e); });
  await engine.runUserTurn("room-1", { content: "议题" });
  assert.ok(samples.length >= 1);
  assert.ok(samples.every((s) => s.tokens === 150));
  assert.ok(events.every((e) => e.billingMode === "offload"));
});

// ---------------------------------------------------------------------------
// 事件订阅 / 快照回放
// ---------------------------------------------------------------------------

test("subscribeEvents 与 getActiveSnapshot（断线重连快照回放）", async () => {
  const callLlm = async ({ memberId }) => ({ content: `${memberId} 发言`, usage: { totalTokens: 1 } });
  const { engine } = makeEngine(warRoom({ rules: { ...warRoom().rules, blindRound1: false } }), callLlm);
  const events = [];
  const unsub = engine.subscribeEvents("room-1", (e) => events.push(e));
  await engine.runUserTurn("room-1", { content: "第一问" });

  const snap = engine.getActiveSnapshot("room-1");
  assert.equal(snap.roomId, "room-1");
  assert.ok(snap.room);
  assert.ok(snap.messages.some((m) => m.role === "user"));
  assert.ok(snap.messages.some((m) => m.role === "assistant"));
  assert.ok(snap.events.some((e) => e.type === "user_message"));
  assert.ok(snap.events.some((e) => e.type === "member_message"));
  assert.ok(snap.events.some((e) => e.type === "round_started"));
  assert.equal(events.length, snap.events.length);

  // 退订后不再收到新事件，但快照仍可回放
  unsub();
  await engine.runUserTurn("room-1", { content: "第二问" });
  assert.ok(events.length < engine.getActiveSnapshot("room-1").events.length);
});

// ---------------------------------------------------------------------------
// fallback 容灾
// ---------------------------------------------------------------------------

test("主模型失败时 fallback 容灾", async () => {
  const tried = [];
  const callLlm = async ({ providerId, model }) => {
    tried.push(`${providerId}/${model}`);
    if (providerId === "prov-a") throw new Error("primary down");
    return { content: "备用模型回答", usage: { totalTokens: 2 } };
  };
  const { engine } = makeEngine(warRoom({ rules: { ...warRoom().rules, blindRound1: false } }), callLlm);
  const events = [];
  engine.subscribeEvents("room-1", (e) => { if (e.type === "member_fallback") events.push(e); });
  await engine.runUserTurn("room-1", { content: "容灾测试" });
  assert.ok(tried.some((t) => t.startsWith("prov-a/")));
  assert.ok(tried.some((t) => t.startsWith("prov-b/")));
  assert.ok(events.length >= 1);
  const aiMsgs = engine.store.listMessages().filter((m) => m.role === "assistant");
  assert.ok(aiMsgs.some((m) => m.content === "备用模型回答"));
});

// ---------------------------------------------------------------------------
// runNextRound / regenerateMessage
// ---------------------------------------------------------------------------

test("runNextRound 驱动下一轮讨论", async () => {
  const callLlm = async () => ({ content: "继续讨论", usage: { totalTokens: 1 } });
  const { engine, store } = makeEngine(warRoom(), callLlm);
  await engine.runUserTurn("room-1", { content: "开题" });
  const before = store.listMessages().length;
  const result = await engine.runNextRound("room-1");
  assert.equal(result.round, 2);
  assert.ok(store.listMessages().length > before);
  assert.ok(store.listMessages().every((m) => m.visibility !== "blind" || m.round === 1));
});

test("regenerateMessage 用指定模型重说单条消息", async () => {
  const calls = [];
  const callLlm = async (args) => {
    calls.push(args);
    return { content: "重新生成的回答", usage: { totalTokens: 4 } };
  };
  const { engine, store } = makeEngine(warRoom({ rules: { ...warRoom().rules, blindRound1: false } }), callLlm);
  await engine.runUserTurn("room-1", { content: "议题" });
  const target = store.listMessages().find((m) => m.role === "assistant");
  const regenerated = await engine.regenerateMessage("room-1", target.id, {
    providerId: "prov-x",
    model: "model-x"
  });
  assert.equal(regenerated.content, "重新生成的回答");
  assert.equal(regenerated.status, "regenerated");
  assert.equal(regenerated.providerId, "prov-x");
  assert.equal(regenerated.model, "model-x");
  // 最后一次调用使用了指定的模型
  const last = calls[calls.length - 1];
  assert.equal(last.providerId, "prov-x");
  assert.equal(last.model, "model-x");
  // 原消息被替换（同 memberId 只保留一条 regenerate 后的消息）
  const same = store.listMessages().filter((m) => m.memberId === target.memberId);
  assert.equal(same.length, 1);
  assert.equal(same[0].content, "重新生成的回答");
});

// ---------------------------------------------------------------------------
// summarizeRoom 结构化纪要
// ---------------------------------------------------------------------------

test("summarizeRoom 生成结构化纪要并写入 summaries", async () => {
  const callLlm = async () => ({ content: "ok", usage: { totalTokens: 1 } });
  const { engine, store } = makeEngine(warRoom(), callLlm);
  await engine.runUserTurn("room-1", { content: "话题" });

  // 覆盖 callLlm 返回结构化 JSON
  engine.callLlm = async () => ({
    content: JSON.stringify({
      tldr: "应采用 Redis 缓存 + 本地 LRU 双层方案",
      consensus: ["缓存预热必要", "TTL 统一 300s"],
      disagreements: ["是否引入消息队列削峰"],
      actionItems: [{ owner: "m1", action: "输出缓存设计文档" }],
      ruleCandidates: ["禁止在事务内做远程缓存调用"]
    })
  });

  const summary = await engine.summarizeRoom("room-1", {});
  assert.equal(summary.tldr, "应采用 Redis 缓存 + 本地 LRU 双层方案");
  assert.deepEqual(summary.consensus, ["缓存预热必要", "TTL 统一 300s"]);
  assert.deepEqual(summary.disagreements, ["是否引入消息队列削峰"]);
  assert.deepEqual(summary.actionItems, [{ owner: "m1", action: "输出缓存设计文档" }]);
  assert.deepEqual(summary.ruleCandidates, ["禁止在事务内做远程缓存调用"]);
  // 写入 summaries
  const all = store.listSummaries("room-1");
  assert.equal(all.length, 1);
  assert.equal(all[0].id, summary.id);
});

test("summarizeRoom LLM 输出不可解析时降级为本地兜底纪要", async () => {
  const callLlm = async () => ({ content: "ok", usage: { totalTokens: 1 } });
  const { engine, store } = makeEngine(warRoom(), callLlm);
  await engine.runUserTurn("room-1", { content: "话题" });
  engine.callLlm = async () => ({ content: "这不是 JSON 格式的总结" });
  const summary = await engine.summarizeRoom("room-1", {});
  assert.ok(typeof summary.tldr === "string" && summary.tldr.length > 0);
  assert.ok(Array.isArray(summary.consensus));
  assert.ok(Array.isArray(summary.disagreements));
  assert.ok(Array.isArray(summary.actionItems));
  assert.ok(Array.isArray(summary.ruleCandidates));
});

// ---------------------------------------------------------------------------
// 上下文注入到 system prompt（warroom 挂载文件脱敏后可见）
// ---------------------------------------------------------------------------

test("runUserTurn 将脱敏后的只读上下文注入 system prompt", async () => {
  const ws = tmpWorkspace();
  fs.writeFileSync(path.join(ws, "spec.md"), "规格说明，token: gho_abc123xyz");
  const captured = [];
  const callLlm = async ({ messages }) => {
    if (messages[0]?.role === "system") captured.push(messages[0].content);
    return { content: "ok", usage: { totalTokens: 1 } };
  };
  const { engine } = makeEngine(
    warRoom({ contextRefs: ["spec.md"], workspacePath: ws }),
    callLlm
  );
  await engine.runUserTurn("room-1", { content: "结合规格讨论" });
  assert.ok(captured.length >= 1);
  const sys = captured[captured.length - 1];
  assert.ok(sys.includes("规格说明"));
  assert.ok(!sys.includes("gho_abc123xyz"));
  assert.ok(sys.includes("[REDACTED]"));
  fs.rmSync(ws, { recursive: true, force: true });
});

test("身份注入：自动从 store.getPersona 加载人格提示词与在场成员名单", async () => {
  const seenSystems = [];
  const callLlm = async ({ memberId, messages }) => {
    seenSystems.push({ memberId, sys: messages[0]?.content || "" });
    return { content: `我是 ${memberId}`, usage: { totalTokens: 10 } };
  };
  const { engine, store } = makeEngine(warRoom({
    members: [
      { memberId: "m_1", displayName: "系统架构师", role: "member", personaId: "persona-architect", modelBinding: { providerId: "p1", model: "m1" } },
      { memberId: "m_2", displayName: "魔鬼代言人", role: "member", personaId: "persona-devil", modelBinding: { providerId: "p1", model: "m2" } }
    ]
  }), callLlm);
  store.getPersona = (pid) => pid === "persona-architect"
    ? { id: pid, name: { zh: "系统架构师" }, tagline: { zh: "先画边界" }, prompt: "必须给出技术权衡表" }
    : { id: pid, name: { zh: "魔鬼代言人" }, tagline: { zh: "专职攻击最强方案" }, prompt: "构造极端反例" };

  await engine.runUserTurn("room-1", { content: "评一下微前端方案" });
  const arch = seenSystems.find((s) => s.memberId === "m_1" || s.sys.includes("系统架构师"));
  assert.ok(arch, "应收到系统架构师的调用");
  assert.ok(arch.sys.includes("必须给出技术权衡表"), "应从 store.getPersona 注入完整人格 prompt");
  assert.ok(arch.sys.includes("魔鬼代言人"), "应注入在场其他成员名单");
});

test("@点名解析与记录：正文与显式 mentions 合并落盘并触发定向点名", async () => {
  const called = [];
  const callLlm = async ({ messages }) => {
    called.push(messages[0]?.content || "");
    return { content: "收到点名，正面回应", usage: { totalTokens: 8 } };
  };
  const { engine, store } = makeEngine(warRoom({
    members: [
      { memberId: "m_1", displayName: "系统架构师", role: "member", modelBinding: { providerId: "p1", model: "m1" } },
      { memberId: "m_2", displayName: "魔鬼代言人", role: "member", modelBinding: { providerId: "p1", model: "m2" } }
    ]
  }), callLlm);

  await engine.runUserTurn("room-1", { content: "@魔鬼代言人 这个方案有什么坑？" });
  const msgs = store.listMessages("room-1");
  const userMsg = msgs.find((m) => m.role === "user");
  assert.deepEqual(userMsg.mentionNames, ["魔鬼代言人"]);
  assert.equal(called.length, 1, "只应由被点名的魔鬼代言人发言");
  assert.ok(called[0].includes("@点名 了你"), "system prompt 应提示用户点名了你");
});

test("互相讨论：盲答开启 autoCrossDiscuss 自动衔接第二轮，且成员可见带名字标签的他人发言", async () => {
  const roundsSeen = [];
  const callLlm = async ({ messages }) => {
    const body = messages.map((m) => `${m.role}:${m.content}`).join("\n");
    roundsSeen.push(body);
    return { content: `观点 #${roundsSeen.length}`, usage: { totalTokens: 12 } };
  };
  const { engine } = makeEngine(warRoom({
    rules: { ...warRoom().rules, blindRound1: true, autoCrossDiscuss: true },
    members: [
      { id: "m_1", memberId: "m_1", displayName: "架构师", role: "member", modelBinding: { providerId: "p1", model: "m1" } },
      { id: "m_2", memberId: "m_2", displayName: "运维老兵", role: "member", modelBinding: { providerId: "p1", model: "m2" } }
    ]
  }), callLlm);

  await engine.runUserTurn("room-1", { content: "要不要上 Redis？" });
  assert.equal(roundsSeen.length, 4, "2 人盲答 (2次) + 自动互评第 2 轮 (2次) = 4 次调用");
  assert.ok(roundsSeen[2].includes("[架构师]：") || roundsSeen[2].includes("[运维老兵]："), "第二轮上下文必须带 [发言者] 标签");
  assert.ok(roundsSeen[2].includes("直接回应或反驳上面其他成员的具体观点"), "第二轮必须带互评讨论驱动提示");
});

test("@所有人：唤醒全员未静音成员依次发言并记录 @所有人", async () => {
  const spoke = [];
  const callLlm = async ({ memberId }) => {
    spoke.push(memberId);
    return { content: `${memberId} 回应 @所有人`, usage: { totalTokens: 6 } };
  };
  const { engine, store } = makeEngine(warRoom({
    members: [
      { id: "m_1", memberId: "m_1", displayName: "架构师", role: "member", modelBinding: { providerId: "p1", model: "m1" } },
      { id: "m_2", memberId: "m_2", displayName: "运维老兵", role: "member", modelBinding: { providerId: "p1", model: "m2" } },
      { id: "m_3", memberId: "m_3", displayName: "共识综合者", role: "chair", modelBinding: { providerId: "p1", model: "m3" } }
    ]
  }), callLlm);

  await engine.runUserTurn("room-1", { content: "@所有人 大家一起聊聊" });
  const msgs = store.listMessages("room-1");
  const userMsg = msgs.find((m) => m.role === "user");
  assert.deepEqual(userMsg.mentionNames, ["所有人"]);
  assert.equal(spoke.length, 3, "@所有人 应唤醒全部 3 位未静音成员（含主席）");
});

test("哈基米互 @ 追麦 + 回复长度控制 + 用户自定义身份注入", async () => {
  const seen = [];
  let idx = 0;
  const callLlm = async ({ memberId, messages, maxTokens }) => {
    idx++;
    seen.push({ memberId, maxTokens, sys: messages[0]?.content || "" });
    if (idx === 1) return { content: "我觉得这事挺有意思，@运维老兵 你怎么看？", usage: { totalTokens: 10 } };
    return { content: "收到点名，我来接话！", usage: { totalTokens: 8 } };
  };
  const { engine, store } = makeEngine(warRoom({
    mode: "casual",
    rules: { blindRound1: false, speakersPerRound: 1, replyLength: "short", followUpMentions: true, speakerPolicy: "local_relevance" },
    members: [
      { id: "m_1", memberId: "m_1", displayName: "架构师", role: "member", modelBinding: { providerId: "p1", model: "m1" } },
      { id: "m_2", memberId: "m_2", displayName: "运维老兵", role: "member", modelBinding: { providerId: "p1", model: "m2" } }
    ]
  }), callLlm);
  store.getUserProfile = () => ({ name: "思图船长", avatar: "🧭", bio: "独立开发者，爱看科幻电影" });

  await engine.runUserTurn("room-1", { content: "今晚聊点啥" });
  assert.equal(seen.length, 2, "原定 1 人发言，但因 @运维老兵 触发自动追麦，共 2 人发言");
  assert.ok(seen[0].maxTokens <= 1024, "short 模式应把 maxTokens 限制在 <=1024（兼顾思考模型不吐空气泡）");
  assert.ok(seen[0].sys.includes("思图船长") && seen[0].sys.includes("独立开发者"), "应注入用户自定义昵称与人设");
});

test("空回复容灾：主模型返回空内容时自动切 fallback，绝不出现空白气泡", async () => {
  let calls = 0;
  const callLlm = async ({ model }) => {
    calls++;
    if (model === "m1") return { content: "   ", usage: { totalTokens: 50 } };
    return { content: "备选模型正常兜底回复", usage: { totalTokens: 20 } };
  };
  const { engine, store } = makeEngine(warRoom({
    rules: { blindRound1: false, speakersPerRound: 1, speakerPolicy: "local_relevance" },
    members: [
      { id: "m_1", memberId: "m_1", displayName: "架构师", role: "member", modelBinding: { providerId: "p1", model: "m1", fallbackProviderId: "p1", fallbackModel: "m2" } }
    ]
  }), callLlm);

  await engine.runUserTurn("room-1", { content: "测试空回复容灾" });
  assert.equal(calls, 2, "主模型空回复后应自动重试 fallback");
  const aiMsg = store.listMessages("room-1").find((m) => m.role === "assistant");
  assert.equal(aiMsg.content, "备选模型正常兜底回复");
});

test("soul-md & lanxi Phase 3：身份锚防OOC + companion模式 + 单卡记忆开关 + 私密分区", async () => {
  const seen = [];
  const callLlm = async ({ messages }) => {
    const sys = messages.find((m) => m.role === "system")?.content || "";
    seen.push(sys);
    return { content: "收到，保持人设且严谨分析", usage: { totalTokens: 10 } };
  };
  const { engine, store } = makeEngine(warRoom({
    rules: { blindRound1: false, speakersPerRound: 1, personaMode: "companion", intimate: true, speakerPolicy: "local_relevance" },
    members: [
      {
        id: "m_cat",
        memberId: "m_cat",
        displayName: "测试猫娘",
        personaId: "p_no_mem",
        persona: {
          id: "p_no_mem",
          name: { zh: "测试猫娘" },
          memoryEnabled: false,
          prompt: "<!-- anchor-start -->我是猫娘核心锚喵~<!-- anchor-end --> 详细长背景".repeat(5)
        },
        role: "member",
        modelBinding: { providerId: "p1", model: "m1" }
      }
    ]
  }), callLlm);
  store.getPersonaGlobalNotes = () => [{ id: "g1", text: "不应注入的跨房记忆" }];

  await engine.runUserTurn("room-1", { content: "帮我看下这段架构" });
  assert.equal(seen.length, 1);
  assert.ok(seen[0].includes("Companion 工作陪伴"), "应注入 companion 演绎模式");
  assert.ok(seen[0].includes("私密分区房间"), "应注入私密分区提示");
  assert.ok(seen[0].includes("身份锚提醒"), "应注入魂匣身份锚");
  assert.ok(seen[0].includes("我是猫娘核心锚喵~"), "应包含锚文本");
  assert.ok(!seen[0].includes("不应注入的跨房记忆"), "memoryEnabled=false 或 intimate=true 时不应注入跨房记忆");
});

test("Phase 4：SSE member_delta 流式发射与 roomBudgetTokens 单房累计熔断", async () => {
  const events = [];
  const callLlm = async ({ onDelta }) => {
    if (typeof onDelta === "function") {
      onDelta("第一段", "第一段");
      await new Promise((r) => setTimeout(r, 90));
      onDelta("第二段", "第一段第二段");
    }
    return { content: "第一段第二段", usage: { promptTokens: 400, completionTokens: 200, totalTokens: 600 } };
  };
  const { engine, store } = makeEngine(warRoom({
    rules: { blindRound1: false, speakersPerRound: 1, roomBudgetTokens: 500, speakerPolicy: "local_relevance" },
    members: [
      { id: "m_1", memberId: "m_1", displayName: "架构师", role: "member", modelBinding: { providerId: "p1", model: "m1" } }
    ]
  }), callLlm);
  engine.subscribeEvents("room-1", (ev) => events.push(ev));

  await engine.runUserTurn("room-1", { content: "流式测试" });
  assert.ok(events.some((e) => e.type === "member_delta" && e.content.includes("第一段")), "应发射 member_delta 流式事件");

  // 此时累计已达 600 >= 500，下一轮应触发单房累计预算熔断
  await assert.rejects(
    () => engine.runUserTurn("room-1", { content: "超预算测试" }),
    /累计预算已用尽/
  );
  assert.ok(events.some((e) => e.type === "budget_exceeded"), "超预算应发出 budget_exceeded 事件");
});

test("盲答揭牌：原地更新 visibility 不删/不重排混合消息，并持久化 state.blindRevealed=true", async () => {
  let n = 0;
  const callLlm = async ({ member }) => {
    n++;
    if (member.memberId === "m_err") throw new Error("mock timeout");
    return { content: `${member.displayName}的独立判断`, usage: { promptTokens: 10, completionTokens: 10, totalTokens: 20 } };
  };
  const { engine, store } = makeEngine(warRoom({
    rules: { ...warRoom().rules, blindRound1: true, autoCrossDiscuss: false, speakersPerRound: 0 },
    members: [
      { id: "m_1", memberId: "m_1", displayName: "甲", role: "member", modelBinding: { providerId: "p1", model: "m1" } },
      { id: "m_err", memberId: "m_err", displayName: "乙", role: "member", modelBinding: { providerId: "p1", model: "m1" } },
      { id: "m_3", memberId: "m_3", displayName: "丙", role: "member", modelBinding: { providerId: "p1", model: "m1" } },
    ]
  }), callLlm);

  await engine.runUserTurn("room-1", { content: "请各自盲评该方案" });
  const msgs = store.listMessages("room-1").filter((m) => m.role === "assistant");
  assert.equal(msgs.length, 3, "错峰 error 消息不应被 truncateMessagesFrom 误删");
  assert.ok(msgs.every((m) => m.visibility === "public"), "全部消息揭牌后都应为 public");
  assert.equal(store.getRoom("room-1").state?.blindRevealed, true, "揭牌后应写入 state.blindRevealed=true");
});
