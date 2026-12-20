import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ChatroomEvalStore, evaluateMessage, SLOTS } from "./chatroom-eval.mjs";

test("ChatroomEvalStore: 默认数据目录动态读取 STITUO_DATA_DIR", () => {
  const prev = process.env.STITUO_DATA_DIR;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "chatroom-eval-env-"));
  try {
    process.env.STITUO_DATA_DIR = tmp;
    const s = new ChatroomEvalStore();
    assert.equal(s.dataDir, path.join(tmp, "chatrooms", "eval"));
  } finally {
    if (prev === undefined) delete process.env.STITUO_DATA_DIR;
    else process.env.STITUO_DATA_DIR = prev;
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
});

function tmpEvalDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "chatroom-eval-test-"));
}

test("evaluateMessage: 独立反驳得分显著高于空泛附和", () => {
  const syc = evaluateMessage({ content: "完全同意楼上，说得太对了，很有道理。" }, [{ content: "我们用 Redis 吧" }]);
  const ind = evaluateMessage({
    content: "@系统架构师 但是单机插件引入独立 Redis 进程运维成本太高，风险在于跨平台启动失败。建议：\n1. 先用本地 SQLite\n2. 压测后再看边界条件"
  }, [{ content: "我们用 Redis 吧" }]);

  assert.ok(ind.independence > syc.independence + 25, `独立性应显著更高: ${ind.independence} vs ${syc.independence}`);
  assert.ok(ind.interaction > syc.interaction + 10, `含 @点名 互动分应更高: ${ind.interaction} vs ${syc.interaction}`);
  assert.ok(ind.overall > syc.overall + 15);
});

test("ChatroomEvalStore: 持久化 eval-ledger.jsonl 与 eval-matrix.json 并支持智能排座", () => {
  const dir = tmpEvalDir();
  const evalStore = new ChatroomEvalStore({ dataDir: dir });

  // 模型 A 在 redteam 槽位表现极佳，模型 B 在 redteam 空泛附和
  evalStore.recordMessageEval({
    roomId: "r1",
    slot: "redteam",
    member: { memberId: "m1", modelBinding: { providerId: "magpie", model: "model-a" } },
    message: { id: "msg1", content: "@架构师 但是这个假设有边界反例，高并发下会锁死，成本不可控。" },
    prevMessages: [{ content: "方案A很好" }]
  });
  evalStore.recordMessageEval({
    roomId: "r1",
    slot: "redteam",
    member: { memberId: "m2", modelBinding: { providerId: "magpie", model: "model-b" } },
    message: { id: "msg2", content: "完全同意，很有道理" },
    prevMessages: [{ content: "方案A很好" }]
  });

  // 重新打开目录验证持久化恢复
  const reopened = new ChatroomEvalStore({ dataDir: dir });
  const matrix = reopened.getMatrix();
  assert.equal(matrix.entries.length, 2);
  assert.equal(SLOTS.length, 5);

  const mockOrch = {
    getPublicConfig: () => ({
      providers: [{ id: "magpie", enabled: true, models: ["model-b", "model-a", "model-c"] }]
    })
  };
  const seated = reopened.recommendSeating([
    { memberId: "m1", displayName: "魔鬼代言人", personaId: "persona-devil-advocate" },
    { memberId: "m2", displayName: "系统架构师", personaId: "persona-architect" },
    { memberId: "m3", displayName: "务实交付者", personaId: "persona-pragmatist" }
  ], mockOrch);

  assert.equal(seated[0].slot, "redteam");
  assert.equal(seated[0].modelBinding.model, "model-a", "应根据历史评测矩阵优先给 redteam 分配高分 model-a");
  assert.equal(seated[1].slot, "proposer");
  assert.equal(seated[2].slot, "pragmatist");
  const assignedModels = new Set(seated.map((m) => m.modelBinding.model));
  assert.equal(assignedModels.size, 3, "3 名成员应尽量分配异构模型");

  fs.rmSync(dir, { recursive: true, force: true });
});

test("runModelBenchmark 主动摸底考卷生成冷启动矩阵（含 5 槽区分度与矩阵一致性）", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chatroom-bench-"));
  const evalStore = new ChatroomEvalStore({ dataDir: dir });
  const res = await evalStore.runModelBenchmark({
    providerId: "prov-1",
    model: "model-bench",
    slots: ["redteam", "chair"],
    callLlm: async ({ messages }) => {
      const u = messages[messages.length - 1]?.content || "";
      if (u.includes("[PASS]")) return { content: "[PASS]" };
      if (u.includes("tldr")) return { content: JSON.stringify({ tldr: "结论", consensus: ["c1"], disagreements: ["d1"], actionItems: [] }) };
      return { content: "但是这里有明显的单点风险：1. JSON 并发写入会丢失数据；2. 建议 @提案手 补充并发锁设计。" };
    }
  });
  const redteamRes = res.results.filter((r) => r.slot === "redteam");
  const chairRes = res.results.filter((r) => r.slot === "chair");
  assert.equal(redteamRes.length, 4);
  assert.equal(chairRes.length, 5);
  assert.ok(redteamRes.every((r) => typeof r.score?.overall === "number"));
  const matrixEntry = res.matrix.entries.find((e) => e.model === "model-bench" && e.slot === "redteam");
  assert.ok(matrixEntry && matrixEntry.samples === 4);
  fs.rmSync(dir, { recursive: true, force: true });
});
