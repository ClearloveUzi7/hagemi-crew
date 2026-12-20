// auto-continue · 模块 B：Fake-green 假绿守卫
// 识别「看起来通过、其实没验证」的假绿特征，供 engine 在续跑判定前拦截、供控制台展示。
// 设计约束：纯函数、零依赖、绝不抛异常（异常输入退化为未命中）。

const MAX_SCAN_CHARS = 200 * 1024;
const MAX_EVIDENCE = 8;

const SEVERITY_RANK = { none: 0, low: 1, medium: 2, high: 3 };

// 逐行即可命中的规则：
//   1) 命令掩盖：把失败吞掉、退出码恒 0、静默忽略错误
//   2) 占位 stub：没实现 / 留坑却算完成
export const FAKE_GREEN_RULES = [
  // --- 1) 命令掩盖 ---
  { id: "mask-or-true", severity: "high", label: "命令用 || true 吞掉失败", re: /\|\|\s*true\b/gi },
  { id: "mask-semicolon-true", severity: "high", label: "命令尾部 ; true 掩盖退出码", re: /;\s*true\b/gi },
  { id: "mask-or-colon", severity: "high", label: "命令用 || : 吞掉失败", re: /\|\|\s*:(?=\s*(?:$|[;&|#)]))/g },
  { id: "mask-or-exit0", severity: "high", label: "失败时强制 exit/return 0", re: /\|\|\s*(?:exit|return)\s+0\b/gi },
  { id: "mask-semicolon-exit0", severity: "high", label: "命令尾部 ; exit 0 恒成功", re: /;\s*exit\s+0\b/gi },
  {
    id: "mask-ps-silentlycontinue", severity: "high",
    label: "PowerShell -ErrorAction SilentlyContinue/Ignore 静默忽略错误",
    re: /-ErrorAction\s+(?:SilentlyContinue|Ignore)\b/gi,
  },
  { id: "mask-ps-ea0", severity: "high", label: "PowerShell -ea 0 静默忽略错误", re: /(?:^|\s)-ea\s+(?:0|SilentlyContinue|Ignore)\b/gi },
  {
    id: "mask-ps-errorpref", severity: "high",
    label: "$ErrorActionPreference 被设为 SilentlyContinue/Ignore",
    re: /\$ErrorActionPreference\s*=\s*['"]?(?:SilentlyContinue|Ignore)\b/gi,
  },
  {
    id: "mask-pass-with-no-tests", severity: "medium",
    label: "使用 --passWithNoTests / --pass-no-tests 让空测试也报绿",
    re: /--pass(?:With)?NoTests\b|--pass-no-tests\b/gi,
  },
  // --- 2) 占位 stub ---
  { id: "stub-todo", severity: "medium", label: "存在 TODO 占位", re: /\bTODO\b/g },
  { id: "stub-fixme", severity: "medium", label: "存在 FIXME 占位", re: /\bFIXME\b/g },
  { id: "stub-placeholder", severity: "medium", label: "存在 placeholder 占位", re: /\bplaceholder\b/gi },
  {
    id: "stub-not-implemented", severity: "high",
    label: "存在未实现桩（NotImplemented / not implemented）",
    re: /NotImplemented(?:Error|Exception)?|not[ \t_-]?implemented\b|unimplemented!\(/gi,
  },
];

// 宣称「已通过 / 全部通过」
const CLAIM_PATTERNS = [
  /(?:全部|所有)?(?:测试|用例|检查)(?:项)?(?:均|都)?(?:已)?通过/g,
  /(?:验证|测试|自检)(?:全部|均已)(?:通过|全绿)/g,
  /全部(?:测试)?(?:均|都)?(?:通过|全绿)/g,
  /(?:已|都|均)全绿/g,
  /\ball\s+(?:the\s+)?tests?\s+(?:pass|passed|are\s+passing|green)\b/gi,
  /\btests?\s+(?:all\s+)?pass(?:ed)?\b/gi,
  /\ball\s+(?:checks?|tests?)\s+(?:are\s+)?green\b/gi,
  /\b\d+\s*\/\s*\d+\s+tests?\s+(?:pass|passed|ok)\b/gi,
];

// 真实测试输出的痕迹（出现任意一条即视为「有测试输出」）
const TEST_OUTPUT_PATTERNS = [
  /[✔✓]/,
  /\bpass\s+[1-9]\d*\b/i,                                     // node:test 汇总 "# pass 12"
  /\b[1-9]\d*\s+passing\b/i,                                 // mocha
  /\b(?:tests?|test files|suites?|assertions?)\b[^\n]{0,24}?\b[1-9]\d*\s+pass(?:ed)?\b/i, // jest / vitest
  /\b[1-9]\d*\s+(?:tests?|checks?|assertions?)\s+(?:pass(?:ed)?|ok)\b/i,
  /^\s*ok\s+\d+\b/m,                                         // TAP
  /#\s*pass\s+[1-9]\d*/i,                                    // TAP / node:test 汇总
];

// 失败痕迹（输出里还挂着失败，却宣称通过）
const FAILURE_PATTERNS = [
  /\b[1-9]\d*\s+(?:failed|failing|failures?)\b/i,
  /\b0\s+passing\b/i,
  /^\s*not ok\s+\d+\b/m,
  /#\s*fail\s+[1-9]\d*/i,
  /\bexit(?:ed)?\s+(?:with\s+)?code\s*[:=]?\s*[1-9]\d*/i,
  /\bFAIL(?:ED)?\b/,
  /[✘✖✗×]/,
];

// 剥离 Markdown 中的说明性示例，避免「介绍功能时写了反引号示例」被误拦：
//   1) 整段代码块（``` 或 ~~~ 围栏，含围栏行本身）
//   2) 行内反引号 `...` 的内容
// 返回剥离后的文本（示例位置以空白占位，保持行号稳定）。
function stripMarkdownSamples(text) {
  try {
    let out = "";
    const lines = String(text).split(/(?<=\n)/); // 保留换行，逐行处理
    let fence = null; // 当前围栏标记（``` 或 ~~~）
    for (const line of lines) {
      const fenceM = /^\s*(```+|~~~+)\s*[^\n]*$/.exec(line);
      if (fence && fenceM && line.trim().startsWith(fence[0])) {
        fence = null;
        out += " ".repeat(line.length);
        continue;
      }
      if (!fence && fenceM) {
        fence = fenceM[1][0].repeat(3);
        out += " ".repeat(line.length);
        continue;
      }
      if (fence) {
        out += " ".repeat(line.length);
        continue;
      }
      // 行内代码：`code`（含多反引号 `` ` `` 变体，取最短配对）
      out += line.replace(/(`+)[\s\S]*?\1/g, (m) => " ".repeat(m.length));
    }
    return out;
  } catch {
    return String(text);
  }
}

// 进程/临时文件清理类命令（搭 SilentlyContinue 是常规防御写法，不是吞测试失败）
const CLEANUP_CMD_PATTERNS = [
  /\b(?:Stop-Process|Kill)\b/i,
  /\b(?:Remove-Item|ri|rm|rmdir|del|erase|taskkill|unlink)\b/i,
  /\$env:TEMP\b|\bTemp\b|\.tmp\b|\.log\b|\.pid\b/i,
];
const SILENT_FLAG_RE = /(?:-ErrorAction\s+(?:SilentlyContinue|Ignore)\b|(?:^|\s)-ea\s+(?:0|SilentlyContinue|Ignore)\b)/i;
// 只读环境探测 cmdlet（PowerShell 常用 Get-Command/Get-Process ... -ErrorAction SilentlyContinue 做存在性探测）
const READONLY_PROBE_CMD_RE =
  /^(?:&\s*)?(?:(?:Microsoft\.PowerShell\.(?:Management|Utility|Core))\\)?(?:Get-Command|Get-Process|Get-Service|Get-Item|Get-ChildItem|Test-Path|Resolve-Path|Get-Module)\b/i;
// 只读探测允许接的只读管道阶段，防止把执行/删除挂到探测后面享受豁免
const READONLY_PIPE_CMD_RE =
  /^(?:Select-String|Select-Object|Where-Object|Sort-Object|Format-Table|Format-List|Out-String|Measure-Object|ConvertTo-Json|ConvertFrom-Json|Test-Path|Resolve-Path|Get-Module)\b/i;

function isCleanupCommand(line) {
  try {
    const s = String(line);
    if (!/-ErrorAction\s+(?:SilentlyContinue|Ignore)/i.test(s)) return false;
    return CLEANUP_CMD_PATTERNS.some((re) => re.test(s));
  } catch {
    return false;
  }
}

/**
 * 是否属于「安全使用 SilentlyContinue/Ignore」的命令：
 * - 只读环境探测（Get-Command/Get-Process/Get-Service/Get-Item/Get-ChildItem/Test-Path/Resolve-Path/Get-Module）
 * - 进程/临时文件清理
 * 但测试/构建命令（npm test、node --test、cargo test、pytest、msbuild 等）上的静默忽略仍严格拦截。
 */
export function isSafeSilentlyContinueCommand(line) {
  try {
    const s = String(line == null ? "" : line).trim();
    if (!SILENT_FLAG_RE.test(s)) return false;
    const segs = s.split(/\s*(?:;|&&|\|\|)\s*/).filter(Boolean);
    let safe = false;
    for (const rawSeg of segs) {
      const seg = rawSeg.trim().replace(/^[({]+\s*/, "");
      if (!SILENT_FLAG_RE.test(seg)) continue;
      if (isCleanupCommand(seg)) {
        safe = true;
        continue;
      }
      const stages = seg.split("|").map((x) => x.trim());
      if (!READONLY_PROBE_CMD_RE.test(stages[0])) return false;
      for (let i = 1; i < stages.length; i++) {
        if (!READONLY_PIPE_CMD_RE.test(stages[i])) return false;
      }
      safe = true;
    }
    return safe;
  } catch {
    return false;
  }
}

function rank(sev) {
  return SEVERITY_RANK[sev] || 0;
}

function clip(s, n = 180) {
  const t = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
}

function lineOf(text, index) {
  if (index == null || index < 0) return "";
  const start = text.lastIndexOf("\n", index) + 1;
  let end = text.indexOf("\n", index);
  if (end < 0) end = text.length;
  return text.slice(start, end).trim();
}

// 返回 [{ match, line }]，每个 pattern 只取第一处，避免重复噪声
function matchPatterns(patterns, text) {
  const out = [];
  for (const p of patterns) {
    const re = new RegExp(p.source, p.flags.includes("g") ? p.flags : p.flags + "g");
    const m = re.exec(text);
    if (m) out.push({ match: m[0], line: lineOf(text, m.index) || clip(m[0]) });
  }
  return out;
}

function collectLines(input) {
  const out = [];
  const text = typeof input.text === "string" ? input.text : String(input.text == null ? "" : input.text);
  for (const raw of text.split(/\r?\n/)) {
    const t = raw.trim();
    if (t) out.push({ source: "text", line: t });
  }
  const cmds = Array.isArray(input.commands) ? input.commands : input.commands ? [input.commands] : [];
  for (const c of cmds) {
    const s =
      typeof c === "string"
        ? c
        : c && typeof c === "object"
          ? String(c.command ?? c.cmd ?? c.script ?? c.CommandLine ?? "")
          : String(c == null ? "" : c);
    for (const raw of s.split(/\r?\n/)) {
      const t = raw.trim();
      if (t) out.push({ source: "command", line: t });
    }
  }
  return out;
}

/**
 * 检测假绿特征。
 * @param {{ text?: string, commands?: Array<string|{command?: string}>, results?: string|string[] }} input
 *   text     —— 模型最后的可见输出（会被逐行扫描掩盖/占位/宣称）
 *   commands —— 最近执行过的命令（可给字符串或 { command } 对象）
 *   results  —— 可选的工具/测试输出（只用于判断「有没有真实测试输出 / 有没有失败」）
 * @returns {{ detected: boolean, reason: string, evidence: string[], severity: "none"|"low"|"medium"|"high", rules: string[] }}
 */
export function detectFakeGreen(input = {}) {
  const empty = { detected: false, reason: "", evidence: [], severity: "none", rules: [] };
  try {
    const opts = input && typeof input === "object" ? input : {};
    let text = typeof opts.text === "string" ? opts.text : String(opts.text == null ? "" : opts.text);
    if (text.length > MAX_SCAN_CHARS) text = text.slice(-MAX_SCAN_CHARS); // 只保留尾部（最近的输出）
    const results = Array.isArray(opts.results)
      ? opts.results.map((r) => String(r == null ? "" : r)).join("\n")
      : typeof opts.results === "string"
        ? opts.results
        : String(opts.results == null ? "" : opts.results);
    const resultsTail = results.length > MAX_SCAN_CHARS ? results.slice(-MAX_SCAN_CHARS) : results;

    const lines = collectLines({ text, commands: opts.commands });
    const hits = [];
    for (const { source, line } of lines) {
      // 抗误报：text 里的反引号/代码块示例是「介绍」，不是真实执行的命令
      const scanTarget =
        source === "text" ? stripMarkdownSamples(line) : line;
      for (const rule of FAKE_GREEN_RULES) {
        rule.re.lastIndex = 0;
        if (rule.re.test(scanTarget)) {
          // 抗误报：进程/临时文件清理命令搭 SilentlyContinue 属常规防御写法
          if (source === "command" && /^mask-ps-(silentlycontinue|ea0)$/.test(rule.id) && (isCleanupCommand(line) || isSafeSilentlyContinueCommand(line))) {
            continue;
          }
          hits.push({ rule: rule.id, severity: rule.severity, label: rule.label, snippet: clip(line), source });
        }
      }
    }

    // 3) 宣称全部通过，却没有真实测试输出（或输出里仍有失败）
    const claims = matchPatterns(CLAIM_PATTERNS, text);
    if (claims.length) {
      const haystack = `${text}\n${resultsTail}`;
      const failures = matchPatterns(FAILURE_PATTERNS, haystack);
      const outputs = matchPatterns(TEST_OUTPUT_PATTERNS, haystack);
      if (failures.length) {
        hits.push({
          rule: "claim-despite-failure", severity: "high",
          label: "输出里仍有失败，却宣称全部通过",
          snippet: `${clip(claims[0].line, 90)} ← 同时出现: ${clip(failures[0].line || failures[0].match, 80)}`,
          source: "text",
        });
      } else if (!outputs.length) {
        hits.push({
          rule: "claim-without-output", severity: "high",
          label: "没有测试输出却宣称全部通过",
          snippet: clip(claims[0].line, 160),
          source: "text",
        });
      }
    }

    if (!hits.length) return empty;

    // 去重（同规则 + 同片段）+ 按严重度排序
    const seen = new Set();
    const uniq = [];
    for (const h of hits) {
      const k = `${h.rule}::${h.snippet}`;
      if (seen.has(k)) continue;
      seen.add(k);
      uniq.push(h);
    }
    const order = new Map(uniq.map((h, i) => [h, i]));
    uniq.sort((a, b) => rank(b.severity) - rank(a.severity) || order.get(a) - order.get(b));

    const severity = uniq.reduce((acc, h) => (rank(h.severity) > rank(acc) ? h.severity : acc), "none");
    const labels = [];
    for (const h of uniq) if (!labels.includes(h.label)) labels.push(h.label);
    const evidence = uniq
      .slice(0, MAX_EVIDENCE)
      .map((h) => `[${h.rule}] ${h.source === "command" ? "cmd: " : ""}${h.snippet}`);
    const rules = [];
    for (const h of uniq) if (!rules.includes(h.rule)) rules.push(h.rule);

    return {
      detected: true,
      reason: labels.slice(0, 3).join("；"),
      evidence,
      severity,
      rules,
    };
  } catch {
    return empty;
  }
}

export default detectFakeGreen;
