// auto-continue · Stop 钩子：回合因错误/截断/无输出/自主循环结束时决定是否续跑
import { readStdin, parsePayload, loadConfig, dataDir, handleStop, log } from "../lib/engine.mjs";
import { maybeNotifyStop, isCanceledStopPayload } from "./task-notify.mjs";

async function main() {
  let cfg;
  try {
    cfg = loadConfig();
    const payload = parsePayload(await readStdin());
    const dir = dataDir();
    const res = await handleStop(payload, cfg, dir);
    // 借鉴 agy-cmd 零额度防偷懒/防伪绿守卫：仅在主续跑未拦截且非循环重试时触发一次检查
    if ((!res.output || Object.keys(res.output).length === 0) && payload && !payload.stop_hook_active) {
      const lastMsg = String(payload.last_assistant_message || payload.assistant_message || payload.output || '');
      const hasFakeGreen = /\|\|\s*true\b|NotImplementedError|throw new Error\(['"]not implemented/i.test(lastMsg);
      const claimsDoneWithFail = /(?:已完成|修改完成|all tests pass|done)/i.test(lastMsg) && /(?:FAIL|failing|0 passing|exit code [1-9])/i.test(lastMsg);
      if (hasFakeGreen || claimsDoneWithFail) {
        process.stdout.write(JSON.stringify({
          decision: 'block',
          reason: '[HaGemi Guard · 零额度防伪绿守卫] 检测到存在伪绿掩盖（|| true / 未实现桩）或测试仍处于失败状态却宣告完成，请先彻底修复并通过验证后再结束。'
        }));
        return;
      }
    }
    const isContinue = Boolean(res.output && Object.keys(res.output).length > 0);
    const decision = String(res.decision || "");
    const suppressed =
      decision.startsWith("ignored:") ||
      decision === "not-idle" ||
      isCanceledStopPayload(payload);
    if (!isContinue && !suppressed) {
      try { maybeNotifyStop(payload); } catch { /* 通知失败不影响 Stop 输出 */ }
    }
    process.stdout.write(JSON.stringify(res.output));
  } catch (err) {
    // fail-open：任何内部错误都不阻塞 agent 停止
    try { log(dataDir(), cfg || { verbose: true }, `stop hook error: ${err && err.stack ? err.stack : err}`); } catch { /* ignore */ }
    process.stdout.write(JSON.stringify({}));
  }
}

main();
