import test from "node:test";
import assert from "node:assert/strict";

import {
  parseSlashCommand,
  buildSlashPrompt,
  inferModelVendor,
  pickArenaJudge,
  selectBossDispatchSpeakers,
} from "./chatroom-commands.mjs";
import { MODE_PRESETS, ROOM_TEMPLATES } from "./chatroom-store.mjs";
import { selectSpeakers } from "./chatroom-engine.mjs";

test("chatroom-commands: parseSlashCommand handles supported commands and rejects plain text", () => {
  assert.equal(parseSlashCommand("hello world"), null);
  assert.equal(parseSlashCommand("/unknown test"), null);
  const g = parseSlashCommand("/grill 重构结算模块");
  assert.deepEqual(g, { command: "grill", args: "重构结算模块", raw: "/grill 重构结算模块" });
  const s = parseSlashCommand("/SPEC");
  assert.equal(s.command, "spec");
  assert.equal(s.args, "");
  const d = parseSlashCommand("/dispatch 修一下登录超时");
  assert.equal(d.command, "dispatch");
  assert.equal(d.args, "修一下登录超时");
});

test("chatroom-commands: buildSlashPrompt generates grill/spec/ticket/arena/verify payloads", () => {
  const grill = buildSlashPrompt(parseSlashCommand("/grill 新增导出按钮"));
  assert.equal(grill.mode, "turn");
  assert.match(grill.prompt, /最多 5 道/);

  const spec = buildSlashPrompt(parseSlashCommand("/spec 导出能力"), {
    recentMessages: [
      { role: "user", content: "需要支持一键导出 CSV" },
      { role: "assistant", senderName: "红队", content: "注意大文件内存溢出风险" },
    ],
  });
  assert.equal(spec.mode, "local_spec");
  assert.match(spec.markdown, /# Spec：导出能力/);
  assert.match(spec.markdown, /一键导出 CSV/);
  assert.match(spec.markdown, /内存溢出风险/);

  const arena = buildSlashPrompt(parseSlashCommand("/arena 实现重试队列"));
  assert.equal(arena.mode, "arena");
  assert.match(arena.prompt, /盲写打擂台/);

  const verify = buildSlashPrompt(parseSlashCommand("/verify 488/488 pass"));
  assert.equal(verify.mode, "verify");
  assert.equal(verify.goldfish, true);
  assert.equal(verify.testSummary, "488/488 pass");
});

test("chatroom-commands: pickArenaJudge prefers cross-vendor judge and marks same-vendor fallback honestly", () => {
  const cross = pickArenaJudge([
    { id: "m1", modelBinding: { providerId: "p1", model: "claude-opus" } },
    { id: "m2", modelBinding: { providerId: "p1", model: "claude-sonnet" } },
    { id: "m3", role: "chair", modelBinding: { providerId: "p2", model: "gemini-3-pro" } },
  ]);
  assert.equal(cross.crossVendor, true);
  assert.equal(cross.sameVendorFallback, false);
  assert.equal(cross.judge.id, "m3");
  assert.equal(cross.candidates.length, 2);
  assert.equal(inferModelVendor(cross.judge), "google");

  const same = pickArenaJudge([
    { id: "m1", modelBinding: { providerId: "p1", model: "deepseek-chat" } },
    { id: "m2", modelBinding: { providerId: "p1", model: "deepseek-reasoner" } },
  ]);
  assert.equal(same.crossVendor, false);
  assert.equal(same.sameVendorFallback, true);
  assert.equal(same.judge.id, "m2");
});

test("chatroom-commands: boss_dispatch picks 1 speaker for simple question and <=2 for complex topic", () => {
  const room = {
    mode: "debate",
    rules: { speakerPolicy: "boss_dispatch" },
    members: [
      { id: "arch", displayName: "架构师", personaId: "persona-architect" },
      { id: "ops", displayName: "运维", personaId: "persona-operator" },
      { id: "cost", displayName: "成本官", personaId: "persona-economist" },
      { id: "ship", displayName: "交付", personaId: "persona-pragmatist" },
    ],
  };

  const simple = selectBossDispatchSpeakers(room, [{ role: "user", content: "今天 Token 成本怎么样" }]);
  assert.equal(simple.length, 1);
  assert.equal(simple[0].id, "cost");
  assert.equal(simple[0]._triggerReason, "群管家精准点名");

  const complex = selectSpeakers(room, [{ role: "user", content: "请评审这个并发架构重构和线上日志风险" }], { isBlindRound1: false });
  assert.equal(complex.length, 2);
  const ids = complex.map((m) => m.id);
  assert.ok(ids.includes("arch"));
});

test("chatroom-store: registers arena preset and tpl-arena / tpl-boss-hub templates", () => {
  assert.ok(MODE_PRESETS.arena);
  assert.equal(MODE_PRESETS.arena.rules.blindRound1, true);
  assert.equal(MODE_PRESETS.arena.rules.speakerPolicy, "boss_dispatch");
  assert.ok(ROOM_TEMPLATES.some((t) => t.id === "tpl-arena"));
  assert.ok(ROOM_TEMPLATES.some((t) => t.id === "tpl-boss-hub"));
});
