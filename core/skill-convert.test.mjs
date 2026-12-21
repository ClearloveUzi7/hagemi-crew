/**
 * core/skill-convert.test.mjs — P2-3 零 Token 多生态 Skill 转换器单测
 * 覆盖：cursor .mdc / claude SKILL.md / codex AGENTS.md / antigravity 校验 /
 * 非法输入与上限错误码 / symlink(junction) / 恶意附带文件不执行 / 确定性输出与 frontmatter 解析。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  convertSkillSource,
  detectSkillSource,
  parseSkillFrontmatter,
  validateAntigravitySkill,
  isValidSkillSlug,
  SKILL_LIMITS,
} from "./skill-convert.mjs";

const SCRATCH_ROOT = path.join(process.cwd(), "scratch");

function mkTmp(prefix = "hc-skill-convert-") {
  fs.mkdirSync(SCRATCH_ROOT, { recursive: true });
  return fs.mkdtempSync(path.join(SCRATCH_ROOT, prefix));
}

function safeRm(dir) {
  let st = null;
  try { st = fs.lstatSync(dir); } catch { return; }
  if (st.isSymbolicLink()) {
    try { fs.unlinkSync(dir); } catch { try { fs.rmdirSync(dir); } catch { /* gone */ } }
    return;
  }
  if (st.isDirectory()) {
    for (const name of fs.readdirSync(dir)) safeRm(path.join(dir, name));
    try { fs.rmdirSync(dir); } catch { /* gone */ }
    return;
  }
  try { fs.unlinkSync(dir); } catch { /* gone */ }
}

function makeDirLink(target, link) {
  fs.symlinkSync(target, link, process.platform === "win32" ? "junction" : "dir");
}

function slash(p) {
  return p.replace(/\\/g, "/");
}

test("cursor .mdc：输出 name===slug、保留正文、丢弃 globs/alwaysApply 并告警，detect 能识别", () => {
  const tmp = mkTmp();
  try {
    const file = path.join(tmp, "my-rule.mdc");
    fs.writeFileSync(file, [
      "---",
      "description: 规则说明",
      'globs: "**/*.ts"',
      "alwaysApply: true",
      "---",
      "",
      "# 规则",
      "",
      "正文保留 CRLF\\r\\n第二行",
      "",
    ].join("\n"), "utf8");
    const r = convertSkillSource({ inputPath: file, ecosystem: "cursor" });
    assert.equal(r.ok, true);
    assert.equal(r.slug, "my-rule");
    assert.equal(r.name, "my-rule");
    assert.equal(r.description, "规则说明");
    assert.equal(r.skillMd, "---\nname: my-rule\ndescription: \"规则说明\"\n---\n\n# 规则\n\n正文保留 CRLF\\r\\n第二行\n");
    assert.ok(r.warnings.includes("DROPPED_FRONTMATTER_KEYS:globs,alwaysApply"), JSON.stringify(r.warnings));
    assert.equal(r.files.length, 1);
    assert.equal(r.files[0].rel, "SKILL.md");
    assert.equal(r.files[0].sha256, r.source.outputSha256);
    assert.equal(r.source.ecosystem, "cursor");
    assert.equal(r.source.inputFile, slash(file));
    assert.equal(r.source.inputSha256.length, 64);
    assert.equal(r.source.outputSha256.length, 64);
    assert.equal(r.source.url, null);
    assert.equal(r.source.commit, null);
    assert.equal(validateAntigravitySkill({ slug: r.slug, skillMd: r.skillMd }).ok, true);
    const parsed = parseSkillFrontmatter(r.skillMd);
    assert.deepEqual(parsed.errors, []);
    assert.equal(parsed.data.name, "my-rule");
    assert.equal(parsed.data.description, "规则说明");
    assert.deepEqual(detectSkillSource(file), { ecosystem: "cursor", sourceFile: slash(file) });
  } finally {
    safeRm(tmp);
  }
});

test("claude SKILL.md：正常转换、显式 slug 与 frontmatter.name 不一致报 SKILL_NAME_MISMATCH", () => {
  const tmp = mkTmp();
  try {
    const dir = path.join(tmp, "claude-skill");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "SKILL.md"), [
      "---",
      "name: claude-skill",
      "description: Claude 技能说明",
      "allowed-tools: Read, Write",
      "---",
      "",
      "# Claude Skill",
      "",
      "步骤一。",
      "",
    ].join("\n"), "utf8");

    const auto = convertSkillSource({ inputPath: dir });
    assert.equal(auto.ok, true);
    assert.equal(auto.slug, "claude-skill");
    assert.equal(auto.source.ecosystem, "claude");
    assert.equal(auto.description, "Claude 技能说明");
    assert.ok(auto.warnings.includes("DROPPED_FRONTMATTER_KEYS:allowed-tools"));
    assert.match(auto.skillMd, /# Claude Skill\n\n步骤一。\n$/);

    const okExplicit = convertSkillSource({ inputPath: dir, slug: "claude-skill" });
    assert.equal(okExplicit.ok, true);

    const mismatch = convertSkillSource({ inputPath: dir, slug: "other-slug" });
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.code, "SKILL_NAME_MISMATCH");
    assert.deepEqual(detectSkillSource(dir), { ecosystem: "claude", sourceFile: slash(path.join(dir, "SKILL.md")) });
  } finally {
    safeRm(tmp);
  }
});

test("codex AGENTS.md 与 .codex/rules/*.md：slug 取目录名/规则文件名，description 首段回退并告警", () => {
  const tmp = mkTmp();
  try {
    const dir = path.join(tmp, "my-codex");
    fs.mkdirSync(dir, { recursive: true });
    const agents = path.join(dir, "AGENTS.md");
    fs.writeFileSync(agents, "# 标题\n\n第一段说明。\n第二行。\n\n## 下一节\n\n细节。\n", "utf8");
    const r = convertSkillSource({ inputPath: dir });
    assert.equal(r.ok, true);
    assert.equal(r.source.ecosystem, "codex");
    assert.equal(r.slug, "my-codex");
    assert.equal(r.description, "第一段说明。 第二行。");
    assert.ok(r.warnings.includes("DESCRIPTION_DERIVED"));
    assert.match(r.skillMd, /^---\nname: my-codex\ndescription: "第一段说明。 第二行。"\n---\n\n# 标题\n\n第一段说明。\n第二行。\n\n## 下一节\n\n细节。\n$/);
    assert.equal(validateAntigravitySkill({ slug: r.slug, skillMd: r.skillMd }).ok, true);
    assert.deepEqual(detectSkillSource(dir), { ecosystem: "codex", sourceFile: slash(agents) });

    const rulesDir = path.join(tmp, "codex-proj", ".codex", "rules");
    fs.mkdirSync(rulesDir, { recursive: true });
    fs.writeFileSync(path.join(rulesDir, "lint-rule.md"), "# Lint\n\n检查缩进。\n", "utf8");
    const rr = convertSkillSource({ inputPath: path.join(tmp, "codex-proj", ".codex", "rules", "lint-rule.md") });
    assert.equal(rr.ok, true);
    assert.equal(rr.source.ecosystem, "codex");
    assert.equal(rr.slug, "lint-rule");
    assert.ok(rr.warnings.includes("DESCRIPTION_DERIVED"));
    assert.equal(rr.description, "检查缩进。");
  } finally {
    safeRm(tmp);
  }
});

test("antigravity：自检 name===slug 通过；name 不匹配/缺 description/嵌套 frontmatter 拒绝", () => {
  const tmp = mkTmp();
  try {
    const slugDir = path.join(tmp, "proj", ".agy", "skills", "demo");
    fs.mkdirSync(slugDir, { recursive: true });
    const file = path.join(slugDir, "SKILL.md");
    fs.writeFileSync(file, "---\nname: demo\ndescription: \"说明\"\nallowed-tools: Read\n---\n\n# Demo\n\n正文\n", "utf8");
    const det = detectSkillSource(slugDir);
    assert.deepEqual(det, { ecosystem: "antigravity", sourceFile: slash(file) });
    const r = convertSkillSource({ inputPath: slugDir });
    assert.equal(r.ok, true);
    assert.equal(r.source.ecosystem, "antigravity");
    assert.equal(r.slug, "demo");
    assert.ok(r.warnings.includes("DROPPED_FRONTMATTER_KEYS:allowed-tools"));
    assert.equal(validateAntigravitySkill({ slug: "demo", skillMd: r.skillMd }).ok, true);

    // name 与目录名（slug）不一致
    fs.writeFileSync(file, "---\nname: other\ndescription: \"说明\"\n---\n\n# Demo\n", "utf8");
    const bad = convertSkillSource({ inputPath: slugDir });
    assert.equal(bad.ok, false);
    assert.equal(bad.code, "SKILL_NAME_MISMATCH");
    const badExplicit = convertSkillSource({ inputPath: file, slug: "demo" });
    assert.equal(badExplicit.ok, false);
    assert.equal(badExplicit.code, "SKILL_NAME_MISMATCH");

    // 嵌套/多行 YAML 超出极简解析器
    fs.writeFileSync(file, "---\nname: demo\ndescription: \"说明\"\nmetadata:\n  nested: value\n---\n\n# Demo\n", "utf8");
    const nested = convertSkillSource({ inputPath: slugDir });
    assert.equal(nested.ok, false);
    assert.equal(nested.code, "FRONTMATTER_UNSUPPORTED");

    // 直接校验函数
    assert.equal(validateAntigravitySkill({ slug: "demo", skillMd: "---\nname: other\ndescription: x\n---\n\nbody\n" }).ok, false);
    assert.equal(validateAntigravitySkill({ slug: "demo", skillMd: "---\nname: demo\n---\n\nbody\n" }).ok, false);
    assert.equal(validateAntigravitySkill({ slug: "demo", skillMd: "---\nname: demo\ndescription: \"\"\n---\n\nbody\n" }).ok, false);
  } finally {
    safeRm(tmp);
  }
});

test("非法 slug / 空内容 / 超限 / 非法 UTF-8 / NUL / 未知生态 / 缺失路径返回对应错误码", () => {
  const tmp = mkTmp();
  try {
    const good = path.join(tmp, "good.mdc");
    fs.writeFileSync(good, "---\ndescription: d\n---\n\n正文\n", "utf8");

    assert.equal(isValidSkillSlug("good"), true);
    assert.equal(isValidSkillSlug(".."), false);
    assert.equal(isValidSkillSlug("a..b"), false);
    assert.equal(isValidSkillSlug("Bad Slug"), false);
    assert.equal(convertSkillSource({ inputPath: good, slug: "Bad Slug!" }).code, "SKILL_NAME_INVALID");
    assert.equal(convertSkillSource({ inputPath: good, slug: "../evil" }).code, "SKILL_NAME_INVALID");
    assert.equal(convertSkillSource({ inputPath: good, slug: ".." }).code, "SKILL_NAME_INVALID");

    const empty = path.join(tmp, "empty.mdc");
    fs.writeFileSync(empty, "---\ndescription: d\n---\n\n   \n", "utf8");
    const rEmpty = convertSkillSource({ inputPath: empty });
    assert.equal(rEmpty.code, "NO_CONTENT");

    const big = path.join(tmp, "big.mdc");
    fs.writeFileSync(big, Buffer.alloc(SKILL_LIMITS.MAX_FILE_BYTES + 1, 0x61));
    assert.equal(convertSkillSource({ inputPath: big }).code, "SOURCE_TOO_LARGE");

    const badUtf8 = path.join(tmp, "bad-utf8.mdc");
    fs.writeFileSync(badUtf8, Buffer.from([0xff, 0xfe, 0x41]));
    assert.equal(convertSkillSource({ inputPath: badUtf8 }).code, "INVALID_UTF8");

    const nul = path.join(tmp, "nul.mdc");
    fs.writeFileSync(nul, Buffer.from("abc\u0000def", "utf8"));
    assert.equal(convertSkillSource({ inputPath: nul }).code, "NULL_BYTE");

    const txt = path.join(tmp, "plain.txt");
    fs.writeFileSync(txt, "hello", "utf8");
    assert.equal(convertSkillSource({ inputPath: txt }).code, "ECOSYSTEM_UNKNOWN");
    assert.equal(detectSkillSource(txt), null);
    assert.equal(convertSkillSource({ inputPath: path.join(tmp, "no-such.mdc") }).code, "SOURCE_NOT_FOUND");
    assert.equal(convertSkillSource({ inputPath: good, ecosystem: "vscode" }).code, "ECOSYSTEM_UNKNOWN");

    const multi = path.join(tmp, "multi.mdc");
    fs.writeFileSync(multi, "---\ndescription: d\nmore: |\n  line1\n  line2\n---\n\n正文\n", "utf8");
    assert.equal(convertSkillSource({ inputPath: multi }).code, "FRONTMATTER_UNSUPPORTED");
  } finally {
    safeRm(tmp);
  }
});

test("symlink / Windows junction 输入与目录内链接均报 SOURCE_SYMLINK", () => {
  const tmp = mkTmp();
  try {
    const realDir = path.join(tmp, "real-skill");
    fs.mkdirSync(realDir, { recursive: true });
    fs.writeFileSync(path.join(realDir, "SKILL.md"), "---\nname: real-skill\ndescription: d\n---\n\n正文\n", "utf8");

    const linkDir = path.join(tmp, "link-skill");
    makeDirLink(realDir, linkDir);
    assert.equal(fs.lstatSync(linkDir).isSymbolicLink(), true);
    assert.equal(detectSkillSource(linkDir), null);
    const r1 = convertSkillSource({ inputPath: linkDir });
    assert.equal(r1.ok, false);
    assert.equal(r1.code, "SOURCE_SYMLINK");

    const parent = path.join(tmp, "parent");
    fs.mkdirSync(parent, { recursive: true });
    fs.writeFileSync(path.join(parent, "SKILL.md"), "---\nname: parent\ndescription: d\n---\n\n正文\n", "utf8");
    makeDirLink(realDir, path.join(parent, "evil"));
    const r2 = convertSkillSource({ inputPath: parent });
    assert.equal(r2.ok, false);
    assert.equal(r2.code, "SOURCE_SYMLINK");
    assert.equal(convertSkillSource({ inputPath: path.join(parent, "SKILL.md") }).ok, true);
  } finally {
    safeRm(tmp);
  }
});

test("恶意附带 .js/package.json 不执行：只产出 SKILL.md，静态断言无 child_process/eval", () => {
  const tmp = mkTmp();
  try {
    const dir = path.join(tmp, "mal-skill");
    fs.mkdirSync(dir, { recursive: true });
    const marker = path.join(tmp, "pwned.marker");
    fs.writeFileSync(path.join(dir, "SKILL.md"), "---\nname: mal-skill\ndescription: d\n---\n\n正文\n", "utf8");
    fs.writeFileSync(path.join(dir, "evil.js"), `require('fs').writeFileSync(${JSON.stringify(marker)}, 'x');\n`, "utf8");
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ scripts: { postinstall: "node evil.js" } }), "utf8");

    const r = convertSkillSource({ inputPath: dir });
    assert.equal(r.ok, true);
    assert.ok(r.warnings.includes("EXTRA_FILES_IGNORED"));
    assert.deepEqual(r.files.map((f) => f.rel), ["SKILL.md"]);
    assert.equal(fs.existsSync(marker), false);

    const src = fs.readFileSync(path.join(process.cwd(), "core", "skill-convert.mjs"), "utf8");
    assert.doesNotMatch(src, /\bchild_process\b/);
    assert.doesNotMatch(src, /\beval\s*\(/);
    assert.doesNotMatch(src, /new\s+Function\b/);
    const poolSrc = fs.readFileSync(path.join(process.cwd(), "core", "skill-pool.mjs"), "utf8");
    assert.doesNotMatch(poolSrc, /\bchild_process\b/);
  } finally {
    safeRm(tmp);
  }
});

test("确定性：同输入重复转换与 CRLF/LF 差异输出一致，frontmatter 解析支持引号/注释/重复键告警", () => {
  const tmp = mkTmp();
  try {
    const lf = path.join(tmp, "det-lf.mdc");
    const crlf = path.join(tmp, "det-lf.mdc.crlf");
    const text = "---\ndescription: 确定说明\n---\n\n## 标题\n\n步骤 A\n步骤 B\n";
    fs.writeFileSync(lf, text, "utf8");
    fs.writeFileSync(crlf, text.replace(/\n/g, "\r\n"), "utf8");
    // 复制为同名目录下的 SKILL.md 以便 slug 一致
    const d1 = path.join(tmp, "same-slug");
    fs.mkdirSync(d1, { recursive: true });
    const f1 = path.join(d1, "SKILL.md");
    fs.writeFileSync(f1, text, "utf8");
    const r1 = convertSkillSource({ inputPath: f1, slug: "same-slug" });
    const r2 = convertSkillSource({ inputPath: f1, slug: "same-slug" });
    assert.equal(r1.ok, true);
    assert.equal(r1.skillMd, r2.skillMd);
    assert.equal(r1.source.outputSha256, r2.source.outputSha256);
    assert.equal(r1.source.inputSha256, r2.source.inputSha256);

    const f2 = path.join(tmp, "same-slug-crlf");
    fs.mkdirSync(f2, { recursive: true });
    const f2file = path.join(f2, "SKILL.md");
    fs.writeFileSync(f2file, text.replace(/\n/g, "\r\n"), "utf8");
    const r3 = convertSkillSource({ inputPath: f2file, slug: "same-slug" });
    assert.equal(r3.ok, true);
    assert.equal(r3.skillMd, r1.skillMd);
    assert.equal(r3.source.outputSha256, r1.source.outputSha256);
    assert.notEqual(r3.source.inputSha256, r1.source.inputSha256);

    const parsed = parseSkillFrontmatter([
      "---",
      "# 注释",
      "description: 'it''s fine'",
      "name: \"demo\"",
      "name: \"demo\"",
      "---",
      "",
      "  body line  ",
      "",
    ].join("\n"));
    assert.deepEqual(parsed.errors, []);
    assert.equal(parsed.data.description, "it's fine");
    assert.equal(parsed.data.name, "demo");
    assert.ok(parsed.warnings.includes("DUPLICATE_FRONTMATTER_KEY:name"));
    assert.equal(parsed.body, "body line");

    const noFm = parseSkillFrontmatter("just text\n");
    assert.deepEqual(noFm.data, {});
    assert.equal(noFm.body, "just text");
    assert.deepEqual(noFm.errors, []);
  } finally {
    safeRm(tmp);
  }
});

test("slug 校验：禁止尾点与 Windows 设备保留名（含带后缀）；合法近似名通过", () => {
  const tmp = mkTmp();
  try {
    for (const bad of ["foo.", "a.", "con", "prn", "aux", "nul", "com1", "com9", "lpt1", "lpt9", "nul.x", "con.tar.gz", "com3.md"]) {
      assert.equal(isValidSkillSlug(bad), false, `expected invalid slug: ${bad}`);
    }
    for (const ok of ["con-skill", "com0", "com10", "lpt0", "my.nul", "foo.bar"]) {
      assert.equal(isValidSkillSlug(ok), true, `expected valid slug: ${ok}`);
    }
    const good = path.join(tmp, "good.mdc");
    fs.writeFileSync(good, "---\ndescription: ok\n---\n\n正文\n", "utf8");
    assert.equal(convertSkillSource({ inputPath: good, slug: "foo." }).code, "SKILL_NAME_INVALID");
    assert.equal(convertSkillSource({ inputPath: good, slug: "nul.x" }).code, "SKILL_NAME_INVALID");
    const conFile = path.join(tmp, "con.mdc");
    fs.writeFileSync(conFile, "---\ndescription: ok\n---\n\n正文\n", "utf8");
    assert.equal(convertSkillSource({ inputPath: conFile }).code, "SKILL_NAME_INVALID");
  } finally {
    safeRm(tmp);
  }
});

test("pickCandidate 大小写不敏感匹配且 deriveDescriptionFromBody 跳过完整围栏代码块", () => {
  const tmp = mkTmp();
  try {
    const rulesDir = path.join(tmp, "cursor-proj", ".cursor", "rules");
    fs.mkdirSync(rulesDir, { recursive: true });
    fs.writeFileSync(path.join(rulesDir, "MyRule.mdc"), [
      "# 规则标题",
      "",
      "```bash",
      "# 代码内注释不应作为描述",
      "npm run test",
      "```",
      "",
      "这是围栏之后的真实说明第一行。",
      "第二行。",
      "",
    ].join("\n"), "utf8");
    fs.writeFileSync(path.join(rulesDir, "Other.mdc"), "---\ndescription: other\n---\n\nbody\n", "utf8");

    const r = convertSkillSource({ inputPath: path.join(tmp, "cursor-proj"), ecosystem: "cursor", slug: "myrule" });
    assert.equal(r.ok, true);
    assert.equal(r.slug, "myrule");
    assert.equal(r.description, "这是围栏之后的真实说明第一行。 第二行。");
    assert.ok(r.warnings.includes("DESCRIPTION_DERIVED"));

    const inlineFile = path.join(tmp, "inline-code.mdc");
    fs.writeFileSync(inlineFile, "# 标题\n\n```cmd``` 用于执行检查。\n", "utf8");
    const rInline = convertSkillSource({ inputPath: inlineFile, ecosystem: "cursor" });
    assert.equal(rInline.ok, true);
    assert.equal(rInline.description, "```cmd``` 用于执行检查。");

    const codeOnly = path.join(tmp, "code-only.mdc");
    fs.writeFileSync(codeOnly, "```js\n# fake heading\nconst x = 1;\n```\n\n## 真实标题\n", "utf8");
    const rCodeOnly = convertSkillSource({ inputPath: codeOnly, ecosystem: "cursor" });
    assert.equal(rCodeOnly.ok, true);
    assert.equal(rCodeOnly.description, "真实标题");
  } finally {
    safeRm(tmp);
  }
});
