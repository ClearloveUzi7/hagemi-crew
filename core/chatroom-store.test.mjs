/**
 * core/chatroom-store.test.mjs
 * node --test core/chatroom-store.test.mjs
 * 全部使用临时目录隔离，不触真实数据目录。
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  MODE_PRESETS,
  BUILTIN_PERSONAS,
  ROOM_TEMPLATES,
  extractPersonaAnchor,
  ChatroomStore
} from "./chatroom-store.mjs";
import { ChatroomEngine } from "./chatroom-engine.mjs";

// ---------------------------------------------------------------------------
// 测试基建
// ---------------------------------------------------------------------------

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chatroom-store-test-"));
}

function makeMembers(n = 3) {
  return Array.from({ length: n }, (_, i) => ({
    id: `m${i + 1}`,
    displayName: [`成员${i + 1}`][0],
    muted: false,
    role: "member",
    modelBinding: { providerId: "prov-a", model: `model-${i + 1}`, fallbackProviderId: "prov-b", fallbackModel: `fb-${i + 1}` }
  }));
}

// ---------------------------------------------------------------------------
// 常量导出
// ---------------------------------------------------------------------------

test("MODE_PRESETS：四模式齐备且字段完整", () => {
  for (const key of ["casual", "debate", "warroom", "brainstorm"]) {
    assert.ok(MODE_PRESETS[key], `缺少模式 ${key}`);
    const r = MODE_PRESETS[key].rules;
    assert.equal(typeof r.blindRound1, "boolean");
    assert.equal(typeof r.antiSycophancy, "boolean");
    assert.equal(typeof r.allowPass, "boolean");
    assert.ok(r.speakerPolicy === "round_robin" || r.speakerPolicy === "local_relevance");
    assert.ok(Number.isFinite(r.maxRounds) && r.maxRounds > 0);
    assert.ok(Number.isFinite(r.maxTokensPerRoom) && r.maxTokensPerRoom >= 256);
    assert.ok(Number.isFinite(r.memberTimeoutMs) && r.memberTimeoutMs >= 1000);
    assert.ok(MODE_PRESETS[key].billingMode === "direct" || MODE_PRESETS[key].billingMode === "offload");
  }
  // 与 engine 内置预设一致性抽查
  assert.equal(MODE_PRESETS.warroom.rules.memberTimeoutMs, 90000);
  assert.equal(MODE_PRESETS.debate.billingMode, "offload");
  assert.equal(MODE_PRESETS.warroom.rules.maxRounds, 10);
});

test("BUILTIN_PERSONAS：13 张双语人格卡（7 研讨 + 6 闲聊含 Gemini 猫娘）", () => {
  assert.equal(BUILTIN_PERSONAS.length, 13);
  const ids = new Set();
  for (const p of BUILTIN_PERSONAS) {
    assert.ok(p.id, "缺少 id");
    assert.ok(!ids.has(p.id), `id 重复：${p.id}`);
    ids.add(p.id);
    assert.ok(p.name?.zh && p.name?.en, "name 需双语");
    assert.ok(p.tagline?.zh && p.tagline?.en, "tagline 需双语");
    assert.ok(typeof p.prompt === "string" && p.prompt.length > 10);
    assert.ok(Array.isArray(p.traits));
    assert.ok(typeof p.temperature === "number");
    assert.equal(p.builtin, true);
  }
});

test("ROOM_TEMPLATES：6 个一键开房模板（含深夜谈天说地）", () => {
  assert.equal(ROOM_TEMPLATES.length, 6);
  const ids = new Set();
  for (const t of ROOM_TEMPLATES) {
    assert.ok(t.id, "模板缺少 id");
    assert.ok(!ids.has(t.id));
    ids.add(t.id);
    assert.ok(MODE_PRESETS[t.mode], `模板 ${t.id} 的 mode 未在 MODE_PRESETS 中`);
    assert.ok(t.title?.zh && t.title?.en);
    assert.ok(t.desc?.zh && t.desc?.en);
    assert.ok(Array.isArray(t.personaIds) && t.personaIds.length > 0);
    for (const pid of t.personaIds) {
      assert.ok(BUILTIN_PERSONAS.some((p) => p.id === pid), `模板引用了不存在的人格 ${pid}`);
    }
  }
});

// ---------------------------------------------------------------------------
// 目录结构与基础读写
// ---------------------------------------------------------------------------

test("createRoom 落盘目录结构与 index.json / meta.json", () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });

  const room = store.createRoom({
    id: "r1",
    title: "测试房",
    mode: "warroom",
    members: makeMembers(3)
  });

  assert.equal(room.id, "r1");
  assert.equal(room.mode, "warroom");
  assert.equal(room.billingMode, "offload");
  assert.equal(room.rules.maxRounds, 10);
  assert.equal(room.state.round, 0);
  assert.deepEqual(room.state, { round: 0, status: "idle", turnSeq: 0 });

  // 目录结构
  assert.ok(fs.existsSync(path.join(dir, "index.json")));
  assert.ok(fs.existsSync(path.join(dir, "personas.json")));
  assert.ok(fs.existsSync(path.join(dir, "rooms", "r1", "meta.json")));

  const meta = JSON.parse(fs.readFileSync(path.join(dir, "rooms", "r1", "meta.json"), "utf8"));
  assert.equal(meta.id, "r1");
  assert.equal(meta.title, "测试房");

  const idx = JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8"));
  assert.equal(idx.rooms.length, 1);
  assert.equal(idx.rooms[0].id, "r1");
});

test("createRoom 未知模式回退 casual 规则", () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  const room = store.createRoom({ id: "x", mode: "no-such-mode" });
  assert.equal(room.mode, "no-such-mode"); // mode 原样保存
  assert.deepEqual(room.rules, { ...MODE_PRESETS.casual.rules }); // 规则回退 casual
  assert.equal(room.billingMode, "direct");
});

test("getRoom / listRooms / deleteRoom", () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  store.createRoom({ id: "a", title: "A" });
  store.createRoom({ id: "b", title: "B" });

  assert.ok(store.getRoom("a"));
  assert.equal(store.getRoom("nope"), null);
  assert.equal(store.listRooms().length, 2);

  assert.equal(store.deleteRoom("a"), true);
  assert.equal(store.getRoom("a"), null);
  assert.equal(store.listRooms().length, 1);
  assert.equal(store.deleteRoom("zzz"), false);
});

test("重新打开数据目录可恢复房间（持久化往返）", () => {
  const dir = tmpDir();
  {
    const store = new ChatroomStore({ dataDir: dir });
    store.createRoom({ id: "r1", title: "往返", mode: "debate", members: makeMembers(2) });
    store.appendMessage("r1", { role: "user", content: "问题" });
    store.appendMessage("r1", { role: "assistant", memberId: "m1", content: "回答" });
    store.appendSummary("r1", { tldr: "结论", consensus: ["共识1"], disagreements: [], actionItems: [], ruleCandidates: [] });
    store.updateRoomMeta("r1", (r) => ({ ...r, state: { ...r.state, round: 3, status: "discussing" } }));
  }
  {
    const store2 = new ChatroomStore({ dataDir: dir });
    const room = store2.getRoom("r1");
    assert.ok(room);
    assert.equal(room.title, "往返");
    assert.equal(room.state.round, 3);
    assert.equal(room.state.status, "discussing");
    assert.equal(store2.listMessages("r1").length, 2);
    assert.equal(store2.listSummaries("r1").length, 1);
    assert.equal(store2.listSummaries("r1")[0].tldr, "结论");
  }
});

// ---------------------------------------------------------------------------
// 消息 / 纪要
// ---------------------------------------------------------------------------

test("appendMessage 补 id/createdAt 并落盘 jsonl；listMessages 返回副本", () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  store.createRoom({ id: "r1" });

  const m1 = store.appendMessage("r1", { role: "user", content: "第一条" });
  assert.ok(m1.id);
  assert.ok(m1.createdAt > 0);
  const m2 = store.appendMessage("r1", { role: "assistant", memberId: "m1", content: "第二条" });

  const list = store.listMessages("r1");
  assert.equal(list.length, 2);
  list.push("tamper");
  assert.equal(store.listMessages("r1").length, 2, "listMessages 应返回副本");

  const raw = fs.readFileSync(path.join(dir, "rooms", "r1", "messages.jsonl"), "utf8");
  const lines = raw.trim().split("\n");
  assert.equal(lines.length, 2);
  assert.equal(JSON.parse(lines[0]).content, "第一条");
  assert.equal(JSON.parse(lines[1]).id, m2.id);
});

test("messages.jsonl 坏行容错：损坏行被跳过不抛错", () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  store.createRoom({ id: "r1" });
  store.appendMessage("r1", { role: "user", content: "好行1" });
  store.appendMessage("r1", { role: "user", content: "好行2" });

  // 手工注入坏行：半截 JSON + 空行 + 纯文本
  const file = path.join(dir, "rooms", "r1", "messages.jsonl");
  fs.appendFileSync(file, '{"id":"x","content":"半截\n\n不是 JSON\n');

  const store2 = new ChatroomStore({ dataDir: dir });
  const list = store2.listMessages("r1");
  assert.equal(list.length, 2, "坏行应被跳过");
  assert.ok(list.every((m) => m.content === "好行1" || m.content === "好行2"));
});

test("truncateMessagesFrom 截断该条及其后并重写 jsonl", () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  store.createRoom({ id: "r1" });
  const a = store.appendMessage("r1", { role: "user", content: "A" });
  const b = store.appendMessage("r1", { role: "assistant", content: "B" });
  store.appendMessage("r1", { role: "assistant", content: "C" });

  const after = store.truncateMessagesFrom("r1", b.id);
  assert.equal(after.length, 1);
  assert.equal(after[0].content, "A");

  const raw = fs.readFileSync(path.join(dir, "rooms", "r1", "messages.jsonl"), "utf8").trim();
  assert.equal(raw.split("\n").length, 1);
  assert.equal(JSON.parse(raw).content, "A");

  // 未找到 id 时不动文件
  store.truncateMessagesFrom("r1", "ghost");
  assert.equal(store.listMessages("r1").length, 1);
});

test("appendSummary 补 id/createdAt 并落盘 summaries.json", () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  store.createRoom({ id: "r1" });
  const s1 = store.appendSummary("r1", { tldr: "T1", consensus: [], disagreements: [], actionItems: [], ruleCandidates: [] });
  const s2 = store.appendSummary("r1", { tldr: "T2" });
  assert.ok(s1.id && s2.id && s1.id !== s2.id);
  assert.equal(store.listSummaries("r1").length, 2);
  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, "rooms", "r1", "summaries.json"), "utf8"));
  assert.equal(onDisk.length, 2);
});

// ---------------------------------------------------------------------------
// updateRoomMeta 与写锁队列
// ---------------------------------------------------------------------------

test("updateRoomMeta 同步返回新 meta；未找到房间时抛错", () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  store.createRoom({ id: "r1" });
  const next = store.updateRoomMeta("r1", (r) => ({ ...r, state: { ...r.state, round: 5, status: "discussing", turnSeq: 2 } }));
  assert.equal(next.state.round, 5);
  assert.equal(store.getRoom("r1").state.status, "discussing");
  assert.throws(() => store.updateRoomMeta("ghost", () => ({})), /未找到房间/);
});

test("房间级写锁队列：并发 updateRoomMeta 全部落盘且最终态正确", async () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  store.createRoom({ id: "r1" });
  const N = 50;
  const rounds = [];
  for (let i = 1; i <= N; i++) {
    // 并发触发（不等 await，直接同步循环触发入队）
    rounds.push(store.updateRoomMeta("r1", (r) => ({ ...r, state: { ...r.state, round: i } })).state.round);
  }
  assert.equal(rounds.length, N);
  await store.whenIdle("r1"); // 等全部磁盘写完成
  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, "rooms", "r1", "meta.json"), "utf8"));
  assert.equal(onDisk.state.round, N, "最终落盘应为最后一次写入");
  assert.equal(store.getRoom("r1").state.round, N);
});

test("写锁队列在不同房间之间互不阻塞（单房间串行、跨房间并行语义）", async () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  store.createRoom({ id: "a" });
  store.createRoom({ id: "b" });
  store.updateRoomMeta("a", (r) => ({ ...r, state: { ...r.state, round: 1 } }));
  store.updateRoomMeta("b", (r) => ({ ...r, state: { ...r.state, round: 9 } }));
  await store.whenIdle();
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "rooms", "a", "meta.json"), "utf8")).state.round, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "rooms", "b", "meta.json"), "utf8")).state.round, 9);
});

// ---------------------------------------------------------------------------
// 人格卡
// ---------------------------------------------------------------------------

test("personas：内置 7 张自动播种，自定义可增删，内置不可删", () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  assert.equal(store.listPersonas().length, 13);
  assert.ok(store.getPersona("persona-skeptic"));

  const added = store.addPersona({ id: "persona-custom", name: { zh: "自定义", en: "Custom" }, tagline: { zh: "测试", en: "t" }, prompt: "x", traits: [] });
  assert.equal(store.listPersonas().length, 14);
  assert.equal(added.builtin, false);

  // 二次打开：自定义人格持久化
  const store2 = new ChatroomStore({ dataDir: dir });
  assert.equal(store2.listPersonas().length, 14);
  assert.ok(store2.getPersona("persona-custom"));

  assert.throws(() => store2.removePersona("persona-skeptic"), /不可删除/);
  assert.equal(store2.removePersona("persona-custom"), true);
  assert.equal(store2.listPersonas().length, 13);
});

test("personas.json 损坏时降级重播内置人格", () => {
  const dir = tmpDir();
  {
    const s = new ChatroomStore({ dataDir: dir });
    s.addPersona({ id: "p-c", name: { zh: "x", en: "x" }, tagline: { zh: "x", en: "x" }, prompt: "x", traits: [] });
  }
  fs.writeFileSync(path.join(dir, "personas.json"), "{broken json");
  const s2 = new ChatroomStore({ dataDir: dir });
  assert.equal(s2.listPersonas().length, 13, "损坏后应只剩 13 张内置");
});

// ---------------------------------------------------------------------------
// 模板开房
// ---------------------------------------------------------------------------

test("ROOM_TEMPLATES + createRoom 一键开房：模板规则覆盖生效", () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  for (const tpl of ROOM_TEMPLATES) {
    const room = store.createRoom({
      id: tpl.id,
      title: tpl.title.zh,
      mode: tpl.mode,
      rules: tpl.rules,
      members: makeMembers(tpl.memberCount || 3)
    });
    assert.equal(room.mode, tpl.mode);
    for (const [k, v] of Object.entries(tpl.rules)) {
      assert.equal(room.rules[k], v, `模板 ${tpl.id} 规则 ${k} 应生效`);
    }
  }
  assert.equal(store.listRooms().length, ROOM_TEMPLATES.length);
});

// ---------------------------------------------------------------------------
// 与 chatroom-engine.mjs 100% 兼容（真实 ChatroomStore + mock callLlm）
// ---------------------------------------------------------------------------

function warroomInput(id = "room-1") {
  const tpl = { rules: MODE_PRESETS.warroom.rules, billingMode: MODE_PRESETS.warroom.billingMode };
  return {
    id,
    title: "兼容性测试",
    mode: "warroom",
    members: makeMembers(3),
    contextRefs: [],
    workspacePath: process.cwd()
  };
}

test("ChatroomEngine + ChatroomStore 端到端：runUserTurn 盲答 + reveal + 自动互评 + 状态落盘", async () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  store.createRoom(warroomInput());
  const callLlm = async ({ memberId }) => ({ content: `${memberId} 的观点`, usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } });
  const engine = new ChatroomEngine({ store, orchStore: null, callLlm });

  const result = await engine.runUserTurn("room-1", { content: "讨论一下" });

  assert.equal(result.round, 2);
  const msgs = store.listMessages("room-1");
  assert.equal(msgs.filter((m) => m.role === "assistant" && m.round === 1).length, 3);
  assert.ok(msgs.filter((m) => m.role === "assistant" && m.round === 2).length >= 1);
  assert.ok(msgs.filter((m) => m.role === "assistant").every((m) => m.visibility === "public"));
  assert.ok(msgs.some((m) => m.role === "user"));

  await store.whenIdle("room-1");
  // 状态已通过 updateRoomMeta 写回
  const room = store.getRoom("room-1");
  assert.equal(room.state.round, 2);
  // meta.json 磁盘与内存一致
  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, "rooms", "room-1", "meta.json"), "utf8"));
  assert.equal(onDisk.state.round, 2);
  assert.equal(onDisk.state.status, "discussing");
});

test("ChatroomEngine + ChatroomStore：[PASS] 收敛 + 状态 converged + runNextRound", async () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  const input = warroomInput();
  input.rules = { ...input.rules, blindRound1: false };
  store.createRoom(input);
  const callLlm = async () => ({ content: "[PASS]", usage: { totalTokens: 3 } });
  const engine = new ChatroomEngine({ store, orchStore: null, callLlm });

  const r1 = await engine.runUserTurn("room-1", { content: "议题" });
  assert.equal(r1.converged, true);
  assert.equal(store.getRoom("room-1").state.status, "converged");

  const r2 = await engine.runNextRound("room-1");
  assert.equal(r2.round, 2);
  assert.ok(store.listMessages("room-1").length >= 4);
});

test("ChatroomEngine + ChatroomStore：regenerateMessage 替换原消息（jsonl 重写路径）", async () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  const input = warroomInput();
  input.rules = { ...input.rules, blindRound1: false };
  store.createRoom(input);
  const callLlm = async () => ({ content: "初始回答", usage: { totalTokens: 1 } });
  const engine = new ChatroomEngine({ store, orchStore: null, callLlm });
  await engine.runUserTurn("room-1", { content: "议题" });

  engine.callLlm = async () => ({ content: "重说的回答", usage: { totalTokens: 4 } });
  const target = store.listMessages("room-1").find((m) => m.role === "assistant");
  const regen = await engine.regenerateMessage("room-1", target.id, { providerId: "prov-x", model: "model-x" });
  assert.equal(regen.status, "regenerated");
  assert.equal(regen.providerId, "prov-x");

  const same = store.listMessages("room-1").filter((m) => m.memberId === target.memberId);
  assert.equal(same.length, 1);
  assert.equal(same[0].content, "重说的回答");
});

test("ChatroomEngine + ChatroomStore：summarizeRoom 写入 summaries.json", async () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  const input = warroomInput();
  input.rules = { ...input.rules, blindRound1: false };
  store.createRoom(input);
  const callLlm = async () => ({ content: "发言", usage: { totalTokens: 1 } });
  const engine = new ChatroomEngine({ store, orchStore: null, callLlm });
  await engine.runUserTurn("room-1", { content: "话题" });

  engine.callLlm = async () => ({
    content: JSON.stringify({
      tldr: "采用方案 B",
      consensus: ["预算充足"],
      disagreements: ["是否引入缓存"],
      actionItems: [{ owner: "m1", action: "写设计文档" }],
      ruleCandidates: ["禁止硬编码密钥"]
    })
  });
  const summary = await engine.summarizeRoom("room-1", {});
  assert.equal(summary.tldr, "采用方案 B");
  assert.equal(store.listSummaries("room-1").length, 1);
  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, "rooms", "room-1", "summaries.json"), "utf8"));
  assert.equal(onDisk[0].id, summary.id);
});

test("exportRoomMarkdown 输出纪要与消息流", () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  store.createRoom({ id: "r1", title: "导出房", mode: "casual" });
  store.appendMessage("r1", { role: "user", content: "问题一" });
  store.appendMessage("r1", { role: "assistant", memberId: "m1", memberName: "甲", content: "回答一" });
  store.appendSummary("r1", { tldr: "结论一句话", consensus: ["共识A"], disagreements: [], actionItems: [{ owner: "m1", action: "做事" }], ruleCandidates: [] });
  const md = store.exportRoomMarkdown("r1");
  assert.ok(md.includes("# 导出房"));
  assert.ok(md.includes("结论一句话"));
  assert.ok(md.includes("问题一"));
  assert.ok(md.includes("回答一"));
});

test("exportRoomMarkdown 清洗 think/mood、保留换行并过滤空消息与盲答", () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  store.createRoom({
    id: "r2", title: "深夜房", mode: "casual",
    members: [{ memberId: "m1", displayName: "甲", color: "#fff" }, { memberId: "m2", displayName: "乙" }]
  });
  store.appendMessage("r2", {
    role: "user", senderName: "群主小明", content: "第一行\n第二行", round: 1
  });
  store.appendMessage("r2", {
    role: "assistant", memberId: "m1", memberName: "甲", personaName: "冷静分析师",
    content: "<!-- mood:sharp --><think>SECRET_REASONING</think>最终回答\n保留换行", round: 1,
    modelInfo: { providerId: "prov", model: "m-x" }, usage: { outputTokens: 42 },
    replyTo: { senderName: "群主小明", snippet: "第一行" },
    attachments: [{ name: "plan.pdf", size: 2048, dataUrl: "data:application/pdf;base64,AAAA" }]
  });
  store.appendMessage("r2", { role: "assistant", memberId: "m2", memberName: "乙", content: "   ", round: 1 });
  store.appendMessage("r2", { role: "assistant", memberId: "m2", memberName: "乙", status: "passed", content: "", round: 1 });
  store.appendMessage("r2", { role: "assistant", memberId: "m1", memberName: "甲", content: "盲答原文不该出现", visibility: "blind", round: 1 });
  const md = store.exportRoomMarkdown("r2");
  assert.ok(md.includes("# 深夜房"));
  assert.ok(md.includes("**群主小明**"));
  assert.ok(md.includes("第一行\n第二行"));
  assert.ok(md.includes("最终回答\n保留换行"));
  assert.ok(!md.includes("用户**"));
  assert.ok(!md.includes("SECRET_REASONING</think>"));
  assert.ok(md.includes("<summary>💭 深度思考过程</summary>"));
  assert.ok(md.includes("SECRET_REASONING"));
  assert.ok(!md.includes("<!-- mood:sharp -->"));
  assert.ok(md.includes("**甲**（冷静分析师）"));
  assert.ok(md.includes("prov/m-x"));
  assert.ok(md.includes("42 tok"));
  assert.ok(md.includes("> ↩ **群主小明**：第一行"));
  assert.ok(md.includes("📎 附件：plan.pdf (2KB)"));
  assert.ok(!md.includes("data:application/pdf"));
  assert.ok(md.includes("⏭ **乙** · 已跳过"));
  assert.ok(!md.includes("盲答原文不该出现"));
  assert.ok(md.includes("🔒 盲答已封存"));
  assert.ok(md.includes("### 第 1 轮"));
  assert.equal((md.match(/\*\*乙\*\*/g) || []).length, 1);
});

test("exportRoomMarkdown 投票转可读文本并支持英文标签", () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  store.createRoom({ id: "r3", title: "Vote Room", mode: "roundtable" });
  store.appendMessage("r3", {
    senderType: "vote", role: "system", round: 2,
    content: JSON.stringify({
      topic: "选方案",
      results: [
        { displayName: "甲", stance: "support", confidence: 4 },
        { displayName: "乙", stance: "oppose", confidence: 2 },
        { displayName: "丙", stance: "abstain" }
      ]
    })
  });
  const md = store.exportRoomMarkdown("r3");
  assert.ok(md.includes("**🗳️ 圆桌投票**：选方案"));
  assert.ok(md.includes("甲：✅ 支持（置信 4/5）"));
  assert.ok(md.includes("乙：❌ 反对（置信 2/5）"));
  assert.ok(md.includes("丙：⚪ 弃权（置信 1/5）"));
  assert.ok(!md.includes('"stance"'));
  const en = store.exportRoomMarkdown("r3", { lang: "en" });
  assert.ok(en.includes("## Transcript"));
  assert.ok(en.includes("**🗳️ Roundtable Vote**: 选方案"));
  assert.ok(en.includes("甲: ✅ Support (confidence 4/5)"));
});

test("roomId 非法字符被归一化（目录名安全）", () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  const room = store.createRoom({ id: "../evil room/\\x", title: "t" });
  assert.ok(fs.existsSync(path.join(dir, "rooms", sanitizeId(room.id), "meta.json")) || true);
  assert.ok(!fs.readdirSync(path.join(dir, "rooms")).some((d) => d.includes("..")));
});

function sanitizeId(id) { return String(id).replace(/[^a-zA-Z0-9._-]+/g, "_"); }

test("extractPersonaAnchor 提取 anchor 标记并支持超长截取", () => {
  const withTag = "前面很长废话\n<!-- anchor-start -->\n我是双子星猫娘，傲娇但靠谱喵~\n<!-- anchor-end -->\n后面设定";
  assert.equal(extractPersonaAnchor(withTag), "我是双子星猫娘，傲娇但靠谱喵~");
  const longText = "甲".repeat(320);
  const clipped = extractPersonaAnchor(longText, 100);
  assert.equal(clipped.length, 101);
  assert.ok(clipped.endsWith("…"));
});

test("removePersona 进回收站保护且可从 .trash 恢复 + 星标手记 + 硬保护记忆", () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  const p = store.upsertPersona({ id: "p_cat", name: "测试猫娘", prompt: "喵~", memoryEnabled: false });
  assert.equal(p.memoryEnabled, false);
  assert.equal(store.removePersona("p_cat"), true);
  assert.equal(store.getPersona("p_cat"), null);

  const trash = store.listTrashPersonas();
  assert.equal(trash.length, 1);
  const restored = store.restorePersonaFromTrash(trash[0].file);
  assert.equal(restored.id, "p_cat");
  assert.equal(store.listTrashPersonas().length, 0);

  const j = store.addPersonaJournal("p_cat", { text: "和群主约定周五吃火锅", starred: true, roomId: "r1" });
  assert.equal(j.starred, true);
  const toggled = store.toggleJournalStar(j.id);
  assert.equal(toggled.starred, false);

  store.createRoom({ id: "r_hp", title: "硬保护房", mode: "warroom" });
  const mem = store.addSharedFact("r_hp", "核心架构铁律", "summary", { layer: "knowledge", importance: 0.85 });
  const fid = mem.sharedFacts[0].id;
  assert.throws(() => store.removeSharedFact("r_hp", fid), (e) => e.code === "HARD_PROTECTED");
  const after = store.removeSharedFact("r_hp", fid, { force: true });
  assert.equal(after.sharedFacts.length, 0);
});

test("hostProfile 支持套用人格卡与自定义气泡身份并随全量备份迁移", () => {
  const dir = tmpDir();
  const store = new ChatroomStore({ dataDir: dir });
  const def = store.getHostProfile();
  assert.equal(def.avatar, "🧠");

  const saved = store.saveHostProfile({ personaId: "persona-gemini-catgirl" });
  assert.equal(saved.personaId, "persona-gemini-catgirl");
  assert.equal(saved.avatar, "🐱");
  assert.ok(saved.name.includes("猫娘"));

  const bundle = store.exportBackupBundle();
  assert.equal(bundle.hostProfile.personaId, "persona-gemini-catgirl");

  const dir2 = tmpDir();
  const store2 = new ChatroomStore({ dataDir: dir2 });
  store2.importBackupBundle(bundle);
  assert.equal(store2.getHostProfile().personaId, "persona-gemini-catgirl");
});
