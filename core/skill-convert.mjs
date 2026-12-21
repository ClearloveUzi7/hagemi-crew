/**
 * core/skill-convert.mjs — 零 Token 多生态 Skill 确定性转换器（P2-3）
 *
 * 设计约束（docs/p2-3-p2-4-interface-review-2026-12-21.md §A）：
 * - 纯文本、零 Token、零网络、零执行：不引入进程执行模块，不做动态求值，不动态 import 第三方文件；
 * - 输入只接受本地路径（文件或目录），读取前做 symlink / realpath 包含检查与大小上限；
 * - 输出只产出 Antigravity 认可的 SKILL.md（frontmatter 仅 name + description，且 name === slug）；
 * - 所有输出确定性：不含时间戳，同样输入得到同样 SKILL.md 与 sha256。
 */
import { readFileSync, readdirSync, lstatSync, realpathSync } from "node:fs";
import { join, resolve, dirname, basename, extname, sep } from "node:path";
import { createHash } from "node:crypto";

export const SKILL_LIMITS = Object.freeze({
  MAX_FILE_BYTES: 256 * 1024,
  MAX_DIR_FILES: 50,
  MAX_DIR_BYTES: 1024 * 1024,
  MAX_FRONTMATTER_BYTES: 64 * 1024,
  MAX_DESCRIPTION_CHARS: 500,
  MAX_CODEX_DESCRIPTION_CHARS: 200,
});

const SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const WIN_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
const ECOSYSTEMS = new Set(["cursor", "claude", "codex", "antigravity"]);

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function normalizeNewlines(text) {
  return String(text ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function normalizeSlash(p) {
  return String(p ?? "").replace(/\\/g, "/");
}

export function isValidSkillSlug(slug) {
  return typeof slug === "string"
    && SLUG_RE.test(slug)
    && !slug.includes("..")
    && !slug.endsWith(".")
    && !WIN_RESERVED_RE.test(slug);
}

function toSlug(raw) {
  return String(raw ?? "").trim().toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-.]+/, "")
    .replace(/[-.]+$/, "");
}

function normalizeEcosystem(raw) {
  const s = String(raw ?? "").trim().toLowerCase();
  return ECOSYSTEMS.has(s) ? s : null;
}

function fail(code, error) {
  return { ok: false, code, error };
}

function taggedError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

function pushWarning(list, code) {
  if (code && !list.includes(code)) list.push(code);
}

function parseScalar(key, raw) {
  const value = raw.trim();
  if (!value) return { error: `empty value for "${key}"` };
  if (value.startsWith("|") || value.startsWith(">")) return { error: `block scalar not supported for "${key}"` };
  if (value.startsWith('"')) {
    if (value.length < 2 || !value.endsWith('"')) return { error: `unterminated double-quoted value for "${key}"` };
    try {
      const parsed = JSON.parse(value);
      if (typeof parsed !== "string") return { error: `non-string value for "${key}"` };
      return { value: parsed };
    } catch {
      return { error: `invalid double-quoted value for "${key}"` };
    }
  }
  if (value.startsWith("'")) {
    if (value.length < 2 || !value.endsWith("'")) return { error: `unterminated single-quoted value for "${key}"` };
    return { value: value.slice(1, -1).replace(/''/g, "'") };
  }
  // 未加引号：允许行内标量（含行内 [..] / {..} 视为不透明字符串）；去掉 YAML 行尾注释
  return { value: value.replace(/\s+#.*$/, "").trim() };
}

/**
 * 极简 YAML frontmatter 解析器：只支持单层 `key: scalar`。
 * 多行块（| / >）、缩进续行/嵌套、未闭合引号等一律返回 FRONTMATTER_UNSUPPORTED。
 * @returns {{ data: Record<string,string>, body: string, warnings: string[], errors: Array<{code:string,message:string}> }}
 */
export function parseSkillFrontmatter(text) {
  const warnings = [];
  const errors = [];
  let src = normalizeNewlines(text);
  if (src.charCodeAt(0) === 0xFEFF) src = src.slice(1);
  const lines = src.split("\n");
  if (lines.length === 0 || lines[0].trim() !== "---") {
    return { data: {}, body: src.trim(), warnings, errors };
  }
  let close = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].trim() === "---") { close = i; break; }
  }
  if (close === -1) {
    errors.push({ code: "FRONTMATTER_UNSUPPORTED", message: "frontmatter is missing closing ---" });
    return { data: {}, body: src.trim(), warnings, errors };
  }
  const fmText = lines.slice(0, close + 1).join("\n");
  if (Buffer.byteLength(fmText, "utf8") > SKILL_LIMITS.MAX_FRONTMATTER_BYTES) {
    errors.push({ code: "FRONTMATTER_UNSUPPORTED", message: "frontmatter exceeds 64 KiB limit" });
    return { data: {}, body: src.trim(), warnings, errors };
  }
  const data = {};
  for (let i = 1; i < close; i += 1) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith("#")) continue;
    if (/^\s/.test(line)) {
      errors.push({ code: "FRONTMATTER_UNSUPPORTED", message: `indented/nested YAML is not supported (line ${i + 1})` });
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) {
      errors.push({ code: "FRONTMATTER_UNSUPPORTED", message: `unsupported frontmatter line ${i + 1}` });
      continue;
    }
    const key = kv[1];
    const lowerKey = key.toLowerCase();
    const parsed = parseScalar(lowerKey, kv[2]);
    if (parsed.error) {
      errors.push({ code: "FRONTMATTER_UNSUPPORTED", message: parsed.error });
      continue;
    }
    const existingKey = Object.keys(data).find((k) => k.toLowerCase() === lowerKey);
    if (existingKey) {
      pushWarning(warnings, `DUPLICATE_FRONTMATTER_KEY:${lowerKey}`);
      delete data[existingKey];
    }
    data[key] = parsed.value;
  }
  return { data, body: lines.slice(close + 1).join("\n").trim(), warnings, errors };
}

function getFmValue(data, keyLower) {
  if (!data || typeof data !== "object") return undefined;
  for (const k of Object.keys(data)) {
    if (k.toLowerCase() === keyLower) return data[k];
  }
  return undefined;
}

function clampText(text, maxChars) {
  const chars = Array.from(String(text ?? ""));
  if (chars.length <= maxChars) return { text: chars.join(""), truncated: false };
  return { text: chars.slice(0, Math.max(0, maxChars - 1)).join("") + "…", truncated: true };
}

function deriveDescriptionFromBody(body) {
  const lines = normalizeNewlines(body).split("\n");
  const collect = (skipHeadings) => {
    const out = [];
    let fenceLen = 0;
    for (const line of lines) {
      const t = line.trim();
      if (fenceLen > 0) {
        const closeMatch = t.match(/^(`{3,})\s*$/);
        if (closeMatch && closeMatch[1].length >= fenceLen) fenceLen = 0;
        continue;
      }
      const openMatch = t.match(/^(`{3,})([^`]*)$/);
      if (openMatch) {
        if (out.length) break;
        fenceLen = openMatch[1].length;
        continue;
      }
      if (!t) { if (out.length) break; continue; }
      if (skipHeadings && t.startsWith("#")) { if (out.length) break; continue; }
      out.push(t);
    }
    return out.join(" ").replace(/\s+/g, " ").trim();
  };
  let text = collect(true);
  if (!text) {
    let fenceLen = 0;
    for (const line of lines) {
      const t = line.trim();
      if (fenceLen > 0) {
        const closeMatch = t.match(/^(`{3,})\s*$/);
        if (closeMatch && closeMatch[1].length >= fenceLen) fenceLen = 0;
        continue;
      }
      const openMatch = t.match(/^(`{3,})([^`]*)$/);
      if (openMatch) { fenceLen = openMatch[1].length; continue; }
      if (/^#{1,6}\s+\S/.test(t)) {
        text = t.replace(/^#{1,6}\s+/, "").trim();
        break;
      }
    }
  }
  return text;
}

function decodeUtf8Strict(buf) {
  const text = buf.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(buf)) return null;
  return text;
}

function isInsideReal(childReal, rootReal) {
  const norm = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
  const c = norm(childReal);
  const r = norm(rootReal);
  return c === r || c.startsWith(r.endsWith(sep) ? r : r + sep);
}

function lstatOrThrow(p) {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
}

function scanDirTree(dirPath) {
  const rootReal = realpathSync(dirPath);
  const files = [];
  let totalBytes = 0;
  const walk = (absDir, relDir) => {
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch (e) {
      throw taggedError("SOURCE_NOT_FOUND", `cannot read directory ${absDir}: ${e.message}`);
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const ent of entries) {
      const abs = join(absDir, ent.name);
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      const st = lstatOrThrow(abs);
      if (!st) continue;
      if (st.isSymbolicLink()) throw taggedError("SOURCE_SYMLINK", `symbolic link/junction is not allowed: ${rel}`);
      if (st.isDirectory()) { walk(abs, rel); continue; }
      if (!st.isFile()) continue;
      if (files.length >= SKILL_LIMITS.MAX_DIR_FILES) {
        throw taggedError("TOO_MANY_FILES", `directory exceeds ${SKILL_LIMITS.MAX_DIR_FILES} files`);
      }
      totalBytes += st.size;
      if (totalBytes > SKILL_LIMITS.MAX_DIR_BYTES) {
        throw taggedError("SOURCE_TOO_LARGE", `directory exceeds ${SKILL_LIMITS.MAX_DIR_BYTES} bytes`);
      }
      const real = realpathSync(abs);
      if (!isInsideReal(real, rootReal)) {
        throw taggedError("SOURCE_OUTSIDE", `file escapes input directory: ${rel}`);
      }
      files.push({ rel: normalizeSlash(rel), abs, size: st.size });
    }
  };
  walk(dirPath, "");
  return { rootReal, files };
}

function pickCandidate(candidates, slug, label) {
  if (!candidates.length) return null;
  if (slug) {
    const target = slug.toLowerCase();
    const hit = candidates.find((f) => basename(f.abs, extname(f.abs)).toLowerCase() === target);
    if (hit) return hit;
  }
  if (candidates.length === 1) return candidates[0];
  throw taggedError("TOO_MANY_FILES", `multiple ${label} candidates; pass a file path or slug`);
}

function pickSourceFromDir(files, ecosystem, slug) {
  const byRel = new Map(files.map((f) => [f.rel.toLowerCase(), f]));
  const pickCursor = () => {
    const rules = files.filter((f) => /^\.cursor\/rules\/[^/]+\.mdc$/i.test(f.rel));
    if (rules.length) return pickCandidate(rules, slug, ".mdc rule");
    const rootMdc = files.filter((f) => /^[^/]+\.mdc$/i.test(f.rel));
    return pickCandidate(rootMdc, slug, ".mdc rule");
  };
  const pickCodex = () => {
    const agents = byRel.get("agents.md");
    if (agents) return agents;
    const rules = files.filter((f) => /^\.codex\/rules\/[^/]+\.md$/i.test(f.rel));
    return pickCandidate(rules, slug, ".codex rule");
  };
  if (ecosystem === "cursor") return pickCursor();
  if (ecosystem === "claude" || ecosystem === "antigravity") return byRel.get("skill.md") || null;
  if (ecosystem === "codex") return pickCodex();
  return null;
}

function detectFromDir(files, dirPath) {
  const skill = files.find((f) => f.rel.toLowerCase() === "skill.md");
  if (skill) {
    const norm = normalizeSlash(dirPath).toLowerCase();
    return { ecosystem: norm.includes("/.agy/skills/") ? "antigravity" : "claude", sourceFile: skill.abs };
  }
  const agents = files.find((f) => f.rel.toLowerCase() === "agents.md");
  if (agents) return { ecosystem: "codex", sourceFile: agents.abs };
  const codexRules = files.filter((f) => /^\.codex\/rules\/[^/]+\.md$/i.test(f.rel));
  if (codexRules.length === 1) return { ecosystem: "codex", sourceFile: codexRules[0].abs };
  const cursorRules = files.filter((f) => /^\.cursor\/rules\/[^/]+\.mdc$/i.test(f.rel));
  if (cursorRules.length === 1) return { ecosystem: "cursor", sourceFile: cursorRules[0].abs };
  const rootMdc = files.filter((f) => /^[^/]+\.mdc$/i.test(f.rel));
  if (rootMdc.length === 1) return { ecosystem: "cursor", sourceFile: rootMdc[0].abs };
  return null;
}

function detectFromFile(absFile, hint) {
  const name = basename(absFile).toLowerCase();
  const norm = normalizeSlash(absFile).toLowerCase();
  if (hint) return { ecosystem: hint, sourceFile: absFile };
  if (name.endsWith(".mdc")) return { ecosystem: "cursor", sourceFile: absFile };
  if (name === "skill.md") {
    return { ecosystem: norm.includes("/.agy/skills/") ? "antigravity" : "claude", sourceFile: absFile };
  }
  if (name === "agents.md") return { ecosystem: "codex", sourceFile: absFile };
  if (name.endsWith(".md") && norm.includes("/.codex/rules/")) return { ecosystem: "codex", sourceFile: absFile };
  return null;
}

/**
 * 识别输入路径所属生态与源文件。
 * @returns {{ ecosystem: string, sourceFile: string } | null}
 */
export function detectSkillSource(inputPath, ecosystemHint) {
  if (!inputPath || typeof inputPath !== "string") return null;
  const hint = normalizeEcosystem(ecosystemHint);
  const abs = resolve(inputPath);
  const st = lstatOrThrow(abs);
  if (!st || st.isSymbolicLink()) return null;
  if (st.isFile()) {
    const hit = detectFromFile(abs, hint);
    return hit ? { ecosystem: hit.ecosystem, sourceFile: normalizeSlash(hit.sourceFile) } : null;
  }
  if (!st.isDirectory()) return null;
  try {
    const { files } = scanDirTree(abs);
    if (hint) {
      const picked = pickSourceFromDir(files, hint, null);
      return picked ? { ecosystem: hint, sourceFile: normalizeSlash(picked.abs) } : null;
    }
    const detected = detectFromDir(files, abs);
    return detected ? { ecosystem: detected.ecosystem, sourceFile: normalizeSlash(detected.sourceFile) } : null;
  } catch {
    return null;
  }
}

/**
 * 校验一个 Antigravity SKILL.md 是否满足硬约束（frontmatter.name === slug，description 非空，正文非空）。
 * @returns {{ ok: boolean, errors: Array<{code:string,message:string}>, warnings: string[] }}
 */
export function validateAntigravitySkill({ slug, skillMd } = {}) {
  const errors = [];
  const warnings = [];
  if (!isValidSkillSlug(slug)) {
    errors.push({ code: "SKILL_NAME_INVALID", message: `invalid skill slug: ${String(slug)}` });
  }
  const text = typeof skillMd === "string" ? normalizeNewlines(skillMd) : "";
  if (!text.trim()) errors.push({ code: "NO_CONTENT", message: "SKILL.md is empty" });
  const fm = parseSkillFrontmatter(text);
  for (const e of fm.errors) errors.push({ code: "FRONTMATTER_UNSUPPORTED", message: e.message });
  for (const w of fm.warnings) pushWarning(warnings, w);
  const name = String(getFmValue(fm.data, "name") ?? "").trim();
  if (!name) errors.push({ code: "SKILL_NAME_MISMATCH", message: "frontmatter.name is missing" });
  else if (name !== slug) errors.push({ code: "SKILL_NAME_MISMATCH", message: `frontmatter.name (${name}) !== slug (${slug})` });
  const desc = String(getFmValue(fm.data, "description") ?? "").trim();
  if (!desc) errors.push({ code: "FRONTMATTER_UNSUPPORTED", message: "frontmatter.description is missing" });
  else if (Array.from(desc).length > SKILL_LIMITS.MAX_DESCRIPTION_CHARS) {
    errors.push({ code: "DESCRIPTION_TOO_LONG", message: `description exceeds ${SKILL_LIMITS.MAX_DESCRIPTION_CHARS} chars` });
  }
  if (!fm.body || !fm.body.trim()) errors.push({ code: "NO_CONTENT", message: "SKILL.md body is empty" });
  const extra = Object.keys(fm.data).filter((k) => {
    const lower = k.toLowerCase();
    return lower !== "name" && lower !== "description";
  });
  if (extra.length) pushWarning(warnings, `DROPPED_FRONTMATTER_KEYS:${extra.join(",")}`);
  return { ok: errors.length === 0, errors, warnings };
}

function droppedKeysWarning(warnings, data, keepKeys, allowedNameForSlug) {
  const dropped = Object.keys(data).filter((k) => {
    const lower = k.toLowerCase();
    if (keepKeys.includes(lower)) return false;
    if (lower === "name" && allowedNameForSlug != null && String(data[k]).trim() === allowedNameForSlug) return false;
    return true;
  });
  if (dropped.length) pushWarning(warnings, `DROPPED_FRONTMATTER_KEYS:${dropped.join(",")}`);
}

/**
 * 把本地 Cursor .mdc / Claude SKILL.md / Codex AGENTS.md 或规则 / Antigravity SKILL.md
 * 确定性转换为 Antigravity SKILL.md（不读写网络、不执行任何输入内容）。
 *
 * @param {{ inputPath: string, ecosystem?: string, slug?: string, sourceMeta?: { url?: string, commit?: string } }} opts
 * @returns {{ ok: true, slug: string, name: string, description: string, skillMd: string, files: Array<{rel:string,content:string,sha256:string,bytes:number}>, warnings: string[], source: object }
 *   | { ok: false, code: string, error: string }}
 */
export function convertSkillSource({ inputPath, ecosystem, slug, sourceMeta } = {}) {
  try {
    if (!inputPath || typeof inputPath !== "string") return fail("SOURCE_NOT_FOUND", "inputPath is required");
    const absInput = resolve(inputPath);
    const inputStat = lstatOrThrow(absInput);
    if (!inputStat) return fail("SOURCE_NOT_FOUND", `source not found: ${absInput}`);
    if (inputStat.isSymbolicLink()) return fail("SOURCE_SYMLINK", `source path is a symbolic link/junction: ${absInput}`);
    const isDir = inputStat.isDirectory();
    if (!isDir && !inputStat.isFile()) return fail("SOURCE_NOT_FOUND", `source is not a file or directory: ${absInput}`);

    let hint = null;
    if (ecosystem != null && String(ecosystem).trim() !== "") {
      hint = normalizeEcosystem(ecosystem);
      if (!hint) return fail("ECOSYSTEM_UNKNOWN", `unknown ecosystem: ${String(ecosystem)}`);
    }
    let explicitSlug = null;
    if (slug != null && String(slug).trim() !== "") {
      explicitSlug = String(slug).trim();
      if (!isValidSkillSlug(explicitSlug)) return fail("SKILL_NAME_INVALID", `invalid skill slug: ${explicitSlug}`);
    }

    let dirFiles = null;
    let sourceFileAbs = null;
    let eco = hint;
    if (isDir) {
      const scanned = scanDirTree(absInput);
      dirFiles = scanned.files;
      if (!eco) {
        const detected = detectFromDir(dirFiles, absInput);
        if (!detected) return fail("ECOSYSTEM_UNKNOWN", "cannot detect skill ecosystem from directory contents");
        eco = detected.ecosystem;
        sourceFileAbs = detected.sourceFile;
      } else {
        const picked = pickSourceFromDir(dirFiles, eco, explicitSlug);
        if (!picked) return fail("SOURCE_NOT_FOUND", `no ${eco} source file found in directory: ${absInput}`);
        sourceFileAbs = picked.abs;
      }
    } else {
      const rootReal = realpathSync(dirname(absInput));
      const fileReal = realpathSync(absInput);
      if (!isInsideReal(fileReal, rootReal)) return fail("SOURCE_OUTSIDE", `source escapes its directory: ${absInput}`);
      if (!eco) {
        const detected = detectFromFile(absInput, null);
        if (!detected) return fail("ECOSYSTEM_UNKNOWN", `cannot detect skill ecosystem for file: ${absInput}`);
        eco = detected.ecosystem;
      }
      sourceFileAbs = absInput;
    }

    const selectedStat = lstatOrThrow(sourceFileAbs);
    if (!selectedStat) return fail("SOURCE_NOT_FOUND", `source file not found: ${sourceFileAbs}`);
    if (selectedStat.isSymbolicLink()) return fail("SOURCE_SYMLINK", `source file is a symbolic link/junction: ${sourceFileAbs}`);
    if (selectedStat.size > SKILL_LIMITS.MAX_FILE_BYTES) {
      return fail("SOURCE_TOO_LARGE", `source file exceeds ${SKILL_LIMITS.MAX_FILE_BYTES} bytes`);
    }
    let buf;
    try {
      buf = readFileSync(sourceFileAbs);
    } catch (e) {
      return fail("SOURCE_NOT_FOUND", `cannot read source file: ${e.message}`);
    }
    if (buf.includes(0)) return fail("NULL_BYTE", "source file contains NUL byte");
    const decoded = decodeUtf8Strict(buf);
    if (decoded == null) return fail("INVALID_UTF8", "source file is not valid UTF-8");
    const sourceText = normalizeNewlines(decoded);

    const fm = parseSkillFrontmatter(sourceText);
    if (fm.errors.length) {
      return fail("FRONTMATTER_UNSUPPORTED", fm.errors.map((e) => e.message).join("; "));
    }
    const warnings = [];
    for (const w of fm.warnings) pushWarning(warnings, w);
    if (dirFiles) {
      const selectedRel = normalizeSlash(dirFiles.find((f) => f.abs === sourceFileAbs)?.rel || "");
      if (dirFiles.some((f) => f.rel !== selectedRel)) pushWarning(warnings, "EXTRA_FILES_IGNORED");
    }

    const body = fm.body.trim();
    if (!body) return fail("NO_CONTENT", "source has no markdown body");
    if (body.includes("\u0000")) return fail("NULL_BYTE", "source body contains NUL byte");

    const data = fm.data;
    const frontName = String(getFmValue(data, "name") ?? "").trim();
    const frontDesc = String(getFmValue(data, "description") ?? "").trim();

    const fallbackBase = isDir ? basename(absInput) : basename(absInput, extname(absInput));
    const parentBase = basename(dirname(sourceFileAbs));
    let slugCandidate = explicitSlug;
    if (!slugCandidate) {
      if (eco === "claude") {
        slugCandidate = toSlug(frontName || fallbackBase);
      } else if (eco === "antigravity") {
        slugCandidate = toSlug(isDir ? basename(absInput) : parentBase);
      } else if (eco === "codex") {
        const lower = basename(sourceFileAbs).toLowerCase();
        slugCandidate = toSlug(lower === "agents.md" ? parentBase : basename(sourceFileAbs, extname(sourceFileAbs)));
      } else {
        slugCandidate = toSlug(fallbackBase);
      }
    }
    if (!isValidSkillSlug(slugCandidate)) return fail("SKILL_NAME_INVALID", `invalid skill slug: ${slugCandidate}`);

    if (eco === "claude" && explicitSlug && frontName && frontName !== explicitSlug) {
      return fail("SKILL_NAME_MISMATCH", `frontmatter.name (${frontName}) !== slug (${explicitSlug})`);
    }
    if (eco === "antigravity") {
      if (!frontName) return fail("SKILL_NAME_MISMATCH", "antigravity SKILL.md requires frontmatter.name");
      if (frontName !== slugCandidate) {
        return fail("SKILL_NAME_MISMATCH", `frontmatter.name (${frontName}) !== slug (${slugCandidate})`);
      }
    }

    const keepKeys = eco === "cursor" ? ["description"] : eco === "codex" ? ["description"] : ["name", "description"];
    droppedKeysWarning(warnings, data, keepKeys, eco === "cursor" ? slugCandidate : null);

    let description = frontDesc;
    if (!description) {
      const derivedRaw = deriveDescriptionFromBody(body) || `Skill ${slugCandidate}`;
      const derivedMax = eco === "codex" ? SKILL_LIMITS.MAX_CODEX_DESCRIPTION_CHARS : SKILL_LIMITS.MAX_DESCRIPTION_CHARS;
      let derived = clampText(derivedRaw.replace(/\s+/g, " ").trim(), derivedMax);
      if (!derived.text) derived = { text: `Skill ${slugCandidate}`, truncated: false };
      description = derived.text;
      pushWarning(warnings, "DESCRIPTION_DERIVED");
      if (derived.truncated) pushWarning(warnings, "DESCRIPTION_TRUNCATED");
    }
    const clamped = clampText(description.replace(/\s+/g, " ").trim(), SKILL_LIMITS.MAX_DESCRIPTION_CHARS);
    description = clamped.text || `Skill ${slugCandidate}`;
    if (clamped.truncated) pushWarning(warnings, "DESCRIPTION_TRUNCATED");

    const skillMd = `---\nname: ${slugCandidate}\ndescription: ${JSON.stringify(description)}\n---\n\n${body}\n`;
    const validation = validateAntigravitySkill({ slug: slugCandidate, skillMd });
    if (!validation.ok) {
      const first = validation.errors[0];
      return fail(first.code, validation.errors.map((e) => e.message).join("; "));
    }

    const outputSha = sha256(skillMd);
    const source = {
      ecosystem: eco,
      inputFile: normalizeSlash(isDir ? sourceFileAbs : absInput),
      inputSha256: sha256(buf),
      outputSha256: outputSha,
      url: sourceMeta && sourceMeta.url ? String(sourceMeta.url) : null,
      commit: sourceMeta && sourceMeta.commit ? String(sourceMeta.commit) : null,
    };
    return {
      ok: true,
      slug: slugCandidate,
      name: slugCandidate,
      description,
      skillMd,
      files: [{
        rel: "SKILL.md",
        content: skillMd,
        sha256: outputSha,
        bytes: Buffer.byteLength(skillMd, "utf8"),
      }],
      warnings,
      source,
    };
  } catch (e) {
    if (e && typeof e.code === "string") return fail(e.code, e.message || String(e));
    return fail("CONVERT_FAILED", e && e.message ? e.message : String(e));
  }
}
