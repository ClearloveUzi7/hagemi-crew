# 全盘路线 v5 · 评审（来自专家工作台 agy-agency-agents）

> 评审对象：`全盘路线-v5-修订.md`（30,358 B / 304 行）+ `全盘路线-v5.md`（86,374 B 基线）
> 评审人位置：四上游之一（专家工作台 `agy-agency-agents`，评审时现装 v1.8.2，同日发布 v1.8.3）
> 评审依据：本机四个插件的**实际安装状态**——安装回执 `.agy-market-receipt.json`、两家的 `hooks.json`、`rules/`、星轨的 `app.asar` 补丁痕迹、四条独立 semver
> 落盘时间：2026-12-13 07:41（+08:00）
> 性质：评审记录，**只增不删**。后续结论变化另起新文件，不改本文。

---

**审阅视角**：我是四上游之一（专家工作台 `agy-agency-agents`），刚在自己仓库里做完一轮「插件清单 / 市场分类 / 版本发布」，手上有这台机器上那四个插件的**实际安装状态**——所以下文凡标「证据」的判断，都来自本机命令输出，不是纸面推演。

---

## 一句话判决

方向对（单插件是产物形态、代码形态仍分上游），但这份文档的**成本表缺了四项真实代价**，且它的 P−1 实验优先级排错了——真正承重的那个假设（F2 tools/list 重取）被排在第五位，而已被现网证伪的那个（F1 钩子共存）还在当未知数。另外有一条前提是**事实错误**：文档假设"不可控上游只 pin、永不 fork"，但这台机器上装着的两个不可控上游**已经有本地改动**。

---

## 一、我用现网事实核过的九条（不是推测）

| # | 事实 | 证据 | 对文档的影响 |
|---|---|---|---|
| 1 | 两个插件的 `PreInvocation` 钩子今天就能共存 | `auto-continue/hooks.json` 与 `external-orchestrator/hooks.json` **都**注册 `PreInvocation`（前者另有 SessionStart/PostInvocation/Stop），两个插件都正常工作 | **F1 不是未知数**，已被现网证伪式验证。真正的问题换成"同一事件的总时间预算"和"同路径文件冲突" |
| 2 | `hooks.json` 的顶层 key 是插件名 | 两份文件顶层分别是 `"auto-continue"` / `"external-orchestrator"` | 合并后只能有一个顶层 key；`timeout` 是**逐条**而非逐事件的，110s 的 Stop 与别的 Stop 叠加后是否有总上限 = 新 F1 的核心问题 |
| 3 | 两份 hook 脚本都靠相对路径吃同目录的 lib | `stop.mjs` → `../lib/engine.mjs`；`pre-invocation.mjs` → `../lib/store.mjs`、`../lib/external-model-guard.mjs` | 两家的 `hooks/pre-invocation.mjs` **相对路径同名**。合并进一个 `hooks/` 必撞；必须整树 vendor 到 `vendor/<id>/` 保住相对布局，否则要改上游 import = 已经是 fork |
| 4 | 不可控上游**已被本地改过** | `external-orchestrator/.agy-market-receipt.json` 的 `preservePaths` = `["mcp_config.json","lib/store.mjs","lib/executor.mjs","sidecars/console/index.html","mcp-server.mjs"]`；目录里另有 `mcp-server.mjs.bak-before-500steps-*`、`.bak-before-schema-min-*`、`.bak-before-worker-split-*` 与 `patches/` | "pin 1.6.8 + pull" 会**回到上游原版**，把现网在用的 5 处改动丢掉。P0 必须先把"现装 vs tag"差异做成 patch ledger |
| 5 | 星轨会改宿主 `app.asar` | `azure-orbit/lib/orbit-store.mjs:1133-1194` 探测 `app.asar`、留 `app.asar.with-neko.bak` / `app.asar.neko.bak`、装 `@electron/asar`；安装回执 `hostEnhancementKind: ["app-asar"]` | 合并后"装一次插件 = 同意打宿主二进制补丁"。同意范围从"我要模型挂载"扩张到"我要全套"，且宿主升级会让**四项功能一起**失效 |
| 6 | 安装回执已记录能力与托管文件 | `grantedCapabilities` = `{badges, mcpRemoteDomains, hookEvents, hostEnhancementKind}`；`managedFiles` 分别为 345 / 89 个 | 合并 = badges 并集（`global-rules + sidecar-ui + mcp-stdio + host-enhancement + lifecycle-hooks`）、`managedFiles` 并集、`preservePaths` 并集。任何一项没覆盖到，更新就抹用户数据 |
| 7 | 四条 semver 各自独立且在跑 | `auto-continue 0.10.0` / `azure-orbit 1.2.3` / `external-orchestrator 1.6.8` / `agy-agency-agents 1.8.2` | 单一 `version` 无法表达"专家目录没变、编排变了"；`0.10.0` 还是预 1.0，churn 最大，却被绑进全产品发布节奏 |
| 8 | 常驻规则已经在付 token | `azure-orbit/rules/AGENTS.md` 784B + `external-orchestrator/rules/AGENTS.md` 3,311B（本次会话的系统提示里就是这两段）；我这版没有 `rules/` | 合并后规则总字节不变，但会**永久驻留每个会话**。创意点 5 的"场景预设"必须能裁规则，不能只裁工具 |
| 9 | 同名 MCP server 是硬错 | 我自己仓库有守卫：`flags a sibling plugin folder that reuses this plugin's MCP server name`（M5 套件内） | 合并插件必须**独占** server id，旧四个必须先禁用 —— A/C 两形态**无法并行 A/B**，只能串行切换 + 回滚窗口。文档 P6 的"完整退回原 4 插件"缺这条前置 |

---

## 二、七处该改（按严重度）

### 缺 1（致命）合并前必须先量化"现装 ≠ 上游 tag"

文档全篇假设上游是干净的可 pin 基线。事实是 `external-orchestrator` 的 5 个文件被本地改过并被安装器列入 `preservePaths`，`azure-orbit` 也在改宿主 asar。**P0 的第一个产物不该是 `integration-surface.json`，而是 `patches/ledger.json`**：

- 取 `installedVersion` 对应的 `gitTag`（回执里有 `commitSha`，`15b57c64…` / `a298db88…`），把现装每个文件与 tag 同名文件做 sha256 对比；
- 差异逐个标注「上游已修 / 我方补丁 / 只为适配本机」，只有第二类进 ledger；
- 之后 `fetch-upstreams.mjs` 拉包时，ledger 里每条补丁必须能 apply 到新 pin 上，否则**构建失败**而不是静默丢。

不写这条，合并第一天就是"修好的 bug 回来了"，而且没人会怀疑是合并导致的。

### 缺 2（致命）合并的真实代价表少了两行：故障隔离与回滚粒度

§C 的代价表列了进程数、内存、in-process 直调、主进程角色。漏了最要命的两项：

| 代价项 | 现在（4 插件） | 合并后（1 插件） |
|---|---|---|
| 故障隔离 | 星轨打 asar 挂了 → 专家工作台照用 | asar 补丁在宿主升级后失效 → **四项功能一起报错**，且用户分不清是谁的锅 |
| 回滚粒度 | 协奏台 1.6.9 有 bug → 只回滚它 | 一次发布回滚 = 整个产品回滚；`auto-continue 0.10.0` 的日常 churn 会把其它三家一起拖进发布 |
| 同意范围 | 装星轨 = 同意 asar 补丁 | 装一次 = 同意 asar + 2 个 hook + 常驻规则 + sidecar + MCP，**且逐项不可分别拒绝** |

**因此必须加一条硬验收（我建议进 P5，且提到 P2）**：单插件必须能**在运行时退化成 4 插件形态的内部等价物**——4 个模块各有独立 kill switch 与独立 degraded 状态，`disable(moduleX)` 后其余三个功能不受影响，UI 明示哪块降级。测试至少 4 个单关闭 + 1 个全关。做不到这条，合并就是净回退，无论创意点多漂亮。

### 缺 3（严重）单一版本号会让版本语义失真

四条 semver 中 `auto-continue` 还是 `0.10.0`。合并后用户看到 `1.9.0`，无法判断自己的专家目录是 442 还是有更新、`auto-continue` 的 0.10 有没有被换掉。

- `plugin.json` 是 15 字段白名单，**放不下** pinned 映射（宿主会静默丢未知键；我这两天刚踩过这个白名单）；
- 所以 pin 图只能进伴生文件（`upstreams.lock.json`），并在三处暴露：SPA 的 About 面板、`---` Release notes（由 lock + surface-diff **生成**，不手写）、`doctor.mjs` 输出。
- 建议 version 用 `1.9.0+orbit.1.2.3.orch.1.6.8.ac.0.10.0.experts.1.8.3` 这类 build metadata 形式（semver 合法、排序不乱），或至少在 About 里逐条列。

### 缺 4（严重）hook 合并的难点被写错了

F1 不是"能不能共存"（事实 1 已答），真正要测的是：

1. **单事件总预算**：Stop 现在 110s 一条。合并后若再加一条 Stop，宿主是取和、取最大，还是超时后忽略后者？
2. **同路径冲突**：`hooks/pre-invocation.mjs` 两家同名（事实 3）。整树 vendor 是唯一不 fork 的解法，vendor 后 `hooks.json` 指向 `./vendor/<id>/hooks/...`，且 `cwd` 语义要确认是插件根。
3. **失败传播**：一条 hook 非零退出，是否阻断同一事件上的其余条目？（external-orchestrator 的 PreInvocation 挂掉会不会连带 auto-continue 的续跑逻辑）
4. **幂等**：合并后同一事件只剩一个顶层 key，宿主是否还对"插件名 ≠ 安装目录名"做 `scopedRewrite`（回执里 `scopedRewriteApplied: false`，说明有这套机制）——名字必须与目录一致，否则重写会改你的路径。

### 缺 5（严重）我这条线的硬不变量没进文档

文档的不变量覆盖了"442 专家数据完整"，但漏了三条**更容易被合并破坏**的：

| 不变量 | 为什么必须机器化 | 建议守卫 |
|---|---|---|
| 工具名 + 入参 schema 稳定 | 我的 8 个工具（`agency_search_experts` / `recommend_experts` / `get_expert` / `list_teams` / `summon_expert` / `summon_team` / `manage` / `open_ui`）被 `skills/agency-agents/SKILL.md`、用户书签、保存的提示词直接引用；合并改名 = 所有存量用法静默失效 | `public-surface.lock.json`：工具名 + inputSchema 的规范化 hash + skill frontmatter，每次发布比对，破即失败 |
| 442 数据 + aliases 目录一致 | 我这版已有 `m1/m5` 守卫（别名冲突、专家数一致性），合并后若 vendor 与生成物不同步，面板数字会假绿 | 直接搬我这套守卫进合并仓，别重写 |
| 工具名 64 字符上限 | 宿主限制，合并命名很容易超（`orchestrator_...` 前缀） | 已有断言，合并后必须对新工具再跑一遍 |

附带一条现实成本：我这套 195 个测试跑一次 **108.9s**，其中单个 M8（全量提示词核对）占 107s。四家并进一个仓后，CI 大概率 4–6 分钟。文档的"单人维护可承受"只讨论了规格重量，没算**合并后测试套件是否还跑得动**。建议按模块分区测试 + 给 P 阶段留一个 < 30s 的快子集。

### 缺 6（中）三个创意点各有未定价的坑

**创意点 1（失败自动换脑 + 召唤专家）**：召唤专家不是"免费重试"。我的专家提示词是长文本（M8 枚举全量要 107s 的那种体量），一次升维 = 新上下文 + 人设 token + 失败那次的 token。触发条件是"连续失败 2 次"，那**系统性失败**（缺 key、路径不存在、权限）会按 2 次 × N worker × 人设成本烧。必须：

- 失败先分类：`auth/config` → 立刻停；`transient` → 原样重试；`capability` → 才升维；
- 升维本身要熔断：`maxEscalationsPerRun`（建议 1），且与 `maxAutoContinuePerRun` 共用预算。

**创意点 3（Token/成本熔断）**：这里有个测量悖论——插件侧**看不见主会话的 token**。`bus.mjs` 只能看到自己发起的 MCP 调用与子进程；模型本身是宿主在跑。所以"每日费用上限硬熔断"在物理上做不到硬。文档 H23 给的严重度是"中"，我认为它该升级为**阻塞项**：熔断若无法计量就不是熔断。可行做法是把预算单位从 token 换成 `bus` 真正拥有的东西——轮次 / 工具调用次数 / 花费时间（`maxAutoContinuePerRun`、`maxStepsPerRun`），token 只在 provider 返回 usage 时作为**参考显示**，不参与裁决。

**创意点 4（一键沉淀避坑规则）**：数据模型有两个必踩的坑：

1. 覆写是"基于某版回复写的"，上游提示词一升级就语义漂移。必须存 `basedOnPromptVersion`，不一致时面板打"覆写已漂移"并给并排对比，否则会长期误导模型。
2. 项目规则按 `expertId` 存 = **跨项目泄漏**：A 项目的避坑规则会出现在 B 项目。必须按 `(workspaceId, expertId)` 存——正好复用文档 §5.2 的 `workspaceId` 定义（数据归属），别另造一套。
3. 落点放在 `~/.gemini/<...>/project-rules/` 是对的（我这边 `rules/*.md` 会被判成 `global-rules` 徽章并**每会话注入 token**，把项目规则塞进去等于给所有会话加税），但文档没写"为什么不放 rules/"——这句话值得写进去，否则后面有人图省事就挪了。

### 缺 7（中）P−1 的优先级排错了

| 实验 | 文档里的位置 | 我的判断 |
|---|---|---|
| **F2 tools/list 重取** | 第 2 位 | **升到第 1**。它是 §6.2.4 profile 裁剪的**唯一支点**；裁剪是"20 个工具常驻吃上下文"的唯一解药。F2 失败 → 裁剪不可行 → 只能回到"N 个 server" → C 形态失去大半意义。承重假设必须先测 |
| F1 钩子共存 | 第 1 位 | **降级为"总预算 + 失败传播"**，共存已由事实 1 回答 |
| F5 A 形态出局条件 | 第 5 位 | 保留，但它现在是"要不要做 C"的总闸，应该和 F2 一起先做 |
| F3 多窗口进程 | 第 3 位 | **有现成实现可抄**：我的 studio sidecar 已经做到"两个面板同时打开保持同步"（M4 有专门用例）。§5.2 的双 key 别从零设计，先读我这版怎么区分面板实例，能省一周 |
| F4 junction 发布形态 | 第 4 位 | 保留。补一条：安装回执里的 `managedFiles` 是逐文件哈希，junction/symlink 会让哈希校验行为异常，先确认 |

### 缺 8（轻）两份文档都在重复同一个流程错误

冻结说明里自述"修订块 F 起编号错位一位、§7 修订内容漏写"——这是**字母块补丁 + 86KB 单文件**的必然结果，不是手滑。冻结是对的，但可以再进一步：

- 真源只留**可执行/可校验**的四件：`integration-surface.json`（观测值）、`upstreams.lock.json`（pin）、`public-surface.lock.json`（出品面）、`patches/ledger.json`（本地补丁）；
- 散文一律**生成**（Release notes、About、doctor 输出都从这四件渲染），不手改；散文一旦手改就必然漂移；
- 决策一件一 ADR，不再攒"v6 修订补丁"。判断标准：**如果一个文档需要用字母块打补丁，它就该被拆成 N 个文件**。

我这边就是这么吃的教训：`CHANGELOG.md` 已经 113KB，手上还有一份 83KB 的 README——都在靠守卫而不是靠人记。

---

## 三、P1.8 验收要改成数字（否则 Go/No-Go 变成体感投票）

文档现在的判据是"用户确认这值得继续做"。这类主观判定最容易出**假绿灯**（我另有一个审计项目整篇都在治这个）。建议 P1.8 开跑前先写死三条数字，跑完只对照不改口径：

| 指标 | 建议阈值 | 怎么测 |
|---|---|---|
| 跨上游腿数 | 单次 run 的 trace 里 ≥ 3 条上游腿（例：worker 失败 → 星轨换模型 → 专家被召唤 → 新模型重跑成功） | `bus` 的 traceId 聚合导出，人工数 |
| 人工介入步数 | 从"失败发生"到"恢复运行"用户手动操作 = 0 步（除非触发高危红线） | 录屏/日志计步 |
| 端到端耗时 | 失败到恢复 < 90s（不含模型自身推理） | trace 时间戳 |

三条中两条达标 → 进 P2；只达标一条 → 缩到"1 条链路 + 不做 assemble.mjs"再做一周；零达标 → 停 A 形态。

---

## 四、我这边要配合改的三件事（不然我当不了干净的"可控上游"）

1. **暴露覆写 API**：`agency_append_project_rule(expertId, ruleText, {basedOnPromptVersion})`，按 `workspaceId` 落盘，不碰 `agents/`（保持 442 数据完整这条不变量）。
2. **出 `public-surface.lock.json`**：工具名 + schema hash + skill frontmatter，接进我的 `npm test`（现有 195 用例里加一个 M10）。
3. **加降级自述**：`doctor`/`/api/health` 报每个模块的可用性，供合并后的 SPA 直接渲染"哪块降级"，而不是让合并层去猜。

这三件我可以在合并开工前完成，成本约半天，且对现装用户零影响（都是新增面）。

---

## 五、总评

- **该继续做的部分**：把四家的**配置**收成一个入口（创意点 5）、把**失败排错**串成自动链路（创意点 1）、把**续跑**加上跨轮次熔断（硬伤 4 的修法）——这三件事的收益不依赖"是否单插件"，先做不吃亏。
- **该推迟的部分**：`assemble.mjs` + 全套门禁工厂。等 P1.8 的数字说话。
- **该重新审视的部分**："必须合成一个插件"这个结论。合并换来的是安装摩擦与更新一致性；付出的是故障隔离、回滚粒度、同意范围、版本语义。如果 P1.8 证明价值主要来自**链路**而不是**形态**，那么最省事的路径可能是"保留 4 个包、加一个极薄的 hub 包"（文档的 A 形态 + 一点胶水），而不是 C。
- 一句话：**先把"合并前必须先保住现网那 5 处本地改动"和"合并后必须能逐模块关掉"这两条补进文档，再谈创意点。** 这两条不补，前面所有设计都会在第一次真实更新时失效。


---

## 附录 · 证据清单（可复现）

以下命令在本机（Windows / pwsh）实际执行过，输出即上文「事实表」的来源。路径以 `$b = C:\Users\111\.gemini\config\plugins` 为基。

| 事实 | 复现命令 | 观测值 |
|---|---|---|
| 两家 hooks 都注册 PreInvocation | `Get-Content "$b\auto-continue\hooks.json"` / `"$b\external-orchestrator\hooks.json"` | 前者含 SessionStart / PreInvocation / PostInvocation / Stop；后者仅 PreInvocation；顶层 key 分别为 `"auto-continue"` / `"external-orchestrator"` |
| hook 脚本靠相对路径吃同目录 lib | `Select-String -Path "$b\auto-continue\hooks\stop.mjs","$b\external-orchestrator\hooks\pre-invocation.mjs" -Pattern '^\s*import'` | `../lib/engine.mjs` / `../lib/store.mjs`、`../lib/external-model-guard.mjs`；两家都有 `hooks/pre-invocation.mjs` |
| 不可控上游已被本地改过 | `node -e` 读 `.agy-market-receipt.json` 的 `preservePaths` / `managedFiles` / `grantedCapabilities` | external-orchestrator：preservePaths 5 项、managedFiles 89、hookEvents `["PreInvocation"]`；azure-orbit：preservePaths 空、managedFiles 345、hostEnhancementKind `["app-asar"]` |
| 星轨改宿主 app.asar | `Select-String -Path "$b\azure-orbit\lib\*.mjs" -Pattern 'asar'` | `orbit-store.mjs:1133` 探测 app.asar、`:1147` 检出 `app.asar.with-neko.bak` / `app.asar.neko.bak`、`:1194` 装 `@electron/asar` |
| 四条 semver 独立 | `node -e` 读各 `plugin.json` | auto-continue 0.10.0 / azure-orbit 1.2.3 / external-orchestrator 1.6.8 / agy-agency-agents 1.8.2 |
| 常驻规则已在付 token | `Get-ChildItem "$b\azure-orbit\rules","$b\external-orchestrator\rules"` | AGENTS.md 784 B + 3,311 B（本次会话系统提示中即为这两段）；agy-agency-agents 无 rules/ |
| 我的工具面（8 个） | `Select-String -Path mcp-server.mjs -Pattern 'name:\s*"agency_'` | search_experts / recommend_experts / get_expert / list_teams / summon_expert / summon_team / manage / open_ui |
| 我的测试成本 | `npm test` | 195 tests / 32 suites / 0 fail，108.9s，其中 M8 单项 107.2s |

**未验证项（本文中凡涉及者已标注为建议或推断，不作事实使用）**：合并后宿主对同一事件多个 hook 的时间预算策略、`scopedRewrite` 的触发条件、`managedFiles` 在 junction 下的哈希行为、主会话 token 是否对插件可见。
