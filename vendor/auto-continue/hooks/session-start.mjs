// auto-continue · SessionStart 钩子：注入一条简短提示，让模型知道 /auto-continue 命令与续跑消息的来源
import { readStdin, parsePayload, loadConfig, sessionMode, dataDir, ensureDashboardAsync } from "../lib/engine.mjs";

async function main() {
  try {
    const cfg = loadConfig();
    const payload = parsePayload(await readStdin());
    ensureDashboardAsync(); // 让工具栏 ↻ 按钮 / MCP 工具随时可用
    if (!cfg.enabled || !cfg.injectSessionHint) return out({});
    const conv = String(payload.conversationId || "").trim();
    const mode = conv ? sessionMode(dataDir(), conv) : "default";
    const loop = mode === "loop" || (mode === "default" && cfg.resumeCompletedTurns);
    const text =
      `[auto-continue 插件已启用] 本会话模式：${mode === "off" ? "关闭" : loop ? "自主循环" : "仅故障恢复"}。` +
      `回合因临时性错误、输出截断或无可见输出而中断时，系统会自动注入以 "[auto-continue]" 开头的续跑消息，请从中断处直接继续；续跑前先核实上一步工具是否已执行，不要重复有副作用的操作。` +
      (cfg.loopStopMarker ? `自主循环时，任务完成并验证后请单独一行写出 ${cfg.loopStopMarker}。` : "") +
      `用户可用 /auto-continue off|on|loop|status 切换本会话模式。`;
    out({ injectSteps: [{ systemMessage: { systemMessage: text } }] });
  } catch {
    out({});
  }
}

function out(obj) {
  process.stdout.write(JSON.stringify(obj));
}

main();
