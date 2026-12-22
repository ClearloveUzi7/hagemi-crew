import test from "node:test";
import assert from "node:assert/strict";

import {
  RUN_CARD_URI,
  buildInlineRunCardHtml,
  shortRunId,
  formatDependencyLine,
  formatEvidenceLine
} from "../lib/progress-ui.mjs";
import {
  OrchestratorStore,
  extractTaskTitle,
  deriveDispatchSource
} from "../lib/store.mjs";
import { mkTmp, rmTmp } from "./helpers.mjs";

function extractScript(html) {
  const m = String(html).match(/<script>\s*([\s\S]*?)\s*<\/script>/);
  assert.ok(m, "inline run card should contain a <script> block");
  return m[1];
}

test("run card HTML embeds blocked status, subline styles, detail refresh and escaping (no logPath)", () => {
  const html = buildInlineRunCardHtml({
    runs: [{ runId: "run_demo", taskPreview: "</script><img src=x onerror=alert(1)>" }]
  });

  assert.equal(RUN_CARD_URI, "ui://external-orchestrator/run-card.html");
  assert.match(html, /st === "blocked"[^\n]*等待依赖/, "statusMeta should map blocked to 等待依赖");
  assert.match(html, /\.subline\.warn\s*\{/, "card CSS should define warn subline style");
  assert.match(html, /callApi\("detail",\s*\{\s*runId:\s*run\.runId\s*\}\)/, "refresh should fetch full detail for the selected run");
  assert.match(html, /esc\(depLine\.text\)/, "dependency line must be rendered via esc()");
  assert.match(html, /esc\(evLine\.text\)/, "evidence line must be rendered via esc()");
  assert.match(html, /\$\{depHtml\}/, "renderRun should inject dependency row only when present");
  assert.match(html, /\$\{evHtml\}/, "renderRun should inject evidence row only when present");
  assert.equal(html.includes("logPath"), false, "card must not render or reference logPath");
  assert.equal(html.includes("</script><img"), false, "snapshot content must be JSON-escaped");
  assert.doesNotThrow(() => new Function(extractScript(html)), "embedded card script should parse");
});

test("shortRunId and formatDependencyLine render short ids and warn when blockedBy is non-empty", () => {
  assert.equal(shortRunId(""), "");
  assert.equal(shortRunId("run_12345"), "run_12345");
  assert.equal(shortRunId("run_1770000000000_abcdef123456"), "run_1770…123456");

  assert.deepEqual(formatDependencyLine({}), { text: "", warn: false });
  assert.deepEqual(formatDependencyLine({ dependsOn: [], blockedBy: [] }), { text: "", warn: false });

  assert.deepEqual(
    formatDependencyLine({ dependsOn: ["run_aaa", "run_bbb"], blockedBy: [] }),
    { text: "前置：run_aaa, run_bbb", warn: false }
  );

  assert.deepEqual(
    formatDependencyLine({ dependsOn: ["run_aaa"], blockedBy: ["run_xxx_long_id_0123456789"] }),
    { text: "前置：run_xxx_…456789", warn: true }
  );

  const many = Array.from({ length: 10 }, (_, i) => "run_" + String(i + 1).padStart(2, "0"));
  const line = formatDependencyLine({ dependsOn: many });
  assert.equal(line.warn, false);
  assert.match(line.text, /^前置：run_01, run_02, run_03, run_04, run_05, run_06, run_07, run_08 …\(\+2\)$/);
  assert.equal(line.text.includes("run_09"), false, "only the first 8 dependency ids are listed");
});

test("formatEvidenceLine summarizes failure/success with exit, command truncation and sha short id", () => {
  const failed = formatEvidenceLine({
    evidenceSummary: { total: 2, passed: 1, failed: 1, ok: false },
    evidence: [
      { ok: true, exitCode: 0, command: "node check-ok.mjs", outputSha256: "11111111aaaa", logPath: "C:/secret/ok.log" },
      {
        ok: false,
        exitCode: 1,
        command: "node scripts/run-tests.mjs --filter progress",
        outputSha256: "abcdef1234567890",
        logPath: "C:/secret/evidence-fail.log"
      }
    ]
  });
  assert.deepEqual(failed, {
    text: "证据 1/2 ✗ · exit=1 · node scripts/run-tests.mjs --filter progress · sha abcdef12",
    warn: true
  });
  assert.equal(failed.text.includes("/secret"), false, "evidence line must never leak logPath");

  const longCommand = "npm run verify:release -- --with-a-very-long-extra-flag-name-that-overflows";
  const passed = formatEvidenceLine({
    evidenceSummary: { total: 2, passed: 2, failed: 0, ok: true },
    evidence: [
      { ok: true, exitCode: 0, command: "node ok.mjs", outputSha256: "00000000" },
      { ok: true, exitCode: 0, command: longCommand, outputSha256: "12345678deadbeef" }
    ]
  });
  assert.equal(passed.warn, false);
  assert.ok(passed.text.startsWith("证据 2/2 ✓ · exit=0 · " + longCommand.slice(0, 48) + "… · sha 12345678"), passed.text);

  const withoutSummary = formatEvidenceLine({
    evidence: [{ ok: true, exitCode: 0, command: "node ok.mjs", outputSha256: "ffffffff" }]
  });
  assert.equal(withoutSummary.warn, false);
  assert.match(withoutSummary.text, /^证据 1\/1 ✓ · exit=0 · node ok\.mjs · sha ffffffff$/);

  const listOnlyFail = formatEvidenceLine({ evidenceCount: 3, evidenceOk: false });
  assert.deepEqual(listOnlyFail, { text: "证据 0/3 ✗", warn: true });

  const listOnlyOk = formatEvidenceLine({ evidenceCount: 2, evidenceOk: true });
  assert.deepEqual(listOnlyOk, { text: "证据 2/2 ✓", warn: false });

  assert.deepEqual(formatEvidenceLine({}), { text: "", warn: false });
});

test("formatDependencyLine falls back to list-mode counts when arrays are omitted", () => {
  assert.deepEqual(formatDependencyLine({ dependsOnCount: 3 }), { text: "前置：3 项", warn: false });
  assert.deepEqual(formatDependencyLine({ blockedByCount: 2, dependsOnCount: 3 }), { text: "前置：2 项", warn: true });
});

test("inline card script keeps polling background run until terminal and ignores stale out-of-order refresh", async () => {
  const html = buildInlineRunCardHtml({ runs: [] });
  const script = extractScript(html);

  const appEl = { innerHTML: "" };
  const listeners = new Map();
  const intervals = [];
  let rpcSeq = 0;
  let listHandler = async () => ({ runs: [] });
  let detailHandler = async () => ({ run: null });

  const windowObj = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    parent: {
      postMessage(msg) {
        if (msg.method === "ui/initialize") {
          queueMicrotask(() => dispatchMsg({ jsonrpc: "2.0", id: msg.id, result: {} }));
        } else if (msg.method === "tools/call") {
          const { action, payload } = msg.params.arguments;
          const p = action === "list" ? listHandler(payload, ++rpcSeq) : detailHandler(payload, ++rpcSeq);
          p.then((sc) => dispatchMsg({ jsonrpc: "2.0", id: msg.id, result: { structuredContent: sc } }));
        }
      }
    }
  };
  function dispatchMsg(data) {
    for (const fn of listeners.get("message") || []) fn({ data });
  }

  let runningState = "running";
  let detailCalls = 0;
  let resolveSlowDetail;
  const slowDetailPromise = new Promise((r) => { resolveSlowDetail = r; });
  let firstDetail = true;

  listHandler = async () => ({
    runs: [{ runId: "run_bg_1", status: runningState, step: runningState === "completed" ? 2 : 1, maxSteps: 5 }]
  });
  detailHandler = async () => {
    detailCalls += 1;
    if (firstDetail) {
      firstDetail = false;
      return slowDetailPromise;
    }
    return {
      run: {
        runId: "run_bg_1",
        status: runningState,
        step: runningState === "completed" ? 2 : 1,
        maxSteps: 5,
        summary: runningState === "completed" ? "FINAL_SUMMARY" : "RUNNING_SUMMARY"
      }
    };
  };

  const fn = new Function(
    "window",
    "document",
    "setInterval",
    "clearInterval",
    "setTimeout",
    "clearTimeout",
    script
  );
  fn(
    windowObj,
    { getElementById: () => appEl },
    (cb) => {
      const handle = { cb, cleared: false };
      intervals.push(handle);
      return handle;
    },
    (handle) => {
      if (handle) handle.cleared = true;
    },
    setTimeout,
    clearTimeout
  );

  // 等待 ui/initialize 发起的第一次慢 detail 处于挂起态
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(detailCalls, 1);

  // 后台派发返回 tool-result (running)，触发第二次快速 refresh
  dispatchMsg({
    jsonrpc: "2.0",
    method: "ui/notifications/tool-result",
    params: { structuredContent: { runId: "run_bg_1", status: "running" } }
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(appEl.innerHTML.includes("RUNNING_SUMMARY"));
  assert.equal(intervals[0].cleared, false, "background running task must keep polling after tool-result");

  // 随后任务进入终态，定时器再次轮询应刷新终态并停止轮询
  runningState = "completed";
  intervals[0].cb();
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(appEl.innerHTML.includes("FINAL_SUMMARY"));
  assert.equal(intervals[0].cleared, true, "polling should stop once terminal status is reached");

  // 最后让最早挂起的慢 detail 返回，不得覆盖已渲染的 FINAL_SUMMARY
  resolveSlowDetail({
    run: { runId: "run_bg_1", status: "running", step: 1, maxSteps: 5, summary: "STALE_SUMMARY" }
  });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(appEl.innerHTML.includes("STALE_SUMMARY"), false, "stale out-of-order RPC must not overwrite newer UI");
  assert.ok(appEl.innerHTML.includes("FINAL_SUMMARY"));
});

test("extractTaskTitle and deriveDispatchSource handle normal, resume, dependency, blocked and explicit labels", () => {
  assert.equal(extractTaskTitle("  \n 第一行标题\n第二行详细说明"), "第一行标题");
  const longLine = "长任务".repeat(40);
  const t = extractTaskTitle(longLine);
  assert.ok(t.endsWith("…") && t.length <= 61);

  assert.equal(deriveDispatchSource({}).label, "主会话（未识别调用者）");
  assert.equal(deriveDispatchSource({ resumeRunId: "run_1234567890" }).label, "续聊自 run_1234");
  assert.equal(deriveDispatchSource({ blockedBy: ["run_a", "run_b"] }).label, "等待 2 项前置依赖");
  assert.equal(deriveDispatchSource({ dependsOn: ["run_a"] }).label, "主会话（含 1 项依赖）");
  assert.deepEqual(
    deriveDispatchSource({ dispatchSource: { kind: "custom", label: "自定义调用者" } }),
    { kind: "custom", label: "自定义调用者" }
  );
});

test("store getProgressRunDetail gates reasoningContent behind includeReasoning and keeps listProgressRuns lightweight", () => {
  const dir = mkTmp("eo-progress-ui-");
  try {
    const store = new OrchestratorStore(dir);
    const created = store.createRun({
      kind: "execute",
      task: "第一行任务标题\n这是第二行完整任务正文，不应该完整出现在列表摘要里。",
      model: "deepseek-chat",
      providerId: "deepseek",
      dependsOn: ["run_dep_1"]
    });
    const longReasoning = "思考过程内容-".repeat(200);
    store.updateRun(created.id, {
      status: "completed",
      summary: "已完成",
      reasoningContent: longReasoning,
      modifiedFiles: ["a.mjs"],
      createdFiles: ["b.mjs"]
    });

    const listItem = store.listProgressRuns(10).find((r) => r.runId === created.id);
    assert.ok(listItem);
    assert.equal("reasoningContent" in listItem, false, "listProgressRuns must not expose reasoningContent");
    assert.equal("task" in listItem, false, "listProgressRuns must not expose full task");

    const defDetail = store.getProgressRunDetail(created.id);
    assert.equal(defDetail.taskTitle, "第一行任务标题");
    assert.ok(defDetail.task.includes("这是第二行完整任务正文"));
    assert.equal(defDetail.dispatchSource.label, "主会话（含 1 项依赖）");
    assert.equal(defDetail.hasReasoning, true);
    assert.equal(defDetail.reasoningContent, "");
    assert.equal(defDetail.reasoningTruncated, false);

    const fullDetail = store.getProgressRunDetail(created.id, { includeReasoning: true, reasoningMaxBytes: 512 });
    assert.equal(fullDetail.hasReasoning, true);
    assert.ok(fullDetail.reasoningContent.length > 0);
    assert.equal(fullDetail.reasoningTruncated, true);
    assert.ok(Buffer.byteLength(fullDetail.reasoningContent, "utf8") <= 512);
  } finally {
    rmTmp(dir);
  }
});

test("inline card script renders dispatch source, collapsible task/files, reasoning fallback and lazy fetch", async () => {
  const html = buildInlineRunCardHtml({ runs: [] });
  const script = extractScript(html);

  const detailCalls = [];
  let currentRun = {
    runId: "run_r1",
    status: "completed",
    step: 2,
    maxSteps: 2,
    model: "m1",
    taskTitle: "短标题",
    task: "短标题\n完整任务正文",
    dispatchSource: { kind: "resume", label: "续聊自 run_0000" },
    fallbackUsed: true,
    summary: "最终结论文本",
    hasReasoning: true,
    modifiedFiles: ["src/a.mjs"],
    createdFiles: ["src/b.mjs"],
    stepsLog: []
  };

  const listeners = new Map();
  const appEl = {
    innerHTML: "",
    querySelectorAll() {
      return this._details || [];
    },
    _details: []
  };

  const windowObj = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    parent: {
      postMessage(msg) {
        if (msg.method === "ui/initialize") {
          queueMicrotask(() => dispatchMsg({ jsonrpc: "2.0", id: msg.id, result: {} }));
        } else if (msg.method === "tools/call") {
          const { action, payload } = msg.params.arguments;
          if (action === "list") {
            queueMicrotask(() => dispatchMsg({ jsonrpc: "2.0", id: msg.id, result: { structuredContent: { runs: [currentRun] } } }));
          } else {
            detailCalls.push(payload);
            const resp = payload.includeReasoning
              ? { ...currentRun, reasoningContent: "懒加载的思考内容", reasoningTruncated: false }
              : { ...currentRun, reasoningContent: "" };
            queueMicrotask(() => dispatchMsg({ jsonrpc: "2.0", id: msg.id, result: { structuredContent: { run: resp } } }));
          }
        }
      }
    }
  };
  function dispatchMsg(data) {
    for (const fn of listeners.get("message") || []) fn({ data });
  }

  const detListeners = {};
  const reasoningDet = {
    open: false,
    getAttribute: (k) => (k === "data-role" ? "reasoning-detail" : ""),
    addEventListener: (ev, fn) => { detListeners[ev] = fn; }
  };
  appEl._details = [reasoningDet];

  const fn = new Function("window", "document", "setInterval", "clearInterval", "setTimeout", "clearTimeout", script);
  fn(windowObj, { getElementById: () => appEl }, () => ({ cleared: false }), () => {}, setTimeout, clearTimeout);

  await new Promise((r) => setTimeout(r, 25));
  assert.ok(appEl.innerHTML.includes("派发：续聊自 run_0000"));
  assert.ok(appEl.innerHTML.includes("（已自动回退）"));
  assert.ok(appEl.innerHTML.includes('data-role="task-detail"'));
  assert.ok(appEl.innerHTML.includes("完整任务正文"));
  assert.ok(appEl.innerHTML.includes('data-role="reasoning-detail"'));
  assert.ok(appEl.innerHTML.includes('data-role="files-detail"'));
  assert.ok(appEl.innerHTML.includes("[改] src/a.mjs"));
  assert.equal(detailCalls.some((p) => p.includeReasoning), false, "2s polling must not request reasoningContent");

  // 首次展开思考过程应按需发一次 includeReasoning: true
  reasoningDet.open = true;
  detListeners.toggle();
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(detailCalls.filter((p) => p.includeReasoning).length, 1);
  assert.ok(appEl.innerHTML.includes("懒加载的思考内容"));

  // 验证无 hasReasoning 但有 stepsLog 兜底
  currentRun = {
    ...currentRun,
    runId: "run_r2",
    hasReasoning: false,
    stepsLog: [{ step: 1, action: "read_file", detail: "检查配置" }]
  };
  dispatchMsg({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { structuredContent: { runId: "run_r2", status: "completed" } } });
  await new Promise((r) => setTimeout(r, 25));
  assert.ok(appEl.innerHTML.includes("Step 1 · read_file：检查配置"));

  // 两者都空则不渲染思考块
  currentRun = { ...currentRun, runId: "run_r3", hasReasoning: false, stepsLog: [] };
  dispatchMsg({ jsonrpc: "2.0", method: "ui/notifications/tool-result", params: { structuredContent: { runId: "run_r3", status: "completed" } } });
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(appEl.innerHTML.includes('data-role="reasoning-detail"'), false);
});
