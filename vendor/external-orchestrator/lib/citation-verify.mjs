/**
 * citation-verify.mjs — 引用真实性校验（纯本地、零 Token）
 *
 * 用途：对外部执行手 / 主脑汇报中出现的 `file:line` 引用做机械复核，
 * 防止外部模型编造不存在的文件或行号。
 *
 * 规则：
 *   1. 正则提取 Markdown 文本中的引用，支持：
 *      - `core/spa-proxy.mjs:120`        （文件:行号）
 *      - `core/spa-proxy.mjs:120-135`    （文件:行区间）
 *      - `core/spa-proxy.mjs#L120` / `#L120-L135`（GitHub 风格）
 *      - `package.json:12:34`（`行:行` 区间形态，同 `:12-34`；旧称 VS Code 行:列，按区间语义处理）
 *      - 路径支持中文字符与 `./`、`../`、盘符绝对路径等形态
 *   2. 校验文件是否存在于 cwd 之下（解析后必须落在 cwd 内，防路径穿越）；
 *      绝对路径引用明确拒绝（absolute_path_not_allowed），先判 isAbsolute 再剥 `./` 前缀。
 *   3. 行数统计扣除结尾空换行（以 `\n` 结尾的文件不因 split 多算一行）；
 *      `:line` 与 `:line1-line2` / `:line1:line2` / `#L` 区分：区间取结束行判定，单行取该行判定。
 *   4. 检查文本中是否同时出现「FAIL/未通过」与「全部通过」类自相矛盾结论。
 *
 * 不发起任何网络请求，不调用任何模型 —— 0 Token。
 */
import fs from "node:fs";
import path from "node:path";

/**
 * 提取引用的正则：捕获 (prefix, filePath, line, col?, ghStart?, ghEnd?)
 * - 文件段 `[\p{L}\p{N}_./\\-]+?`：借助 Unicode 属性类覆盖中英文路径（\w 不匹配 CJK）
 * - 尾界 lookahead 覆盖全角标点（，。！？、；：）「」『』（）【】《》与空格/右括号/行尾
 */
const CITE_RE =
  /(^|[\s([{"'`（【《:;,.；：、\-])([\p{L}\p{N}.\/\\][\p{L}\p{N}_./\\:\-]*?\.(?:mjs|js|cjs|ts|tsx|jsx|json|jsonc|md|markdown|txt|html|css|scss|yml|yaml|xml|toml|ini|env|sh|ps1|bat|py|go|rs|java|sql|svg|vue|svelte))(?::(\d+)(?:(?:\s*[-–]\s*|:)(\d+))?|#L(\d+)(?:-L(\d+))?)(?![\w.\-/])/giu;

/** 抽出「通过性结论」关键词：分组 = positive / negative */
const POSITIVE_RE = /(全部通过|全绿|均通过|测试通过|所有测试通过|检查通过|校验通过|all\s*(tests?\s*)?(passed|green|ok)|passed\b)/i;
const NEGATIVE_RE = /(fail|failed|failure|error(?![-_a-zA-Z0-9]Rate)|未通过|不通过|失败|报错|有错|failing)/i;

const MAX_CITATIONS = 200; // 防失控：单次最多校验 200 条引用

/**
 * 提取文本中所有 citation。
 * @returns {{ raw, file, start, end }[]}
 */
export function extractCitations(text) {
  const src = String(text || "");
  const out = [];
  const seen = new Set();
  let m;
  CITE_RE.lastIndex = 0;
  while ((m = CITE_RE.exec(src)) !== null) {
    const rawFile = m[2] || "";
    // 先判绝对路径（保留原样，交由 checkOne 归类 absolute_path_not_allowed），再剥 `./` 前缀
    const isAbs = path.isAbsolute(rawFile.replace(/\//g, path.sep));
    const file = isAbs ? rawFile.replace(/\\/g, "/") : rawFile.replace(/\\/g, "/").replace(/^\.\/+/, "");
    // :line / :line1-line2 / :line1:line2 / #L / #L-L 统一归并为 start/end
    // 注意：`:line:col`（VS Code 行:列）的 col 不参与行区间，end 取 start 本身
    const start = Number(m[3] ?? m[5] ?? 0);
    let end;
    if (m[3] !== undefined && m[4] !== undefined) {
      end = Number(m[4]); // :line1-line2 或 :line1:line2 行区间
    } else if (m[5] !== undefined && m[6] !== undefined) {
      end = Number(m[6]); // #L5-L9 GitHub 风格行区间
    } else {
      end = start; // :line 或 :line:col —— 列不改变行号
    }
    if (!file || !Number.isFinite(start) || start < 1) continue;
    const key = `${file}:${start}-${end}`;
    if (seen.has(key)) continue; // 去重
    seen.add(key);
    out.push({ raw: m[0].trim(), file, start, end: Number.isFinite(end) && end >= start ? end : start });
    if (out.length >= MAX_CITATIONS) break;
  }
  return out;
}

/**
 * 统计文件真实行数：按 \n 切分后扣除结尾空换行（文件以 \n 结尾时 split 会多出一个空尾巴）。
 */
function countLines(content) {
  if (!content) return 0;
  const parts = content.split(/\r?\n/);
  if (parts.length > 1 && parts[parts.length - 1] === "") parts.pop();
  return parts.length;
}

/**
 * 校验单条引用：
 * - 文件存在（且解析后不逃出 cwd → 防路径穿越）
 * - 绝对路径明确拒绝（含 Windows 盘符与 POSIX 根路径）
 * - 行号 <= 文件总行数（行区间取结束行判定）
 */
function checkOne(cite, cwd) {
  const rel = cite.file;
  if (!rel || rel.includes("\0")) {
    return { cite, ok: false, reason: "invalid_path" };
  }
  // 绝对路径判定必须在剥离 `./` 前缀之前完成（此时 rel 尚未被 extractCitations 改写）
  if (path.isAbsolute(rel) || /^[A-Za-z]:[\\/]/.test(rel)) {
    return { cite, ok: false, reason: "absolute_path_not_allowed" };
  }
  const abs = path.resolve(cwd, rel);
  // 路径穿越：解析结果必须仍在 cwd 内
  const relToCwd = path.relative(cwd, abs);
  if (relToCwd.startsWith("..") || path.isAbsolute(relToCwd)) {
    return { cite, ok: false, reason: "path_traversal" };
  }
  let st;
  try {
    st = fs.statSync(abs);
  } catch {
    return { cite, ok: false, reason: "file_not_found", abs };
  }
  if (!st.isFile()) {
    return { cite, ok: false, reason: "not_a_file", abs };
  }
  let content = "";
  try {
    content = fs.readFileSync(abs, "utf8");
  } catch {
    return { cite, ok: false, reason: "unreadable", abs };
  }
  const lineCount = countLines(content);
  // 单行引用与行区间引用语义一致：结束行超出总行数即越界
  if (cite.start > lineCount || cite.end > lineCount) {
    return { cite, ok: false, reason: "line_out_of_range", totalLines: lineCount, abs };
  }
  return { cite, ok: true, totalLines: lineCount, abs };
}

/**
 * 检查自相矛盾结论：同一段文本同时声称「FAIL/未通过」与「全部通过」。
 * 仅在文本中确实存在不可调和的「失败结论 + 通过结论」并述时告警（warning 级，不参与打回硬判定）。
 * @returns {string[]} warnings
 */
export function checkContradiction(text) {
  const src = String(text || "");
  if (!src) return [];
  const warnings = [];
  const hasPos = POSITIVE_RE.test(src);
  const hasNeg = NEGATIVE_RE.test(src);
  if (hasPos && hasNeg) {
    warnings.push(
      "自相矛盾结论：文本中同时出现「FAIL/未通过/失败」与「全部通过/测试通过」类表述，请人工复核最终结论。"
    );
  }
  return warnings;
}

/**
 * 引用真实性校验主入口（纯本地、零 Token）。
 * @param {string} text   待校验的汇报/总结文本（Markdown）
 * @param {string} cwd    工作目录，引用相对于该目录解析
 * @returns {{ ok, totalChecked, validCount, invalidCitations, warnings }}
 */
export function verifyCitations(text, cwd) {
  const workDir = cwd ? path.resolve(String(cwd)) : process.cwd();
  const citations = extractCitations(text);
  const invalidCitations = [];
  let validCount = 0;

  for (const cite of citations) {
    const r = checkOne(cite, workDir);
    if (r.ok) {
      validCount++;
    } else {
      invalidCitations.push({
        raw: cite.raw,
        file: cite.file,
        line: cite.start,
        endLine: cite.end,
        reason: r.reason,
        ...(r.totalLines !== undefined ? { totalLines: r.totalLines } : {})
      });
    }
  }

  const warnings = checkContradiction(text);
  if (citations.length === 0) {
    warnings.push("文本中未检出任何 file:line 引用；若结论涉及代码改动，建议附上真实文件与行号。");
  }

  return {
    ok: invalidCitations.length === 0,
    totalChecked: citations.length,
    validCount,
    invalidCitations,
    warnings
  };
}

export default verifyCitations;
