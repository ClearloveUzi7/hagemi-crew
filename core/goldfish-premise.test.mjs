import test from "node:test";
import assert from "node:assert/strict";
import { shouldTriggerPremiseChallenge, buildPremiseChallengePrompt } from "../vendor/external-orchestrator/lib/executor.mjs";
import { ChatroomEngine } from "./chatroom-engine.mjs";

test("2-Strike Premise Challenge triggers only on consecutiveAllErrorSteps >= 2 when not yet challenged", () => {
  assert.equal(shouldTriggerPremiseChallenge(0, false), false);
  assert.equal(shouldTriggerPremiseChallenge(1, false), false);
  assert.equal(shouldTriggerPremiseChallenge(2, false), true);
  assert.equal(shouldTriggerPremiseChallenge(2, true), false);

  const prompt = buildPremiseChallengePrompt("edit_file: target not found");
  assert.match(prompt, /2-Strike Premise Challenge/);
  assert.match(prompt, /edit_file: target not found/);
});

test("ChatroomEngine._buildChatMessages with goldfish:true strips prior chatroom history", () => {
  const engine = new ChatroomEngine({ store: { getRoom: () => null }, orchStore: {} });
  const room = { id: "r1", title: "Review", mode: "warroom", members: [], rules: {} };
  const member = { id: "m1", name: "Devil", personaId: "devil-advocate" };
  const messages = [
    { id: "1", role: "user", content: "old discussion rationale" },
    { id: "2", role: "assistant", memberId: "m2", memberName: "Arch", content: "we all agreed this is fine" },
    { id: "3", role: "user", content: "current objective diff + test output" },
  ];

  const normal = engine._buildChatMessages(room, messages, member, { blind: false, contextText: "", goldfish: false });
  assert.equal(normal.length, 4); // system + 3 messages

  const goldfish = engine._buildChatMessages(room, messages, member, { blind: false, contextText: "", goldfish: true });
  assert.equal(goldfish.length, 2); // system + ONLY latest user message
  assert.match(goldfish[0].content, /金鱼盲审模式/);
  assert.match(goldfish[1].content, /current objective diff/);
  assert.doesNotMatch(JSON.stringify(goldfish), /old discussion rationale/);
});
