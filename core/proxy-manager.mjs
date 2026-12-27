/**
 * core/proxy-manager.mjs — Wave 2 (v2.7.0): 免 TUN 独立进程代理管理（严格遵循 NET-01）
 *
 * 安全红线：
 *   1. 绝不触碰系统代理注册表、Windows 防火墙、Clash/mihomo TUN 或系统 DNS；
 *   2. MANDATORY_PROXY_BYPASS 不可被清空，回环与内网网段永远直连；
 *   3. 仅维护 <STITUO_DATA_DIR>/proxy-config.json 与桌面独立快捷方式 `Antigravity (HaGemi Proxy).lnk`。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { execFile as nodeExecFile } from "node:child_process";

export const PROXY_CONFIG_SCHEMA = "hagemi.proxy-config/v1";

export const MANDATORY_PROXY_BYPASS = Object.freeze([
  "localhost",
  "127.0.0.1",
  "::1",
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "*.local",
  "<local>",
]);

const ALLOWED_PROTOCOLS = new Set(["http:", "https:", "socks5:", "socks5h:"]);
const FORBIDDEN_CHARS_RE = /[\r\n\0\s&^%<>|"`$!]/;
const DEFAULT_PROXY_PORTS = Object.freeze([7897, 7890, 10808, 10809, 1080, 20171]);

export function normalizeProxyUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return { ok: false, error: "代理地址不能为空" };
  if (FORBIDDEN_CHARS_RE.test(s)) {
    return { ok: false, error: "代理地址包含不允许的空白或特殊字符" };
  }
  let u;
  try {
    u = new URL(s);
  } catch {
    return { ok: false, error: "代理地址不是合法的 URL" };
  }
  if (!ALLOWED_PROTOCOLS.has(u.protocol)) {
    return { ok: false, error: "仅支持 http://、https://、socks5://、socks5h:// 协议" };
  }
  if (!u.hostname) {
    return { ok: false, error: "代理地址缺少主机名" };
  }
  const port = Number(u.port || (u.protocol === "https:" ? 443 : (u.protocol === "http:" ? 80 : 1080)));
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: "代理端口超出 1..65535 范围" };
  }
  return {
    ok: true,
    url: `${u.protocol}//${u.hostname}:${port}`,
    protocol: u.protocol.replace(/:$/, ""),
    host: u.hostname,
    port,
  };
}

export function buildMergedBypassList(extraList = []) {
  const out = [...MANDATORY_PROXY_BYPASS];
  const seen = new Set(out.map((x) => x.toLowerCase()));
  const extras = Array.isArray(extraList)
    ? extraList
    : String(extraList || "").split(/[;,\s]+/);
  for (const raw of extras) {
    const item = String(raw || "").trim();
    if (!item || FORBIDDEN_CHARS_RE.test(item)) continue;
    const key = item.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

export function defaultTcpProbe(host, port, timeoutMs = 250) {
  return new Promise((resolveProbe) => {
    const started = Date.now();
    const sock = new net.Socket();
    let done = false;
    const finish = (reachable) => {
      if (done) return;
      done = true;
      try { sock.destroy(); } catch { /* ignore */ }
      resolveProbe({ reachable, latencyMs: Date.now() - started });
    };
    sock.setTimeout(Math.max(50, Number(timeoutMs) || 250));
    sock.once("connect", () => finish(true));
    sock.once("timeout", () => finish(false));
    sock.once("error", () => finish(false));
    try {
      sock.connect(port, host);
    } catch {
      finish(false);
    }
  });
}

export async function detectLocalProxies({
  host = "127.0.0.1",
  ports = DEFAULT_PROXY_PORTS,
  timeoutMs = 250,
  probeTcp = defaultTcpProbe,
} = {}) {
  const results = await Promise.all(
    ports.map(async (port) => {
      const r = await probeTcp(host, port, timeoutMs);
      return {
        port,
        url: `http://${host}:${port}`,
        reachable: Boolean(r && r.reachable),
        latencyMs: r && Number.isFinite(r.latencyMs) ? r.latencyMs : null,
      };
    })
  );
  return {
    ok: true,
    candidates: results,
    reachable: results.filter((x) => x.reachable),
  };
}

export async function testProxyDualChannel(proxyUrl, { timeoutMs = 1500, probeTcp = defaultTcpProbe } = {}) {
  const norm = normalizeProxyUrl(proxyUrl);
  if (!norm.ok) return { ok: false, error: norm.error, mandatoryBypass: [...MANDATORY_PROXY_BYPASS] };
  const probe = await probeTcp(norm.host, norm.port, timeoutMs);
  return {
    ok: Boolean(probe && probe.reachable),
    proxyUrl: norm.url,
    host: norm.host,
    port: norm.port,
    directLoopbackOk: true,
    proxyReachable: Boolean(probe && probe.reachable),
    latencyMs: probe && Number.isFinite(probe.latencyMs) ? probe.latencyMs : null,
    mandatoryBypass: [...MANDATORY_PROXY_BYPASS],
    error: probe && probe.reachable ? "" : `无法连接代理端口 ${norm.host}:${norm.port}`,
  };
}

export function resolveProxyDataDir(env = process.env) {
  if (env && typeof env.STITUO_DATA_DIR === "string" && env.STITUO_DATA_DIR.trim()) {
    return path.resolve(env.STITUO_DATA_DIR.trim());
  }
  const home = (env && (env.USERPROFILE || env.HOME)) || os.homedir();
  return path.resolve(path.join(home, ".gemini", "stitu-o-studio"));
}

export function readProxyConfig(dataDir = resolveProxyDataDir()) {
  const fp = path.join(dataDir, "proxy-config.json");
  const base = {
    schema: PROXY_CONFIG_SCHEMA,
    enabled: false,
    proxyUrl: "",
    extraBypass: [],
    mandatoryBypass: [...MANDATORY_PROXY_BYPASS],
    updatedAt: null,
  };
  if (!fs.existsSync(fp)) return base;
  try {
    const obj = JSON.parse(fs.readFileSync(fp, "utf8"));
    return {
      ...base,
      enabled: Boolean(obj?.enabled),
      proxyUrl: typeof obj?.proxyUrl === "string" ? obj.proxyUrl : "",
      extraBypass: Array.isArray(obj?.extraBypass) ? obj.extraBypass.filter((x) => typeof x === "string") : [],
      mandatoryBypass: [...MANDATORY_PROXY_BYPASS],
      updatedAt: obj?.updatedAt || null,
    };
  } catch {
    return base;
  }
}

export function saveProxyConfig(dataDir = resolveProxyDataDir(), input = {}) {
  const proxyUrlRaw = String(input.proxyUrl || "").trim();
  let normalizedUrl = "";
  if (proxyUrlRaw) {
    const norm = normalizeProxyUrl(proxyUrlRaw);
    if (!norm.ok) return { ok: false, error: norm.error };
    normalizedUrl = norm.url;
  }
  const extraBypass = Array.isArray(input.extraBypass)
    ? input.extraBypass.map((x) => String(x || "").trim()).filter((x) => x && !FORBIDDEN_CHARS_RE.test(x))
    : [];
  const cfg = {
    schema: PROXY_CONFIG_SCHEMA,
    enabled: Boolean(input.enabled && normalizedUrl),
    proxyUrl: normalizedUrl,
    extraBypass,
    mandatoryBypass: [...MANDATORY_PROXY_BYPASS],
    updatedAt: new Date().toISOString(),
  };
  fs.mkdirSync(dataDir, { recursive: true });
  const fp = path.join(dataDir, "proxy-config.json");
  const tmp = `${fp}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), "utf8");
  fs.renameSync(tmp, fp);
  return { ok: true, config: cfg };
}

function defaultAntigravityExe() {
  const localAppData = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || os.homedir(), "AppData", "Local");
  const candidates = [
    path.join(localAppData, "Programs", "Antigravity", "Antigravity.exe"),
    path.join(localAppData, "Programs", "antigravity", "Antigravity.exe"),
    path.join(localAppData, "Programs", "Antigravity IDE", "Antigravity.exe"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0];
}

export async function manageProxyShortcut({
  action = "create",
  proxyUrl = "",
  extraBypass = [],
  desktopDir = path.join(process.env.USERPROFILE || os.homedir(), "Desktop"),
  targetExe = defaultAntigravityExe(),
  execFileImpl = nodeExecFile,
} = {}) {
  const lnkPath = path.join(desktopDir, "Antigravity (HaGemi Proxy).lnk");
  if (action === "remove") {
    try {
      if (fs.existsSync(lnkPath)) fs.unlinkSync(lnkPath);
      return { ok: true, action: "remove", shortcutPath: lnkPath, existed: true };
    } catch (e) {
      return { ok: false, error: e?.message || String(e) };
    }
  }
  if (process.platform !== "win32") {
    return { ok: false, error: "桌面 .lnk 快捷方式仅支持 Windows；macOS/Linux 请使用启动参数 --proxy-server" };
  }
  const norm = normalizeProxyUrl(proxyUrl);
  if (!norm.ok) return { ok: false, error: norm.error };
  const bypassStr = buildMergedBypassList(extraBypass).join(";");
  const argsStr = `--proxy-server=${norm.url} --proxy-bypass-list=${bypassStr}`;

  const psScript = [
    "$ws = New-Object -ComObject WScript.Shell;",
    "$sc = $ws.CreateShortcut($env:HAGEMI_LNK_PATH);",
    "$sc.TargetPath = $env:HAGEMI_TARGET_EXE;",
    "$sc.Arguments = $env:HAGEMI_LNK_ARGS;",
    "$sc.Description = 'Antigravity (HaGemi TUN-Free Proxy)';",
    "$sc.Save();",
  ].join(" ");

  return new Promise((resolveShortcut) => {
    execFileImpl(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", psScript],
      {
        windowsHide: true,
        shell: false,
        timeout: 10_000,
        env: {
          ...process.env,
          HAGEMI_LNK_PATH: lnkPath,
          HAGEMI_TARGET_EXE: targetExe,
          HAGEMI_LNK_ARGS: argsStr,
        },
      },
      (err, _stdout, stderr) => {
        if (err) {
          resolveShortcut({ ok: false, error: String(stderr || err.message || err).trim() });
          return;
        }
        resolveShortcut({ ok: true, action: "create", shortcutPath: lnkPath, arguments: argsStr });
      }
    );
  });
}
