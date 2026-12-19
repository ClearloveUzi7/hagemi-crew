"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.beginDiagnosticRequest = beginDiagnosticRequest;
exports.getDiagnostics = getDiagnostics;
exports.getRecentModelNames = getRecentModelNames;
exports.clearDiagnostics = clearDiagnostics;
/** Process-local, bounded diagnostics. No prompts, response text, URLs or credentials are retained. */
const node_crypto_1 = require("node:crypto");
const node_fs = require("node:fs");
const node_path = require("node:path");
const node_os = require("node:os");
const MAX_REQUESTS = 200;
const requests = [];
const MAIN_USAGE_LOG_FILE = 'main-session-usage.jsonl';
const MAIN_USAGE_FLAG_FILE = 'main-session-usage.json';
const MAIN_USAGE_MAX_BYTES = 16 * 1024 * 1024;
let mainUsageFlagCache = { path: '', mtimeMs: -1, size: -1, enabled: true };
function mainUsageDataDir() {
    const custom = process.env.EXTERNAL_ORCHESTRATOR_DATA_DIR;
    if (custom && String(custom).trim())
        return String(custom).trim();
    return node_path.join(process.env.USERPROFILE || process.env.HOME || node_os.homedir(), '.gemini', 'external-orchestrator');
}
function isMainSessionUsageEnabled() {
    try {
        const flagPath = node_path.join(mainUsageDataDir(), MAIN_USAGE_FLAG_FILE);
        const st = node_fs.statSync(flagPath);
        if (mainUsageFlagCache.path === flagPath && mainUsageFlagCache.mtimeMs === st.mtimeMs && mainUsageFlagCache.size === st.size)
            return mainUsageFlagCache.enabled;
        let enabled = true;
        try {
            const parsed = JSON.parse(String(node_fs.readFileSync(flagPath, 'utf8')).replace(/^\uFEFF/, ''));
            if (parsed && typeof parsed === 'object' && typeof parsed.enabled === 'boolean')
                enabled = parsed.enabled;
        }
        catch { /* keep default enabled */ }
        mainUsageFlagCache = { path: flagPath, mtimeMs: st.mtimeMs, size: st.size, enabled };
        return enabled;
    }
    catch {
        mainUsageFlagCache = { path: '', mtimeMs: -1, size: -1, enabled: true };
        return true;
    }
}
/** Persist main-session external-model usage (never Gemini built-in traffic: only customRequest reaches diagnostics). */
function persistMainSessionUsage(record) {
    try {
        if (!record || (record.kind || 'request') !== 'request')
            return;
        if (!isMainSessionUsageEnabled())
            return;
        const model = String(record.model || '').trim();
        const provider = String(record.provider || '').trim();
        if (!model && !provider)
            return;
        const dir = mainUsageDataDir();
        node_fs.mkdirSync(dir, { recursive: true });
        const logPath = node_path.join(dir, MAIN_USAGE_LOG_FILE);
        try {
            const st = node_fs.statSync(logPath);
            if (st.size > MAIN_USAGE_MAX_BYTES) {
                // 跨进程安全轮转：rename 到唯一时间戳名，失败（被占用/已被他进程轮转）则继续追加
                const rotated = `${logPath}.${Date.now()}`;
                let renamed = false;
                try { node_fs.renameSync(logPath, rotated); renamed = true; } catch { /* keep appending */ }
                if (renamed) {
                    try {
                        const prefix = node_path.basename(logPath) + '.';
                        for (const name of node_fs.readdirSync(dir)) {
                            if (!name.startsWith(prefix)) continue;
                            const full = node_path.join(dir, name);
                            if (full !== rotated) { try { node_fs.unlinkSync(full); } catch { /* ignore */ } }
                        }
                    }
                    catch { /* ignore */ }
                }
            }
        }
        catch { /* log not created yet */ }
        const promptTokens = Number.isFinite(record.inputTokens) && record.inputTokens > 0 ? Math.floor(record.inputTokens) : 0;
        const completionTokens = Number.isFinite(record.outputTokens) && record.outputTokens > 0 ? Math.floor(record.outputTokens) : 0;
        const cachedRaw = Number.isFinite(record.cachedTokens) && record.cachedTokens > 0 ? Math.floor(record.cachedTokens) : 0;
        const cachedTokens = Math.min(cachedRaw, promptTokens);
        const entry = {
            ts: Number(record.timestamp) || Date.now(),
            model,
            provider,
            stream: record.stream !== false,
            outcome: record.outcome || 'unknown',
            ...(typeof record.status === 'number' ? { status: record.status } : {}),
            latencyMs: Math.max(0, Number(record.latencyMs) || 0),
            promptTokens,
            completionTokens,
            cachedTokens,
            totalTokens: promptTokens + completionTokens,
        };
        try {
            node_fs.appendFileSync(logPath, JSON.stringify(entry) + '\n', 'utf8');
        }
        catch { /* usage statistics must never break model requests */ }
    }
    catch { /* usage statistics must never break model requests */ }
}
let epoch = 0;
let active = 0;
let startedAt = Date.now();
const label = (value) => String(value)
    .replace(/[\x00-\x1f\x7f]/g, '')
    .slice(0, 160);
const count = (value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
const object = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
function beginDiagnosticRequest(input) {
    const timestamp = Date.now();
    const requestEpoch = epoch;
    const usage = {};
    let finished = false;
    active += 1;
    const update = (key, value) => {
        const measured = count(value);
        if (measured !== undefined)
            usage[key] = Math.max(usage[key] ?? 0, measured);
    };
    return {
        /** Usage belongs to the final attempted provider/model, not a sum of retry billing. */
        resetUsage() {
            if (finished)
                return;
            delete usage.inputTokens;
            delete usage.outputTokens;
            delete usage.cachedTokens;
        },
        observe(value, format) {
            if (finished || !value || typeof value !== 'object')
                return;
            const raw = object(value);
            const data = raw.response && typeof raw.response === 'object' ? object(raw.response) : raw;
            if (format === 'openai') {
                const u = object(data.usage);
                update('inputTokens', u.prompt_tokens);
                update('outputTokens', u.completion_tokens);
                update('cachedTokens', object(u.prompt_tokens_details).cached_tokens);
            }
            else if (format === 'anthropic') {
                const u = object(data.usage || object(data.message).usage);
                const uncached = count(u.input_tokens);
                if (uncached !== undefined)
                    update('inputTokens', uncached + (count(u.cache_read_input_tokens) ?? 0) + (count(u.cache_creation_input_tokens) ?? 0));
                update('outputTokens', u.output_tokens);
                update('cachedTokens', u.cache_read_input_tokens);
            }
            else {
                const u = object(data.usageMetadata);
                update('inputTokens', u.promptTokenCount);
                update('outputTokens', u.candidatesTokenCount);
                update('cachedTokens', u.cachedContentTokenCount);
            }
        },
        finish(result) {
            if (finished)
                return;
            finished = true;
            active = Math.max(0, active - 1);
            if (requestEpoch !== epoch)
                return;
            const status = count(result.status);
            const record = {
                id: (0, node_crypto_1.randomUUID)(),
                timestamp,
                model: label(result.model ?? input.model),
                provider: label(result.provider ?? input.provider),
                stream: input.stream,
                kind: input.kind || 'request',
                outcome: result.outcome,
                ...(status !== undefined && status >= 100 && status <= 599 ? { status } : {}),
                latencyMs: Math.max(0, Date.now() - timestamp),
                ...usage,
            };
            requests.unshift(record);
            requests.length = Math.min(requests.length, MAX_REQUESTS);
            persistMainSessionUsage(record);
        },
    };
}
function getDiagnostics() {
    const recentModels = getRecentModelNames();
    const total = (key) => requests.reduce((sum, r) => sum + (r[key] ?? 0), 0);
    return {
        success: true,
        startedAt,
        active,
        capacity: MAX_REQUESTS,
        summary: {
            requests: requests.length,
            succeeded: requests.filter((r) => r.outcome === 'succeeded').length,
            failed: requests.filter((r) => r.outcome === 'failed').length,
            cancelled: requests.filter((r) => r.outcome === 'cancelled').length,
            measuredRequests: requests.filter((r) => r.inputTokens !== undefined || r.outputTokens !== undefined).length,
            measuredInputRequests: requests.filter((r) => r.inputTokens !== undefined).length,
            measuredOutputRequests: requests.filter((r) => r.outputTokens !== undefined).length,
            measuredCachedRequests: requests.filter((r) => r.cachedTokens !== undefined).length,
            inputTokens: total('inputTokens'),
            outputTokens: total('outputTokens'),
            cachedTokens: total('cachedTokens'),
        },
        recentModels,
        requests: requests.map((r) => ({ ...r })),
    };
}
function getRecentModelNames() {
    return [
        ...new Set(requests.filter((r) => r.outcome === 'succeeded' && r.kind === 'request').map((r) => r.model)),
    ].slice(0, 5);
}
function clearDiagnostics() {
    epoch += 1;
    requests.length = 0;
    startedAt = Date.now();
    return { success: true };
}
//# sourceMappingURL=diagnostics.js.map