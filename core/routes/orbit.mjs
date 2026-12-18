// Extracted from core/spa-proxy.mjs (Wave 2.6): /api/orbit*
import { existsSync, readFileSync, writeFileSync, copyFileSync, readdirSync, unlinkSync, renameSync } from 'node:fs';
import { join } from 'node:path';

export function createOrbitRoutes({ spaDir, orbitBase }) {
  return async function handleOrbitRoutes(ctx) {
    const { req, path, url, send, readBody } = ctx;
    if (path !== '/api/orbit' && !path.startsWith('/api/orbit/')) {
      return false;
    }
    const ORBIT_BASE = orbitBase;
      if (path === '/api/orbit' || path.startsWith('/api/orbit/')) {
        const sub = path.slice('/api/orbit'.length) || '/state';
        try {
          const { pathToFileURL } = await import('node:url');
          const homeDir = process.env.USERPROFILE || process.env.HOME || '.';
          const cfgOrbitRoot = join(homeDir, '.gemini', 'config', 'plugins', 'azure-orbit');
          const orbitPluginRoot = existsSync(cfgOrbitRoot) ? cfgOrbitRoot : join(spaDir, 'vendor', 'azure-orbit');
          const orbitMod = await import(pathToFileURL(join(orbitPluginRoot, 'lib', 'orbit-store.mjs')).href);
          const store = new orbitMod.OrbitStore();
          const body = (req.method !== 'GET' && req.method !== 'HEAD') ? await readBody(req).catch(() => ({})) : {};
          const buildState = () => ({
            ok: true,
            nativeModels: store.listNativeModels(),
            providers: store.listProviders(),
            presets: orbitMod.ORBIT_PRESETS,
            patchStatus: store.getPatchStatus(),
            customModelsPath: store.customModelsPath,
          });
          if (sub === '/state' && req.method === 'GET') {
            { send(200, buildState()); return true; }
          }
          if (sub === '/patch/status' && req.method === 'GET') {
            { send(200, { ok: true, ...store.getPatchStatus() }); return true; }
          }
          if (sub === '/patch/generate-bat' && req.method === 'POST') {
            const result = store.createDesktopPatchBat({
              resourcesDir: body.resourcesDir || '',
              action: body.action || 'install',
              pluginRoot: orbitPluginRoot,
            });
            { send(200, { ok: true, ...result, path: result.batPath || result.path, result, state: buildState() }); return true; }
          }
          if (sub === '/sync-orchestrator' && req.method === 'POST') {
            if (body.removeDemos !== false) store.cleanDemoModels();
            const result = await store.importFromOrchestrator(body.alsoMountModels !== false);
            const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
            { send(200, { ok: true, result, refresh, state: buildState() }); return true; }
          }
          if (sub === '/native/prune-orphans' && req.method === 'POST') {
            const orchCfgPath = join(homeDir, '.gemini', 'external-orchestrator', 'config.json');
            const activeIds = new Set();
            try {
              const oc = JSON.parse(readFileSync(orchCfgPath, 'utf8'));
              for (const p of (oc.providers || [])) {
                if (p?.id && p.enabled !== false) activeIds.add(String(p.id));
              }
            } catch {}
            const removedOrbitProvs = [];
            for (const p of store.listProviders()) {
              if (p?.id && !activeIds.has(String(p.id))) {
                try { store.deleteProvider(p.id); removedOrbitProvs.push(p.id); } catch {}
              }
            }
            const raw = store.readCustomModelsRaw();
            const arr = Array.isArray(raw?.models) ? raw.models : [];
            const removedProviders = new Set(removedOrbitProvs);
            const kept = arr.filter(m => {
              const pid = String(m?._orbitProviderId || '').trim();
              if (pid && !activeIds.has(pid)) {
                removedProviders.add(pid);
                return false;
              }
              return true;
            });
            const removed = arr.length - kept.length;
            if (removed > 0) {
              writeFileSync(store.customModelsPath, JSON.stringify({ ...raw, models: kept }, null, 2), 'utf8');
            }
            const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
            { send(200, { ok: true, removed, remaining: kept.length, removedProviders: [...removedProviders], refresh, state: buildState() }); return true; }
          }
          if (sub === '/native/mount' && req.method === 'POST') {
            if (Array.isArray(body.modelNames)) {
              const result = await store.mountBatchModels({ providerId: body.providerId, modelNames: body.modelNames, removeDemos: Boolean(body.removeDemos) });
              const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
              { send(200, { ok: true, result, refresh, state: buildState() }); return true; }
            }
            const model = store.mountModelToNativeMenu(body);
            const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
            { send(200, { ok: true, model, refresh, state: buildState() }); return true; }
          }
          if (sub === '/native/update' && req.method === 'POST') {
            const model = store.updateNativeModel(body.name || body.oldName, body);
            const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
            { send(200, { ok: true, model, refresh, state: buildState() }); return true; }
          }
          if (sub === '/native/unmount' && req.method === 'POST') {
            store.unmountNativeModel(body.name);
            const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
            { send(200, { ok: true, refresh, state: buildState() }); return true; }
          }
          if (sub === '/native/probe' && req.method === 'POST') {
            const { probeModelEndpoint } = await import(pathToFileURL(join(orbitPluginRoot, 'lib', 'probe-client.mjs')).href);
            const modelName = String(body.name || '').trim();
            const baseModelName = orbitMod.stripEffortFromName(modelName);
            const rawModels = store.readCustomModelsRaw()?.models || [];
            const target = rawModels.find(m => m.name === modelName) || (baseModelName ? rawModels.find(m => orbitMod.stripEffortFromName(m.name) === baseModelName) : null) || body.modelConfig;
            if (!target) { send(404, { ok: false, error: `未找到待探活模型: ${modelName}` }); return true; }
            const effectiveTarget = { ...target };
            const isEncryptedKey = Boolean(effectiveTarget.encrypted) || /^(enc:|local-gcm:)/.test(String(effectiveTarget.apiKey || ''));
            if (isEncryptedKey || !String(effectiveTarget.apiKey || '').trim()) {
              let providerId = String(effectiveTarget._orbitProviderId || '').trim();
              if (!providerId) {
                const mPrefix = /^models\/([^/]+)\//.exec(String(effectiveTarget.name || modelName));
                if (mPrefix) providerId = mPrefix[1];
              }
              const prov = providerId ? store.getProviderWithSecret(providerId) : null;
              if (prov?.apiKey && String(prov.apiKey).trim()) {
                effectiveTarget.apiKey = String(prov.apiKey).trim();
                effectiveTarget.encrypted = false;
              }
            }
            const probeRes = await probeModelEndpoint(effectiveTarget, { timeoutMs: body.timeoutMs });
            { send(200, probeRes); return true; }
          }
          if (sub === '/native/clean-demos' && req.method === 'POST') {
            const result = store.cleanDemoModels();
            const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
            { send(200, { ok: true, ...(typeof result === 'object' ? result : {}), result, refresh, state: buildState() }); return true; }
          }
          if (sub === '/native/clear-all' && req.method === 'POST') {
            // 一键清空挂载：默认全量清空（备份后 models 置空）；传 providerId 则只清该渠道
            const raw = store.readCustomModelsRaw() || { models: [] };
            const arr = Array.isArray(raw.models) ? raw.models : [];
            const ts = new Date().toISOString().replace(/[:.]/g, '-');
            const backupPath = store.customModelsPath + '.bak.' + ts;
            try { copyFileSync(store.customModelsPath, backupPath); } catch {}
            // 保留最近 5 份备份
            try {
              const dir = join(store.customModelsPath, '..');
              const base = store.customModelsPath.split(/[\\/]/).pop();
              const olds = readdirSync(dir).filter(f => f.startsWith(base + '.bak.')).sort().reverse();
              for (const f of olds.slice(5)) { try { unlinkSync(join(dir, f)); } catch {} }
            } catch {}
            let kept, removed;
            const pidFilter = String(body.providerId || '').trim();
            if (pidFilter) {
              const prefix = 'models/' + pidFilter + '/';
              kept = arr.filter(m => {
                const mpid = String(m?._orbitProviderId || '').trim();
                if (mpid && mpid === pidFilter) return false;
                if (!mpid && String(m?.name || '').startsWith(prefix)) return false;
                return true;
              });
            } else {
              kept = [];
            }
            removed = arr.length - kept.length;
            const tmpPath = store.customModelsPath + '.tmp.' + process.pid;
            writeFileSync(tmpPath, JSON.stringify({ ...raw, models: kept }, null, 2), 'utf8');
            renameSync(tmpPath, store.customModelsPath);
            const refresh = await store.refreshAntigravityModels().catch(() => ({ refreshed: false }));
            { send(200, { ok: true, removed, remaining: kept.length, backupPath, refresh, state: buildState() }); return true; }
          }
          if (sub === '/native/refresh' && req.method === 'POST') {
            const refresh = await store.refreshAntigravityModels();
            { send(200, { ok: true, refresh, state: buildState() }); return true; }
          }
          if (sub === '/open-custom-models' && req.method === 'POST') {
            const target = store.customModelsPath;
            if (process.platform === 'win32' && existsSync(target)) {
              const { spawn } = await import('node:child_process');
              spawn('explorer.exe', [`/select,${target}`], { detached: true, stdio: 'ignore' }).unref();
            }
            { send(200, { ok: true, path: target }); return true; }
          }
          { send(404, { error: `unknown orbit endpoint: ${sub}` }); return true; }
        } catch (e) {
          { send(500, { error: `orbit store error: ${e.message}` }); return true; }
        }
      }
    return true;
  };
}
