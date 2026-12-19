// core/provider-health.mjs · 渠道级滑动窗口健康分（0–100）与三级自动灰度降权引擎
// 零第三方依赖：仅 Node 内置模块。供 /api/orch/health 路由、model-probe 与前端 Sparkline 使用。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const WINDOW_SIZE = 20;
export const COOLDOWN_MS = 90_000;

export function defaultProviderHealthPath() {
  const dir = process.env.EXTERNAL_ORCHESTRATOR_DATA_DIR
    || path.join(os.homedir(), '.gemini', 'external-orchestrator');
  return path.join(dir, 'provider-health.json');
}

export function classifyErrorKind(error) {
  const s = String(error || '').toLowerCase();
  if (!s) return '';
  if (/429|rate[\s_-]?limit|too many requests|quota|限流|频繁/.test(s)) return 'rate_limit';
  if (/timeout|timed out|etimedout|abort|超时/.test(s)) return 'timeout';
  if (/\b401\b|\b403\b|unauthorized|forbidden|invalid api key|api key|鉴权|未授权/.test(s)) return 'auth';
  if (/\b5\d\d\b|bad gateway|service unavailable|overloaded|server error/.test(s)) return 'server';
  if (/econn|fetch failed|network|socket|enotfound|eai_again|dns/.test(s)) return 'network';
  return 'error';
}

function normalizeSamples(list) {
  const out = [];
  for (const s of (Array.isArray(list) ? list : [])) {
    if (!s || typeof s !== 'object') continue;
    const ts = Number(s.ts);
    const lat = Number(s.latencyMs);
    out.push({
      ts: Number.isFinite(ts) && ts > 0 ? ts : Date.now(),
      ok: Boolean(s.ok),
      latencyMs: Math.max(0, Math.round(Number.isFinite(lat) ? lat : 0)),
      errorKind: String(s.errorKind || ''),
    });
  }
  return out;
}

function normalizeEntry(v) {
  if (!v || typeof v !== 'object') return null;
  const samples = normalizeSamples(v.samples).slice(-WINDOW_SIZE);
  const rawStreak = Math.max(0, Math.floor(Number(v.consecutiveFails) || 0));
  const rawQ = Math.max(0, Number(v.quarantinedUntil) || 0);
  if (!samples.length) {
    return { samples: [], consecutiveFails: rawStreak, quarantinedUntil: rawQ };
  }
  let streak = 0;
  for (let i = samples.length - 1; i >= 0; i--) {
    if (samples[i].ok) break;
    streak++;
  }
  const lastTs = samples[samples.length - 1].ts || 0;
  return {
    samples,
    consecutiveFails: streak,
    quarantinedUntil: streak >= 3 ? Math.max(rawQ, lastTs + COOLDOWN_MS) : 0,
  };
}

function mergeEntries(a, b) {
  const na = a ? normalizeEntry(a) : null;
  const nb = b ? normalizeEntry(b) : null;
  if (!na) return nb;
  if (!nb) return na;
  const byKey = new Map();
  for (const s of [...na.samples, ...nb.samples]) {
    byKey.set(`${s.ts}|${s.ok ? 1 : 0}|${s.latencyMs}|${s.errorKind}`, s);
  }
  const samples = [...byKey.values()].sort((x, y) => x.ts - y.ts).slice(-WINDOW_SIZE);
  if (!samples.length) {
    return {
      samples: [],
      consecutiveFails: Math.max(na.consecutiveFails, nb.consecutiveFails),
      quarantinedUntil: Math.max(na.quarantinedUntil, nb.quarantinedUntil),
    };
  }
  let streak = 0;
  for (let i = samples.length - 1; i >= 0; i--) {
    if (samples[i].ok) break;
    streak++;
  }
  const lastTs = samples[samples.length - 1].ts || 0;
  return {
    samples,
    consecutiveFails: streak,
    quarantinedUntil: streak >= 3 ? Math.max(na.quarantinedUntil, nb.quarantinedUntil, lastTs + COOLDOWN_MS) : 0,
  };
}

/**
 * 渠道级滑动窗口健康分（0–100）与三级自动灰度降权引擎
 * - healthy     (score >= 75): 权重 1.0，全量路由
 * - degraded    (45 <= s < 75，或冷却到期的半开探活期): 权重 0.25，灰度降权（仅放 25% 探活流量）
 * - quarantined (连败≥3 且处于 90s 冷却期内): 权重 0，冷却到期后自动降为 degraded 半开探活，成功一次解除
 */
export class ProviderHealthTracker {
  constructor(persistPath = '') {
    this.persistPath = persistPath || '';
    this.map = new Map();
    this._load();
  }

  _readDiskEntries() {
    if (!this.persistPath || !fs.existsSync(this.persistPath)) return {};
    try {
      const raw = JSON.parse(fs.readFileSync(this.persistPath, 'utf8'));
      const entries = raw && typeof raw === 'object' && raw.providers && typeof raw.providers === 'object'
        ? raw.providers
        : raw;
      const out = {};
      for (const [k, v] of Object.entries(entries || {})) {
        if (v && typeof v === 'object' && Array.isArray(v.samples)) {
          out[k] = normalizeEntry(v);
        }
      }
      return out;
    } catch {
      return {};
    }
  }

  _load() {
    for (const [k, v] of Object.entries(this._readDiskEntries())) this.map.set(k, v);
  }

  _save({ clear = false, removed = [] } = {}) {
    if (!this.persistPath) return;
    const tmp = `${this.persistPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    try {
      fs.mkdirSync(path.dirname(this.persistPath), { recursive: true });
      let merged = {};
      if (!clear) {
        // 写前先合并磁盘最新状态，避免多进程/多实例并发写互相覆盖（lost update）
        merged = this._readDiskEntries();
        for (const rid of removed) delete merged[rid];
        for (const [id, entry] of this.map.entries()) {
          merged[id] = merged[id] ? mergeEntries(merged[id], entry) : normalizeEntry(entry);
        }
      }
      fs.writeFileSync(tmp, JSON.stringify(merged, null, 2), 'utf8');
      fs.renameSync(tmp, this.persistPath);
    } catch {
      try { fs.unlinkSync(tmp); } catch { /* ignore cleanup failure */ }
    }
  }

  record(providerId, { ok, latencyMs = 0, errorKind = '' } = {}) {
    const id = String(providerId || '').trim();
    if (!id) return null;
    const entry = this.map.get(id) || { samples: [], consecutiveFails: 0, quarantinedUntil: 0 };
    const sample = {
      ts: Date.now(),
      ok: Boolean(ok),
      latencyMs: Math.max(0, Math.round(Number(latencyMs) || 0)),
      errorKind: String(errorKind || ''),
    };
    entry.samples.push(sample);
    if (entry.samples.length > WINDOW_SIZE) entry.samples = entry.samples.slice(-WINDOW_SIZE);

    if (sample.ok) {
      entry.consecutiveFails = 0;
      entry.quarantinedUntil = 0;
    } else {
      entry.consecutiveFails += 1;
      if (entry.consecutiveFails >= 3) {
        entry.quarantinedUntil = Date.now() + COOLDOWN_MS;
      }
    }
    this.map.set(id, entry);
    this._save();
    return this.getStatus(id);
  }

  getStatus(providerId) {
    const id = String(providerId || '').trim();
    const healthyDefault = {
      providerId: id,
      score: 100,
      state: 'healthy',
      weight: 1,
      successRate: 100,
      avgLatencyMs: 0,
      consecutiveFails: 0,
      latencies: [],
      lastErrorKind: '',
      quarantinedUntil: 0,
      updatedAt: 0,
    };
    const entry = this.map.get(id);
    if (!entry) return healthyDefault;
    if (!entry.samples.length) {
      const streak = Math.max(0, Number(entry.consecutiveFails) || 0);
      const qUntil = Math.max(0, Number(entry.quarantinedUntil) || 0);
      if (!streak && !qUntil) return healthyDefault;
      const inCooldown = qUntil > Date.now();
      return {
        providerId: id,
        score: 0,
        state: inCooldown ? 'quarantined' : 'degraded',
        weight: inCooldown ? 0 : 0.25,
        successRate: 0,
        avgLatencyMs: 0,
        consecutiveFails: streak,
        latencies: [],
        lastErrorKind: '',
        quarantinedUntil: qUntil,
        updatedAt: 0,
      };
    }
    const samples = entry.samples;
    const okSamples = samples.filter((s) => s.ok);
    const successRate = okSamples.length / samples.length;
    const okLatencies = okSamples.filter((s) => s.latencyMs > 0).map((s) => s.latencyMs);
    const avgLatencyMs = okLatencies.length
      ? Math.round(okLatencies.reduce((a, b) => a + b, 0) / okLatencies.length)
      : 0;

    // 评分公式：成功率 55 分 + 延迟健康 30 分 + 连续失败扣分 15 分；无成功样本时延迟不得分
    const srScore = successRate * 55;
    const latScore = okLatencies.length
      ? (avgLatencyMs <= 1500 ? 30 : Math.max(0, 30 - ((avgLatencyMs - 1500) / 8500) * 30))
      : 0;
    const streakScore = Math.max(0, 15 - entry.consecutiveFails * 6);
    const score = Math.round(Math.max(0, Math.min(100, srScore + latScore + streakScore)));

    const now = Date.now();
    const inCooldown = entry.quarantinedUntil > now;
    const cooldownExpired = entry.quarantinedUntil > 0 && !inCooldown;
    let state = 'healthy';
    let weight = 1.0;
    if (inCooldown) {
      state = 'quarantined';
      weight = 0;
    } else if ((cooldownExpired && entry.consecutiveFails >= 3) || score < 75) {
      // 冷却到期或低分：降为 25% 灰度探活（半开），只有成功样本才能清零连败并解除
      state = 'degraded';
      weight = 0.25;
    }
    const lastFail = [...samples].reverse().find((s) => !s.ok);
    return {
      providerId: id,
      score,
      state,
      weight,
      successRate: Number((successRate * 100).toFixed(1)),
      avgLatencyMs,
      consecutiveFails: entry.consecutiveFails,
      latencies: samples.slice(-14).map((s) => (s.ok ? s.latencyMs : -1)),
      lastErrorKind: lastFail?.errorKind || '',
      quarantinedUntil: entry.quarantinedUntil || 0,
      updatedAt: samples[samples.length - 1]?.ts || 0,
    };
  }

  getAll() {
    const out = {};
    for (const id of this.map.keys()) out[id] = this.getStatus(id);
    return out;
  }

  reset(providerId = '') {
    const id = String(providerId || '').trim();
    if (id) {
      this.map.delete(id);
      this._save({ removed: [id] });
    } else {
      this.map.clear();
      this._save({ clear: true });
    }
  }

  /**
   * 按健康分权重从候选渠道中灰度择优（支持自动降权）。
   * @experimental 预留给后续执行层路由（external-orchestrator）共用；当前 model-probe 采用分层排序 + 25% 灰度探活，未调用此方法。
   */
  pickCandidate(candidates = [], rand = Math.random()) {
    if (!Array.isArray(candidates) || !candidates.length) return null;
    const idOf = (c) => (typeof c === 'string' ? c : (c?.providerId || c?.id || c?.provider || ''));
    const scored = candidates.map((c) => ({ c, st: this.getStatus(idOf(c)) }));
    const eligible = scored.filter((x) => x.st.weight > 0);
    const allQuarantined = eligible.length === 0;
    const pool = allQuarantined ? scored : eligible; // 全隔离时兜底按健康分加权
    const weightOf = (x) => allQuarantined
      ? Math.max(0.05, (Number(x.st.score) || 0) / 100)
      : Math.max(0.05, x.st.weight * (x.st.score / 100));
    const totalW = pool.reduce((sum, x) => sum + weightOf(x), 0);
    if (!(totalW > 0)) return pool[0].c;
    let r = Math.max(0, Math.min(0.999999, Number(rand) || 0)) * totalW;
    for (const item of pool) {
      r -= weightOf(item);
      if (r <= 0) return item.c;
    }
    return pool[0].c;
  }
}

const sharedTrackers = new Map();

export function getProviderHealthTracker(persistPath = '') {
  const p = persistPath || process.env.STITUO_PROVIDER_HEALTH_PATH || defaultProviderHealthPath();
  if (!sharedTrackers.has(p)) sharedTrackers.set(p, new ProviderHealthTracker(p));
  return sharedTrackers.get(p);
}

export function resetSharedHealthTrackers() {
  sharedTrackers.clear();
}

export default {
  ProviderHealthTracker,
  getProviderHealthTracker,
  resetSharedHealthTrackers,
  defaultProviderHealthPath,
  classifyErrorKind,
  WINDOW_SIZE,
  COOLDOWN_MS,
};
