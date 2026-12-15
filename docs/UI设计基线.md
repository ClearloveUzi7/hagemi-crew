# 思图工作台 · UI 设计基线（五维度）

> 活文件：视觉调性 / 整站级开源参考 / AI 专用组件库 / 图标资产库 / 核心微交互。
> 基线原型：[stitu_studio.html](file:///E:/AGY-Office/AGY-Tools/stitu_studio.html)（1430 行单文件可交互 HTML，精密深色仪表盘 + 航空遥测状态条）。
> 配套 `ADR.md`、`integration-surface.json`、`P1.8-spike.md`。

## 0. UI 定位

思图工作台 = **半自治多 Agent 编排工作台**，非 IDE / 非低代码画布 / 非监控大盘，而是三者交集。
调性关键词：开发者工具、暗色优先、信息密度可控、因果可回溯、半自治信任感。
反例：不做消费级 SaaS 圆润卡片 / 低代码拖拽玩具 / 企业 BI 花哨图表。

---

## 1. 视觉调性（4 条路线，1 首选 + 1 贴合 + 1 远期 + 1 备选）

| # | 路线 | 代表风格 | 视觉特征 | 本项目定位 |
|---|---|---|---|---|
| 1 | **精密深色工程台（Precision Dark）** | Linear / Vercel / Raycast / Roo Code | 极深炭灰底 #09090B/#111114 + 1px solid #27272A 细描边 + 低饱和灰字 + 高对比白字 + tabular-nums 等宽数字 | **首选**（基线原型采用） |
| 2 | **航空遥测 / 工业仪表风（Mission Control / HUD）** | Temporal Web UI / Grafana / Teenage Engineering | 状态灯、拨片开关、甘特时间轴、红/黄/绿硬状态色 | **最贴合星轨+熔断概念**（顶栏健康度 + Worker 泳道 + 红线急停已落地） |
| 3 | **空间节点编排风（Node Canvas）** | n8n / Dify / ComfyUI / LangFlow | 点阵画布 + 节点状态发光环 + 实时流动连线 | **远期**（流水线稳定后升级为 @xyflow/react 拖拽画布） |
| 4 | **瑞士极简浅色工具台（Tactile Light）** | Cal.com(coss ui) / Figma Dev Mode / Notion | 冷白底 #FAFAFA + 极浅灰卡片 + 细腻阴影 | **白天高可读备选**（Tailwind 变量一套通吃双主题） |

**基线原型已采用路线 1 + 路线 2 融合**：精密深色工程台打底 + 航空遥测状态灯/熔断红线/甘特泳道。

---

## 2. 整站级开源参考（按核心模块直接对标）

| 核心模块 | 对标开源项目 | 借鉴什么 | 许可证 |
|---|---|---|---|
| 442 专家库（搜索/分类/筛选/预览） | **LobeHub Agent Market** / Cherry Studio | Agent 卡片 + 标签筛选 + 右侧滑出详情抽屉（看 System Prompt + 一键启用） | MIT |
| 高危红线审批 + auto-continue 顶栏 | **Roo Code** / Cline / LocalAgent-UI | 模式切换器 + 费用顶栏 + 工具调用内联审批条；折叠思考链卡片 + 工具执行确认开关 + 最大轮次防死循环 | Apache-2.0 |
| 多 Worker 并发 + 因果时间线（C4 traceId） | **Temporal Web UI** / **Langfuse** | 横向泳道甘特图（哪个 Worker 慢/哪个标红）+ 左树状调用链 + 右结构化 Input/Output 检视器 | MIT |
| 多阶段专家流水线（创意点 2） | 前期 **Trigger.dev** / Windmill；后期 **n8n** / Dify | 前期垂直步骤流（Vertical Stepper）开发成本最低；稳定后 @xyflow/react 升级拖拽画布 | Apache-2.0 / MIT |

---

## 3. AI 专用组件库（Copy-Paste 路线，源码进自己仓库，无黑盒依赖）

| 库 | 定位 | 本项目用途 | 许可证 |
|---|---|---|---|
| **assistant-ui/tool-ui** ⭐ | AI 工具调用→可交互卡片（Approval Card / Plan / Progress Tracker / Code Diff / Terminal / Parameter Slider / Option List，带 Zod 校验 + 审批回执） | **高危红线审批卡 + 换脑进度追踪 + 代码 diff 展示**，几乎量身定做 | MIT |
| **ibelick/prompt-kit** | 极简 AI 交互原子块（chain-of-thought / steps / reasoning 折叠 / code-block / loader / prompt-input），基于 shadcn | 思考链折叠 + 执行步骤 + 推理折叠 | MIT |
| **assistant-ui** | 完整 AI 运行时原语（Thread / Message / Composer / ActionBar，流式输出 + 内联审批） | SPA 内嵌完整流式对话与人工审批流时选用 | MIT |
| **coss ui（原 Origin UI）** | 高密度工程台通用控件宝库（开关/多选标签/带状态点下拉/滑块/搜索输入/徽章），Base UI + Radix + Tailwind | 聚合设置页 + 熔断阈值配置 | MIT |
| **Tremor** | 数据监控 React + Tailwind 图表库（进度条 / Sparkline） | 算力消耗进度条 + 迷你趋势图 | Apache-2.0 |
| **cmdk** | Raycast 同款 ⌘K 全局命令面板 | 场景秒切 / 442 专家检索 / 快捷动作 | MIT |
| **shadcn/ui + Tailwind** | 组件地基（代码所有权可控、dark: 原生、命令面板/侧栏/数据表模板） | 全站组件基线 | MIT |
| **Radix UI** | shadcn 底层无头原语 | 随 shadcn 引入 | MIT |

**不选**：MUI（Material 观感不符开发者工具调性）；Ant Design 备选（若后续重度数据表）。

---

## 4. 图标资产库

| 库 | 风格 | 本项目用途 |
|---|---|---|
| **Lucide Icons** ⭐ | 1.5px 极简细线，与 shadcn 统一 | **全局主导航/按钮/终端/文件/熔断开关**（基线原型已采用） |
| **Phosphor Icons** | 同图标 6 字重（含 Duotone 双色） | 激活态场景预设 / 安全闸门锁 / 高危预警状态图标 |
| **Tabler Icons** | 5000+ 极细工程线 | 442 专家按技术栈分类的细分领域图标 |
| **@lobehub/icons** | 专为 AI 模型与厂商维护的 SVG | 苍蓝星轨模型路由标签 / 自动换脑模型切换胶囊 |
| **DiceBear / Boring Avatars** | 按 ID 确定性生成几何徽章 | 442 专家零维护成本、永不撞脸的身份徽标 |

**基线原型已采用 Lucide 为主**（`lucide@0.460.0` UMD）。

---

## 5. 核心微交互（5 个关键细节，基线原型全部已实现）

| # | 微交互 | 设计要点 | 原型实现位置 |
|---|---|---|---|
| 1 | **按用户心智重组导航** | 不做 [星轨][协奏台][专家][auto-continue] 4 割裂 Tab；重组为 3 视角：**驾驶舱 Run**（流水线/Worker 状态/审批条）· **装备库 Loadout**（场景预设/442 专家/模型策略）· **黑匣子 Trace&Rules**（traceId 回放 + 避坑规则库） | 侧栏 main-nav + view-cockpit/loadout/blackbox |
| 2 | **换脑可见化动效** | Worker 连续失败 2 次触发换脑时**不静默切换**：步骤卡片模型胶囊翻转高亮（灰蓝 Flash→冰川蓝 Pro）+ 挂标签"换脑排错 ×1 + 召唤安全专家"；子步通过自动回切常规模型时淡出 | simulateEscalation() + escalate-pulse 动画 + pill-escalate-badge + 3.6s 后 auto-downgrade toast |
| 3 | **高危红线闸门视觉分层** | 纯只读/分析阶段折叠成极紧凑单行绿色状态条不打扰；触发写文件/终端/Git 立刻展开**琥珀色全宽审批卡**（tool-ui Approval Card + Code Diff），只给"拒绝并补充指令"和"仅本次放行(ONCE)"两个选项 | st.status==='gate' 分支 + amber 全宽卡 + btn-gate-approve ONCE |
| 4 | **自治健康度顶栏三态呼吸** | 固定顶部 40-44px 状态条：场景下拉 + 当前模型胶囊 + 续跑计数(1/3) + 算力积分槽 + 右侧红色紧急熔断按钮。正常低存在感暗灰；无进展 1 次转琥珀预警；bus.fused==true 顶栏下边缘亮红线 + 自动定位报错节点 | top-bar + renderTopBar() 三态色 + fused-bar 动画 + fused-banner + btn-inspect-fuse 定位 |
| 5 | **一键沉淀避坑规则零摩擦闭环** | 排错专家修好报错后，右侧 Trace 详情卡片底部浮出轻量提示条"本次排错已解决，是否沉淀为项目避坑规则？"→ 2 行极简表单（预填规则文本 + 作用文件范围 *.ts）→ 回车落盘，不跳设置页 | renderInspector() canPrecipitate 分支 + btn-precipitate-save 落盘 .agy/rules/ |

---

## 6. 与现有架构对接（ADR 映射）

| ADR / 创意点 | UI 对接 |
|---|---|
| ADR-002 混合分层态 | 侧栏四上游健康面：星轨/协奏台 MCP ms + 专家/auto-continue 直调 1ms |
| ADR-003 熔断算法（算力积分） | 顶栏算力积分槽 9/30 CU + 进度条三态色 |
| ADR-004 Scoped Escalation | 微交互 2 换脑可见化 + 3.6s 自动回切 |
| ADR-005 避坑规则双层存储 | 微交互 5 沉淀落盘 .agy/rules/ + 黑匣子规则库列表 |
| ADR-006 创意点 6 时空回放 | 黑匣子 Langfuse 风格 trace 树 + 右检视器 Input/Output |
| 创意点 5 场景预设 | 微交互 1 装备库场景卡片 + 顶栏场景下拉 + cmdk 切换 |
| §5.2 双 key 隔离 | 侧栏双 Key 隔离实例卡（workspaceId + PID + 127.0.0.1:port） |
| auto-continue 白名单 6 仅 ONCE | 微交互 3 闸门"仅本次放行 ONCE"按钮 |

---

## 7. 优先级（P1.8 之前不写 UI 代码）

| 优先级 | 项 | 状态 |
|---|---|---|
| P0 | 定五维度基线 + 原型 | **已完成**（本文档 + stitu_studio.html） |
| P1（P1.8 后） | 审批网关胶囊 + 流式执行树（tool-ui Approval Card） | 原型已验证，P1 落地为真实组件 |
| P2（P2 后） | 因果时间线回放（Langfuse 风格 + traceId 聚合） | 原型已验证，P2 落地 |
| P3（P3 后） | 场景模式切换 + 健康度仪表盘 + cmdk | 原型已验证，P3 落地 |

**原则**：P1.8 验证创意价值之前，UI 只定基线不动代码。原型是创意价值的载体验证，不是先行装饰。
