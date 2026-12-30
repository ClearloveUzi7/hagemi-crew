// 派单轻量约束匹配器（零依赖）
// 从本地 ~/.gemini/config/skills/*\/SKILL.md 与 vendor/agy-agency-agents（若存在）
// 提取候选（Skill / 专家），按 task 文本与 mode 做关键词/标签打分，
// 最多命中 1 位专家 + 1 条高相关 Skill，并输出 <= 600 字符的精炼约束摘要。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_SUMMARY_CHARS = 600;
export const MIN_CONFIDENCE = 0.28;
export const MAX_BULLETS_PER_SECTION = 3;
export const BULLET_MAX_CHARS = 72;

const READ_HEAD_BYTES = 6144;
const SCORE_SATURATION = 6;
const MAX_SCAN_DEPTH = 2;
const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(MODULE_DIR, "../../..");

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "but", "not", "you", "your",
  "our", "all", "any", "can", "will", "should", "into", "then", "than", "them", "its", "use",
  "using", "when", "what", "which", "have", "has", "been", "more", "most", "also", "only", "just",
  "like", "make", "made", "以及", "并且", "然后", "需要", "可以", "这个", "那个", "我们", "你们"
]);

const ACCEPT_HEAD = /(验收|accepted|acceptance|definition of done|done criteria|checklist|标准|验证标准|成功标准)/i;
const FORBID_HEAD = /(禁区|禁忌|禁止事项|红线|不要做|避免|forbid|forbidden|never|avoid|do not|don't|non-?goals?)/i;
const ROLE_HEAD = /(定位|职责|使命|mission|role|目标|边界|概览|overview|scope|when to use|何时使用)/i;

const WRITE_VERB_RE = /(写入|修改文件|改动文件|创建文件|新建文件|删除|重命名|提交|推送|写入磁盘|write_file|edit_file|apply_patch|mkdir|git commit|git push|\brm -|\bmv |\bcp )/i;
const NEGATION_RE = /^(禁止|严禁|不得|不要|不可|切勿|勿|never|do not|don't|avoid|no )/i;

const MODE_HINTS = {
  readonly: "只读 审查 review audit verify 验收 报告 分析",
  edit: "修改 修复 fix 重构 refactor 实现 implement 补丁",
  full: "架构 architecture 设计 design 规划 并行 全套"
};

// 语言信号：用于专家路由时避免跨语言误匹配（如 C++ 头文件命中 Rust 专家）
const RUST_SIGNAL_RE = /(\.rs\b|\bcargo(?:\.toml)?\b|\brustc\b|\bclippy\b|\brustfmt\b|\brust\b|rust\s*(?:工程|语言|模块|代码|项目|重写|重构))/i;
const CPP_SIGNAL_RE = /(\.(?:cpp|cc|cxx|c\+\+|hpp|hh|hxx|h)\b|\bc\+\+\b|\bcpp\b|\bcxx\b|\bclang\+\+\b|\bg\+\+\b|\bcmake\b|\bstd::|\b头文件\b|\bclang\b)/i;
const C_SIGNAL_RE = /(\.(?:c|h)\b|\bc语言\b|\bgcc\b|\bclang\b|\bc\s*语言)/i;

export function detectLanguages(text) {
  const s = String(text || "");
  const langs = new Set();
  if (RUST_SIGNAL_RE.test(s)) langs.add("rust");
  if (CPP_SIGNAL_RE.test(s)) langs.add("cpp");
  if (C_SIGNAL_RE.test(s)) langs.add("c");
  return langs;
}

const indexCache = new Map();

function tokenize(text) {
  const lower = String(text || "").toLowerCase();
  const out = [];
  for (const m of lower.matchAll(/[a-z][a-z0-9+#._-]{1,}/g)) {
    const w = m[0];
    if (w.length >= 2 && !STOP_WORDS.has(w)) out.push(w);
  }
  const runs = lower.match(/[\u4e00-\u9fff]+/g) || [];
  for (const run of runs) {
    if (run.length === 1) {
      out.push(run);
      continue;
    }
    for (let i = 0; i < run.length - 1; i += 1) {
      const bigram = run.slice(i, i + 2);
      if (!STOP_WORDS.has(bigram)) out.push(bigram);
    }
  }
  return out;
}

function parseFrontmatter(raw) {
  const text = String(raw || "").replace(/^\uFEFF/, "");
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return { meta: {}, body: text };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const value = line
      .slice(idx + 1)
      .trim()
      .replace(/^"(.*)"$/s, "$1")
      .replace(/^'(.*)'$/s, "$1");
    if (key) meta[key] = value;
  }
  return { meta, body: text.slice(m[0].length) };
}

function readHead(file, bytes = READ_HEAD_BYTES) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const buf = Buffer.alloc(bytes);
    const n = fs.readSync(fd, buf, 0, bytes, 0);
    return buf.subarray(0, n).toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        /* ignore */
      }
    }
  }
}

function listDirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return [];
  }
}

function listMarkdown(dir, depth = 0, acc = []) {
  if (depth > MAX_SCAN_DEPTH) return acc;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) listMarkdown(full, depth + 1, acc);
    else if (e.isFile() && e.name.toLowerCase().endsWith(".md")) acc.push(full);
  }
  return acc;
}

function firstSentence(text, max = 90) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const cut = clean.match(/^[^。.;；!?！？]{0,200}[。.;；!?！？]?/) || [clean];
  const s = (cut[0] || clean).replace(/[。.;；!?！？]$/, "");
  return s.slice(0, max);
}

function collectSkillCandidates(skillDirs) {
  const out = [];
  for (const root of skillDirs) {
    for (const dir of listDirs(root)) {
      const file = path.join(root, dir.name, "SKILL.md");
      let stat;
      try {
        stat = fs.statSync(file);
      } catch {
        continue;
      }
      if (!stat.isFile()) continue;
      const { meta, body } = parseFrontmatter(readHead(file));
      const name = meta.name || dir.name;
      const description = meta.description || "";
      const tags = String(meta.tags || "").split(/[,，\s]+/).filter(Boolean);
      out.push({
        kind: "skill",
        id: dir.name,
        name,
        description,
        tags,
        path: file,
        bodyExcerpt: body.slice(0, 2000),
        kw: new Set(tokenize([name, dir.name, description, tags.join(" ")].join(" ")))
      });
    }
  }
  return out;
}

function agencyRoots(cwd, explicit) {
  const roots = [];
  if (Array.isArray(explicit) && explicit.length) return explicit.filter(Boolean);
  const bases = [path.join(cwd, "vendor", "agy-agency-agents"), path.join(REPO_ROOT, "vendor", "agy-agency-agents")];
  const bases2 = [
    path.join(cwd, "plugin", "vendor", "agy-agency-agents"),
    path.join(REPO_ROOT, "plugin", "vendor", "agy-agency-agents")
  ];
  for (const base of [...bases, ...bases2]) {
    if (!fs.existsSync(base)) continue;
    roots.push(base);
    for (const sub of ["assets/agency-agents-zh", "assets/agency-agents", "agency-agents-zh", "agency-agents"]) {
      const p = path.join(base, sub);
      if (fs.existsSync(p) && fs.statSync(p).isDirectory()) roots.push(p);
    }
  }
  return [...new Set(roots)];
}

function collectExpertCandidates(expertDirs) {
  const out = [];
  const seen = new Set();
  for (const root of expertDirs) {
    for (const file of listMarkdown(root)) {
      if (seen.has(file)) continue;
      seen.add(file);
      const { meta, body } = parseFrontmatter(readHead(file));
      const id = path.basename(file, ".md");
      const name = meta.name || id;
      const description = [meta.description, meta.descriptionEn].filter(Boolean).join("；");
      const tags = String(meta.tags || meta.vibe || "")
        .split(/[,，\s]+/)
        .filter(Boolean);
      const langText = [name, id, description, tags.join(" ")].join(" ");
      out.push({
        kind: "expert",
        id,
        name,
        description,
        tags,
        path: file,
        bodyExcerpt: body.slice(0, 2000),
        languages: detectLanguages(langText),
        kw: new Set(tokenize(langText))
      });
    }
  }
  return out;
}

export function defaultCandidateRoots(options = {}) {
  const home = options.home || os.homedir();
  const cwd = options.cwd || process.cwd();
  const skillDirs = [...(options.skillDirs || [])];
  const expertDirs = [...(options.expertDirs || [])];
  if (!options.expertDirs && home) skillDirs.push(path.join(home, ".gemini", "config", "skills"));
  if (!options.expertDirs && home) skillDirs.push(path.join(home, ".gemini", "antigravity", "skills"));
  if (!options.expertDirs && cwd) skillDirs.push(path.join(cwd, ".agy", "skills"));
  for (const r of agencyRoots(cwd, options.expertDirs ? [] : null)) expertDirs.push(r);
  return { skillDirs: [...new Set(skillDirs)], expertDirs: [...new Set(expertDirs)] };
}

export function collectCandidates(options = {}) {
  const roots = options.roots || {};
  const resolved =
    options.roots && (roots.skillDirs || roots.expertDirs)
      ? { skillDirs: roots.skillDirs || [], expertDirs: roots.expertDirs || [] }
      : defaultCandidateRoots(options);
  const key = JSON.stringify([resolved.skillDirs, resolved.expertDirs]);
  const cached = indexCache.get(key);
  if (cached) return cached;
  const index = {
    skills: collectSkillCandidates(resolved.skillDirs),
    experts: collectExpertCandidates(resolved.expertDirs)
  };
  indexCache.set(key, index);
  return index;
}

export function clearMatcherCache() {
  indexCache.clear();
}

function scoreCandidate(taskTokens, cand) {
  const nameTokens = new Set(tokenize(`${cand.name} ${cand.id}`));
  let score = 0;
  for (const token of new Set(taskTokens)) {
    if (nameTokens.has(token)) score += 3;
    else if (cand.kw.has(token)) score += 1;
  }
  return score;
}

function confidenceOf(score) {
  if (score <= 0) return 0;
  return Number((score / (score + SCORE_SATURATION)).toFixed(4));
}

function bestCandidate(taskTokens, candidates, { languages } = {}) {
  const taskLangs = languages && languages.size ? languages : null;
  let best = null;
  for (const cand of candidates) {
    if (taskLangs && cand.languages && cand.languages.size) {
      let overlap = false;
      for (const lang of taskLangs) {
        if (cand.languages.has(lang)) { overlap = true; break; }
      }
      if (!overlap) continue; // 任务语言与专家语言明确不重叠时跳过，避免跨语言误匹配
    }
    const confidence = confidenceOf(scoreCandidate(taskTokens, cand));
    if (!best || confidence > best.confidence) best = { cand, confidence };
  }
  if (!best || best.confidence < MIN_CONFIDENCE) return null;
  return best;
}

function stripMarkdown(line) {
  return String(line || "")
    .replace(/^[-*+]\s+/, "")
    .replace(/^\[[ xX]\]\s*/, "")
    .replace(/^\d+[.)]\s+/, "")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isWriteInstruction(line) {
  if (!WRITE_VERB_RE.test(line)) return false;
  if (NEGATION_RE.test(stripMarkdown(line))) return false;
  return true;
}

function extractSections(body, mode) {
  const sections = { role: [], accept: [], forbid: [] };
  const lines = String(body || "").split(/\r?\n/);
  let kind = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^#{1,6}\s+/.test(line)) {
      const head = line.replace(/^#{1,6}\s+/, "");
      if (ACCEPT_HEAD.test(head)) kind = "accept";
      else if (FORBID_HEAD.test(head)) kind = "forbid";
      else if (ROLE_HEAD.test(head)) kind = "role";
      else kind = null;
      continue;
    }
    const isBullet = /^([-*+]|\d+[.)]|\[[ xX]\])\s+/.test(line);
    if (!isBullet || !kind) continue;
    let text = stripMarkdown(line);
    if (!text) continue;
    if (mode === "readonly" && isWriteInstruction(text)) continue;
    text = text.slice(0, BULLET_MAX_CHARS);
    const bucket = sections[kind];
    if (bucket.length < MAX_BULLETS_PER_SECTION && !bucket.includes(text)) bucket.push(text);
  }
  return sections;
}

function clipTotal(text, max = MAX_SUMMARY_CHARS) {
  const chars = [...text];
  if (chars.length <= max) return text;
  const head = chars.slice(0, max - 1).join("");
  const cut = head.lastIndexOf("\n");
  const body = cut > max * 0.5 ? head.slice(0, cut) : head;
  return `${body}…`;
}

export function buildConstraintSummary({ expert, skill, mode = "edit", maxChars = MAX_SUMMARY_CHARS }) {
  if (!expert && !skill) return "";
  const lines = [];
  const tag = [];
  if (expert) tag.push(`专家=${expert.name}(${expert.confidence.toFixed(2)})`);
  if (skill) tag.push(`Skill=${skill.name}(${skill.confidence.toFixed(2)})`);
  lines.push(`[派单约束] ${tag.join(" · ")}`);
  if (mode === "readonly") lines.push("只读任务：不得执行任何写操作/修改文件");

  const parts = [expert, skill].filter(Boolean);
  const merge = { role: [], accept: [], forbid: [] };
  for (const part of parts) {
    const source = part.bodyExcerpt || "";
    const secs = extractSections(source, mode);
    if (!secs.role.length && part.description) secs.role.push(firstSentence(part.description, BULLET_MAX_CHARS));
    for (const k of Object.keys(merge)) {
      for (const item of secs[k]) {
        if (merge[k].length < MAX_BULLETS_PER_SECTION && !merge[k].includes(item)) merge[k].push(item);
      }
    }
  }
  if (merge.role.length) lines.push(`定位: ${merge.role.join("；")}`);
  if (merge.accept.length) lines.push(`验收标准: ${merge.accept.join("；")}`);
  if (merge.forbid.length) lines.push(`禁区: ${merge.forbid.join("；")}`);
  return clipTotal(lines.join("\n"), maxChars);
}

export function matchTaskConstraints(params = {}) {
  const task = String(params.task || "");
  const mode = ["readonly", "edit", "full"].includes(params.mode) ? params.mode : "edit";
  const maxChars = Number(params.maxChars) > 0 ? Number(params.maxChars) : MAX_SUMMARY_CHARS;
  const index = params.candidates || collectCandidates(params);
  const contextFiles = Array.isArray(params.contextFiles)
    ? params.contextFiles.map((f) => (typeof f === "string" ? f : (f?.path || f?.name || ""))).filter(Boolean).join(" ")
    : "";
  const rawTaskText = `${task} ${contextFiles}`;
  // 专家打分只用任务文本与上下文文件路径，不混入模式词（避免 edit 档的「重构」把任务推给 Rust 重构专家）
  const expertTokens = tokenize(rawTaskText);
  const skillTokens = tokenize(`${rawTaskText} ${MODE_HINTS[mode] || ""}`);
  const taskLanguages = detectLanguages(rawTaskText);

  const expertHit = bestCandidate(expertTokens, index.experts || [], { languages: taskLanguages });
  const skillHit = bestCandidate(skillTokens, index.skills || []);

  const toPublic = (hit) =>
    hit
      ? {
          id: hit.cand.id,
          name: hit.cand.name,
          confidence: hit.confidence,
          path: hit.cand.path
        }
      : null;

  const expert = toPublic(expertHit);
  const skill = toPublic(skillHit);
  const summary = buildConstraintSummary({ expert: expertHit ? { ...expert, bodyExcerpt: expertHit.cand.bodyExcerpt, description: expertHit.cand.description } : null, skill: skillHit ? { ...skill, bodyExcerpt: skillHit.cand.bodyExcerpt, description: skillHit.cand.description } : null, mode, maxChars });

  return {
    mode,
    expert,
    skill,
    confidence: Math.max(expert ? expert.confidence : 0, skill ? skill.confidence : 0),
    summary,
    injected: Boolean(summary && (expert || skill))
  };
}

export const matchConstraints = matchTaskConstraints;

export function buildConstraintHint(match) {
  if (!match || !match.injected || !match.summary) return "";
  return match.summary;
}

const STRONG_TIER_RE = /(跨文件|多文件|架构重构|全量重构|并发|死锁|安全审计|认证|鉴权|权限|加密|对抗盲审|金鱼盲审|adversarial|cross[- ]file|security\s+audit|concurrency|race\s+condition|architecture\s+refactor)/i;
const FREE_TIER_RE = /(总结|汇总|翻译|摘要|提炼|记忆整理|grill\s*me|需求对齐|选择题|格式转换|润色|解释|summarize|translate|memory\s+distill|format\s+convert|paraphrase)/i;

/**
 * OmniRoute + CC Switch 思路的前置分层路由：
 * 不等主渠道撞 429 才被动切换，先按任务类型分流到 free / cheap / strong 池。
 */
export function classifyTaskTier({ task = "", mode = "edit", review = false, goldfish = false, profile = "" } = {}) {
  const txt = String(task || "");
  const prof = String(profile || "").toLowerCase();

  if (review || goldfish || prof === "reviewer" || prof === "architect" || STRONG_TIER_RE.test(txt)) {
    return { tier: "strong", preferredPool: "strong", reason: review || goldfish ? "review_or_goldfish" : "high_complexity_signal" };
  }
  if (FREE_TIER_RE.test(txt) || prof === "fast" || prof === "translator" || (mode === "readonly" && txt.length < 400 && !/审查|review|audit|bug|报错/i.test(txt))) {
    return { tier: "free", preferredPool: "free", reason: "lightweight_or_distill_task" };
  }
  return { tier: "cheap", preferredPool: "cheap", reason: "standard_coding_or_test" };
}

export default { matchTaskConstraints, buildConstraintHint, collectCandidates, classifyTaskTier };
