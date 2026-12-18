/**
 * core/routes/pipeline.mjs
 * 全自动评审→派工→对抗审计→沉淀流水线路由：
 * - GET  /api/pipelines              列出历史流水线
 * - POST /api/pipelines/start        创建并启动流水线
 * - GET  /api/pipelines/:id          获取单条流水线详情
 * - GET  /api/pipelines/:id/events   SSE 实时推流节点状态
 * - POST /api/pipelines/:id/resume   确认放行（安全模式继续派工）
 * - POST /api/pipelines/:id/abort    紧急中止
 */
import { resolve } from 'node:path';
import { AutoPipelineEngine, PIPELINE_STAGES } from '../auto-pipeline.mjs';

export function createPipelineRoutes({ spaDir, getChatroomBundle }) {
  let _engine = null;
  async function getEngine() {
    if (_engine) return _engine;
    const bundle = await getChatroomBundle();
    _engine = new AutoPipelineEngine({
      spaDir: resolve(spaDir),
      crStore: bundle.crStore,
      crEngine: bundle.crEngine,
      orchStore: bundle.orchStore,
      evalStore: bundle.evalStore,
      memoryIndex: bundle.memoryIndex
    });
    return _engine;
  }

  return async function handlePipelineRoutes(ctx) {
    const { req, res, path, send, readBody } = ctx;
    if (path !== '/api/pipelines' && !path.startsWith('/api/pipelines/')) return false;

    try {
      const engine = await getEngine();
      const sub = path.slice('/api/pipelines'.length) || '/';

      if (sub === '/' && req.method === 'GET') {
        send(200, { ok: true, stages: PIPELINE_STAGES, pipelines: engine.listPipelines(20) });
        return true;
      }

      if (sub === '/start' && req.method === 'POST') {
        const body = await readBody(req).catch(() => ({}));
        const pipe = await engine.startPipeline({
          task: body?.task || '',
          workspacePath: body?.workspacePath || resolve(spaDir),
          gated: body?.gated !== false,
          dryRunDispatch: body?.dryRunDispatch !== false,
          rounds: body?.rounds || 1
        });
        send(200, { ok: true, pipeline: pipe });
        return true;
      }

      const m = sub.match(/^\/([^/]+)(?:\/([^/]+))?$/);
      if (m) {
        const id = decodeURIComponent(m[1]);
        // 白名单校验必须放在 decodeURIComponent 之后，防 %2e%2e 编码绕过的目录穿越
        if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) {
          send(400, { ok: false, error: 'invalid pipeline id' });
          return true;
        }
        const action = m[2] || '';

        if (!action && req.method === 'GET') {
          const pipe = engine.getPipeline(id);
          if (!pipe) { send(404, { ok: false, error: 'pipeline not found' }); return true; }
          send(200, { ok: true, pipeline: pipe });
          return true;
        }

        if (action === 'events' && req.method === 'GET') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            'Connection': 'keep-alive'
          });
          const cur = engine.getPipeline(id);
          if (cur) res.write(`data: ${JSON.stringify({ type: 'pipeline_update', pipeline: cur })}\n\n`);
          const unsub = engine.subscribe(id, (ev) => {
            try { res.write(`data: ${JSON.stringify(ev)}\n\n`); } catch {}
          });
          const hb = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 15000);
          req.on('close', () => { clearInterval(hb); unsub(); });
          return true;
        }

        if (action === 'resume' && req.method === 'POST') {
          const pipe = await engine.resumePipeline(id);
          send(200, { ok: true, pipeline: pipe });
          return true;
        }

        if (action === 'abort' && req.method === 'POST') {
          const pipe = engine.abortPipeline(id);
          send(200, { ok: true, pipeline: pipe });
          return true;
        }
      }

      send(404, { ok: false, error: `unknown pipeline endpoint: ${path}` });
      return true;
    } catch (e) {
      send(500, { ok: false, error: e?.message || String(e) });
      return true;
    }
  };
}
