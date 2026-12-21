/**
 * core/routes/host-quota.mjs — P1-5 宿主额度 REST 路由
 *
 * 接口（统一 JSON：成功 { ok: true, ... }，失败 { ok: false, code, error }）：
 *   GET  /api/host-quota          只读本地快照（绝不调用 CLI；无快照时 available:false）
 *   POST /api/host-quota/refresh  仅在用户主动点击时触发 `agy usage --json`（短超时；失败保留旧快照）
 *
 * 仅在 /api/host-quota 与 /api/host-quota/refresh 上接管，其它路径返回 false。
 */
import { createHostQuotaService, HOST_QUOTA_SCHEMA } from "../host-quota.mjs";

const BASE_PATH = "/api/host-quota";
const REFRESH_PATH = "/api/host-quota/refresh";

const STATUS_BY_CODE = Object.freeze({
  QUOTA_REFRESH_TIMEOUT: 504,
  QUOTA_CLI_NOT_FOUND: 503,
  QUOTA_CACHE_WRITE_FAILED: 500,
  QUOTA_PARSE_FAILED: 502,
  QUOTA_REFRESH_FAILED: 502,
});

export function createHostQuotaRoutes({ service = null, dataDir, env, now, execFileImpl, timeoutMs, staleMs } = {}) {
  const svc = service || createHostQuotaService({ dataDir, env, now, execFileImpl, timeoutMs, staleMs });

  return async function handleHostQuotaRoutes(ctx) {
    const { req, path, send } = ctx;
    if (path !== BASE_PATH && path !== REFRESH_PATH) return false;
    const method = String((req && req.method) || "").toUpperCase();

    if (path === BASE_PATH) {
      if (method !== "GET") {
        send(405, { ok: false, code: "METHOD_NOT_ALLOWED", error: "method not allowed" });
        return true;
      }
      const r = svc.read();
      const snapshot = (r && r.ok && r.snapshot) ? r.snapshot : null;
      send(200, {
        ok: true,
        schema: HOST_QUOTA_SCHEMA,
        available: Boolean(snapshot),
        snapshot,
        ageSec: r && r.ageSec !== undefined ? r.ageSec : null,
        stale: Boolean(r && r.stale),
        staleMs: svc.staleMs,
        ...(r && r.ok ? {} : { cacheError: r.code || "QUOTA_CACHE_UNREADABLE", cacheErrorDetail: r.error || "" }),
      });
      return true;
    }

    if (method !== "POST") {
      send(405, { ok: false, code: "METHOD_NOT_ALLOWED", error: "method not allowed" });
      return true;
    }

    try {
      const r = await svc.refresh();
      if (r.ok) {
        send(200, {
          ok: true,
          schema: HOST_QUOTA_SCHEMA,
          available: true,
          refreshed: true,
          snapshot: r.snapshot,
          ageSec: 0,
          stale: false,
          staleMs: svc.staleMs,
        });
        return true;
      }
      const status = STATUS_BY_CODE[r.code] || 502;
      send(status, {
        ok: false,
        code: r.code || "QUOTA_REFRESH_FAILED",
        error: String(r.error || r.code || "QUOTA_REFRESH_FAILED"),
        available: Boolean(r.snapshot),
        snapshot: r.snapshot || null,
        ageSec: r.ageSec !== undefined ? r.ageSec : null,
        stale: Boolean(r.stale),
        staleMs: svc.staleMs,
      });
      return true;
    } catch (e) {
      send(500, { ok: false, code: "QUOTA_REFRESH_FAILED", error: e && e.message ? e.message : String(e) });
      return true;
    }
  };
}
