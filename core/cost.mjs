// cost.mjs · S6 单插件 P3
// cost 三层互补（ADR-009）
// 1. 算力积分（硬熔断主体）— 已在 fuse.mjs 实现
// 2. 8788 网关成本账本（参考显示，不参与硬裁决）
// 3. token 不参与裁决（测量悖论原则）

const LOG_TAG = '[stitu-o]';

// 模型价目表（8788 网关按请求计数）
const MODEL_PRICES = {
  'fast': 0.001,      // 快模型 每请求
  'strong-reasoning': 0.008,  // 强推理 每请求
  'default': 0.002,
};

export function createCostLedger(userConfig = {}) {
  const ledger = new Map(); // traceId -> { requests, cost, model }
  const totals = { requests: 0, cost: 0 };
  const eventLog = [];

  function log(event, detail) {
    const traceId = Math.random().toString(36).slice(2, 10);
    eventLog.push({ ts: new Date().toISOString(), event, detail, traceId });
    if (eventLog.length > 500) eventLog.shift();
    console.error(`${LOG_TAG} cost ${event} ${detail || ''} traceId=${traceId}`);
  }

  // 记录一次请求（8788 网关层）
  function recordRequest(traceId, modelType, modelName) {
    const price = MODEL_PRICES[modelType] || MODEL_PRICES.default;
    const entry = ledger.get(traceId) || { requests: 0, cost: 0, models: {} };
    entry.requests++;
    entry.cost += price;
    entry.models[modelName || modelType] = (entry.models[modelName || modelType] || 0) + 1;
    ledger.set(traceId, entry);
    totals.requests++;
    totals.cost += price;
    log('REQUEST', `traceId=${traceId} model=${modelName || modelType} price=${price}`);
    return { ok: true, traceId, requests: entry.requests, cost: entry.cost };
  }

  // 获取 trace 成本
  function getTraceCost(traceId) {
    return ledger.get(traceId) || null;
  }

  // 获取总成本
  function getTotalCost() {
    return { ...totals, traces: ledger.size };
  }

  // 成本报告（参考显示，不参与硬裁决）
  function costReport() {
    const lines = [`[stitu-o] cost ledger: requests=${totals.requests} cost=$${totals.cost.toFixed(4)} traces=${ledger.size}`];
    for (const [traceId, entry] of ledger) {
      lines.push(`  ${traceId}: ${entry.requests} req $${entry.cost.toFixed(4)} models=${Object.keys(entry.models).join(',')}`);
    }
    return lines.join('\n');
  }

  // 三层状态报告
  function threeLayerReport() {
    return {
      layer1_computeUnits: 'fuse.mjs — 硬熔断主体，确定性',
      layer2_gatewayLedger: `8788 网关 — requests=${totals.requests} cost=$${totals.cost.toFixed(4)} — 参考显示，不参与硬裁决`,
      layer3_token: '不参与裁决（测量悖论：插件侧看不见主会话 token）',
      principle: 'token 仅参考显示',
    };
  }

  return {
    recordRequest,
    getTraceCost,
    getTotalCost,
    costReport,
    threeLayerReport,
    getEventLog: () => [...eventLog],
  };
}

export { createCostLedger as create };
