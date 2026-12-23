// core/chatroom-evidence.mjs — 只读取证卡（Git Diff + 报错堆栈源码切片），严格跳过敏感文件与路径穿越
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const STACK_FILE_RE = /(?:at\s+.*?\(|File\s+"|^|\s)([A-Za-z0-9_./\\-]+\.(?:mjs|cjs|js|ts|tsx|jsx|py|go|rs|java)):(\d+)(?::\d+)?/gm;

/**
 * 1. 只读采集本地 Git Diff（自动跳过敏感文件）
 */
export function collectGitDiffEvidence(workspacePath, { mode = "unstaged", maxChars = 6000, isBlockedFile, sanitize } = {}) {
  const cwd = path.resolve(workspacePath || process.cwd());
  const args = mode === "staged"
    ? ["diff", "--cached", "--stat", "-p", "--no-color"]
    : mode === "last_commit"
      ? ["show", "--stat", "-p", "--no-color", "HEAD"]
      : ["diff", "--stat", "-p", "--no-color"];
  try {
    const raw = execFileSync("git", args, { cwd, encoding: "utf8", timeout: 5000, maxBuffer: 2 * 1024 * 1024 });
    if (!raw || !raw.trim()) return { ok: false, block: "", summary: "当前工作区无变更 diff" };
    // 按 diff --git 块过滤敏感文件（.env / *.key / secret 等），同时过滤 --stat 摘要头里命中敏感文件的行
    const chunks = raw.split(/(?=^diff --git )/m).map((chunk) => {
      const m = chunk.match(/^diff --git a\/(.+?) b\/(.+?)$/m);
      if (!m) {
        if (typeof isBlockedFile !== "function") return chunk;
        return chunk
          .split(/\r?\n/)
          .filter((line) => {
            const sm = line.match(/^\s*([^|\s]+)\s*\|/);
            if (sm && isBlockedFile(sm[1].trim())) return false;
            return true;
          })
          .join("\n");
      }
      if (typeof isBlockedFile === "function" && (isBlockedFile(m[1]) || isBlockedFile(m[2]))) return "";
      return chunk;
    }).filter(Boolean);
    const merged = chunks.join("").slice(0, maxChars);
    if (!merged.trim()) return { ok: false, block: "", summary: "当前工作区仅含受保护文件变更" };
    const safe = typeof sanitize === "function" ? sanitize(merged) : merged;
    return {
      ok: true,
      summary: `Git Diff (${mode}, ${safe.length} chars)`,
      block: `【系统只读取证 · Git Diff (${mode})】\n\`\`\`diff\n${safe}\n\`\`\``
    };
  } catch (err) {
    return { ok: false, block: "", summary: `Git Diff 读取失败: ${String(err?.message || err).slice(0, 120)}` };
  }
}

/**
 * 2. 自动解析用户消息中的报错堆栈，提取本地源码 ±radius 行切片
 */
export function collectStackTraceEvidence(text, workspacePath, { radius = 20, maxFiles = 3, isBlockedFile, sanitize } = {}) {
  const wsAbs = path.resolve(workspacePath || process.cwd());
  const src = String(text || "");
  const hits = [];
  const seen = new Set();
  let m;
  STACK_FILE_RE.lastIndex = 0;
  while ((m = STACK_FILE_RE.exec(src)) !== null && hits.length < maxFiles) {
    const relRaw = m[1].replace(/\\/g, "/");
    const lineNo = Math.max(1, Number(m[2]) || 1);
    const abs = path.isAbsolute(relRaw) ? path.resolve(relRaw) : path.resolve(wsAbs, relRaw);
    const rel = path.relative(wsAbs, abs);
    if (rel.startsWith("..") || path.isAbsolute(rel)) continue;
    if (typeof isBlockedFile === "function" && isBlockedFile(abs)) continue;
    const key = `${abs}:${lineNo}`;
    if (seen.has(key) || !fs.existsSync(abs)) continue;
    try {
      const wsReal = fs.realpathSync(wsAbs);
      const absReal = fs.realpathSync(abs);
      const relReal = path.relative(wsReal, absReal);
      if (relReal.startsWith("..") || path.isAbsolute(relReal)) continue;
      if (typeof isBlockedFile === "function" && isBlockedFile(absReal)) continue;
    } catch { continue; }
    seen.add(key);
    try {
      const lines = fs.readFileSync(abs, "utf8").split(/\r?\n/);
      const start = Math.max(0, lineNo - radius - 1);
      const end = Math.min(lines.length, lineNo + radius);
      const snippet = lines
        .slice(start, end)
        .map((l, idx) => `${start + idx + 1 === lineNo ? ">>" : "  "} ${String(start + idx + 1).padStart(4, " ")} | ${l}`)
        .join("\n");
      const safe = typeof sanitize === "function" ? sanitize(snippet) : snippet;
      hits.push(`--- ${rel}:${lineNo} (±${radius}行) ---\n${safe}`);
    } catch {}
  }
  if (!hits.length) return { ok: false, count: 0, block: "" };
  return {
    ok: true,
    count: hits.length,
    block: `【系统只读取证 · 堆栈关联源码】\n${hits.join("\n\n")}`
  };
}
