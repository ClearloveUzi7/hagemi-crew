# 更新日志 / Changelog

本文档记录 **哈基米工程队 (HaGemi Crew)** 的版本变更；AGY Market 插件详情页的「更新日志」Tab 仅在检测到新版本时读取 GitHub Releases 正文，因此发版时请同步将对应版本节粘贴至 [GitHub Releases](https://github.com/ClearloveUzi7/hagemi-crew/releases)。

---

## v3.2.1 — 网页副脑全模块打通与登录态探测修复 (2027-01-02)

### 👁 网页副脑（Azure Lens）全控制台联动
- **驾驶舱直连**（`stitu_console.html`、`assets/modules/lens.js`）：新增「👁 网页副脑调研」按钮（`#btn-flow-lens-consult`），可直接将当前任务目标交给 Gemini 网页副脑免费联网/深度调研，并以统一结果弹窗展示。
- **提示词优化试跑**（`stitu_console.html`、`assets/modules/lens.js`）：新增「👁 网页副脑试跑」按钮（`#btn-po-lens-play`），免消耗 API 额度直接在网页副脑中实测优化后的提示词效果。
- **Skills 市场深度解读**（`stitu_console.html`、`assets/modules/lens.js`）：技能详情弹窗新增「👁 网页副脑解读」按钮（`#sm-btn-lens-read`），一键让网页副脑剖析技能用途、适用场景与潜在冲突。
- **聊天室 `/lens` 与免费裁判通道**（`core/routes/chatroom.mjs`、`assets/modules/chatroom-bridge.js`、`assets/chatroom.js`）：
  - 新增 `POST /api/chatrooms/:roomId/lens-reply`，支持常规副脑发言（`👁 网页副脑 (Gemini Web)`）与打擂台免费裁判模式（`👁 网页副脑 · 免费裁判`）；
  - 聊天室输入区新增 `👁 /lens` 快捷按钮并拦截 `/lens` 指令，回复自动写入房间历史流。
- **前端公共桥接**（`assets/modules/lens.js`）：暴露 `window.HaGemiLens`（`askAndShow` / `openResultModal` / `refreshState`），供控制台各模块复用。

### 🐛 问题修复
- **修复网页副脑已登录仍显示「尚未登录」**（`assets/modules/lens.js`、`core/routes/lens.mjs`）：对齐 `inspectAccount()` 实际返回结构（以 `status === 'ready' && hasLoggedInIdentity !== false` 判定登录态，并正确回显 `accountDisplayName` / `detectedEmail` / `accountTier` / `detectedModel`），同时在 `POST /api/lens/accounts/inspect` 响应中补齐派生字段 `loggedIn`。

---

## v3.2.0 — 苍蓝星瞳多账号网页副脑整合、跨渠道工具解包、上下文水位条与宽屏阅读弹窗 (2027-01-02)

### 👁 苍蓝星瞳（Azure Lens）多账号 Gemini 网页副脑融合（方案 B）
- **极简核心引擎（零第三方依赖）**：收编 `A16Nights/antigravity-azure-lens`（MIT）核心后端引擎 14 个模块至 `vendor/azure-lens/lib/`（221 KB，保留原作者 `LICENSE`），舍弃 1MB+ 易碎仿站壳，复用哈基米统一架构。
- **4 个按需 MCP 工具（同进程懒加载、不膨胀宿主 Prefix 预算）**（`core/lens-mcp.mjs`、`mcp-server.mjs`）：
  - `so_lens_ask`：非阻塞后台派单（Deep Research / Google 联网搜索 / 画图 Imagen / 视频 Veo / 音乐 Lyria / Canvas / 本机多文件静默上传），毫秒返回 `runId` 绕开 3 分钟超时；
  - `so_lens_wait`：增量回收后台任务结果（支持 `all` / `any`）；
  - `so_lens_cancel`：主动中止后台任务并释放并发槽位；
  - `so_lens_accounts`：多账号独立浏览器 Profile 槽位管理（`list` / `switch` / `add` / `inspect` / `login` / `stop`）。
- **控制台「👁 网页副脑」面板与 REST 路由**（`core/routes/lens.mjs`、`assets/modules/lens.js`、`stitu_console.html`）：支持多账号槽位管理、真实浏览器弹窗登录（不绕过登录/2FA/人机验证）、状态探测、快速调研试跑台与后台任务监控查看全文。

### 🔧 同步上游 `external-orchestrator` `v1.10.x` 核心增强
- **跨渠道工具包装自动解包与 IDE 别名对齐**（`vendor/external-orchestrator/lib/worker-tools.mjs`）：新增 `normalizeWorkerToolCall`，自动循环解包代理包装层（`DeferExecuteTool`、`run_mcp`、`exec_tools`、`mcp_openai_tools_*`、`functions.*`），安全对齐常见 IDE 别名（`Read`/`Edit`/`Write`/`Glob`/`Grep`/`LS`/`Shell`）与参数字段并清洗 `<no value>` 占位路径；映射后仍 100% 遵守模式权限、写域与只读安全门。
- **会话上下文水位进度条**（`vendor/external-orchestrator/lib/context-window.mjs`、`core/routes/orch.mjs`、`assets/modules/models-ledger.js`）：按模型族自动匹配上下文窗口上限，监控台每张卡片实时展示绿/琥珀/红三段水位条与精确百分比。
- **会话卡片宽屏独立阅读弹窗（`⛶ 放大`）**（`assets/modules/models-ledger.js`）：一键弹出 96%×92%（最高 1380px）宽屏阅读窗口，支持「全部展开 / 全部折叠」、`Esc`/遮罩关闭，打开期间自动暂停轮询刷新不跳动。

### 🧪 质量与门禁
- 新增 `core/lens-mcp.test.mjs` 与 `core/upstream-eo-sync.test.mjs`，官网 `index.html` 注册工具数同步为 `30`（`site-sync` 全绿），`e2e-console-smoke --strict` 11/11 通过。

---

## v3.1.0 — 聊天室指令与打擂台升级、Skills 市场流式极速简介、使用状态与更新时间徽章 (2027-01-02)

### 💬 聊天室协同升级（从纯讨论室 → 指挥部）
- **斜杠指令与快捷动作条**（`core/chatroom-commands.mjs`、`core/routes/chatroom.mjs`、`assets/chatroom.js`）：支持 `/grill`（3–5 题默认推荐项对齐）、`/spec`（导出 `ToSpec` 规格书）、`/ticket`（垂直切片并行单）、`/verify`（红队 `goldfish` 盲审）、`/arena`（打擂台）、`/dispatch`（直接派单执行），输入区一键呼出。
- **聊到干一键 Worktree 派单**（`POST /api/chatrooms/:roomId/dispatch`）：助手消息栏新增 `🚀 派单` 按钮，直接调起 `worker_execute(useWorktree: true)` 真实改代码，并自动将含分支、退出码与摘要的 `🚀 执行回执` 卡片回贴到聊天室（只产 Diff 与验证报告，合入由人确认）。
- **打擂台模式 (`arena`) 与管家按需路由 (`boss_dispatch`)**（`core/chatroom-store.mjs`、`core/chatroom-engine.mjs`）：
  - 新增 `MODE_PRESETS.arena`（首轮盲写 + `pickArenaJudge()` 优先选跨厂商裁判）及 2 个一键开房模板 `tpl-arena`（打擂台竞技场）、`tpl-boss-hub`（管家指挥群），模板总数扩至 8 个；
  - `selectSpeakers()` 新增 `boss_dispatch` 策略，按复杂度仅点名 1–2 位最相关成员发言，避免全员刷屏与空耗 Token。
- **输入区待发消息队列**：回合进行中发送的新消息自动进入 `#cr-queue-bar` 待发队列；上轮成功自动续发，失败或中止时自动暂停队列防止盲发。

### ⚡ Skills 市场极速简介、使用状态与新鲜度提醒
- **流式早停 + SSE 逐张推送，彻底修复「简介获取中...」卡死**（`core/routes/skills.mjs`、`assets/modules/skills.js`）：
  - 移除前端 `_hydratingSkillDescs` 死锁，改为单调代次 + `AbortController`，重新搜索立即中止旧拉取；
  - 新增 `GET /api/skills/descs/stream`（SSE）：磁盘缓存命中首帧 `batch` 秒返，未命中项 12 并发回源、每完成 1 张立刻推给前端渲染；
  - 后端改用 `body.getReader()` 读到 `</head>` 且提取完整 `<meta name="description">` 后即刻 `cancel()`，省掉约 90% HTML/RSC 传输；单页超时收紧至 3.8s、加同 `id` 单飞去重；空结果缓存 TTL 从 24 小时缩至 5 分钟；
  - 缺英文空卡排第一梯队优先出字，无公开简介时友好提示「暂无公开简介，点击卡片可查看 SKILL.md」。
- **技能最近使用状态徽章**（`GET/POST /api/skills/usage`、`skill-usage.json`）：
  - 在市场卡片与本地已安装列表中展示：`正在用`（已激活在当前会话规则中）、`今天用过`、`昨天用过`、`N 天前用过`，超过 30 天未用不显示；注入/送入控制台/送入提示词优化后原地秒更。
- **技能更新时间与过时提醒**：
  - 复用 GitHub Star 查询顺手采集 `pushedAt / updatedAt`（零额外请求，缓存 7 天），本地已装技能优先读 frontmatter `updatedAt / updated` 兜底文件 `mtime`；
  - 卡片展示 `🕒 今天更新` / `N天前更新` / `N个月前更新` / `N年前更新`，超过 180 天切琥珀色提醒，超过 1 年标出 `· 较久未更新`。

### 🔧 质量与验证
- 修复官网 `index.html` `data-fact="version"` 与主版本号同步（`site-sync` 门禁全绿）。
- 新增 `core/chatroom-commands.test.mjs`、`core/skills-session-inject.test.mjs`（SSE 流式简介、使用状态与更新时间用例）及 `scripts/e2e-console-smoke.mjs` 对应路由 mock，全部单测与 `e2e-console-smoke --strict` 11/11 通过。

---

## v2.4.10 — PreInvocation 按会话节流瘦身与 X-Ray 断崖计数修复 (2026-12-23)

- **Hook 节流降本**（`vendor/external-orchestrator/hooks/pre-invocation.mjs`）：将全局单键 `lastKey` 升级为按 `conversationId` 隔离的 `byCid` 原子持久化状态（7 天 TTL / 200 条 LRU）。首轮、档位/路线/渠道签名变更、距上次完整注入 ≥ 28 步时发完整版；距上次提醒 ≥ 7 步时发 ≤50 字短锚点；中间步与同一步重复调用静默跳过；`异构复核判词协议` 同轮仅发一次。`readUncollectedRuns()` 待收割后台结果与工作台注入规则永不节流。
- **X-Ray 计数对齐**（`core/context-xray.mjs`、`assets/modules/orch-xray.js`）：新增 `cacheDropsTotal` 字段，顶部胶囊显示真实总断崖数（不再被列表上限 10 截断而与底部建议冲突），兼容旧缓存。
- **单测补齐**：`reinforce-4tier.test.mjs` 与 `context-xray.test.mjs` 新增节流周期、多会话隔离、后台结果永不节流与 `cacheDropsTotal` 用例。

## v2.4.9 — 多路交叉审计 P1/P2 安全加固、规则防降级与双语补齐 (2026-12-23)

### 🛡️ 安全加固与关键修复（基于 6 路独立交叉审计）
- **P1 · 本地代理防 DNS rebinding 与跨站 CSRF**（`core/spa-proxy.mjs`）：`/api/*` 校验 `Host` 属回环地址且带 `Origin` 时须同源；`isWithinDir` 接入 `realpathSync` 防符号链接越界；`getChatroomBundle` 缓存 Promise 消除并发多 SQLite 句柄竞态，`stop()` 清空缓存。
- **P1 · `router.mjs` 异常路径与只读预设加固**：`catch` 内 `emitEvent('worker-failure')` 包裹 `try/catch` 防二次 reject；`security-audit` 预设改为仅允许显式 `mode: 'readonly'`；发送上游 RPC 前统一剥除 `_preflight*` / `_healedRetry` / `noMemoryRecall` 内部控制字段。
- **P1 · `skills.js` 高危导入确认防异步绕过与防死锁**：`renderPoolPreview(r, reqInputPath)` 绑定请求侧路径指纹，`risk === 'high'` 始终渲染确认框。
- **P1/P2 · `orch.mjs` 路由边界与状态码加固**：`/verify-citations` 校验 `body.cwd` 为无 NUL 绝对路径；`/xray` 路由层白名单校验 `sessionId`；`/run-reasoning` 将 `send()` 移出 `try` 防双写；`/provider/toggle|delete` 校验非空 `pid`；`/runs/archive|unarchive|delete` 校验 `Array.isArray(ids)`；`/breaker/reset` 校验 `all === true` 或显式 `id`；`/routing/auto-assign` 的 `timeoutMs` 夹取 `[1000, 30000]`。
- **P2 · 已升级项目规则防覆盖降级**（`core/worker-memory-recall.mjs`）：同任务再次失败时，拒绝把已升级为 `anchor / 0.85` 的项目规则降级覆写回 `episodic / 0.55`（补单测）。
- **P2 · `context-xray.mjs` / `orch-xray.js` / `store.mjs`**：修复 `unescapePbtxtString` 转义顺序、`xray-cache.json` 原子 `.tmp`+`renameSync` 写入；补齐 `s.id` 空值保护、`runXray` `reqSeq` 防乱序覆盖、toggle 失败回滚、面板初始 `open` 自动加载；`thoughtPreview` 改为 code point 安全截断与 `Array.isArray` 兜底。
- **i18n 双语补齐**：向 `assets/modules/i18n.js` 补入 `v2.4.6–v2.4.8` 缺失的 18 条英文翻译词条。

---

## v2.4.8 — 全仓审计 P0/P1/P2 修复与低内存日志读取 (2026-12-22)

### 🐛 Bug 修复
- **P0 · 修复「✨ 优化任务指令」死按钮**（`assets/modules/cockpit.js`）：将错误的 `#flow-intent` 改为 `#flow-task`，移除硬编码 `'local-gateway'` 与 `'cn/deepseek-v4.1-flash'`，改为自动回退首个已启用渠道。
- **P0 · 修复 `/swarm` 编排指令忽略已选专家**（`assets/modules/models-ledger.js`）：将错误的 `#flow-expert-slug` 改为 `#flow-slug`。
- **P1 · 移除多处硬编码 `'local-gateway'` 默认渠道**（`experts.js`、`cockpit.js`、`models-ledger.js`、`core/routes/orch.mjs`、`core/routes/prompt.mjs`、`core/routes/skills.mjs`）：未指定渠道时自动选用首个已启用渠道。
- **P1 · `model-compare.mjs` 改为分块流式读取**（`StringDecoder('utf8')` + 256 KB 分块）：避免 54 MB 活跃 `transcript.jsonl` 更新时一次性读入内存阻塞主线程。
- **P1 · 补齐切后台暂停轮询**（`assets/chatroom.js`、`assets/modules/models-ledger.js`、`assets/modules/system-ops.js`）：补加 `document.hidden` 保护。
- **P2 · 中文思考过程 UTF-8 安全截断**（`core/routes/orch.mjs`、`vendor/external-orchestrator/lib/store.mjs`）：按 Unicode code point 累计字节截断，避免超 12 KB 时末尾出现乱码。
- **P2 · 浅色模式进度条底槽**（`assets/modules/models-ledger.js`）：`rgba(255,255,255,0.06)` 改为 `var(--border)`。

---

## v2.4.7 — 执行监控标题对齐、X 光按项目分栏/缓存曲线、记忆候选与安全阻断 (2026-12-22)

### ✨ 体验与闭环升级
- **执行监控 & 实时执行看板统一**（`core/routes/orch.mjs` + `assets/modules/models-ledger.js`）：`/state` 与 `/live-board` 共用 `taskTitle` 提取逻辑，两边主标题均显示任务名（`providerId : model` 移至副行）；历史详情里的 `派发：` 改为 `来源：`，避免误看成正在派单。
- **Token X 光项目分栏、改名标题、搜索与曲线图**（`core/context-xray.mjs` + `assets/modules/orch-xray.js`）：
  - 只读读取 `conversation_summaries.db`（`node:sqlite` `{ readOnly: true }`，修复纳秒时间戳溢出 `CAST(... AS TEXT)`）与 `annotations/*.pbtxt` 改名标题，按项目折叠分栏（如 `反重力工作区`、`思图黑体`、`临时`），与客户端项目顺序一致；
  - 支持 `?q=` 后端检索（按项目名 / 会话名 / ID），旧后端进程自动前端兜底分组；
  - 新增 `cacheCurve` 内联 SVG 双折线图（上下文 Token、缓存命中率 % 与断崖红点标注）。
- **批次 1 收尾 · 失败经验沉淀与规则升级**（`core/worker-memory-recall.mjs` + `core/router.mjs`）：`so_worker_execute` 失败自动沉淀去重后的低权重 `episodic` 候选经验；控制台新增「派单避坑记忆与失败候选」面板（自动召回开关 + 一键升级为 `anchor` 项目规则）。
- **批次 4 收尾 · 高危阻断与内联卸载**（`assets/modules/skills.js`）：转换预览展示 `securityAudit` 风险徽章与命中行明细，高危项须勾选二次确认才允许导入插件池；预算条 Top 5 芯片新增内联 `×` 卸载按钮。

---

## v2.4.6 — 项目记忆召回、Token X 光体检、动态路由与 Skill 预算/安全体检 (2026-12-22)

### ✨ 五批次架构与体验升级
- **批次 1 · 项目记忆自动召回**（`core/worker-memory-recall.mjs` + `core/router.mjs`）：`so_worker_execute` 派工前自动召回当前项目或全局 `anchor/knowledge/structural` 规则，严格隔离跨项目/私密/闲聊，UTF-8 安全截断（≤900 字符 / ≤1,800 字节），浅拷贝防重派重复注入。
- **批次 2 · 会话 Token X 光体检**（`core/context-xray.mjs` + `assets/modules/orch-xray.js`）：只读流式 `readline` 扫描，按 `<SYSTEM_MESSAGE>` 子块透明归因（含 `hagemi-crew` 自身），统一 UTF-8 字节占比口径，读取前 16 KB 同步真实会话标题，按 `{ size, mtimeMs }` 缓存。
- **批次 3 · 实测数据驱动动态路由**（`core/roi-engine.mjs` + `core/model-probe.mjs`）：`CNY/USD` 与 `cachedInputPer1M` 统一折算为 `USD/1M` 实测单价，加入小样本贝叶斯平滑与任务画像动态加权，保留原有健康分层、25% 灰度探活与 `quarantined` 尾队列兜底。
- **批次 4 · Skill 预算与静态安全体检**（`core/skill-audit.mjs` + `core/routes/skill-pool.mjs`）：扫描全局与项目 4 个 Skill 目录（`realpathSync` 去重 + `lstatSync` 识别 symlink + 多行 YAML `description` 统计），新增 53,200 字符预算仪表盘与静态安全扫描（代码块示例降级中危）。
- **批次 5 · 前端减负与 UI 修复**：修复 Skills 市场卡片右侧溢出（`.grid-2/3/4/6` 改 `minmax(0, 1fr)`）；归档清理 11 个 `.bak-*` 文件；新增 `assets/modules/ui-store.js`、独立拆出 `assets/modules/orch-xray.js`，补齐 `i18n.js` 英文词表。

---

## v2.4.5 — Skills 市场升级五源聚合、多语言译中与通俗文档更新 (2026-12-22)

### ✨ Skills 市场升级为五源聚合
- **新增 `google/skills`**（Apache 2.0）：官方 Google 产品与技术技能库（直读 `index.json`，自动识别 `skills/<group>/<name>/SKILL.md` 嵌套路径，6 小时本地缓存 + jsDelivr/GitHub Raw 双源回退，直出 A 级与「Google 官方」徽章）。
- **新增 `sickn33/agentic-awesome-skills`**（MIT）：3,899+ 社区技能集合（直读 `skills_index.json`，6 小时本地缓存 + 双源回退，按检索词相关性排序、保留风险标签 `risk` 与「Awesome」徽章）。
- **原有源同步升级**：`rmyndharis/antigravity-skills` 缓存迁移至用户数据目录 `DESC_CACHE_DIR`（不污染插件安装目录，仍兼容旧缓存），移除写死的 `stars: 2318` 改由 `repo-stars.json` 真实刷新；`POST /api/skills/install` 与 `GET /api/skills/readme` 支持自动回查新源嵌套 `SKILL.md` 路径。
- **多语言按需自动译中**：`translateItems()` 提示词放宽至任意非中文源语言（含西班牙语等），继续按「`id + 原文`」哈希缓存——上游描述变动自动重翻，未配置外接渠道时不消耗宿主额度。
- **单测与门禁**：新增 `core/skills-sources.mjs` 与 `core/skills-sources.test.mjs`（6/6 通过），已登记至 `package.json` 与 `scripts/verify-all.mjs`。

### 📖 文档同步
- 包含 `6f9f2df` 的 `README.md` / `README.zh-CN.md` / `index.html` 通俗化改写与新手 3 步上手指南，随本次发行包一并推送给 AGY Market 用户。

---

## v2.4.4 — 子代理派单策略、模型对比时间范围统一与实况看板重设计 (2026-12-22)

### ✨ 新功能与交互升级
- **子代理派单策略可配置（`subagentRoute`）**：在「模型与协作」顶部新增 `⇄ 优先外接执行器 / ⇄ 按任务自动分流 / ⇄ 允许原生子代理` 三档切换（默认 `worker`）；`supreme`（极核零耗）档位强制锁定为 `worker`；`pre-invocation.mjs` 提示词已瘦身并更新为最新静默回落口径，不增加 MCP schema 预算。
- **「按渠道与模型」时间范围统一**：`core/model-compare.mjs` 记录 `minTs / maxTs` 与按小时分桶 `byHour`（缓存 schema v2），与顶部 `今天 (24H) / 近 7 天 / 近 30 天 / 全部` 同步过滤，并在表头明示真实统计区间。
- **主控制台「实时执行看板」接入批次 A 与紧凑 2 行重设计**：补齐派发来源、可折叠完整任务、思考过程按需懒加载（`GET /api/orch/run-reasoning`）与变更文件清单；移除 `grid-3` 大砖块，改为 2 行紧凑列表 + 状态筛选 + 默认折叠 6 条，不再用 `word-break: break-all` 硬拆英文。
- **本机一键安全同步脚本**：新增 `scripts/sync-live.mjs` 与 `npm run sync:live` / `npm run assemble:sync`，同步时自动保留运行态配置、`data/` 与 `.agy-market-receipt.json`。

### 🐛 问题修复
- **模型对比筛选/排序跳回与表头排序**：状态提升至全局并持久化至 `localStorage('hg_cmp_state')`，不被 14s 自动刷新重置；拆分为 11 个独立可点击排序表头（缺失值 `—` 始终沉底）。
- **无 `.git` 运行目录检查更新报错**：`/api/system/update/check` 在无 `.git` 时自动回退查询 GitHub Releases API 对比 `latest tag`。
- **展开/收起交互统一**：`pipeline-ui.js` 与 `roi-viz.js` 的 `.viz-card-head` 整行支持点击切换（忽略内部按钮/输入框）。
- **一键引用校验无效**：修复后端 `run?.cwd` 空指针，前端正确解包 `d.result` 并在被点击任务行下方就地展开校验结果。

---

## v2.4.3 — 子代理路由 409 修复、进度卡透出与模型横向对比 (2026-12-22)

### 🔧 子代理路由 409 误判与重试放大修复
- **核心修复**（`vendor/azure-orbit/runtime/dist/proxy/subagentRouting.js`）：新增 `stripAllMarkers()`，静默剥离非首条 `user` 消息、正文引用、压缩摘要、多标记及同会话尾部引用中的 `[antigravity-subagent-route:<uuid>]` 字面量；仅对「首条 `user` + 单标记 + 严格末尾 + `intent.scope !== context.scope`」执行实时路由校验，未知/过期子代理首轮末尾标记仍 fail-closed 返回 409。
- **止损分类**（`vendor/auto-continue/lib/engine.mjs`）：`isTransientFailure()` 的 `permanent` 正则纳入 `/subagent.*(routing|route)|ambiguous\s+subagent/i`，路由 409 直接判为永久错误，不再连试 3 次。
- **回归测试**：新增 `vendor/azure-orbit/tests/subagent-routing-markers.test.mjs`（7/7 通过）。

### ✨ 进度卡信息透出、模型横向对比与官网同步门禁
- **批次 A**（进度卡）：新增派发来源、完整任务折叠、思考过程按需懒加载 + `stepsLog` 兜底、变更文件折叠清单。
- **批次 B**（模型对比）：升级 `analytics.byModel` 与 `#orch-analytics-table`，新增反重力主模型（Gemini / Claude）transcript 增量统计、筛选与多列排序，修复 `estCost` 估算口径（含 `cachedInputPer1M`）。
- **方案 1**（官网与门禁）：重写 `index.html` 对齐 v2.4.2 七大核心模块，新增 `scripts/check-site-sync.mjs` 并注册进 `scripts/verify-all.mjs`。
- **方案 3**（外接模型派单指引）：经真机探针确认后，在 `pre-invocation.mjs` 三档提示中明确外接模型主会话禁用原生 `invoke_subagent`，统一走 `so_worker_execute`（路线 B）。

---

## v2.4.2 — AGY Market 页面与发行包完善

### 中文
- 发行包（`plugin/` 与 `hagemi-crew.tar.gz`）补入 `README.md` / `README.zh-CN.md`、`agy-market.json`、`mcp_config.json`、`sidecars/` 与 `hooks.json`，让 AGY Market 可正确抓取中英文概览、侧边栏与 MCP 能力徽章；
- `agy-market.json` 扩充为 10 个分类与 21 个标签（目录展示 8 个标签与 6 张截图），Logo 仍为 `assets/logo.png`；
- 本机插件目录按新规范安装为 `hagemi-crew`（含 `.agy-market-receipt.json`），旧 `stitu-o-workbench` v1.9.0 已备份移出。

### English
- The release bundle (`plugin/` and `hagemi-crew.tar.gz`) now ships `README.md` / `README.zh-CN.md`, `agy-market.json`, `mcp_config.json`, `sidecars/`, and `hooks.json` so AGY Market can fetch bilingual docs plus Sidebar / MCP capability badges.
- `agy-market.json` now declares 10 categories, 21 tags (8 shown in the catalog), and 6 screenshots; the logo remains `assets/logo.png`.
- Local installs now use the canonical `hagemi-crew` plugin directory with `.agy-market-receipt.json`; the legacy `stitu-o-workbench` v1.9.0 wrapper has been backed up and moved out.

---

## v2.4.1 — 交叉审计加固 / Cross-Audit Hardening

### 中文
- 对 v2.3.8 → v2.4.0 全部 69 个改动文件（8 大模块）完成交叉审计与两轮独立复审，8 个模块终态均达成 2 名审计员 `APPROVED`；
- **要点修复**：Skills 插件池重挂载去重与 symlink 安全回滚；worktree 沙箱 POSIX 路径归一（保留前导 `/`，正确处理 `./` 与 `/`）；JSON crusher 严格守住 `maxBytes`（计入 `badLines` 后缀与数组包装字节）；`mcp-server` 补齐 `#!/usr/bin/env node` 与 `plugin.json` 版本兜底；并补齐宿主额度、hooks、证据链 / 依赖 / 进度 UI、审计脚本等边界修复与回归用例；
- **发版门禁**：`npm run verify:release` → 单测 376/376、无头 E2E、`agy plugin validate --strict` 全部通过。

### English
- Cross-audited all 69 changed files from v2.3.8 to v2.4.0 across 8 modules with two independent review rounds; every module reached 2 `APPROVED` verdicts in its final state.
- **Key fixes**: stale same-slot cleanup and symlink-safe rollback in the Skill Pool; POSIX-safe path normalization in the worktree sandbox (leading `/` preserved, `./` and `/` handled); strict `maxBytes` enforcement in the JSON crusher (`badLines` suffix and array wrapper bytes included); `#!/usr/bin/env node` shebang and `plugin.json` version fallback in `mcp-server`; plus boundary fixes and regression tests for host quota, hooks, evidence / dependency / progress UI, and audit scripts.
- **Release gate**: `npm run verify:release` → 376/376 unit tests, headless E2E, and `agy plugin validate --strict` all pass.

---

## v2.4.0 — 新增能力 / New Features

### 中文
- **宿主 5 小时 / 每周额度卡片**（「模型与协作」）：默认只读本地快照，点 **「↻ 刷新宿主额度」** 才实时调用 `agy usage --json`，回填 `gemini-5h / 3p-5h / gemini-weekly / 3p-weekly` 等额度桶；
- **Skills 市场 → 项目插件池**：把 Cursor `.mdc`、规则目录、Claude `SKILL.md`、Codex `AGENTS.md`、Antigravity 技能目录先预览转换、再导入插件池，并可对目标项目一键挂载 / 卸载 / 移除（落到 `.agy/skills`）；
- **派单层升级**：`so_worker_execute` 新增可选 `useWorktree`（从 HEAD 建独立 Git worktree 执行后回贴 patch）与 `dependsOn`（依赖未成功即拦截并返回 `blockedBy`）；运行卡片新增依赖行与证据链行；命令执行留存脱敏证据日志并校验 sha256 / 大小 / 路径边界；
- **长回包自动压缩**：大 JSON 数组 / JSONL 工具回包压到 8,800 B 内并优先保留异常项，元数据带 `fullLogPath` 指向完整落盘原文；
- **后台 hooks 加固**：`cache-guard` 默认改写 `NotificationTimeoutSeconds`（长步骤压到 210s，`>=1800s` 自动置 `IsDaemon:true`）；`read-dedup-guard` 同时匹配 `read_file|view_file`；`idle-wakeup-guard` 默认仅识别记录空转唤醒并零注入放行（`{}`），仅在设置 `HAGEMI_IDLE_BLOCK_VERIFIED=1` 时输出 `block`。
- **离线配额审计**：`node scripts/audit-quota.mjs [transcript.jsonl]` 只读统计缓存命中率与长间隔次数。

### English
- **Host 5-hour / weekly quota card** (Models & Collaboration): read-only local snapshot by default; **↻ Refresh host quota** runs `agy usage --json` on demand and fills buckets such as `gemini-5h / 3p-5h / gemini-weekly / 3p-weekly`.
- **Skills Market → Project Skill Pool**: preview and convert Cursor `.mdc`, rule directories, Claude `SKILL.md`, Codex `AGENTS.md`, and Antigravity skill directories into unified skills, import them into the pool, then mount / unmount / remove per target project (into `.agy/skills`).
- **Dispatch-layer upgrades**: `so_worker_execute` accepts `useWorktree` (runs in an isolated Git worktree created from HEAD, then applies the patch back) and `dependsOn` (blocked dispatch returns `blockedBy`); run cards gain dependency and evidence rows; command executions keep sanitized evidence logs verified by sha256 / size / path boundaries.
- **Automatic compact return**: large JSON array / JSONL tool results are crushed under 8,800 B with anomalies preserved first, and metadata includes `fullLogPath` pointing to the complete persisted log.
- **Hardened background hooks**: `cache-guard` now rewrites `NotificationTimeoutSeconds` by default (long steps capped at 210s, `>=1800s` auto-sets `IsDaemon:true`); `read-dedup-guard` matches `read_file|view_file`; `idle-wakeup-guard` detects and logs idle wakeups with zero injection (`{}`) by default (only emits `block` when `HAGEMI_IDLE_BLOCK_VERIFIED=1`).
- **Offline quota audit**: `node scripts/audit-quota.mjs [transcript.jsonl]` reports cache hit rate and long-gap counts read-only.
