/**
 * adversarial-review.mjs — 对抗性核验剧本（零 Token 纯本地复核）
 *
 * 1. buildAdversarialPrompt({ targetTask, diffSummary, workerOutput })
 *    生成标准化「挑刺对抗」剧本：逼迫审阅方先假设交付是错的，
 *    逐项攻击边界条件 / 幂等性 / 并发 / 错误传播 / 凭据泄漏 / 幻觉引用。
 *
 * 2. verifyRunReport(run, cwd)
 *    结合 citation-verify 对 run 的汇报文本（summary / verifyResult / trace）做
 *    纯本地引用真实性复核，输出机械可复核的 adversarial 核验结论。
 */
import path from "node:path";
import { verifyCitations, extractCitations, checkContradiction } from "./citation-verify.mjs";

/**
 * 标准化挑刺对抗剧本。
 * @param {{ targetTask?: string, diffSummary?: string, workerOutput?: string }} params
 * @returns {string} 可直接作为 system / user 指令注入的对抗审阅提示词
 */
export function buildAdversarialPrompt({ targetTask = "", diffSummary = "", workerOutput = "" } = {}) {
  const task = String(targetTask || "（未提供）").trim();
  const diff = String(diffSummary || "（未提供）").trim();
  const output = String(workerOutput || "（未提供）").trim();
  return [
    "[对抗性核验剧本 · Adversarial Review Script]",
    "你的唯一职责是挑刺：先假设这份交付是错的，再设法证明它错。证明不了才算合格。",
    "",
    "## 待核验对象",
    `### 目标任务\n${task}`,
    `### 变更摘要（diff）\n${diff}`,
    `### 执行手汇报（worker output）\n${output}`,
    "",
    "## 强制核验清单（逐项作答，不得跳过）",
    "1. **幻觉引用**：汇报中每个 `文件:行号` 引用（如 `core/spa-proxy.mjs:120`、`#L10-L20`）必须真实存在；"
    + "打开文件核对行号是否 <= 总行数。任何一条编造即整单打回。",
    "2. **结论一致性**：是否同时出现「FAIL/未通过」与「全部通过」？出现即视为自相矛盾，打回。",
    "3. **边界与异常**：空输入 / 零行 / 巨大文件 / 路径含中文与空格 / 并发调用，是否都安全？",
    "4. **错误传播**：一处失败是否会让整个流程静默吞错？错误信息是否足以定位？",
    "5. **副作用与幂等**：重复执行是否产生重复写入 / 脏状态？回滚路径是否真实可用？",
    "6. **安全边界**：是否有路径穿越、命令注入、凭据泄漏（token / key 出现在输出中）？",
    "7. **最小实现**：有没有过度设计或明显未跑通就声称完成的死代码？",
    "",
    "## 输出格式（严格）",
    "- 每项给 `PASS` / `FAIL` + 一行证据（含 `文件:行号` 真实引用）。",
    "- 任一 `FAIL` → 顶部大字标注 `【打回】`；全部 `PASS` 才可标注 `【验收通过】`。",
    "- 严禁无证据的「看起来没问题」式放行。"
  ].join("\n");
}

/**
 * 对一条 run（worker_execute / worker_generate 结果对象）做零 Token 机械复核。
 * 会从 run 中取 summary / text / verifyResult / trace 等文本拼成待检文本。
 * @param {object} run 后台派单完成记录（background-runs projectCompletedResult / 直接结果对象）
 * @param {string} cwd 工作目录（引用相对该目录解析）
 */
export function verifyRunReport(run, cwd) {
  const r = run && typeof run === "object" ? run : {};
  const workDir = cwd ? path.resolve(String(cwd)) : process.cwd();

  const textParts = [
    String(r.summary || ""),
    String(r.text || ""),
    typeof r.verifyResult === "object" && r.verifyResult
      ? `${r.verifyResult.ok ? "" : "FAIL "}${String(r.verifyResult.command || "")} ${String(r.verifyResult.stdout || "")} ${String(r.verifyResult.stderr || "")}`
      : "",
    Array.isArray(r.trace)
      ? r.trace.map((t) => `${t.thoughtPreview || ""} ${(t.tools || []).map((x) => `${x.tool || ""} ${x.detail || ""}`).join(" ")}`).join("\n")
      : ""
  ];
  const text = textParts.filter(Boolean).join("\n");

  const citation = verifyCitations(text, workDir);
  const contradictions = checkContradiction(text);
  const citations = extractCitations(text);

  const findings = [];
  for (const bad of citation.invalidCitations) {
    findings.push({
      severity: "high",
      kind: "hallucinated_citation",
      message: `引用不真实：${bad.raw}（原因：${bad.reason}${bad.totalLines !== undefined ? `，文件总行数 ${bad.totalLines}` : ""}）`
    });
  }
  for (const w of contradictions) {
    findings.push({ severity: "high", kind: "contradictory_verdict", message: w });
  }
  if (r.status && String(r.status) !== "completed") {
    findings.push({ severity: "info", kind: "run_status", message: `run 终态为 ${r.status}，非 completed，验收前先确认原因。` });
  }
  if (citations.length === 0 && text.trim().length > 0) {
    findings.push({
      severity: "medium",
      kind: "no_citations",
      message: "汇报文本未附任何 `文件:行号` 引用；按对抗剧本第 1 条应要求执行手补真实证据后再验收。"
    });
  }

  const high = findings.filter((f) => f.severity === "high").length;
  return {
    ok: high === 0,
    runId: String(r.runId || "") || undefined,
    runStatus: r.status || "",
    citationCheck: {
      ok: citation.ok,
      totalChecked: citation.totalChecked,
      validCount: citation.validCount,
      invalidCitations: citation.invalidCitations,
      warnings: citation.warnings
    },
    contradictions,
    findings,
    verdict: high === 0 ? "验收通过（机械复核未发现幻觉引用或矛盾结论）" : "【打回】存在幻觉引用或自相矛盾结论"
  };
}

export function buildCrossFixPrompt({ finding = {}, fixerRole = "cross-fixer" } = {}) {
  const f = finding && typeof finding === "object" ? finding : {};
  return [
    "[交叉修复剧本 · Cross-Fix Duel]",
    `你是修复手（${fixerRole}），负责修复由「${f.finder || "另一路审计员"}」发现的缺陷，严禁由原发现者自修自审。`,
    "",
    `## 待修复缺陷 ${f.id || ""}`,
    `- **位置**：\`${f.file || "unknown"}:${f.line || 0}\`（严重度：${f.severity || "medium"}）`,
    `- **标题**：${f.title || "（未提供）"}`,
    `- **详情**：${f.description || "（未提供）"}`,
    `- **原发现证据**：${f.evidence || "（未提供）"}`,
    "",
    "## 修复与交付要求",
    "1. 修复前先读取目标文件上下文，确认根因与影响面（含同类镜像副本），不得只做表面掩盖。",
    "2. 修改后必须运行可复现的自检命令（`node --check` / `node --test` / Playwright 等），并记录真实命令与退出码。",
    "3. 汇报必须包含真实 `文件:行号` 引用与实测输出，完成后交由原发现者发起互验。"
  ].join("\n");
}

export function buildChallengerVerifyPrompt({ finding = {}, fixSummary = "", verifyCmd = "", verifyOutput = "" } = {}) {
  const f = finding && typeof finding === "object" ? finding : {};
  return [
    "[原发现者互验剧本 · Challenger Verify]",
    `你是该缺陷的原发现者（${f.finder || "finder"}），现在由「${f.fixer || "修复手"}」提交修复，你负责挑刺终验。`,
    "",
    `## 原始缺陷 ${f.id || ""}`,
    `- **位置**：\`${f.file || "unknown"}:${f.line || 0}\``,
    `- **问题**：${f.title || ""} — ${f.description || ""}`,
    "",
    "## 修复方提交说明",
    `- **修复摘要**：${fixSummary || f.fixSummary || "（未提供）"}`,
    `- **自检命令**：\`${verifyCmd || f.verifyCmd || "（未提供）"}\``,
    `- **自检输出**：${verifyOutput || "（未提供）"}`,
    "",
    "## 互验裁决标准",
    "- 若根因未除、引入新回归、缺少真实 `文件:行号` 证据或测试未实跑 → 给出 `REJECT_WITH_HISS`（打回重修）。",
    "- 若根因已消除、边界安全且实测命令通过 → 给出 `PASS` 或 `PERFECT`。"
  ].join("\n");
}

export default { buildAdversarialPrompt, verifyRunReport, buildCrossFixPrompt, buildChallengerVerifyPrompt };
