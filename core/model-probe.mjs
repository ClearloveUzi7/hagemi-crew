// core/model-probe.mjs · 模型探活与无感选路公共模块
// 零第三方依赖，仅 Node 内置 + 动态 import 现有 vendor/external-orchestrator/lib/llm-client.mjs
import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';

const CACHE_DIR = join(homedir(), '.gemini', 'stitu-o-studio');
const CACHE_FILE = join(CACHE_DIR, 'model-probe-cache.json');
const SUCCESS_TTL_MS = 10 * 60 * 1000; // 成功缓存 10 分钟
const FAILURE_TTL_MS = 2 * 60 * 1000; // 失败冷却 2 分钟
const RECENT_SUCCESS_MS = 90 * 1000; // 90 秒内成功直接放行
export const FAST_PROBE_TIMEOUT_MS = 2000;
export const MAX_SILENT_SWITCH = 4; // 只对真实发起探活且失败的候选计数；冷却 0ms 跳过不计

/**
 * 统一解析候选规格：兼容 "provider:model" 字符串与 { providerId|provider, model } 对象
 * @returns {{providerId:string, model:string}|null}
 */
export function parseSpec(spec) {
  if (!spec) return null;
  if (typeof spec === 'object') {
    const pid = spec.providerId || spec.provider || '';
    const m = spec.model || '';
    return pid ? { providerId: String(pid).trim(), model: String(m).trim() } : null;
  }
  const s = String(spec).trim();
  if (!s) return null;
  const i = s.indexOf(':');
  return i > 0
    ? { providerId: s.slice(0, i).trim(), model: s.slice(i + 1).trim() }
    : { providerId: s, model: '' };
}

// 内存缓存（进程内）
const memCache = new Map();
// 磁盘缓存（懒加载）
let diskCache = null;
let diskCacheDirty = false;

function loadDiskCache() {
  if (diskCache !== null) return diskCache;
  try {
    if (!existsSync(CACHE_DIR)) mkdirSync(CACHE_DIR, { recursive: true });
    if (existsSync(CACHE_FILE)) {
      const raw = JSON.parse(readFileSync(CACHE_FILE, 'utf8'));
      diskCache = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
    } else {
      diskCache = {};
    }
  } catch {
    diskCache = {};
  }
  return diskCache;
}

function saveDiskCache() {
  if (!diskCacheDirty) return;
  try {
    if (!existsSync(CACHE_DIR)) mkdirSync(CACHE_DIR, { recursive: true });
    const tmp = CACHE_FILE + '.tmp.' + process.pid;
    writeFileSync(tmp, JSON.stringify(diskCache, null, 2), 'utf8');
    renameSync(tmp, CACHE_FILE);
    diskCacheDirty = false;
  } catch {
    try { unlinkSync(CACHE_FILE + '.tmp.' + process.pid); } catch {}
  }
}

export function cacheKey(providerId, model) {
  return `${providerId}::${model}`;
}

export function getCached(providerId, model, { force = false } = {}) {
  const key = cacheKey(providerId, model);
  const now = Date.now();
  if (!force) {
    const m = memCache.get(key);
    if (m && (now - m.checkedAt) < (m.ok ? SUCCESS_TTL_MS : FAILURE_TTL_MS)) {
      return { ...m, source: 'memory' };
    }
    const d = loadDiskCache()[key];
    if (d && (now - d.checkedAt) < (d.ok ? SUCCESS_TTL_MS : FAILURE_TTL_MS)) {
      memCache.set(key, d);
      return { ...d, source: 'disk' };
    }
  }
  return null;
}

export function setCached(providerId, model, result) {
  const key = cacheKey(providerId, model);
  const entry = { ...result, checkedAt: Date.now() };
  memCache.set(key, entry);
  loadDiskCache()[key] = entry;
  diskCacheDirty = true;
  setImmediate(saveDiskCache);
}

// 动态加载 llm-client.mjs（按 spaDir 或全局已装插件目录）
async function loadLlmClient(spaDir) {
  const candidates = [];
  if (spaDir) candidates.push(join(spaDir, 'vendor', 'external-orchestrator', 'lib', 'llm-client.mjs'));
  const homeDir = process.env.USERPROFILE || process.env.HOME || homedir();
  candidates.push(join(homeDir, '.gemini', 'config', 'plugins', 'external-orchestrator', 'lib', 'llm-client.mjs'));
  for (const p of candidates) {
    try {
      if (existsSync(p)) {
        const mod = await import(pathToFileURL(p).href);
        if (mod && typeof mod.testProvider === 'function') return mod;
      }
    } catch {}
  }
  throw new Error('llm-client.mjs not found in vendor or installed plugin paths');
}

/**
 * 单个模型探活
 * @returns {Promise<{ok, latencyMs, error, checkedAt, fromCache?}>}
 */
export async function probeModel(orchStore, router, providerId, model, { timeoutMs = 8000, force = false, spaDir } = {}) {
  const cached = getCached(providerId, model, { force });
  if (cached) return { ...cached, fromCache: true };

  const t0 = Date.now();
  const doProbe = async () => {
    if (router && typeof router.callTool === 'function') {
      const r = await router.callTool('so_worker_test_provider', { provider: providerId, model });
      const raw = r?.result?.content?.[0]?.text || '';
      let parsed = {};
      try { parsed = raw ? JSON.parse(raw) : {}; } catch { parsed = { raw }; }
      const ok = Boolean(r && r.ok !== false && parsed?.ok !== false && !parsed?.error);
      return { ok, latencyMs: Number(parsed?.latencyMs) || (Date.now() - t0), error: ok ? '' : (parsed?.error || parsed?.message || r?.error || raw || '连通失败') };
    }
    const llmMod = await loadLlmClient(spaDir);
    const parsed = await llmMod.testProvider(orchStore, providerId, model);
    const ok = Boolean(parsed && parsed.ok !== false && !parsed.error);
    return { ok, latencyMs: Number(parsed?.latencyMs) || (Date.now() - t0), error: ok ? '' : (parsed?.error || parsed?.message || '连通失败') };
  };

  let result;
  try {
    let timer = null;
    const timeoutPromise = new Promise((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, latencyMs: timeoutMs, error: 'probe timeout' }), timeoutMs);
      timer.unref?.();
    });
    result = await Promise.race([doProbe(), timeoutPromise]);
    clearTimeout(timer);
  } catch (e) {
    result = { ok: false, latencyMs: Date.now() - t0, error: e?.message || String(e) };
  }
  const entry = { ...result, checkedAt: Date.now() };
  setCached(providerId, model, entry);
  return entry;
}

/**
 * 批量探活指定渠道下的模型（严格限定 providerIds）
 */
export async function probeProviderModels(orchStore, router, providerIds, { concurrency = 4, timeoutMs = 8000, force = false, spaDir } = {}) {
  const providers = [];
  const usableModels = [];
  const failedModels = [];
  let total = 0;
  let passed = 0;
  let failed = 0;

  const ids = Array.isArray(providerIds) ? providerIds.filter(Boolean) : [];
  if (!ids.length) {
    return { providers: [], total: 0, passed: 0, failed: 0, usableModels: [], failedModels: [] };
  }

  const runOne = async (pid, model) => {
    const r = await probeModel(orchStore, router, pid, model, { timeoutMs, force, spaDir });
    total++;
    if (r.ok) {
      passed++;
      usableModels.push({ providerId: pid, model, latencyMs: r.latencyMs, checkedAt: r.checkedAt });
    } else {
      failed++;
      failedModels.push({ providerId: pid, model, error: r.error, latencyMs: r.latencyMs });
    }
    return r;
  };

  for (const pid of ids) {
    let prov;
    try { prov = orchStore.getProviderWithSecret(pid); } catch { prov = null; }
    if (!prov || prov.enabled === false) {
      providers.push({ providerId: pid, enabled: false, skipped: true });
      continue;
    }
    const models = Array.isArray(prov.models) && prov.models.length
      ? prov.models.map(m => typeof m === 'string' ? m : (m.id || m.model || m.name)).filter(Boolean)
      : (prov.defaultModel ? [prov.defaultModel] : []);
    providers.push({ providerId: pid, name: prov.name, models: models.length, enabled: true });
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, Math.max(1, models.length)) }, async () => {
      while (cursor < models.length) {
        const idx = cursor++;
        await runOne(pid, models[idx]);
      }
    });
    await Promise.all(workers);
  }

  usableModels.sort((a, b) => (a.latencyMs || Infinity) - (b.latencyMs || Infinity));
  return { providers, total, passed, failed, usableModels, failedModels };
}

/**
 * 无感选路：按候选链顺序找到第一个能通的模型
 */
export async function selectReachableCandidate(orchStore, router, { profile, provider, model, excludeKeys = [], spaDir } = {}) {
  const tried = [];
  const excluded = new Set(excludeKeys);
  const candidates = [];

  // 1. 显式指定
  if (provider && model) candidates.push({ providerId: provider, model, source: 'explicit' });
  else if (provider) candidates.push({ providerId: provider, model: null, source: 'explicit-provider' });

  // 2. profile primary + fallbacks（统一 parseSpec，兼容 "provider:model" 字符串与对象）
  const cfg = typeof orchStore.getPublicConfig === 'function' ? orchStore.getPublicConfig() : {};
  const prof = cfg?.routing?.profiles?.[String(profile || '').trim()];
  if (prof) {
    const prim = parseSpec(prof.primary);
    if (prim && prim.providerId && prim.providerId !== 'auto') {
      candidates.push({ providerId: prim.providerId, model: prim.model || null, source: 'profile-primary' });
    } else if (prof.provider && prof.provider !== 'auto' && prof.model && prof.model !== 'default') {
      candidates.push({ providerId: prof.provider, model: prof.model, source: 'profile-primary' });
    }
    const fallbacks = Array.isArray(prof.fallbacks) ? prof.fallbacks : [];
    for (const fb of fallbacks) {
      const c = parseSpec(fb);
      if (c && c.providerId && c.providerId !== 'auto') {
        candidates.push({ providerId: c.providerId, model: c.model || null, source: 'profile-fallback' });
      }
    }
  }

  // 3. 兜底池：其他已启用渠道的模型（不在候选链中，无论是否有缓存）
  // 有缓存成功的按延迟升序排前，无缓存的追加在后（让 select 去实测）
  const seen = new Set(candidates.map(c => cacheKey(c.providerId, c.model || '')));
  const healthyTail = [];
  const uncachedTail = [];
  const allProviders = typeof orchStore.listProviders === 'function' ? orchStore.listProviders() : [];
  for (const p of allProviders) {
    if (!p || p.enabled === false) continue;
    const pid = p.id;
    if (!pid) continue;
    const models = Array.isArray(p.models) && p.models.length
      ? p.models.map(m => typeof m === 'string' ? m : (m.id || m.model || m.name)).filter(Boolean)
      : (p.defaultModel ? [p.defaultModel] : []);
    for (const m of models) {
      const key = cacheKey(pid, m);
      if (seen.has(key) || excluded.has(key)) continue;
      const cached = getCached(pid, m);
      if (cached && cached.ok) {
        healthyTail.push({ providerId: pid, model: m, source: 'health-cache', latencyMs: cached.latencyMs });
      } else if (!cached) {
        uncachedTail.push({ providerId: pid, model: m, source: 'fallback-pool' });
      }
      seen.add(key);
    }
  }
  healthyTail.sort((a, b) => (a.latencyMs || Infinity) - (b.latencyMs || Infinity));
  const head = candidates.filter(c => c.source !== 'health-cache');
  const ordered = [...head, ...healthyTail, ...uncachedTail];

  // 去重并排除
  const deduped = [];
  const seen2 = new Set();
  for (const c of ordered) {
    const key = cacheKey(c.providerId, c.model || '');
    if (seen2.has(key) || excluded.has(key)) continue;
    seen2.add(key);
    deduped.push(c);
  }

  let switched = 0;
  for (const cand of deduped) {
    if (switched >= MAX_SILENT_SWITCH) break;
    const pid = cand.providerId;
    let finalModel = cand.model;
    if (!pid) continue;
    if (!finalModel) {
      let prov;
      try { prov = orchStore.getProviderWithSecret(pid); } catch { prov = null; }
      if (!prov || prov.enabled === false) {
        tried.push({ providerId: pid, model: '', status: 'skipped', reason: 'provider disabled or missing' });
        continue;
      }
      finalModel = prov.defaultModel || (Array.isArray(prov.models) && prov.models[0] && (typeof prov.models[0] === 'string' ? prov.models[0] : prov.models[0].id)) || '';
    }
    if (!finalModel) {
      tried.push({ providerId: pid, model: '', status: 'skipped', reason: 'no model configured' });
      continue;
    }

    const cached = getCached(pid, finalModel);
    if (cached && cached.ok && (Date.now() - cached.checkedAt) < RECENT_SUCCESS_MS) {
      return { ok: true, provider: pid, model: finalModel, profile, _preflight: { tried, final: `${pid}::${finalModel}`, cached: true } };
    }
    if (cached && !cached.ok && (Date.now() - cached.checkedAt) < FAILURE_TTL_MS) {
      tried.push({ providerId: pid, model: finalModel, status: 'cooldown', reason: cached.error });
      continue; // 冷却属 0ms 快速跳过，不计入实时探活切换额度
    }

    const r = await probeModel(orchStore, router, pid, finalModel, { timeoutMs: FAST_PROBE_TIMEOUT_MS, spaDir });
    if (r.ok) {
      return { ok: true, provider: pid, model: finalModel, profile, _preflight: { tried, final: `${pid}::${finalModel}`, latencyMs: r.latencyMs } };
    }
    tried.push({ providerId: pid, model: finalModel, status: 'failed', reason: r.error, latencyMs: r.latencyMs });
    switched++;
  }

  return { ok: false, error: `候选链全部不可用（tried ${tried.length}）`, tried, profile };
}

/**
 * 执行结果被动刷新健康缓存
 */
export function recordHealth(providerId, model, ok, latencyMs, error) {
  setCached(providerId, model, { ok: Boolean(ok), latencyMs: Number(latencyMs) || 0, error: error || '' });
}

/**
 * 清空探活缓存（调试用）
 */
export function clearProbeCache() {
  memCache.clear();
  diskCache = {};
  diskCacheDirty = true;
  try { if (existsSync(CACHE_FILE)) unlinkSync(CACHE_FILE); } catch {}
  diskCache = null; // 重置为未加载态，下次访问时从空文件重建
  diskCacheDirty = false;
}

export const __testCacheFile = CACHE_FILE;

export default {
  probeModel,
  probeProviderModels,
  selectReachableCandidate,
  recordHealth,
  clearProbeCache,
  cacheKey,
  getCached,
  setCached,
};
