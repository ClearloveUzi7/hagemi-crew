<p align="center">
  <img src="./assets/logo.png" width="88" alt="HaGemi Crew Logo" />
</p>

<h1 align="center">哈基米工程队 (HaGemi Crew)</h1>

<p align="center">
  <b>面向 Google Antigravity 桌面端 / IDE 的全链路多模型协作与省流工作台</b>
</p>

<p align="center">
  <b>简体中文</b> | <a href="./README.en.md">English</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Platform-Google%20Antigravity-6366f1?style=flat-square" alt="Google Antigravity Plugin" />
  <img src="https://img.shields.io/badge/Language-中文%20%2F%20English-10b981?style=flat-square" alt="Bilingual" />
  <img src="https://img.shields.io/badge/Theme-Dark%20%26%20Light-f59e0b?style=flat-square" alt="Dark & Light Theme" />
</p>

<p align="center">
  <img src="./assets/theme-hero.jpg" width="760" alt="HaGemi Crew Banner" style="border-radius:12px" />
</p>

---

## 🎯 核心定位

**哈基米工程队 (HaGemi Crew)** 是一体化的多模型协作与省流工作台，覆盖规划、派工、审计、沉淀全流程。集 **五档协作强度调度**、**442 位哈基米智囊与 7 大跨职能大队**、**四生态 Skills 市场**、**Prompt Optimization**、**执行控制台（含 `/swarm` 编排联动）**、**断点续跑 / 自动确认 / 因果回放** 于一体。

把重度文件读写、多文件重构、长日志排查与重复试错交给您自己的外接高性价比模型，主会话只负责拆解与验收——**在主脑侧省下 50%–80% 额度**。

---

## 🧩 六大核心模块

| 模块 | 核心亮点 |
| :--- | :--- |
| **执行控制台** | 三步协同流（意图匹配哈基米 → 只读方案会诊 → 沙箱派工执行）、`autoHeal` 失败自动换模型重试、`🐝 生成编排指令`、`📌 沉淀避坑规则` |
| **模型与协作** | 外接渠道管理、全模型一键测速与移除不通模型、按模型系列/前缀分组挂载到 IDE 菜单、13 个默认角色路由与跨渠道容灾、`⚡ 一键智能分配模型`、六档协作强度、智能省流账本 |
| **哈基米与规则** | **442 位领域哈基米**（含行为纪律 A/B/C/F 测评评分）× **7 大跨职能哈基米大队**，支持一键复制召唤、独立多轮会话、挂载到当前会话，以及 `.agy/rules/rules.json` 避坑规则库 |
| **Skills 市场** | 聚合四生态（Skills / MCP Servers / Workflows / Tools）、`S/A/B` 质量评级筛选、弹窗选指定模型精译、本地收藏、GitHub 自定义仓库导入与本地全局/项目一键扫描装卸 |
| **提示词优化** | 内置同源 Prompt Optimizer（适配深浅双色与中英双语）+ Gemini / Antigravity 专属模板 + 双栏 A/B 对比试跑沙盒，一键流转执行控制台或存为规则 |
| **保障与回放** | 内置断点续跑、`/compact` 压缩后续跑、安全工具自动确认（Auto-Confirm）、全链路 Trace 因果回放与底层能力直通台 |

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

## 🔥 重点特色

### 1. 六档协作强度

在「模型与协作」顶部下拉框随时切换，实时联动 `PreInvocation` 自动派单策略：

| 档位 | 名称 | 触发逻辑与适用场景 |
| :---: | :--- | :--- |
| `0` | **协作关闭** | 完全静默，不注入任何协作提示，全由主会话自行决定 |
| `1` | **智能按需（默认）** | 自动跳过闲聊与短确认；仅命中多文件、重构、排错、审计等复杂意图时提醒派单 |
| `2` | **每轮强制** | 除斜杠命令外每轮强制注入，要求至少拆出一步走外部执行 |
| `3` | **双轨交叉** | 外派执行后，强制再派另一路异构模型或哈基米专家做独立交叉审计 |
| `4` | **无敌约束** | 高强度铁律：禁止主模型包办重活——先由哈基米定方案 → 全量派工执行 → 主会话仅做调度与验收 |
| `5` | **极核零耗** | 极致省流：禁止主脑直接改文件与通读多文件，全部外派执行并先由异构外部模型/哈基米初审，主脑仅负责统筹分配与最终拍板 |

> **省流派单效果**：合理使用档位 1 与档位 4，可把重度读写与长文本生成卸载至外接渠道，为主脑省下 **50%–80%** 主脑额度。

### 2. 智能省流账本

- **时间段筛选**：`24h` 按小时 / `近 7 天` / `近 30 天` / `全部`，并支持自定义起止日期。
- **SVG 双层走势图**：渐变柱状图展示单时段替主脑节省的 Token，折线展示累计省流走势，悬停即可查看明细。
- **周参考额度估算**：基于近 7 天真实卸载 Token 与可调 `周参考基准 (M tok)`，实时换算 `≈ X%` 周参考额度节省。
- **多维下钻**：支持 **按项目汇总**（带占比进度条）与 **按会话明细**，并可一键导出 **CSV 账单**。

### 3. 原生编排器（`/swarm`）混编联动

- 点击执行控制台的 **`🐝 生成编排指令`**，一键生成三段式编排指令：**只读探索 → 外派编码省流 → 哈基米交叉审计与规则沉淀**；
- 编排产生的多路协作会自动在省流账本中**归集**为 `🐝 编排协同` 会话，便于统一核算成本；
- 收尾阶段可一键 **`📌 沉淀避坑规则`**，把本次踩坑经验写入项目规则库，避免重复踩坑。

---

## 📦 安装与一键更新

### 环境要求

- **Google Antigravity** 桌面端 / IDE
- **Node.js `>= 18`**

### 方式一：下载发行版（推荐）

1. 前往 [**Releases**](https://github.com/ClearloveUzi7/stitu-workbench/releases) 下载最新发行包；
2. 解压到 Antigravity 插件目录：
   - **Windows**：`%USERPROFILE%\.gemini\config\plugins\stitu-o-workbench`
   - **macOS / Linux**：`~/.gemini/config/plugins/stitu-o-workbench`
3. 重启 Antigravity，在插件栏或侧边栏打开 **「哈基米工程队」** 即可使用。

### 方式二：从源码构建

```bash
git clone https://github.com/ClearloveUzi7/stitu-workbench.git
cd stitu-workbench
node core/assemble.mjs   # 装配整合后的插件目录 ./plugin
```

将生成的 `plugin/` 目录复制到上述插件目录即可。

### 上手 4 步走

1. **配置外接渠道**：进入 **「模型与协作 → 模型渠道」**，添加本地网关或聚合渠道 API，点击 **`⚡ 全模型测速`** 挑选低延迟模型选用。
2. **一键分配路由**：切到 **「路由与容灾」**，点击 **`⚡ 一键智能分配模型`**，自动为 13 个内置角色配好主备容灾链与思考档位。
3. **选择协作强度**：在顶部下拉框选 **`1 · 智能按需`** 或 **`4 · 无敌约束`** 即可开始省流协作。
4. **一键更新**：在 **「新手教程 → 版本检查与一键更新」** 或右上角 **`⚙ 设置`** 中点击 **`检查更新` / `一键更新`**，同步最新代码与规则。

---

## 💬 问题反馈

- **GitHub Issues**：欢迎在 [Issues](https://github.com/ClearloveUzi7/stitu-workbench/issues) 提交 Bug 报告或功能建议（插件内支持一键附带脱敏环境信息跳转发 Issue）。
- **反馈邮箱**：`adversity_e@proton.me`

---

## 📄 开源协议

本项目基于 [**MIT License**](./LICENSE) 开源发布，允许自由使用、修改与二次分发（请保留原版权与许可声明）。
