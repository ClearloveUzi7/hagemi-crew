import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { mkTmp, rmTmp } from "./helpers.mjs";
import { verifyCitations, extractCitations, checkContradiction } from "../lib/citation-verify.mjs";
import { buildAdversarialPrompt, verifyRunReport } from "../lib/adversarial-review.mjs";

test("verifyCitations: 真实引用 PASS（含 :line / #L 区间两种形态）", () => {
  const dir = mkTmp();
  try {
    fs.mkdirSync(path.join(dir, "core"), { recursive: true });
    fs.writeFileSync(path.join(dir, "core", "spa-proxy.mjs"), "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n");
    fs.writeFileSync(path.join(dir, "router.mjs"), "1\n2\n3\n");

    const res = verifyCitations("改动见 core/spa-proxy.mjs:2 及 router.mjs#L1-L3，全部通过。", dir);
    assert.equal(res.ok, true);
    assert.equal(res.totalChecked, 2);
    assert.equal(res.validCount, 2);
    assert.deepEqual(res.invalidCitations, []);
  } finally {
    rmTmp(dir);
  }
});

test("verifyCitations: 越界行号与不存在文件被拦截", () => {
  const dir = mkTmp();
  try {
    fs.writeFileSync(path.join(dir, "small.mjs"), "x\ny\nz\n");
    const res = verifyCitations("small.mjs:99 越界；ghost/nope.mjs:1 不存在。", dir);
    assert.equal(res.ok, false);
    assert.equal(res.totalChecked, 2);
    assert.equal(res.validCount, 0);
    const reasons = res.invalidCitations.map((i) => i.reason).sort();
    assert.deepEqual(reasons, ["file_not_found", "line_out_of_range"]);
    const oor = res.invalidCitations.find((i) => i.reason === "line_out_of_range");
    assert.equal(oor.totalLines, 3);
  } finally {
    rmTmp(dir);
  }
});

test("verifyCitations: 路径穿越与绝对路径被拦截", () => {
  const dir = mkTmp();
  try {
    fs.writeFileSync(path.join(dir, "ok.mjs"), "1\n2\n");
    const res = verifyCitations("ok.mjs:1 好；../../etc/passwd.md:1 穿越；C:\\Windows\\System32\\x.mjs:1 绝对。", dir);
    assert.equal(res.ok, false);
    const reasons = res.invalidCitations.map((i) => i.reason).sort();
    assert.deepEqual(reasons, ["absolute_path_not_allowed", "path_traversal"]);
  } finally {
    rmTmp(dir);
  }
});

test("verifyCitations: FAIL 与「全部通过」同现 → 矛盾告警", () => {
  const dir = mkTmp();
  try {
    fs.writeFileSync(path.join(dir, "a.mjs"), "1\n2\n");
    const res = verifyCitations("a.mjs:1：测试 FAIL（未通过），但结论：全部通过。", dir);
    assert.equal(res.ok, true); // 引用本身真实
    assert.equal(res.warnings.some((w) => w.includes("自相矛盾")), true);
  } finally {
    rmTmp(dir);
  }
});

test("extractCitations: 支持文件:行号、:行:列、#L、#L-L 形态并去重", () => {
  const cites = extractCitations("x core/a.mjs:10, core/a.mjs:10, core/a.mjs:1:2, core/a.mjs#L5-L9");
  assert.equal(cites.length, 3);
  assert.deepEqual(cites.map((c) => [c.file, c.start, c.end]), [
    ["core/a.mjs", 10, 10],
    ["core/a.mjs", 1, 2],
    ["core/a.mjs", 5, 9]
  ]);
});

test("checkContradiction / 无引用提示", () => {
  assert.equal(checkContradiction("FAIL 但全部通过").length, 1);
  assert.equal(checkContradiction("全部通过").length, 0);
  const dir = mkTmp();
  try {
    const res = verifyCitations("只是普通文本。", dir);
    assert.equal(res.totalChecked, 0);
    assert.equal(res.warnings.some((w) => w.includes("未检出")), true);
  } finally {
    rmTmp(dir);
  }
});

test("buildAdversarialPrompt: 生成标准化挑刺剧本，含三段输入与引用纪律", () => {
  const p = buildAdversarialPrompt({ targetTask: "T1", diffSummary: "D1", workerOutput: "W1" });
  assert.ok(p.includes("[对抗性核验剧本"));
  assert.ok(p.includes("目标任务\nT1"));
  assert.ok(p.includes("变更摘要（diff）\nD1"));
  assert.ok(p.includes("执行手汇报（worker output）\nW1"));
  assert.ok(p.includes("幻觉引用"));
  assert.ok(p.includes("文件:行号"));
  assert.ok(p.includes("【打回】"));
});

test("verifyRunReport: 幻觉引用 + 矛盾结论 → 打回；干净汇报 → 通过", () => {
  const dir = mkTmp();
  try {
    fs.writeFileSync(path.join(dir, "real.mjs"), "1\n2\n3\n");

    const badRun = {
      runId: "r1",
      status: "completed",
      summary: "见 ghost/fake.mjs:120 改动，FAIL 但全部通过。"
    };
    const bad = verifyRunReport(badRun, dir);
    assert.equal(bad.ok, false);
    assert.equal(bad.verdict.startsWith("【打回】"), true);
    assert.ok(bad.findings.some((f) => f.kind === "hallucinated_citation"));
    assert.ok(bad.findings.some((f) => f.kind === "contradictory_verdict"));

    const goodRun = {
      runId: "r2",
      status: "completed",
      summary: "改动 real.mjs:1 至 real.mjs:3，测试全部通过。",
      verifyResult: { ok: true, command: "node --check real.mjs", stdout: "", stderr: "" }
    };
    const good = verifyRunReport(goodRun, dir);
    assert.equal(good.ok, true);
    assert.equal(good.citationCheck.totalChecked, 2);
    assert.equal(good.citationCheck.validCount, 2);
  } finally {
    rmTmp(dir);
  }
});
