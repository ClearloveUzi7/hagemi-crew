// auto-continue · PreInvocation 钩子：处理 /auto-continue 命令（每会话开关、模式、状态）
import {
  readStdin, parsePayload, loadConfig, dataDir, sessionMode, setSessionMode, loadState, saveState, log, ensureDashboardAsync,
} from "../lib/engine.mjs";

const RE = /^\s*\/auto-continue(?:\s+(off|on|loop|default|status))?\s*$/i;

function out(obj) {
  process.stdout.write(JSON.stringify(obj));
}

async function main() {
  try {
    const cfg = loadConfig();
    if (!cfg.enabled) return out({});
    ensureDashboardAsync(); // 兜底：SessionStart 没拉起时，首轮对话前再试一次
    const payload = parsePayload(await readStdin());
    const input = String(payload.lastUserInput || "");
    const m = RE.exec(input);
    if (!m) return out({}); // 快速路径：绝大多数调用在此返回，不读状态文件
    const conv = String(payload.conversationId || "").trim();
    if (!conv) return out({});
    const dir = dataDir();
    const state = loadState(dir);
    const key = `${conv}|${payload.initialNumSteps ?? ""}|${m[0].trim().toLowerCase()}`;
    if (state.handled[key]) return out({}); // 同一条命令在一个回合内只处理一次
    state.handled[key] = Date.now();
    // 只保留最近 50 条已处理记录
    const keys = Object.keys(state.handled);
    if (keys.length > 50) for (const k of keys.slice(0, keys.length - 50)) delete state.handled[k];
    saveState(dir, state);

    const arg = (m[1] || "status").toLowerCase();
    if (arg !== "status") setSessionMode(dir, conv, arg);
    const mode = sessionMode(dir, conv);
    const st = state.conversations[conv] || { count: 0, loopCount: 0, history: [] };
    const modeZh = { default: `跟随默认（${cfg.resumeCompletedTurns ? "自主循环" : "仅故障恢复"}）`, off: "关闭", loop: "自主循环" }[mode];
    const summary =
      `用户执行了 /auto-continue ${arg}。本会话自动继续模式现为：${modeZh}。` +
      `本会话已续跑 ${st.count} 次（上限 ${cfg.maxConsecutive}），自主循环 ${st.loopCount || 0} 轮。` +
      `可用命令：/auto-continue off（本会话关闭）、/auto-continue on（恢复默认）、/auto-continue loop（本会话自主循环）、/auto-continue status。`;
    const instruction =
      arg === "status"
        ? "请用一两句话向用户复述上述状态，不要做其他事。"
        : "这是一条插件命令，不是任务。请用一句话确认模式已切换，不要做其他事。";
    log(dir, cfg, `command conv=${conv} arg=${arg} mode=${mode}`);
    out({ injectSteps: [{ systemMessage: { systemMessage: `${summary}\n${instruction}` } }] });
  } catch {
    out({});
  }
}

main();
