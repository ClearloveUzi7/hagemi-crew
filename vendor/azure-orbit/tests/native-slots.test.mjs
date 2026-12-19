import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { OrbitStore } from "../lib/orbit-store.mjs";

function makeTmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rmTmp(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf8");
}

test("orbit-store: reclaims oldest stale native slots when the enum pool is full", () => {
  const tmp = makeTmp("orbit-native-slots-");
  try {
    const agyDir = path.join(tmp, "antigravity");
    const customPath = path.join(agyDir, "custom_models.json");
    const identitiesPath = path.join(agyDir, "custom_model_identities.json");
    const activeEntries = [
      { name: "models/prov-a/model-x--low", displayName: "Model X (Low)", reasoningEffort: "low" },
      { name: "models/prov-a/model-x--high", displayName: "Model X (High)", reasoningEffort: "high" },
      { name: "models/prov-b/model-y--low", displayName: "Model Y (Low)", reasoningEffort: "low" },
      { name: "models/prov-b/model-y--high", displayName: "Model Y (High)", reasoningEffort: "high" }
    ];
    writeJson(customPath, { models: activeEntries });

    const reserved = Array.from({ length: 44 }, (_, i) => i);
    const assignments = {};
    let slot = 44;
    for (let i = 0; i < 606; i++) assignments[`models/stale/s-${i}`] = slot++;
    // 44 reserved + 606 stale assignments = 650 used, only 1 slot free for 4 active entries.
    assert.equal(slot, 650);
    writeJson(identitiesPath, { version: 1, assignments, reserved });

    const store = new OrbitStore({ dataDir: path.join(tmp, "orbit"), antigravityDir: agyDir });
    const result = store.syncNativeIdentities();
    assert.equal(result.ok, true);
    assert.deepEqual(result.missing, []);
    assert.ok(result.reclaimed >= 3, `expected at least 3 stale slots reclaimed, got ${result.reclaimed}`);

    const saved = JSON.parse(fs.readFileSync(identitiesPath, "utf8"));
    const activeNames = activeEntries.map((entry) => entry.name);
    for (const name of activeNames) {
      assert.ok(Number.isInteger(saved.assignments[name]), `${name} should have a native slot`);
    }
    const values = Object.values(saved.assignments);
    assert.equal(new Set(values).size, values.length, "assignments must remain unique");
    for (const index of saved.reserved) {
      assert.ok(!values.includes(index), `reserved slot ${index} must not be assigned to a custom model`);
    }
    for (const name of Object.keys(saved.assignments)) {
      if (activeNames.includes(name)) continue;
      assert.ok(name.startsWith("models/stale/"), "only stale assignments may be reclaimed");
    }

    const groups = store.listNativeModels();
    assert.equal(groups.length, 2);
    for (const group of groups) {
      assert.equal(group.entryCount, 2);
      assert.equal(group.slotCount, 2);
      assert.equal(group.nativePickerAvailable, true);
      assert.equal(group.nativeMissingEntries, 0);
    }

    const second = store.syncNativeIdentities();
    assert.equal(second.ok, true);
    assert.equal(second.reclaimed, 0);
  } finally {
    rmTmp(tmp);
  }
});

test("orbit-store: does not invent native identities when the identities file is missing", () => {
  const tmp = makeTmp("orbit-native-missing-");
  try {
    const agyDir = path.join(tmp, "antigravity");
    const customPath = path.join(agyDir, "custom_models.json");
    const identitiesPath = path.join(agyDir, "custom_model_identities.json");
    writeJson(customPath, {
      models: [{ name: "models/prov-a/model-x", displayName: "Model X" }]
    });

    const store = new OrbitStore({ dataDir: path.join(tmp, "orbit"), antigravityDir: agyDir });
    const result = store.syncNativeIdentities();
    assert.equal(result.ok, false);
    assert.equal(result.reason, "no-identities-file");
    assert.equal(fs.existsSync(identitiesPath), false);
  } finally {
    rmTmp(tmp);
  }
});

test("orbit-store: rejects duplicate native slot assignments without overwriting the file", () => {
  const tmp = makeTmp("orbit-native-duplicate-");
  try {
    const agyDir = path.join(tmp, "antigravity");
    const customPath = path.join(agyDir, "custom_models.json");
    const identitiesPath = path.join(agyDir, "custom_model_identities.json");
    writeJson(customPath, {
      models: [
        { name: "models/prov-a/model-x", displayName: "Model X" },
        { name: "models/prov-a/model-y", displayName: "Model Y" }
      ]
    });
    const duplicateState = {
      version: 1,
      assignments: { "models/prov-a/model-x": 100, "models/prov-a/model-y": 100 },
      reserved: [0, 1, 2]
    };
    writeJson(identitiesPath, duplicateState);
    const before = fs.readFileSync(identitiesPath, "utf8");

    const store = new OrbitStore({ dataDir: path.join(tmp, "orbit"), antigravityDir: agyDir });
    const result = store.syncNativeIdentities();
    assert.equal(result.ok, false);
    assert.equal(result.reason, "duplicate-assignments");
    assert.equal(fs.readFileSync(identitiesPath, "utf8"), before);
  } finally {
    rmTmp(tmp);
  }
});

test("orbit-store: mountBatchModels reports mounted models that lack native picker slots", async () => {
  const tmp = makeTmp("orbit-native-hidden-");
  try {
    const agyDir = path.join(tmp, "antigravity");
    const customPath = path.join(agyDir, "custom_models.json");
    const identitiesPath = path.join(agyDir, "custom_model_identities.json");
    writeJson(customPath, { models: [] });
    writeJson(identitiesPath, {
      version: 1,
      assignments: {},
      reserved: Array.from({ length: 651 }, (_, i) => i)
    });

    const store = new OrbitStore({ dataDir: path.join(tmp, "orbit"), antigravityDir: agyDir });
    store.upsertProvider({
      id: "prov-a",
      name: "Prov A",
      protocol: "openai",
      baseUrl: "https://example.invalid/v1",
      models: ["model-x"],
      modelMeta: { "model-x": { contextWindow: 128000, maxOutputTokens: 8192, supportsThinking: false } }
    });
    const res = await store.mountBatchModels({ providerId: "prov-a", modelNames: ["model-x"] });
    assert.equal(res.mountedCount, 1);
    assert.deepEqual(res.hidden, ["models/prov-a/model-x"]);
    assert.equal(res.models[0].nativePickerAvailable, false);
    assert.equal(res.models[0].nativeMissingEntries, 1);
  } finally {
    rmTmp(tmp);
  }
});
