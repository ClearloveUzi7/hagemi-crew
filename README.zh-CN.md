<p align="center">
  <img src="./assets/logo.png" width="88" alt="HaGemi Crew Logo" />
</p>

<h1 align="center">哈基米工程队 (HaGemi Crew)</h1>

<p align="center">
  <b>面向 Google Antigravity 桌面端 / IDE 的全链路多模型协作、异构省流与多角色聊天室工作台</b>
</p>

<p align="center">
  <b>简体中文</b> | <a href="./README.md">English</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Platform-Google%20Antigravity-6366f1?style=flat-square" alt="Google Antigravity Plugin" />
  <img src="https://img.shields.io/badge/MCP_Tools-26-8b5cf6?style=flat-square" alt="26 MCP Tools" />
  <img src="https://img.shields.io/badge/Language-中文%20%2F%20English-10b981?style=flat-square" alt="Bilingual" />
  <img src="https://img.shields.io/badge/Theme-Dark%20%26%20Light-f59e0b?style=flat-square" alt="Dark & Light Theme" />
  <a href="https://glama.ai/mcp/servers/ClearloveUzi7/hagemi-crew"><img src="https://glama.ai/mcp/servers/ClearloveUzi7/hagemi-crew/badges/score.svg" alt="hagemi-crew on Glama" /></a>
</p>

<p align="center">
  <img src="./assets/theme-hero.jpg" width="760" alt="HaGemi Crew Banner" style="border-radius:12px" />
</p>

---

## 🎯 核心定位

**哈基米工程队 (HaGemi Crew)** 是面向 **Google Antigravity** 的一体化多模型协作、省流调度与多角色群聊工作台——既能帮你写代码、做架构评审与交叉审计，也能在深夜陪你谈天说地。

- **省流 50%–80%**：把重度文件读写、多文件重构、长日志排查与重复试错卸载给外接高性价比模型，主会话专注统筹与验收；
- **不止是工具，更是活生生的团队**：内置 **442 位领域哈基米 × 7 大跨职能大队** + **全新多模型「💬 哈基米聊天室」**（首轮盲答防附和、异构模型互相 `@` 交锋、13 张双语人格卡含 **🐱 Gemini 猫娘**、L2/L3 长期记忆与跨房间角色记忆）；
- **安全与工程底座拉满**：异构交叉对抗审计（Hakimi Hiss Duel）、Fake-green 假绿守卫、预算硬熔断、断点续跑、安全工具自动确认（CDP 丢脚本 2 秒自愈）、一键全量备份迁移。

### 📦 v2.4.2 AGY Market 页面与发行包完善

- 发行包（`plugin/` 与 `hagemi-crew.tar.gz`）补入 `README.md` / `README.zh-CN.md`、`agy-market.json`、`mcp_config.json`、`sidecars/` 与 `hooks.json`，让 AGY Market 可正确抓取来取中英文概览、侧边栏与 MCP 能力徽章；
- `agy-market.json` 扩充为 10 个分类与 21 个标签（目录展示 8 个标签与 6 张截图），Logo 仍为 `assets/logo.png`；
- 本机插件目录按新规范安装为 `hagemi-crew`（含 `.agy-market-receipt.json`），旧 `stitu-o-workbench` v1.9.0 已备份移出。

### 🛡️ v2.4.1 交叉审计加固

- 对 v2.3.8 → v2.4.0 全部 69 个改动文件（8 大模块）完成交叉审计与两轮独立复审，8 个模块终态均达成 2 名审计员 `APPROVED`；
- **要点修复**：Skills 插件池重挂载去重与 symlink 安全回滚；worktree 沙箱 POSIX 路径归一（保留前导 `/`，正确处理 `./` 与 `/`）；JSON crusher 严格守住 `maxBytes`（计入 `badLines` 后缀与数组包装字节）；`mcp-server` 补齐 `#!/usr/bin/env node` 与 `plugin.json` 版本兜底；并补齐宿主额度、hooks、证据链 / 依赖 / 进度 UI、审计脚本等边界修复与回归用例；
- **发版门禁**：`npm run verify:release` → 单测 376/376、无头 E2E、`agy plugin validate --strict` 全部通过。

### 🆕 v2.4.0 新增能力

- **宿主 5 小时 / 每周额度卡片**（「模型与协作」）：默认只读本地快照，点 **「↻ 刷新宿主额度」** 才实时调用 `agy usage --json`，回填 `gemini-5h / 3p-5h / gemini-weekly / 3p-weekly` 等额度桶；
- **Skills 市场 → 项目插件池**：把 Cursor `.mdc`、规则目录、Claude `SKILL.md`、Codex `AGENTS.md`、Antigravity 技能目录先预览转换、再导入插件池，并可对目标项目一键挂载 / 卸载 / 移除（落到 `.agy/skills`）；
- **派单层升级**：`so_worker_execute` 新增可选 `useWorktree`（从 HEAD 建独立 Git worktree 执行后回贴 patch）与 `dependsOn`（依赖未成功即拦截并返回 `blockedBy`）；运行卡片新增依赖行与证据链行；命令执行留存脱敏证据日志并校验 sha256 / 大小 / 路径边界；
- **长回包自动压缩**：大 JSON 数组 / JSONL 工具回包压到 8,800 B 内并优先保留异常项，元数据带 `fullLogPath` 指向完整落盘原文；
- **后台 hooks 加固**：`cache-guard` 默认改写 `NotificationTimeoutSeconds`（长步骤压到 210s，`>=1800s` 自动置 `IsDaemon:true`）；`read-dedup-guard` 同时匹配 `read_file|view_file`；`idle-wakeup-guard` 默认仅识别记录空转唤醒并零注入放行（`{}`），仅在设置 `HAGEMI_IDLE_BLOCK_VERIFIED=1` 时输出 `block`。
- **离线配额审计**：`node scripts/audit-quota.mjs [transcript.jsonl]` 只读统计缓存命中率与长间隔次数。

---

## 🧩 七大核心模块

| 模块 | 核心亮点 |
| :--- | :--- |
| **💬 哈基米聊天室** *(NEW)* | 多模型异构群聊与纯聊空间：6 套一键开房模板（含「🛋️ 深夜谈天说地」）、**13 张内置双语人格卡（含 🐱 Gemini 猫娘）**、最高 **8,000 字**自定义长人设、双层组合（442 位哈基米 × 独立人格）、首轮盲答 + 自动互评 + **互 `@` 追麦** + **🔥 自己聊 3 轮**、3 档回复字数、附件发文件（自动脱敏）、成员联网在线检测、房间置顶与未读红点、**L2/L3 房间长期记忆 + 跨房间角色记忆**、三层正交评测与 **🎯 5 槽位智能排座**、**🌿 平行宇宙分叉**、**🗳️ 全员结构化投票**、轻量世界书、**🎧 听圆桌播客**、工作区代码/`git diff` 切片、房间 Token 预算进度条与硬刹车、发言触发理由标签、共识一键转执行控制台 / 红队意见入避坑库、主会话 `so_room_*` MCP 防爆上下文联动 |
| **🚀 执行控制台** | 三步协同流（意图匹配哈基米 → 只读方案会诊 → 沙箱派工执行）、`autoHeal` 失败自动换模型重试、异构交叉对抗审计（发现板 + 交叉修复 + 挑战者终审）、`🐝 生成编排指令`（`/swarm` 联动）、`📌 沉淀避坑规则` |
| **⚡ 模型与协作** | 外接渠道管理、全模型一键测速与移除不通模型、按模型系列/前缀分组挂载到 IDE 原生菜单、13 个默认角色路由与跨渠道容灾、`⚡ 一键智能分配模型`、**四档协作强度（0–3 含双语悬浮说明）**、实时刷新智能省流账本 |
| **🎓 哈基米与规则** | **442 位领域哈基米**（含行为纪律 A/B/C/F 测评评分）× **7 大跨职能哈基米大队**，支持一键召唤、独立多轮会话、挂载到当前会话，以及 `.agy/rules/rules.json` 避坑规则库 |
| **🛒 Skills 市场** | 聚合三源（skills.sh / SkillForge / 自定义 GitHub）× 四生态（Skills / MCP Servers / Workflows / Tools）、`S/A/B` 质量评级筛选、卡片分层排版与**一键复制项目地址**、详情弹窗自动加载**主页 README 与 Releases/提交更新记录**（不内置自动翻译，可点按钮用所选模型按需翻译）、弹窗选指定模型精译、本地收藏、GitHub 自定义仓库导入与本地全局/项目一键扫描装卸 |
| **✨ 提示词优化** | 内置同源 Prompt Optimizer（适配深浅双色与中英双语）+ Gemini / Antigravity 专属模板 + 双栏 A/B 对比试跑沙盒，一键流转执行控制台或存为规则 |
| **🛡️ 保障与回放** | 断点续跑、`/compact` 压缩后续跑、安全工具自动确认（CDP 页面重载 2 秒自愈重注）、Fake-green 假绿守卫、预算硬熔断、全链路 Trace 因果回放与 26 项 MCP 能力直通台 |

---

## 🔥 五大核心卖点

### 1. 💬 哈基米聊天室：真正会思考、会互怼、有记忆的多模型群聊
- **防附和三件套**：`debate` / `warroom` 默认开启 **首轮盲答（互不可见）→ 统一揭牌 → 自动互评轮**，彻底杜绝 AI 互相吹捧；支持 **`[PASS]` 观点收敛** 与单成员超时容灾。
- **真正像微信群一样自然**：左右分栏 IM 气泡 + 预留 `avatarUrl` 头像位、`Enter` 秒发（乐观上屏零卡顿，他人回复绝不打断你打字）、`@所有人` 与 `@` 实时自动补全、**哈基米互相 `@` 自动追麦**、**🔥 自己聊 3 轮**、**简短(微信风) / 适中 / 详尽**三档字数控制、**📎 发文件**、房间置顶与红点未读提醒。
- **双层解耦 × 8,000 字长人设**：既可拉「442 位专业哈基米 × 独立人格」开项目评审会，也可直接进「🛋️ 深夜谈天说地」和 **🐱 Gemini 猫娘 / 😏 毒舌损友 / 🍵 深夜茶馆倾听者 / 🌌 脑洞发散派 / 📚 博学杂家** 谈天说地；支持自定义你自己的昵称与人设。
- **模型无关的长期记忆**：房间 L3 共享记忆 + 角色个人小本本 + 跨房间角色全局记忆（`persona-memory.json`）+ L2 往期回顾，**换模型不丢记忆**，且随全插件备份一键迁移。
- **主会话 MCP 省流联动**：主会话可直接调用 `so_room_list / so_room_create / so_room_discuss / so_room_summary / so_room_say` 共 5 个 `so_room_*` 工具，严格执行防爆上下文协议（只返回 **≤ 1,500 字精炼纪要 + `roomId`**）。

### 2. 🎛️ 四档协作强度（0–3 档）
在「模型与协作」顶部随时切换，实时联动 `PreInvocation` 自动派单策略（悬停可见中英双语档位说明）；旧 6 档配置自动归一化（`always/dual → collab`、`invincible/zero-burn → supreme`）。钩子已修复漏注入与内外模型判断写反两处静默失效，外派回传在后端硬截断（2 档 ≤25 行 / 3 档 ≤20 行，完整日志落盘 `run-logs/`）：

| 档位 | 名称 | 触发逻辑与适用场景 |
| :---: | :--- | :--- |
| `0` | **协作关闭** | 完全静默，不注入任何协作提示，全由主会话自行决定 |
| `1` | **智能按需（默认）** | 自动跳过闲聊与短确认；仅命中多文件、重构、排错、审计等复杂意图时提醒派单 |
| `2` | **强力协作** | 主脑定方案与抽查，编码、多文件扫描与异构交叉审计全外派；后端回传硬截断 ≤25 行 |
| `3` | **极核零耗** | 主脑专注定方案、精准派单与对抗性终审；零手写零通读，外派闭环 + ≤20 行硬压缩回传 |

### 3. 📊 实时智能省流账本 & 预算硬熔断
- 约 3.5 秒轻量实时刷新（账本与主会话摘要），完整列表约 14 秒刷新一次；支持 `24h / 近 7 天 / 近 30 天 / 全部` 与自定义起止日期；
- 新增小时聚合账本持久化（`analytics-ledger.json`）：run 索引超过 200 条上限轮转后，旧小时走势与累计统计不再丢失；
- 「记入主会话外接模型」支持运行时补丁探测：若桌面端尚未安装含 `main-session-usage.jsonl` 写入的新版补丁，界面直接提示重跑补丁脚本；
- 聊天室智能分口径：**研讨/辩论室**计入主脑卸载省流，**纯闲聊室**仅记外接消耗不污染省流统计；
- 内置 **按小时 Token 硬上限 + 连续失败熔断阈值**，超限自动停机防烧钱。

### 4. ⚔️ 异构交叉对抗审计（Hakimi Hiss Duel）
- 多路异构模型围绕共享发现板（±5 行指纹去重 + 文件软锁）独立找真 Bug，交叉修复后再由挑战者独立终审（`PASS` / `REJECT_WITH_HISS`），杜绝单模型盲区与幻觉。

### 5. 💾 全插件一键备份与跨电脑迁移
- 在 **「新手教程」** 或右上角 **「⚙ 设置」** 一键导出 `stitu-full-config-*.json`（可选含 Key 或脱敏），一次性打包 **模型渠道、避坑规则、本地偏好、全部聊天室房间、自定义长人设、用户身份与 L2/L3/跨房长期记忆**，换电脑一键无损还原。

### 6. 🩺 渠道级健康分与三级自动灰度降权
- 每个外接渠道维护 20 次滑动窗口健康分（0–100，综合成功率、延迟与连续失败），分为 **健康 / 灰度降权（25% 探活）/ 冷却隔离（90s）** 三级状态机；
- 模型路由与候选选择自动优先健康渠道，灰度渠道按 25% 概率探活择优，避免反复撞到不稳定渠道；渠道卡片内嵌 **SVG 延迟 Sparkline** 与「重置健康分」按钮，接口 `GET /api/orch/health`、`POST /api/orch/health/reset`。

### 7. ⌘K 命令面板、30 秒上手向导、多角色泳道与周报 PNG
- **全局 `Ctrl+K` / `⌘K` 命令面板**：中英双语模糊检索 + 最近使用置顶，一键直达 7 大视角、切换 0–3 协作档位、主题、语言与重新打开向导；
- **30 秒首次上手向导**：仅当未完成向导且外接渠道数为 0 时自动弹出（DeepSeek / OpenRouter / Ollama 预设 → 省流档位 → 立即体验），随时可从命令面板重开；
- **执行控制台多角色任务泳道**：按角色/渠道泳道绘制近期与历史任务时间轴，点击色条可选中对应运行记录；
- **一键导出周报 PNG**：本地 Canvas 生成（零云端上传），自动适配深浅主题，汇总外派任务数、算力分流、预估省额与渠道健康分排行。

---

## 📸 插件实景预览

| 1. 执行控制台（Cockpit） | 2. 模型与协作（智能省流账本） |
| :---: | :---: |
| <img src="./assets/screenshots/01-cockpit.png" width="420" alt="执行控制台" /> | <img src="./assets/screenshots/02-models.png" width="420" alt="模型与协作" /> |
| **3. 哈基米与规则（442 位智囊）** | **4. Skills 市场（四生态聚合）** |
| <img src="./assets/screenshots/03-experts.png" width="420" alt="哈基米与规则" /> | <img src="./assets/screenshots/04-skills.png" width="420" alt="Skills 市场" /> |
| **5. 提示词优化（含 A/B 试跑沙盒）** | **6. 保障与回放（断点续跑 & Trace）** |
| <img src="./assets/screenshots/05-prompt.png" width="420" alt="提示词优化" /> | <img src="./assets/screenshots/06-guard.png" width="420" alt="保障与回放" /> |

---

## 📦 安装与一键更新

### 环境要求
- **Google Antigravity** 桌面端 / IDE
- **Node.js `>= 22.5`**（推荐 **Node.js 24+**，内置 `node:sqlite` 支持长期记忆索引，零外部 npm 运行时依赖）

### 方式一：通过 AGY Market 或 GitHub Releases 安装（推荐）
1. 在 AGY Market 搜索 **哈基米工程队（hagemi-crew）** 一键安装；或前往 [**Releases**](https://github.com/ClearloveUzi7/hagemi-crew/releases/latest) 下载最新发行包 `hagemi-crew.tar.gz`；
2. 如需手动解压，请放到规范插件目录：
   - **Windows**：`%USERPROFILE%\.gemini\config\plugins\hagemi-crew`
   - **macOS / Linux**：`~/.gemini/config/plugins/hagemi-crew`
3. 重启 Antigravity，在插件栏或侧边栏打开 **「哈基米工程队」** 即可使用。

### 方式二：从源码克隆安装
```bash
git clone https://github.com/ClearloveUzi7/hagemi-crew.git
```
将仓库目录放入 Antigravity 插件目录，重启即可。之后可在右上角 **「⚙ 设置」** 或 **「新手教程」** 中自动检查版本并点击 **「⬇ 一键更新」**。

---

## 💬 问题反馈与开源协议

- **GitHub Issues**：[ClearloveUzi7/hagemi-crew/issues](https://github.com/ClearloveUzi7/hagemi-crew/issues)
- **反馈邮箱**：`adversity_e@proton.me`
- **开源协议**：[**MIT License**](./LICENSE)
