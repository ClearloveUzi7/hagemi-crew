// core/routes/lens.mjs — 哈基米控制台「网页副脑 (Azure Lens)」REST 路由
import { getLensRuntime, startLensAsk } from '../lens-mcp.mjs';

export function createLensRoutes({ getRuntime = getLensRuntime } = {}) {
  return async function handleLensRoutes(ctx) {
    const { req, path, url, send, readBody } = ctx;
    if (!path.startsWith('/api/lens/')) return false;

    const rt = getRuntime();
    const { store, browser, driver, bgRuns } = rt;

    try {
      // GET /api/lens/state — 账号槽位、在线态、运行中任务与最近历史
      if (path === '/api/lens/state') {
        if (req.method !== 'GET') { send(405, { ok: false, error: 'method not allowed' }); return true; }
        const cfg = store.getConfig();
        const accounts = [];
        for (const acc of (cfg.accounts || [])) {
          const probe = await browser.probeCdp(acc.port).catch(() => ({ alive: false }));
          accounts.push({
            ...acc,
            isActive: acc.id === cfg.activeAccountId,
            browserRunning: Boolean(probe?.alive),
          });
        }
        const history = store.getHistory(20).map(({ answer, ...rest }) => ({
          ...rest,
          answerPreview: String(answer || '').slice(0, 240),
        }));
        send(200, {
          ok: true,
          activeAccountId: cfg.activeAccountId || '',
          accounts,
          activeRuns: bgRuns.listActive(),
          uncollectedRuns: bgRuns.listUncollected(),
          history,
          selectorsVersion: rt.selectorsVersion,
          dataDir: store.dataDir,
        });
        return true;
      }

      // POST /api/lens/accounts/add — 新增独立 Profile 槽位
      if (path === '/api/lens/accounts/add') {
        if (req.method !== 'POST') { send(405, { ok: false, error: 'method not allowed' }); return true; }
        const body = await readBody(req);
        const acc = store.addAccount({
          label: body?.label || '',
          note: body?.note || '',
          proxy: body?.proxy || '',
          pendingLogin: body?.openLogin === true,
        });
        let login = null;
        if (body?.openLogin === true) {
          try {
            login = await browser.openLoginWindow(acc.id);
          } catch (err) {
            await browser.stopAccount(acc.id).catch(() => {});
            store.removeAccount(acc.id, { deleteProfile: true, allowEmpty: true });
            send(500, { ok: false, error: err?.message || String(err) });
            return true;
          }
        }
        send(200, { ok: true, account: acc, login });
        return true;
      }

      // POST /api/lens/accounts/switch — 切换当前激活槽位
      if (path === '/api/lens/accounts/switch') {
        if (req.method !== 'POST') { send(405, { ok: false, error: 'method not allowed' }); return true; }
        const body = await readBody(req);
        const acc = store.setActiveAccount(body?.account || body?.id || '');
        send(200, { ok: true, activeAccountId: acc.id, account: acc });
        return true;
      }

      // POST /api/lens/accounts/login — 打开真实可见 Chrome/Edge 登录窗（不绕过登录或验证）
      if (path === '/api/lens/accounts/login') {
        if (req.method !== 'POST') { send(405, { ok: false, error: 'method not allowed' }); return true; }
        const body = await readBody(req);
        const acc = store.resolveAccount(body?.account || body?.id || '');
        if (!acc) { send(404, { ok: false, error: '未找到指定账号槽位' }); return true; }
        const login = await browser.openLoginWindow(acc.id);
        send(200, { ok: true, accountId: acc.id, login });
        return true;
      }

      // POST /api/lens/accounts/inspect — 探测指定槽位登录态与模型信息
      if (path === '/api/lens/accounts/inspect') {
        if (req.method !== 'POST') { send(405, { ok: false, error: 'method not allowed' }); return true; }
        const body = await readBody(req);
        const info = await driver.inspectAccount(body?.account || body?.id || '', { autoLaunch: Boolean(body?.autoLaunch) });
        const loggedIn = Boolean(info && info.status === 'ready' && info.hasLoggedInIdentity !== false);
        send(200, { ok: true, ...info, loggedIn });
        return true;
      }

      // POST /api/lens/accounts/stop — 关闭指定或全部托管浏览器进程
      if (path === '/api/lens/accounts/stop') {
        if (req.method !== 'POST') { send(405, { ok: false, error: 'method not allowed' }); return true; }
        const body = await readBody(req);
        if (body?.account || body?.id) {
          const acc = store.resolveAccount(body.account || body.id);
          if (!acc) { send(404, { ok: false, error: '未找到指定账号槽位' }); return true; }
          const res = await browser.stopAccount(acc.id);
          send(200, { ok: true, ...res });
          return true;
        }
        const stopped = await browser.stopAll();
        send(200, { ok: true, stopped });
        return true;
      }

      // POST /api/lens/ask — 非阻塞后台发起网页副脑调研任务
      if (path === '/api/lens/ask') {
        if (req.method !== 'POST') { send(405, { ok: false, error: 'method not allowed' }); return true; }
        const body = await readBody(req);
        if (!String(body?.prompt || '').trim()) {
          send(400, { ok: false, error: 'prompt 不能为空' });
          return true;
        }
        const res = await startLensAsk(rt, body, 'console');
        send(200, res);
        return true;
      }

      // GET /api/lens/runs?runId=... — 查询单条完整记录或全部运行中任务
      if (path === '/api/lens/runs') {
        if (req.method !== 'GET') { send(405, { ok: false, error: 'method not allowed' }); return true; }
        const sp = new URL('http://localhost' + url).searchParams;
        const runId = (sp.get('runId') || '').trim();
        if (runId) {
          const rec = store.getRunRecord(runId);
          if (!rec) { send(404, { ok: false, error: `未找到任务记录: ${runId}` }); return true; }
          send(200, { ok: true, record: rec });
          return true;
        }
        send(200, {
          ok: true,
          activeRuns: bgRuns.listActive(),
          uncollectedRuns: bgRuns.listUncollected(),
          history: store.getHistory(25).map(({ answer, ...rest }) => ({
            ...rest,
            answerPreview: String(answer || '').slice(0, 240),
          })),
        });
        return true;
      }

      // POST /api/lens/cancel — 中止指定或全部后台任务
      if (path === '/api/lens/cancel') {
        if (req.method !== 'POST') { send(405, { ok: false, error: 'method not allowed' }); return true; }
        const body = await readBody(req);
        const res = await bgRuns.cancel(store, {
          runIds: Array.isArray(body?.runIds) ? body.runIds : (body?.runId ? [body.runId] : []),
          cancelAll: Boolean(body?.cancelAll),
          reason: body?.reason || 'console-cancel',
        });
        send(200, res);
        return true;
      }

      send(404, { ok: false, error: `unknown lens route: ${path}` });
      return true;
    } catch (err) {
      send(500, { ok: false, error: err?.message || String(err) });
      return true;
    }
  };
}
