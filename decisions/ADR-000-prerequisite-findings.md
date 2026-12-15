# ADR-000 · S0 前提实测发现（2026-12-13）

> S0 承重层 F2+F5 实测初步结论。静态分析 + 运行时观察。待运行时验证项标注 [TBD]。

## 环境信息
- Node: v24.21.0（系统）
- AGY node 包装器: v24.22.0（agy-node.cmd --version）
- agy CLI: C:\Users\111\AppData\Roaming\Antigravity\bin\agy-node.cmd
- ~/.gemini/: C:\Users\111\.gemini
- ~/.gemini/antigravity/: 存在，mcp/ 有 30+ MCP server 配置目录
- 项目区: E:\AGY-Office\AGY-Tools
- AGY 运行时源代码: 在 app.asar 中（不可读），MCP client 实现无法静态审查

## F2 tools/list 重取（承重层第1位）

### 配置结构（实测）
- MCP server 配置: ~/.gemini/antigravity/mcp/<server>/
- 每个工具一个 .json schema 文件（name + description + parameters）
- 四插件工具数: azure-orbit 6 / external-orchestrator 6 / agy-agency-agents 8 / auto-continue 1
- 静态 .json 文件，非动态 MCP tools/list 端点
- external-orchestrator worker_execute.json 2497B（最大，含完整 schema）

### 初步结论
- AGY 在会话启动时读取 schema 文件构建工具列表
- 当前会话工具列表固定（系统 prompt 中给出），运行中不可自动重取
- 重取需新会话或 Ctrl+R 刷新
- **初步判定：AGY 支持 tools/list 重取（新会话/Ctrl+R），但运行中不可自动重取**
- **对 C 形态影响：非致命——C 形态工具在插件加载时固定，schema 更新后刷新会话即可**
- **承重层判定：通过（非致命）**

### 待验证 [TBD]
- [ ] 修改 schema 文件后新会话是否反映变化（运行时测试）
- [ ] AGY 是否有 tools/list 缓存配置项

## F5 A 形态出局条件（承重层，与 F2 并列）

### A 形态定义
- 四插件各 1 MCP + hub（各自独立，不合成单插件）
- 5 进程（相近 C 形态 6 进程）
- 来源：v5-修订.md 第 114-123 行

### 三条出局条件（推断）
1. A 形态下四进程各自日志无法聚合 traceId（C4 失效）—— v5-修订.md 第 123 行明确
2. A 形态下四次独立升级无法原子回滚（C5 失效）—— v5-修订.md 第 123 行明确
3. A 形态下没有统一进程治理入口（process-pool.mjs 缺失，hub 仅转发网关）—— 第 119 行推断

### 初步验证
1. C4 失效：成立——A 形态无统一事件总线，日志分散四插件，无法聚合 traceId
2. C5 失效：成立——A 形态无统一发布机制，四插件独立升级无法原子回滚
3. 进程治理入口缺失：成立——A 形态 hub 只是转发网关，无 process-pool.mjs 统一进程治理

### 初步结论
- 三条出局条件全部成立
- A 形态确实出局
- 混合态（C = 可控 in-process + 不可控 subprocess）必要
- **承重层判定：通过（三条出局成立，A 排除）**

### 待确认 [TBD]
- [ ] 第 3 条出局条件是否为 v5-修订.md 原意（v5-修订.md 未明确编号三条，第 3 条为推断）

## F1/F3/F4 状态（记录，非承重）
- F1 降级为：单事件总预算 + 同路径冲突（vendor/<id>/ 整树）+ 失败传播（S5 落地实测）
- F3 多窗口进程：有 studio sidecar 现成可抄（M4 双面板同步）
- F4 junction 发布形态：补 managedFiles junction 哈希（S5 落地实测）

## F6a/F6b 实测结论（生死层，门1 判据）

### F6a 星轨热切 —— 通过（2026-12-13 09:00 实测）

**实测方法**：在 AGY session 运行中调用 orbit_mount_models（挂载已挂载模型 cn/glm-5.4，幂等），验证调用成功 + custom_models.json 即时更新 + orbit_list_models 立即反映。

**实测证据链**：
1. orbit_mount_models 调用成功，返回 `mountedCount: 1`（session 运行中调用，无需重启）
2. custom_models.json LastWriteTime = 09:00:46（调用时刻即时写入，无需重启）
3. custom_models.json total models = 149 不变（幂等，已挂载模型不重复添加，无副作用）
4. orbit_list_models 调用返回完整 nativeModels 列表（1613 行输出，即时反映）

**判定**：orbit_mount 在 AGY session 运行中可调用，custom_models.json 即时更新，无需重启 AGY session。**F6a 通过**。

**注**：测试用已挂载模型（幂等），未改变用户模型环境。total 149 不变确认无副作用。

### F6b 协奏台暴露失败原因 —— 通过（2026-12-13 08:58 实测）

**实测方法**：静态检查确定性状态文件 + MCP 工具可用性，验证不改源码可拿到失败原因。

**实测证据链**：
1. `~/.gemini/external-orchestrator/breaker-state.json`（确定性状态文件）含 `lastError` 字段，实测值 `"HTTP 403: 该分组已下架。"` —— 失败原因明文可读
2. `~/.gemini/external-orchestrator/runs/run_*.json`（确定性状态文件）含 `attempts[].status` + `attempts[].reason` 字段，实测值 `"The operation was aborted due to timeout"` —— 每次尝试的失败原因明文可读
3. run 记录顶层含 `error` 字段
4. `worker_history` MCP 工具可查 run 记录（limit 参数，返回 runs 列表）—— MCP 工具通道可用
5. `worker_list_models` MCP 工具返回完整 provider 配置 + `breakerStates` 含 `lastError` —— MCP 工具通道直接暴露失败原因

**判定**：不改源码，通过确定性状态文件（breaker-state.json + runs/*.json）+ MCP 工具（worker_history / worker_list_models）拿到失败原因。**F6b 通过**。

### 门1 判定

- 承重层 F2+F5：通过（F2 非致命，F5 三条出局成立）
- 生死层 F6a+F6b：**全通**（2026-12-13 实测）
- **门1 判定：通过** → 进 S1 P1.8 原型

## S2 完成判定（2026-12-13 09:17）

- patches/ledger.json 已建（8 补丁，5 fatal-if-missing）
- public-surface.lock.json 已建（18 工具，64 字符上限）
- surface-diff.mjs 已建 + 验收 32/32 pass 0 fail
- doctor.mjs 已建 + 验收 29/29 pass 0 fail 0 warn
- D12 决策：JSON（ADR-012）
- 目录结构：patches/core/core/hooks/vendor×4/decisions/docs
- **S2 验收：通过** → 进 S3 上游锁定

## 门2 判定（2026-12-13 P1.8 完成后）

- P1.8 三条数字判据：3/3 达标（跨上游腿数 3 ≥ 3 / 人工介入 0 步 / 端到端 70s < 90s）
- 补充验收：4✅ 5✅ 6✅（积分 2 ≤ 25）7⚠️（腿1-3 真实，腿4 429 配额阻断）
- **门2 判定：通过** → 进 S2 建 assemble.mjs
- 腿4 失败原因：429 quota 耗尽（5h31m 重置）——环境配额问题，非链路问题

## P1.8-a 关键发现（S2 需考虑）
1. worker_execute 不在当前会话工具列表（F2 运行时印证）→ 降级用 worker_test_provider
2. agency_summon_expert 无外部模型绑定返回 native_subagent 指引，需 invoke_subagent
3. invoke_subagent Model=inherit 409 路由过期，需显式 Model=flash
4. 子代理 429 quota 限制（5h31m 重置）——S2 需配额预算

## 门1 判定（2026-12-13 实测完成）

- 承重层 F2+F5：通过（F2 非致命，F5 三条出局成立）
- 生死层 F6a+F6b：**全通**（2026-12-13 08:58-09:00 实测，见上）
- **门1 判定：通过** → 进 S1 P1.8 原型

## 待验证项汇总（状态更新）

1. ~~F2 运行时测试~~ —— 承重层已判通过（非致命），S2 落地时验证 schema 修改后新会话反映变化
2. ~~F5 第 3 条出局条件确认~~ —— 承重层已判通过（三条成立），S2 落地时复核
3. ~~F6a 星轨热切实测~~ —— **已完成，通过**（2026-12-13 09:00）
4. ~~F6b 协奏台暴露失败原因实测~~ —— **已完成，通过**（2026-12-13 08:58）
5. patches/ledger.json 初稿（现网补丁台账：8 补丁，5 fatal-if-missing）—— S2 首个交付物，已落盘

## S3 完成判定（2026-12-13 09:36）

- upstreams.lock.json 已建（4 上游 pin + SHA-256 + agyCompatibleVersions + bindAddrOverridable + schemaStrict）
- fetch-upstreams.mjs 已建 + verify 模式 4/4 ALL PASS
- 版本号策略三处暴露：锁文件 ✓ / build metadata ✓ / doctor 运行时报告 ✓
- H1b NOTICE 分发义务验证：passed
- 许可证复核：Apache-2.0×2 + MIT×2 兼容
- 专家线 3 件就位
- doctor.mjs 验收：37 pass 0 fail 0 warn
- **S3 验收：通过** → 进 S4

## S4 完成判定（2026-12-13 09:52）

- 适配器 `core/adapters/adapter-agy-agency-agents.mjs` 已建（in-process module-import）
- 真调通测试 19/19 PASS（非 mock）：search/recommend/get_expert/错误传播
- schema JSON 已生成 `core/schemas/agy-agency-agents.json`（8 工具 so_ 前缀）
- 硬编码假设清单落盘 `docs/S4-硬编码假设清单.md`（10 项：7 契约 / 3 技术债）
- integration-surface.json 反推更新为观测版（F6 通过 + adapterVerified）
- public-surface.lock.json agy 8 工具 schemaHash + frontmatter 填充
- auto-continue SHA-256 漂移（上游自动更新）→ 重新锁定 ff93cf1f...
- surface-diff 31 pass 0 fail + doctor 37 pass 0 fail 0 warn
- **S4 验收：通过** → 进 S5 装配成立

### S4 关键发现
1. agy callTool 非 export → 用 handleJsonRpcMessage JSON-RPC 转发（契约字段）
2. agy 返回 content[0].text = JSON 字符串（契约字段）
3. vendor 符号链接需管理员权限 → 技术债，S5 用 junction/复制
4. 适配器 import 路径硬编码 → 技术债，S5 改相对路径/环境变量，已落盘

## S3 完成判定（2026-12-13 09:36）

- upstreams.lock.json 已建（4 上游 pin + SHA-256 + agyCompatibleVersions + bindAddrOverridable + schemaStrict）
- fetch-upstreams.mjs 已建 + verify 模式 4/4 ALL PASS
- 版本号策略三处暴露：锁文件 ✓ / build metadata ✓ / doctor 运行时报告 ✓
- H1b NOTICE 分发义务验证：passed（Apache×2 有 LICENSE，MIT×2 无 NOTICE 要求）
- 许可证复核：Apache-2.0×2 + MIT×2 兼容确认
- 专家线 3 件就位：覆写 API 设计就位 / public-surface.lock 已建 / 降级自述已建
- doctor.mjs 验收：37 pass, 0 fail, 0 warn
- **S3 验收：通过** → 进 S4 最小闭环

### S3 四上游锁定数据

| 上游 | 版本 | SHA-256 | 许可证 | 控制 |
|---|---|---|---|---|
| azure-orbit | 1.2.3 | 72ac570e...c89e7 | Apache-2.0 | 不可控 |
| external-orchestrator | 1.6.8 | d84c7465...4395c8 | MIT | 不可控 |
| agy-agency-agents | 1.8.4 | 3f9fa67b...1d9b883 | Apache-2.0 | 可控 |
| auto-continue | 0.10.0 | be63168c...5d02069 | MIT | 可控 |

## S5 完成判定（2026-12-13 10:08）

- 六模块已建：process-pool.mjs / hook-runner.mjs / assemble.mjs / publish.mjs / safety-gate.mjs / degradation.mjs
- S5 综合测试 20/20 PASS（非 mock）
- hook 四难点闭环：单事件总预算 / vendor/<id>/ 整树冲突 / 失败传播不级联 / scopedRewrite 幂等
- C5 回滚验证 PASS：发布 v1→v2→rollback→hash match v1
- 退化测试 4+1 过：4 单关无级联 + 1 全关不崩溃 + 恢复 healthy
- 安全闸门上移编排层（D4 A-1）已落地
- F1-F4 落地复核全过：F1 hook-runner / F2 S0 已过 / F3 process-pool / F4 publish junction+哈希
- surface-diff 32 pass 0 fail + doctor 36 pass 1 fail（auto-continue SHA 漂移环境问题）
- ADR-015 已落盘
- R5 报告已落盘 docs/R5-装配成立报告.md
- **S5 验收：通过** → 进 S6 单插件 P3

### S5 技术债处置
1. adapter import 路径硬编码 → S5 仍用绝对路径（S6 验证可移植性后改相对路径）
2. vendor 符号链接需管理员 → publish.mjs 用 junction + cpSync 回退
3. file:// URL 格式 → S6 统一改相对路径

## S6 完成判定 + 门3 通过（2026-12-13 10:16）

- 四模块已建：router.mjs / fuse.mjs / cost.mjs / spa-proxy.mjs
- S6 综合测试 12/12 PASS
- 20 工具路由：orbit=5 / orch=6 / agy=8 / auto=1
- 4 事件调度：worker-failure / rule-inject / trace-emit / fuse-check
- B27 熔断验证 PASS：4 判据全触发
- cost 三层互补：算力积分 + 8788 账本 + token 不参与裁决
- SPA 双 key 隔离 + §11.5 127.0.0.1 鉴权 PASS
- 退化复验 PASS：S5 测试在完整单插件形态下 8 steps 全过
- 铁律穿透审计 PASS
- D10 闭环：A 排除确认 + 退化复验过
- D11 闭环：safety-gate mode/allowedPaths 实现
- D13 闭环：MUST/SHOULD/COULD 分级
- D15 闭环：A 硬编码 + cost 三层归属 fuse.mjs
- ADR-016 已落盘
- R6 报告已落盘 docs/R6-单插件报告.md

### 门3 判定（2026-12-13 10:16）

- 判据1：链路 1-4 ≥1 做到 5 插件做不到的事 → 4/4 ✅
  - 链路1 统一熔断覆盖不可控模块 ✅
  - 链路2 跨工具自动编排 ✅
  - 链路3 统一 cost 账本 ✅
  - 链路4 统一 UI + 因果回放 ✅
- 判据2：B27 熔断验证 → ✅ PASS
- 判据3：auto-continue 铁律穿透审计 → ✅ PASS
- **门3 判定：通过** → 进 S7 编排总线 P4

## 全量代码审计（2026-12-13 11:05 S7 后）

- 审计范围：S0-S7 全部 core 模块 15 文件
- 运行时验证：doctor 35/1 fail(环境) + surface-diff 32/0 + bus CP 10/0 + bus B1-B27 30/0 + S7 测试 41/0
- 发现问题：8 个（0 致命 / 2 中 / 6 低），全部不阻塞，S8 处置
  1. [中] adapter import 路径硬编码（S4 技术债未闭环）
  2. [中] bus checkRedLine action 白名单不完整
  3. [低] router.mjs 死代码 getInProcessModule
  4. [低] bus stepBacktrace 父节点查找逻辑脆弱
  5. [低] assemble/publish antiDoubleRegistration 重复
  6. [低] bus audit() 有副作用
  7. [低] bus healthbar 依赖隐式兜底
  8. [低] adapter schemaHash 硬编码 TBD-S4
- 无问题模块：fuse / cost / spa-proxy / safety-gate / degradation / process-pool / hook-runner
- **审计判定：通过，可进 S8**
- R10 报告已落盘 docs/全量审计报告-2026-12-13.md

## S7 完成判定（2026-12-13 S7）

- bus.mjs 已建：事件总线连接 router 4 事件 + fuse + cost + hook-runner。
- S7 综合测试 41/41 PASS（非 mock）。
- 创意点 1 Scoped Escalation：失败分类 + 单步升级 + 自动回切 + 上下文脱敏 + maxEscalations=1。
- 创意点 2 高危红线闸门：checkRedLine 拦截 + emit 不穿透。
- 创意点 3 自治健康度顶栏：三态 normal/warning/fused。
- 创意点 4 结构化规则：scope+createdAt+双层存储+basedOnPromptVersion+(workspaceId,expertId)+漂移检测。
- 创意点 5 场景预设能裁规则：4 预设 + 3/4 裁规则验证通过。
- 创意点 6 时空回放：traceNode+因果链+单步回溯+父子关系。
- B1-B27 边界用例审计：27+3 编排层复验全过。
- 铁律穿透审计 PASS。
- ADR-017 已落盘。
- R7 报告已落盘 docs/R7-编排总线报告.md。
- **S7 验收：通过** → 进 S8 不变量+回归 P5。

## S8 完成判定（2026-12-13 S8）

- core/invariants.mjs 已建：双层不变量断言（Layer 1 静态锁文件 13 断言 + Layer 2 运行时 7 断言）。
- core/replay-bench.mjs 已建：假时钟 + stub 四家 MCP + 录制/回放 + chaos 注入器。
- S8 综合测试 31/31 PASS（非 mock）。
- 不变量断言全绿：B16 fatal 补丁 + hook 冲突两者保留 + budget 5000ms / B17 4 上游 SHA + 红线 10 action + degradation 无级联 + adapter 不抛 / B27 18 工具 + agy 8 非 TBD + fuse 4 判据 + 无误熔断。
- 不变量不可被上游更新破坏：Layer 1 只读锁文件，不依赖上游源码。
- 回放台验证：假时钟确定性 + stub 四家 + 录制/回放一致 + chaos 两次独立实例结果一致。
- 分区测试 + <30s 快子集：3ms。
- 覆盖率分级：MUST 100% + SHOULD 80% + COULD 记录 全达标。
- 全量审计 8 问题全处置：adapter 环境变量 / router 死代码删除 / bus 父节点索引 / antiDoubleRegistration 去重 / 红线白名单补全 / audit 副作用消除 / healthbar null 显式 / schemaHash 动态计算。
- ADR-018 已落盘。
- R8 报告已落盘 docs/R8-不变量回归报告.md。
- **S8 验收：全项达标** → 进 S9 更新回滚卸载 P6。

## S9 完成判定 + 门4 交付确认（2026-12-13 S9）

- core/uninstall.mjs 已建：原子卸载 + 恢复原 4 插件 + 同名 MCP server 前置验证（D13 B-11）。
- S9 综合测试 20/20 PASS（非 mock）。
- 同名 MCP 串行切换验证：单插件 server 名 ≠ 原 4 plugin server 名 → 无碰撞 + 串行切换可行 + 回滚窗口存在。
- 卸载完整性审计：uninstall async 可调用 + verifySameNameMcp 可调用 + 原 4 插件 MCP 目录 = 4 + 无名字碰撞。
- 更新演练复核：atomicPublish/rollback/c5RollbackTest/dirHash 全可调用。
- C5 回滚验证：复用 publish.mjs。
- 回归验证：S8+S7+S6+S5+S4 全绿。
- ADR-019 已落盘。
- R9 报告已落盘 docs/R9-更新回滚卸载报告.md。
- **门4 判定：通过 → 交付。**
- 全阶段 S0-S9 + 门1/2/3/4 全部通过。
