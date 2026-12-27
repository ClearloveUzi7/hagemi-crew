/**
 * core/credential-vault.mjs — Wave 2 (v2.7.0): 跨平台系统凭据库（零原生编译依赖）
 *
 * 引用协议：vault:provider:<id>
 * - Windows：使用当前用户 DPAPI（ProtectedData CurrentUser）加密落盘至 <dataDir>/vault.dpapi.json，
 *   通过 powershell.exe (shell:false, 环境变量传参，零字符串拼接注入) 加解密。
 * - macOS：security find-generic-password / add-generic-password / delete-generic-password
 * - Linux：secret-tool lookup / store / clear
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

export const VAULT_REF_PREFIX = "vault:";
const SERVICE_NAME = "hagemi-crew-secret";

export function isVaultRef(value) {
  return typeof value === "string" && value.startsWith(VAULT_REF_PREFIX) && value.length > VAULT_REF_PREFIX.length;
}

export function makeProviderVaultRef(providerId) {
  const id = String(providerId || "").trim();
  if (!id) throw new Error("providerId is required for vault reference");
  return `${VAULT_REF_PREFIX}provider:${id}`;
}

export function parseVaultRef(value) {
  if (!isVaultRef(value)) return null;
  const key = value.slice(VAULT_REF_PREFIX.length).trim();
  return key || null;
}

function defaultVaultDir() {
  const home = process.env.USERPROFILE || process.env.HOME || os.homedir();
  return process.env.EXTERNAL_ORCHESTRATOR_DATA_DIR
    ? path.resolve(process.env.EXTERNAL_ORCHESTRATOR_DATA_DIR)
    : path.join(home, ".gemini", "external-orchestrator");
}

function writeJsonAtomicSync(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf8");
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw err;
  }
}

function createWindowsDpapiBackend(dataDir) {
  const vaultFile = path.join(dataDir, "vault.dpapi.json");

  function readStore() {
    if (!fs.existsSync(vaultFile)) return { schema: "hagemi.vault.dpapi/v1", entries: {} };
    try {
      const obj = JSON.parse(fs.readFileSync(vaultFile, "utf8"));
      if (obj && typeof obj === "object" && obj.entries && typeof obj.entries === "object") return obj;
    } catch { /* fallback */ }
    return { schema: "hagemi.vault.dpapi/v1", entries: {} };
  }

  function dpapiProtect(plainText) {
    const cmd = [
      "Add-Type -AssemblyName System.Security;",
      "$b = [System.Text.Encoding]::UTF8.GetBytes($env:HAGEMI_VAULT_INPUT);",
      "$p = [System.Security.Cryptography.ProtectedData]::Protect($b, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);",
      "[Console]::Out.Write([Convert]::ToBase64String($p));",
    ].join(" ");
    return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", cmd], {
      encoding: "utf8",
      windowsHide: true,
      shell: false,
      timeout: 8000,
      env: { ...process.env, HAGEMI_VAULT_INPUT: String(plainText) },
    }).trim();
  }

  function dpapiUnprotect(cipherB64) {
    const cmd = [
      "Add-Type -AssemblyName System.Security;",
      "$b = [Convert]::FromBase64String($env:HAGEMI_VAULT_INPUT);",
      "$u = [System.Security.Cryptography.ProtectedData]::Unprotect($b, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);",
      "[Console]::Out.Write([System.Text.Encoding]::UTF8.GetString($u));",
    ].join(" ");
    return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", cmd], {
      encoding: "utf8",
      windowsHide: true,
      shell: false,
      timeout: 8000,
      env: { ...process.env, HAGEMI_VAULT_INPUT: String(cipherB64) },
    });
  }

  let probed = null;
  function checkAvailable() {
    if (probed !== null) return probed;
    try {
      const cipher = dpapiProtect("hagemi-probe");
      probed = Boolean(cipher && dpapiUnprotect(cipher) === "hagemi-probe");
    } catch {
      probed = false;
    }
    return probed;
  }

  return {
    name: "windows-dpapi",
    get available() { return checkAvailable(); },
    get(key) {
      const store = readStore();
      const enc = store.entries[key];
      if (!enc) return null;
      return dpapiUnprotect(enc);
    },
    set(key, secret) {
      const store = readStore();
      store.entries[key] = dpapiProtect(secret);
      store.updatedAt = new Date().toISOString();
      writeJsonAtomicSync(vaultFile, store);
    },
    del(key) {
      const store = readStore();
      if (!(key in store.entries)) return false;
      delete store.entries[key];
      store.updatedAt = new Date().toISOString();
      writeJsonAtomicSync(vaultFile, store);
      return true;
    },
  };
}

function createMacKeychainBackend() {
  return {
    name: "macos-keychain",
    get available() {
      try {
        execFileSync("security", ["-h"], { stdio: "ignore", timeout: 3000, shell: false });
        return true;
      } catch {
        return false;
      }
    },
    get(key) {
      try {
        return execFileSync("security", ["find-generic-password", "-s", SERVICE_NAME, "-a", key, "-w"], {
          encoding: "utf8",
          timeout: 5000,
          shell: false,
        }).replace(/\r?\n$/, "");
      } catch {
        return null;
      }
    },
    set(key, secret) {
      execFileSync("security", ["add-generic-password", "-U", "-s", SERVICE_NAME, "-a", key, "-w", String(secret)], {
        stdio: "ignore",
        timeout: 5000,
        shell: false,
      });
    },
    del(key) {
      try {
        execFileSync("security", ["delete-generic-password", "-s", SERVICE_NAME, "-a", key], {
          stdio: "ignore",
          timeout: 5000,
          shell: false,
        });
        return true;
      } catch {
        return false;
      }
    },
  };
}

function createLinuxSecretToolBackend() {
  return {
    name: "linux-secret-tool",
    get available() {
      try {
        execFileSync("secret-tool", ["--version"], { stdio: "ignore", timeout: 3000, shell: false });
        return true;
      } catch {
        return false;
      }
    },
    get(key) {
      try {
        return execFileSync("secret-tool", ["lookup", "service", SERVICE_NAME, "account", key], {
          encoding: "utf8",
          timeout: 5000,
          shell: false,
        }).replace(/\r?\n$/, "");
      } catch {
        return null;
      }
    },
    set(key, secret) {
      execFileSync("secret-tool", ["store", "--label", `HaGemi Crew (${key})`, "service", SERVICE_NAME, "account", key], {
        input: String(secret),
        encoding: "utf8",
        timeout: 5000,
        shell: false,
      });
    },
    del(key) {
      try {
        execFileSync("secret-tool", ["clear", "service", SERVICE_NAME, "account", key], {
          stdio: "ignore",
          timeout: 5000,
          shell: false,
        });
        return true;
      } catch {
        return false;
      }
    },
  };
}

export function createCredentialVault({ dataDir = defaultVaultDir(), platform = process.platform, backend = null } = {}) {
  const impl = backend
    || (platform === "win32"
      ? createWindowsDpapiBackend(dataDir)
      : (platform === "darwin" ? createMacKeychainBackend() : createLinuxSecretToolBackend()));

  function probe() {
    try {
      return { backend: impl.name, available: Boolean(impl.available) };
    } catch {
      return { backend: impl.name || "unknown", available: false };
    }
  }

  function normalizeKey(refOrKey) {
    const parsed = parseVaultRef(refOrKey);
    const key = parsed || String(refOrKey || "").trim();
    if (!key) throw new Error("vault key must be non-empty");
    return key;
  }

  return {
    probe,
    getSecret(refOrKey) {
      const key = normalizeKey(refOrKey);
      return impl.get(key);
    },
    setSecret(refOrKey, secret) {
      const key = normalizeKey(refOrKey);
      impl.set(key, String(secret ?? ""));
      return `${VAULT_REF_PREFIX}${key}`;
    },
    deleteSecret(refOrKey) {
      const key = normalizeKey(refOrKey);
      return Boolean(impl.del(key));
    },
  };
}

export function sha256Hex(value) {
  return crypto.createHash("sha256").update(String(value ?? ""), "utf8").digest("hex");
}
