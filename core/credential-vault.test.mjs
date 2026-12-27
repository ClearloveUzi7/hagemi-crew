import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { containsSensitiveSecret, redactSensitiveText, redactObjectSecrets } from "./sensitive-text.mjs";
import { createCredentialVault, isVaultRef, makeProviderVaultRef } from "./credential-vault.mjs";
import { OrchestratorStore } from "../vendor/external-orchestrator/lib/store.mjs";

function createMemoryVaultBackend({ corruptReadback = false } = {}) {
  const map = new Map();
  return {
    name: "mock-memory-vault",
    available: true,
    get(key) {
      if (!map.has(key)) return null;
      return corruptReadback ? "corrupted-value" : map.get(key);
    },
    set(key, secret) { map.set(key, secret); },
    del(key) { return map.delete(key); },
  };
}

test("sensitive-text detects and redacts API keys, tokens, and nested objects", () => {
  const sample = "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.abcdef1234567890 key=sk-test1234567890abcdef";
  assert.equal(containsSensitiveSecret(sample), true);
  const redacted = redactSensitiveText(sample);
  assert.doesNotMatch(redacted, /sk-test1234567890abcdef/);
  assert.match(redacted, /\[REDACTED\]/);

  const obj = redactObjectSecrets({
    name: "p1",
    apiKey: "sk-secret1234567890abcdef",
    vaultKey: "vault:provider:p1",
    nested: { authorization: "Bearer token1234567890abcdef" },
  });
  assert.equal(obj.apiKey, "[REDACTED]");
  assert.equal(obj.vaultKey, "vault:provider:p1");
  assert.equal(obj.nested.authorization, "[REDACTED]");
});

test("OrchestratorStore.migrateKeysToVault backs up, verifies SHA-256 readback, resolves vault refs, and aborts on mismatch", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hc-vault-"));
  try {
    const store = new OrchestratorStore(dir);
    store.upsertProvider({
      id: "demo-p1",
      name: "Demo",
      protocol: "openai",
      baseUrl: "https://api.example.com/v1",
      apiKey: "sk-demo-plaintext-1234567890",
      models: ["gpt-4o-mini"],
    });

    // Corrupt readback must abort without modifying config.json
    const badVault = createCredentialVault({ dataDir: dir, backend: createMemoryVaultBackend({ corruptReadback: true }) });
    const badRes = store.migrateKeysToVault(badVault);
    assert.equal(badRes.ok, false);
    assert.match(badRes.error, /SHA-256/);
    assert.equal(store.readRawConfig().providers.find((p) => p.id === "demo-p1").apiKey, "sk-demo-plaintext-1234567890");

    // Healthy vault migrates cleanly and resolves transparently
    const okVault = createCredentialVault({ dataDir: dir, backend: createMemoryVaultBackend() });
    const okRes = store.migrateKeysToVault(okVault);
    assert.equal(okRes.ok, true);
    assert.equal(okRes.migrated, 1);
    assert.equal(fs.existsSync(okRes.backupPath), true);

    const rawAfter = store.readRawConfig().providers.find((p) => p.id === "demo-p1");
    assert.equal(isVaultRef(rawAfter.apiKey), true);
    assert.equal(rawAfter.apiKey, makeProviderVaultRef("demo-p1"));

    const pub = store.getPublicConfig().providers.find((p) => p.id === "demo-p1");
    assert.equal(pub.secretStorage, "vault");

    const resolved = store.getProviderWithSecret("demo-p1", okVault);
    assert.equal(resolved.apiKey, "sk-demo-plaintext-1234567890");

    const exported = store.exportSanitizedConfig();
    assert.doesNotMatch(JSON.stringify(exported), /sk-demo-plaintext/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
