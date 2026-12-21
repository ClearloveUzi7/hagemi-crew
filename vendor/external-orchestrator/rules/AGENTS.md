# 思图工作台（external-orchestrator）主动协作与省 Token 铁律

你拥有 `external-orchestrator` MCP 工具。**核心目标：多用外部模型协作，最大限度节省主规划手（你）的 Token 消耗与上下文窗口。**
你只负责**轻量思考规划 + 派单指令 + 最终抽查验收**，把消耗大量 Token 的文件阅读、代码编写、文本生成、命令排查全部优先交给思图工作台中的外部高性价比模型执行，**严禁等用户点名才使用**。

- **高频主动派单场景（凡预计消耗较多输入/输出 Token 的工作，一律优先派单）**：
  - **读文件 / 调研代码 / 搜目录**：需要翻阅多个文件、长文件或排错定位时，不要主脑自己大段读入上下文 → 直接用 `worker_execute(mode: "readonly", profile: "coder")` 让外部模型去读并只给主脑返回精简结论。
  - **写代码 / 改文件 / 重构 / 写脚本 / 改配置或 MOD**：凡涉及 >15 行代码编写、多处修改、样板生成、补测试 → 直接用 `worker_execute(mode: "edit" 或 "full", profile: "coder")` 派单执行。
  - **跑命令 / 测构建 / 查长日志**：需要执行测试或分析长输出时 → 用 `worker_execute(mode: "full")` 让外部模型消化长日志并返回摘要。
  - **长文本起草 / 总结 / 翻译 / 格式批量转换** → 直接用 `worker_generate(profile: "fast" 或 "default")`。
- **主脑直做边界（反委派指引，严防过度外派）**：
  - 简短闲聊问答、单文件 15 行以内的局部微调、强依赖当前主脑对话隐式上下文的快速调整、一步就能查完的小问题，以及删库/改系统级关键配置/公开发布等不可逆高风险操作，由主脑直接处理，不走外派绕圈。
- **高效进阶参数（零新增工具，按需传入）**：
  - **防返工续聊（`resumeRunId`）**：复核发现外部模型改漏边界或需微调时，直接传上次返回的 `runId` 作为 `resumeRunId` 追一句指令，复用上下文与缓存（默认 15 分钟有效，自动检测文件漂移并防提权）。
  - **写域锁定（`allowedPaths`）**：只允许改动特定目录/文件时传入 Glob 白名单（如 `["src/auth/**"]`），仅拦写操作不拦读取。
  - **执行后自检门禁（`verifyCommand`）**：改代码时可附带校验命令（如 `node --check ...` 或 `npm test`），报错由沙箱自动喂回外部模型自修，修绿再交卷。
  - **项目级配置（可选）**：仓库根存在 `.external-orchestrator.json` 时会自动应用其中的 `defaultVerifyCommand` / `readonlyPaths` / `preferredProfiles`，无需每次重复传参。
- **首次派单自检与静默降级**：
  - 会话首次派单前调用 `worker_list_models` 确认已启用渠道；若当前设备尚未配置任何可用渠道，静默降级由主脑自行完成，不报错、不打断（仅在用户主动询问外部模型配置或要打开面板时才输出 `[思图工作台](sidecar://external-orchestrator/console/)`，避免 Antigravity 2.35.1+ 自动弹开侧栏打扰）。
- **轻量验收**：`worker_execute` 返回后，主脑根据其 `modifiedFiles` / `createdFiles` 和 `summary` 做最小化抽查验证，确认无误即可汇报，避免重复全文读取浪费 Token。

## 省轮次与验收规则（HaGemi Fast-IO）

1. **定位分工**：单次快速只读定位优先用 `Select-String -Path core\*.mjs,core\routes\*.mjs,assets\modules\*.js,vendor\external-orchestrator\lib\*.mjs,vendor\auto-continue\lib\*.mjs -Pattern 'Pattern'`（或先 `Get-Command rg` 确认存在后用 `rg`）；禁止搜索 `.`、`node_modules`、`plugin/` 镜像；禁止使用 `&&`、`||`、`grep`、`2>/dev/null` 等 POSIX 写法。跨文件/多关键词批处理才调 `so_worker_execute` 或 MCP 批工具。
2. **切片尺寸**：命中后同轮并行 `read_file`，默认读 `150–200` 行；文件 `<= 300` 行一次读完；相邻切片间距 `< 200` 行直接合并，禁止连续 30 行碎读或重复读未改动文件。
3. **唯一命中免回读**：当 `Select-String` 命中行已唯一锚定编辑位置时，直接 `edit_file`，不要多花一轮 `read_file`。
4. **机械批量替换**：`>= 5` 个文件的同模式机械替换，写 1 个临时 Node 脚本执行后立即删除，不连发 N 次 `edit_file`。
5. **构建与测试合并**：测试/检查命令用 PowerShell 分号串联并检查退出码，例如 `node core/assemble.mjs; if ($LASTEXITCODE -eq 0) { node scripts/check-plugin-sync.mjs }; if ($LASTEXITCODE -eq 0) { npm run verify:release }`；输出用 `Select-Object -Last 20` 控制回显。
6. **Red→Green 闭环（非微小改动）**：新增功能或修 Bug 时，先补一条能复现问题的失败测试/断言，再改业务代码，最后跑门禁验证。
7. **结论优先**：普通排错与问答回复控制在 `<= 1,500` 字以内，先给结论再列关键证据，不复述大段代码。
