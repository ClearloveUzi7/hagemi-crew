# 思图工作台 · 开源 UI 参考与界面建议

> 活文件：图标 / 整体调性 / 交互的开源现成参考梳理。配套 `ADR.md`、`integration-surface.json`、`P1.8-spike.md`。

## 1. 项目 UI 定位（先定调性，再选参考）

思图工作台的本质是**半自治多 Agent 编排工作台**，不是 IDE，不是低代码画布，不是监控大盘——而是三者的交集：

| 维度 | 继承自 | UI 含义 |
|---|---|---|
| 编码 Agent 会话 | Cursor / Windsurf / Cline | 流式执行树、diff 视图、审批网关 |
| 多工具编排 | n8n / Temporal / Prefect | 节点-连线、状态机、事件历史 ledger |
| 自治可观测 | Langfuse / Jaeger / LangGraph Studio | traceId 因果时间线、Agent Graph、健康度仪表盘 |

**调性关键词**：开发者工具、暗色优先、信息密度可控、因果可回溯、半自治信任感。
**反例**：不做消费级 SaaS 的圆润卡片风，不做低代码的拖拽玩具风，不做企业 BI 的花哨图表风。

---

## 2. 组件库选型（地基）

| 库 | 定位 | dark mode | dashboard 适配 | 本项目适用度 |
|---|---|---|---|---|
| **shadcn/ui** + Tailwind | 代码所有权在你，CLI 拷贝源码 | 原生 `dark:` 类 + `next-themes` | 极高（侧栏/命令面板/数据表模板多） | **首选** |
| Radix UI | shadcn 底层无头原语 | — | 高（需自配样式） | 随 shadcn 引入 |
| Ant Design | 企业级 200+ 组件 | ConfigProvider token 切换 | 高（数据表/表单最强） | 备选（若重度数据表） |
| MUI | Material 生态 | ThemeProvider | 高（MUI X DataGrid） | 不选（Material 观感不符开发者工具调性） |

**建议**：**shadcn/ui + Tailwind CSS**。理由：
1. 代码所有权 = 单人维护可完全掌控，无上游 breaking change 风险（契合"上游可更新"原则的镜像——我们自己的产物也要可控）
2. 暗色优先原生支持，`dark:` 工具类零成本
3. 命令面板（⌘K）、折叠侧栏、数据表、diff 视图模板现成
4. 与 Stitch/azure-theme 体系兼容（AGY 自身 UI 用 azure-ui-kit，但工作台是独立 SPA，不冲突）

---

## 3. 图标库选型

| 库 | icon 数 | 权重 | dark mode | 本项目适用度 |
|---|---|---|---|---|
| **Lucide** | ~1,700 | 单权重 2px 描边 | `currentColor` 自动适配 | **首选**（shadcn 官方搭配） |
| Phosphor | ~9,000 | 6 权重（含 Duotone） | `currentColor` + Duotone 双层 | **备选**（需视觉层级时） |
| Tabler | ~5,900 | 单权重 2px 描边 | `currentColor` | 备选（技术/硬件符号全） |
| Iconify | 200,000+ | 元库 | `currentColor` | 不选（混库破坏一致性） |

**建议**：**Lucide 为主**。理由：
- 与 shadcn/ui 同生态，零配置
- 单权重一致性 = 工作台图标视觉统一（避免混库的描边粗细不一）
- 暗色模式自动适配
- 需要视觉层级（激活/非激活导航态）时，用 Phosphor 的 Bold vs Regular 权重补充，**不混库主用**

**图标映射建议**（工作台核心操作）：
- 模型路由/换脑：`brain` / `cpu` / `shuffle`
- 专家召唤：`user-check` / `users` / `message-square`
- 编排总线：`git-branch` / `share-2` / `workflow`
- 熔断/健康度：`activity` / `alert-triangle` / `shield`
- 时间线回放：`clock` / `history` / `rewind` / `play`
- 审批网关：`check` / `x` / `hand` / `shield-check`
- 进程隔离：`box` / `layers` / `terminal`
- 设置/聚合：`settings` / `sliders` / `layout-dashboard`

---

## 4. UI 参考（按工作台三个面分别给）

### 4.1 编码 Agent 会话面（继承 Cursor/Windsurf/Cline）

| 参考 | 借鉴点 | 落地到思图 |
|---|---|---|
| **Cursor Composer 面板** | 流式执行树（Reading → Running → Fixing 实时折叠树） | bus 事件流渲染为实时执行树：`[星轨] 路由至轻量模型` → `[协奏台] Worker #2 失败` → `[总线] 换脑+召唤专家` |
| **Cursor Inline Diff** | 浮动 Accept/Reject 胶囊 | auto-continue 高危红线拦截：文件/终端/Git 操作弹出审批卡（Approve / Always / Reject） |
| **Cline 审批网关** | 命令执行卡 + 浏览器预览框 | 直接复用——auto-continue 白名单 6 工具仅 ONCE，每步审批卡 |
| **Windsurf 状态栏** | Token 用量 / 模型温度 / 成本追踪 | 顶栏"自治健康度"仪表盘：续跑次数 / 算力积分 / 熔断状态 |

**关键借鉴**：**流式执行树 + 审批网关胶囊**。这是"半自治"信任感的核心——用户必须实时看到每个 agent 在做什么、停在哪、等谁批准。

### 4.2 编排面（继承 n8n/Temporal/Prefect）

| 参考 | 借鉴点 | 落地到思图 |
|---|---|---|
| **n8n 节点画布** | 无限画布 + 节点 Inspector 面板 + 逐节点输入/JSON 查看 | 编排配方可视化：架构师专家节点 → 编码 Worker 节点 → 审查专家节点 → 测试节点，点节点看输入/输出 |
| **n8n 执行历史** | 点击历史 run 回看每步 JSON payload | **创意点 6 时空回放**：按 traceId 回看每步输入/输出/模型决策 |
| **Temporal 事件 ledger** | 不可变事件历史表 + 调用栈 + 状态检查 | bus 事件日志：`worker:failed` / `breaker:tripped` / `expert:summoned` / `model:changed` 不可变 ledger |
| **Prefect 状态仪表盘** | 动态依赖流图 + 状态色（Pending/Running/Failed/Retrying） | 四家状态聚合视图：星轨模型状态 / 协奏台 run 状态 / 专家在线状态 / auto-continue 续跑状态 |
| **Airflow DAG 图** | 节点按状态着色 + Grid 视图历史矩阵 | 编排链路状态着色：成功/失败/熔断/等待人工 |

**关键借鉴**：**Temporal 事件 ledger + n8n 逐节点 payload 查看**。这是"因果可回溯"的骨架——创意点 6 的实现基础。

### 4.3 可观测面（继承 Langfuse/Jaeger/LangGraph Studio）

| 参考 | 借鉴点 | 落地到思图 |
|---|---|---|
| **LangGraph Studio** | 实时节点-边图 + 状态流 + 暂停/回放 | 编排图实时渲染 + 单步回放（创意点 6 核心） |
| **Langfuse Agent Graph** | Aggregated（折叠循环为计数）↔ Expanded（逐步 DAG）切换 | 时间线视图双模式：折叠重复循环 / 展开每步决策 |
| **Langfuse 因果链** | 标注"哪个上游决策导致此失败" | 时间线因果边：失败节点高亮 + 回溯到触发它的上游决策 |
| **Jaeger Gantt** | 父子 span 时间线 + 异步交接 | traceId 时间线：四家 span 并排，看时序重叠与等待 |
| **Laminar** | 实时流式 trace + SQL 查询执行步 | bus 事件可查询：按 traceId / 工具名 / 模型档位过滤 |

**关键借鉴**：**Langfuse Agent Graph 的 Aggregated↔Expanded 切换 + 因果边标注**。这是"黑盒焦虑"的解药——用户能追问"这个失败是谁导致的"。

---

## 5. 交互模式建议（工作台独有，无现成参考需自研）

| # | 交互 | 参考来源 | 思图落地 |
|---|---|---|---|
| 1 | **自治健康度仪表盘**（顶栏常驻） | Windsurf 状态栏 + Prefect dashboard | 续跑次数 / 算力积分 / 熔断状态 / 四家存活 |
| 2 | **审批网关胶囊**（浮动操作卡） | Cline 命令执行卡 | auto-continue 红线拦截，Approve/Always/Reject |
| 3 | **流式执行树**（实时折叠） | Cursor Composer feed | bus 事件流渲染，四家事件分色 |
| 4 | **因果时间线回放**（traceId 串联） | LangGraph Studio + Langfuse + Jaeger Gantt | 创意点 6 杀手级交互，Aggregated↔Expanded 切换 |
| 5 | **换脑作用域提示** | 无（自研） | 换脑时 SPA toast："Worker #2 连续失败 2 次 → 切强推理模型（单步作用域）→ 自动回切" |
| 6 | **熔断弹窗切人工** | 无（自研） | maxAutoContinuePerRun 触发 → 弹窗 + 停止注入续跑提示 |
| 7 | **场景模式一键切换** | 无（自研） | 侧栏：前端精修模式 / 大型重构模式 / 排错模式 → 参数化四家策略 |
| 8 | **避坑规则条件挂载可视化** | 无（自研） | 创意点 4：规则带 scope/createdAt，命中时高亮注入来源 |

---

## 6. 整体调性落地

| 维度 | 决策 | 理由 |
|---|---|---|
| **主题** | 暗色优先，亮色可选 | 开发者工具惯例，减少长时间监控疲劳 |
| **主色** | 中性灰底 + 单一强调色（建议青蓝/琥珀） | 信息密度高时强调色只用于状态/告警，不做装饰 |
| **字体** | 等宽（代码/事件）+ 无衬里（UI） | 事件 ledger / diff 需等宽 |
| **密度** | 可控（紧凑/标准/宽松） | 监控时紧凑，审查时宽松 |
| **动效** | 仅状态变化动效（流式进入、熔断脉冲） | 不做装饰动效，保持工具感 |
| **深链** | 每个事件/节点/trace 可深链 | 因果回溯的基础 |
| **a11y** | WCAG 2.1 AA（§15 门禁） | 已入 v5 |
| **i18n** | 中文单语（§15） | 已入 v5，后续可扩展 |

---

## 7. 开源项目直接参考清单（可 clone 看实现）

| 项目 | 参考什么 | 许可证 |
|---|---|---|
| **shadcn/ui** | 组件源码、dark mode 实现、命令面板 | MIT |
| **lucide-icons** | 图标实现、currentColor 适配 | ISC |
| **n8n** | 节点画布、执行历史逐节点 payload、Inspector 面板 | Apache-2.0（fair-code） |
| **Temporal UI** | 事件 ledger、调用栈检查、状态时间线 | MIT |
| **Prefect UI** | 状态仪表盘、动态依赖流图 | Apache-2.0 |
| **Langfuse** | Agent Graph、Aggregated↔Expanded、因果链标注 | MIT |
| **LangGraph Studio** | 实时节点-边图、暂停/回放 | MIT |
| **Jaeger UI** | Gantt 时间线、父子 span | Apache-2.0 |
| **Cline** | 审批网关胶囊、命令执行卡 | Apache-2.0 |
| **Cursor/Windsurf** | Composer 流式执行树、Inline Diff 胶囊 | 闭源（仅 UI 参考，不 clone） |

---

## 8. 与现有架构的对接

| 现有设计 | UI 对接点 |
|---|---|
| 创意点 6（ADR-006）时空回放时间线 | §4.3 Langfuse + LangGraph Studio + Jaeger Gantt 三合一 |
| auto-continue 白名单 6 工具仅 ONCE | §4.1 Cline 审批网关胶囊 |
| 熔断护栏（ADR-003） | §5 交互 1 健康度仪表盘 + 交互 6 熔断弹窗 |
| 场景工作流预设（创意点 5） | §5 交互 7 场景模式一键切换 |
| 避坑规则双层存储（ADR-005） | §5 交互 8 条件挂载可视化 |
| 四事件调度（run:stopped / expert:summoned / model:changed / bus.fused） | §4.1 流式执行树分色渲染 |
| 双 key 隔离（§5.2） | 多窗口 = 多 SPA 实例，各自 traceId 空间 |

---

## 9. 优先级（P1.8 之前不写 UI 代码）

| 优先级 | 项 | 理由 |
|---|---|---|
| P0（现在） | 定组件库 + 图标库 + 调性 | 写进 `integration-surface.json`，P0 骨架含 UI 基线 |
| P1（P1.8 后） | 审批网关胶囊 + 流式执行树 | 创意点 1 原型的最小 UI 载体 |
| P2（P2 后） | 因果时间线回放 | 创意点 6，C4 护城河杀手级交互 |
| P3（P3 后） | 场景模式切换 + 健康度仪表盘 | 创意点 5 + 熔断可视化 |

**原则**：P1.8 验证创意价值之前，UI 只定基线不动代码。UI 是创意价值的载体，不是先行的装饰。
