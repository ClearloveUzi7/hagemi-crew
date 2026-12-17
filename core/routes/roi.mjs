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
          for (const item of result.plan) {
            try {
              if (typeof orchStore.setRoleRoute === 'function') {
                orchStore.setRoleRoute(item.role, { primary: item.primary, fallbacks: item.fallbacks });
                applied.push(item.role);
              } else if (typeof orchStore.updateRouting === 'function') {
                orchStore.updateRouting(item.role, { primary: item.primary, fallbacks: item.fallbacks });
                applied.push(item.role);
              }
            } catch {}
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
