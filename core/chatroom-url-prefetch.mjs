// core/chatroom-url-prefetch.mjs — 聊天室开麦前通用 URL 预读（零外部依赖 + SSRF 防护）
import dns from "node:dns/promises";
import net from "node:net";

const MAX_URLS_PER_MSG = 2;
const FETCH_TIMEOUT_MS = 6000;
const MAX_RAW_BYTES = 512 * 1024;
const MAX_CHARS_PER_URL = 1500;
const MAX_TOTAL_CHARS = 3000;
const UA = "HaGemiCrew-ChatroomPrefetch/1.0 (+https://github.com/ClearloveUzi7/hagemi-crew)";

export function extractPublicUrls(text, maxUrls = MAX_URLS_PER_MSG) {
  const raw = String(text || "");
  const matches = raw.match(/https?:\/\/[^\s<>"'`）)】》」』，。；！？、]+/gi) || [];
  const seen = new Set();
  const out = [];
  for (let u of matches) {
    u = u.replace(/[.,;:!?)\]}]+$/, "");
    try {
      const parsed = new URL(u);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      const key = parsed.href;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(key);
      if (out.length >= maxUrls) break;
    } catch {}
  }
  return out;
}

export function isPrivateIp(ip) {
  if (!ip) return true;
  if (net.isIPv4(ip)) {
    const p = ip.split(".").map(Number);
    if (p[0] === 10 || p[0] === 127 || p[0] === 0) return true;
    if (p[0] === 169 && p[1] === 254) return true; // 云元数据 / 链路本地
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true; // CGNAT
    return false;
  }
  if (net.isIPv6(ip)) {
    const low = ip.toLowerCase();
    return low === "::1" || low === "::" || low.startsWith("fc") || low.startsWith("fd")
      || low.startsWith("fe80") || low.startsWith("::ffff:127.") || low.startsWith("::ffff:10.")
      || low.startsWith("::ffff:192.168.") || low.startsWith("::ffff:169.254.");
  }
  return true;
}

export async function assertSafePublicUrl(rawUrl) {
  const u = new URL(rawUrl);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("unsupported protocol");
  const host = u.hostname.toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error("blocked local host");
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error("blocked private IP");
    return u;
  }
  const addrs = await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) {
    throw new Error("blocked private DNS target");
  }
  return u;
}

async function readBounded(res) {
  const ct = String(res.headers.get("content-type") || "").toLowerCase();
  if (/^(image|video|audio|font)\//i.test(ct) || ct.includes("octet-stream")) {
    throw new Error(`binary content (${ct.split(";")[0]})`);
  }
  const reader = res.body?.getReader?.();
  if (!reader) return { ct, text: (await res.text()).slice(0, MAX_RAW_BYTES) };
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    chunks.push(value);
    if (total >= MAX_RAW_BYTES) {
      try { reader.cancel(); } catch {}
      break;
    }
  }
  return { ct, text: Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8") };
}

async function safeFetchText(rawUrl, timeoutMs = FETCH_TIMEOUT_MS) {
  await assertSafePublicUrl(rawUrl);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(rawUrl, {
      method: "GET",
      redirect: "manual", // 禁止静默重定向到内网
      headers: { "User-Agent": UA, Accept: "text/html,text/plain,text/markdown,application/json;q=0.9,*/*;q=0.5" },
      signal: ctrl.signal,
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) throw new Error(`HTTP ${res.status}`);
      const nextUrl = new URL(loc, rawUrl).href;
      await assertSafePublicUrl(nextUrl);
      const res2 = await fetch(nextUrl, {
        method: "GET",
        redirect: "manual",
        headers: { "User-Agent": UA, Accept: "text/html,text/plain,text/markdown,application/json;q=0.9,*/*;q=0.5" },
        signal: ctrl.signal,
      });
      if (!res2.ok) throw new Error(`HTTP ${res2.status}`);
      return await readBounded(res2);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await readBounded(res);
  } finally {
    clearTimeout(timer);
  }
}

export function stripHtmlToText(html) {
  const raw = String(html || "");
  const titleM = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const descM = raw.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)
    || raw.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["']/i);
  const title = titleM ? titleM[1].replace(/\s+/g, " ").trim() : "";
  const desc = descM ? descM[1].replace(/\s+/g, " ").trim() : "";
  const body = raw
    .replace(/<(script|style|noscript|svg|nav|footer|header|aside)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"')
    .replace(/\s+/g, " ")
    .trim();
  const parts = [];
  if (title) parts.push(`标题：${title}`);
  if (desc) parts.push(`摘要：${desc}`);
  if (body) parts.push(`正文节选：${body}`);
  return parts.join("\n");
}

async function fetchGithubFile(owner, repo, br, filePath, timeoutMs = 4000) {
  // Prefer jsDelivr (avoids raw.githubusercontent.com DNS issues on some networks), fallback to raw
  const candidates = [
    `https://cdn.jsdelivr.net/gh/${owner}/${repo}@${br}/${filePath}`,
    `https://raw.githubusercontent.com/${owner}/${repo}/${br}/${filePath}`,
  ];
  for (const url of candidates) {
    try {
      const r = await safeFetchText(url, timeoutMs);
      if (r.text && r.text.trim()) return r.text;
    } catch {}
  }
  return "";
}

async function fetchGithubRepoSummary(owner, repo) {
  const lines = [`来源：GitHub 仓库 ${owner}/${repo}`];
  try {
    const meta = await safeFetchText(`https://ungh.cc/repos/${owner}/${repo}`, 4500);
    const j = JSON.parse(meta.text)?.repo || {};
    if (j.description) lines.push(`简介：${j.description}`);
    const stats = [
      j.stars != null ? `Stars: ${j.stars}` : "",
      j.defaultBranch ? `默认分支: ${j.defaultBranch}` : "",
      j.pushedAt ? `最近提交: ${String(j.pushedAt).slice(0, 10)}` : "",
    ].filter(Boolean);
    if (stats.length) lines.push(stats.join(" · "));
  } catch {}
  for (const br of ["main", "master"]) {
    const pkgText = await fetchGithubFile(owner, repo, br, "package.json", 3500);
    if (pkgText) {
      try {
        const j = JSON.parse(pkgText);
        const deps = Object.keys(j.dependencies || {});
        lines.push(`package.json：${j.name || repo}@${j.version || "?"}，运行时依赖 ${deps.length} 个${deps.length ? `（${deps.slice(0, 8).join(", ")}）` : "（零第三方依赖）"}`);
        break;
      } catch {}
    }
  }
  for (const br of ["main", "master"]) {
    for (const name of ["README.zh-CN.md", "README.md"]) {
      const rdText = await fetchGithubFile(owner, repo, br, name, 4500);
      if (rdText) {
        const clean = rdText.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/<[^>]+>/g, " ").replace(/\n{3,}/g, "\n\n").trim();
        lines.push(`README 节选：\n${clean.slice(0, 1100)}`);
        return lines.join("\n");
      }
    }
  }
  return lines.join("\n");
}

export async function prefetchUrlsFromText(text, { sanitize = (s) => s } = {}) {
  const urls = extractPublicUrls(text);
  if (!urls.length) return { items: [], contextBlock: "" };
  const items = [];
  const blocks = [];
  let used = 0;

  for (const u of urls) {
    try {
      const parsed = new URL(u);
      const gh = parsed.hostname === "github.com"
        ? parsed.pathname.match(/^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:\/?$)/)
        : null;
      let summary = "";
      if (gh) {
        summary = await fetchGithubRepoSummary(gh[1], gh[2].replace(/\.git$/, ""));
      } else {
        const { ct, text: body } = await safeFetchText(u);
        summary = ct.includes("html") ? stripHtmlToText(body) : body.trim();
      }
      summary = sanitize(summary).slice(0, MAX_CHARS_PER_URL);
      items.push({ url: u, ok: true, chars: summary.length });
      if (used < MAX_TOTAL_CHARS) {
        const chunk = `### 网页预读：${u}\n${summary}`.slice(0, MAX_TOTAL_CHARS - used);
        blocks.push(chunk);
        used += chunk.length;
      }
    } catch (e) {
      const reason = e?.name === "AbortError" ? "请求超时" : (e?.message || "无法访问");
      items.push({ url: u, ok: false, error: reason });
      blocks.push(`### 网页预读失败：${u}\n原因：${reason}（严禁编造该网页内容，如缺关键事实请标注 [缺事实] 并要求群主补充）`);
    }
  }
  return {
    items,
    contextBlock: blocks.length ? `【本轮系统预读的公开网页事实（全员共享，优先以此为准）】\n${blocks.join("\n\n")}` : "",
  };
}
