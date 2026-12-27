/**
 * core/cli-bridges/worktree-diff.mjs
 * 并排 Git Diff 审查抽屉数据提取（敏感文件过滤 + 内容脱敏）与父子任务委派树投影。
 */

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { redactSensitiveText } from "../sensitive-text.mjs";

const SENSITIVE_FILE_RE = /(^|[\\/])(\.env(\..+)?|id_rsa|id_ed25519|.*\.(pem|key|p12|pfx|jks)|vault\.dpapi\.json|credentials\.json)$/i;

export function isSensitiveFilePath(filePath) {
  return SENSITIVE_FILE_RE.test(String(filePath || "").trim());
}

/**
 * 将 unified diff 文本解析为结构化文件/hunk/行数组（供前端渲染并排 Diff）。
 */
export function parseUnifiedDiff(diffText, opts = {}) {
  const maxFiles = Math.max(1, Math.min(100, Number(opts.maxFiles) || 50));
  const maxLinesPerFile = Math.max(20, Math.min(1000, Number(opts.maxLinesPerFile) || 400));
  const lines = String(diffText || "").split(/\r?\n/);

  const files = [];
  let curFile = null;
  let curHunk = null;
  let oldLine = 0;
  let newLine = 0;

  for (const rawLine of lines) {
    if (rawLine.startsWith("diff --git ")) {
      if (files.length >= maxFiles) break;
      const m = /^diff --git a\/(.+?) b\/(.+)$/.exec(rawLine);
      const path = m ? m[2] : rawLine.slice(11).trim();
      curFile = {
        path,
        sensitive: isSensitiveFilePath(path),
        additions: 0,
        deletions: 0,
        truncated: false,
        hunks: [],
      };
      curHunk = null;
      files.push(curFile);
      continue;
    }
    if (!curFile) continue;
    if (curFile.sensitive) continue;

    if (rawLine.startsWith("@@ ")) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(rawLine);
      oldLine = m ? Number(m[1]) : 1;
      newLine = m ? Number(m[2]) : 1;
      curHunk = { header: rawLine, lines: [] };
      curFile.hunks.push(curHunk);
      continue;
    }

    if (!curHunk) continue;
    if (curFile.additions + curFile.deletions + curHunk.lines.length >= maxLinesPerFile) {
      curFile.truncated = true;
      continue;
    }

    const safeText = redactSensitiveText(rawLine.slice(1));
    if (rawLine.startsWith("+")) {
      curFile.additions += 1;
      curHunk.lines.push({ type: "add", oldLine: null, newLine: newLine++, text: safeText });
    } else if (rawLine.startsWith("-")) {
      curFile.deletions += 1;
      curHunk.lines.push({ type: "del", oldLine: oldLine++, newLine: null, text: safeText });
    } else if (rawLine.startsWith(" ")) {
      curHunk.lines.push({ type: "ctx", oldLine: oldLine++, newLine: newLine++, text: safeText });
    }
  }

  let totalAdditions = 0;
  let totalDeletions = 0;
  for (const f of files) {
    totalAdditions += f.additions;
    totalDeletions += f.deletions;
  }

  return { files, totalAdditions, totalDeletions };
}

/**
 * 采集指定工作区的 Git Diff（shell: false，限制输出体积并脱敏）。
 */
export function collectWorktreeDiff(cwd, opts = {}) {
  const absCwd = resolve(String(cwd || process.cwd()));
  if (!existsSync(absCwd)) {
    return { ok: false, error: "目录不存在", cwd: absCwd, files: [], totalAdditions: 0, totalDeletions: 0 };
  }
  const gitOpts = {
    cwd: absCwd,
    encoding: "utf8",
    timeout: 6000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  };

  let branch = "";
  try {
    branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], gitOpts).trim();
  } catch {
    return { ok: false, error: "当前目录不是 Git 仓库", cwd: absCwd, files: [], totalAdditions: 0, totalDeletions: 0 };
  }

  let diffText = "";
  try {
    diffText = execFileSync("git", ["diff", "--unified=3", "HEAD"], gitOpts);
  } catch {
    try {
      diffText = execFileSync("git", ["diff", "--unified=3"], gitOpts);
    } catch {
      diffText = "";
    }
  }

  let untracked = [];
  try {
    const st = execFileSync("git", ["status", "--porcelain=v1"], gitOpts);
    untracked = String(st || "")
      .split(/\r?\n/)
      .filter((l) => l.startsWith("?? "))
      .map((l) => l.slice(3).trim())
      .filter(Boolean)
      .slice(0, 30);
  } catch { /* ignore */ }

  const parsed = parseUnifiedDiff(diffText, opts);
  return {
    ok: true,
    cwd: absCwd,
    branch,
    files: parsed.files,
    untracked: untracked.map((p) => ({ path: p, sensitive: isSensitiveFilePath(p) })),
    totalAdditions: parsed.totalAdditions,
    totalDeletions: parsed.totalDeletions,
  };
}

/**
 * 将运行列表按 parentRunId / resumedFrom / dependsOn 投影为父子委派树（防环）。
 */
export function buildDelegationTree(runs = []) {
  const list = Array.isArray(runs) ? runs.filter((r) => r && (r.id || r.runId)) : [];
  const nodeMap = new Map();

  for (const r of list) {
    const id = String(r.id || r.runId);
    const parentId = String(
      r.parentRunId ||
      r.resumedFrom ||
      (Array.isArray(r.dependsOn) && r.dependsOn.length ? r.dependsOn[0] : "") ||
      ""
    ).trim();
    nodeMap.set(id, {
      id,
      parentId: parentId || null,
      status: r.status || (r.ok ? "completed" : "unknown"),
      providerId: r.providerId || "gateway",
      model: r.model || "default",
      role: r.role || r.profile || "",
      taskTitle: String(r.taskTitle || r.task || r.prompt || id).split(/\r?\n/)[0].trim().slice(0, 80),
      stepsCount: Number(r.stepsCount || 0),
      totalTokens: Number(r.totalTokens ?? r.usage?.totalTokens ?? 0),
      createdAt: Number(r.createdAt || r.startedAt || 0),
      children: [],
    });
  }

  const roots = [];
  let edgeCount = 0;

  // 防环检查：沿祖先链向上走，若回到自身则断开成根节点
  const wouldCycle = (childId, parentId) => {
    let cur = parentId;
    const seen = new Set([childId]);
    while (cur && nodeMap.has(cur)) {
      if (seen.has(cur)) return true;
      seen.add(cur);
      cur = nodeMap.get(cur).parentId;
    }
    return false;
  };

  for (const node of nodeMap.values()) {
    if (node.parentId && nodeMap.has(node.parentId) && !wouldCycle(node.id, node.parentId)) {
      nodeMap.get(node.parentId).children.push(node);
      edgeCount += 1;
    } else {
      roots.push(node);
    }
  }

  let maxDepth = 0;
  const calcDepth = (nodes, depth) => {
    if (!nodes.length) return;
    if (depth > maxDepth) maxDepth = depth;
    for (const n of nodes) calcDepth(n.children, depth + 1);
  };
  calcDepth(roots, 1);

  return {
    roots,
    totalNodes: nodeMap.size,
    rootCount: roots.length,
    edgeCount,
    maxDepth,
  };
}
