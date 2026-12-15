# 专家线配合改 3 件 · S3 就位记录

> D9 B-12 要求。S3 验收项：expert 3 件就位。
> 就位 = 设计确认 + 位置确认，不改上游源码（SHA-256 锁定不变）。

## 1. 暴露覆写 API

- **能力**：主脑通过 MCP 工具向单插件注入/覆写本地避坑规则（scope + ruleText + fileGlob）
- **接口设计**：单插件新增 MCP 工具 `so_rule_override`，参数 { scope, ruleText, fileGlob, basedOnPromptVersion }
- **存储**：写入 `vendor/agy-agency-agents/rules/override.json`（可控项目路径，不影响上游 SHA-256）
- **就位状态**：设计已定，S5/S6 实现
- **不改上游原因**：agy-agency-agents SHA-256 已锁定（3f9fa67b...），改源码会破坏锁一致性

## 2. public-surface.lock

- **状态**：✅ 已就位（S2 建）
- **路径**：`public-surface.lock.json`
- **内容**：18 工具 + schema hash + skill frontmatter + 64 字符上限
- **验证**：doctor.mjs 检查 PASS

## 3. 降级自述（doctor/health 报每模块可用性）

- **状态**：✅ 已就位（S2 建，S3 扩展）
- **路径**：`doctor.mjs` Module availability 段
- **内容**：4 上游逐模块 status（degraded/available）+ note
- **验证**：doctor.mjs 输出 4 模块可用性

## 验收判定

| 件 | 就位 | 证据 |
|---|---|---|
| 暴露覆写 API | ✅ 设计就位 | 本文档接口定义 |
| public-surface.lock | ✅ 已建 | doctor PASS |
| 降级自述 | ✅ 已建 | doctor Module availability |

**3/3 就位**。
