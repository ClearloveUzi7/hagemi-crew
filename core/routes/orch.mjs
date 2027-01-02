// Extracted from core/spa-proxy.mjs (Wave 2.5): /api/orch*
import { readFileSync, existsSync, writeFileSync, mkdirSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { computeContextMetrics } from '../../vendor/external-orchestrator/lib/context-window.mjs';
import { recordExternalUsage } from '../usage-recorder.mjs';
import { getProviderHealthTracker, classifyErrorKind } from '../provider-health.mjs';
import { parseSpec } from '../model-probe.mjs';
import { buildModelComparison, readHostTranscriptModels } from '../model-compare.mjs';
import { listXraySessions, groupXraySessions, analyzeSessionXray } from '../context-xray.mjs';
import { readUnifiedTranscriptLedger, filterRequestEvents } from '../transcript-ledger.mjs';
import { getSharedMemoryIndex, listFailureCandidates, promoteCandidateToRule, defaultRecallFlagFile, readMemoryRecallEnabled, writeMemoryRecallEnabled } from '../worker-memory-recall.mjs';
import { detectCodexCli, runCodexBridge } from '../cli-bridges/codex-bridge.mjs';
import { detectClaudeCli, runClaudeBridge } from '../cli-bridges/claude-bridge.mjs';
import { DEFAULT_FLEET_LANES, resolveFleetLane } from '../cli-bridges/fleet-lanes.mjs';
import { inspectWorkspaceLocks } from '../cli-bridges/runtime-busy.mjs';
import { collectWorktreeDiff, buildDelegationTree } from '../cli-bridges/worktree-diff.mjs';

function truncateUtf8Bytes(input, maxBytes) {
  let out = '';
  let bytes = 0;
  for (const ch of String(input || '')) {
    const cb = Buffer.byteLength(ch, 'utf8');
    if (bytes + cb > maxBytes) break;
    out += ch;
    bytes += cb;
  }
  return out;
}

function mainUsagePaths(dataDir) {
  const dir = dataDir || process.env.EXTERNAL_ORCHESTRATOR_DATA_DIR || join(process.env.USERPROFILE || process.env.HOME || '.', '.gemini', 'external-orchestrator');
  return {
    dir,
    flag: join(dir, 'main-session-usage.json'),
    log: join(dir, 'main-session-usage.jsonl'),
  };
}
function readMainUsageEnabled(dataDir) {
  try {
    const { flag } = mainUsagePaths(dataDir);
    if (!existsSync(flag)) return true;
    const parsed = JSON.parse(String(readFileSync(flag, 'utf8')).replace(/^\uFEFF/, ''));
    if (parsed && typeof parsed === 'object' && typeof parsed.enabled === 'boolean') return parsed.enabled;
    return true;
  } catch { return true; }
}
function writeMainUsageEnabled(dataDir, enabled) {
  const { dir, flag } = mainUsagePaths(dataDir);
  try { mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
  const payload = { enabled: !!enabled, updatedAt: new Date().toISOString() };
  writeFileSync(flag, JSON.stringify(payload, null, 2), 'utf8');
  return payload;
}
// 检测已安装的反重力客户端运行时补丁是否包含「主会话外接模型统计」写入代码。
// 旧版补丁不会写 main-session-usage.jsonl，前端据此提示用户重跑补丁脚本；结果按 app.asar mtime/size 缓存 30s。
const __mainUsageRecorderProbe = { key: '', ts: 0, installed: null };
function detectMainUsageRecorder() {
  const now = Date.now();
  if (__mainUsageRecorderProbe.ts && (now - __mainUsageRecorderProbe.ts) < 30000) return __mainUsageRecorderProbe.installed;
  const home = process.env.USERPROFILE || process.env.HOME || '.';
  const localAppData = process.env.LOCALAPPDATA || join(home, 'AppData', 'Local');
  const candidates = [];
  const envRes = String(process.env.ANTIGRAVITY_RESOURCES_DIR || '').trim();
  if (envRes) candidates.push(join(envRes, 'app.asar'));
  candidates.push(
    join(localAppData, 'Programs', 'antigravity', 'resources', 'app.asar'),
    join(localAppData, 'Programs', 'Antigravity IDE', 'resources', 'app.asar'),
    join(home, 'Applications', 'Antigravity.app', 'Contents', 'Resources', 'app.asar'),
  );
  for (const asarPath of candidates) {
    try {
      if (!existsSync(asarPath)) continue;
      const st = statSync(asarPath);
      const key = `${asarPath}:${st.size}:${st.mtimeMs}`;
      if (__mainUsageRecorderProbe.key === key) {
        __mainUsageRecorderProbe.ts = now;
        return __mainUsageRecorderProbe.installed;
      }
      const buf = readFileSync(asarPath);
      const installed = buf.includes('main-session-usage.jsonl');
      __mainUsageRecorderProbe.key = key;
      __mainUsageRecorderProbe.installed = installed;
      __mainUsageRecorderProbe.ts = now;
      return installed;
    } catch { /* 尝试下一个候选路径 */ }
  }
  __mainUsageRecorderProbe.ts = now;
  __mainUsageRecorderProbe.installed = null;
  return null;
}
const __mainUsageLogCache = { path: '', offset: 0, entries: [], pending: '' };
function readMainSessionTimeline(dataDir, maxEntries = 5000) {
  const { log } = mainUsagePaths(dataDir);
  const cache = __mainUsageLogCache;
  if (!existsSync(log)) {
    if (cache.path === log) { cache.offset = 0; cache.entries = []; cache.pending = ''; }
    return [];
  }
  let st;
  try { st = statSync(log); } catch { return cache.path === log ? cache.entries : []; }
  if (cache.path !== log || st.size < cache.offset) {
    cache.path = log; cache.offset = 0; cache.entries = []; cache.pending = '';
  }
  if (st.size > cache.offset) {
    try {
      const buf = Buffer.alloc(st.size - cache.offset);
      const fd = openSync(log, 'r');
      try { readSync(fd, buf, 0, buf.length, cache.offset); } finally { closeSync(fd); }
      cache.offset = st.size;
      const chunk = cache.pending + buf.toString('utf8');
      const lines = chunk.split(/\r?\n/);
      cache.pending = lines.pop() || '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        try {
          const e = JSON.parse(line);
          if (!e || typeof e !== 'object') continue;
          const ts = Number(e.ts || e.timestamp || 0);
          if (!(ts > 0)) continue;
          const pTok = Math.max(0, Math.floor(Number(e.promptTokens ?? e.inputTokens ?? 0) || 0));
          const cTok = Math.max(0, Math.floor(Number(e.completionTokens ?? e.outputTokens ?? 0) || 0));
          const cachedTok = Math.min(pTok, Math.max(0, Math.floor(Number(e.cachedTokens || 0) || 0)));
          const totalTok = Math.max(0, Math.floor(Number(e.totalTokens || (pTok + cTok)) || 0));
          const outcome = String(e.outcome || '');
          cache.entries.push({
            ts,
            ok: outcome === 'succeeded' || e.ok === true,
            source: 'main-session-external',
            mainSession: true,
            providerId: String(e.provider || 'external'),
            model: String(e.model || 'unknown'),
            promptTokens: pTok,
            totalTokens: totalTok,
            cachedTokens: cachedTok,
            durationMs: Math.max(0, Math.floor(Number(e.latencyMs || 0) || 0)),
            // 主会话外接模型承接的流量同样替主脑卸载额度（与派单同口径 75% 估算）
            savedMainTokens: Math.round(totalTok * 0.75),
          });
        } catch { /* skip malformed line */ }
      }
      if (cache.entries.length > maxEntries) cache.entries.splice(0, cache.entries.length - maxEntries);
    } catch { /* ignore read errors */ }
  }
  return cache.entries;
}
function summarizeMainSessionUsage(entries) {
  const summary = { count: entries.length, okCount: 0, failedCount: 0, promptTokens: 0, completionTokens: 0, cachedTokens: 0, totalTokens: 0 };
  for (const e of entries) {
    if (e.ok) summary.okCount++; else summary.failedCount++;
    summary.promptTokens += Number(e.promptTokens || 0);
    summary.totalTokens += Number(e.totalTokens || 0);
    summary.cachedTokens += Number(e.cachedTokens || 0);
  }
  summary.completionTokens = Math.max(0, summary.totalTokens - summary.promptTokens);
  return summary;
}

// 渠道/模型测速统一超时（毫秒）：单渠道与逐模型测速均以此作为 AbortSignal 上限
const SPEED_TEST_TIMEOUT_MS = 8000;

export function createOrchRoutes({ spaDir, orchBase, router = null }) {
  return async function handleOrchRoutes(ctx) {
    const { req, path, url, send, readBody } = ctx;
    if (path !== '/api/orch' && !path.startsWith('/api/orch/')) {
      return false;
    }
    const ORCH_BASE = orchBase;
      if (path === '/api/orch' || path.startsWith('/api/orch/')) {
        const sub = path.slice('/api/orch'.length) || '/state';
        try {
          const { pathToFileURL } = await import('node:url');
          const homeDir = process.env.USERPROFILE || process.env.HOME || '.';
          const cfgOrchDir = join(homeDir, '.gemini', 'config', 'plugins', 'external-orchestrator', 'lib');
          const orchDir = existsSync(cfgOrchDir) ? cfgOrchDir : join(spaDir, 'vendor', 'external-orchestrator', 'lib');
          const storeMod = await import(pathToFileURL(join(orchDir, 'store.mjs')).href);
          // 模块级复用 store：同进程只实例化一次（OrchestratorStore 每次调用均从磁盘读 JSON，单例无状态副作用）
          // 缓存键同时纳入 EXTERNAL_ORCHESTRATOR_DATA_DIR，避免同进程切换隔离数据目录后仍读写旧实例
          const storeCacheKey = `${orchDir}|${process.env.EXTERNAL_ORCHESTRATOR_DATA_DIR || ''}`;
          const orchStore = (globalThis.__soOrchStore && globalThis.__soOrchStoreDir === storeCacheKey)
            ? globalThis.__soOrchStore
            : (globalThis.__soOrchStoreDir = storeCacheKey, globalThis.__soOrchStore = new storeMod.OrchestratorStore());
          // 动态安全加载可选新模块（尚未创建时返回 null，不抛错、不阻断既有路由）
          const safeImport = async (relPath) => {
            try { return await import(pathToFileURL(join(orchDir, relPath)).href); } catch { return null; }
          };
          // 将协奏台渠道镜像到苍蓝星轨 (azure-orbit) 渠道库，确保「挂载所选」能找到新渠道
          const syncProviderToOrbit = async (providerId, previousId = '') => {
            try {
              const full = orchStore.getProviderWithSecret(providerId);
              if (!full) return { synced: false, error: 'Provider not found: ' + providerId };
              const cfgOrbitLib = join(homeDir, '.gemini', 'config', 'plugins', 'azure-orbit', 'lib');
              const orbitLibDir = existsSync(cfgOrbitLib) ? cfgOrbitLib : join(spaDir, 'vendor', 'azure-orbit', 'lib');
              const orbitMod = await import(pathToFileURL(join(orbitLibDir, 'orbit-store.mjs')).href);
              const oStore = new orbitMod.OrbitStore();
              const prev = previousId && previousId !== full.id ? previousId : '';
              oStore.upsertProvider({
                id: full.id,
                ...(prev ? { previousId: prev } : {}),
                name: full.name || full.id,
                preset: full.preset || 'custom',
                tag: full.tag || '自定义',
                protocol: full.protocol === 'anthropic' ? 'anthropic' : 'openai',
                baseUrl: full.baseUrl,
                apiKey: full.apiKey || '',
                clearApiKey: !full.apiKey,
                enabled: full.enabled !== false,
                models: Array.isArray(full.models) ? full.models : [],
                headers: full.headers && typeof full.headers === 'object' && !Array.isArray(full.headers) ? full.headers : {},
                stabilityTier: full.stabilityTier,
                complianceTag: full.complianceTag,
              });
              return { synced: true };
            } catch (e) {
              return { synced: false, error: e?.message || String(e) };
            }
          };
          const rawBody = (req.method !== 'GET' && req.method !== 'HEAD') ? await readBody(req) : {};
          const body = (rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)) ? rawBody : {};
          const collectHealth = () => {
            const tracker = getProviderHealthTracker();
            const health = tracker.getAll();
            try {
              const cfg = orchStore.getPublicConfig();
              for (const p of (cfg?.providers || [])) {
                if (p && p.id && !health[p.id]) health[p.id] = tracker.getStatus(p.id);
              }
            } catch { /* ignore */ }
            return health;
          };

          const extractBoardTaskTitle = (task) => {
            const firstLine = String(task || '').split(/\r?\n/).find((l) => l.trim()) || '';
            const clean = firstLine.trim().replace(/\s+/g, ' ');
            return clean.length > 60 ? `${clean.slice(0, 60)}…` : clean;
          };
          const deriveBoardDispatchSource = (run) => {
            if (run && run.dispatchSource && typeof run.dispatchSource === 'object' && run.dispatchSource.label) {
              return run.dispatchSource;
            }
            const resumeId = String(run?.resumeRunId || run?.resumedFrom || '').trim();
            if (resumeId) return { kind: 'resume', refRunId: resumeId, label: `续聊自 ${resumeId.slice(0, 8)}` };
            const deps = Array.isArray(run?.dependsOn) ? run.dependsOn.filter(Boolean) : [];
            const blocked = Array.isArray(run?.blockedBy) ? run.blockedBy.filter(Boolean) : [];
            if (blocked.length > 0) return { kind: 'dependency', refRunId: blocked[0], label: `等待 ${blocked.length} 项前置依赖` };
            if (deps.length > 0) return { kind: 'dependency', refRunId: deps[0], label: `主会话（含 ${deps.length} 项依赖）` };
            return { kind: 'session', label: '主会话（未识别调用者）' };
          };
          const attachRunDisplayMeta = (r) => {
            if (!r) return r;
            const taskTxt = String(r.task || r.taskPreview || r.prompt || '');
            return {
              ...r,
              taskTitle: r.taskTitle || extractBoardTaskTitle(taskTxt),
              dispatchSource: deriveBoardDispatchSource(r),
            };
          };

          if (sub === '/state' && req.method === 'GET') {
            const cfg = orchStore.getPublicConfig();
            const runs = orchStore.listRuns(80, { includeArchived: false }).map(attachRunDisplayMeta);
            const rawActive = typeof orchStore.listProgressRuns === 'function' ? orchStore.listProgressRuns(20) : [];
            const activeRuns = rawActive.filter(r => r && r.status === 'running' && !r.finishedAt && !r.endedAt).map(attachRunDisplayMeta);
            const archivedRuns = orchStore.listRuns(100, { archived: true }).map(attachRunDisplayMeta);
            const breakers = orchStore.getBreakerStates();
            const cfgProviders = Array.isArray(cfg?.providers) ? cfg.providers : [];
            const pricingByProvider = {};
            for (const p of cfgProviders) {
              if (p && p.id && p.pricing) pricingByProvider[p.id] = p.pricing;
            }
            const qParams = new URL(url, 'http://127.0.0.1').searchParams;
            const rangeParam = String(qParams.get('range') || 'all').toLowerCase();
            let cmpSinceMs = Number(qParams.get('sinceMs') || 0) || 0;
            let cmpUntilMs = Number(qParams.get('untilMs') || 0) || 0;
            if (!cmpSinceMs && !cmpUntilMs) {
              const nowMs = Date.now();
              if (rangeParam === '24h') cmpSinceMs = nowMs - 24 * 3600 * 1000;
              else if (rangeParam === '7d') cmpSinceMs = nowMs - 7 * 24 * 3600 * 1000;
              else if (rangeParam === '30d') cmpSinceMs = nowMs - 30 * 24 * 3600 * 1000;
            }
            const hostStats = readHostTranscriptModels({
              cacheFile: join(orchStore.dataDir, 'host-model-cache.json'),
              sinceMs: cmpSinceMs,
              untilMs: cmpUntilMs,
            });
            const allExtRuns = [...runs, ...archivedRuns];
            const byModelRows = buildModelComparison({
              externalRuns: allExtRuns,
              hostModels: hostStats.models,
              pricingByProvider,
              sinceMs: cmpSinceMs,
              untilMs: cmpUntilMs,
            });
            const extTimestamps = allExtRuns.map((r) => {
              const v = r?.startedAt ?? r?.createdAt ?? r?.finishedAt ?? r?.ts ?? r?.timestamp;
              const n = typeof v === 'number' ? v : Date.parse(String(v || ''));
              return Number.isFinite(n) && n > 0 ? n : 0;
            }).filter((t) => t > 0 && (!cmpSinceMs || t >= cmpSinceMs) && (!cmpUntilMs || t <= cmpUntilMs));
            const allTs = [
              ...(hostStats.dateRange?.minTs ? [hostStats.dateRange.minTs] : []),
              ...(hostStats.dateRange?.maxTs ? [hostStats.dateRange.maxTs] : []),
              ...extTimestamps,
            ];
            const byModelRange = {
              range: rangeParam,
              sinceMs: cmpSinceMs,
              untilMs: cmpUntilMs,
              minTs: allTs.length ? Math.min(...allTs) : 0,
              maxTs: allTs.length ? Math.max(...allTs) : 0,
              filesScanned: hostStats.coverage?.filesScanned || 0,
              externalCount: extTimestamps.length,
            };
            const storeAnalytics = typeof orchStore.getAnalytics === 'function' ? orchStore.getAnalytics() : {};
            const mainEnabled = readMainUsageEnabled(orchStore.dataDir);
            const rawMainEntries = readMainSessionTimeline(orchStore.dataDir);
            const unified = readUnifiedTranscriptLedger({ dataDir: orchStore.dataDir, proxyEntries: rawMainEntries });
            const mainEntries = unified.externalTimeline;
            const mainSummary = summarizeMainSessionUsage(mainEntries);
            const mainPaths = mainUsagePaths(orchStore.dataDir);
            const recorderInstalled = detectMainUsageRecorder();
            const analytics = {
              totalRuns: runs.length,
              okRuns: runs.filter(r => r.ok || r.status === 'completed' || r.status === 'success').length,
              failRuns: runs.filter(r => r.ok === false || r.status === 'failed' || r.status === 'error').length,
              archivedCount: archivedRuns.length,
              byModel: byModelRows,
              byModelRange,
              hostModelCoverage: hostStats.coverage,
              totals: storeAnalytics.totals || {},
              channels: storeAnalytics.channels || [],
              byProject: storeAnalytics.byProject || [],
              bySession: storeAnalytics.bySession || [],
              insights: storeAnalytics.insights || [],
              timeline: storeAnalytics.timeline || [],
              hourlyTimeline: storeAnalytics.hourlyTimeline || [],
              ledgerUpdatedAt: storeAnalytics.ledgerUpdatedAt || 0,
              unifiedMainSession: {
                mode: unified.mode,
                patchFreeReady: true,
                filesScanned: unified.filesScanned,
                nativeSummary: unified.nativeSummary,
                externalSummary: unified.externalSummary,
                anomalyCounts: unified.anomalyCounts,
              },
              mainSession: {
                enabled: mainEnabled,
                summary: mainSummary,
                timeline: mainEnabled ? mainEntries.slice() : [],
                recorderInstalled,
                patchFreeMode: unified.mode,
                logPath: mainPaths.log,
                logExists: existsSync(mainPaths.log),
              },
            };
            { send(200, { ok: true, masterEnabled: orchStore.isMasterEnabled(), config: cfg, breakers, runs, activeRuns, archivedRuns, analytics }); return true; }
          }
          // GET /api/orch/vault/status — 系统凭据库状态与渠道脱敏统计
          if (sub === '/vault/status' && req.method === 'GET') {
            const pub = orchStore.getPublicConfig();
            const provs = Array.isArray(pub?.providers) ? pub.providers : [];
            const vaultProtectedCount = provs.filter((p) => p && p.secretStorage === 'vault').length;
            const plaintextCount = provs.filter((p) => p && p.secretStorage === 'plaintext').length;
            const vaultProbe = typeof orchStore._getVault === 'function' ? orchStore._getVault().probe() : { backend: 'none', available: false };
            { send(200, { ok: true, vault: vaultProbe, providersTotal: provs.length, vaultProtectedCount, plaintextCount }); return true; }
          }
          // POST /api/orch/vault/migrate — 一键将明文 API Key 迁入系统凭据库（先备份 + SHA-256 回读校验）
          if (sub === '/vault/migrate' && req.method === 'POST') {
            if (typeof orchStore.migrateKeysToVault !== 'function') {
              { send(501, { ok: false, error: '当前版本不支持凭据库迁移' }); return true; }
            }
            const res = orchStore.migrateKeysToVault();
            { send(res.ok ? 200 : 400, res); return true; }
          }
          // GET /api/orch/health — 渠道级健康分（滑动窗口 + 灰度降权状态）
          if (sub === '/health' && req.method === 'GET') {
            { send(200, { ok: true, health: collectHealth() }); return true; }
          }
          // POST /api/orch/health/reset — 重置指定渠道或全部渠道的健康分（仅允许显式 all:true 全量重置）
          if (sub === '/health/reset' && req.method === 'POST') {
            const rawId = body.providerId ?? body.id ?? body.provider;
            let targetId = '';
            if (typeof rawId === 'string') targetId = rawId.trim();
            else if (rawId !== undefined && rawId !== null) {
              { send(400, { ok: false, error: 'providerId must be a non-empty string' }); return true; }
            }
            const resetAll = body.all === true;
            if (!targetId && !resetAll) {
              { send(400, { ok: false, error: 'providerId (non-empty string) or { all: true } required' }); return true; }
            }
            const tracker = getProviderHealthTracker();
            tracker.reset(resetAll && !targetId ? '' : targetId);
            { send(200, { ok: true, health: collectHealth() }); return true; }
          }
          // GET /api/orch/ledger — 轻量省流账本（只读 analytics + 双轨主会话用量，不触发 MCP 模型列表/历史查询）
          if (sub === '/ledger' && req.method === 'GET') {
            const storeAnalytics = typeof orchStore.getAnalytics === 'function' ? orchStore.getAnalytics() : {};
            const mainEnabled = readMainUsageEnabled(orchStore.dataDir);
            const rawMainEntries = readMainSessionTimeline(orchStore.dataDir);
            const unified = readUnifiedTranscriptLedger({ dataDir: orchStore.dataDir, proxyEntries: rawMainEntries });
            const mainEntries = unified.externalTimeline;
            const mainSummary = summarizeMainSessionUsage(mainEntries);
            const mainPaths = mainUsagePaths(orchStore.dataDir);
            const recorderInstalled = detectMainUsageRecorder();
            const analytics = {
              totals: storeAnalytics.totals || {},
              channels: storeAnalytics.channels || [],
              byProject: storeAnalytics.byProject || [],
              bySession: storeAnalytics.bySession || [],
              insights: storeAnalytics.insights || [],
              timeline: storeAnalytics.timeline || [],
              hourlyTimeline: storeAnalytics.hourlyTimeline || [],
              ledgerUpdatedAt: storeAnalytics.ledgerUpdatedAt || 0,
              generatedAt: Date.now(),
              unifiedMainSession: {
                mode: unified.mode,
                patchFreeReady: true,
                filesScanned: unified.filesScanned,
                nativeSummary: unified.nativeSummary,
                externalSummary: unified.externalSummary,
                anomalyCounts: unified.anomalyCounts,
              },
              mainSession: {
                enabled: mainEnabled,
                summary: mainSummary,
                timeline: mainEnabled ? mainEntries.slice() : [],
                recorderInstalled,
                patchFreeMode: unified.mode,
                logPath: mainPaths.log,
                logExists: existsSync(mainPaths.log),
              },
            };
            { send(200, { ok: true, analytics }); return true; }
          }
          // GET /api/orch/requests — 单次请求流水与 9 类异常筛选（免补丁只读 + 外派融合）
          if (sub === '/requests' && req.method === 'GET') {
            const qParams = url && url.searchParams ? url.searchParams : new URLSearchParams();
            const range = String(qParams.get('range') || '7d').trim();
            const nowMs = Date.now();
            let sinceMs = Number(qParams.get('sinceMs') || 0) || 0;
            let untilMs = Number(qParams.get('untilMs') || 0) || 0;
            if (!sinceMs && !untilMs && range !== 'all') {
              const span = range === '24h' ? 86400 * 1000 : (range === '30d' ? 30 * 86400 * 1000 : 7 * 86400 * 1000);
              sinceMs = nowMs - span;
              untilMs = nowMs;
            }
            const source = String(qParams.get('source') || 'all').trim();
            const anomaly = String(qParams.get('anomaly') || '').trim();
            const q = String(qParams.get('q') || '').trim();
            const limit = Math.max(1, Math.min(300, Number(qParams.get('limit') || 80) || 80));
            const offset = Math.max(0, Number(qParams.get('offset') || 0) || 0);
            const rawMainEntries = readMainSessionTimeline(orchStore.dataDir);
            const rawRuns = typeof orchStore.listRuns === 'function' ? orchStore.listRuns(200, { includeArchived: false }) : [];
            const unified = readUnifiedTranscriptLedger({
              dataDir: orchStore.dataDir,
              proxyEntries: rawMainEntries,
              orchestratorRuns: rawRuns,
            });
            const filtered = filterRequestEvents(unified.requests, { sinceMs, untilMs, source, anomaly, q, limit, offset });
            { send(200, { ok: true, mode: unified.mode, total: filtered.total, anomalyCounts: filtered.anomalyCounts, requests: filtered.requests }); return true; }
          }
          // GET /api/orch/cli/status — 本机 CLI 桥接器（Codex / Claude Code）探测、Fleet Lanes 路由与活跃写锁
          if (sub === '/cli/status' && req.method === 'GET') {
            const codex = detectCodexCli();
            const claude = detectClaudeCli();
            const locks = inspectWorkspaceLocks({ dataDir: orchStore.dataDir });
            { send(200, { ok: true, bridges: { codex, claude }, lanes: DEFAULT_FLEET_LANES, locks }); return true; }
          }
          // POST /api/orch/cli/execute — 按 Fleet Lanes 派发任务到本机 CLI（带写锁、只读 Git 绊线与主账本记账）
          if (sub === '/cli/execute' && req.method === 'POST') {
            const body = await readBody(req);
            const prompt = String(body?.prompt || '').trim();
            if (!prompt) { send(400, { ok: false, error: 'prompt 不能为空' }); return true; }
            const codex = detectCodexCli();
            const claude = detectClaudeCli();
            const routeCfg = resolveFleetLane({
              lane: body?.lane || 'feature',
              bridge: body?.bridge || '',
              cwd: body?.cwd || process.cwd(),
              dataDir: orchStore.dataDir,
              readOnly: body?.readOnly === true,
              goldfish: body?.goldfish === true,
              stallTimeoutMs: body?.stallTimeoutMs,
              available: { codex: codex.available, claude: claude.available },
            });
            const runner = routeCfg.bridge === 'claude' ? runClaudeBridge : runCodexBridge;
            const result = await runner({
              prompt,
              cwd: body?.cwd || process.cwd(),
              dataDir: orchStore.dataDir,
              lane: routeCfg.lane,
              readOnly: routeCfg.readOnly,
              goldfish: routeCfg.goldfish,
              model: body?.model || '',
              stallTimeoutMs: routeCfg.stallTimeoutMs,
              orchStore,
            });
            { send(200, { ok: result.status === 'completed', route: routeCfg, result }); return true; }
          }
          // GET /api/orch/worktree/diff — 工作区结构化 Git Diff（已脱敏，供并排 Diff 审查抽屉使用）
          if (sub === '/worktree/diff' && req.method === 'GET') {
            const qParams = url && url.searchParams ? url.searchParams : new URLSearchParams();
            const targetCwd = String(qParams.get('cwd') || process.cwd()).trim() || process.cwd();
            const diff = collectWorktreeDiff(targetCwd);
            { send(200, diff); return true; }
          }
          // GET /api/orch/delegation-tree — 父子任务委派树投影
          if (sub === '/delegation-tree' && req.method === 'GET') {
            const rawRuns = typeof orchStore.listRuns === 'function' ? orchStore.listRuns(120, { includeArchived: false }) : [];
            const tree = buildDelegationTree(rawRuns);
            { send(200, { ok: true, ...tree }); return true; }
          }
          // GET /api/orch/live-board — 实时任务看板：活跃任务 + 最近 6 条任务（每条附 buildProgressDigest(run) 与 matchedConstraint）+ 预算熔断状态
          if (sub === '/live-board' && req.method === 'GET') {
            const liveMod = await safeImport('progress-digest.mjs');
            const digestFn = liveMod && typeof liveMod.buildProgressDigest === 'function' ? liveMod.buildProgressDigest : null;
            const rawActive = typeof orchStore.listProgressRuns === 'function' ? orchStore.listProgressRuns(20) : [];
            const activeRuns = rawActive.filter(r => r && r.status === 'running' && !r.finishedAt && !r.endedAt);
            const recentRuns = typeof orchStore.listRuns === 'function' ? orchStore.listRuns(6, { includeArchived: false }) : [];
            // listRuns 只返回索引条目（无 stepsLog/trace/usage），digest 之前优先用 getRun 补全完整 run 记录
            const hydrateRun = (entry) => {
              const id = entry && (entry.id || entry.runId);
              if (id && typeof orchStore.getRun === 'function') {
                try {
                  const full = orchStore.getRun(id);
                  if (full) return { ...full, ...entry, runId: full.id || entry.runId || id };
                } catch { /* 补全失败退回索引条目 */ }
              }
              return entry;
            };
            const decorate = (run) => {
              let digest = null;
              if (digestFn) { try { digest = digestFn(run); } catch { digest = null; } }
              const { reasoningContent: _omitReasoning, ...rest } = run || {};
              const hasReasoning = Boolean(run?.hasReasoning || (typeof _omitReasoning === 'string' && _omitReasoning.trim()));
              const fullTask = String(run?.task || run?.taskPreview || '');
              const stepsLog = Array.isArray(run?.stepsLog)
                ? run.stepsLog.filter((s) => s && (s.detail || s.thoughtPreview)).slice(0, 30).map((s, idx) => ({
                  step: s.step ?? idx + 1,
                  action: String(s.action || s.tool || ''),
                  detail: String(s.detail || s.thoughtPreview || '').slice(0, 400),
                }))
                : [];
              const modifiedFiles = Array.isArray(run?.modifiedFiles) ? run.modifiedFiles.filter(Boolean) : [];
              const createdFiles = Array.isArray(run?.createdFiles) ? run.createdFiles.filter(Boolean) : [];
              const u = run?.usage || {};
              const ctxMetrics = computeContextMetrics({
                promptTokens: u.prompt_tokens ?? u.promptTokens ?? u.input_tokens ?? run?.promptTokens ?? 0,
                completionTokens: u.completion_tokens ?? u.completionTokens ?? u.output_tokens ?? run?.completionTokens ?? 0,
                model: run?.model || '',
                contextWindow: run?.contextWindow || 0,
              });
              return {
                ...rest,
                task: fullTask,
                taskTitle: run?.taskTitle || extractBoardTaskTitle(fullTask),
                dispatchSource: deriveBoardDispatchSource(run),
                hasReasoning,
                stepsLog,
                modifiedFiles,
                createdFiles,
                fallbackUsed: Boolean(run?.fallbackUsed),
                buildProgressDigest: digest,
                matchedConstraint: run?.matchedConstraint ?? null,
                contextTokens: run?.contextTokens ?? ctxMetrics.contextTokens,
                contextWindow: run?.contextWindow ?? ctxMetrics.contextWindow,
                contextPercent: run?.contextPercent ?? ctxMetrics.contextPercent,
              };
            };
            const activeRunsHydrated = activeRuns.map(hydrateRun);
            const recentRunsHydrated = recentRuns.map(hydrateRun);
            let budgetGuard = null;
            if (typeof orchStore.checkBudgetGuard === 'function') {
              try { budgetGuard = orchStore.checkBudgetGuard(); } catch (e) { budgetGuard = { error: e.message }; }
            }
            { send(200, { ok: true, activeRuns: activeRunsHydrated.map(decorate), recentRuns: recentRunsHydrated.map(decorate), budgetGuard, digestAvailable: Boolean(digestFn) }); return true; }
          }
          // GET /api/orch/memory-candidates — 派单自动召回开关 + 失败沉淀的候选经验列表
          if (sub === '/memory-candidates' && req.method === 'GET') {
            const flagFile = defaultRecallFlagFile(orchStore.dataDir);
            const enabled = readMemoryRecallEnabled(flagFile);
            const candidates = listFailureCandidates(getSharedMemoryIndex(), { limit: 30 });
            { send(200, { ok: true, enabled, candidates }); return true; }
          }
          // POST /api/orch/memory-candidates/promote — 将候选经验升级为项目规则（anchor / 0.85）
          if (sub === '/memory-candidates/promote' && req.method === 'POST') {
            const id = String(body?.id || '').trim();
            if (!id) { send(400, { ok: false, error: 'id required' }); return true; }
            const updated = promoteCandidateToRule(getSharedMemoryIndex(), id);
            if (!updated) { send(404, { ok: false, error: `candidate not found: ${id}` }); return true; }
            { send(200, { ok: true, item: updated }); return true; }
          }
          // POST /api/orch/memory-recall-toggle — 开关外接派单自动召回项目避坑记忆
          if (sub === '/memory-recall-toggle' && req.method === 'POST') {
            const enabled = writeMemoryRecallEnabled(Boolean(body?.enabled), defaultRecallFlagFile(orchStore.dataDir));
            { send(200, { ok: true, enabled }); return true; }
          }
          // GET /api/orch/xray/sessions — 枚举并按项目分组会话（只读 DB + annotations + statSync，支持 ?q= 搜索）
          if (sub === '/xray/sessions' && req.method === 'GET') {
            const sp = new URL(url, 'http://127.0.0.1').searchParams;
            const limit = Math.max(1, Math.min(300, Number(sp.get('limit')) || 150));
            const q = String(sp.get('q') || '').trim();
            const includeSubagents = sp.get('includeSubagents') === '1' || sp.get('includeSubagents') === 'true';
            const sessions = listXraySessions({ limit, q, includeSubagents });
            const groups = groupXraySessions(sessions);
            { send(200, { ok: true, sessions, groups, total: sessions.length, query: q }); return true; }
          }
          // GET /api/orch/xray?sessionId=... — 会话 Token X 光体检（按 size+mtimeMs 缓存）
          if (sub === '/xray' && req.method === 'GET') {
            const sp = new URL(url, 'http://127.0.0.1').searchParams;
            const sessionId = String(sp.get('sessionId') || sp.get('file') || '').trim();
            if (!sessionId || sessionId === '.' || sessionId === '..' || !/^[a-zA-Z0-9._-]+$/.test(sessionId)) {
              { send(400, { ok: false, error: 'valid sessionId required' }); return true; }
            }
            const cacheFile = join(orchStore.dataDir, 'xray-cache.json');
            const data = await analyzeSessionXray(sessionId, { cacheFile });
            if (!data) { send(404, { ok: false, error: `session not found: ${sessionId}` }); return true; }
            { send(200, { ok: true, ...data }); return true; }
          }
          // GET /api/orch/run-reasoning?runId=... — 按需懒加载单次运行的思考过程（不放进 15s 轮询）
          if (sub === '/run-reasoning' && req.method === 'GET') {
            const runId = String(new URL(url, 'http://127.0.0.1').searchParams.get('runId') || '').trim();
            if (!runId) { send(400, { ok: false, error: 'runId required' }); return true; }
            const maxBytes = 12000;
            let raw = '';
            let hasReasoning = false;
            if (typeof orchStore.getProgressRunDetail === 'function') {
              let detail = null;
              try {
                detail = orchStore.getProgressRunDetail(runId, { includeReasoning: true, reasoningMaxBytes: maxBytes });
              } catch { /* fall back to getRun */ }
              if (detail) {
                raw = typeof detail.reasoningContent === 'string' ? detail.reasoningContent : '';
                hasReasoning = Boolean(detail.hasReasoning || raw);
                { send(200, { ok: true, runId, hasReasoning, reasoningContent: raw, reasoningTruncated: Boolean(detail.reasoningTruncated) }); return true; }
              }
            }
            const full = typeof orchStore.getRun === 'function' ? orchStore.getRun(runId) : null;
            if (!full) { send(404, { ok: false, error: `run not found: ${runId}` }); return true; }
            raw = typeof full.reasoningContent === 'string' ? full.reasoningContent : '';
            hasReasoning = Boolean(raw.trim());
            let reasoningContent = raw;
            let reasoningTruncated = false;
            const bufLen = Buffer.byteLength(raw, 'utf8');
            if (bufLen > maxBytes) {
              reasoningContent = truncateUtf8Bytes(raw, maxBytes);
              reasoningTruncated = true;
            }
            { send(200, { ok: true, runId, hasReasoning, reasoningContent, reasoningTruncated }); return true; }
          }
          // POST /api/orch/budget/reset — 重置预算熔断器（优先 resetBudgetGuard；旧 store 回退 resetCircuit）
          if (sub === '/budget/reset' && req.method === 'POST') {
            if (typeof orchStore.resetBudgetGuard === 'function') {
              try { orchStore.resetBudgetGuard(body.providerId || body.runId || ''); } catch (e) { { send(500, { ok: false, error: e.message }); return true; } }
              { send(200, { ok: true, budgetGuard: typeof orchStore.checkBudgetGuard === 'function' ? orchStore.checkBudgetGuard() : null }); return true; }
            }
            if (typeof orchStore.resetCircuit === 'function') {
              try { orchStore.resetCircuit(body.providerId || ''); } catch (e) { { send(500, { ok: false, error: e.message }); return true; } }
              { send(200, { ok: true, fallback: 'resetCircuit', breakers: orchStore.getBreakerStates() }); return true; }
            }
            { send(501, { ok: false, error: 'no budget/circuit reset method available on store' }); return true; }
          }
          // POST /api/orch/verify-citations — 引用校验：verifyCitations(text || run.summary, cwd)
          // 支持两种调用形态：{ text }（纯文本校验，不依赖 run）或 { runId }（取 run.summary）
          if (sub === '/verify-citations' && req.method === 'POST') {
            const inlineText = String(body.text || '').trim();
            const runId = String(body.runId || '').trim();
            if (!inlineText && !runId) { send(400, { ok: false, error: 'text or runId required' }); return true; }
            let run = null;
            if (!inlineText && runId) {
              run = typeof orchStore.getRun === 'function' ? orchStore.getRun(runId) : null;
              if (!run) { send(404, { ok: false, error: `run not found: ${runId}` }); return true; }
            }
            const text = inlineText || String(run?.summary || '').trim();
            if (!text) { send(400, { ok: false, error: 'no text provided and run.summary is empty' }); return true; }
            const rawCwd = String(body.cwd || run?.cwd || spaDir).trim();
            if (!rawCwd || rawCwd.includes('\0') || (body.cwd && !/^([a-zA-Z]:[\\/]|\/)/.test(rawCwd))) {
              { send(400, { ok: false, error: 'cwd must be an absolute path' }); return true; }
            }
            const cwd = rawCwd;
            const citeMod = await safeImport('citation-verify.mjs');
            if (!citeMod || typeof citeMod.verifyCitations !== 'function') {
              { send(501, { ok: false, error: 'verifyCitations not available: module lib/citation-verify.mjs 加载失败（动态加载失败已兼容）' }); return true; }
            }
            let result;
            try { result = await citeMod.verifyCitations(text, cwd); }
            catch (e) { result = { ok: false, error: e.message }; }
            { send(200, { ok: true, runId, cwd, result }); return true; }
          }
          // /api/orch/findings/* — 对抗捉虫防重登记板、文件软锁与交叉修验
          if (sub.startsWith('/findings/')) {
            const fbMod = await safeImport('findings-board.mjs');
            if (!fbMod || typeof fbMod.FindingsBoard !== 'function') {
              { send(501, { ok: false, error: 'findings-board.mjs not available' }); return true; }
            }
            const fb = new fbMod.FindingsBoard();
            if (sub === '/findings/board' && req.method === 'GET') {
              const boardId = new URL(url, 'http://127.0.0.1').searchParams.get('boardId') || 'default';
              { send(200, { ok: true, ...fb.getBoard({ boardId }) }); return true; }
            }
            if (sub === '/findings/register' && req.method === 'POST') {
              const r = fb.registerFinding(body || {});
              { send(r.accepted ? 200 : (r.duplicate ? 409 : 400), { ok: !!r.accepted, ...r }); return true; }
            }
            if (sub === '/findings/claim' && req.method === 'POST') {
              const r = fb.claimFiles(body || {});
              { send(r.ok ? 200 : 409, r); return true; }
            }
            if (sub === '/findings/release' && req.method === 'POST') {
              { send(200, fb.releaseFiles(body || {})); return true; }
            }
            if (sub === '/findings/fix' && req.method === 'POST') {
              const r = fb.markFixed(body || {});
              { send(r.ok ? 200 : 400, r); return true; }
            }
            if (sub === '/findings/verify' && req.method === 'POST') {
              const r = fb.verifyFix(body || {});
              { send(r.ok ? 200 : 400, r); return true; }
            }
            if (sub === '/findings/reset' && req.method === 'POST') {
              { send(200, fb.resetBoard(body || {})); return true; }
            }
          }
          if (sub === '/master-switch' && req.method === 'POST') {
            orchStore.setMasterEnabled(body.enabled !== false);
            { send(200, { ok: true, masterEnabled: orchStore.isMasterEnabled() }); return true; }
          }
          if (sub === '/provider' && req.method === 'POST') {
            const previousId = String(body.previousId || body.originalId || '').trim();
            const p = orchStore.upsertProvider(body);
            const orbitSync = await syncProviderToOrbit(p.id, previousId && previousId !== p.id ? previousId : '');
            { send(200, { ok: true, provider: orchStore.getSanitizedProvider(p), orbitSync }); return true; }
          }
          if (sub === '/provider/priority' && req.method === 'POST') {
            const pid = String(body.id || body.providerId || '').trim();
            const priority = Number(body.priority);
            if (!pid || ![1, 2, 3].includes(priority)) {
              { send(400, { ok: false, error: 'provider id and priority (1|2|3) required' }); return true; }
            }
            const p = orchStore.setProviderPriority(pid, priority);
            { send(200, { ok: true, provider: p }); return true; }
          }
          if (sub === '/provider/sync-orbit' && req.method === 'POST') {
            const pid = String(body.id || body.providerId || '').trim();
            if (!pid) { send(400, { ok: false, error: 'provider id required' }); return true; }
            const orbitSync = await syncProviderToOrbit(pid);
            { send(orbitSync.synced ? 200 : 404, { ok: orbitSync.synced, ...orbitSync }); return true; }
          }
          if (sub === '/provider/toggle' && req.method === 'POST') {
            const pid = String(body.id || body.providerId || '').trim();
            if (!pid) { send(400, { ok: false, error: 'provider id required' }); return true; }
            const p = orchStore.toggleProvider(pid, body.enabled !== false);
            const orbitSync = p ? await syncProviderToOrbit(p.id || pid) : null;
            { send(200, { ok: true, provider: p ? orchStore.getSanitizedProvider(p) : null, orbitSync }); return true; }
          }
          if (sub === '/provider/delete' && req.method === 'POST') {
            const pid = String(body.id || body.providerId || '').trim();
            if (!pid) { send(400, { ok: false, error: 'provider id required' }); return true; }
            const removed = orchStore.deleteProvider(pid);
            let unmountedNative = 0;
            if (pid && body.alsoUnmountNative !== false) {
              try {
                const cfgOrbitLib = join(homeDir, '.gemini', 'config', 'plugins', 'azure-orbit', 'lib');
                const orbitLibDir = existsSync(cfgOrbitLib) ? cfgOrbitLib : join(spaDir, 'vendor', 'azure-orbit', 'lib');
                const orbitMod = await import(pathToFileURL(join(orbitLibDir, 'orbit-store.mjs')).href);
                const oStore = new orbitMod.OrbitStore();
                const raw = oStore.readCustomModelsRaw();
                const arr = Array.isArray(raw?.models) ? raw.models : [];
                const kept = arr.filter(m => String(m?._orbitProviderId || '') !== String(pid));
                unmountedNative = arr.length - kept.length;
                if (unmountedNative > 0) {
                  writeFileSync(oStore.customModelsPath, JSON.stringify({ ...raw, models: kept }, null, 2), 'utf8');
                  await oStore.refreshAntigravityModels().catch(() => {});
                }
                try { oStore.deleteProvider(pid); } catch {}
              } catch {}
            }
            { send(200, { ok: true, removed, unmountedNative }); return true; }
          }
          if (sub === '/provider/models' && req.method === 'POST') {
            const llmMod = await import(pathToFileURL(join(orchDir, 'llm-client.mjs')).href);
            const fullProv = orchStore.getProviderWithSecret(body.id || body.providerId);
            if (!fullProv) { send(404, { ok: false, error: 'Provider not found' }); return true; }
            const models = await llmMod.fetchProviderModels(fullProv);
            if (Array.isArray(models) && models.length) {
              orchStore.upsertProvider({ ...fullProv, models });
              await syncProviderToOrbit(fullProv.id);
            }
            { send(200, { ok: true, models: models || [] }); return true; }
          }
          if (sub === '/provider/test' && req.method === 'POST') {
            const pid = String(body.provider || body.id || body.providerId || '').trim();
            if (!pid) { send(400, { ok: false, error: 'provider id required' }); return true; }
            const fullProv = orchStore.getProviderWithSecret(pid);
            if (!fullProv) { send(404, { ok: false, error: 'Provider not found: ' + pid }); return true; }
            let parsed;
            const t0 = Date.now();
            try {
              // 直连 llm-client：不绕道 MCP/router，避免探活失败触发 worker-failure 自愈与超时不可控
              const llmMod = await import(pathToFileURL(join(orchDir, 'llm-client.mjs')).href);
              parsed = await llmMod.testProvider(orchStore, pid, body.model || undefined, { timeoutMs: SPEED_TEST_TIMEOUT_MS });
            } catch (e) {
              parsed = { ok: false, error: e?.message || String(e) };
            }
            if (parsed && typeof parsed === 'object' && parsed.ok === false && !parsed.error && parsed.message) {
              parsed = { ...parsed, error: String(parsed.message) };
            }
            try {
              const ok = Boolean(parsed && parsed.ok !== false && !parsed.error);
              const lms = Number(parsed?.latencyMs) || (Date.now() - t0);
              getProviderHealthTracker().record(pid, { ok, latencyMs: lms, errorKind: ok ? '' : classifyErrorKind(parsed?.error || parsed?.message || '') });
            } catch { /* health tracking best-effort */ }
            { send(200, { ok: true, result: parsed }); return true; }
          }
          if (sub === '/provider/test-models' && req.method === 'POST') {
            const pid = String(body.provider || body.id || body.providerId || '').trim();
            if (!pid) { send(400, { ok: false, error: 'provider id required' }); return true; }
            const fullProv = orchStore.getProviderWithSecret(pid);
            if (!fullProv) { send(404, { ok: false, error: 'Provider not found: ' + pid }); return true; }
            const models = Array.isArray(fullProv.models) && fullProv.models.length
              ? fullProv.models.map(m => typeof m === 'string' ? m : (m.id || m.model || m.name)).filter(Boolean)
              : (fullProv.defaultModel ? [fullProv.defaultModel] : []);
            if (!models.length) {
              { send(200, { ok: true, providerId: pid, total: 0, passed: 0, failed: 0, results: [], skipped: true }); return true; }
            }
            // 直连 llm-client：不绕道 MCP/router（避免探活失败触发专家自愈），超时由 testProvider 内部 AbortSignal.timeout 真正中止
            const llmMod = await import(pathToFileURL(join(orchDir, 'llm-client.mjs')).href);
            const runOneTest = async (mid) => {
              try {
                const parsed = await llmMod.testProvider(orchStore, pid, mid, { timeoutMs: SPEED_TEST_TIMEOUT_MS });
                const ok = Boolean(parsed && parsed.ok !== false && !parsed.error);
                return { ok, latencyMs: parsed?.latencyMs, error: ok ? '' : (parsed?.error || parsed?.message || parsed?.raw || '连通失败') };
              } catch (e) {
                return { ok: false, latencyMs: 0, error: e?.message || String(e) };
              }
            };
            const results = new Array(models.length);
            let cursor = 0;
            const concurrency = Math.min(4, Math.max(1, models.length));
            await Promise.all(Array.from({ length: concurrency }, async () => {
              while (cursor < models.length) {
                const idx = cursor++;
                const mid = models[idx];
                const t0 = Date.now();
                try {
                  // 依赖 testProvider 内部 AbortSignal.timeout 真正中止底层 fetch，不再外层 Promise.race 假超时
                  const r = await runOneTest(mid);
                  results[idx] = {
                    model: mid,
                    ok: Boolean(r.ok),
                    latencyMs: r.latencyMs || (Date.now() - t0),
                    error: r.ok ? '' : (r.error || '连通失败')
                  };
                } catch (e) {
                  results[idx] = { model: mid, ok: false, latencyMs: Date.now() - t0, error: e?.message || '测试异常' };
                }
              }
            }));
            const passed = results.filter(x => x && x.ok).length;
            try {
              // 逐模型按顺序记账，避免 1 通掩盖多挂拉高健康分
              const tracker = getProviderHealthTracker();
              for (const item of results) {
                if (!item) continue;
                tracker.record(pid, {
                  ok: Boolean(item.ok),
                  latencyMs: Number(item.latencyMs) || 0,
                  errorKind: item.ok ? '' : classifyErrorKind(item.error || ''),
                });
              }
            } catch { /* health tracking best-effort */ }
            { send(200, { ok: passed > 0, providerId: pid, total: results.length, passed, failed: results.length - passed, results }); return true; }
          }
          if (sub === '/routing/profile' && req.method === 'POST') {
            const cfg = orchStore.upsertRoutingProfile(body);
            { send(200, { ok: true, profiles: cfg.routing?.profiles || {} }); return true; }
          }
          if (sub === '/routing/profile/delete' && req.method === 'POST') {
            const cfg = orchStore.deleteRoutingProfile(body.role || body.key);
            { send(200, { ok: true, profiles: cfg.routing?.profiles || {} }); return true; }
          }
          if (sub === '/settings' && req.method === 'POST') {
            const cfg = orchStore.updateRoutingAndSettings(body);
            { send(200, { ok: true, config: cfg }); return true; }
          }
          if (sub === '/main-session-usage/settings' && req.method === 'POST') {
            const raw = body && body.enabled;
            const enabled = !(raw === false || raw === 'false' || raw === 0 || raw === '0');
            const saved = writeMainUsageEnabled(orchStore.dataDir, enabled);
            { send(200, { ok: true, ...saved }); return true; }
          }
          if (sub === '/reinforce' && req.method === 'POST') {
            const legacyMap = {
              off: 'off', smart: 'smart',
              always: 'collab', dual: 'collab', collab: 'collab',
              invincible: 'supreme', 'zero-burn': 'supreme', supreme: 'supreme',
            };
            const raw = String(body?.mode || '').trim().toLowerCase();
            const mode = legacyMap[raw] || (body?.enabled === false ? 'off' : 'smart');
            const cfg = orchStore.updateRoutingAndSettings({
              worker: { perTurnReinforce: mode !== 'off', reinforceMode: mode },
            });
            { send(200, {
              ok: true,
              perTurnReinforce: Boolean(cfg.worker?.perTurnReinforce),
              reinforceMode: legacyMap[cfg.worker?.reinforceMode] || (cfg.worker?.perTurnReinforce === false ? 'off' : 'smart'),
            }); return true; }
          }
          if (sub === '/run/abort' && req.method === 'POST') {
            const runId = String(body.runId || body.id || '').trim();
            if (!runId) { send(400, { ok: false, error: 'runId required' }); return true; }
            if (typeof orchStore.abortRun !== 'function') { send(501, { ok: false, error: 'abortRun not supported by installed store' }); return true; }
            const result = orchStore.abortRun(runId, { reason: body.reason });
            { send(200, { ok: true, ...result }); return true; }
          }
          if (sub === '/run/rollback' && req.method === 'POST') {
            const runId = String(body.runId || body.id || '').trim();
            if (!runId) { send(400, { ok: false, error: 'runId required' }); return true; }
            const snapMod = await import(pathToFileURL(join(orchDir, 'guard-snapshot.mjs')).href);
            const result = snapMod.rollbackRunSnapshot(orchStore.dataDir, runId, { force: Boolean(body.force) });
            if (result && result.ok === false && result.code === 'ROLLBACK_CONFLICT') {
              { send(409, { ok: false, code: result.code, error: result.error, conflicts: result.conflicts, runId }); return true; }
            }
            orchStore.updateRun(runId, { rolledBackAt: result.rolledBackAt });
            { send(200, { ok: true, result }); return true; }
          }
          if (sub === '/routing/auto-assign' && req.method === 'POST') {
            // 一键智能分配：严格限定 providerIds，分配前实测连通，空池熔断
            const providerIds = Array.isArray(body.providerIds) ? body.providerIds.filter(Boolean) : [];
            if (!providerIds.length) {
              { send(400, { ok: false, error: 'providerIds required: 请先选择测试渠道' }); return true; }
            }
            const { probeProviderModels } = await import('../model-probe.mjs');
            const probeRes = await probeProviderModels(orchStore, router, providerIds, {
              timeoutMs: Math.min(30000, Math.max(1000, Number(body.timeoutMs) || 8000)),
              force: Boolean(body.forceProbe),
              spaDir,
            });
            if (!probeRes.usableModels.length) {
              { send(200, { ok: false, error: '可用模型为 0，已中止分配', testedProviders: probeRes.providers, probedCount: probeRes.total, passedCount: 0, failedCount: probeRes.failed, failedModels: probeRes.failedModels }); return true; }
            }
            // 分层角色定义
            const STRONG_ROLES = ['reasoner', 'architect', 'reviewer', 'triager', 'security'];
            const FAST_ROLES = ['fast', 'bulk-scan', 'doc-write'];
            const cfg = orchStore.getPublicConfig();
            const profiles = { ...(cfg?.routing?.profiles || {}) };
            const assignments = {};
            const updatedRoles = [];
            // 不修改原池：对完整 usableModels 按延迟升序排序，各角色独立分层挑选
            const sortedPool = [...probeRes.usableModels].sort((a, b) => (a.latencyMs || Infinity) - (b.latencyMs || Infinity));
            const roleTier = (r) => STRONG_ROLES.includes(r) ? 'strong' : (FAST_ROLES.includes(r) ? 'fast' : 'balanced');
            // 能力档位加权：strong 优先强推理模型，fast 优先轻量快模型，balanced 取中（不加分也不减分）
            const STRONG_HINTS = ['opus', 'o3', 'o1', 'r1', '2.5-pro', 'sonnet', 'gpt-5', 'gpt5', 'pro', 'ultra', 'reason', 'deepseek-v3', 'qwen-max', 'qwq'];
            const FAST_HINTS = ['flash', 'mini', 'haiku', 'lite', 'turbo', '8b', '7b', '4b', '3b', '1.5b', 'small', 'nano', 'air', 'qwen-turbo'];
            const scoreModel = (model, tier) => {
              const m = String(model || '').toLowerCase();
              let s = 0;
              if (tier === 'strong') {
                if (STRONG_HINTS.some(h => m.includes(h))) s += 100;
                if (FAST_HINTS.some(h => m.includes(h))) s -= 50;
              } else if (tier === 'fast') {
                if (FAST_HINTS.some(h => m.includes(h))) s += 100;
                if (STRONG_HINTS.some(h => m.includes(h))) s -= 20; // 强模型给 fast 档略降权但仍可用
              }
              return s;
            };
            // 分层排序：先按档位能力分降序，再按实测延迟升序；每个角色得到独立的排序视图
            const pickForRole = (role) => {
              if (!sortedPool.length) return null;
              const tier = roleTier(role);
              const view = [...sortedPool].sort((a, b) => {
                const ds = scoreModel(b.model, tier) - scoreModel(a.model, tier);
                if (ds !== 0) return ds;
                return (a.latencyMs || Infinity) - (b.latencyMs || Infinity);
              });
              const primary = view[0];
              // 容灾：优先跨渠道前 2 名，不足补同渠道次优（全程只读 view，不 shift）
              const fallbacks = [];
              for (const cand of view) {
                if (fallbacks.length >= 2) break;
                if (cand === primary) continue;
                if (cand.providerId !== primary.providerId && !fallbacks.includes(cand)) fallbacks.push(cand);
              }
              if (fallbacks.length < 2) {
                for (const cand of view) {
                  if (fallbacks.length >= 2) break;
                  if (cand !== primary && !fallbacks.includes(cand)) fallbacks.push(cand);
                }
              }
              return { primary, fallbacks, tier };
            };
            const allRoles = [...new Set([...STRONG_ROLES, ...FAST_ROLES, ...Object.keys(profiles)])];
            for (const role of allRoles) {
              const picked = pickForRole(role);
              if (!picked) continue;
              const { primary, fallbacks } = picked;
              profiles[role] = {
                ...(profiles[role] || {}),
                primary: `${primary.providerId}:${primary.model}`,
                provider: primary.providerId,
                model: primary.model,
                fallbacks: fallbacks.map(f => `${f.providerId}:${f.model}`),
              };
              assignments[role] = { primary: `${primary.providerId}/${primary.model}`, fallbacks: fallbacks.map(f => `${f.providerId}/${f.model}`) };
              updatedRoles.push(role);
            }
            if (updatedRoles.length) {
              orchStore.updateRoutingAndSettings({ routing: { profiles } });
            }
            { send(200, { ok: true, testedProviders: probeRes.providers, probedCount: probeRes.total, passedCount: probeRes.passed, failedCount: probeRes.failed, updatedRoles, assignments, failedModels: probeRes.failedModels }); return true; }
          }
          if (sub === '/routing' && req.method === 'POST') {
            const payload = {
              ...(body.routing && typeof body.routing === 'object' ? { routing: body.routing } : {}),
              ...(body.circuitBreaker && typeof body.circuitBreaker === 'object' ? { circuitBreaker: body.circuitBreaker } : {}),
              ...(body.worker && typeof body.worker === 'object' ? { worker: body.worker } : {}),
            };
            const cfg = orchStore.updateRoutingAndSettings(payload);
            { send(200, { ok: true, config: cfg }); return true; }
          }
          if (sub === '/provider/pricing' && req.method === 'POST') {
            const pid = body.id || body.providerId;
            if (!pid) { send(400, { ok: false, error: 'id required' }); return true; }
            if (typeof orchStore.updateProviderPricing !== 'function') { send(501, { ok: false, error: 'updateProviderPricing not supported by installed store' }); return true; }
            const provider = orchStore.updateProviderPricing(pid, body.pricing || body);
            { send(200, { ok: true, provider }); return true; }
          }
          if (sub === '/run' && req.method === 'GET') {
            const qUrl = new URL(url, 'http://127.0.0.1');
            const id = qUrl.searchParams.get('id') || '';
            if (!id) { send(400, { ok: false, error: 'id required' }); return true; }
            const run = orchStore.getRun(id) || (typeof orchStore.getProgressRunDetail === 'function' ? orchStore.getProgressRunDetail(id) : null);
            if (!run) { send(404, { ok: false, error: 'Run not found' }); return true; }
            { send(200, { ok: true, run }); return true; }
          }
          if (sub === '/breaker/reset' && req.method === 'POST') {
            if (body.all === true) {
              for (const pid of Object.keys(orchStore.getBreakerStates() || {})) orchStore.resetCircuit(pid);
            } else {
              const pid = String(body.id || body.providerId || '').trim();
              if (!pid) { send(400, { ok: false, error: 'provider id or all:true required' }); return true; }
              orchStore.resetCircuit(pid);
            }
            { send(200, { ok: true, breakers: orchStore.getBreakerStates() }); return true; }
          }
          if (sub === '/playground' && req.method === 'POST') {
            const llmMod = await import(pathToFileURL(join(orchDir, 'llm-client.mjs')).href);
            let effortMod = null;
            try { effortMod = await import(pathToFileURL(join(orchDir, 'reasoning-effort.mjs')).href); } catch {}
            let targetProv = String(body.provider || body.providerId || '').trim();
            let targetModel = String(body.model || '').trim();
            let profileEffort = '';
            if (body.profile) {
              const cfg = orchStore.getPublicConfig();
              const prof = cfg?.routing?.profiles?.[String(body.profile).trim()];
              if (prof) {
                // OrchestratorStore 只持久化 primary: "provider:model"，优先 parseSpec，再兼容旧字段
                const prim = parseSpec(prof.primary);
                const pProv = (prim && prim.providerId) || (prof.provider && prof.provider !== 'auto' ? prof.provider : '');
                const pModel = (prim && prim.model) || (prof.model && prof.model !== 'default' ? prof.model : '');
                if (!targetProv && pProv && pProv !== 'auto') targetProv = pProv;
                if (!targetModel && pModel && pModel !== 'default') targetModel = pModel;
                profileEffort = prof.reasoningEffort || '';
              }
            }
            const promptText = String(body.prompt ?? body.userPrompt ?? '').trim();
            if (!promptText) { send(400, { ok: false, error: 'prompt required' }); return true; }
            const fullProv = orchStore.getProviderWithSecret(targetProv || (orchStore.getPublicConfig()?.providers || []).find(p => p && p.enabled !== false)?.id || '');
            if (!fullProv) { send(404, { ok: false, error: 'Provider not found' }); return true; }
            const resolvedModel = String(targetModel || fullProv.defaultModel || '').trim();
            if (!resolvedModel) { send(400, { ok: false, error: 'model required' }); return true; }
            const temperature = Number(body.temperature ?? 0.3);
            const maxTokens = Number(body.maxTokens ?? 1500);
            if (!Number.isFinite(temperature) || temperature < 0) { send(400, { ok: false, error: 'temperature must be a non-negative number' }); return true; }
            if (!Number.isFinite(maxTokens) || maxTokens <= 0) { send(400, { ok: false, error: 'maxTokens must be a positive number' }); return true; }
            const effectiveEffort = effortMod
              ? effortMod.resolveEffectiveReasoningEffort({ overrideEffort: body.reasoningEffort, profileEffort, provider: fullProv, model: resolvedModel })
              : (body.reasoningEffort || profileEffort || fullProv.defaultReasoningEffort || '');
            const t0 = Date.now();
            const messages = [];
            if (body.system) messages.push({ role: 'system', content: String(body.system) });
            messages.push({ role: 'user', content: promptText });
            let res;
            try {
              res = await llmMod.callSingleProvider({
                provider: fullProv,
                model: resolvedModel,
                messages,
                temperature,
                maxTokens,
                reasoningEffort: effectiveEffort,
              });
              try {
                const ok = Boolean(res && res.ok !== false && !res.error);
                getProviderHealthTracker().record(fullProv.id, {
                  ok,
                  latencyMs: Date.now() - t0,
                  errorKind: ok ? '' : classifyErrorKind(res?.error || '')
                });
              } catch { /* health tracking best-effort */ }
            } catch (e) {
              try { getProviderHealthTracker().record(fullProv.id, { ok: false, latencyMs: Date.now() - t0, errorKind: classifyErrorKind(e?.message) }); } catch {}
              throw e;
            }
            const durationMs = Date.now() - t0;
            const resOk = Boolean(res && res.ok !== false && !res.error);
            if (resOk && res?.usage) {
              recordExternalUsage(orchStore, {
                source: 'playground',
                role: 'playground',
                providerId: fullProv.id,
                providerName: fullProv.name || '',
                model: resolvedModel,
                usage: res.usage,
                durationMs,
                summary: promptText.slice(0, 120) || 'playground',
                cwd: 'playground',
                status: 'completed',
              });
            }
            { send(200, {
              ...(res && typeof res === 'object' ? res : {}),
              ok: resOk,
              durationMs,
              effectiveReasoningEffort: res?.reasoningEffort || effectiveEffort || '',
            }); return true; }
          }
          if (sub === '/runs/clear' && req.method === 'POST') {
            orchStore.archiveAllRuns();
            { send(200, { ok: true }); return true; }
          }
          if (sub === '/runs/archive' && req.method === 'POST') {
            if (!Array.isArray(body.ids)) { send(400, { ok: false, error: 'ids must be an array' }); return true; }
            orchStore.archiveRuns(body.ids);
            { send(200, { ok: true }); return true; }
          }
          if (sub === '/runs/unarchive' && req.method === 'POST') {
            if (!Array.isArray(body.ids)) { send(400, { ok: false, error: 'ids must be an array' }); return true; }
            orchStore.unarchiveRuns(body.ids);
            { send(200, { ok: true }); return true; }
          }
          if (sub === '/runs/delete' && req.method === 'POST') {
            if (!Array.isArray(body.ids)) { send(400, { ok: false, error: 'ids must be an array' }); return true; }
            orchStore.deleteRuns(body.ids);
            { send(200, { ok: true }); return true; }
          }
          if (sub === '/runs/clear-archived' && req.method === 'POST') {
            orchStore.clearArchivedRuns();
            { send(200, { ok: true }); return true; }
          }
          { send(404, { ok: false, error: `unknown orch endpoint: ${sub}` }); return true; }
        } catch (e) {
          const code = Number(e?.statusCode) || 500;
          { send(code, { ok: false, error: code === 500 ? `orch store error: ${e.message}` : (e?.message || 'bad request') }); return true; }
        }
      }
    return true;
  };
}
