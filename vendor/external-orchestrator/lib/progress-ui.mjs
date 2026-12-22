export const RUN_CARD_URI = "ui://external-orchestrator/run-card.html";

function safeJsonForHtml(obj) {
  return JSON.stringify(obj ?? {}).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
}

export function shortRunId(id) {
  const s = String(id ?? "").trim();
  if (!s) return "";
  if (s.length <= 18) return s;
  return s.slice(0, 8) + "…" + s.slice(-6);
}

export function formatDependencyLine(run) {
  if (!run || typeof run !== "object") return { text: "", warn: false };
  const blocked = Array.isArray(run.blockedBy) ? run.blockedBy.filter(Boolean) : [];
  const deps = Array.isArray(run.dependsOn) ? run.dependsOn.filter(Boolean) : [];
  const list = blocked.length > 0 ? blocked : deps;
  if (list.length === 0) {
    const blockedCount = Number(run.blockedByCount) || 0;
    if (blockedCount > 0) return { text: "前置：" + blockedCount + " 项", warn: true };
    const depsCount = Number(run.dependsOnCount) || 0;
    if (depsCount > 0) return { text: "前置：" + depsCount + " 项", warn: false };
    return { text: "", warn: false };
  }
  const shown = list.slice(0, 8).map(shortRunId);
  const extra = list.length > 8 ? " …(+" + (list.length - 8) + ")" : "";
  return { text: "前置：" + shown.join(", ") + extra, warn: blocked.length > 0 };
}

export function formatEvidenceLine(run) {
  if (!run || typeof run !== "object") return { text: "", warn: false };
  const summary = run.evidenceSummary && typeof run.evidenceSummary === "object" ? run.evidenceSummary : null;
  const evidence = Array.isArray(run.evidence) ? run.evidence.filter((e) => e && typeof e === "object") : [];
  const summaryTotal = summary && typeof summary.total === "number" ? summary.total : 0;
  if (evidence.length === 0 && summaryTotal <= 0) {
    const count = Number(run.evidenceCount) || 0;
    if (count <= 0) return { text: "", warn: false };
    const ok = run.evidenceOk === true ? true : (run.evidenceOk === false ? false : null);
    const passed = ok === true ? count : 0;
    const bad = ok === false;
    const mark = bad ? "✗" : (ok === true ? "✓" : "·");
    return { text: "证据 " + passed + "/" + count + " " + mark, warn: bad };
  }
  const total = summaryTotal > 0 ? summaryTotal : evidence.length;
  const passed = summary && typeof summary.passed === "number"
    ? summary.passed
    : evidence.filter((e) => e.ok === true).length;
  const failed = summary && typeof summary.failed === "number"
    ? summary.failed
    : evidence.filter((e) => e.ok === false).length;
  const ok = summary && (summary.ok === true || summary.ok === false) ? summary.ok : null;
  const bad = failed > 0 || ok === false;
  const mark = bad ? "✗" : (passed > 0 || ok === true ? "✓" : "·");
  const parts = ["证据 " + passed + "/" + total + " " + mark];
  const focus = evidence.find((e) => e.ok === false) || evidence[evidence.length - 1] || null;
  if (focus) {
    const exitCode = focus.exitCode === undefined || focus.exitCode === null || focus.exitCode === "" ? "?" : focus.exitCode;
    parts.push("exit=" + exitCode);
    const command = String(focus.command || "").trim();
    if (command) parts.push(command.length > 48 ? command.slice(0, 48) + "…" : command);
    const sha = String(focus.outputSha256 || "").trim();
    if (sha) parts.push("sha " + sha.slice(0, 8));
  }
  return { text: parts.join(" · "), warn: bad };
}

const BASE_CSS = `
  :root {
    --bg: #0b1220;
    --card: rgba(16, 26, 46, 0.92);
    --card-2: rgba(22, 36, 62, 0.85);
    --border: rgba(96, 165, 250, 0.22);
    --text: #e2ecf8;
    --muted: #8ea4c2;
    --accent: #38bdf8;
    --ok: #34d399;
    --warn: #fbbf24;
    --err: #f87171;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 10px 12px;
    background: var(--bg); color: var(--text);
    font: 13px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif;
  }
  .card {
    background: var(--card); border: 1px solid var(--border);
    border-radius: 12px; padding: 12px 14px;
    box-shadow: 0 8px 24px rgba(0,0,0,0.28);
  }
  .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .between { justify-content: space-between; }
  .title { font-weight: 600; font-size: 13.5px; color: #f0f7ff; }
  .badge {
    display: inline-flex; align-items: center; gap: 5px;
    padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600;
    background: rgba(56, 189, 248, 0.14); color: var(--accent); border: 1px solid rgba(56, 189, 248, 0.3);
  }
  .badge.ok { background: rgba(52, 211, 153, 0.14); color: var(--ok); border-color: rgba(52, 211, 153, 0.32); }
  .badge.warn { background: rgba(251, 191, 36, 0.14); color: var(--warn); border-color: rgba(251, 191, 36, 0.32); }
  .badge.err { background: rgba(248, 113, 113, 0.14); color: var(--err); border-color: rgba(248, 113, 113, 0.32); }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
  .pulse { animation: pulse 1.2s ease-in-out infinite; }
  @keyframes pulse { 0%,100% { opacity: 1; transform: scale(1); } 50% { opacity: .4; transform: scale(.8); } }
  .bar-wrap { height: 6px; border-radius: 999px; background: rgba(148,163,184,0.16); overflow: hidden; margin: 9px 0; }
  .bar { height: 100%; border-radius: 999px; background: linear-gradient(90deg, #0ea5e9, #38bdf8, #818cf8); transition: width .25s ease; }
  .meta { font-size: 11.5px; color: var(--muted); }
  .action {
    margin-top: 6px; padding: 6px 9px; border-radius: 8px;
    background: var(--card-2); border: 1px solid rgba(148,163,184,0.14);
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 11.5px;
    color: #cfe4ff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .summary {
    margin-top: 8px; padding: 8px 10px; border-radius: 8px;
    background: rgba(15, 23, 42, 0.65); border: 1px solid rgba(148,163,184,0.12);
    font-size: 12px; color: #dbeafe; white-space: pre-wrap; max-height: 160px; overflow-y: auto;
  }
  .subline {
    margin-top: 6px; padding: 5px 8px; border-radius: 7px;
    background: rgba(148,163,184,0.08); border: 1px solid rgba(148,163,184,0.14);
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    font-size: 11px; color: var(--muted); word-break: break-all;
  }
  .subline.warn {
    color: var(--warn); border-color: rgba(251,191,36,0.32); background: rgba(251,191,36,0.08);
  }
  .btn {
    background: rgba(56, 189, 248, 0.12); color: #bae6fd;
    border: 1px solid rgba(56, 189, 248, 0.28); border-radius: 7px;
    padding: 3px 9px; font-size: 11.5px; cursor: pointer;
  }
  .btn:hover { background: rgba(56, 189, 248, 0.22); }
  .btn.active { background: rgba(56, 189, 248, 0.28); color: #fff; border-color: #38bdf8; }
  details.fold { margin-top: 6px; }
  details.fold > summary {
    cursor: pointer; font-size: 11.5px; color: var(--muted);
    user-select: none; list-style: none;
  }
  details.fold > summary::-webkit-details-marker { display: none; }
  details.fold > summary::before { content: "▸ "; }
  details.fold[open] > summary::before { content: "▾ "; }
  details.fold pre.subline { white-space: pre-wrap; max-height: 200px; overflow-y: auto; margin-top: 4px; }
`;

const MCP_BRIDGE_JS = `
  let rpcId = 1;
  const pending = new Map();
  function sendRpc(method, params) {
    const id = rpcId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error("RPC timeout")); }, 8000);
      pending.set(id, { resolve, reject, timer });
      window.parent.postMessage({ jsonrpc: "2.0", id, method, params }, "*");
    });
  }
  async function callApi(action, payload = {}) {
    const res = await sendRpc("tools/call", { name: "worker_progress_api", arguments: { action, payload } });
    if (res && res.structuredContent) return res.structuredContent;
    const txt = res && res.content && res.content[0] && res.content[0].text;
    return txt ? JSON.parse(txt) : res;
  }
  function esc(s) {
    return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  }
  const shortRunId = ${shortRunId.toString()};
  const formatDependencyLine = ${formatDependencyLine.toString()};
  const formatEvidenceLine = ${formatEvidenceLine.toString()};
  function statusMeta(st) {
    if (st === "running") return { cls: "", label: "执行中", pulse: true };
    if (st === "completed") return { cls: "ok", label: "已完成", pulse: false };
    if (st === "blocked") return { cls: "warn", label: "等待依赖", pulse: false };
    if (st === "max_steps_reached") return { cls: "warn", label: "达步数上限", pulse: false };
    if (st === "loop_stopped") return { cls: "warn", label: "死循环早停", pulse: false };
    if (st === "budget_stopped") return { cls: "warn", label: "预算熔断", pulse: false };
    if (st === "budget_exhausted") return { cls: "warn", label: "预算耗尽", pulse: false };
    return { cls: "err", label: "异常中断", pulse: false };
  }
`;

export function buildInlineRunCardHtml(initialSnapshot = {}) {
  const initJson = safeJsonForHtml(initialSnapshot);
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>思图工作台 · 实时执行卡片</title>
<style>${BASE_CSS}</style>
</head>
<body>
<div id="app" class="card">
  <div class="row between">
    <span class="title">思图工作台 · 外部执行手</span>
    <span class="badge"><span class="dot pulse"></span>连接中</span>
  </div>
  <div class="meta" style="margin-top:6px;">正在获取执行状态...</div>
</div>
<script>
(() => {
  ${MCP_BRIDGE_JS}
  let state = ${initJson};
  let targetRunId = "";
  let toolDone = false;
  let pollStopped = false;
  let pollTimer = null;
  let refreshSeq = 0;
  let lastRenderedRun = null;
  const openDetails = new Map();
  const reasoningCache = new Map();
  const reasoningLoading = new Set();
  const TERMINAL_STATUSES = new Set([
    "completed",
    "blocked",
    "max_steps_reached",
    "loop_stopped",
    "budget_stopped",
    "budget_exhausted",
    "failed",
    "aborted",
    "cancelled",
    "canceled",
    "error"
  ]);

  function pickRun(runs) {
    if (!Array.isArray(runs) || !runs.length) return null;
    if (targetRunId) {
      const exact = runs.find((r) => r.runId === targetRunId);
      if (exact) return exact;
    }
    return runs.find((r) => r.status === "running") || runs[0];
  }

  function isDetailOpen(runId, role) {
    return Boolean(openDetails.get(runId + ":" + role));
  }

  function bindDetails(el, run) {
    if (!el || typeof el.querySelectorAll !== "function" || !run) return;
    const nodes = el.querySelectorAll("details[data-role]");
    for (const det of nodes) {
      const role = det.getAttribute && det.getAttribute("data-role");
      if (!role) continue;
      det.addEventListener("toggle", () => {
        openDetails.set(run.runId + ":" + role, Boolean(det.open));
        if (role === "reasoning-detail" && det.open && run.hasReasoning && !reasoningCache.has(run.runId) && !reasoningLoading.has(run.runId)) {
          reasoningLoading.add(run.runId);
          renderRun(run);
          callApi("detail", { runId: run.runId, includeReasoning: true })
            .then((res) => {
              const r = res && res.run;
              reasoningCache.set(run.runId, {
                text: r && typeof r.reasoningContent === "string" ? r.reasoningContent : "",
                truncated: Boolean(r && r.reasoningTruncated)
              });
            })
            .catch(() => {
              reasoningCache.set(run.runId, { text: "", truncated: false, error: "加载失败" });
            })
            .finally(() => {
              reasoningLoading.delete(run.runId);
              if (lastRenderedRun && lastRenderedRun.runId === run.runId) {
                renderRun(lastRenderedRun);
              }
            });
        }
      });
    }
  }

  function renderRun(run) {
    const el = document.getElementById("app");
    if (!run) {
      lastRenderedRun = null;
      el.innerHTML = '<div class="row between"><span class="title">思图工作台 · 外部执行手</span><span class="badge">等待任务</span></div><div class="meta" style="margin-top:6px;">暂无正在执行的任务</div>';
      return;
    }
    if (typeof el.querySelectorAll === "function" && lastRenderedRun && lastRenderedRun.runId === run.runId) {
      for (const det of el.querySelectorAll("details[data-role]")) {
        const role = det.getAttribute && det.getAttribute("data-role");
        if (role) openDetails.set(run.runId + ":" + role, Boolean(det.open));
      }
    }
    lastRenderedRun = run;
    const sm = statusMeta(run.status);
    const maxS = Math.max(1, Number(run.maxSteps) || 1);
    const step = Math.min(maxS, Number(run.step) || 0);
    const pct = run.status === "completed" ? 100 : Math.max(6, Math.round((step / maxS) * 100));
    const modFiles = Array.isArray(run.modifiedFiles) ? run.modifiedFiles.filter(Boolean) : [];
    const newFiles = Array.isArray(run.createdFiles) ? run.createdFiles.filter(Boolean) : [];
    const modCount = Number(run.modifiedCount ?? modFiles.length);
    const newCount = Number(run.createdCount ?? newFiles.length);
    const roleText = run.profileLabel && run.profile && run.profileLabel !== run.profile
      ? (run.profileLabel + " (" + run.profile + ")")
      : (run.profileLabel || run.profile || "");
    const titleText = [roleText ? ("[" + roleText + "]") : "", run.model || "外部执行手"].filter(Boolean).join(" ");
    const dispatchLabel = (run.dispatchSource && run.dispatchSource.label) ? run.dispatchSource.label : "主会话";
    const fallbackTag = run.fallbackUsed ? "（已自动回退）" : "";
    const metaSubHtml = '<div class="meta" style="margin-top:3px;">派发：' + esc(dispatchLabel) + ' · 执行：' + esc(titleText) + esc(fallbackTag) + '</div>';
    const taskTitle = String(run.taskTitle || run.taskPreview || "").trim() || "执行中";
    const fullTask = String(run.task || run.taskPreview || "");
    const taskDetailHtml = fullTask
      ? '<details class="fold" data-role="task-detail"' + (isDetailOpen(run.runId, "task-detail") ? ' open' : '') + '><summary>完整任务</summary><pre class="subline" style="white-space:pre-wrap">' + esc(fullTask) + '</pre></details>'
      : "";
    const depLine = formatDependencyLine(run);
    const evLine = formatEvidenceLine(run);
    const depHtml = depLine.text
      ? '<div class="subline' + (depLine.warn ? ' warn' : '') + '">' + esc(depLine.text) + '</div>'
      : "";
    const evHtml = evLine.text
      ? '<div class="subline' + (evLine.warn ? ' warn' : '') + '">' + esc(evLine.text) + '</div>'
      : "";
    const rawSummary = String(run.summary || "");
    const summaryText = rawSummary.length > 600 ? (rawSummary.slice(0, 600) + "\\n…（已截断）") : rawSummary;
    const summaryHtml = summaryText ? '<div class="summary">' + esc(summaryText) + '</div>' : "";

    let reasoningHtml = "";
    const stepThoughts = Array.isArray(run.stepsLog)
      ? run.stepsLog.filter((s) => s && typeof s.detail === "string" && s.detail.trim())
      : [];
    if (run.hasReasoning) {
      const cached = reasoningCache.get(run.runId);
      const isLoading = reasoningLoading.has(run.runId);
      let body = "";
      if (isLoading) body = "加载思考过程中…";
      else if (cached && cached.error) body = cached.error;
      else if (cached) body = cached.text + (cached.truncated ? "\\n…（已截断）" : "");
      else body = "展开后按需加载思考过程";
      reasoningHtml = '<details class="fold" data-role="reasoning-detail"' + (isDetailOpen(run.runId, "reasoning-detail") ? ' open' : '') + '><summary>思考过程</summary><pre class="subline">' + esc(body) + '</pre></details>';
    } else if (stepThoughts.length > 0) {
      const lines = stepThoughts.map((s) => "Step " + (s.step || 0) + " · " + (s.action || "模型思考") + "：" + s.detail.trim()).join("\\n");
      reasoningHtml = '<details class="fold" data-role="reasoning-detail"' + (isDetailOpen(run.runId, "reasoning-detail") ? ' open' : '') + '><summary>思考过程</summary><pre class="subline">' + esc(lines) + '</pre></details>';
    }

    let filesHtml = "";
    if (modFiles.length > 0 || newFiles.length > 0) {
      const fileLines = [];
      for (const f of modFiles) fileLines.push("[改] " + f);
      for (const f of newFiles) fileLines.push("[建] " + f);
      filesHtml = '<details class="fold" data-role="files-detail"' + (isDetailOpen(run.runId, "files-detail") ? ' open' : '') + '><summary>变更文件清单（改 ' + modFiles.length + ' / 建 ' + newFiles.length + '）</summary><pre class="subline">' + esc(fileLines.join("\\n")) + '</pre></details>';
    }

    el.innerHTML = \`
      <div class="row between">
        <span class="title">\${esc(titleText)}</span>
        <span class="badge \${sm.cls}"><span class="dot \${sm.pulse ? "pulse" : ""}"></span>\${sm.label} · \${step}/\${maxS} 步</span>
      </div>
      \${metaSubHtml}
      <div class="bar-wrap"><div class="bar" style="width:\${pct}%"></div></div>
      <div class="row between meta">
        <span>任务：\${esc(taskTitle)}</span>
        <span>改 \${modCount} / 建 \${newCount}</span>
      </div>
      \${taskDetailHtml}
      \${run.currentAction ? \`<div class="action">▶ \${esc(run.currentAction)}</div>\` : ""}
      \${summaryHtml}
      \${reasoningHtml}
      \${depHtml}
      \${evHtml}
      \${filesHtml}
    \`;
    bindDetails(el, run);
  }

  window.addEventListener("message", (ev) => {
    const msg = ev.data;
    if (!msg || msg.jsonrpc !== "2.0") return;
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      clearTimeout(p.timer);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || "RPC error"));
      else p.resolve(msg.result);
      return;
    }
    if (msg.method === "ui/notifications/tool-result") {
      toolDone = true;
      const sc = msg.params?.structuredContent;
      if (sc && sc.runId) {
        targetRunId = sc.runId;
        pollStopped = false;
        if (!pollTimer) {
          pollTimer = setInterval(() => { if (!pollStopped) refresh(); }, 2000);
        }
      }
      refresh();
    }
  });

  async function refresh() {
    const seq = ++refreshSeq;
    try {
      const data = await callApi("list", { limit: 10 });
      if (seq !== refreshSeq) return;
      let run = pickRun(data?.runs || []);
      if (run && !targetRunId && run.status === "running") targetRunId = run.runId;
      if (run && run.runId) {
        try {
          const detailData = await callApi("detail", { runId: run.runId });
          if (seq !== refreshSeq) return;
          const full = detailData && detailData.run;
          if (full && typeof full === "object") {
            const base = run;
            const merged = { ...base, ...full };
            for (const k of ["profileLabel", "profile", "model", "taskPreview", "summary", "currentAction", "error"]) {
              if (!merged[k]) merged[k] = base[k] || "";
            }
            if (!Number(merged.maxSteps)) merged.maxSteps = Number(base.maxSteps) || 0;
            run = merged;
          }
        } catch {}
      }
      if (seq !== refreshSeq) return;
      renderRun(run);
      const matchedTarget = !targetRunId || (run && run.runId === targetRunId);
      if (toolDone && matchedTarget && (!run || TERMINAL_STATUSES.has(run.status))) {
        pollStopped = true;
        if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      }
    } catch {}
  }

  renderRun(pickRun(state?.runs || []));
  sendRpc("ui/initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "eo-run-card", version: "1.0.0" } })
    .then(() => {
      window.parent.postMessage({ jsonrpc: "2.0", method: "ui/notifications/initialized", params: {} }, "*");
      refresh();
    })
    .catch(() => {});
  pollTimer = setInterval(() => { if (!pollStopped) refresh(); }, 2000);
})();
</script>
</body>
</html>`;
}
