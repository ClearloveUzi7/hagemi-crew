// auto-continue · PostInvocation 钩子：循环守卫（原地打转时注入提示让模型换方式）
import {
  readStdin, parsePayload, loadConfig, dataDir, readTranscript, resolveTranscriptPath, detectLoop,
  fill, loadState, saveState, log, userKeyOf,
} from "../lib/engine.mjs";

function out(obj) {
  process.stdout.write(JSON.stringify(obj));
}

async function main() {
  try {
    const cfg = loadConfig();
    const payload = parsePayload(await readStdin());
    if (!cfg.enabled || !cfg.loopGuard) return out({});
    const conv = String(payload.conversationId || "").trim();
    if (!conv) return out({});
    const dir = dataDir();
    const state = loadState(dir);
    const st = (state.conversations[conv] ||= { count: 0, loopCount: 0, lastUserKey: "", lastContinueAt: 0, history: [] });
    const entries = readTranscript(resolveTranscriptPath(payload, cfg));
    const hit = detectLoop(entries, cfg);
    if (!hit) return out({});
    // 同一次打转只提醒一次，间隔 loopGuardRewarnAfter 步后再提醒；用户发过新消息则重新计数
    const stepNow = entries.length;
    const userKey = userKeyOf(entries);
    if (userKey && userKey !== st.lastUserKey) { st.lastLoopWarnAt = 0; st.lastUserKey = userKey; }
    if (st.lastLoopWarnAt && stepNow >= st.lastLoopWarnAt && stepNow - st.lastLoopWarnAt < Math.max(1, cfg.loopGuardRewarnAfter)) return out({});
    if (stepNow < st.lastLoopWarnAt) st.lastLoopWarnAt = 0;
    st.lastLoopWarnAt = stepNow;
    st.loopWarnings = (st.loopWarnings || 0) + 1;
    saveState(dir, state);
    log(dir, cfg, `loop guard conv=${conv} type=${hit.type} tool=${hit.tool || ""}`);
    const text = hit.type === "tool" ? fill(cfg.loopText, { tool: hit.tool }) : fill(cfg.loopTextRepeat, { count: hit.count });
    out({ injectSteps: [{ systemMessage: { systemMessage: text } }] });
  } catch {
    out({});
  }
}

main();
