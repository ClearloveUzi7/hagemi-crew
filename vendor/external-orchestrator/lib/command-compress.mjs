/**
 * vendor/external-orchestrator/lib/command-compress.mjs
 * RTK 式安全确定性命令输出压缩器（零 LLM 消耗）。
 *
 * 硬约束（防止破坏 citation-verify.mjs / evidence.mjs 证据链）：
 * - 只折叠：锁文件 diff、*.min.* 构建产物 diff、超长绿色测试 pass 行、连续重复日志行；
 * - 绝不裁断：源码 diff 的 @@ -a,b +c,d @@ 行号锚点、失败断言与错误栈；
 * - 发生压缩且提供 rawLogPath 时，固定附加原始输出路径供按需回查。
 */

const LOCK_OR_MIN_FILE_RE = /(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|poetry\.lock|\.min\.(?:js|css|mjs|cjs)|\.map)$/i;
const PASS_LINE_RE = /^(?:[✔✓]\s+.+|PASS\s+\S+.*|\s*ok\s+\d+\s+[-—].*|\s*test\s+\S+\s+\.\.\.\s+ok)$/i;
const ERROR_OR_STACK_RE = /(?:✖|✗|FAIL(?:ED|URE)?|AssertionError|TypeError|ReferenceError|SyntaxError|Error:|^\s+at\s+\S+|expected|actual|ERR_|\bexit\s+code\s+[1-9])/i;

function foldDiffLockfiles(text) {
  const sections = text.split(/(?=^diff --git )/m);
  if (sections.length <= 1) return { text, foldedFiles: 0 };

  let foldedFiles = 0;
  const out = [];
  for (const sec of sections) {
    const headerMatch = /^diff --git a\/(\S+) b\/(\S+)/.exec(sec);
    if (headerMatch && (LOCK_OR_MIN_FILE_RE.test(headerMatch[1]) || LOCK_OR_MIN_FILE_RE.test(headerMatch[2]))) {
      const lineCount = sec.split(/\r?\n/).length;
      if (lineCount > 12) {
        foldedFiles += 1;
        out.push(`diff --git a/${headerMatch[1]} b/${headerMatch[2]}\n[已折叠锁文件/构建产物 diff，共 ${lineCount} 行]\n`);
        continue;
      }
    }
    out.push(sec);
  }
  return { text: out.join(""), foldedFiles };
}

function collapseRepeatedLines(lines) {
  const out = [];
  let i = 0;
  let collapsed = 0;
  while (i < lines.length) {
    const cur = lines[i];
    let j = i + 1;
    while (j < lines.length && lines[j] === cur) j += 1;
    const count = j - i;
    if (count >= 4 && cur.trim() && !ERROR_OR_STACK_RE.test(cur)) {
      out.push(cur);
      out.push(`... [重复上述行 ×${count - 1} 次已折叠]`);
      collapsed += count - 1;
    } else {
      for (let k = i; k < j; k += 1) out.push(lines[k]);
    }
    i = j;
  }
  return { lines: out, collapsed };
}

function collapseExcessPassLines(lines, keepHead = 5, keepTail = 3) {
  const isDiffHunk = (l) => /^@@\s+-\d+(?:,\d+)?\s+\+\d+(?:,\d+)?\s+@@/.test(l);
  const out = [];
  let passBuf = [];
  let foldedPass = 0;

  const flushPass = () => {
    if (passBuf.length <= keepHead + keepTail + 2) {
      out.push(...passBuf);
    } else {
      out.push(...passBuf.slice(0, keepHead));
      const omitted = passBuf.length - keepHead - keepTail;
      foldedPass += omitted;
      out.push(`... [已折叠 ${omitted} 行通过测试输出]`);
      out.push(...passBuf.slice(-keepTail));
    }
    passBuf = [];
  };

  for (const line of lines) {
    if (isDiffHunk(line) || ERROR_OR_STACK_RE.test(line)) {
      flushPass();
      out.push(line);
    } else if (PASS_LINE_RE.test(line.trim())) {
      passBuf.push(line);
    } else {
      flushPass();
      out.push(line);
    }
  }
  flushPass();
  return { lines: out, foldedPass };
}

/**
 * 对命令行输出做安全确定性预压缩。
 * @param {string} rawOutput 原始命令输出
 * @param {object} [opts]
 * @param {string} [opts.command] 命令文本（保留接口，用于后续扩展）
 * @param {string} [opts.rawLogPath] 原始输出落盘路径（压缩后固定附在末尾）
 * @param {number} [opts.keepPassHead=5] 连续通过行保留前几条
 * @param {number} [opts.keepPassTail=3] 连续通过行保留后几条
 */
export function compressCommandOutput(rawOutput, opts = {}) {
  const original = String(rawOutput ?? "");
  const originalChars = original.length;
  if (!originalChars) {
    return { text: "", compressed: false, originalChars: 0, outputChars: 0, savedChars: 0, stats: { foldedFiles: 0, foldedPass: 0, collapsedRepeats: 0 } };
  }

  // 1) 折叠锁文件 / minified 构建产物 diff（源码 diff 行号锚点 @@ 完整保留）
  const diffRes = foldDiffLockfiles(original);

  // 2) 折叠连续重复的普通日志行（绝不折叠错误/栈行）
  const repRes = collapseRepeatedLines(diffRes.text.split(/\r?\n/));

  // 3) 折叠超长连续绿色 pass 行（绝不折叠 @@ 行号与失败断言栈）
  const passRes = collapseExcessPassLines(
    repRes.lines,
    Number.isFinite(opts.keepPassHead) ? Math.max(1, opts.keepPassHead) : 5,
    Number.isFinite(opts.keepPassTail) ? Math.max(1, opts.keepPassTail) : 3
  );

  let text = passRes.lines.join("\n");
  const compressed = diffRes.foldedFiles > 0 || repRes.collapsed > 0 || passRes.foldedPass > 0;
  if (compressed && opts.rawLogPath) {
    text += `\n\n[RTK 安全压缩提示] 原始完整输出路径：${opts.rawLogPath}`;
  }

  return {
    text,
    compressed,
    originalChars,
    outputChars: text.length,
    savedChars: Math.max(0, originalChars - text.length),
    stats: {
      foldedFiles: diffRes.foldedFiles,
      foldedPass: passRes.foldedPass,
      collapsedRepeats: repRes.collapsed,
    },
  };
}
