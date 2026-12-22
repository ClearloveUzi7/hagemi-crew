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

## 一句话说清楚：它是干嘛的？

用 Google Antigravity 写代码或聊天时，最肉疼的就是**贵的主模型额度烧太快**、**长任务跑着跑着断掉**、或者**只有一个 AI 只会顺着你说**。

**哈基米工程队（HaGemi Crew）** 就是给 Antigravity 配的一支「会省钱、能干活、还能陪你吹水」的 AI 小队：

- **贵模型动脑，便宜模型搬砖**：把读大文件、批量搜代码、改小模块、跑测试、翻长日志这些体力活，外派给你自己接的便宜模型（如 DeepSeek、OpenRouter 或本地 Ollama），主模型只管出主意和验收。参考省额 **50%–80%**（取决于你配的外接模型和档位）。
- **能认真干活，也能轻松聊天**：内置 **442 位不同分工的 AI 角色（7 大团队）**，还带一个像微信群一样的 **「哈基米聊天室」**——能拉好几个不同模型一起辩论、互相吐槽，也能进「深夜谈天说地」和 **🐱 Gemini 猫娘** 聊到天亮，换模型也不丢记忆。
- **稳一点，别乱烧钱**：预算超标自动刹车、任务断了能接着跑、改代码前自动隔离副本、还有一键打包备份方便换电脑。

---

## 七个版块，各自管什么？

| 版块 | 大白话说明 |
| :--- | :--- |
| **💬 哈基米聊天室** | 像微信群一样拉多个 AI 一起聊：6 种开房模板（含「🛋️ 深夜谈天说地」）、**13 张内置人格卡**（含 🐱 Gemini 猫娘、毒舌损友、茶馆倾听者等）、支持自己写长人设、互相 `@` 接话、盲答辩论防互相吹捧、记住以前聊过的事，还能一键把讨论结论送到控制台去干活 |
| **🚀 执行控制台** | 你的派活中心：按「挑专家 → 先出方案 → 再派工干活」三步走；活干一半失败了会自动换个模型重试，还能让两个不同模型互相挑刺查 Bug，最后把踩过的坑存成规则 |
| **⚡ 模型与协作** | 管你接的外接模型和省钱策略：填 API Key、一键测速踢掉连不上的模型、切换 **0–3 四档省钱力度**、看 **实时省流账本**（含主模型与外接模型横向对比）和每小时预算刹车 |
| **🎓 哈基米与规则** | **442 位专业角色 × 7 大分工团队**（写代码、查 Bug、做设计、审文案全都有），点一下就能叫出来帮忙；还能管理你项目里的「避坑规则库」 |
| **🛒 Skills 市场** | 聚合多个来源的现成技能、插件和工作流：按质量分级筛选、看 README 和更新记录、一键复制项目地址、点一下就能用你选的模型按需翻译说明，并直接装到本地或项目里 |
| **✨ 提示词优化** | 觉得自己提问不够清楚？丢进来帮你改写得更精准，还能左右两栏同时跑 A/B 对比，看哪版回答更好 |
| **🛡️ 保障与回放** | 兜底和复盘：断线自动续跑、防止 AI 谎称「测试过了」、回放每一步干了什么，外加 **26 项底层工具** 的直通面板 |

---

## 🐣 新手 5 分钟上手教程

不用一次搞懂所有功能，按下面 **4 步** 走完就能直接用起来：

### 第 1 步：装好并打开插件
按照页面下方「安装与一键更新」把插件装进 Antigravity 并重启，打开侧边栏的 **「哈基米工程队」**。
- 第一次打开且还没配过外接模型时，会自动弹出 **30 秒上手向导**，跟着点就行。
- 随时按 **`Ctrl+K`（macOS 为 `⌘K`）** 可以唤出快捷搜索框，搜中文或英文都能直接跳到任意页面、切主题、切语言或重开向导。

### 第 2 步：接一个便宜的外接模型（最关键）
1. 进入 **「⚡ 模型与协作」**，填一个你常用的模型渠道（支持 DeepSeek、OpenRouter、本地 Ollama 等 OpenAI 兼容接口）。
2. 点一下 **「测速 / 测试」**，确认能连上、把连不上的模型清理掉。
3. *小提示*：暂时没外接 Key 也能用 **哈基米角色库、提示词优化、Skills 市场** 这些功能，只是外派省钱能力需要接模型后才生效。

### 第 3 步：选一个省钱档位
在 **「模型与协作」** 顶部选一档，随时可改：

| 档位 | 名字 | 适合谁 |
| :---: | :--- | :--- |
| `0` | **协作关闭** | 想完全由 Antigravity 主模型自己干活，不插手 |
| `1` | **智能按需（推荐新手）** | 平时聊天不打扰，只有遇到改多文件、查 Bug、写长东西时才提醒外派 |
| `2` | **强力协作** | 主模型定方案和把关，写代码、扫文件和交叉审查尽量外派，只回传精简结果 |
| `3` | **极核零耗** | 极致省主模型额度：主模型只管拆任务和验收，活几乎全让外接模型干 |

### 第 4 步：挑一个场景直接玩
- **想省钱改代码 / 排查大项目**：直接正常在 Antigravity 里提需求，或进 **「🚀 执行控制台」** 派活；干活时可以在看板和进度卡里盯着步数、耗时和改动。
- **想集思广益 / 辩论方案**：进 **「💬 哈基米聊天室」** 挑个模板开房，打开「首轮盲答」，几个模型各说各的，不互相捧臭脚。
- **想轻松聊聊天 / 摸鱼开脑洞**：直接开「🛋️ 深夜谈天说地」，叫上 🐱 Gemini 猫娘或毒舌损友聊几句。
- **想存一份周报发群里**：在执行控制台点 **「导出周报 PNG」**，纯本地生成，不上传任何数据。

### 常见问题（FAQ）
- **Q：换电脑怎么保留我的配置和聊天记忆？**  
  去 **「新手教程」** 或右上角 **「⚙ 设置」** 点一键导出备份文件（可选是否包含 API Key），到新电脑一键导入即可，模型、规则、聊天室和角色记忆都会一起带走。
- **Q：为什么主模型的「首字 / 均耗时」显示 `—`？**  
  Antigravity 宿主自己的日志里本来就没记首字时间和耗时字段，我们只展示真实能拿到的 token 统计，不瞎猜也不造假；外接模型会有完整实测耗时。
- **Q：怎么控制别烧超预算？**  
  在 **「模型与协作」** 里设好每小时 Token 上限和连续失败熔断阈值，超了会自动停下。
- **Q：这插件会让对话变卡或塞满一堆提示吗？**  
  提示按会话去重，只在需要时出现；如果嫌打扰，把档位调到 `0`（协作关闭）就完全安静了。

---

<details>
<summary><b>🔧 进阶玩家关心的硬核细节（点开查看）</b></summary>

- **异构交叉对抗审计（Hakimi Hiss Duel）**：多个不同模型共享同一份发现板（±5 行指纹去重 + 文件软锁）各自找 Bug，交叉修复后再由挑战者独立终审（`PASS` / `REJECT_WITH_HISS`）。
- **外接执行器隔离与依赖链**：外派修改默认支持 `useWorktree`（从 HEAD 开独立 Git worktree 改完回贴 patch）和 `dependsOn` 前置依赖拦截；结果默认后端压缩回传（2 档 ≤25 行 / 3 档 ≤20 行），完整日志落盘 `run-logs/`。
- **为什么外接主会话建议走外接执行器而不是原生子代理**：如果你本机装了多个钩子插件，原生子代理的路由标记可能不在首条用户消息里，容易触发 409 或静默回落成默认模型；走插件内置的 `so_worker_execute` 直调外接 API，能确定走你配的模型并完整记入省流账本。
- **渠道健康分与灰度降权**：每个外接渠道维护 20 次滑动窗口健康分（0–100），分 **健康 / 灰度降权（25% 探活）/ 冷却隔离（90s）** 三态，附带 SVG 延迟 Sparkline 和一键重置按钮。
- **持久化省流账本**：`analytics-ledger.json` 按小时聚合持久化，即使 run 索引超过 200 条轮转也不会丢历史走势；聊天室按「研讨室计入省流 / 纯闲聊仅记消耗」分口径统计。
- **模型无关的记忆系统**：L2 往期回顾 + L3 房间共享事实 + 角色小本本 + 跨房全局记忆（`persona-memory.json`），换底层模型不丢记忆。
- **主会话 MCP 联动**：提供 5 个 `so_room_*` 工具（`list / create / discuss / summary / say`），强制只回传 ≤1,500 字精炼纪要，防爆上下文。
- **安全兜底**：断点续跑、`/compact` 压缩后续跑、Fake-green 假绿守卫、CDP 页面重载 2 秒自愈重注安全工具自动确认、以及 26 项标准 MCP 工具。

</details>

> 📋 历次版本变更见 [CHANGELOG.md](./CHANGELOG.md)，安装包更新说明见 GitHub Releases。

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
