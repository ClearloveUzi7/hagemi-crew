import test from "node:test";
import assert from "node:assert/strict";
import {
  extractPublicUrls,
  isPrivateIp,
  assertSafePublicUrl,
  stripHtmlToText,
  prefetchUrlsFromText,
} from "./chatroom-url-prefetch.mjs";
import { detectMissingFacts, selectSpeakers } from "./chatroom-engine.mjs";
import { BUILTIN_PERSONAS, ROOM_TEMPLATES } from "./chatroom-store.mjs";

test("extractPublicUrls dedupes, strips trailing punctuation, and caps count", () => {
  const txt = "看 https://example.com/a，还有 https://example.com/a、https://github.com/owner/repo)。以及 https://third.example/x";
  const urls = extractPublicUrls(txt);
  assert.deepEqual(urls, ["https://example.com/a", "https://github.com/owner/repo"]);
});

test("isPrivateIp and assertSafePublicUrl block localhost, private IPv4/IPv6, and non-http protocols", async () => {
  for (const ip of ["127.0.0.1", "10.0.0.1", "192.168.1.10", "172.16.0.5", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) {
    assert.equal(isPrivateIp(ip), true, `expected private: ${ip}`);
  }
  assert.equal(isPrivateIp("8.8.8.8"), false);
  await assert.rejects(() => assertSafePublicUrl("http://127.0.0.1:8080/secret"));
  await assert.rejects(() => assertSafePublicUrl("http://localhost/admin"));
  await assert.rejects(() => assertSafePublicUrl("http://192.168.1.1/"));
  await assert.rejects(() => assertSafePublicUrl("file:///etc/passwd"));
});

test("stripHtmlToText extracts title, description, and strips script/style tags", () => {
  const html = `<html><head><title> Demo App </title><meta name="description" content="Fast tool"><style>.a{color:red}</style></head><body><script>alert(1)</script><nav>Menu</nav><main><p>Hello &amp; World</p></main></body></html>`;
  const text = stripHtmlToText(html);
  assert.match(text, /标题：Demo App/);
  assert.match(text, /摘要：Fast tool/);
  assert.match(text, /Hello & World/);
  assert.doesNotMatch(text, /alert\(1\)|color:red|Menu/);
});

test("prefetchUrlsFromText emits explicit failure card on blocked URL without throwing", async () => {
  const res = await prefetchUrlsFromText("看看 http://127.0.0.1:1234/internal");
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].ok, false);
  assert.match(res.contextBlock, /网页预读失败/);
  assert.match(res.contextBlock, /\[缺事实\]/);
});

test("detectMissingFacts pauses when >=2 or >=50% members report missing facts", () => {
  const paused = detectMissingFacts([
    { role: "assistant", content: "[缺事实] 请补充仓库地址和部署方式" },
    { role: "assistant", content: "看不到链接内容，信息不足" },
    { role: "assistant", content: "我先按假设说两点" },
  ]);
  assert.equal(paused.shouldPause, true);
  assert.equal(paused.missingCount, 2);

  const ok = detectMissingFacts([
    { role: "assistant", content: "模块边界清晰，建议拆出路由层" },
    { role: "assistant", content: "回滚策略建议保留备份快照" },
    { role: "assistant", content: "成本上优先用本地免费档" },
  ]);
  assert.equal(ok.shouldPause, false);
  assert.equal(ok.missingCount, 0);
});

test("selectSpeakers defers persona-synthesizer on blind round 1 when >=2 others exist", () => {
  const room = {
    members: [
      { id: "m1", personaId: "persona-architect" },
      { id: "m2", personaId: "persona-operator" },
      { id: "m3", personaId: "persona-synthesizer" },
    ],
  };
  const speakers = selectSpeakers(room, [], { isBlindRound1: true });
  assert.deepEqual(speakers.map((s) => s.id), ["m1", "m2"]);
});

test("all 13 builtin personas carry anchor markers and updated brainstorm/design-review templates", () => {
  assert.equal(BUILTIN_PERSONAS.length, 13);
  for (const p of BUILTIN_PERSONAS) {
    assert.match(p.prompt, /<!-- anchor-start -->[\s\S]+<!-- anchor-end -->/, `${p.id} missing anchor`);
  }
  const brainstorm = ROOM_TEMPLATES.find((t) => t.id === "tpl-brainstorm");
  assert.ok(brainstorm);
  assert.equal(brainstorm.rules.antiSycophancy, false);
  assert.ok(brainstorm.personaIds.includes("persona-wild-dreamer"));
  assert.ok(!brainstorm.personaIds.includes("persona-devil-advocate"));

  const design = ROOM_TEMPLATES.find((t) => t.id === "tpl-design-review");
  assert.ok(design);
  assert.ok(design.personaIds.includes("persona-pragmatist"));
});

test("splitThinkBlocks strips closed and unclosed <think> tags cleanly", async () => {
  const { splitThinkBlocks } = await import("./chatroom-engine.mjs");
  const closed = splitThinkBlocks("<think>long english reasoning\nline2</think>\n\n最终结论：拆出路由层。");
  assert.equal(closed.content, "最终结论：拆出路由层。");
  assert.match(closed.reasoning, /long english reasoning/);

  const unclosed = splitThinkBlocks("<think>ran out of max_tokens before closing");
  assert.equal(unclosed.content, "");
  assert.match(unclosed.reasoning, /ran out of max_tokens/);

  const plain = splitThinkBlocks("正常正文无思考块");
  assert.equal(plain.content, "正常正文无思考块");
  assert.equal(plain.reasoning, "");
});

test("engine enforces conditional missing-facts prompt and rejects empty think-only replies", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const src = fs.readFileSync(path.resolve("core/chatroom-engine.mjs"), "utf8");
  assert.match(src, /const enforceMissingFacts =/);
  assert.match(src, /spokenInRound\.has\(targetId\)/);
  assert.match(src, /模型思考耗尽输出配额，正文为空/);
});

test("_invokeMember per-member timeout never aborts room controller and clears timer", async () => {
  const { ChatroomEngine } = await import("./chatroom-engine.mjs");
  const engine = new ChatroomEngine({ store: { getRoom: () => null }, orchStore: {} });
  engine._callProvider = async (_room, _member, attempt, _msgs, signal) => {
    await new Promise((resolve, reject) => {
      const t = setTimeout(resolve, 60);
      signal.addEventListener("abort", () => {
        clearTimeout(t);
        reject(signal.reason || new Error("aborted"));
      }, { once: true });
    });
    return { content: `ok from ${attempt.model}` };
  };
  const room = { id: "r-timer", rules: { memberTimeoutMs: 1000 } };
  const member = { id: "m1", modelBinding: { providerId: "p1", model: "fast" } };
  const roomCtrl = new AbortController();
  const res = await engine._invokeMember(room, member, [], roomCtrl);
  assert.equal(res.content, "ok from fast");
  assert.equal(roomCtrl.signal.aborted, false);

  // Even when a member times out, the room controller must stay un-aborted.
  engine._callProvider = async (_room, _member, _attempt, _msgs, signal) => {
    await new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason || new Error("aborted")), { once: true });
    });
  };
  const slowRoom = { id: "r-timeout", rules: { memberTimeoutMs: 1000 } };
  await assert.rejects(() => engine._invokeMember(slowRoom, member, [], roomCtrl), /超时/);
  assert.equal(roomCtrl.signal.aborted, false);
});

test("_invokeMember falls back when primary returns think-only empty visible body", async () => {
  const { ChatroomEngine } = await import("./chatroom-engine.mjs");
  const engine = new ChatroomEngine({ store: { getRoom: () => null }, orchStore: {} });
  const seen = [];
  engine._callProvider = async (_room, _member, attempt) => {
    seen.push(attempt.model);
    if (attempt.model === "primary-thinker") {
      return { content: "<think>burn all tokens thinking without answering</think>" };
    }
    return { content: "兜底模型正常回复" };
  };
  const room = { id: "r-fb", rules: { memberTimeoutMs: 5000 } };
  const member = {
    id: "m1",
    modelBinding: {
      providerId: "p1",
      model: "primary-thinker",
      fallbackProviderId: "p2",
      fallbackModel: "backup-fast",
    },
  };
  const res = await engine._invokeMember(room, member, [], new AbortController());
  assert.deepEqual(seen, ["primary-thinker", "backup-fast"]);
  assert.equal(res.content, "兜底模型正常回复");
  assert.equal(res._model, "backup-fast");
});
