// Extracted from core/spa-proxy.mjs (Wave 2.7): /api/agency*, /api/agency-status, /api/agency/eval-index, AGENCY_PREFIXES
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export function createAgencyRoutes({ spaDir, agencyBase }) {
  return async function handleAgencyRoutes(ctx) {
    const { req, path, url, send, readBody } = ctx;
    const AGENCY_BASE = agencyBase;
      const AGENCY_PREFIXES = ['/api/experts', '/api/pins', '/api/pin', '/api/providers', '/api/teams', '/api/recommend', '/api/summon', '/api/theme', '/api/tool-need'];
      let agencySub = null;
      if (AGENCY_PREFIXES.some((p) => path === p || path.startsWith(p + '/'))) {
        agencySub = path; // 原样转发到上游同名路径
      } else if (path === '/api/agency' || path.startsWith('/api/agency/')) {
        agencySub = path.slice('/api/agency'.length) || '/api/health'; // 通用逃生口：/api/agency/<x> -> /api/<x>
      }
      // 内嵌面板前的上游可达性探测（同源，给前端问）
      if (path === '/api/agency-status') {
        try {
          const r = await fetch(AGENCY_BASE + '/api/health', { headers: { accept: 'application/json' } });
          const j = await r.json().catch(() => ({}));
          { send(200, { reachable: r.ok, base: AGENCY_BASE, health: j }); return true; }
        } catch (e) {
          { send(200, { reachable: false, base: AGENCY_BASE, error: e.message }); return true; }
        }
      }
      // GET /api/agency/eval-index — 返回本地 vendor/agy-agency-agents/assets/eval-index.json 的 442 位哈基米行为纪律测评分数
      if (path === '/api/agency/eval-index') {
        if (req.method !== 'GET') { send(405, { error: 'method not allowed' }); return true; }
        const evalFile = join(spaDir, 'vendor', 'agy-agency-agents', 'assets', 'eval-index.json');
        if (!existsSync(evalFile)) { send(200, { ok: true, entries: {} }); return true; }
        try {
          const data = JSON.parse(readFileSync(evalFile, 'utf8'));
          { send(200, { ok: true, entries: data.entries || {} }); return true; }
        } catch (e) {
          { send(500, { ok: false, error: e.message, entries: {} }); return true; }
        }
      }
      if (agencySub) {
        const qs = url.includes('?') ? url.slice(url.indexOf('?')) : '';
        try {
          const init = { method: req.method, headers: { accept: 'application/json', origin: AGENCY_BASE } };
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            const body = await readBody(req).catch(() => ({}));
            init.headers['Content-Type'] = 'application/json';
            init.body = JSON.stringify(body || {});
          }
          const r = await fetch(AGENCY_BASE + agencySub + qs, init);
          const text = await r.text();
          let data; try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
          { send(r.status, data); return true; }
        } catch (e) {
          { send(502, { error: `agency studio unreachable at ${AGENCY_BASE}: ${e.message}`, hint: '启动 agy-agency-agents 的 studio sidecar（node sidecars/studio/server.mjs）后重试' }); return true; }
        }
      }
    return false;
  };
}
