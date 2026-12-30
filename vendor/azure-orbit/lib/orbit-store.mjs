import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

const NATIVE_MODEL_CAPACITY = 651;
function hashModelName(value) {
  let result = 5381;
  for (let i = 0; i < value.length; i++) result = ((result << 5) + result + value.charCodeAt(i)) | 0;
  return Math.abs(result);
}
function legacyModelSlotIndex(model) {
  const key = String(model.displayName || model.name || "custom-model").toLowerCase();
  return 400 + (hashModelName(key) % 200);
}

export const ORBIT_PRESETS = [
  {
    preset: "deepseek",
    name: "DeepSeek",
    tag: "官方",
    protocol: "openai",
    baseUrl: "https://api.deepseek.com/v1",
    models: ["deepseek-chat", "deepseek-reasoner"]
  },
  {
    preset: "local-gateway",
    name: "本地聚合网关",
    tag: "本地聚合",
    protocol: "openai",
    baseUrl: "http://127.0.0.1:18899/v1",
    models: []
  },
  {
    preset: "openai-compat",
    name: "OpenAI 兼容渠道",
    tag: "自定义",
    protocol: "openai",
    baseUrl: "https://api.openai.com/v1",
    models: []
  },
  {
    preset: "kimi",
    name: "Kimi / Moonshot",
    tag: "自定义",
    protocol: "openai",
    baseUrl: "https://api.moonshot.cn/v1",
    models: ["moonshot-v1-8k", "moonshot-v1-32k"]
  },
  {
    preset: "openrouter",
    name: "OpenRouter",
    tag: "自定义",
    protocol: "openai",
    baseUrl: "https://openrouter.ai/api/v1",
    models: []
  },
  {
    preset: "anthropic",
    name: "Anthropic 兼容",
    tag: "自定义",
    protocol: "anthropic",
    baseUrl: "https://api.anthropic.com",
    models: ["claude-sonnet-4-20250514"]
  },
  {
    preset: "ollama",
    name: "Ollama 本地",
    tag: "本地",
    protocol: "openai",
    baseUrl: "http://127.0.0.1:11434/v1",
    models: []
  }
];

const STABILITY_TIERS = ["high", "standard", "experimental"];
const COMPLIANCE_TAGS = ["high", "balanced", "strict"];

function normalizeStabilityTier(value, fallback = "standard") {
  const s = String(value || "").trim().toLowerCase();
  if (STABILITY_TIERS.includes(s)) return s;
  return STABILITY_TIERS.includes(fallback) ? fallback : "standard";
}

function normalizeComplianceTag(value, fallback = "balanced") {
  const s = String(value || "").trim().toLowerCase();
  if (COMPLIANCE_TAGS.includes(s)) return s;
  return COMPLIANCE_TAGS.includes(fallback) ? fallback : "balanced";
}

function parseHeadersObject(raw, fallback = {}) {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return {};
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("headers 必须是 JSON 对象");
    }
    return parsed;
  }
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw;
  }
  return fallback;
}

const SAFE_PROVIDER_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

function assertHttpUrl(url, label = "Base URL") {
  const s = String(url || "").trim();
  if (!s) throw new Error(`${label} 不能为空`);
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new Error(`无效的 ${label}：${s}`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error(`${label} 仅支持 http:// 或 https:// 协议`);
  }
  return s;
}

const DEMO_MODEL_NAMES = new Set([
  "models/gpt-4o",
  "models/claude-3-5-sonnet",
  "models/llama3"
]);

export const DEFAULT_CONTEXT_WINDOW = 1048576; // 1M
export const DEFAULT_MAX_OUTPUT_TOKENS = 131072; // 128K
export const VALID_NATIVE_EFFORTS = ["low", "medium", "high", "xhigh"];
export const DEFAULT_THINKING_EFFORTS = ["low", "medium", "high"];
export const EFFORT_DISPLAY_SUFFIX = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "XHigh"
};
const EFFORT_LABEL_REGEX = /^(.*?)\s*\((low|medium|high|xhigh)(?:\s+thinking)?\)\s*$/i;
const EFFORT_NAME_REGEX = /^(.*?)--(low|medium|high|xhigh)$/i;

export function stripEffortFromName(name) {
  const s = String(name || "").trim();
  const m = EFFORT_NAME_REGEX.exec(s);
  return m ? m[1] : s;
}

export function stripEffortFromDisplay(displayName) {
  const s = String(displayName || "").trim();
  const m = EFFORT_LABEL_REGEX.exec(s);
  return m ? m[1].trim() : s;
}

export function extractModelMetaFromApiItem(item) {
  if (!item || typeof item !== "object") return null;
  const id = String(item.id || item.name || "").trim();
  if (!id) return null;

  const rawCtx = Number(
    item.context_window ??
    item.contextWindow ??
    item.context_length ??
    item.inputTokenLimit ??
    item.max_input_tokens ??
    0
  );
  const rawOut = Number(
    item.max_output_tokens ??
    item.maxOutputTokens ??
    item.max_completion_tokens ??
    item.max_tokens ??
    item.outputTokenLimit ??
    item.output_tokens ??
    0
  );

  let supportsThinking;
  if (item.reasoning !== undefined) supportsThinking = Boolean(item.reasoning);
  else if (item.thinking !== undefined) supportsThinking = Boolean(item.thinking);
  else if (item.supports_reasoning !== undefined) supportsThinking = Boolean(item.supports_reasoning);

  let reasoningEfforts = null;
  if (item.reasoning && typeof item.reasoning === "object") {
    const rawList = Array.isArray(item.reasoning.openai_efforts)
      ? item.reasoning.openai_efforts
      : Array.isArray(item.reasoning.efforts)
        ? item.reasoning.efforts.map((e) => (typeof e === "string" ? e : (e?.canonical || e?.id || "")))
        : [];
    const filtered = Array.from(new Set(
      rawList
        .map((e) => String(e || "").toLowerCase().trim())
        .filter((e) => VALID_NATIVE_EFFORTS.includes(e))
    ));
    if (filtered.length >= 2) {
      reasoningEfforts = filtered;
    }
  }

  let supportsVision;
  if (Array.isArray(item.input)) {
    supportsVision = item.input.includes("image") || Boolean(item.vision);
  } else if (item.vision !== undefined) {
    supportsVision = Boolean(item.vision);
  } else if (item.supports_vision !== undefined) {
    supportsVision = Boolean(item.supports_vision);
  }

  const meta = {};
  if (Number.isFinite(rawCtx) && rawCtx >= 4096) meta.contextWindow = Math.round(rawCtx);
  if (Number.isFinite(rawOut) && rawOut >= 512) meta.maxOutputTokens = Math.round(rawOut);
  if (supportsThinking !== undefined) meta.supportsThinking = supportsThinking;
  if (reasoningEfforts) meta.reasoningEfforts = reasoningEfforts;
  if (supportsVision !== undefined) meta.supportsVision = supportsVision;
  return meta;
}

export function resolveModelDefaults(externalModelName, providerMeta = null) {
  const ext = String(externalModelName || "").toLowerCase();
  const contextWindow =
    (providerMeta?.contextWindow && providerMeta.contextWindow >= 4096)
      ? providerMeta.contextWindow
      : DEFAULT_CONTEXT_WINDOW;

  let fallbackOut = DEFAULT_MAX_OUTPUT_TOKENS;
  if (/deepseek-v4/i.test(ext)) {
    fallbackOut = 65536; // 64K for deepseek-v4 series when upstream omits max_output_tokens
  }
  let maxOutputTokens =
    (providerMeta?.maxOutputTokens && providerMeta.maxOutputTokens >= 512)
      ? providerMeta.maxOutputTokens
      : fallbackOut;

  if (maxOutputTokens >= contextWindow) {
    maxOutputTokens = Math.max(4096, Math.floor(contextWindow / 4));
  }

  const supportsThinking =
    providerMeta?.supportsThinking !== undefined
      ? Boolean(providerMeta.supportsThinking)
      : true;

  const supportsVision =
    providerMeta?.supportsVision !== undefined
      ? Boolean(providerMeta.supportsVision)
      : true;

  // If the model supports thinking, default to ["low", "medium", "high"] (or upstream's supported efforts)
  const reasoningEfforts = supportsThinking
    ? (Array.isArray(providerMeta?.reasoningEfforts) && providerMeta.reasoningEfforts.length >= 2
        ? providerMeta.reasoningEfforts
        : [...DEFAULT_THINKING_EFFORTS])
    : [];

  return {
    contextWindow,
    maxOutputTokens,
    supportsThinking,
    supportsVision,
    reasoningEfforts
  };
}

export function maskApiKey(key) {
  const s = typeof key === "string" ? key.trim() : "";
  if (!s) return "";
  if (s.startsWith("enc:") || s.startsWith("local-gcm:")) {
    return "🔒 已由系统加密保护";
  }
  if (s.length > 10) {
    return `${s.slice(0, 4)}****${s.slice(-4)}`;
  }
  return "****";
}

function ensureDir(dirPath) {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function atomicWriteJson(filePath, data) {
  ensureDir(path.dirname(filePath));
  const content = JSON.stringify(data, null, 2);
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
  fs.writeFileSync(tmp, content, "utf8");
  try {
    fs.renameSync(tmp, filePath);
  } catch {
    try {
      fs.writeFileSync(filePath, content, "utf8");
    } finally {
      try { fs.unlinkSync(tmp); } catch {}
    }
  }
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

export function normalizeCompletionUrl(baseUrl, protocol = "openai") {
  const clean = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!clean) throw new Error("Base URL 不能为空");
  if (protocol === "anthropic") {
    if (clean.endsWith("/messages")) return clean;
    if (/\/v\d+$/i.test(clean)) return `${clean}/messages`;
    return `${clean}/v1/messages`;
  }
  if (clean.endsWith("/chat/completions")) return clean;
  if (clean.endsWith("/models")) {
    return clean.slice(0, -"/models".length) + "/chat/completions";
  }
  if (/\/(v\d+(?:beta\d*)?|compatible-mode\/v\d+|api\/v\d+)$/i.test(clean)) {
    return `${clean}/chat/completions`;
  }
  return `${clean}/v1/chat/completions`;
}

export function normalizeModelsUrl(baseUrl, protocol = "openai") {
  const clean = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!clean) throw new Error("Base URL 不能为空");
  if (clean.endsWith("/models")) return clean;
  if (clean.endsWith("/chat/completions")) {
    return clean.slice(0, -"/chat/completions".length) + "/models";
  }
  if (clean.endsWith("/messages")) {
    return clean.slice(0, -"/messages".length) + "/models";
  }
  if (protocol === "anthropic") {
    if (/\/v\d+$/i.test(clean)) return `${clean}/models`;
    return `${clean}/v1/models`;
  }
  if (/\/(v\d+(?:beta\d*)?|compatible-mode\/v\d+|api\/v\d+)$/i.test(clean)) {
    return `${clean}/models`;
  }
  return `${clean}/v1/models`;
}

function slugify(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || `p-${crypto.randomBytes(2).toString("hex")}`;
}

export class OrbitStore {
  constructor(opts = {}) {
    this.dataDir =
      opts.dataDir ||
      process.env.AZURE_ORBIT_DATA_DIR ||
      path.join(os.homedir(), ".gemini", "azure-orbit");
    this.providersPath = path.join(this.dataDir, "providers.json");
    this.antigravityDir =
      opts.antigravityDir ||
      process.env.AZURE_ORBIT_AGY_DIR ||
      path.join(os.homedir(), ".gemini", "antigravity");
    this.customModelsPath =
      opts.customModelsPath ||
      process.env.AZURE_ORBIT_CUSTOM_MODELS_PATH ||
      path.join(this.antigravityDir, "custom_models.json");
    this.identitiesPath = path.join(path.dirname(this.customModelsPath), "custom_model_identities.json");
    this.orchestratorConfigPath =
      opts.orchestratorConfigPath ||
      path.join(os.homedir(), ".gemini", "external-orchestrator", "config.json");
    this.ensureInitialized();
  }

  ensureInitialized() {
    ensureDir(this.dataDir);
    if (!fs.existsSync(this.providersPath)) {
      atomicWriteJson(this.providersPath, {
        version: 1,
        providers: [
          {
            id: "deepseek",
            name: "DeepSeek",
            preset: "deepseek",
            tag: "官方",
            protocol: "openai",
            baseUrl: "https://api.deepseek.com/v1",
            apiKey: "",
            enabled: true,
            models: ["deepseek-chat", "deepseek-reasoner"],
            headers: {}
          }
        ]
      });
    }
  }

  readProvidersRaw() {
    const data = readJsonSafe(this.providersPath, null);
    if (!data || !Array.isArray(data.providers)) {
      return { version: 1, providers: [] };
    }
    return data;
  }

  saveProvidersRaw(data) {
    atomicWriteJson(this.providersPath, data);
  }

  sanitizeProvider(p) {
    const { apiKey, ...rest } = p;
    return {
      ...rest,
      hasApiKey: Boolean(apiKey && String(apiKey).trim()),
      apiKeyMasked: maskApiKey(apiKey)
    };
  }

  listProviders() {
    const raw = this.readProvidersRaw();
    return raw.providers.map((p) => this.sanitizeProvider(p));
  }

  getProviderWithSecret(id) {
    const raw = this.readProvidersRaw();
    return raw.providers.find((p) => p.id === id) || null;
  }

  upsertProvider(input) {
    const name = String(input.name || "").trim();
    if (!name) throw new Error("渠道名称不能为空");
    const protocol = input.protocol === "anthropic" ? "anthropic" : "openai";
    const baseUrl = assertHttpUrl(input.baseUrl, "Base URL");

    const data = this.readProvidersRaw();
    const requestedId = input.id !== undefined ? String(input.id || "").trim() : "";
    const previousId = String(input.previousId || input.originalId || "").trim();
    const idx = previousId
      ? data.providers.findIndex((p) => p.id === previousId)
      : (requestedId ? data.providers.findIndex((p) => p.id === requestedId) : -1);
    const existing = idx >= 0 ? data.providers[idx] : null;
    const oldId = existing ? existing.id : "";
    const usedIds = new Set(data.providers.map((p) => p.id));

    let id;
    if (existing) {
      if (requestedId && requestedId !== existing.id) {
        if (!/^[a-zA-Z0-9_-]{1,64}$/.test(requestedId)) {
          throw new Error("渠道 ID 仅允许 1~64 位英文字母、数字、连字符(-)或下划线(_)");
        }
        if (data.providers.some((p, i) => i !== idx && p.id === requestedId)) {
          throw new Error(`渠道 ID 已存在：${requestedId}`);
        }
        id = requestedId;
      } else {
        id = existing.id;
      }
    } else if (requestedId) {
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(requestedId)) {
        throw new Error("渠道 ID 仅允许 1~64 位英文字母、数字、连字符(-)或下划线(_)");
      }
      id = requestedId;
    } else {
      id = slugify(name);
    }
    if (!existing && usedIds.has(id)) {
      let n = 2;
      while (usedIds.has(`${id}-${n}`)) n++;
      id = `${id}-${n}`;
    }

    let apiKey = existing?.apiKey || "";
    let apiKeyExplicitlyUpdated = false;
    if (input.clearApiKey === true) {
      apiKey = "";
      apiKeyExplicitlyUpdated = true;
    } else if (typeof input.apiKey === "string") {
      const trimmed = input.apiKey.trim();
      if (trimmed && !trimmed.includes("****") && !trimmed.includes("已由系统加密")) {
        if (trimmed !== apiKey) apiKeyExplicitlyUpdated = true;
        apiKey = trimmed;
      }
    }

    let models = existing?.models || [];
    if (Array.isArray(input.models)) {
      models = Array.from(new Set(input.models.map((m) => String(m || "").trim()).filter(Boolean)));
    }

    let headers = existing?.headers || {};
    if (input.headers !== undefined) {
      headers = parseHeadersObject(input.headers, existing?.headers || {});
    }

    const record = {
      id,
      name,
      preset: String(input.preset ?? existing?.preset ?? "custom"),
      tag: String(input.tag ?? existing?.tag ?? "自定义").trim() || "自定义",
      protocol,
      baseUrl,
      apiKey,
      enabled: input.enabled !== undefined ? Boolean(input.enabled) : (existing ? existing.enabled : true),
      models,
      modelMeta: { ...(existing?.modelMeta || {}), ...(input.modelMeta || {}) },
      headers,
      stabilityTier: normalizeStabilityTier(input.stabilityTier, existing?.stabilityTier || "standard"),
      complianceTag: normalizeComplianceTag(input.complianceTag, existing?.complianceTag || "balanced")
    };

    if (idx >= 0) data.providers[idx] = record;
    else data.providers.push(record);
    this.saveProvidersRaw(data);

    // Also sync updated apiUrl / apiKey (and rename provider id if changed) to mounted native models
    const syncPayload = {
      ...record,
      ...(apiKeyExplicitlyUpdated ? { _apiKeyExplicitlyUpdated: true } : {}),
      ...(oldId && id !== oldId ? { _previousProviderId: oldId } : {}),
    };
    this._syncProviderToMountedModels(syncPayload);
    return this.sanitizeProvider(record);
  }

  deleteProvider(id) {
    const data = this.readProvidersRaw();
    const before = data.providers.length;
    data.providers = data.providers.filter((p) => p.id !== id);
    if (data.providers.length === before) throw new Error(`未找到渠道：${id}`);
    this.saveProvidersRaw(data);
    return { deleted: true, id };
  }

  async importFromOrchestrator(alsoMountModels = false) {
    if (!fs.existsSync(this.orchestratorConfigPath)) {
      throw new Error("未找到苍蓝协奏台配置文件 ~/.gemini/external-orchestrator/config.json");
    }
    const orch = readJsonSafe(this.orchestratorConfigPath, null);
    const srcProviders = Array.isArray(orch?.providers) ? orch.providers : [];
    if (!srcProviders.length) {
      throw new Error("苍蓝协奏台中尚无任何渠道配置");
    }

    const data = this.readProvidersRaw();
    let importedProviders = 0;
    let skippedProviders = 0;
    let mountedModels = 0;

    for (const sp of srcProviders) {
      if (!sp || typeof sp !== "object") {
        skippedProviders++;
        continue;
      }
      const spId = String(sp.id || "").trim();
      if (!SAFE_PROVIDER_ID_RE.test(spId)) {
        skippedProviders++;
        continue;
      }
      let safeBaseUrl;
      try {
        safeBaseUrl = assertHttpUrl(sp.baseUrl, "Base URL");
      } catch {
        skippedProviders++;
        continue;
      }
      const hasModelsOrKey = Boolean((sp.apiKey && String(sp.apiKey).trim()) || (Array.isArray(sp.models) && sp.models.length > 0));
      if (!hasModelsOrKey && !sp.enabled) continue;

      const idx = data.providers.findIndex((p) => p.id === spId);
      const existing = idx >= 0 ? data.providers[idx] : null;
      const mergedModels = Array.from(new Set([...(existing?.models || []), ...(Array.isArray(sp.models) ? sp.models : [])]));
      const incomingPlainKey = (typeof sp.apiKey === "string" && sp.apiKey.trim() && !sp.apiKey.includes("****") && !sp.apiKey.includes("已由系统加密"))
        ? sp.apiKey.trim()
        : "";
      const apiKeyUpdated = Boolean(incomingPlainKey && incomingPlainKey !== (existing?.apiKey || ""));
      const safeHeaders = sp.headers && typeof sp.headers === "object" && !Array.isArray(sp.headers)
        ? sp.headers
        : (existing?.headers || {});
      const record = {
        id: spId,
        name: sp.name || spId,
        preset: sp.preset || "custom",
        tag: sp.tag || "协奏台同步",
        protocol: sp.protocol === "anthropic" ? "anthropic" : "openai",
        baseUrl: safeBaseUrl,
        apiKey: incomingPlainKey || (existing?.apiKey || ""),
        enabled: sp.enabled !== undefined ? Boolean(sp.enabled) : true,
        models: mergedModels,
        modelMeta: { ...(existing?.modelMeta || {}) },
        headers: safeHeaders,
        stabilityTier: normalizeStabilityTier(sp.stabilityTier, existing?.stabilityTier || "standard"),
        complianceTag: normalizeComplianceTag(sp.complianceTag, existing?.complianceTag || "balanced")
      };

      // Try fetching live metadata from provider's /v1/models endpoint so contextWindow/maxOutputTokens/vision/thinking are exact
      if (record.enabled && (record.apiKey || /127\.0\.0\.1|localhost/.test(record.baseUrl))) {
        try {
          const fetched = await this.fetchProviderModelsWithMeta(record);
          record.modelMeta = { ...record.modelMeta, ...fetched.metaMap };
        } catch {}
      }

      if (idx >= 0) data.providers[idx] = record;
      else data.providers.push(record);
      importedProviders++;
      this.saveProvidersRaw(data);

      this._syncProviderToMountedModels(
        apiKeyUpdated ? { ...record, _apiKeyExplicitlyUpdated: true } : record
      );

      if (alsoMountModels && record.enabled && mergedModels.length > 0) {
        const res = await this.mountBatchModels({
          providerId: record.id,
          modelNames: mergedModels
        });
        mountedModels += res.mountedCount;
      }
    }

    return { importedProviders, skippedProviders, mountedModels };
  }

  // Native custom_models.json methods
  readCustomModelsRaw() {
    const raw = readJsonSafe(this.customModelsPath, { models: [] });
    if (Array.isArray(raw)) return { models: raw };
    if (raw && Array.isArray(raw.models)) return raw;
    return { models: [] };
  }

  loadCustomModelsRaw() {
    return this.readCustomModelsRaw();
  }

  saveCustomModelsRaw(obj) {
    const models = Array.isArray(obj?.models) ? obj.models : [];
    atomicWriteJson(this.customModelsPath, { models });
    this.syncNativeIdentities();
  }

  readIdentitiesMap() {
    const raw = readJsonSafe(this.identitiesPath, null);
    return (raw && typeof raw.assignments === "object" && raw.assignments) ? raw.assignments : {};
  }

  syncNativeIdentities() {
    const dir = path.dirname(this.customModelsPath);
    const filename = this.identitiesPath;
    const lockfile = path.join(dir, "custom_model_identities.lock");
    let lockFd = null;
    let owner = "";
    try {
      ensureDir(dir);
      owner = JSON.stringify({ pid: process.pid, token: crypto.randomUUID() });
      try {
        lockFd = fs.openSync(lockfile, "wx", 0o600);
      } catch (e) {
        if (e && e.code === "EEXIST") return { ok: false, reason: "locked" };
        throw e;
      }
      fs.writeFileSync(lockFd, owner);
      const customRaw = readJsonSafe(this.customModelsPath, null);
      if (!customRaw || !Array.isArray(customRaw.models)) return { ok: false, reason: "custom-models-unreadable" };
      const list = customRaw.models;
      const raw = readJsonSafe(filename, null);
      if (!raw) return { ok: false, reason: "no-identities-file" };
      if (raw.version !== 1 || !raw.assignments || typeof raw.assignments !== "object" || Array.isArray(raw.assignments) || !Array.isArray(raw.reserved)) {
        return { ok: false, reason: "unsupported-identities-version" };
      }
      const state = { version: 1, assignments: { ...raw.assignments }, reserved: [...raw.reserved] };
      const before = JSON.stringify(state);
      const validSlot = (v) => Number.isInteger(v) && v >= 0 && v < NATIVE_MODEL_CAPACITY;
      const rawEntries = Object.entries(state.assignments);
      if (rawEntries.some(([k, v]) => !k || !validSlot(v)) || state.reserved.some((v) => !validSlot(v))) {
        return { ok: false, reason: "invalid-identities-state" };
      }
      const reserved = new Set(state.reserved);
      const assignments = new Map(rawEntries);
      for (const [name, index] of assignments) if (reserved.has(index)) assignments.delete(name);
      if (new Set(assignments.values()).size !== assignments.size) {
        return { ok: false, reason: "duplicate-assignments" };
      }
      const used = new Set([...reserved, ...assignments.values()]);
      const unique = new Map();
      for (const m of list) {
        if (m && typeof m.name === "string" && m.name) unique.set(m.name, m);
      }
      if (unique.size !== list.length) return { ok: false, reason: "duplicate-model-names" };
      const ordered = [...unique.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      const legacyCounts = new Map();
      for (const model of ordered) {
        const legacy = legacyModelSlotIndex(model);
        legacyCounts.set(legacy, (legacyCounts.get(legacy) || 0) + 1);
      }
      for (const model of ordered) {
        if (assignments.has(model.name)) continue;
        const legacy = legacyModelSlotIndex(model);
        if (legacyCounts.get(legacy) === 1 && !used.has(legacy)) {
          assignments.set(model.name, legacy);
          used.add(legacy);
        }
      }
      const activeNames = new Set(unique.keys());
      let pending = 0;
      for (const model of ordered) if (!assignments.has(model.name)) pending++;
      let available = NATIVE_MODEL_CAPACITY - used.size;
      let reclaimed = 0;
      if (pending > available) {
        for (const [name, index] of [...assignments]) {
          if (pending <= available) break;
          if (activeNames.has(name)) continue;
          assignments.delete(name);
          used.delete(index);
          available++;
          reclaimed++;
        }
      }
      for (const model of ordered) {
        if (assignments.has(model.name)) continue;
        const start = hashModelName(model.name) % NATIVE_MODEL_CAPACITY;
        for (let offset = 0; offset < NATIVE_MODEL_CAPACITY; offset++) {
          const index = (start + offset) % NATIVE_MODEL_CAPACITY;
          if (used.has(index)) continue;
          assignments.set(model.name, index);
          used.add(index);
          break;
        }
      }
      state.assignments = Object.fromEntries(assignments);
      state.reserved = [...reserved].sort((a, b) => a - b);
      if (JSON.stringify(state) !== before) atomicWriteJson(filename, state);
      const missing = ordered.filter((m) => !assignments.has(m.name)).map((m) => m.name);
      return { ok: true, total: ordered.length, allocated: ordered.length - missing.length, missing, reclaimed };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    } finally {
      if (lockFd !== null) {
        try { fs.closeSync(lockFd); } catch {}
        try { if (fs.readFileSync(lockfile, "utf8") === owner) fs.unlinkSync(lockfile); } catch {}
      }
    }
  }

  listNativeModels() {
    this.syncNativeIdentities();
    const { models } = this.readCustomModelsRaw();
    const assignments = this.readIdentitiesMap();
    const groups = new Map();

    for (const m of models) {
      const baseName = stripEffortFromName(m.name);
      const baseDisplay = stripEffortFromDisplay(m.displayName || m.externalModelName || baseName);
      const slot = assignments[m.name];
      const effortMatch = EFFORT_NAME_REGEX.exec(m.name) || EFFORT_LABEL_REGEX.exec(m.displayName || "");
      const effort = (m.reasoningEffort || (effortMatch ? effortMatch[2].toLowerCase() : "")).toLowerCase();

      if (!groups.has(baseName)) {
        const { apiKey, ...rest } = m;
        groups.set(baseName, {
          ...rest,
          name: baseName,
          displayName: baseDisplay,
          enabled: m.enabled !== false,
          isDemo: DEMO_MODEL_NAMES.has(baseName),
          hasApiKey: Boolean(apiKey && String(apiKey).trim()),
          apiKeyMasked: maskApiKey(apiKey),
          efforts: effort && VALID_NATIVE_EFFORTS.includes(effort) ? [effort] : [],
          slots: slot !== undefined ? [`M${slot}`] : [],
          entryCount: 1,
          slotCount: slot !== undefined ? 1 : 0
        });
      } else {
        const g = groups.get(baseName);
        g.entryCount += 1;
        if (slot !== undefined) g.slotCount += 1;
        if (m.enabled !== false) g.enabled = true;
        if (effort && VALID_NATIVE_EFFORTS.includes(effort) && !g.efforts.includes(effort)) {
          g.efforts.push(effort);
        }
        if (slot !== undefined && !g.slots.includes(`M${slot}`)) {
          g.slots.push(`M${slot}`);
        }
      }
    }

    return Array.from(groups.values()).map((g) => ({
      ...g,
      efforts: VALID_NATIVE_EFFORTS.filter((e) => g.efforts.includes(e)),
      nativePickerAvailable: g.slotCount > 0,
      nativeMissingEntries: Math.max(0, g.entryCount - g.slotCount),
      placeholderSlot: g.slots.length > 0 ? g.slots.join(", ") : "待分配"
    }));
  }

  _buildNativeModelName(providerId, externalModelName) {
    const cleanExt = String(externalModelName || "").trim().replace(/^models\//, "");
    const safeExt = cleanExt.replace(/[^a-zA-Z0-9._/-]+/g, "-");
    return `models/${providerId}/${safeExt}`;
  }

  _syncProviderToMountedModels(providerRecord) {
    const data = this.readCustomModelsRaw();
    let changed = false;
    const previousId = providerRecord._previousProviderId || "";
    const oldPrefix = previousId ? `models/${previousId}/` : "";
    const prefix = `models/${providerRecord.id}/`;
    const apiUrl = normalizeCompletionUrl(providerRecord.baseUrl, providerRecord.protocol);
    const apiFormat = providerRecord.protocol === "anthropic" ? "anthropic" : "openai";
    const providerType = providerRecord.protocol === "anthropic" ? "anthropic" : "openai";

    for (const m of data.models) {
      const matchesOld = previousId && (m._orbitProviderId === previousId || (typeof m.name === "string" && m.name.startsWith(oldPrefix)));
      const matchesNew = m._orbitProviderId === providerRecord.id || (typeof m.name === "string" && m.name.startsWith(prefix));
      if (matchesOld || matchesNew) {
        if (matchesOld) {
          m._orbitProviderId = providerRecord.id;
          if (typeof m.name === "string" && m.name.startsWith(oldPrefix)) {
            m.name = `${prefix}${m.name.slice(oldPrefix.length)}`;
          }
        }
        m.apiUrl = apiUrl;
        m.apiFormat = apiFormat;
        m.provider = providerType;
        if (providerRecord.apiKey && String(providerRecord.apiKey).trim()) {
          const nextKey = String(providerRecord.apiKey).trim();
          const alreadyEncrypted = Boolean(m.encrypted) && /^(enc:|local-gcm:)/.test(String(m.apiKey || ""));
          if (!alreadyEncrypted || providerRecord._apiKeyExplicitlyUpdated) {
            m.apiKey = nextKey;
            m.encrypted = /^(enc:|local-gcm:)/.test(nextKey);
          }
        }
        if (providerRecord.headers && Object.keys(providerRecord.headers).length > 0) {
          m.customHeaders = providerRecord.headers;
          m.encryptedHeaders = false;
        }
        changed = true;
      }
    }
    if (changed) {
      this.saveCustomModelsRaw(data);
    }
  }

  mountModelToNativeMenu(input) {
    const providerId = String(input.providerId || "").trim();
    const externalModelName = String(input.externalModelName || "").trim();
    if (!providerId) throw new Error("请选择所属渠道");
    if (!externalModelName) throw new Error("模型 ID 不能为空");

    const prov = this.getProviderWithSecret(providerId);
    if (!prov) throw new Error(`未找到渠道：${providerId}`);

    const baseName = input.name && String(input.name).startsWith("models/")
      ? stripEffortFromName(input.name)
      : this._buildNativeModelName(prov.id, externalModelName);

    const baseDisplayName = stripEffortFromDisplay(
      String(input.displayName || "").trim() || `${externalModelName} (${prov.name})`
    );
    const apiUrl = normalizeCompletionUrl(prov.baseUrl, prov.protocol);
    const apiFormat = prov.protocol === "anthropic" ? "anthropic" : "openai";
    const providerType = prov.protocol === "anthropic" ? "anthropic" : "openai";

    const data = this.readCustomModelsRaw();
    const existingGroup = data.models.filter((m) => stripEffortFromName(m.name) === baseName);
    const existingSample = existingGroup[0] || null;

    const providerMeta = prov.modelMeta?.[externalModelName] || null;
    const defaults = resolveModelDefaults(externalModelName, providerMeta);

    const explicitCtx = Number(input.contextWindow);
    const explicitOut = Number(input.maxOutputTokens);

    const supportsThinking = input.supportsThinking !== undefined
      ? Boolean(input.supportsThinking)
      : defaults.supportsThinking;
    const supportsVision = input.supportsVision !== undefined
      ? Boolean(input.supportsVision)
      : defaults.supportsVision;

    let contextWindow = (Number.isFinite(explicitCtx) && explicitCtx >= 4096)
      ? Math.round(explicitCtx)
      : defaults.contextWindow;
    let maxOutputTokens = (Number.isFinite(explicitOut) && explicitOut >= 512)
      ? Math.round(explicitOut)
      : defaults.maxOutputTokens;
    if (maxOutputTokens >= contextWindow) {
      maxOutputTokens = Math.max(4096, Math.floor(contextWindow / 4));
    }

    let efforts = [];
    if (supportsThinking) {
      if (Array.isArray(input.efforts)) {
        efforts = VALID_NATIVE_EFFORTS.filter((e) => input.efforts.includes(e));
      } else {
        efforts = defaults.reasoningEfforts || [...DEFAULT_THINKING_EFFORTS];
      }
    }

    const buildEntry = (effort = null) => {
      const entryName = effort ? `${baseName}--${effort}` : baseName;
      const entryDisplay = effort ? `${baseDisplayName} (${EFFORT_DISPLAY_SUFFIX[effort]})` : baseDisplayName;
      const prevExact = data.models.find((m) => m.name === entryName) || existingSample;
      const entry = {
        ...(prevExact || {}),
        name: entryName,
        displayName: entryDisplay,
        description: String(input.description ?? prevExact?.description ?? `Mounted via Azure Orbit (${prov.name})`),
        provider: providerType,
        apiFormat,
        apiUrl,
        externalModelName,
        _orbitProviderId: prov.id,
        enabled: input.enabled !== undefined ? Boolean(input.enabled) : true,
        supportsThinking,
        supportsVision,
        contextWindow,
        maxOutputTokens
      };
      if (effort) {
        entry.reasoningEffort = effort;
      } else {
        delete entry.reasoningEffort;
      }
      if (Array.isArray(input.fallbackModels)) {
        entry.fallbackModels = input.fallbackModels.map((x) => String(x || "").trim()).filter(Boolean);
      }
      if (prov.apiKey && String(prov.apiKey).trim()) {
        const nextKey = String(prov.apiKey).trim();
        const prevEncrypted = Boolean(prevExact?.encrypted) && /^(enc:|local-gcm:)/.test(String(prevExact?.apiKey || ""));
        if (prevEncrypted && !input.forcePlainApiKey) {
          entry.apiKey = prevExact.apiKey;
          entry.encrypted = true;
        } else {
          entry.apiKey = nextKey;
          entry.encrypted = /^(enc:|local-gcm:)/.test(nextKey);
        }
      } else if (prevExact?.apiKey) {
        entry.apiKey = prevExact.apiKey;
        entry.encrypted = prevExact.encrypted;
      }
      if (prov.headers && Object.keys(prov.headers).length > 0) {
        entry.customHeaders = prov.headers;
        entry.encryptedHeaders = false;
      }
      return entry;
    };

    const newEntries = efforts.length >= 2
      ? efforts.map((ef) => buildEntry(ef))
      : [buildEntry(efforts[0] || null)];

    // Replace existing entries belonging to this baseName in-place
    const nextModels = data.models.filter((m) => stripEffortFromName(m.name) !== baseName);
    const firstIdx = data.models.findIndex((m) => stripEffortFromName(m.name) === baseName);
    if (firstIdx >= 0) {
      nextModels.splice(firstIdx, 0, ...newEntries);
    } else {
      nextModels.push(...newEntries);
    }
    data.models = nextModels;

    // Ensure model is also listed in provider.models
    const pData = this.readProvidersRaw();
    const pObj = pData.providers.find((x) => x.id === prov.id);
    if (pObj && !pObj.models.includes(externalModelName)) {
      pObj.models.push(externalModelName);
      this.saveProvidersRaw(pData);
    }

    this.saveCustomModelsRaw(data);
    return this.listNativeModels().find((m) => m.name === baseName);
  }

  async mountBatchModels({ providerId, modelNames, removeDemos = false }) {
    if (!Array.isArray(modelNames) || !modelNames.length) {
      throw new Error("未选择要挂载的模型");
    }
    if (removeDemos) {
      this.cleanDemoModels();
    }
    // Refresh live metadata from provider /v1/models if possible before mounting
    const prov = this.getProviderWithSecret(providerId);
    if (prov && (!prov.modelMeta || Object.keys(prov.modelMeta).length === 0)) {
      try {
        await this.fetchProviderModels({ id: providerId });
      } catch {}
    }
    let mountedCount = 0;
    const mounted = [];
    const failed = [];
    for (const mName of modelNames) {
      const trimmed = String(mName || "").trim();
      if (!trimmed) {
        failed.push({ model: String(mName ?? ""), error: "模型 ID 为空" });
        continue;
      }
      try {
        this.mountModelToNativeMenu({ providerId, externalModelName: trimmed });
        // 仅在挂载成功后才自增，抛错时不产生虚假计数
        mountedCount++;
        mounted.push(trimmed);
      } catch (err) {
        failed.push({ model: trimmed, error: String(err?.message || err) });
      }
    }
    const models = this.listNativeModels();
    const mountedBaseNames = new Set(mounted.map((ext) => this._buildNativeModelName(prov?.id || providerId, ext)));
    const hidden = models
      .filter((g) => mountedBaseNames.has(g.name) && (g.nativePickerAvailable === false || g.nativeMissingEntries > 0))
      .map((g) => g.name);
    return {
      mountedCount,
      mounted,
      failed,
      partial: failed.length > 0,
      hidden,
      models
    };
  }

  updateNativeModel(name, patch = {}) {
    const baseName = stripEffortFromName(name);
    const data = this.readCustomModelsRaw();
    const group = data.models.filter((x) => stripEffortFromName(x.name) === baseName);
    if (!group.length) throw new Error(`未找到已挂载模型：${name}`);

    const sample = { ...group[0] };
    const baseDisplay = patch.displayName !== undefined
      ? stripEffortFromDisplay(String(patch.displayName || "").trim() || sample.externalModelName || baseName)
      : stripEffortFromDisplay(sample.displayName || sample.externalModelName || baseName);

    const externalModelName = patch.externalModelName !== undefined
      ? (String(patch.externalModelName || "").trim() || sample.externalModelName)
      : sample.externalModelName;
    const apiUrl = (patch.apiUrl !== undefined && String(patch.apiUrl).trim())
      ? assertHttpUrl(patch.apiUrl, "API URL")
      : sample.apiUrl;
    const enabled = patch.enabled !== undefined ? Boolean(patch.enabled) : (sample.enabled !== false);
    const supportsThinking = patch.supportsThinking !== undefined ? Boolean(patch.supportsThinking) : Boolean(sample.supportsThinking);
    const supportsVision = patch.supportsVision !== undefined ? Boolean(patch.supportsVision) : Boolean(sample.supportsVision);

    const pData = this.readProvidersRaw();
    let providerMeta = null;
    for (const p of pData.providers) {
      if (baseName.startsWith(`models/${p.id}/`) && p.modelMeta?.[externalModelName]) {
        providerMeta = p.modelMeta[externalModelName];
        break;
      }
    }
    const defaults = resolveModelDefaults(externalModelName, providerMeta);

    let contextWindow = sample.contextWindow || defaults.contextWindow;
    if (patch.contextWindow !== undefined) {
      const rawCtx = String(patch.contextWindow ?? "").trim();
      const numCtx = Number(rawCtx);
      contextWindow = (rawCtx !== "" && Number.isFinite(numCtx) && numCtx >= 4096)
        ? Math.round(numCtx)
        : defaults.contextWindow;
    }

    let maxOutputTokens = sample.maxOutputTokens || defaults.maxOutputTokens;
    if (patch.maxOutputTokens !== undefined) {
      const rawOut = String(patch.maxOutputTokens ?? "").trim();
      const numOut = Number(rawOut);
      maxOutputTokens = (rawOut !== "" && Number.isFinite(numOut) && numOut >= 512)
        ? Math.round(numOut)
        : defaults.maxOutputTokens;
    }
    if (maxOutputTokens >= contextWindow) {
      maxOutputTokens = Math.max(4096, Math.floor(contextWindow / 4));
    }

    const currentEfforts = group
      .map((x) => x.reasoningEffort || (EFFORT_NAME_REGEX.exec(x.name)?.[2] ?? ""))
      .map((e) => String(e || "").toLowerCase())
      .filter((e) => VALID_NATIVE_EFFORTS.includes(e));

    let nextEfforts = currentEfforts;
    if (!supportsThinking) {
      nextEfforts = [];
    } else if (Array.isArray(patch.efforts)) {
      nextEfforts = VALID_NATIVE_EFFORTS.filter((e) => patch.efforts.includes(e));
    } else if (nextEfforts.length === 0) {
      nextEfforts = defaults.reasoningEfforts || [...DEFAULT_THINKING_EFFORTS];
    }

    const buildUpdated = (effort = null) => {
      const entryName = effort ? `${baseName}--${effort}` : baseName;
      const entryDisplay = effort ? `${baseDisplay} (${EFFORT_DISPLAY_SUFFIX[effort]})` : baseDisplay;
      const prevExact = group.find((x) => x.name === entryName) || sample;
      const out = {
        ...prevExact,
        name: entryName,
        displayName: entryDisplay,
        externalModelName,
        apiUrl,
        enabled,
        supportsThinking,
        supportsVision,
        contextWindow,
        maxOutputTokens
      };
      if (effort) out.reasoningEffort = effort;
      else delete out.reasoningEffort;

      if (Array.isArray(patch.fallbackModels)) {
        out.fallbackModels = patch.fallbackModels.map((x) => String(x || "").trim()).filter(Boolean);
      }
      if (typeof patch.apiKey === "string" && patch.apiKey.trim() && !patch.apiKey.includes("****") && !patch.apiKey.includes("已由系统加密")) {
        const nextKey = patch.apiKey.trim();
        out.apiKey = nextKey;
        out.encrypted = /^(enc:|local-gcm:)/.test(nextKey);
      }
      return out;
    };

    const newEntries = nextEfforts.length >= 2
      ? nextEfforts.map((ef) => buildUpdated(ef))
      : [buildUpdated(nextEfforts[0] || null)];

    const firstIdx = data.models.findIndex((x) => stripEffortFromName(x.name) === baseName);
    const nextModels = data.models.filter((x) => stripEffortFromName(x.name) !== baseName);
    if (firstIdx >= 0) {
      nextModels.splice(firstIdx, 0, ...newEntries);
    } else {
      nextModels.push(...newEntries);
    }
    data.models = nextModels;

    this.saveCustomModelsRaw(data);
    return this.listNativeModels().find((x) => x.name === baseName);
  }

  unmountNativeModel(name) {
    const rawName = String(name || "").trim();
    const baseName = stripEffortFromName(rawName);
    const exactEffortVariant = rawName !== baseName;
    const data = this.readCustomModelsRaw();
    const before = data.models.length;
    data.models = data.models.filter((m) =>
      exactEffortVariant
        ? m.name !== rawName
        : (m.name !== rawName && stripEffortFromName(m.name) !== baseName)
    );
    if (data.models.length === before) throw new Error(`未找到已挂载模型：${name}`);
    this.saveCustomModelsRaw(data);
    return { unmounted: true, name: exactEffortVariant ? rawName : baseName };
  }

  cleanDemoModels() {
    const data = this.readCustomModelsRaw();
    const before = data.models.length;
    data.models = data.models.filter((m) => !DEMO_MODEL_NAMES.has(stripEffortFromName(m.name)));
    const removed = before - data.models.length;
    if (removed > 0) {
      this.saveCustomModelsRaw(data);
    }
    return { removed, remaining: data.models.length };
  }

  // Remote /v1/models discovery & metadata caching
  async fetchProviderModelsWithMeta(input) {
    const existing = input.id ? this.getProviderWithSecret(input.id) : null;
    const protocol = input.protocol || existing?.protocol || "openai";
    const baseUrl = String(input.baseUrl || existing?.baseUrl || "").trim();
    let apiKey = existing?.apiKey || "";
    let usingStoredKey = Boolean(existing?.apiKey);
    if (input.clearApiKey === true) {
      apiKey = "";
      usingStoredKey = false;
    } else if (typeof input.apiKey === "string" && input.apiKey.trim() && !input.apiKey.includes("****") && !input.apiKey.includes("已由系统加密")) {
      apiKey = input.apiKey.trim();
      usingStoredKey = false;
    }
    if (usingStoredKey && existing?.baseUrl && input.baseUrl) {
      try {
        const oldOrigin = new URL(existing.baseUrl).origin;
        const newOrigin = new URL(baseUrl).origin;
        if (oldOrigin !== newOrigin) {
          throw new Error("修改了接口地址域名时需重新填写 API Key（防止已保存密钥外发到未知主机）");
        }
      } catch (e) {
        if (e.message.includes("API Key")) throw e;
        throw new Error("无效的接口地址 baseUrl");
      }
    }
    const headers = input.headers !== undefined
      ? parseHeadersObject(input.headers, existing?.headers || {})
      : (existing?.headers || {});

    const endpoint = normalizeModelsUrl(baseUrl, protocol);
    const reqHeaders = { ...headers };
    if (protocol === "anthropic") {
      reqHeaders["anthropic-version"] = "2023-06-01";
      if (apiKey) reqHeaders["x-api-key"] = apiKey;
    } else if (apiKey) {
      reqHeaders.Authorization = `Bearer ${apiKey}`;
    }

    const res = await fetch(endpoint, {
      method: "GET",
      headers: reqHeaders,
      signal: AbortSignal.timeout(20000)
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}: ${txt.slice(0, 240) || res.statusText}`);
    }
    const data = await res.json();
    const arr = Array.isArray(data?.data) ? data.data : (Array.isArray(data?.models) ? data.models : (Array.isArray(data) ? data : []));
    const ids = [];
    const metaMap = {};
    const seen = new Set();
    for (const item of arr) {
      const id = typeof item === "string" ? item : (item?.id || item?.name || "");
      if (id && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
        const meta = extractModelMetaFromApiItem(item);
        if (meta && Object.keys(meta).length > 0) {
          metaMap[id] = meta;
        }
      }
    }

    // Persist discovered metadata into provider record if provider exists
    if (existing && Object.keys(metaMap).length > 0) {
      const pData = this.readProvidersRaw();
      const target = pData.providers.find((p) => p.id === existing.id);
      if (target) {
        target.modelMeta = { ...(target.modelMeta || {}), ...metaMap };
        this.saveProvidersRaw(pData);
      }
    }
    return { ids, metaMap };
  }

  async fetchProviderModels(input) {
    const { ids } = await this.fetchProviderModelsWithMeta(input);
    return ids;
  }

  async refreshAntigravityModels() {
    this.syncNativeIdentities();
    const daemonDir = path.join(this.antigravityDir, "daemon");
    if (!fs.existsSync(daemonDir)) return { refreshed: false, reason: "no daemon dir" };
    let files = [];
    try {
      files = fs.readdirSync(daemonDir)
        .filter((f) => f.startsWith("hub_") && f.endsWith(".json"))
        .map((f) => {
          const p = path.join(daemonDir, f);
          return { p, m: fs.statSync(p).mtimeMs };
        })
        .sort((a, b) => b.m - a.m);
    } catch {
      return { refreshed: false, reason: "read daemon dir failed" };
    }

    for (const item of files.slice(0, 6)) {
      const info = readJsonSafe(item.p, null);
      if (!info || !info.httpPort || !info.csrfToken) continue;
      try {
        const res = await fetch(
          `http://127.0.0.1:${info.httpPort}/exa.language_server_pb.LanguageServerService/GetUserStatus`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Codeium-Csrf-Token": String(info.csrfToken)
            },
            body: "{}",
            signal: AbortSignal.timeout(4000)
          }
        );
        if (res.ok) {
          const j = await res.json().catch(() => ({}));
          const count = j?.userStatus?.cascadeModelConfigData?.clientModelConfigs?.length || 0;
          return { refreshed: true, httpPort: info.httpPort, totalMenuModels: count };
        }
      } catch {}
    }
    return { refreshed: false, reason: "no active language server responded" };
  }

  // Runtime Patch Status & Script Generation
  detectResourcesDir(customPath) {
    const candidates = [];
    if (customPath && String(customPath).trim()) {
      const p = String(customPath).trim();
      candidates.push(p, path.join(p, "resources"));
    }
    if (process.env.ANTIGRAVITY_RESOURCES_DIR) {
      const envDir = String(process.env.ANTIGRAVITY_RESOURCES_DIR).trim();
      if (envDir) candidates.push(envDir, path.join(envDir, "resources"));
    }
    if (process.env.LOCALAPPDATA) {
      candidates.push(path.join(process.env.LOCALAPPDATA, "Programs", "antigravity", "resources"));
    }
    for (const c of candidates) {
      try {
        if (fs.existsSync(path.join(c, "app.asar"))) {
          return fs.realpathSync(c);
        }
      } catch {}
    }
    return candidates[0] || "";
  }

  getPatchStatus(customResourcesDir) {
    const resourcesDir = this.detectResourcesDir(customResourcesDir);
    const asarExists = Boolean(resourcesDir && fs.existsSync(path.join(resourcesDir, "app.asar")));
    const statePath = resourcesDir ? path.join(resourcesDir, ".antigravity-model-patch", "state.json") : "";
    const state = statePath ? readJsonSafe(statePath, null) : null;
    const nekoBackupExists = Boolean(resourcesDir && (
      fs.existsSync(path.join(resourcesDir, "app.asar.with-neko.bak")) ||
      fs.existsSync(path.join(resourcesDir, "app.asar.neko.bak"))
    ));
    return {
      resourcesDir,
      asarExists,
      patched: Boolean(state && state.patched),
      appVersion: state?.version || null,
      backupId: state?.backupId || null,
      nekoBackupExists,
      customModelsPath: this.customModelsPath,
      customModelsExists: fs.existsSync(this.customModelsPath)
    };
  }

  createDesktopPatchBat({ resourcesDir, action = "install", pluginRoot }) {
    const resolvedRes = this.detectResourcesDir(resourcesDir);
    if (!resolvedRes || !fs.existsSync(path.join(resolvedRes, "app.asar"))) {
      throw new Error(`未在路径下找到 app.asar：${resolvedRes}`);
    }
    const unsafeBatPathRe = /[\r\n"%&|<>^]/;
    if (unsafeBatPathRe.test(resolvedRes) || unsafeBatPathRe.test(String(pluginRoot || ""))) {
      throw new Error("路径包含不安全的批处理元字符，已拒绝生成 .bat 脚本");
    }
    const runtimeDir = path.join(pluginRoot, "runtime");
    const desktopDir = path.join(os.homedir(), "Desktop");
    const isRestore = action === "restore";
    const batName = isRestore ? "Restore-AzureOrbit-Patch.bat" : "Install-AzureOrbit-Patch.bat";
    const batPath = path.join(desktopDir, batName);
    const flag = isRestore ? "--restore " : "";

    const lines = [
      "@echo off",
      "chcp 65001 >nul",
      "setlocal",
      "",
      'tasklist /FI "IMAGENAME eq Antigravity.exe" 2>nul | find /I "Antigravity.exe" >nul',
      "if %errorlevel%==0 (",
      "    echo [ERROR] Antigravity.exe is still running!",
      "    echo Please close Antigravity completely and double-click this script again.",
      "    echo.",
      "    pause",
      "    exit /b 1",
      ")",
      "",
      `cd /d "${pluginRoot}"`,
      "if not exist node_modules (",
      "    echo Installing patcher dependencies (@electron/asar, typescript)...",
      "    call npm.cmd install --no-audit --no-fund",
      ")",
      "",
      `cd /d "${runtimeDir}"`,
      `echo Running Azure Orbit runtime patch (${isRestore ? "restore" : "install"}) on "${resolvedRes}" ...`,
      `node scripts/deploy.mjs ${flag}--resources "${resolvedRes}"`,
      "if %errorlevel% NEQ 0 (",
      "    echo.",
      "    echo [ERROR] Operation failed. Your original files are safe.",
      "    echo.",
      "    pause",
      "    exit /b 1",
      ")",
      "",
      "echo.",
      "echo ==========================================",
      `echo   DONE! Azure Orbit runtime ${isRestore ? "restored" : "installed"}!`,
      "echo   You can now reopen Antigravity and delete this script.",
      "echo ==========================================",
      "echo.",
      "pause"
    ];

    fs.writeFileSync(batPath, lines.join("\r\n") + "\r\n", { encoding: "utf8" });
    return { ok: true, batPath, resourcesDir: resolvedRes, action };
  }
}
