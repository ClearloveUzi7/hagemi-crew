<p align="center">
  <img src="./assets/logo.png" width="92" alt="HaGemi Crew Logo" />
</p>

<h1 align="center">哈基米工作队 (HaGemi Crew)</h1>

<p align="center">
  <b>Google Antigravity 桌面端 / IDE 全链路多模型协作与省流工作台</b><br/>
  <sub>多渠道模型挂载 × 五档协作强度 × 442 位哈基米智囊 × 四生态 Skills × 提示词优化 × 断点续跑与因果回放</sub>
</p>

<p align="center">
  <b>简体中文</b> | <a href="./README.en.md">English</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Platform-Google%20Antigravity-6366f1?style=flat-square" alt="Antigravity" />
  <img src="https://img.shields.io/badge/Language-中文%20%2F%20English-10b981?style=flat-square" alt="Bilingual" />
  <img src="https://img.shields.io/badge/Theme-Dark%20%26%20Light-f59e0b?style=flat-square" alt="Theme" />
  <a href="https://github.com/ClearloveUzi7/hagemi-crew/releases"><img src="https://img.shields.io/badge/Release-v1.9.0-3b82f6?style=flat-square" alt="Release" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-22c55e?style=flat-square" alt="License: MIT" /></a>
</p>

<p align="center">
  <img src="./assets/theme-hero.jpg" width="760" alt="HaGemi Crew Banner" />
</p>

---

## ✨ 为什么选择哈基米工作队？

在日常使用 Google Antigravity 时，重度编码、多文件重构、长日志排查和重复试错会迅速消耗主模型（Gemini / Claude）的 `5h + 7d` 配额。**哈基米工作队**把「主脑调度」与「外接高性价比模型执行」深度融合在一个控制台内：

- **主脑省流 50%～80%**：把重度读写、重构、脚本编写与长文本生成交给您自己的外接渠道（本地网关 / 聚合 API），主会话只负责拆解与验收。
- **单插件一体集成**：无需在多个独立插件间来回跳转，6 大核心模块共享同一套主题（深色星空 / 浅色雪花）、中英双语、全局 `Ctrl+K` 命令面板与全插件配置一键迁移。

---

## 🧩 六大核心模块

| 模块 | 核心能力 |
| :--- | :--- |
| **1. 执行控制台** | 三步协同流（意图匹配哈基米 → 只读方案会诊 → 沙箱派工执行）、`autoHeal` 失败自动换模型重试、**`🐝 生成编排指令`**（三段式 `/swarm` 混编流水线）与 **`📌 沉淀避坑规则`** |
| **2. 模型与协作** | 外接渠道管理、全模型一键测速与移除不通模型、按模型系列/前缀分组勾选挂载至 Antigravity 左下角菜单、**13 个默认角色路由与跨渠道容灾**、`⚡ 一键智能分配模型`、**五档协作强度**与**智能省流账本** |
| **3. 哈基米与规则** | 收录 **442 位领域哈基米**（含行为纪律 A/B/C/F 测评评分）× **7 大跨职能哈基米大队**，支持一键复制召唤、独立多轮会话、挂载到当前会话及 `.agy/rules/rules.json` 避坑规则库 |
| **4. Skills 市场** | 聚合多源生态（`Skills` / `MCP Servers` / `Workflows` / `Tools`）、`S/A/B` 质量评级筛选、弹窗选指定模型精译、红心本地收藏、GitHub 自定义仓库导入与本地全局/项目一键扫描装卸 |
| **5. 提示词优化** | 内置同源 Prompt Optimizer（适配深浅色与中英双语）+ Gemini / Antigravity 专属模板 + 双栏 **A/B 对比试跑沙盒**，一键流转执行控制台或存为规则 |
| **6. 保障与回放** | 内置 **断点续跑**、**`/compact` 压缩后续跑**、**安全工具自动确认（Auto-Confirm）**、全链路 Trace 因果回放与底层 20 项能力直通台 |

---

## 📸 插件实景预览

| 1. 执行控制台（Cockpit） | 2. 模型与协作（智能省流账本） |
| :---: | :---: |
| <img src="./assets/screenshots/01-cockpit.png" width="420" alt="Execution Cockpit" /> | <img src="./assets/screenshots/02-models.png" width="420" alt="Models & Ledger" /> |
| **3. 哈基米与规则（442 位智囊）** | **4. Skills 市场（四生态聚合）** |
| <img src="./assets/screenshots/03-experts.png" width="420" alt="HaGemi & Rules" /> | <img src="./assets/screenshots/04-skills.png" width="420" alt="Skills Market" /> |
| **5. 提示词优化（含 A/B 试跑沙盒）** | **6. 保障与回放（断点续跑 & Trace）** |
| <img src="./assets/screenshots/05-prompt.png" width="420" alt="Prompt Optimization" /> | <img src="./assets/screenshots/06-guard.png" width="420" alt="Safeguards & Replay" /> |

---

## 🔥 重点特色亮点

### 1. 五档协作强度（`PreInvocation` 自动派单策略）
在 **「模型与协作」** 顶部下拉框可随时切换以下 5 档强度（实时联动 `PreInvocation` 钩子）：

| 档位 | 名称 | 触发逻辑与适用场景 |
| :---: | :--- | :--- |
| `0` | **协作关闭** | 完全静默，不注入任何协作提示，全由主会话自行决定 |
| `1` | **智能按需（默认）** | 自动跳过闲聊与短确认；仅命中多文件、重构、排错、审计等复杂意图时提醒派单 |
| `2` | **每轮强制** | 除斜杠命令外每轮强制注入，要求至少拆出一步走 `so_worker_execute` / `so_worker_generate` |
| `3` | **双轨交叉** | 外派执行后，强制再派另一路异构模型或哈基米专家做独立交叉审计 |
| `4` | **无敌约束** | 最高铁律：禁止主模型包办重活——先哈基米定方案 → 全量派工执行 → 主会话仅做调度与验收 |

### 2. 智能省流账本（图表 + 时间筛选 + 周额度估算）
- **时间段筛选**：支持 `今天 (24h 按小时)`、`近 7 天`、`近 30 天`、`全部` 及自定义起止日期。
- **SVG 双层走势图**：渐变柱状图展示单时段替主脑节省的 Token，绿色折线展示累计省流走势，悬停即可查看明细。
- **本周省流参考估算**：根据近 7 天真实卸载 Token 与可调 `周参考基准 (M tok)` 实时换算 `≈ X%` 周参考额度节省。
- **多维下钻与导出**：支持 **按项目汇总**（带占比进度条）、**按会话明细**（自动标识 `🐝 编排协同` 多路会话）、**按渠道与模型**，并支持一键导出 **CSV 账单**。

### 3. 原生编排器（`/swarm`）混编联动
- 点击执行控制台 **`🐝 生成编排指令`**，一键生成「只读探索 → 外派编码省流 → 哈基米交叉审计与规则沉淀」的三段式 `/swarm` 编排指令；
- 编排产生的多路协作自动在省流账本中归集为 `🐝 编排协同` 会话，收尾可一键 **`📌 沉淀避坑规则`** 写入项目规则库。

---

## 📦 安装与快速上手

### 环境要求
- **Google Antigravity** 桌面端 / IDE
- **Node.js `>= 18`**

### 方式一：下载发行版安装（推荐）
1. 前往 [**Releases 发行版页面**](https://github.com/ClearloveUzi7/hagemi-crew/releases) 下载最新的 `hagemi-crew-v1.9.0.zip`；
2. 解压到 Antigravity 插件目录：
   - **Windows**：`%USERPROFILE%\.gemini\config\plugins\stitu-o-workbench`
   - **macOS / Linux**：`~/.gemini/config/plugins/stitu-o-workbench`
3. 重启 Antigravity，在插件栏或侧边栏打开 **「哈基米工作队」** 即可使用。

### 方式二：从源码克隆构建
```bash
git clone https://github.com/ClearloveUzi7/hagemi-crew.git
cd hagemi-crew
node core/assemble.mjs   # 装配整合后的插件目录 ./plugin
```
将生成的 `plugin/` 目录复制到上述 `~/.gemini/config/plugins/stitu-o-workbench`（或直接运行 `node spa-sidecar.mjs` 本地启动调试台）。

### 上手 4 步走
1. **配置外接渠道**：进入 **「模型与协作 → 模型渠道」**，添加您的本地网关或聚合渠道 API，点击 **`⚡ 全模型测速`** 挑选低延迟模型「选用」。
2. **一键分配路由**：切到 **「路由与容灾」**，点击 **`⚡ 一键智能分配模型`** 自动为 13 个内置角色配好主备容灾链与思考档位。
3. **选择协作强度**：在顶部下拉框选 **`1 · 智能按需`** 或 **`4 · 无敌约束`** 即可开始省流协作。
4. **一键更新**：在 **「新手教程 → 版本检查与一键更新」** 或右上角 **`⚙ 设置`** 中点击 **`检查更新` / `一键更新`** 同步最新代码。

---

## 💬 问题反馈与交流

- **GitHub Issues**：欢迎在本仓库提交 Bug 报告或功能建议（插件「新手教程」内支持一键附带脱敏环境信息跳转发 Issue）。
- **反馈邮箱**：`adversity_e@proton.me`

---

## 📄 开源协议（License）

本项目基于 [**MIT License**](./LICENSE) 开源发布，允许自由使用、修改与二次分发（请保留原版权与许可声明）。

---

## 🙏 致谢与开源借鉴

**哈基米工作队 (HaGemi Crew)** 的诞生离不开以下优秀开源项目与社区生态的启发与整合，特此鸣谢（本仓库同样以开源精神回馈社区）：
1
- **[antigravity-azure-orbit](https://github.com/A16Nights/antigravity-azure-orbit)** — 外部模型挂载至 Antigravity 客户端菜单的核心实现与灵感来源
- **[antigravity-external-orchestrator](https://github.com/A16Nights/antigravity-external-orchestrator)** — 多模型外接调度、角色容灾路由与因果轨迹记录基础框架
- **[antigravity-skills](https://github.com/rmyndharis/antigravity-skills)** & **[agenticskills.io](https://agenticskills.io/skills)** — Antigravity 专属技能库与多生态 Skills 市场聚合源
- **[Antigravity-agy-cmd](https://github.com/zou172866/Antigravity-agy-cmd)** — CLI 工作流与交互体验参考
- **Prompt Optimizer** — 内置同源提示词结构化编译与优化引擎
