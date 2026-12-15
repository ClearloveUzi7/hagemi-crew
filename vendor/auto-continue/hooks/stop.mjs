// auto-continue · Stop 钩子：回合因错误/截断/无输出/自主循环结束时决定是否续跑
import { readStdin, parsePayload, loadConfig, dataDir, handleStop, log } from "../lib/engine.mjs";

async function main() {
  let cfg;
  try {
    cfg = loadConfig();
    const payload = parsePayload(await readStdin());
    const dir = dataDir();
    const res = await handleStop(payload, cfg, dir);
    process.stdout.write(JSON.stringify(res.output));
  } catch (err) {
    // fail-open：任何内部错误都不阻塞 agent 停止
    try { log(dataDir(), cfg || { verbose: true }, `stop hook error: ${err && err.stack ? err.stack : err}`); } catch { /* ignore */ }
    process.stdout.write(JSON.stringify({}));
  }
}

main();
