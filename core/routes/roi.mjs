/**
 * core/routes/roi.mjs
 * 模型 ROI（性价比）驾驶舱路由：
 * - GET  /api/roi/summary        获取四象限散点、容灾链快照与优化建议
 * - POST /api/roi/apply-routing  按真实 ROI 评分一键重排角色路由主备链
 */
import { buildRoiSummary, computeRoiRoutingPlan } from '../roi-engine.mjs';

export function createRoiRoutes({ getChatroomBundle }) {
  return async function handleRoiRoutes(ctx) {
    const { req, path, send, readBody } = ctx;
    if (path !== '/api/roi' && !path.startsWith('/api/roi/')) return false;

    try {
      const { orchStore, evalStore } = await getChatroomBundle();
      const sub = path.slice('/api/roi'.length) || '/summary';

      if (sub === '/summary' && req.method === 'GET') {
        const summary = buildRoiSummary({ orchStore, evalStore });
        send(200, { ok: true, ...summary });
        return true;
      }

      if (sub === '/apply-routing' && req.method === 'POST') {
        const body = await readBody(req).catch(() => ({}));
        const dryRun = Boolean(body?.dryRun);
        const summary = buildRoiSummary({ orchStore, evalStore });
        const result = computeRoiRoutingPlan(summary);
        if (!result.ok) {
          send(400, result);
          return true;
        }
        const applied = [];
        if (!dryRun) {
          // OrchestratorStore 只暴露 updateRoutingAndSettings / upsertRoutingProfile，
          // 没有 setRoleRoute / updateRouting。这里按 orch.mjs 同一契约做一次性合并写：
          // 先读出现有 profiles 合并，再原子提交，避免 N 次落盘与并发覆盖。
          const cfgNow = (typeof orchStore.getPublicConfig === 'function') ? orchStore.getPublicConfig() : {};
          const profiles = { ...((cfgNow?.routing?.profiles) || {}) };
          const parseSpec = (s) => {
            const str = String(s || '').trim();
            const i = str.indexOf(':');
            return i > 0 ? { p: str.slice(0, i), m: str.slice(i + 1) } : { p: '', m: str };
          };
          for (const item of result.plan) {
            try {
              const pm = parseSpec(item.primary);
              if (!pm.p || !pm.m) continue; // 无法解析为 provider:model 的项直接跳过，防写坏
              profiles[item.role] = {
                ...(profiles[item.role] || {}),
                primary: item.primary,                 // executor 读取的主字段（"provider:model" 字符串）
                provider: pm.p,
                model: pm.m,
                fallbacks: Array.isArray(item.fallbacks) ? item.fallbacks : [], // 已是 "p:m" 字符串数组
              };
              applied.push(item.role);
            } catch {}
          }
          if (applied.length && typeof orchStore.updateRoutingAndSettings === 'function') {
            orchStore.updateRoutingAndSettings({ routing: { profiles } });
          }
        }
        send(200, { ok: true, dryRun, appliedCount: applied.length, plan: result.plan });
        return true;
      }

      send(404, { ok: false, error: `unknown roi endpoint: ${path}` });
      return true;
    } catch (e) {
      send(500, { ok: false, error: e?.message || String(e) });
      return true;
    }
  };
}
