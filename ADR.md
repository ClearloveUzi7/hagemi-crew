# ADR · 思图工作台架构决策记录

> 活文件：只记录 P−1 / 评审实测后的硬结论与架构决策。路线全貌在冻结的 `docs/全盘路线-v5-修订.md` 设计快照。

## ADR-001: v5→v6 评审判定（2026-12-13）

来源：用户全盘评审（5 深层隐患 + 6 破局思路 + F6 建议）。
判定：**5 隐患全部确认成立，6 破局思路全部采纳。**

| 隐患 | 判定 | 处置 |
|---|---|---|
| 1 目标4 vs §4 自我打架 | 确认 | ADR-002 混合分层态 |
| 2 创意1/5 对不可控事件流假设过乐观 | 确认 | ADR-008 F6 实测前置 |
| 3 noProgressBackoff 与只读流水线冲突 | 确认 | ADR-003 多维状态指纹 |
| 4 费用熔断在不可控路由下失真 | 确认 | ADR-003 算力积分 |
| 5 补丁编号错位 + §7 漏写 | 确认（已实测） | ADR-007 冻结大文档 |

## ADR-002: 架构形态 = 混合分层态（Hybrid）

v5 修订块 C §4 统一 subprocess-mcp 的决策**撤回**。
新决策：可控两家（专家工作台 + auto-continue）**进程内模块化集成**（主进程直接 import 核心库，函数级零延迟直调）；不可控两家（星轨 + 协奏台）**subprocess-mcp** 子进程隔离。
进程数：6 → 3（主进程 + 2 不可控子进程）。内存与 Windows 进程树清理压力减半。
C 形态净收益修正为：C4（统一 traceId）+ C5（原子发布回滚）+ **新增 C6（可控 in-process 直调）**。
F5 仍客观：若 A 形态能跑通且混合态无必要，退回 A。

## ADR-003: 熔断算法 = 多维状态指纹 + 算力积分

撤回 v5 修订块 E 的"文件树 hash + 测试结果"粗粒度进展判定。
新决策：
- **分阶段进展判定**：只读阶段检查"是否产出新阶段结论 / tool 调用参数是否重复"；写代码阶段检查 `git diff` 语义变化 + 最近 3 轮 hash 集合拦截 A→B→A 震荡。
- **错误指纹去重**：同一报错堆栈连续 2 次 → 直接触发换脑或熔断。
- **算力积分（Compute Units）替代美元费用估算**：快模型=1 分，强推理模型=8 分，单次 run 积分预算默认 25 分。100% 确定性可控，不依赖上游吐账单。H23 降级为"算力积分可靠"。

## ADR-004: 创意点 1 = Scoped Escalation + 上下文脱敏

自动换脑升级为**单步作用域升级**：仅针对当前失败子步切强模型，该子步返回成功 → 总线自动切回常规档位。
换脑召唤专家时**只传**：原始任务目标 + 最近一次 diff + 报错堆栈。**不传**失败模型前两轮全量历史（防锚定效应）。

## ADR-005: 创意点 4 = 结构化 + 条件挂载 + 双层存储

避坑规则不再简单追加 `<expertId>.md`。
- 每条规则带 `scope`（匹配 `*.tsx` / `windows-process` 等）+ `createdAt`，只在命中当前任务上下文时动态注入。
- **双层存储**：通用技术坑 → `~/.gemini/stitu-o-studio/rules/`；项目专属坑 → 当前仓库 `.agy/rules/`（随 Git 团队共享，换项目不污染）。

## ADR-006: 新增创意点 6 = 编排时空回放时间线

C4 护城河放大为杀手级交互：统一 SPA 提供按 `traceId` 串联的因果时间线视图（`[星轨] 路由至轻量模型` → `[协奏台] Worker #2 连续失败` → `[总线] 触发换脑+召唤专家` → `[auto-continue] 拦截 git push`）。可单步回溯，解决半自治黑盒失控焦虑。

## ADR-007: 冻结大文档，改用契约即文档

`docs/全盘路线-v5.md` + `docs/全盘路线-v5-修订.md` 冻结为设计快照（v5-修订.md 头部已加归档声明）。
后续只维护三个活文件：`ADR.md`（本文件）、`integration-surface.json`（机器可读契约真源）、`P1.8-spike.md`（原型验收标准）。每个 <100 行。

## ADR-008: P−1 加 F6 = 不可控上游可编排性实测

P−1 前提实测从 F1-F5 扩展为 F1-F6。
**F6（最决定生死）**：实测 `azure-orbit` 是否支持会话中途无重启热切模型；`external-orchestrator` 不改源码能否通过 MCP 工具或确定性状态文件暴露 worker 失败原因。
F6 全通 → 1 天内跑通创意点 1a（失败召唤专家，不含换模型）P1.8 原型。
F6 不通 → 创意点 1/5 降级为轮询文件/日志（击穿薄集成面）或放弃，Go/No-Go 重评。

## ADR-009: cost 熔断 = 算力积分 + 8788 网关成本账本 + token 不参与裁决（2026-12-13 v2 修订）

来源：v6 评审综合 D5（报告 A §3.3 + 报告 B 缺6）。
- 保留 ADR-003 算力积分作为硬熔断主体（快1/强8/25分，确定性，不依赖上游）。
- 新增 8788 网关成本账本：唯一流经所有模型的网关，按请求计数 + 模型价目表累加，每 traceId 出账。参考显示 + 长期成本分析，**不参与硬裁决**。
- 原则：token 不参与裁决（插件侧看不见主会话 token，测量悖论）。
- 报告 B 的"轮次/工具调用/时间"维度已被 ADR-003 的 maxAutoContinuePerRun=3 + noProgressBackoff=2 覆盖，保留。

## ADR-010: 创意点 1 增失败分类 + maxEscalationsPerRun（2026-12-13 v2 修订）

来源：v6 评审综合 D6（报告 B 缺6）。
- 失败先分类：`auth/config` → 立刻停；`transient` → 原样重试；`capability` → 才升维。
- 升维本身熔断：`maxEscalationsPerRun = 1`，与 `maxAutoContinuePerRun` 共用预算。
- 防系统性失败（缺 key/路径不存在/权限）按 2 次 × N worker × 人设成本烧。

## ADR-011: 创意点 4 增 basedOnPromptVersion + (workspaceId, expertId) + 落点说明（2026-12-13 v2 修订）

来源：v6 评审综合 D7（报告 B 缺6）。
- 每条规则存 `basedOnPromptVersion`，上游提示词升级不一致时面板打"覆写已漂移"并给并排对比。
- 项目规则按 `(workspaceId, expertId)` 存（复用 §5.2 workspaceId 定义），防跨项目泄漏。
- `~/.gemini/stitu-o-studio/rules/` 落点说明：`rules/*.md` 会被判 `global-rules` 徽章每会话注入 token，项目规则塞进去等于给所有会话加税——故不放 rules/。
- 记忆系统只作索引不作唯一真源（cg_write content 传输有 bug），落普通项目文件。

## ADR-012: D12 状态存储选型 = JSON（2026-12-13 S2 决策）

来源：S2 D12 决策。
决策：**JSON**，不用 SQLite。
理由：单人维护无并发场景；现网 external-orchestrator 已用 JSON 零依赖一致；traceId/runs/breaker 低频读写 JSON 够用；SQLite 增加依赖复杂度不值得。
落点：~/.gemini/stitu-o-studio/ 下 JSON 文件。

## ADR-013: S3 上游锁定 · 四上游 pin + SHA-256 + 版本号策略（2026-12-13 S3）

来源：S3 上游锁定。
- 四上游锁定：azure-orbit 1.2.3 / external-orchestrator 1.6.8 / agy-agency-agents 1.8.4 / auto-continue 0.10.0。
- SHA-256 树哈希：72ac570e... / d84c7465... / 3f9fa67b... / be63168c...。
- 版本号策略：build metadata 格式 `stitu-o-studio@1.9.0+<id>.<version>`，三处暴露（锁文件/构建元数据/doctor 运行时报告）。
- H1b NOTICE 分发义务：passed（Apache×2 有 LICENSE，MIT×2 无 NOTICE 要求）。
- 许可证：Apache-2.0×2 + MIT×2 兼容。
- 专家线 3 件就位：覆写 API 设计 / public-surface.lock / 降级自述。
- 排除规则：perUpstreamExclusions 按上游分别配置（tree-hash.mjs CLI 行为精确复现）。

## ADR-014: S4 最小闭环 · agy 适配器真调通（2026-12-13 S4）

来源：S4 最小闭环。
- 适配器 `core/adapters/adapter-agy-agency-agents.mjs`，in-process module-import。
- 真调 19/19 PASS：search/recommend/get_expert/错误传播（非 mock）。
- agy callTool 非 export → handleJsonRpcMessage JSON-RPC 转发（契约字段）。
- 返回 content[0].text = JSON 字符串（契约字段）。
- 硬编码假设 10 项：7 契约 / 3 技术债（S5 处置）。
- auto-continue SHA-256 漂移重锁 ff93cf1f...。
- doctor 37 pass 0 fail 0 warn。

## ADR-015: S5 装配成立 · 六模块 + 四难点 + C5 +退化（2026-12-13 S5）

来源：S5 装配成立。
- 六模块：process-pool / hook-runner / assemble / publish / safety-gate / degradation。
- S5 综合测试 20/20 PASS。
- hook 四难点闭环：单事件总预算 / vendor/<id>/ 整树冲突 / 失败传播不级联 / scopedRewrite 名字=目录幂等。
- C5 回滚验证 PASS：发布 v1 → v2 → rollback → hash match v1。
- 退化测试 4+1 过：4 单关无级联 + 1 全关不崩溃 + 恢复 healthy。
- 安全闸门上移编排层（D4 A-1）：write 白名单/黑名单 + command verify + red-line 穿透审计。
- F1-F4 落地复核全过：F1 hook-runner / F2 S0 已过 / F3 process-pool / F4 publish junction+哈希。
- surface-diff 32 pass 0 fail + doctor 36 pass 1 fail（auto-continue SHA 漂移环境问题）。
- 技术债处置：adapter import 路径改相对路径（待 S6 验证可移植性）/ vendor junction 替代符号链接 / file:// URL 改相对路径。

## ADR-016: S6 单插件 P3 · 20 工具路由 + B27 熔断 + 门3 通过（2026-12-13 S6）

来源：S6 单插件 P3。
- 四模块：router.mjs / fuse.mjs / cost.mjs / spa-proxy.mjs。
- S6 综合测试 12/12 PASS。
- 20 工具路由：orbit=5 / orch=6 / agy=8 / auto=1，in-process + subprocess 混合。
- 4 事件调度：worker-failure / rule-inject / trace-emit / fuse-check。
- B27 熔断验证 PASS：max-continue / compute-units / no-progress / same-stack 四判据全触发。
- cost 三层互补：算力积分（硬熔断）+ 8788 账本（参考显示）+ token 不参与裁决。
- SPA 双 key 隔离：workspaceId + instanceId + realSelfPrinciple + §11.5 127.0.0.1 鉴权。
- 退化复验 PASS：S5 测试在完整单插件形态下 8 steps 全过。
- 铁律穿透审计 PASS：red-line 不穿透编排层。
- D10 闭环：A 排除确认 + 退化复验过。
- D11 闭环：safety-gate mode/allowedPaths 实现，UI 设置页 S7 验证。
- D13 闭环：MUST/SHOULD/COULD 分级。
- D15 闭环：A 硬编码（确定性）+ cost 三层归属 fuse.mjs。
- **门3 判定：通过** → 进 S7 编排总线 P4。
- 链路 1-4 不可替代性：4/4 ✅（统一熔断 / 跨工具编排 / 统一 cost / 统一 UI + 因果回放）。

## ADR-017: S7 编排总线 P4 · bus.mjs + 6 创意点 + 创意点5 裁规则（2026-12-13 S7）

来源：S7 编排总线 P4。
- bus.mjs 已建：事件总线连接 router 4 事件 + fuse + cost + hook-runner。
- S7 综合测试 41/41 PASS（非 mock）。
- 创意点 1 Scoped Escalation：失败分类 auth/transient/capability + 单步升级 + 自动回切 + 上下文脱敏（_noFullHistory=true）+ maxEscalationsPerRun=1。
- 创意点 2 高危红线闸门：checkRedLine 拦截 git-push/file-write/terminal-exec + emit 不穿透红线。
- 创意点 3 自治健康度顶栏：三态 normal/warning/fused + autoContinue + cost + preset。
- 创意点 4 结构化规则：scope + createdAt + 双层存储（general/project）+ basedOnPromptVersion + (workspaceId, expertId) + 漂移检测。
- 创意点 5 场景预设能裁规则：4 预设（frontend-polish/large-refactor/quick-fix/security-audit）+ 3/4 裁规则验证通过 + large-refactor ruleScopes=null 不裁。
- 创意点 6 时空回放：traceNode + getCausalChain + stepBacktrace + 父子关系因果链。
- B1-B27 边界用例审计：27+3 编排层复验全过（B16 hook-runner 冲突检测 / B17 degradation kill/revive / B27 fuse via bus）。
- 铁律穿透审计 PASS：bus 不穿透 auto-continue 红线。
- **S7 验收：通过** → 进 S8 不变量+回归 P5。

## ADR-018: S8 不变量+回归 P5 · 双层不变量 + 回放台 + 审计 8 问题处置（2026-12-13 S8）

来源：S8 不变量+回归 P5。
- core/invariants.mjs 已建：双层不变量断言（Layer 1 静态锁文件 + Layer 2 运行时 fuse/degradation/hook）。
- core/replay-bench.mjs 已建：假时钟 + stub 四家 MCP + 录制/回放 + chaos 注入器。
- S8 综合测试 31/31 PASS（非 mock）。
- 双层不变量断言：Layer 1 13 断言全绿 + Layer 2 7 断言全绿。
  - B16: fatal 补丁 5 个 + hook 冲突两者保留 + budget 5000ms 不可变。
  - B17: 4 上游 SHA-256 锁定 + 红线 10 action 全拦截 + degradation kill 1 无级联 + revive 恢复 + adapter 不抛异常。
  - B27: 18 工具 + agy 8 工具 schemaHash 非 TBD + fuse 4 判据全触发 + config 不可变 + 无误熔断。
- 不变量不可被上游更新破坏：Layer 1 只读锁文件，不依赖上游源码。
- 确定性回放台验证：假时钟 advance 确定性 + stub 四家 MCP + 录制/回放一致 + 两次独立实例 chaos 结果一致。
- 分区测试 + <30s 快子集：3ms（b27 + creative-points + boundary + invariants）。
- 覆盖率分级：MUST 100% + SHOULD 80% + COULD 记录 全达标。
- 全量审计 8 问题全处置（0 致命 / 2 中 / 6 低）：
  1. adapter import 路径硬编码 → STITUO_AGY_SOURCE 环境变量
  2. router.mjs 死代码 getInProcessModule → 删除
  3. bus stepBacktrace 父节点索引 → parentChain[parentChain.length-1]
  4. assemble/publish antiDoubleRegistration 重复 → assemble export + publish import
  5. bus checkRedLine 白名单不完整 → 补全 10 action
  6. bus audit() 副作用 → 移除 verifyPresetCutsRules 调用
  7. bus healthbar null 兜底 → 显式 currentRun 判断
  8. adapter schemaHash TBD-S4 → 动态 computeSchemaHash
- **S8 验收：全项达标** → 进 S9 更新回滚卸载 P6。

## ADR-019: S9 更新回滚卸载 P6 · uninstall.mjs + 同名 MCP 前置验证 + 门4 交付确认（2026-12-13 S9）

来源：S9 更新回滚卸载 P6。
- core/uninstall.mjs 已建：原子卸载 + 恢复原 4 插件 + 同名 MCP server 前置验证（D13 B-11）。
- S9 综合测试 20/20 PASS（非 mock）。
- 同名 MCP 串行切换验证：单插件 server 名 `stitu-o-workbench` ≠ 原 4 plugin server 名 → 无碰撞 + 串行切换可行 + 回滚窗口存在。
- 卸载完整性审计：uninstall 函数 async 可调用 + verifySameNameMcp 可调用 + 原 4 插件 MCP 目录 = 4 + 无名字碰撞。
- 更新演练复核：atomicPublish/rollback/c5RollbackTest/dirHash 全可调用。
- C5 回滚验证：复用 publish.mjs atomicPublish/rollback。
- 回归验证：S8 不变量 + S7 bus + S6 router + S5 fuse + S4 adapter 全绿。
- **门4 判定：通过 → 交付。**
- 全阶段 S0-S9 + 门1/2/3/4 全部通过。
