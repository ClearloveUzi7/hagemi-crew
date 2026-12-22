/**
 * core/roi-engine.mjs
 * 模型 ROI（性价比）驾驶舱计算引擎：
 * 聚合外接编排运行账本（orchStore）与聊天室三层评测矩阵（evalStore），
 * 输出四象限散点数据、13 角色容灾链快照、可操作优化建议及一键 ROI 重排方案。
 * 零第三方依赖，不修改 vendor/。
 */

const QUADRANT_META = {
  sweet_spot: { zh: '甜点主力区', en: 'Sweet Spot', color: '#10b981' },
  premium: { zh: '旗舰强力区', en: 'Premium Power', color: '#6366f1' },
  budget: { zh: '轻量备选区', en: 'Light Backup', color: '#f59e0b' },
  avoid: { zh: '贵慢待换区', en: 'Replace / Demote', color: '#ef4444' }
};

const USD_PER_CNY = 1 / 7.2;

/** 将 provider.pricing 统一折算为 USD / 1M tokens 的等效综合单价（3:1 输入/输出权重，含缓存价） */
export function computePricingUsdPer1M(pricing) {
  if (!pricing || typeof pricing !== 'object') return null;
  const inRaw = Number(pricing.inputPer1M ?? pricing.input ?? NaN);
  const outRaw = Number(pricing.outputPer1M ?? pricing.output ?? NaN);
  if (!Number.isFinite(inRaw) && !Number.isFinite(outRaw)) return null;
  const cur = String(pricing.currency || 'CNY').trim().toUpperCase();
  const fx = cur === 'USD' ? 1 : (cur === 'CNY' || cur === 'RMB' ? USD_PER_CNY : 1);
  const inP = (Number.isFinite(inRaw) ? Math.max(0, inRaw) : 0) * fx;
  const outP = (Number.isFinite(outRaw) ? Math.max(0, outRaw) : 0) * fx;
  const cachedRaw = pricing.cachedInputPer1M ?? pricing.cached;
  const hasCached = cachedRaw !== undefined && cachedRaw !== null && cachedRaw !== '' && Number.isFinite(Number(cachedRaw));
  const effIn = hasCached ? (inP * 0.5 + Math.max(0, Number(cachedRaw)) * fx * 0.5) : inP;
  return Math.round((effIn * 0.75 + outP * 0.25) * 10000) / 10000;
}

/** 按任务画像计算动态路由分：支持小样本贝叶斯平滑，避免单次冷启动失败被永久打冷宫 */
export function computeDynamicRouteScore({
  okCalls = 0,
  calls = 0,
  avgLatencyMs = 3500,
  costUsdPer1M = null,
  model = '',
  healthState = 'healthy',
  profile = 'auto',
} = {}) {
  const n = Math.max(0, Number(calls) || 0);
  const ok = Math.max(0, Math.min(n, Number(okCalls) || 0));
  const priorRate = 0.85;
  const priorWeight = 5;
  const smoothedOk = (ok + priorRate * priorWeight) / (n + priorWeight);
  const healthScore = healthState === 'quarantined' ? 0.05 : (healthState === 'degraded' ? 0.55 : 1.0);
  const normLat = clamp((Number(avgLatencyMs) || 3500) / 15000, 0, 1);
  const estIdx = costUsdPer1M != null ? clamp(costUsdPer1M * 2, 0.1, 10) : estimateModelCostIndex(model);
  const normCost = clamp(estIdx / 10, 0, 1);
  const isLight = /readonly|scan|bulk|translate|fast|cheap/i.test(String(profile || ''));
  const wOk = isLight ? 0.45 : 0.65;
  const wHealth = isLight ? 0.3 : 0.45;
  const wLat = isLight ? 0.25 : 0.12;
  const wCost = isLight ? 0.35 : 0.12;
  return Math.round((wOk * smoothedOk + wHealth * healthScore - wLat * normLat - wCost * normCost) * 10000) / 10000;
}

/** 按模型名启发式估算相对单位成本指数（1 = 极便宜轻量，10 = 旗舰高价） */
export function estimateModelCostIndex(modelName = '') {
  const m = String(modelName || '').toLowerCase();
  if (!m) return 4;
  if (/(flash-lite|nano|mini|haiku|8b|7b|3b|free|lite|turbo-preview|glm-4-flash|qwen-turbo|deepseek-chat)/i.test(m)) return 1.8;
  if (/(flash|sonnet-3\.5|deepseek-v3|deepseek-r1|qwen-plus|glm-4-air|gpt-4o-mini|llama-3\.3)/i.test(m)) return 3.5;
  if (/(pro|sonnet|gpt-4o|gpt-5|o3-mini|qwen-max|glm-4-plus|claude-3\.7)/i.test(m)) return 6.8;
  if (/(opus|o1|o3(?!-mini)|ultra|405b)/i.test(m)) return 9.5;
  return 4.5;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function normalizeModelKey(providerId, model) {
  return `${String(providerId || 'unknown').trim()}::${String(model || 'default').trim()}`;
}

/**
 * 计算全量模型 ROI 驾驶舱快照
 */
export function buildRoiSummary({ orchStore, evalStore } = {}) {
  const cfg = typeof orchStore?.getPublicConfig === 'function' ? orchStore.getPublicConfig() : {};
  const providers = Array.isArray(cfg?.providers) ? cfg.providers : [];
  const enabledProviders = providers.filter((p) => p && p.enabled !== false);
  const breakers = typeof orchStore?.getBreakerStates === 'function' ? (orchStore.getBreakerStates() || {}) : {};

  // 1. 收集运行账本数据
  const recentRuns = typeof orchStore?.listRuns === 'function' ? (orchStore.listRuns(150, { includeArchived: false }) || []) : [];
  const archivedRuns = typeof orchStore?.listRuns === 'function' ? (orchStore.listRuns(150, { archived: true }) || []) : [];
  const allRuns = [...recentRuns, ...archivedRuns];

  const statsMap = new Map();
  const ensureStat = (providerId, model) => {
    const key = normalizeModelKey(providerId, model);
    if (!statsMap.has(key)) {
      const provObj = providers.find((p) => p.id === providerId);
      statsMap.set(key, {
        key,
        providerId: String(providerId || 'unknown'),
        providerName: provObj?.name || provObj?.label || String(providerId || 'unknown'),
        model: String(model || 'default'),
        enabled: provObj ? provObj.enabled !== false : false,
        calls: 0,
        okCalls: 0,
        failCalls: 0,
        totalLatencyMs: 0,
        totalTokens: 0,
        evalSamples: 0,
        evalSum: 0,
        slotScores: {}
      });
    }
    return statsMap.get(key);
  };

  // 先注册所有已启用渠道的模型，保证新接入模型也能出现在驾驶舱中
  for (const p of enabledProviders) {
    const models = Array.isArray(p.models) && p.models.length ? p.models : [p.defaultModel].filter(Boolean);
    for (const m of models) {
      ensureStat(p.id, m);
    }
  }

  // 聚合运行记录
  for (const r of allRuns) {
    if (!r) continue;
    const pid = r.providerId || r.provider || 'unknown';
    const mdl = r.model || 'default';
    const st = ensureStat(pid, mdl);
    st.calls += 1;
    const isOk = r.ok === true || r.status === 'completed' || r.status === 'success';
    if (isOk) st.okCalls += 1;
    else st.failCalls += 1;
    st.totalLatencyMs += Math.max(0, Number(r.durationMs || r.latencyMs || 0));
    st.totalTokens += Math.max(0, Number(r.totalTokens || r.tokens || (Number(r.inputTokens || 0) + Number(r.outputTokens || 0)) || 0));
  }

  // 2. 聚合聊天室评测矩阵（eval-matrix）
  const evalMatrix = typeof evalStore?.getMatrix === 'function' ? evalStore.getMatrix() : { entries: [] };
  const evalEntries = Array.isArray(evalMatrix?.entries) ? evalMatrix.entries : [];
  for (const e of evalEntries) {
    if (!e || !e.providerId || !e.model) continue;
    const st = ensureStat(e.providerId, e.model);
    const samples = Math.max(1, Number(e.samples || 1));
    const overall = Number(e.avgOverall || 60);
    st.evalSamples += samples;
    st.evalSum += overall * samples;
    if (e.slot) {
      st.slotScores[e.slot] = {
        overall,
        independence: Number(e.avgIndependence || overall),
        infoGain: Number(e.avgInfoGain || overall),
        interaction: Number(e.avgInteraction || overall),
        samples
      };
    }
  }

  // 3. 计算综合评分与四象限分类
  const models = [];
  for (const st of statsMap.values()) {
    const breaker = breakers[st.providerId] || breakers[st.key] || null;
    const circuitOpen = Boolean(breaker && (breaker.open || breaker.state === 'open'));
    const successRate = st.calls > 0 ? Math.round((st.okCalls / st.calls) * 100) : 95;
    const avgLatencyMs = st.calls > 0 ? Math.round(st.totalLatencyMs / st.calls) : 3500;
    const evalAvg = st.evalSamples > 0 ? Math.round(st.evalSum / st.evalSamples) : 68;

    // 综合质量分 = 65% 评测均分 + 35% 实战成功率（熔断中扣 25 分）
    const rawQuality = evalAvg * 0.65 + successRate * 0.35 - (circuitOpen ? 25 : 0);
    const qualityScore = Math.round(clamp(rawQuality, 5, 100));

    // 成本+延迟综合负担指数（0..100，优先使用 provider.pricing 实测单价，统一折算 USD/1M）
    const provObj = providers.find((p) => p.id === st.providerId);
    const pricingUsd = computePricingUsdPer1M(provObj?.pricing);
    const costSource = pricingUsd != null ? 'pricing' : 'estimated';
    const costIdx = pricingUsd != null ? Math.round(clamp(pricingUsd * 2.2, 0.5, 10) * 10) / 10 : estimateModelCostIndex(st.model);
    const latencyPenalty = clamp((avgLatencyMs / 15000) * 50, 2, 50);
    const burdenScore = Math.round(clamp(costIdx * 5 + latencyPenalty, 5, 100));

    // ROI 分（质量 / 负担，归一化到 0..100）
    const roiScore = Math.round(clamp((qualityScore / Math.max(12, burdenScore)) * 45, 5, 100));

    let quadrant = 'budget';
    if (qualityScore >= 72 && burdenScore <= 48) quadrant = 'sweet_spot';
    else if (qualityScore >= 72 && burdenScore > 48) quadrant = 'premium';
    else if (qualityScore < 72 && burdenScore > 48) quadrant = 'avoid';
    else quadrant = 'budget';

    models.push({
      key: st.key,
      providerId: st.providerId,
      providerName: st.providerName,
      model: st.model,
      enabled: st.enabled,
      circuitOpen,
      calls: st.calls,
      okCalls: st.okCalls,
      failCalls: st.failCalls,
      successRate,
      avgLatencyMs,
      totalTokens: st.totalTokens,
      evalSamples: st.evalSamples,
      evalAvg,
      costIndex: costIdx,
      costSource,
      pricingUsdPer1M: pricingUsd,
      burdenScore,
      qualityScore,
      roiScore,
      quadrant,
      quadrantMeta: QUADRANT_META[quadrant],
      slotScores: st.slotScores
    });
  }

  models.sort((a, b) => (b.roiScore - a.roiScore) || (b.qualityScore - a.qualityScore));

  // 4. 生成 13 角色容灾链快照
  // getPublicConfig() 的真实结构是 cfg.routing = { defaultProfile, profiles: {...} }，
  // 必须下钻到 .profiles 才能拿到角色字典（否则会遍历到 defaultProfile/profiles 元字段）。
  // 同时兼容测试与旧配置里 cfg.routing 直接就是「角色名 -> 路由」的平铺形态：
  // 判定依据是 routing 是否含 defaultProfile/profiles 这类元字段；含则取 .profiles，否则按平铺直接用。
  const rawRouting = cfg?.routing || cfg?.roles || {};
  const hasMetaShape = rawRouting && typeof rawRouting === 'object' &&
    ('profiles' in rawRouting || 'defaultProfile' in rawRouting);
  const routing = hasMetaShape
    ? (rawRouting.profiles || {})
    : rawRouting;
  const modelMap = new Map(models.map((m) => [m.key, m]));
  const routingChains = Object.entries(routing).map(([roleKey, rv]) => {
    const chain = [];
    const pushNode = (entry, tier) => {
      if (!entry) return;
      let pid = '';
      let mdl = '';
      if (typeof entry === 'string') {
        const idx = entry.indexOf(':');
        if (idx > 0) { pid = entry.slice(0, idx); mdl = entry.slice(idx + 1); }
        else { mdl = entry; }
      } else if (typeof entry === 'object') {
        pid = entry.providerId || entry.provider || '';
        mdl = entry.model || '';
      }
      if (!pid && !mdl) return;
      const stat = modelMap.get(normalizeModelKey(pid, mdl)) || null;
      chain.push({
        tier,
        providerId: pid,
        model: mdl,
        avgLatencyMs: stat?.avgLatencyMs ?? null,
        successRate: stat?.successRate ?? null,
        roiScore: stat?.roiScore ?? null,
        circuitOpen: Boolean(stat?.circuitOpen),
        health: stat?.circuitOpen ? 'red' : (stat && stat.successRate < 75 ? 'amber' : 'green')
      });
    };
    pushNode(rv?.primary, 'primary');
    const fbs = Array.isArray(rv?.fallbacks) ? rv.fallbacks : (Array.isArray(rv?.fallback) ? rv.fallback : []);
    fbs.forEach((fb, i) => pushNode(fb, `fallback_${i + 1}`));
    return {
      role: roleKey,
      reasoningEffort: rv?.reasoningEffort || '',
      chain
    };
  });

  // 5. 生成可操作优化建议
  const recommendations = [];
  const sweetSpots = models.filter((m) => m.enabled && m.quadrant === 'sweet_spot' && !m.circuitOpen);
  const avoids = models.filter((m) => m.enabled && (m.quadrant === 'avoid' || m.circuitOpen) && m.calls >= 2);
  if (sweetSpots.length > 0) {
    const top = sweetSpots[0];
    recommendations.push({
      type: 'promote',
      level: 'ok',
      zh: `「${top.model}」位于甜点主力区（ROI ${top.roiScore} / 质量 ${top.qualityScore} / 均耗 ${top.avgLatencyMs}ms），建议设为日常高频角色主力。`,
      en: `"${top.model}" sits in the Sweet Spot (ROI ${top.roiScore} / Quality ${top.qualityScore} / ${top.avgLatencyMs}ms). Promote it as primary.`,
      modelKey: top.key
    });
  }
  for (const bad of avoids.slice(0, 2)) {
    recommendations.push({
      type: 'demote',
      level: 'warn',
      zh: `「${bad.model}」表现欠佳（成功率 ${bad.successRate}% / 均耗 ${bad.avgLatencyMs}ms${bad.circuitOpen ? ' / 已熔断' : ''}），建议降级为备选或替换。`,
      en: `"${bad.model}" underperforms (${bad.successRate}% ok / ${bad.avgLatencyMs}ms${bad.circuitOpen ? ' / circuit open' : ''}). Consider demoting.`,
      modelKey: bad.key
    });
  }
  if (recommendations.length === 0) {
    recommendations.push({
      type: 'info',
      level: 'info',
      zh: '当前模型分布均衡。在聊天室点击「🧪 摸底考卷」或积累更多执行记录后，可获得更精准的 ROI 选型建议。',
      en: 'Models are balanced. Run Benchmark in Chatroom or accumulate more runs to sharpen ROI recommendations.'
    });
  }

  return {
    generatedAt: Date.now(),
    quadrants: QUADRANT_META,
    totals: {
      modelCount: models.length,
      enabledCount: models.filter((m) => m.enabled).length,
      sweetSpotCount: sweetSpots.length,
      avoidCount: avoids.length,
      totalCalls: models.reduce((s, m) => s + m.calls, 0),
      totalTokens: models.reduce((s, m) => s + m.totalTokens, 0)
    },
    models,
    routingChains,
    recommendations
  };
}

/**
 * 基于真实 ROI 评分自动生成异构主备路由方案
 */
export function computeRoiRoutingPlan(summary) {
  const pool = (summary?.models || []).filter((m) => m.enabled && !m.circuitOpen);
  if (pool.length === 0) return { ok: false, error: '没有可用的已启用健康模型', plan: [] };

  // 强推理优先池（架构/审计/规划类角色）与极速甜点池（日常编码/搜索/摘要类角色）
  const strongPool = [...pool].sort((a, b) => (b.qualityScore * 0.7 + b.roiScore * 0.3) - (a.qualityScore * 0.7 + a.roiScore * 0.3));
  const fastPool = [...pool].sort((a, b) => (b.roiScore * 0.75 + (100 - b.burdenScore) * 0.25) - (a.roiScore * 0.75 + (100 - a.burdenScore) * 0.25));

  const roles = (summary?.routingChains || []).map((c) => c.role);
  const targetRoles = roles.length ? roles : ['architect', 'coder', 'reviewer', 'debugger', 'researcher'];
  const STRONG_RE = /(architect|review|audit|plan|security|chair|critic|lead)/i;

  const plan = targetRoles.map((role, idx) => {
    const sourcePool = STRONG_RE.test(role) ? strongPool : fastPool;
    const primary = sourcePool[idx % Math.min(2, sourcePool.length)] || sourcePool[0];
    const fb1 = sourcePool.find((m) => m.key !== primary.key) || null;
    const fb2 = sourcePool.find((m) => m.key !== primary.key && (!fb1 || m.key !== fb1.key)) || null;
    return {
      role,
      primary: `${primary.providerId}:${primary.model}`,
      fallbacks: [fb1, fb2].filter(Boolean).map((m) => `${m.providerId}:${m.model}`),
      primaryScore: { roi: primary.roiScore, quality: primary.qualityScore }
    };
  });

  return { ok: true, plan };
}
