/**
 * core/host-quota.test.mjs — P1-5 宿主 5h/每周额度：解析、缓存、手动刷新与 REST 路由单测
 * 覆盖：真实形状解析、只读缓存绝不触发 CLI、刷新成功/失败保留旧快照、超时/缺 CLI/坏 JSON、
 *       并发刷新合并、/api/host-quota 路由路径与方法边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  HOST_QUOTA_SCHEMA,
  parseUsageJson,
  readQuotaSnapshot,
  writeQuotaSnapshot,
  createHostQuotaService,
  quotaSnapshotPath,
  computeQuotaPacing,
  attachSnapshotPacing,
} from "./host-quota.mjs";
import { createHostQuotaRoutes } from "./routes/host-quota.mjs";

const SCRATCH_ROOT = path.join(process.cwd(), "scratch");

function mkTmp(prefix = "hc-host-quota-") {
  fs.mkdirSync(SCRATCH_ROOT, { recursive: true });
  return fs.mkdtempSync(path.join(SCRATCH_ROOT, prefix));
}

// 与 2026-12-21 实测 `agy usage --json` 同形状的夹具（数值取自 scratch/agy-usage.json）。
const USAGE_FIXTURE = {
  conversation_id: "",
  status: "SUCCESS",
  response: "Gemini Models\tWeekly Limit Remaining\t90%\t2026-12-27T06:42:15Z\n",
  duration_seconds: 0,
  num_turns: 0,
  command: {
    name: "usage",
    data: {
      description: "Within each group, models share a weekly limit and a 5-hour limit.",
      groups: [
        {
          name: "Gemini Models",
          description: "Models within this group: Gemini Neon, Gemini Carbon",
          buckets: [
            { id: "gemini-weekly", name: "Weekly Limit Remaining", description: "refresh in 5 days", window: "weekly", remaining_fraction: 0.9008955955505371, reset_time: "2026-12-27T06:42:15Z" },
            { id: "gemini-5h", name: "Five Hour Limit Remaining", description: "refresh in 4 hours", window: "5h", remaining_fraction: 0.971813440322876, reset_time: "2026-12-21T18:40:32Z" },
          ],
        },
        {
          name: "Claude and GPT models",
          description: "Models within this group: Claude Opus 5.5",
          buckets: [
            { id: "3p-weekly", name: "Weekly Limit Remaining", description: "refresh in 4 days", window: "weekly", remaining_fraction: 0.5344499945640564, reset_time: "2026-12-25T17:38:36Z" },
            { id: "3p-5h", name: "Five Hour Limit Remaining", window: "5h", remaining_fraction: 1 },
          ],
        },
      ],
    },
  },
};
const FIXTURE_TEXT = JSON.stringify(USAGE_FIXTURE);

function fakeExecFile(handler) {
  const calls = [];
  const fn = (file, args, opts, cb) => {
    const call = { file, args, opts };
    calls.push(call);
    const out = handler(call, calls.length);
    if (out && typeof out.then === "function") {
      out.then((r) => cb(null, r.stdout, r.stderr || ""), (e) => cb(e));
    } else if (out) {
      cb(out.error || null, out.stdout || "", out.stderr || "");
    }
  };
  fn.calls = calls;
  return fn;
}

function successExec(text = FIXTURE_TEXT) {
  return fakeExecFile(() => ({ stdout: text, stderr: "" }));
}

test("parseUsageJson：真实形状解析出 groups/buckets、5h 标志、缺省 reset_time 容错与坏输入拒绝", () => {
  const parsed = parseUsageJson(FIXTURE_TEXT);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.hasFiveHour, true);
  assert.equal(parsed.groups.length, 2);
  const gemini = parsed.groups[0];
  assert.equal(gemini.name, "Gemini Models");
  assert.equal(gemini.buckets.length, 2);
  const b5 = gemini.buckets[1];
  assert.equal(b5.id, "gemini-5h");
  assert.equal(b5.window, "5h");
  assert.ok(Math.abs(b5.remainingFraction - 0.971813440322876) < 1e-12);
  assert.equal(b5.remainingPct, 97.2);
  assert.equal(b5.resetTime, "2026-12-21T18:40:32.000Z");
  const p3 = parsed.groups[1].buckets[1];
  assert.equal(p3.id, "3p-5h");
  assert.equal(p3.remainingPct, 100);
  assert.equal(p3.resetTime, null);

  // 直接 { groups } 结构、BOM 前缀也可解析；越界值夹到 0..1
  const direct = parseUsageJson("\uFEFF" + JSON.stringify({ groups: [{ name: "G", buckets: [{ id: "x", window: "5h", remaining_fraction: 1.7 }] }] }));
  assert.equal(direct.ok, true);
  assert.equal(direct.groups[0].buckets[0].remainingFraction, 1);
  assert.equal(direct.hasFiveHour, true);

  assert.equal(parseUsageJson("").code, "QUOTA_PARSE_FAILED");
  assert.equal(parseUsageJson("not json").code, "QUOTA_PARSE_FAILED");
  assert.equal(parseUsageJson("{}").code, "QUOTA_PARSE_FAILED");
  assert.equal(parseUsageJson(JSON.stringify({ command: { data: { groups: [{ name: "G", buckets: [] }] } } })).code, "QUOTA_PARSE_FAILED");

  // clampFraction 拒绝布尔、数组/对象和纯空白字符串，仅接受 number 或非空数字字符串
  const oddFracs = parseUsageJson(JSON.stringify({
    groups: [{
      name: "G",
      buckets: [
        { id: "bool-false", window: "5h", remaining_fraction: false },
        { id: "bool-true", window: "5h", remaining_fraction: true },
        { id: "arr", window: "5h", remaining_fraction: [0.5] },
        { id: "blank", window: "5h", remaining_fraction: "   " },
        { id: "num-str", window: "5h", remaining_fraction: "0.42" },
      ],
    }],
  }));
  assert.equal(oddFracs.ok, true);
  assert.equal(oddFracs.groups[0].buckets[0].remainingFraction, null);
  assert.equal(oddFracs.groups[0].buckets[1].remainingFraction, null);
  assert.equal(oddFracs.groups[0].buckets[2].remainingFraction, null);
  assert.equal(oddFracs.groups[0].buckets[3].remainingFraction, null);
  assert.equal(oddFracs.groups[0].buckets[4].remainingFraction, 0.42);
});

test("快照缓存：缺文件 exists:false；原子写入后可读；超龄 stale；损坏缓存返回 OK:false 不抛异常", () => {
  const dir = mkTmp();
  try {
    const missing = readQuotaSnapshot({ dataDir: dir, now: 1_000_000 });
    assert.equal(missing.ok, true);
    assert.equal(missing.exists, false);
    assert.equal(missing.snapshot, null);
    assert.equal(missing.stale, false);

    const snap = { schema: HOST_QUOTA_SCHEMA, fetchedAt: new Date(1_000_000).toISOString(), fetchedAtMs: 1_000_000, source: "agy usage --json", hasFiveHour: true, groups: [] };
    const file = writeQuotaSnapshot(dir, snap);
    assert.equal(file, quotaSnapshotPath(dir));
    assert.equal(fs.existsSync(file), true);

    const fresh = readQuotaSnapshot({ dataDir: dir, now: 1_000_000 + 10_000, staleMs: 60_000 });
    assert.equal(fresh.ok, true);
    assert.equal(fresh.exists, true);
    assert.equal(fresh.ageSec, 10);
    assert.equal(fresh.stale, false);

    const old = readQuotaSnapshot({ dataDir: dir, now: 1_000_000 + 120_000, staleMs: 60_000 });
    assert.equal(old.stale, true);
    assert.equal(old.ageSec, 120);

    fs.writeFileSync(file, "{broken", "utf8");
    const corrupt = readQuotaSnapshot({ dataDir: dir, now: 1_000_000 });
    assert.equal(corrupt.ok, false);
    assert.equal(corrupt.code, "QUOTA_CACHE_CORRUPT");
    assert.equal(corrupt.snapshot, null);

    // fetchedAtMs 为 null / "" / false / 0 时必须判定为损坏快照，不能被 Number(...) 强转为 0 通过
    for (const badFetchedAtMs of [null, "", false, 0]) {
      fs.writeFileSync(file, JSON.stringify({
        schema: HOST_QUOTA_SCHEMA,
        fetchedAtMs: badFetchedAtMs,
        groups: [],
      }), "utf8");
      const badShape = readQuotaSnapshot({ dataDir: dir, now: 1_000_000 });
      assert.equal(badShape.ok, false);
      assert.equal(badShape.code, "QUOTA_CACHE_CORRUPT");
      assert.equal(badShape.snapshot, null);
    }

    // writeQuotaSnapshot 在 rename 失败时应清理临时文件并抛出
    const failDir = path.join(dir, "rename-fail");
    fs.mkdirSync(quotaSnapshotPath(failDir), { recursive: true });
    assert.throws(() => writeQuotaSnapshot(failDir, snap));
    assert.deepEqual(fs.readdirSync(failDir), ["host-quota.json"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("service.refresh 成功：调用 agy usage --json（无 shell/超时保护）并落盘；service.read 绝不触发 CLI", async () => {
  const dir = mkTmp();
  try {
    const exec = successExec();
    const svc = createHostQuotaService({ dataDir: dir, agyBin: "C:/fake/agy.exe", execFileImpl: exec, now: () => 1_000_000, timeoutMs: 5000, staleMs: 600_000 });

    const before = svc.read();
    assert.equal(before.exists, false);
    assert.equal(exec.calls.length, 0, "read() 绝不能触发 CLI");

    const r = await svc.refresh();
    assert.equal(r.ok, true);
    assert.equal(r.refreshed, true);
    assert.equal(r.stale, false);
    assert.equal(exec.calls.length, 1);
    assert.equal(exec.calls[0].file, "C:/fake/agy.exe");
    assert.deepEqual(exec.calls[0].args, ["usage", "--json"]);
    assert.equal(exec.calls[0].opts.shell, false);
    assert.equal(exec.calls[0].opts.windowsHide, true);
    assert.equal(exec.calls[0].opts.timeout, 5000);

    assert.equal(r.snapshot.schema, HOST_QUOTA_SCHEMA);
    assert.equal(r.snapshot.fetchedAtMs, 1_000_000);
    assert.equal(r.snapshot.hasFiveHour, true);
    assert.equal(r.snapshot.groups.length, 2);

    const after = svc.read();
    assert.equal(after.exists, true);
    assert.equal(after.snapshot.fetchedAtMs, 1_000_000);
    assert.equal(after.ageSec, 0);
    assert.equal(exec.calls.length, 1, "read() 仍不应触发 CLI");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("service.refresh 失败分类并保留旧快照：非零退出/超时/缺 CLI/坏 JSON，文件内容不被覆盖", async () => {
  const dir = mkTmp();
  try {
    let nowMs = 1_000_000;
    const exec = successExec();
    const svc = createHostQuotaService({ dataDir: dir, agyBin: "agy", execFileImpl: exec, now: () => nowMs, timeoutMs: 3000, staleMs: 60_000 });
    const first = await svc.refresh();
    assert.equal(first.ok, true);
    const fileBefore = fs.readFileSync(quotaSnapshotPath(dir), "utf8");

    nowMs = 1_000_000 + 90_000; // 旧快照已超龄

    const failExec = fakeExecFile(() => ({ error: Object.assign(new Error("Command failed"), { code: 1 }), stderr: "authentication timed out." }));
    const svcFail = createHostQuotaService({ dataDir: dir, agyBin: "agy", execFileImpl: failExec, now: () => nowMs, timeoutMs: 3000, staleMs: 60_000 });
    const f1 = await svcFail.refresh();
    assert.equal(f1.ok, false);
    assert.equal(f1.code, "QUOTA_REFRESH_FAILED");
    assert.match(f1.error, /authentication timed out/);
    assert.equal(f1.snapshot.fetchedAtMs, 1_000_000);
    assert.equal(f1.stale, true);
    assert.equal(f1.ageSec, 90);
    assert.equal(fs.readFileSync(quotaSnapshotPath(dir), "utf8"), fileBefore);

    // err.message 含 "timed out"（模拟 execFile 拼接 stderr）但 killed=false 且非 ETIMEDOUT，应归类为 QUOTA_REFRESH_FAILED 而非 TIMEOUT
    const msgTimedOutExec = fakeExecFile(() => ({
      error: Object.assign(new Error("Command failed: agy usage --json\nupstream request timed out"), { killed: false, code: 1 }),
      stderr: "",
    }));
    const svcMsgTimedOut = createHostQuotaService({ dataDir: dir, agyBin: "agy", execFileImpl: msgTimedOutExec, now: () => nowMs, timeoutMs: 3000 });
    const fMsgTimedOut = await svcMsgTimedOut.refresh();
    assert.equal(fMsgTimedOut.ok, false);
    assert.equal(fMsgTimedOut.code, "QUOTA_REFRESH_FAILED");
    assert.equal(fMsgTimedOut.snapshot.fetchedAtMs, 1_000_000);

    const timeoutExec = fakeExecFile(() => ({ error: Object.assign(new Error("spawn timeout"), { killed: true, signal: "SIGTERM" }) }));
    const svcTimeout = createHostQuotaService({ dataDir: dir, agyBin: "agy", execFileImpl: timeoutExec, now: () => nowMs, timeoutMs: 3000 });
    const f2 = await svcTimeout.refresh();
    assert.equal(f2.ok, false);
    assert.equal(f2.code, "QUOTA_REFRESH_TIMEOUT");
    assert.equal(f2.snapshot.fetchedAtMs, 1_000_000);

    const enoentExec = fakeExecFile(() => ({ error: Object.assign(new Error("spawn agy ENOENT"), { code: "ENOENT" }) }));
    const svcEnoent = createHostQuotaService({ dataDir: dir, agyBin: "agy", execFileImpl: enoentExec, now: () => nowMs });
    const f3 = await svcEnoent.refresh();
    assert.equal(f3.ok, false);
    assert.equal(f3.code, "QUOTA_CLI_NOT_FOUND");
    assert.equal(f3.snapshot.fetchedAtMs, 1_000_000);

    const badJsonExec = fakeExecFile(() => ({ stdout: "not-json", stderr: "" }));
    const svcBad = createHostQuotaService({ dataDir: dir, agyBin: "agy", execFileImpl: badJsonExec, now: () => nowMs });
    const f4 = await svcBad.refresh();
    assert.equal(f4.ok, false);
    assert.equal(f4.code, "QUOTA_PARSE_FAILED");
    assert.equal(f4.snapshot.fetchedAtMs, 1_000_000);

    const again = svc.read();
    assert.equal(again.snapshot.fetchedAtMs, 1_000_000, "旧快照必须保留");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("并发 refresh 共享同一个 in-flight 请求，只调用一次 CLI", async () => {
  const dir = mkTmp();
  try {
    const jobs = [];
    let hits = 0;
    const exec = fakeExecFile(() => { hits += 1; return new Promise((resolve) => { jobs.push(resolve); }); });
    const svc = createHostQuotaService({ dataDir: dir, execFileImpl: exec, now: () => 2_000_000 });

    const p1 = svc.refresh();
    const p2 = svc.refresh();
    assert.equal(p1, p2, "并发调用应返回同一 Promise");
    assert.equal(hits, 1);
    jobs[0]({ stdout: FIXTURE_TEXT, stderr: "" });
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(hits, 1);
    assert.equal(exec.calls.length, 1);

    // in-flight 结束后允许再次手动刷新（新请求）
    const p3 = svc.refresh();
    assert.notEqual(p3, p1);
    assert.equal(hits, 2);
    jobs[1]({ stdout: FIXTURE_TEXT, stderr: "" });
    const r3 = await p3;
    assert.equal(r3.ok, true);
    assert.equal(exec.calls.length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

async function callRoute(handle, { method = "GET", url = "/api/host-quota" } = {}) {
  let result = null;
  const req = { method };
  const res = {};
  const send = (status, payload) => { result = { status, payload }; };
  const handled = await handle({ req, res, path: url.split("?")[0], url, send, readBody: async () => ({}) });
  return { handled, status: result?.status ?? null, body: result?.payload ?? null };
}

test("REST 路由：只接管 /api/host-quota 与 /refresh；GET 只读缓存；POST 刷新成功/失败/超时映射正确", async () => {
  const dir = mkTmp();
  try {
    let nowMs = 5_000_000;
    const okExec = successExec();
    const svcOk = createHostQuotaService({ dataDir: dir, agyBin: "agy", execFileImpl: okExec, now: () => nowMs, timeoutMs: 4000, staleMs: 60_000 });
    const handle = createHostQuotaRoutes({ service: svcOk });

    // 非目标路径返回 false
    assert.equal((await callRoute(handle, { url: "/api/host-quotaabc" })).handled, false);
    assert.equal((await callRoute(handle, { url: "/api/host-quota/unknown" })).handled, false);
    assert.equal((await callRoute(handle, { url: "/api/host-quotas" })).handled, false);

    // 方法校验
    const wrongBase = await callRoute(handle, { method: "POST", url: "/api/host-quota" });
    assert.equal(wrongBase.status, 405);
    assert.equal(wrongBase.body.code, "METHOD_NOT_ALLOWED");
    const wrongRefresh = await callRoute(handle, { method: "GET", url: "/api/host-quota/refresh" });
    assert.equal(wrongRefresh.status, 405);

    // GET：无快照 → 200 available:false，且绝不触发 CLI
    const empty = await callRoute(handle, { url: "/api/host-quota" });
    assert.equal(empty.status, 200);
    assert.equal(empty.body.ok, true);
    assert.equal(empty.body.available, false);
    assert.equal(empty.body.snapshot, null);
    assert.equal(okExec.calls.length, 0, "GET /api/host-quota 绝不能触发 CLI");

    // POST 刷新成功 → 200
    const refreshed = await callRoute(handle, { method: "POST", url: "/api/host-quota/refresh" });
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.body.ok, true);
    assert.equal(refreshed.body.refreshed, true);
    assert.equal(refreshed.body.snapshot.hasFiveHour, true);
    assert.equal(okExec.calls.length, 1);

    // GET 读取快照与 age/stale
    nowMs += 70_000;
    const got = await callRoute(handle, { url: "/api/host-quota" });
    assert.equal(got.body.available, true);
    assert.equal(got.body.ageSec, 70);
    assert.equal(got.body.stale, true);
    assert.equal(got.body.snapshot.groups[0].buckets[1].window, "5h");
    assert.equal(okExec.calls.length, 1, "GET 不应因超龄而自动刷新");

    // POST 刷新失败 → 502 + 保留旧快照
    const failExec = fakeExecFile(() => ({ error: Object.assign(new Error("Command failed"), { code: 1 }), stderr: "network EOF" }));
    const handleFail = createHostQuotaRoutes({ service: createHostQuotaService({ dataDir: dir, agyBin: "agy", execFileImpl: failExec, now: () => nowMs, timeoutMs: 4000, staleMs: 60_000 }) });
    const failed = await callRoute(handleFail, { method: "POST", url: "/api/host-quota/refresh" });
    assert.equal(failed.status, 502);
    assert.equal(failed.body.ok, false);
    assert.equal(failed.body.code, "QUOTA_REFRESH_FAILED");
    assert.equal(failed.body.available, true);
    assert.equal(failed.body.snapshot.fetchedAtMs, 5_000_000);

    // POST 刷新超时 → 504
    const timeoutExec = fakeExecFile(() => ({ error: Object.assign(new Error("timeout"), { killed: true }) }));
    const handleTimeout = createHostQuotaRoutes({ service: createHostQuotaService({ dataDir: dir, agyBin: "agy", execFileImpl: timeoutExec, now: () => nowMs }) });
    const timedOut = await callRoute(handleTimeout, { method: "POST", url: "/api/host-quota/refresh" });
    assert.equal(timedOut.status, 504);
    assert.equal(timedOut.body.code, "QUOTA_REFRESH_TIMEOUT");

    // 缺 CLI → 503
    const enoentExec = fakeExecFile(() => ({ error: Object.assign(new Error("spawn agy ENOENT"), { code: "ENOENT" }) }));
    const handleEnoent = createHostQuotaRoutes({ service: createHostQuotaService({ dataDir: dir, agyBin: "agy", execFileImpl: enoentExec, now: () => nowMs }) });
    const noCli = await callRoute(handleEnoent, { method: "POST", url: "/api/host-quota/refresh" });
    assert.equal(noCli.status, 503);
    assert.equal(noCli.body.code, "QUOTA_CLI_NOT_FOUND");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("computeQuotaPacing computes 5h and weekly pacing status, ahead/on-track/behind, and handles missing resetTime", () => {
  const now = Date.parse("2026-12-27T00:00:00Z");
  const weeklyReset = new Date(now + 3.5 * 86400 * 1000).toISOString(); // 50% elapsed -> expected 50%
  const ahead = computeQuotaPacing({ window: "weekly", remainingFraction: 0.72, resetTime: weeklyReset }, now);
  assert.equal(ahead.expectedRemainingPct, 50);
  assert.equal(ahead.deltaPct, 22);
  assert.equal(ahead.status, "ahead");

  const onTrack = computeQuotaPacing({ window: "weekly", remainingFraction: 0.52, resetTime: weeklyReset }, now);
  assert.equal(onTrack.status, "on-track");

  const behind = computeQuotaPacing({ window: "5h", remainingFraction: 0.2, resetTime: new Date(now + 2.5 * 3600 * 1000).toISOString() }, now);
  assert.equal(behind.expectedRemainingPct, 50);
  assert.equal(behind.deltaPct, -30);
  assert.equal(behind.status, "behind");

  assert.equal(computeQuotaPacing({ window: "weekly", remainingFraction: 0.5, resetTime: null }, now), null);

  const attached = attachSnapshotPacing({
    schema: HOST_QUOTA_SCHEMA,
    groups: [{ name: "G", buckets: [{ id: "b1", window: "weekly", remainingFraction: 0.72, resetTime: weeklyReset }] }],
  }, now);
  assert.equal(attached.groups[0].buckets[0].pacing.status, "ahead");
});
