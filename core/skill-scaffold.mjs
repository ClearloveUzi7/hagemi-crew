/**
 * core/skill-scaffold.mjs
 * 收窄版「创造模式」（借鉴 DeepSeek Harness 思路但严守安全边界）：
 * - 绝不生成可执行脚本、二进制或本地小工具；
 * - 仅生成纯 Markdown 的标准 SKILL.md 与专家卡，并自动过 frontmatter 与零 Token 确定性质量自检。
 */

import { scanDeterministicQuality, validateSkillFrontmatter } from "./skill-audit.mjs";

function sanitizeSlug(raw, fallback = "custom-skill") {
  const clean = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  return clean || fallback;
}

function toBullets(arr, fallback) {
  const clean = (Array.isArray(arr) ? arr : [])
    .map((x) => String(x || "").trim())
    .filter(Boolean);
  return clean.length ? clean.map((x) => `- ${x}`) : [`- ${fallback}`];
}

/**
 * 生成标准纯 Markdown SKILL.md 并附带零 Token 自检结果。
 */
export function generateSkillMarkdown({
  slug = "",
  name = "",
  description = "",
  workflowStyle = null,
  rules = [],
  forbid = [],
  acceptance = [],
} = {}) {
  const safeSlug = sanitizeSlug(slug || name, "custom-skill");
  const safeName = String(name || safeSlug).trim().slice(0, 64);
  const safeDesc = String(description || `Focused workflow for ${safeName}.`).replace(/\r?\n/g, " ").trim();
  const tagLine = workflowStyle === "workflow:heavy" || workflowStyle === "workflow:minimal"
    ? `tags: [${workflowStyle}]`
    : "";

  const lines = [
    "---",
    `name: ${safeSlug}`,
    `description: "${safeDesc.replace(/"/g, '\\"')}"`,
    ...(tagLine ? [tagLine] : []),
    "---",
    "",
    `# ${safeName}`,
    "",
    "## 执行规则",
    ...toBullets(rules, "先核对真实上下文，按最小改动完成目标。"),
    "",
    "## 禁止事项",
    ...toBullets(forbid, "不得改动无关文件或编造未验证的输出。"),
    "",
    "## 验收标准",
    ...toBullets(acceptance, "相关检查与测试真实通过并给出退出码。"),
    "",
  ];

  const markdown = lines.join("\n");
  const frontmatter = validateSkillFrontmatter(markdown, { slug: safeSlug });
  const quality = scanDeterministicQuality(markdown, { slug: safeSlug, name: safeName });
  return {
    kind: "skill-markdown",
    slug: safeSlug,
    markdown,
    checks: { frontmatter, quality },
    ok: frontmatter.ok && quality.ok,
  };
}

/**
 * 生成标准纯 Markdown 专家卡并附带零 Token 自检结果。
 */
export function generateExpertCardMarkdown({
  id = "",
  name = "",
  role = "",
  specialty = [],
  workflow = [],
  boundaries = [],
  acceptance = [],
} = {}) {
  const safeId = sanitizeSlug(id || name, "custom-expert");
  const safeName = String(name || safeId).trim().slice(0, 64);
  const safeRole = String(role || "专注解决特定工程问题的只读/协作专家").replace(/\r?\n/g, " ").trim();

  const lines = [
    "---",
    `name: ${safeId}`,
    `description: "${safeRole.replace(/"/g, '\\"')}"`,
    "---",
    "",
    `# ${safeName}`,
    "",
    `- **定位**：${safeRole}`,
    "",
    "## 专长领域",
    ...toBullets(specialty, "按任务需求聚焦核心领域。"),
    "",
    "## 工作流程",
    ...toBullets(workflow, "先读现场 → 给最小方案 → 核验结果。"),
    "",
    "## 边界与禁区",
    ...toBullets(boundaries, "不越界改无关模块；缺乏事实时明确标记待确认。"),
    "",
    "## 验收清单",
    ...toBullets(acceptance, "结论附真实代码行号或命令输出证据。"),
    "",
  ];

  const markdown = lines.join("\n");
  const frontmatter = validateSkillFrontmatter(markdown, { slug: safeId });
  const quality = scanDeterministicQuality(markdown, { slug: safeId, name: safeName });
  return {
    kind: "expert-markdown",
    id: safeId,
    markdown,
    checks: { frontmatter, quality },
    ok: frontmatter.ok && quality.ok,
  };
}
