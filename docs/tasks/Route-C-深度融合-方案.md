# Route C · 真·深度融合方案（把原插件拿进思图，非透传/非 iframe）

## 背景
用户否决「透传 + iframe 内嵌」方案，要求把 agy-agency-agents 的**原插件 UI 与逻辑真正搬进思图**做原生融合（同一 DOM、同一主题、同一单页）。

## 资源盘点（已核实）
- 上游 UI = `sidecars/studio/index.html`，**单文件 162,470 字节**，内联 CSS+JS，无独立 assets。
- 已实现的原生函数（可直接复用）：
  - 测评/治理徽标：`evalBadge`、`evalDetailBlock`、`toolNeedBadge`、`formatModelBadge`
  - 22 领域 + 批量启停：`populateDivisionFilter`、`divisionBatchGrid`、`renderAdminExperts`
  - 增删改/确认：`openCustomExpertModal`、`openProviderModal`、`openTeamEditorModal`、`openTeamRunnerModal`、`showConfirmModal`
  - 置顶：`togglePin`；tool-need：`detectNeedsTools`；数据：`apiFetch`
  - 渠道/团队渲染：`renderAdminProviders`、`renderAdminTeams`、`renderStudioView`、`renderPickerList`、`renderRouter`
- 设计 token：`--bg,--bg-elevated,--surface,--border,--text,--text-secondary,--blue,--green,--brand-gradient…`

## 数据来源（两者皆可，无 iframe）
- 方案1：native UI 走同源 `/api/experts* /api/teams /api/providers /api/pins /api/recommend`（后端已具备，直连上游 data layer）。
- 方案2：走现有 `so_agency_*` MCP 工具（思图现有专家页就是这么取的）。
- 关键：UI 是原生 DOM+脚本，非 iframe/非借面板。

## 两种融合形态（待用户选定）
### T 整块移植（快、保真）
把上游 `<style>` + `<script>` + `studioView` 三块视图整体搬入 `stitu_console.html`，挂成一个原生标签：
- `apiFetch` base 改为同源 `/api/*`；所有上游 id 加前缀 `agx-` 防与思图现有 id 冲突；
- 上游 CSS 变量映射到思图主题变量；
- 无 iframe。功能 100% 来自上游真实代码。
- 代价：布局仍是上游那套，需改造贴合思图观感（但同页同主题，已非"两套 UI 并排"）。

### R 拆解重建（最融合、工作量大）
把上游函数/表单/徽标**拆开并入思图现有专家页**：
- 卡片加 4 徽标（`evalBadge/toolNeedBadge/启用态/别名`）；
- 22 领域快筛替换现有 6 个；
- 详情 Drawer 结构化渲染（复用 `evalDetailBlock`）；
- 启停开关、编辑/删除（`delete_expert`/`openXxxModal`）、渠道管理网格、每专家 `bind_model`；
- 统一成思图一套视觉。
- 代价：1~2 天，需逐个搬运并重接 思图 现有 DOM。

## 10 项 ❌ → 上游函数映射（用于验收对齐）
| # | 能力 | 上游函数/接口 |
|---|---|---|
| 4 | 测评徽标 等级/命中/strikes | `evalBadge` + `/api/experts/:slug` 的 evaluation |
| 5 | 别名 aliases | `/api/experts/:slug` + `expertName/expertDesc` |
| 6 | 单专家启停 | `POST /api/experts/:slug/toggle` |
| 7 | 22 领域批量启停 | `divisionBatchGrid` + `POST /api/experts/division-toggle` |
| 8/9 | 编辑/删除专家 | `openCustomExpertModal` + `DELETE /api/experts/custom/:slug` |
| 11 | 团队编辑/删除 | `openTeamEditorModal` + `POST /api/teams` |
| 13 | 渠道管理 | `renderAdminProviders` + `openProviderModal` + `/api/providers` |
| 14 | 每专家绑定模型 | `POST /api/experts/:slug/model` + `renderModelOptions` |
| 15 | 置顶 | `togglePin` + `/api/pins` |
| 18 | tool-need | `detectNeedsTools` + `toolNeedBadge` |

## 执行步骤（选定形态后）
1. 备份 `stitu_console.html`（.bak-时间戳）。
2. 移植（T：整块；R：逐件）。
3. ID 命名空间 + CSS 变量映射到思图主题。
4. 挂载到专家页（原生标签/原生卡片，移除 iframe 方案）。
5. `node --check` + 前端内联脚本语法检查。
6. headless DOM 真机验证（徽标/领域数/启停/渠道真实渲染）+ 真数据接口核对。
7. 追加工作记录。

## 风险 / 回滚
- 风险：ID/CSS 冲突、双主题观感、事件绑定时序、上游函数依赖的全局状态。
- 回滚：覆盖回 .bak 即还原；后端 `/api` 层与本 UI 解耦，可独立保留或移除。

## 现状备注
- 本轮已做的「后端 /api 透传」可作为 native UI 的数据源保留（不是最终交付形态，但非废码）。
- 之前的 iframe「内嵌管理面」按钮在正式融合后应移除，换成本原生界面。

## 状态
- NOT RUN：融合移植尚未开始（等用户选定 T / R 形态后执行）。
