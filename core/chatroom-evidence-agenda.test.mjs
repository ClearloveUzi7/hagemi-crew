/**
 * core/chatroom-evidence-agenda.test.mjs
 * node --test core/chatroom-evidence-agenda.test.mjs
 * Covers all 5 regression cases for Phase 1–4 upgrades.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

import { ChatroomStore } from "./chatroom-store.mjs";
import { ChatroomEngine, isBlockedContextFile, sanitizeContextText } from "./chatroom-engine.mjs";
import { collectGitDiffEvidence, collectStackTraceEvidence } from "./chatroom-evidence.mjs";
import { getActiveAgendaPhase, nextAgendaStep, parseDecisionCard } from "./chatroom-agenda.mjs";

test("1. _invokeMember gives each attempt an independent timeout signal (fallback succeeds after primary timeout)", async () => {
  const engine = new ChatroomEngine({ store: { getRoom: () => null }, orchStore: {} });
  const calls = [];
  engine._callProvider = async (_room, _member, attempt, _msgs, signal) => {
    calls.push({ model: attempt.model, initiallyAborted: signal.aborted });
    if (attempt.model === "primary-hang") {
      await new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason || new Error("timeout")), { once: true });
      });
    }
    await new Promise((r) => setTimeout(r, 30));
    return { content: "fallback ok" };
  };
  const room = { id: "r-indep", rules: { memberTimeoutMs: 1000 } };
  const member = {
    id: "m1",
    modelBinding: { providerId: "p1", model: "primary-hang", fallbackProviderId: "p2", fallbackModel: "fb-fast" },
  };
  const roomCtrl = new AbortController();
  const res = await engine._invokeMember(room, member, [], roomCtrl);
  assert.equal(res.content, "fallback ok");
  assert.equal(res._model, "fb-fast");
  assert.equal(calls.length, 2);
  assert.equal(calls[1].initiallyAborted, false, "fallback must receive a fresh un-aborted signal");
  assert.equal(roomCtrl.signal.aborted, false);
});

test("2. _invokeMember cools down a channel after 2 consecutive failures and prioritizes healthy fallback", async () => {
  const engine = new ChatroomEngine({ store: { getRoom: () => null }, orchStore: {} });
  const seen = [];
  engine._callProvider = async (_room, _member, attempt) => {
    seen.push(attempt.model);
    if (attempt.model === "flaky") throw new Error("upstream 500");
    return { content: "healthy ok" };
  };
  const room = { id: "r-cool", rules: { memberTimeoutMs: 2000 } };
  const member = {
    id: "m1",
    modelBinding: { providerId: "p1", model: "flaky", fallbackProviderId: "p2", fallbackModel: "steady" },
  };
  // 2 failures trigger cooldown on p1::flaky
  await engine._invokeMember(room, member, [], new AbortController());
  await engine._invokeMember(room, member, [], new AbortController());
  assert.equal(engine._isModelCoolingDown("p1", "flaky"), true);

  // 3rd call should try healthy fallback FIRST without hitting flaky
  seen.length = 0;
  const res = await engine._invokeMember(room, member, [], new AbortController());
  assert.equal(res._model, "steady");
  assert.deepEqual(seen, ["steady"]);
});

test("3. evidence collectors strip sensitive git diff blocks and reject stack path traversal", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cr-ev-"));
  try {
    execFileSync("git", ["init"], { cwd: tmp, stdio: "ignore" });
    execFileSync("git", ["config", "user.email", "t@example.com"], { cwd: tmp, stdio: "ignore" });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: tmp, stdio: "ignore" });
    fs.writeFileSync(path.join(tmp, "app.js"), "line1\nline2\nline3\n", "utf8");
    fs.writeFileSync(path.join(tmp, ".env"), "SECRET_KEY=abc\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: tmp, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "init"], { cwd: tmp, stdio: "ignore" });

    fs.writeFileSync(path.join(tmp, "app.js"), "line1\nline2-changed\nline3\n", "utf8");
    fs.writeFileSync(path.join(tmp, ".env"), "SECRET_KEY=supersecret\n", "utf8");
    const diff = collectGitDiffEvidence(tmp, {
      mode: "unstaged",
      isBlockedFile: isBlockedContextFile,
      sanitize: sanitizeContextText,
    });
    assert.equal(diff.ok, true);
    assert.match(diff.block, /line2-changed/);
    assert.doesNotMatch(diff.block, /supersecret/);
    assert.doesNotMatch(diff.block, /\.env/);

    const stack = collectStackTraceEvidence(
      "Error at ../../etc/passwd:1\nError at app.js:2:1",
      tmp,
      { radius: 1, isBlockedFile: isBlockedContextFile, sanitize: sanitizeContextText }
    );
    assert.equal(stack.ok, true);
    assert.equal(stack.count, 1);
    assert.match(stack.block, /app\.js:2/);
    assert.match(stack.block, />>\s+2 \| line2-changed/);
    assert.doesNotMatch(stack.block, /passwd/);
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
});

test("4. structured agenda advances 0 -> 1 -> 2 and parseDecisionCard extracts ADR", () => {
  const room0 = { mode: "debate", rules: { structuredAgenda: true }, state: { agendaStep: 0 } };
  assert.equal(getActiveAgendaPhase(room0).id, "blind_stance");
  const s1 = nextAgendaStep(room0);
  assert.equal(s1, 1);
  const room1 = { ...room0, state: { agendaStep: s1 } };
  assert.equal(getActiveAgendaPhase(room1).id, "redteam_cross");
  const s2 = nextAgendaStep(room1);
  assert.equal(s2, 2);
  const room2 = { ...room0, state: { agendaStep: s2 } };
  assert.equal(getActiveAgendaPhase(room2).id, "converge_vote");
  assert.equal(nextAgendaStep(room2), 2);

  const card = parseDecisionCard('```json\n{"tldr":"用独立超时","consensus":["修A"],"openDisputes":[],"actionItems":["跑单测"],"adrNote":"每次 attempt 建独立 AbortController"}\n```');
  assert.equal(card.tldr, "用独立超时");
  assert.equal(card.adrNote, "每次 attempt 建独立 AbortController");
  assert.equal(parseDecisionCard("not json"), null);
});

test("5. hostFeedback skip collapses message and boost prefixes message in _buildChatMessages", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cr-fb-"));
  try {
    const store = new ChatroomStore({ dataDir: tmp });
    const room = store.createRoom({ title: "fb test", mode: "debate" });
    const mSkip = store.appendMessage(room.id, { role: "assistant", memberId: "m1", memberName: "架构师", content: "跑偏长文内容", status: "ok", visibility: "public" });
    const mBoost = store.appendMessage(room.id, { role: "assistant", memberId: "m2", memberName: "运维", content: "关键风险点", status: "ok", visibility: "public" });
    store.updateMessage(room.id, mSkip.id, (m) => ({ ...m, hostFeedback: "skip" }));
    store.updateMessage(room.id, mBoost.id, (m) => ({ ...m, hostFeedback: "boost" }));

    const engine = new ChatroomEngine({ store, orchStore: {} });
    const msgs = engine._buildChatMessages(room, store.listMessages(room.id), { id: "m3", displayName: "怀疑者" }, { blind: false, contextText: "" });
    const joined = msgs.map((x) => x.content).join("\n");
    assert.match(joined, /群主已标记此条跑偏并折叠/);
    assert.doesNotMatch(joined, /跑偏长文内容/);
    assert.match(joined, /\[★群主重点深挖\] \[运维\]：关键风险点/);
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
});

test("6. audit regressions: _parseSummary maps openDisputes, chatroom.js uses renderMessagesOnly, intimate blocks verify-round", () => {
  const engine = new ChatroomEngine({ store: { getRoom: () => null }, orchStore: {} });
  const parsed = engine._parseSummary(
    JSON.stringify({
      tldr: "采用方案A",
      consensus: ["一致"],
      openDisputes: [{ topic: "超时", pro: "45s", con: "90s", verifyAction: "压测" }],
      actionItems: ["跑测试"],
    }),
    []
  );
  assert.equal(parsed.disagreements.length, 1);
  assert.match(parsed.disagreements[0], /超时/);
  assert.match(parsed.disagreements[0], /压测/);

  const engineSrc = fs.readFileSync(path.resolve("core/chatroom-engine.mjs"), "utf8");
  assert.match(engineSrc, /results\.length > 0 && !detectMissingFacts\(roundMessages\)\.shouldPause/);
  assert.match(engineSrc, /const visibleSummaryRaw = splitThinkBlocks\(res\.content\)\.content;/);

  const routeSrc = fs.readFileSync(path.resolve("core/routes/chatroom.mjs"), "utf8");
  assert.match(routeSrc, /intimate room blocks git diff verify/);

  const uiSrc = fs.readFileSync(path.resolve("assets/chatroom.js"), "utf8");
  assert.doesNotMatch(uiSrc, /\brenderMessages\(\)/);
  assert.match(uiSrc, /renderMessagesOnly\(false\)/);
  assert.match(uiSrc, /setRoomGitDiffMode/);
  assert.match(uiSrc, /triggerVerifyRound/);
  assert.match(uiSrc, /cr-rule-agenda/);
  assert.match(uiSrc, /cr-dispute-table/);
  assert.match(uiSrc, /cr-msg-skipped/);
});
