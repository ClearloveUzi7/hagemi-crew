// bus.mjs · S7 编排总线 P4
// 事件总线 — 连接 router 4 事件 + fuse + cost + hook-runner + 6 创意点
//
// 设计依据：
// - ADR-004: 创意点 1 Scoped Escalation — 单步升级 + 自动回切 + 上下文脱敏
// - ADR-010: 失败分类 auth/config 停 / transient 重试 / capability 升维 + maxEscalationsPerRun=1
// - ADR-005: 创意点 4 结构化规则 — scope + createdAt + 双层存储
// - ADR-011: basedOnPromptVersion + (workspaceId, expertId) + 落点说明
// - ADR-006: 创意点 6 时空回放 — traceId 因果链视图单步回溯
// - ADR-009: cost 三层互补
// - integration-surface creativePoint5: 场景预设能裁规则（D12 B-10）
// - auto-continue 铁律: 总线不得穿透红线
//
// bus 职责：
// 1. 事件分发：worker-failure / rule-inject / trace-emit / fuse-check
// 2. 创意点 1: Scoped Escalation — 失败分类 + 单步升级 + 自动回切 + 上下文脱敏
// 3. 创意点 4: 结构化规则 — scope + createdAt + 双层存储 + basedOnPromptVersion
// 4. 创意点 5: 场景预设能裁规则 — 常驻规则付 token，场景预设裁规则
// 5. 创意点 6: 时空回放 — traceId 因果链视图
// 6. 创意点 2/3: 红线闸门接口 + 健康度顶栏数据源
// 7. 铁律穿透防护：auto-continue 红线不穿透总线

import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createFuse } from './fuse.mjs';
import { createCostLedger } from './cost.mjs';
import { createHookRunner } from './hook-runner.mjs';

const LOG_TAG = '[stitu-o]';

// 失败分类（ADR-010）
const FAILURE_CLASSES = {
  AUTH: 'auth',           // 认证/配置错误 → 立刻停
  TRANSIENT: 'transient', // 瞬时错误 → 原样重试
  CAPABILITY: 'capability', // 能力不足 → 升维
};

// 场景预设定义（创意点 5）
// D12 B-10: 常驻规则付 token（永久驻留每会话），场景预设必须能裁规则不能只裁工具
const SCENE_PRESETS = {
  'frontend-polish': {
    label: '前端精修',
    description: 'UI 细节打磨，只留前端相关规则',
    toolWhitelist: ['so_agency_search_experts', 'so_agency_get_expert', 'so_agency_recommend_experts', 'so_orbit_list_models'],
    ruleScopes: ['*.tsx', '*.css', '*.vue', '*.html', 'frontend'], // 场景预设能裁规则：只保留这些 scope
    modelTier: 'fast',
  },
  'large-refactor': {
    label: '大型重构',
    description: '跨文件重构，全规则 + 强模型',
    toolWhitelist: null, // null = 全部工具
    ruleScopes: null,    // null = 全部规则（不裁）
    modelTier: 'strong-reasoning',
  },
  'quick-fix': {
    label: '快速修复',
    description: '单点 bug 修复，最小规则集',
    toolWhitelist: ['so_agency_search_experts', 'so_agency_get_expert', 'so_worker_execute', 'so_auto_continue'],
    ruleScopes: ['error-handling', '*.ts'], // 只留错误处理规则
    modelTier: 'fast',
  },
  'security-audit': {
    label: '安全审计',
    description: '只读审计，不写文件',
    toolWhitelist: ['so_agency_search_experts', 'so_agency_get_expert', 'so_worker_history', 'so_worker_list_models', 'so_orbit_list_models'],
    ruleScopes: ['security', 'auth', 'credential'], // 只留安全相关规则
    modelTier: 'strong-reasoning',
  },
};

// 默认常驻规则（创意点 4 + 创意点 5）
// 这些规则永久驻留每会话，付 token（D12 B-10）
const DEFAULT_RESIDENT_RULES = [
  {
    id: 'rule-001',
    scope: ['*.ts', '*.tsx', '*.js'],
    content: '禁止 any 类型，必须用显式类型注解',
    createdAt: '2026-12-13',
    basedOnPromptVersion: 'v6-2026-12-13',
    storage: 'general',
    workspaceId: null,
    expertId: null,
  },
  {
    id: 'rule-002',
    scope: ['windows-process', 'powershell'],
    content: 'PowerShell 命令必须传 WaitMsBeforeAsync，禁止 && 链式',
    createdAt: '2026-12-13',
    basedOnPromptVersion: 'v6-2026-12-13',
    storage: 'general',
    workspaceId: null,
    expertId: null,
  },
  {
    id: 'rule-003',
    scope: ['security', 'auth', 'credential'],
    content: '禁止在日志/输出中打印密钥、token、密码',
    createdAt: '2026-12-13',
    basedOnPromptVersion: 'v6-2026-12-13',
    storage: 'general',
    workspaceId: null,
    expertId: null,
  },
  {
    id: 'rule-004',
    scope: ['error-handling'],
    content: '所有外部调用必须 try/catch + 降级，不崩主进程',
    createdAt: '2026-12-13',
    basedOnPromptVersion: 'v6-2026-12-13',
    storage: 'general',
    workspaceId: null,
    expertId: null,
  },
];

export function createBus(options = {}) {
  const {
    fuseConfig = {},
    adapter = null,
    sourcePaths = {},
    workspaceId = 'default',
    dataDir = '.',
  } = options;

  const fuse = createFuse(fuseConfig);
  const cost = createCostLedger();
  const runner = createHookRunner();
  const eventLog = [];
  const traceStore = new Map(); // traceId -> causal chain
  const rules = []; // 结构化规则（创意点 4）
  const activePreset = { preset: null }; // 当前场景预设（创意点 5）
  const escalationState = { currentRun: null, escalationsUsed: 0, maxEscalations: 1 }; // 创意点 1

  // 规则持久化（ADR-005 双层存储：项目级 .agy/rules + 全局 ~/.gemini/stitu-o-studio/rules）
  const rulesFile = join(dataDir, '.agy', 'rules', 'rules.json');
  function isStubSkillRule(r) {
    return /启用 Agent Skill \[[^\]]+\] \([^)]*\)，遵循其标准工作流规范执行任务。?\s*$/.test(String(r?.content || ''));
  }
  function loadRules() {
    let changed = false;
    try {
      if (existsSync(rulesFile)) {
        const arr = JSON.parse(readFileSync(rulesFile, 'utf8'));
        if (Array.isArray(arr)) {
          // 按 id 去重：同 id 保留真实正文（旧版占位句不覆盖真实内容），后写覆盖旧值
          const byId = new Map();
          for (const r of arr) {
            if (!r || typeof r !== 'object' || !r.id) { changed = true; continue; }
            const prev = byId.get(r.id);
            if (!prev) { byId.set(r.id, r); continue; }
            changed = true;
            if (isStubSkillRule(r) && !isStubSkillRule(prev)) continue;
            byId.set(r.id, r);
          }
          const seen = new Set(rules.map(r => r.id));
          for (const r of byId.values()) {
            if (seen.has(r.id)) { changed = true; continue; }
            const normalized = { ...r };
            // 修复历史遗留：项目规则缺失 workspaceId 会被 getActiveRules 过滤掉
            if (normalized.storage === 'project' && !normalized.workspaceId) {
              normalized.workspaceId = workspaceId;
              changed = true;
            }
            seen.add(r.id);
            rules.push(normalized);
          }
        }
      }
      if (changed) persistRules();
    } catch (e) { log('RULE-LOAD-FAIL', e.message); }
  }
  function persistRules() {
    try { mkdirSync(dirname(rulesFile), { recursive: true }); writeFileSync(rulesFile, JSON.stringify(rules, null, 2), 'utf8'); }
    catch (e) { log('RULE-PERSIST-FAIL', e.message); }
  }

  // 初始化常驻规则 + 从磁盘加载已沉淀规则
  for (const r of DEFAULT_RESIDENT_RULES) rules.push({ ...r });
  loadRules();

  function log(event, detail, traceId) {
    const tid = traceId || randomUUID().slice(0, 8);
    eventLog.push({ ts: new Date().toISOString(), event, detail, traceId: tid });
    if (eventLog.length > 2000) eventLog.shift();
    console.error(`${LOG_TAG} bus ${event} ${detail || ''} traceId=${tid}`);
    return tid;
  }

  // ============================================================
  // 创意点 1: Scoped Escalation（ADR-004 + ADR-010）
  // 单步升级 + 自动回切 + 上下文脱敏 + 失败分类
  // ============================================================

  // 失败分类（ADR-010）
  function classifyFailure(error) {
    const msg = String(error || '').toLowerCase();
    if (/auth|unauthorized|forbidden|401|403|api key|token|credential/.test(msg)) {
      return FAILURE_CLASSES.AUTH;
    }
    if (/timeout|network|429|rate limit|transient|temporarily|enotfound|econnreset/.test(msg)) {
      return FAILURE_CLASSES.TRANSIENT;
    }
    return FAILURE_CLASSES.CAPABILITY;
  }

  // 上下文脱敏（ADR-004）— 只传 原始任务目标 + 最近 diff + 报错堆栈，不传全量历史
  function desensitizeContext(originalTask, latestDiff, errorStack) {
    return {
      originalTask,           // 原始任务目标
      latestDiff,             // 最近一次 diff
      errorStack,             // 报错堆栈
      // 不传: 失败模型前两轮全量历史（防锚定效应）
      _noFullHistory: true,
    };
  }

  // 单步作用域升级
  async function escalate(originalTask, latestDiff, errorStack, traceId) {
    // 升维本身熔断（ADR-010: maxEscalationsPerRun = 1）
    if (escalationState.escalationsUsed >= escalationState.maxEscalations) {
      log('ESCALATE-BLOCKED', `max=${escalationState.maxEscalations}`, traceId);
      return { escalated: false, reason: 'max-escalations-exceeded' };
    }

    const failureClass = classifyFailure(errorStack);
    log('ESCALATE-CLASS', `class=${failureClass}`, traceId);

    // auth/config → 立刻停
    if (failureClass === FAILURE_CLASSES.AUTH) {
      log('ESCALATE-AUTH-STOP', 'auth failure, stop', traceId);
      return { escalated: false, reason: 'auth-failure-stop', action: 'stop' };
    }

    // transient → 原样重试（不升维）
    if (failureClass === FAILURE_CLASSES.TRANSIENT) {
      log('ESCALATE-TRANSIENT-RETRY', 'transient error, retry original', traceId);
      return { escalated: false, reason: 'transient-retry', action: 'retry' };
    }

    // capability → 升维（单步作用域升级）
    escalationState.escalationsUsed++;
    const scopedContext = desensitizeContext(originalTask, latestDiff, errorStack);
    log('ESCALATE-CAPABILITY', `escalationsUsed=${escalationState.escalationsUsed}`, traceId);

    // 触发 rule-inject 事件（召唤专家）
    const expertPayload = {
      action: 'summon-expert',
      context: scopedContext,
      originalTask,
      traceId,
    };
    const hookResult = await runner.run('rule-inject', expertPayload, ['rule-inject-expert-summon']);

    return {
      escalated: true,
      action: 'escalate',
      failureClass,
      scopedContext,
      expertResult: hookResult,
      escalationsUsed: escalationState.escalationsUsed,
    };
  }

  // 自动回切（ADR-004: 该子步返回成功 → 总线自动切回常规档位）
  function autoDeescalate(traceId) {
    if (escalationState.escalationsUsed > 0) {
      log('DEESCALATE', `reset from ${escalationState.escalationsUsed}`, traceId);
      escalationState.escalationsUsed = 0;
    }
    return { deescalated: true, escalationsUsed: 0 };
  }

  // ============================================================
  // 创意点 4: 结构化规则（ADR-005 + ADR-011）
  // scope + createdAt + 双层存储 + basedOnPromptVersion + (workspaceId, expertId)
  // ============================================================

  // 添加/更新结构化规则（同 id 覆盖，避免重复注入堆积）
  function addRule(rule) {
    const storage = rule.storage || 'general';
    const fullRule = {
      id: rule.id || `rule-${Date.now()}-${rules.length}`,
      scope: Array.isArray(rule.scope) ? rule.scope : (rule.scope ? [rule.scope] : []), // 匹配 *.tsx / windows-process 等
      content: rule.content,
      createdAt: rule.createdAt || new Date().toISOString().slice(0, 10),
      updatedAt: rule.updatedAt || new Date().toISOString(),
      basedOnPromptVersion: rule.basedOnPromptVersion || 'v6-2026-12-13',
      storage, // general | project
      workspaceId: rule.workspaceId || (storage === 'project' ? workspaceId : null), // 项目规则按 (workspaceId, expertId) 存
      expertId: rule.expertId || null,
    };
    const idx = rules.findIndex(r => r.id === fullRule.id);
    let updated = false;
    let savedRule = fullRule;
    if (idx >= 0) {
      const prev = rules[idx];
      savedRule = { ...prev, ...fullRule, createdAt: prev.createdAt || fullRule.createdAt };
      rules[idx] = savedRule;
      updated = true;
    } else {
      rules.push(fullRule);
    }
    persistRules();
    log('RULE-ADD', `${fullRule.id} scope=${fullRule.scope.join(',')} storage=${fullRule.storage}${updated ? ' upsert' : ''}`);
    return { ok: true, rule: savedRule, updated };
  }

  // 删除规则（支持取消已注入的 Skill / 避坑规则）
  function deleteRule(id) {
    const key = String(id || '').trim();
    if (!key) return { ok: false, error: 'rule id required' };
    const idx = rules.findIndex(r => r.id === key);
    if (idx < 0) return { ok: false, error: 'rule not found' };
    const [removed] = rules.splice(idx, 1);
    persistRules();
    log('RULE-DEL', key);
    return { ok: true, removed };
  }

  // 匹配当前任务上下文的规则（条件注入 + 创意点 5 场景预设裁规则）
  function matchRules(context) {
    const scopes = context?.scopes || [];
    const wsId = context?.workspaceId || workspaceId;
    const matched = rules.filter(r => {
      // 场景预设裁规则（创意点 5）— 如果设了 ruleScopes，只保留匹配的
      if (activePreset.preset) {
        const preset = SCENE_PRESETS[activePreset.preset];
        if (preset && preset.ruleScopes) {
          // scope 含 '*' 的通配规则（如注入的 Skill）不应被场景预设裁掉
          const intersect = r.scope.includes('*') || r.scope.some(s => preset.ruleScopes.includes(s));
          if (!intersect) return false;
        }
      }
      // scope 匹配：未传 scopes 时返回当前预设下所有有效规则；传了 scopes 时按交集过滤
      if (scopes.length === 0 || r.scope.length === 0 || r.scope.includes('*')) return true;
      return r.scope.some(s => scopes.includes(s));
    });
    // 项目规则隔离：只返回当前 workspace 的 + 通用的
    return matched.filter(r => r.storage === 'general' || r.workspaceId === wsId);
  }

  // 获取当前生效的规则（供 /api/rules 与注入层直接获取裁剪后的活跃规则集）
  function getActiveRules(wsId) {
    return matchRules({ workspaceId: wsId || workspaceId });
  }

  // 获取当前预设完整配置（供 router 执行 toolWhitelist 与 modelTier 拦截）
  function getActivePreset() {
    if (!activePreset.preset) return null;
    return { id: activePreset.preset, ...SCENE_PRESETS[activePreset.preset] };
  }

  // 规则漂移检测（ADR-011: basedOnPromptVersion）
  function detectDrift(currentPromptVersion) {
    const drifts = [];
    for (const r of rules) {
      if (r.basedOnPromptVersion !== currentPromptVersion) {
        drifts.push({
          ruleId: r.id,
          basedOnPromptVersion: r.basedOnPromptVersion,
          currentPromptVersion,
          status: 'drifted',
        });
      }
    }
    return drifts;
  }

  // ============================================================
  // 创意点 5: 场景预设能裁规则（D12 B-10）
  // 常驻规则付 token（永久驻留每会话），场景预设必须能裁规则不能只裁工具
  // ============================================================

  // 激活场景预设
  function activatePreset(presetName) {
    const preset = SCENE_PRESETS[presetName];
    if (!preset) {
      return { ok: false, error: `unknown preset: ${presetName}` };
    }
    activePreset.preset = presetName;
    log('PRESET-ACTIVATE', `${preset.label} ruleScopes=${preset.ruleScopes ? preset.ruleScopes.join(',') : 'all'}`);

    // 验证裁规则生效：匹配规则看是否被裁
    const testScopes = preset.ruleScopes || ['*.ts'];
    const matched = matchRules({ scopes: testScopes });
    const allRules = rules.filter(r => r.storage === 'general');
    const matchedGeneral = matched.filter(r => r.storage === 'general');
    const cutCount = allRules.length - matchedGeneral.length;

    return {
      ok: true,
      preset: presetName,
      label: preset.label,
      ruleScopes: preset.ruleScopes,
      toolWhitelist: preset.toolWhitelist,
      modelTier: preset.modelTier,
      cutRules: cutCount, // 被裁掉的规则数
      remainingRules: matched.length,
    };
  }

  // 取消场景预设
  function deactivatePreset() {
    const prev = activePreset.preset;
    activePreset.preset = null;
    log('PRESET-DEACTIVATE', `was=${prev}`);
    return { ok: true, previous: prev };
  }

  // 验证场景预设能裁规则（创意点 5 验收）
  function verifyPresetCutsRules() {
    const results = [];
    for (const [name, preset] of Object.entries(SCENE_PRESETS)) {
      if (!preset.ruleScopes) {
        // ruleScopes = null = 不裁规则（如 large-refactor）
        results.push({ preset: name, cutsRules: false, reason: 'ruleScopes=null (no cut)' });
        continue;
      }
      // activate and check
      const act = activatePreset(name);
      const cuts = act.cutRules > 0;
      results.push({
        preset: name,
        cutsRules: cuts,
        cutRules: act.cutRules,
        remainingRules: act.remainingRules,
        totalResident: DEFAULT_RESIDENT_RULES.length,
      });
      // 验证后恢复
      deactivatePreset();
    }
    const allCuts = results.filter(r => r.cutsRules).length > 0;
    return {
      ok: allCuts,
      results,
      summary: `${results.filter(r => r.cutsRules).length}/${results.length} presets cut rules`,
    };
  }

  // ============================================================
  // 创意点 6: 时空回放 — traceId 因果链视图（ADR-006）
  // ============================================================

  // 记录 trace 节点
  function traceNode(traceId, source, action, detail, parentId) {
    const node = {
      traceId,
      source,       // 星轨 / 协奏台 / 总线 / auto-continue / 专家
      action,       // 路由至 / Worker 失败 / 触发换脑 / 拦截 / 召唤专家
      detail,
      ts: new Date().toISOString(),
      parentId,     // 父 traceId（因果链）
    };
    if (!traceStore.has(traceId)) traceStore.set(traceId, []);
    traceStore.get(traceId).push(node);
    log('TRACE-NODE', `${source} ${action} parent=${parentId || 'root'}`, traceId);
    return node;
  }

  // 获取因果链（单步回溯）
  function getCausalChain(traceId) {
    const chain = traceStore.get(traceId) || [];
    // 按 ts 排序
    return chain.sort((a, b) => new Date(a.ts) - new Date(b.ts));
  }

  // 单步回溯（从当前 traceId 找父节点）
  function stepBacktrace(traceId) {
    const chain = getCausalChain(traceId);
    if (chain.length === 0) return { traceId, chain: [], steps: [] };
    // 构建回溯路径：从最后一个节点往父节点回溯
    const steps = [];
    let current = chain[chain.length - 1];
    while (current) {
      steps.push({
        traceId: current.traceId,
        source: current.source,
        action: current.action,
        detail: current.detail,
        ts: current.ts,
      });
      if (!current.parentId) break;
      // 找父节点
      const parentId = current.parentId;
      const parentChain = traceStore.get(parentId) || [];
      current = parentChain[parentChain.length - 1] || parentChain[0];
      if (!current) {
        // 父 trace 不在 store，记录后停止
        steps.push({ traceId: parentId, source: 'external', action: 'parent-not-in-store', ts: '' });
        break;
      }
    }
    return { traceId, chain: chain.length, steps };
  }

  // ============================================================
  // event:worker-failure → 创意点 1 编排层复验
  // ============================================================

  async function handleWorkerFailure(payload) {
    const { tool, error, traceId } = payload;
    const tid = log('WORKER-FAILURE', `${tool} ${String(error).slice(0, 80)}`, traceId);

    // 记录 trace 节点（创意点 6）
    traceNode(tid, '协奏台', 'Worker 失败', `${tool}: ${error}`, traceId);

    // 创意点 1: Scoped Escalation
    const originalTask = payload.originalTask || `worker-${tool}`;
    const latestDiff = payload.latestDiff || '';
    const escalation = await escalate(originalTask, latestDiff, error, tid);

    // 记录 escalation trace 节点
    if (escalation.escalated) {
      traceNode(tid, '总线', '触发换脑+召唤专家', `class=${escalation.failureClass}`, traceId);
    } else if (escalation.action === 'stop') {
      traceNode(tid, '总线', 'auth 失败停止', escalation.reason, traceId);
    } else if (escalation.action === 'retry') {
      traceNode(tid, '总线', 'transient 重试', escalation.reason, traceId);
    }

    // 成本记录
    cost.recordRequest(tid, 'fast', 'escalation-check');

    return { ok: true, traceId: tid, escalation };
  }

  // ============================================================
  // event:rule-inject → 创意点 4 结构化规则注入
  // ============================================================

  async function handleRuleInject(payload) {
    const { context, traceId } = payload;
    const tid = log('RULE-INJECT', `scopes=${(context?.scopes || []).join(',')}`, traceId);

    // 匹配规则（含场景预设裁规则）
    const matched = matchRules(context || {});
    traceNode(tid, '总线', '规则注入', `matched=${matched.length}`, traceId);

    // 触发 hook
    const hookPayload = { rules: matched, context, traceId: tid };
    const hookResult = await runner.run('rule-inject', hookPayload, ['rule-inject-structured']);

    return { ok: true, traceId: tid, matched: matched.length, rules: matched, hookResult };
  }

  // ============================================================
  // event:trace-emit → 创意点 6 时空回放
  // ============================================================

  function handleTraceEmit(payload) {
    const { source, action, detail, parentTraceId, traceId } = payload;
    const tid = traceId || randomUUID().slice(0, 8);
    traceNode(tid, source, action, detail, parentTraceId);
    return { ok: true, traceId: tid, node: { source, action, detail } };
  }

  // ============================================================
  // event:fuse-check → B27 熔断编排层复验 + 联动暂停 18797 自动续跑
  // ============================================================

  async function handleFuseCheck(payload) {
    const { runId, modelType, state, traceId } = payload;
    escalationState.currentRun = runId || escalationState.currentRun || 'default';
    const tid = log('FUSE-CHECK', `run=${escalationState.currentRun} model=${modelType}`, traceId);

    // 记录 trace 节点
    traceNode(tid, '总线', '熔断检查', `run=${escalationState.currentRun}`, traceId);

    // 调用 fuse
    const result = fuse.checkAutoContinue(escalationState.currentRun, modelType, state);

    let acPaused = false;
    if (result.fused) {
      traceNode(tid, '总线', '熔断触发', `reason=${result.reason}`, traceId);
      // 深度联动：触发熔断时主动通知 auto-continue 引擎 (18797) 暂停，防止继续烧额度
      const acBase = process.env.STITUO_AUTOCONTINUE_BASE || 'http://127.0.0.1:18797';
      try {
        const stRes = await fetch(`${acBase}/api/state`);
        if (stRes.ok) {
          const st = await stRes.json();
          if (st?.config?.enabled !== false) {
            // 使用幂等 POST /api/config 而非 /toggle，避免并发下反向切换；必须带本机 Origin 头否则 403
            const toggleRes = await fetch(`${acBase}/api/config`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Origin': acBase },
              body: JSON.stringify({ enabled: false }),
            });
            if (toggleRes.ok) {
              acPaused = true;
              traceNode(tid, 'auto-continue', '熔断联动暂停', `已暂停 18797 续跑 (${result.reason})`, tid);
              log('FUSE-LINK-AC-PAUSE', `paused 18797 reason=${result.reason}`, tid);
            } else {
              const errText = await toggleRes.text().catch(() => '');
              traceNode(tid, 'auto-continue', '熔断联动暂停失败', `HTTP ${toggleRes.status} ${errText.slice(0, 120)}`, tid);
              log('FUSE-LINK-AC-FAIL', `HTTP ${toggleRes.status} ${errText.slice(0, 120)}`, tid);
            }
          }
        }
      } catch (e) {
        log('FUSE-LINK-AC-SKIP', e.message, tid);
      }
    }

    return { ok: true, traceId: tid, fuse: result, acPaused };
  }

  // ============================================================
  // 创意点 3: 自治健康度顶栏数据源
  // ============================================================

  function healthbar() {
    // S8 审计问题 7 修复：显式处理 null，不依赖隐式兜底
    const fuseStatus = escalationState.currentRun ? fuse.status(escalationState.currentRun) : null;
    const costStatus = cost.getTotalCost();
    const preset = activePreset.preset;
    const degrade = runner.getEventLog().length;

    // 三态呼吸感：normal / warning / fused
    let state = 'normal';
    if (fuseStatus?.fused) state = 'fused';
    else if (fuseStatus && (fuseStatus.autoContinues >= fuseStatus.maxAutoContinue - 1 || fuseStatus.noProgressCount >= 1)) state = 'warning';

    return {
      state, // normal / warning / fused
      preset,
      autoContinue: fuseStatus ? `${fuseStatus.autoContinues}/${fuseStatus.maxAutoContinue}` : '0/3',
      computeUnits: fuseStatus ? `${fuseStatus.computeUnitsUsed}/${fuseStatus.computeUnitsBudget}` : '0/25',
      cost: `$${costStatus.cost.toFixed(4)}`,
      escalationsUsed: escalationState.escalationsUsed,
      degradeEvents: degrade,
      timestamp: new Date().toISOString(),
    };
  }

  // ============================================================
  // 创意点 2: 高危红线闸门接口（safety-gate 已在 S5 建，bus 不穿透）
  // ============================================================

  // 总线不得穿透 auto-continue 铁律
  function checkRedLine(action, traceId) {
    // 文件/终端/Git/凭据 永不自动确认
    const redLineActions = ['file-write', 'file-delete', 'terminal-exec', 'git-push', 'git-commit', 'git-merge', 'git-rebase', 'git-reset', 'credential-access', 'network-outbound'];
    if (redLineActions.includes(action)) {
      log('RED-LINE-BLOCK', action, traceId);
      return { allowed: false, reason: 'red-line: requires human approval', action };
    }
    return { allowed: true, action };
  }

  // ============================================================
  // 事件分发主入口
  // ============================================================

  async function emit(eventName, payload) {
    const traceId = payload?.traceId || randomUUID().slice(0, 8);
    log('EMIT', `${eventName}`, traceId);

    // 铁律穿透检查：bus 不得穿透红线
    if (payload?.redLineAction) {
      const rl = checkRedLine(payload.redLineAction, traceId);
      if (!rl.allowed) {
        return { ok: false, traceId, redLine: rl };
      }
    }

    switch (eventName) {
      case 'worker-failure': return handleWorkerFailure({ ...payload, traceId });
      case 'rule-inject':    return handleRuleInject({ ...payload, traceId });
      case 'trace-emit':     return handleTraceEmit({ ...payload, traceId });
      case 'fuse-check':     return handleFuseCheck({ ...payload, traceId });
      default:
        log('UNKNOWN-EVENT', eventName, traceId);
        return { ok: false, error: `unknown event: ${eventName}`, traceId };
    }
  }

  // ============================================================
  // 注册 hook（委托给 hook-runner）
  // ============================================================

  function registerHook(name, fn, paths, scope) {
    runner.register(name, fn, paths, scope);
    log('HOOK-REGISTER', name);
    return { ok: true, name };
  }

  // ============================================================
  // 全链路审计
  // ============================================================

  function audit() {
    const chain = [...traceStore.values()].flat();
    // S8 审计问题 6 修复：audit 只读，不调用有副作用的 verifyPresetCutsRules
    const presets = { note: 'verifyPresetCutsRules has side effects, skipped in audit', activePreset: activePreset.preset };
    const drifts = detectDrift('v6-2026-12-13');
    return {
      events: {
        workerFailure: eventLog.filter(e => e.event === 'WORKER-FAILURE').length,
        ruleInject: eventLog.filter(e => e.event === 'RULE-INJECT').length,
        traceEmit: eventLog.filter(e => e.event === 'TRACE-NODE').length,
        fuseCheck: eventLog.filter(e => e.event === 'FUSE-CHECK').length,
      },
      creativePoints: {
        cp1_scopedEscalation: {
          escalationsUsed: escalationState.escalationsUsed,
          maxEscalations: escalationState.maxEscalations,
          classifyFn: typeof classifyFailure,
          desensitizeFn: typeof desensitizeContext,
          autoDeescalateFn: typeof autoDeescalate,
        },
        cp4_structuredRules: {
          ruleCount: rules.length,
          driftCount: drifts.length,
          dualStorage: { general: '~/.gemini/stitu-o-studio/rules/', project: '.agy/rules/' },
          basedOnPromptVersion: true,
          workspaceId_expertId: true,
        },
        cp5_presetCutsRules: presets,
        cp6_traceReplay: {
          traceCount: traceStore.size,
          chainNodes: chain.length,
          stepBacktraceFn: typeof stepBacktrace,
          getCausalChainFn: typeof getCausalChain,
        },
      },
      healthbar: healthbar(),
      redLine: {
        busMustNotPenetrate: true,
        checkRedLineFn: typeof checkRedLine,
      },
      fuse: fuse.status(escalationState.currentRun || 'default'),
      cost: cost.getTotalCost(),
    };
  }

  // ============================================================
  // B1-B27 边界用例审计（编排层复验）
  // ============================================================


  // ============================================================
  // 创意点复核
  // ============================================================

  function verifyCreativePoints() {
    const results = { test: 'creative-points', steps: [], ok: true };
    function step(name, detail, status = 'ok') {
      results.steps.push({ step: name, detail, status });
      console.error(`${LOG_TAG} cp-verify ${name} ${detail}`);
    }

    // 创意点 1: Scoped Escalation — 单步升级 + 自动回切 + 上下文脱敏
    const ctx = desensitizeContext('fix bug', 'diff-x', 'Error: ENOENT');
    const noFullHistory = ctx._noFullHistory === true;
    const hasOriginalTask = ctx.originalTask === 'fix bug';
    const hasErrorStack = ctx.errorStack === 'Error: ENOENT';
    step('CP1-DESENSITIZE', `noFullHistory=${noFullHistory} hasTask=${hasOriginalTask} hasStack=${hasErrorStack}`,
      (noFullHistory && hasOriginalTask && hasErrorStack) ? 'ok' : 'fail');
    if (!(noFullHistory && hasOriginalTask && hasErrorStack)) results.ok = false;

    // 失败分类
    const clsAuth = classifyFailure('401 Unauthorized');
    const clsTransient = classifyFailure('timeout ECONNRESET');
    const clsCapability = classifyFailure('ENOENT no such file');
    step('CP1-CLASSIFY', `auth=${clsAuth} transient=${clsTransient} capability=${clsCapability}`,
      (clsAuth === 'auth' && clsTransient === 'transient' && clsCapability === 'capability') ? 'ok' : 'fail');
    if (!(clsAuth === 'auth' && clsTransient === 'transient' && clsCapability === 'capability')) results.ok = false;

    // maxEscalationsPerRun = 1
    step('CP1-MAX-ESC', `max=${escalationState.maxEscalations}`, escalationState.maxEscalations === 1 ? 'ok' : 'fail');
    if (escalationState.maxEscalations !== 1) results.ok = false;

    // autoDeescalate
    const dees = autoDeescalate('test-trace');
    step('CP1-AUTO-DEESCALATE', `deescalated=${dees.deescalated}`, dees.deescalated ? 'ok' : 'fail');
    if (!dees.deescalated) results.ok = false;

    // 创意点 4: 结构化规则 — scope + createdAt + 双层存储 + basedOnPromptVersion + (workspaceId, expertId)
    addRule({ scope: ['*.tsx'], content: 'test rule', storage: 'project', workspaceId: 'ws-test', expertId: 'exp-1' });
    const lastRule = rules[rules.length - 1];
    const hasScope = Array.isArray(lastRule.scope) && lastRule.scope.includes('*.tsx');
    const hasCreatedAt = !!lastRule.createdAt;
    const hasBasedOn = !!lastRule.basedOnPromptVersion;
    const hasWorkspace = lastRule.workspaceId === 'ws-test';
    const hasExpert = lastRule.expertId === 'exp-1';
    step('CP4-STRUCTURED', `scope=${hasScope} createdAt=${hasCreatedAt} basedOn=${hasBasedOn} ws=${hasWorkspace} exp=${hasExpert}`,
      (hasScope && hasCreatedAt && hasBasedOn && hasWorkspace && hasExpert) ? 'ok' : 'fail');
    if (!(hasScope && hasCreatedAt && hasBasedOn && hasWorkspace && hasExpert)) results.ok = false;

    // 漂移检测
    const drifts = detectDrift('v7-future');
    step('CP4-DRIFT', `drifts=${drifts.length}`, drifts.length > 0 ? 'ok' : 'fail');
    if (drifts.length === 0) results.ok = false;

    // 创意点 5: 场景预设能裁规则
    const presetVerify = verifyPresetCutsRules();
    step('CP5-PRESET-CUTS', presetVerify.summary, presetVerify.ok ? 'ok' : 'fail');
    if (!presetVerify.ok) results.ok = false;

    // 创意点 6: 时空回放 — traceId 因果链视图单步回溯
    const tId = 'test-trace-replay';
    traceNode(tId, '总线', '测试节点', 'detail', null);
    const chain = getCausalChain(tId);
    const back = stepBacktrace(tId);
    step('CP6-REPLAY', `chain=${chain.length} steps=${back.steps.length}`, chain.length > 0 && back.steps.length > 0 ? 'ok' : 'fail');
    if (!(chain.length > 0 && back.steps.length > 0)) results.ok = false;

    // 创意点 2: 高危红线闸门 — bus 不穿透
    const rl = checkRedLine('git-push', 'test');
    step('CP2-REDLINE', `allowed=${rl.allowed}`, rl.allowed === false ? 'ok' : 'fail');
    if (rl.allowed !== false) results.ok = false;

    // 创意点 3: 自治健康度顶栏 — 三态
    const hb = healthbar();
    const hasState = ['normal', 'warning', 'fused'].includes(hb.state);
    const hasAutoContinue = !!hb.autoContinue;
    const hasCost = !!hb.cost;
    step('CP3-HEALTHBAR', `state=${hb.state} auto=${hb.autoContinue} cost=${hb.cost}`, (hasState && hasAutoContinue && hasCost) ? 'ok' : 'fail');
    if (!(hasState && hasAutoContinue && hasCost)) results.ok = false;

    results.ok = results.steps.every(s => s.status !== 'fail');
    return results;
  }

  // ============================================================
  // 公开 API
  // ============================================================

  return {
    // 事件分发
    emit,
    registerHook,
    // 创意点 1
    escalate,
    autoDeescalate,
    classifyFailure,
    desensitizeContext,
    // 创意点 4
    addRule,
    deleteRule,
    getWorkspaceId: () => workspaceId,
    matchRules,
    getActiveRules,
    detectDrift,
    // 创意点 5
    activatePreset,
    deactivatePreset,
    getActivePreset,
    verifyPresetCutsRules,
    // 创意点 6
    traceNode,
    getCausalChain,
    stepBacktrace,
    // 创意点 2 & 3
    checkRedLine,
    healthbar,
    // 绑定运行实例（供 healthbar 真实反映当前 run 熔断与算力计数）
    setCurrentRun: (runId) => { escalationState.currentRun = runId; },
    getEscalationState: () => ({ ...escalationState }),
    // 访问器
    getRules: () => [...rules],
    getEventLog: () => [...eventLog],
    getTraceStore: () => traceStore,
    fuse,
    cost,
    runner,
    // 审计 & 验收
    audit,
    verifyCreativePoints,
    getPresets: () => ({ ...SCENE_PRESETS }),
    // 常量导出（测试用）
    FAILURE_CLASSES,
    SCENE_PRESETS,
    DEFAULT_RESIDENT_RULES,
  };
}

export { createBus as create };
