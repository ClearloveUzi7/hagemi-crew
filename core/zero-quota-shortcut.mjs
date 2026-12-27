/**
 * core/zero-quota-shortcut.mjs — Wave 1 (v2.6.0): 零额度 PreInvocation 快捷查询钩子
 *
 * 严格匹配 `#ledger` / `#quota` / `#usage`（可选 `24h|7d|30d|all`），只读本地账本与额度快照，
 * 直接通过 PreInvocationHookResult 的 `metadata.user_markdown` + `terminationBehavior: "terminate"` 秒回结果，
 * 0 模型调用、0 Token 消耗。任何异常一律 fail-open 输出 `{}`。
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { readUnifiedTranscriptLedger } from "./transcript-ledger.mjs";
import { readQuotaSnapshot } from "./host-quota.mjs";

const CMD_RE = /^#(ledger|quota|usage)(?:\s+(24h|7d|30d|all))?$/i;

function readStdin() {
  return new Promise((resolveStdin) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => { data += chunk; });
    process.stdin.on("end", () => resolveStdin(data));
    process.stdin.on("error", () => resolveStdin(""));
  });
}

function stripUserRequestWrapper(raw) {
  const s = String(raw || "").trim();
  const m = s.match(/^<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>$/i);
  return (m ? m[1] : s).trim();
}

function fmtTok(n) {
  const v = Number(n) || 0;
  if (v >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `${(v / 1e3).toFixed(1)}k`;
  return String(Math.round(v));
}

function readJsonSafe(fp, fallback) {
  try {
    if (!existsSync(fp)) return fallback;
    return JSON.parse(String(readFileSync(fp, "utf8")).replace(/^\uFEFF/, ""));
  } catch {
    return fallback;
  }
}

function readMainProxyEntries(dataDir) {
  const fp = join(dataDir, "main-session-usage.jsonl");
  if (!existsSync(fp)) return [];
  const out = [];
  try {
    const lines = readFileSync(fp, "utf8").split(/\r?\n/);
    for (const ln of lines) {
      const t = ln.trim();
      if (!t) continue;
      try {
        const e = JSON.parse(t);
        if (e && typeof e === "object" && Number(e.ts || e.timestamp) > 0) out.push(e);
      } catch { /* skip */ }
    }
  } catch { /* ignore */ }
  return out;
}

function paceLabel(p) {
  if (!p) return "无刻度";
  const sign = p.deltaPct > 0 ? "+" : "";
  if (p.status === "ahead") return `富裕 ${sign}${p.deltaPct}%`;
  if (p.status === "behind") return `偏快 ${p.deltaPct}%`;
  return "匀速";
}

function buildMarkdown({ cmd, range, unified, analyticsLedger, quotaSnap }) {
  const now = Date.now();
  const sinceMs = range === "24h"
    ? now - 86400 * 1000
    : (range === "7d" ? now - 7 * 86400 * 1000 : (range === "30d" ? now - 30 * 86400 * 1000 : 0));

  const reqs = (unified.requests || []).filter((r) => !sinceMs || r.ts >= sinceMs);
  let extTok = 0;
  let extCached = 0;
  let extPrompt = 0;
  let extSaved = 0;
  let extCount = 0;
  let nativeTok = 0;
  let nativeCount = 0;
  let drops = 0;
  let changes = 0;
  let compactions = 0;

  for (const r of reqs) {
    if (r.isExternal) {
      extCount += 1;
      extTok += r.totalTokens || 0;
      extPrompt += r.promptTokens || 0;
      extCached += r.cacheReadTokens || 0;
      extSaved += r.savedMainTokens || 0;
    } else {
      nativeCount += 1;
      nativeTok += r.totalTokens || 0;
    }
    if (r.flags?.shortIntervalCacheDrop) drops += 1;
    if (r.flags?.modelChanged) changes += 1;
    if (r.flags?.compactionBefore) compactions += 1;
  }

  const orchSaved = Number(analyticsLedger?.totals?.estimatedSavedMainTokens || 0);
  const orchRuns = Number(analyticsLedger?.totals?.totalRuns || 0);
  const cachePct = extPrompt > 0 ? Math.round((extCached / extPrompt) * 1000) / 10 : 0;

  const lines = [
    `### ⚡ HaGemi 零额度速查 (\`#${cmd}${range ? ` ${range}` : ""}\` · 0 Token 消耗)`,
    "",
    `- **双轨主会话（${range || "all"} · ${unified.mode}）**：外接 \`${extCount}\` 轮（\`${fmtTok(extTok)}\` tok · 缓存命中 \`${cachePct}%\` · 估算省主脑 \`${fmtTok(extSaved)}\` tok）｜原生 \`${nativeCount}\` 轮（\`${fmtTok(nativeTok)}\` tok）`,
    `- **累计外派战绩**：派单 \`${orchRuns}\` 次 · 累计省主脑 \`${fmtTok(orchSaved)}\` tok`,
    `- **异常雷达**：掉缓存断崖 \`${drops}\` · 切模/回退 \`${changes}\` · 压缩事件 \`${compactions}\``,
  ];

  if (quotaSnap && quotaSnap.ok && quotaSnap.snapshot && Array.isArray(quotaSnap.snapshot.groups)) {
    lines.push("", "**宿主额度快照（只读缓存）**：");
    for (const g of quotaSnap.snapshot.groups) {
      const parts = (g.buckets || []).map((b) => {
        const pct = b.remainingPct !== null && b.remainingPct !== undefined ? `${b.remainingPct}%` : "未知";
        return `${b.window || b.name}: **${pct}** (${paceLabel(b.pacing)})`;
      });
      if (parts.length) lines.push(`- ${g.name || "额度分组"}：${parts.join(" · ")}`);
    }
  } else {
    lines.push("", "- **宿主额度快照**：暂无本地缓存（可在控制台「宿主额度」卡片点击一次刷新）。");
  }

  return lines.join("\n");
}

async function main() {
  try {
    const raw = await readStdin();
    if (!raw || !raw.trim()) {
      process.stdout.write("{}\n");
      return;
    }
    const payload = JSON.parse(raw);
    if (Number(payload?.invocationNum ?? 0) !== 0) {
      process.stdout.write("{}\n");
      return;
    }
    const userText = stripUserRequestWrapper(payload?.lastUserInput || "");
    const m = CMD_RE.exec(userText);
    if (!m) {
      process.stdout.write("{}\n");
      return;
    }
    const cmd = m[1].toLowerCase();
    const range = (m[2] || "7d").toLowerCase();

    const home = process.env.USERPROFILE || process.env.HOME || homedir();
    const orchDir = process.env.EXTERNAL_ORCHESTRATOR_DATA_DIR
      ? resolve(process.env.EXTERNAL_ORCHESTRATOR_DATA_DIR)
      : join(home, ".gemini", "external-orchestrator");
    const stituoDir = process.env.STITUO_DATA_DIR
      ? resolve(process.env.STITUO_DATA_DIR)
      : join(home, ".gemini", "stitu-o-studio");
    const brainDir = process.env.HAGEMI_BRAIN_DIR
      ? resolve(process.env.HAGEMI_BRAIN_DIR)
      : join(home, ".gemini", "antigravity", "brain");

    const proxyEntries = readMainProxyEntries(orchDir);
    const unified = readUnifiedTranscriptLedger({
      brainDir,
      dataDir: orchDir,
      maxFiles: 40,
      proxyEntries,
      ttlMs: 0,
    });
    const analyticsLedger = readJsonSafe(join(orchDir, "analytics-ledger.json"), {});
    const quotaSnap = readQuotaSnapshot({ dataDir: stituoDir });
    const markdown = buildMarkdown({ cmd, range, unified, analyticsLedger, quotaSnap });

    process.stdout.write(JSON.stringify({
      injectSteps: [
        {
          systemMessage: {
            systemMessage: "",
            metadata: {
              user_markdown: markdown,
            },
          },
        },
      ],
      terminationBehavior: "terminate",
    }) + "\n");
  } catch {
    process.stdout.write("{}\n");
  }
}

main();
