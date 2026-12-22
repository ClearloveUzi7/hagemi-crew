/**
 * core/routes/skill-pool.mjs — P2-3 第二阶段：项目级插件池 REST 路由
 *
 * 接口（统一 JSON：成功 { ok: true, ... }，失败 { ok: false, code, error }）：
 *   GET  /api/skills/pool                  列出池条目与挂载记录（?projectRoot=&verify=1）
 *   POST /api/skills/pool/convert-preview  dry-run 预览转换结果（不落盘）
 *   POST /api/skills/pool/import           本地来源转换并导入池
 *   POST /api/skills/pool/mount            把池条目挂载到项目 .agy/skills/<slug>
 *   POST /api/skills/pool/unmount          卸载项目挂载（仅删指向池目标的链接）
 *   POST /api/skills/pool/remove           从池中移除条目（已挂载则拒绝）
 *
 * 安全约束：不引入进程执行模块；所有路径由 skill-convert / skill-pool 内部校验；
 * 仅在 /api/skills/pool 与 /api/skills/pool/* 上接管，其它路径返回 false 交由既有路由。
 */
import { convertSkillSource } from "../skill-convert.mjs";
import { createSkillPool, SKILL_POOL_SCHEMA, SKILL_MOUNTS_SCHEMA } from "../skill-pool.mjs";
import { auditSkillBudget, scanSkillSecurity } from "../skill-audit.mjs";

const POOL_PATH = "/api/skills/pool";
const POOL_PREFIX = "/api/skills/pool/";
const MAX_BODY_BYTES = 1024 * 1024;

const STATUS_BY_CODE = Object.freeze({
  NOT_FOUND: 404,
  SOURCE_NOT_FOUND: 404,
  MOUNT_NOT_FOUND: 404,
  SLUG_CONFLICT: 409,
  MOUNTED_REFUSE: 409,
  MOUNT_TARGET_EXISTS: 409,
  MOUNT_LINK_CHANGED: 409,
  MOUNT_AMBIGUOUS: 409,
  POOL_HASH_MISMATCH: 409,
  POOL_FILE_MISSING: 409,
  POOL_DIR_SYMLINK: 409,
  POOL_FILE_SYMLINK: 409,
  POOL_OUTSIDE: 409,
  POOL_TARGET_CORRUPT: 409,
  CONVERT_FAILED: 500,
  POOL_INDEX_CORRUPT: 500,
  MOUNTS_CORRUPT: 500,
  IMPORT_FAILED: 500,
  REMOVE_FAILED: 500,
  MOUNT_FAILED: 500,
  MOUNT_JOURNAL_FAILED: 500,
  EXCLUDE_WRITE_FAILED: 500,
  UNMOUNT_FAILED: 500,
  EXCLUDE_REMOVE_FAILED: 500,
  POOL_VERIFY_FAILED: 500,
});

function statusForCode(code) {
  return STATUS_BY_CODE[code] || 400;
}

function nonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0 ? v.trim() : "";
}

function checkOptionalString(val, code, field) {
  if (val !== undefined && val !== null && typeof val !== "string") {
    return { ok: false, code, error: `${field} must be a string` };
  }
  return { ok: true, value: nonEmptyString(val) || undefined };
}

function cleanBody(raw) {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

export function createSkillPoolRoutes({ pool = null, dataDir, now } = {}) {
  const poolInstance = pool || createSkillPool({ ...(dataDir ? { dataDir } : {}), ...(now ? { now } : {}) });

  return async function handleSkillPoolRoutes(ctx) {
    const { req, path, url, send, readBody } = ctx;
    const isPoolPath = path === POOL_PATH || path.startsWith(POOL_PREFIX);
    if (!isPoolPath) return false;

    const method = String(req && req.method || "").toUpperCase();
    const fail = (status, code, error, extra = {}) => {
      send(status, { ok: false, code, error: String(error || code), ...extra });
      return true;
    };
    const readJsonBody = async () => {
      try {
        return { ok: true, body: cleanBody(await readBody(req, MAX_BODY_BYTES)) };
      } catch (e) {
        const status = Number(e && e.statusCode) === 413 ? 413 : 400;
        const code = status === 413 ? "PAYLOAD_TOO_LARGE" : "INVALID_JSON";
        return { ok: false, status, code, error: e && e.message ? e.message : String(e) };
      }
    };

    // GET /api/skills/pool/budget?projectRoot=...
    if (path === `${POOL_PREFIX}budget`) {
      if (method !== "GET") return fail(405, "METHOD_NOT_ALLOWED", "method not allowed");
      const sp = new URL("http://localhost" + (url || path)).searchParams;
      const projectRoot = nonEmptyString(sp.get("projectRoot")) || nonEmptyString(sp.get("cwd"));
      send(200, { ok: true, ...auditSkillBudget({ projectRoot }) });
      return true;
    }

    // GET /api/skills/pool
    if (path === POOL_PATH) {
      if (method !== "GET") return fail(405, "METHOD_NOT_ALLOWED", "method not allowed");
      const sp = new URL("http://localhost" + (url || POOL_PATH)).searchParams;
      const projectRoot = nonEmptyString(sp.get("projectRoot")) || nonEmptyString(sp.get("cwd"));
      const withVerify = sp.get("verify") === "1";

      const listRes = poolInstance.list();
      if (listRes.error) return fail(500, listRes.error, `pool index is unreadable: ${listRes.error}`);
      const mountsRes = projectRoot ? poolInstance.listMounts({ projectRoot }) : poolInstance.listMounts();
      if (mountsRes.error) return fail(500, mountsRes.error, `mounts journal is unreadable: ${mountsRes.error}`);

      const entries = withVerify
        ? listRes.entries.map((entry) => {
          const v = poolInstance.verify(entry.id);
          return { ...entry, verify: v.ok ? { ok: true } : { ok: false, code: v.code || "POOL_VERIFY_FAILED" } };
        })
        : listRes.entries;
      send(200, {
        ok: true,
        schema: SKILL_POOL_SCHEMA,
        mountsSchema: SKILL_MOUNTS_SCHEMA,
        entries,
        mounts: mountsRes.mounts,
      });
      return true;
    }

    // 子路径只接受 POST
    const sub = path.slice(POOL_PREFIX.length);
    const handlers = {
      "convert-preview": async () => {
        const parsed = await readJsonBody();
        if (!parsed.ok) return fail(parsed.status, parsed.code, parsed.error);
        const body = parsed.body;
        const inputPath = nonEmptyString(body.inputPath);
        if (!inputPath) return fail(400, "MISSING_INPUT_PATH", "inputPath is required");
        const ecoArg = checkOptionalString(body.ecosystem, "ECOSYSTEM_UNKNOWN", "ecosystem");
        if (!ecoArg.ok) return fail(400, ecoArg.code, ecoArg.error);
        const slugArg = checkOptionalString(body.slug, "SKILL_NAME_INVALID", "slug");
        if (!slugArg.ok) return fail(400, slugArg.code, slugArg.error);
        const conv = convertSkillSource({
          inputPath,
          ecosystem: ecoArg.value,
          slug: slugArg.value,
        });
        if (!conv.ok) return fail(statusForCode(conv.code), conv.code || "CONVERT_FAILED", conv.error);
        send(200, {
          ok: true,
          slug: conv.slug,
          name: conv.name,
          description: conv.description,
          skillMd: conv.skillMd,
          skillMdBytes: Buffer.byteLength(conv.skillMd, "utf8"),
          warnings: conv.warnings,
          source: conv.source,
          securityAudit: scanSkillSecurity(conv.skillMd),
          files: (conv.files || []).map((f) => ({ rel: f.rel, bytes: f.bytes, sha256: f.sha256 })),
        });
        return true;
      },

      "import": async () => {
        const parsed = await readJsonBody();
        if (!parsed.ok) return fail(parsed.status, parsed.code, parsed.error);
        const body = parsed.body;
        const inputPath = nonEmptyString(body.inputPath);
        if (!inputPath) return fail(400, "MISSING_INPUT_PATH", "inputPath is required");
        const ecoArg = checkOptionalString(body.ecosystem, "ECOSYSTEM_UNKNOWN", "ecosystem");
        if (!ecoArg.ok) return fail(400, ecoArg.code, ecoArg.error);
        const slugArg = checkOptionalString(body.slug, "SKILL_NAME_INVALID", "slug");
        if (!slugArg.ok) return fail(400, slugArg.code, slugArg.error);
        const r = poolInstance.importFromLocal({
          inputPath,
          ecosystem: ecoArg.value,
          slug: slugArg.value,
          sourceUrl: nonEmptyString(body.sourceUrl) || null,
          commit: nonEmptyString(body.commit) || null,
          replace: body.replace === true,
        });
        if (!r.ok) return fail(statusForCode(r.code), r.code || "IMPORT_FAILED", r.error, r.existingId ? { existingId: r.existingId } : {});
        send(200, r);
        return true;
      },

      "mount": async () => {
        const parsed = await readJsonBody();
        if (!parsed.ok) return fail(parsed.status, parsed.code, parsed.error);
        const body = parsed.body;
        const slugArg = checkOptionalString(body.slug, "SKILL_NAME_INVALID", "slug");
        if (!slugArg.ok) return fail(400, slugArg.code, slugArg.error);
        const key = nonEmptyString(body.id) || slugArg.value || "";
        if (!key) return fail(400, "MISSING_ID", "id or slug is required");
        const projectRootArg = checkOptionalString(body.projectRoot, "PROJECT_ROOT_INVALID", "projectRoot");
        if (!projectRootArg.ok) return fail(400, projectRootArg.code, projectRootArg.error);
        const projectRoot = projectRootArg.value;
        if (!projectRoot) return fail(400, "MISSING_PROJECT_ROOT", "projectRoot is required");
        const r = poolInstance.mount(key, { projectRoot });
        if (!r.ok) return fail(statusForCode(r.code), r.code || "MOUNT_FAILED", r.error, r.rolledBack !== undefined ? { rolledBack: r.rolledBack } : {});
        send(200, r);
        return true;
      },

      "unmount": async () => {
        const parsed = await readJsonBody();
        if (!parsed.ok) return fail(parsed.status, parsed.code, parsed.error);
        const body = parsed.body;
        const slugArg = checkOptionalString(body.slug, "SKILL_NAME_INVALID", "slug");
        if (!slugArg.ok) return fail(400, slugArg.code, slugArg.error);
        const key = nonEmptyString(body.id) || slugArg.value || "";
        if (!key) return fail(400, "MISSING_ID", "id or slug is required");
        const projectRootArg = checkOptionalString(body.projectRoot, "PROJECT_ROOT_INVALID", "projectRoot");
        if (!projectRootArg.ok) return fail(400, projectRootArg.code, projectRootArg.error);
        const projectRoot = projectRootArg.value;
        const r = poolInstance.unmount(key, projectRoot ? { projectRoot } : {});
        if (!r.ok) return fail(statusForCode(r.code), r.code || "UNMOUNT_FAILED", r.error, r.removedLink !== undefined ? { removedLink: r.removedLink } : {});
        send(200, r);
        return true;
      },

      "remove": async () => {
        const parsed = await readJsonBody();
        if (!parsed.ok) return fail(parsed.status, parsed.code, parsed.error);
        const body = parsed.body;
        const slugArg = checkOptionalString(body.slug, "SKILL_NAME_INVALID", "slug");
        if (!slugArg.ok) return fail(400, slugArg.code, slugArg.error);
        const key = nonEmptyString(body.id) || slugArg.value || "";
        if (!key) return fail(400, "MISSING_ID", "id or slug is required");
        const r = poolInstance.remove(key);
        if (!r.ok) return fail(statusForCode(r.code), r.code || "REMOVE_FAILED", r.error);
        send(200, r);
        return true;
      },
    };

    const handler = Object.prototype.hasOwnProperty.call(handlers, sub) ? handlers[sub] : null;
    if (!handler) return fail(404, "UNKNOWN_ENDPOINT", `unknown skill pool endpoint: ${path}`);
    if (method !== "POST") return fail(405, "METHOD_NOT_ALLOWED", "method not allowed");
    return handler();
  };
}
