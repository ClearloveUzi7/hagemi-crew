// core/lens-mcp.mjs — 苍蓝星瞳（Azure Lens）同进程懒加载 MCP 适配器（基于 A16Nights/antigravity-azure-lens MIT 引擎）
// 仅暴露 4 个高价值工具（全部按需 lazy，不膨胀宿主 prefix 预算）：
// so_lens_ask / so_lens_wait / so_lens_cancel / so_lens_accounts
import crypto from 'node:crypto';
import { LensStore } from '../vendor/azure-lens/lib/lens-store.mjs';
import { BrowserManager } from '../vendor/azure-lens/lib/browser-manager.mjs';
import { GeminiDriver } from '../vendor/azure-lens/lib/gemini-driver.mjs';
import { LensBackgroundRunManager } from '../vendor/azure-lens/lib/background-runs.mjs';
import { SELECTORS_VERSION } from '../vendor/azure-lens/lib/selectors.mjs';

let _defaultRuntime = null;

export function createLensRuntime({ dataDir } = {}) {
  const store = dataDir ? new LensStore(dataDir) : new LensStore();
  store.ensureInitialized();
  const browser = new BrowserManager(store);
  const driver = new GeminiDriver(store, browser);
  const bgRuns = new LensBackgroundRunManager({ pendingFile: store.bgPendingPath });
  return { store, browser, driver, bgRuns, selectorsVersion: SELECTORS_VERSION };
}

export function getLensRuntime() {
  if (!_defaultRuntime) {
    _defaultRuntime = createLensRuntime();
  }
  return _defaultRuntime;
}

export const LENS_MCP_TOOLS = [
  {
    name: 'so_lens_ask',
    description:
      '【网页副脑 · 异步派单】向多账号 Gemini 网页端非阻塞派发深度调研、架构审阅、Deep Research、Google 搜索、画图(Imagen)/视频(Veo)/音乐(Lyria)/Canvas 或静默上传本机代码/PDF/图片（最多 10 个）。毫秒返回 runId（绕开 3 分钟 MCP 超时），随后用 so_lens_wait 增量回收或 so_lens_cancel 中止。',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: '发给网页端 Gemini 的完整问题或分析指令' },
        files: { type: 'array', items: { type: 'string' }, description: '可选：本机文件绝对路径数组（最多 10 个）' },
        account: { type: 'string', description: '可选：指定账号槽位 ID、昵称或邮箱；留空用当前激活槽位' },
        chatUrl: { type: 'string', description: '可选：上次返回的 gemini.google.com/app/... 链接，用于原会话续聊' },
        chatTitle: { type: 'string', description: '可选：已有云端会话标题关键词，自动定位续聊' },
        mode: {
          type: 'string',
          enum: ['default', 'image', 'video', 'music', 'canvas', 'deep_research', 'google_search', 'guided_learning'],
          description: '工具模式（默认 default；deep_research/image/video/music/canvas/google_search/guided_learning）',
        },
        workMode: { type: 'string', enum: ['task', 'chat'], description: '可选：task（任务）或 chat（对话）' },
        modelHint: { type: 'string', description: '可选：目标模型档位（Neon / Hydrogen / Carbon / auto）' },
        thinkingLevel: { type: 'string', enum: ['低', '中', '高'], description: '可选：仅 chat 模式生效的思考等级' },
        saveMediaDir: { type: 'string', description: '可选：生成媒体保存目录绝对路径' },
        downloadMedia: { type: 'boolean', description: '可选：是否自动下载生成媒体落盘，默认 true' },
        timeoutSec: { type: 'number', description: '可选：后台生成超时秒数（0 表示按模式自动默认）' },
      },
      required: ['prompt'],
    },
    source: 'azure-lens',
    sourceTool: 'lens_ask',
  },
  {
    name: 'so_lens_wait',
    description: '【网页副脑 · 增量回收】等待并回收一个或多个后台网页副脑任务的结果；超时不报错，返回已完成结果与运行中进度。',
    inputSchema: {
      type: 'object',
      properties: {
        runIds: { type: 'array', items: { type: 'string' }, minItems: 1, description: '要等待的 runId 数组' },
        mode: { type: 'string', enum: ['all', 'any'], default: 'all', description: '等待全部完成(all)或任一完成(any)' },
        timeoutSec: { type: 'number', minimum: 0, maximum: 120, default: 30, description: '最长等待秒数，0 立即查快照' },
        includeSteps: { type: 'boolean', default: false, description: '是否附带执行步骤日志' },
      },
      required: ['runIds'],
      additionalProperties: false,
    },
    source: 'azure-lens',
    sourceTool: 'lens_wait',
  },
  {
    name: 'so_lens_cancel',
    description: '【网页副脑 · 主动中止】中止运行中的后台网页副脑任务、关闭临时标签页并释放槽位，或清理未收割提醒。',
    inputSchema: {
      type: 'object',
      properties: {
        runIds: { type: 'array', items: { type: 'string' }, description: '要中止的任务 ID 列表' },
        cancelAll: { type: 'boolean', default: false, description: '是否中止全部运行中任务' },
        reason: { type: 'string', description: '中止原因' },
      },
      additionalProperties: false,
    },
    source: 'azure-lens',
    sourceTool: 'lens_cancel',
  },
  {
    name: 'so_lens_accounts',
    description: '【网页副脑 · 多账号管理】管理多账号 Gemini 网页槽位：list（查看状态）、switch（切换激活号）、add（新增独立 Profile 槽位）、inspect（探测登录态与模型）、login（打开可见登录窗）、stop（关闭托管浏览器释放内存）。',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'switch', 'add', 'inspect', 'login', 'stop'],
          default: 'list',
          description: '操作类型',
        },
        account: { type: 'string', description: '目标槽位 ID 或昵称' },
        label: { type: 'string', description: 'add 时的槽位显示名' },
        note: { type: 'string', description: 'add 时的备注' },
        proxy: { type: 'string', description: 'add 时的独立代理地址（可选）' },
        openLogin: { type: 'boolean', default: false, description: 'add 时是否立即打开可见登录窗' },
        autoLaunch: { type: 'boolean', default: false, description: 'inspect 时若未启动浏览器是否自动拉起' },
      },
    },
    source: 'azure-lens',
    sourceTool: 'lens_accounts',
  },
];

const LENS_TOOL_NAMES = new Set(LENS_MCP_TOOLS.map(t => t.name));

export function isLensTool(name) {
  return LENS_TOOL_NAMES.has(String(name || ''));
}

function newRunId() {
  return `lens_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

function okText(payload) {
  return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
}

export async function startLensAsk(runtime, args = {}, source = 'mcp') {
  const { store, driver, bgRuns } = runtime;
  const askParams = {
    prompt: args.prompt,
    files: Array.isArray(args.files) ? args.files : [],
    account: args.account || '',
    chatUrl: args.chatUrl || '',
    chatTitle: args.chatTitle || '',
    mode: args.mode || 'default',
    tool: args.tool || '',
    saveMediaDir: args.saveMediaDir || '',
    downloadMedia: args.downloadMedia !== false,
    workMode: args.workMode || '',
    modelHint: args.modelHint || '',
    thinkingLevel: args.thinkingLevel || '',
    timeoutSec: Number(args.timeoutSec) || 0,
  };
  const validated = driver.validateAskRequest(askParams);
  if (validated.earlyResult) return validated.earlyResult;
  const runId = newRunId();
  const summary = {
    accountId: validated.acc.id,
    accountLabel: validated.acc.label,
    mode: askParams.mode,
    workMode: validated.effWorkMode,
    modelRequested: validated.effModelHint || 'auto',
    promptPreview: validated.cleanPrompt.slice(0, 200),
  };
  bgRuns.register({
    runId,
    kind: 'ask',
    store,
    meta: { ...summary, filesCount: validated.resolvedFiles.length },
    runner: ({ signal }) => driver.ask({ ...askParams, runId, signal, source }),
  });
  return {
    ok: true,
    background: true,
    runId,
    status: 'running',
    ...summary,
    activeBackgroundCount: bgRuns.getActiveCount(),
    hint: '网页副脑任务已在后台非阻塞启动，可立即继续其他工作；随后调用 so_lens_wait(runIds: [runId]) 回收结果，或 so_lens_cancel 中止。',
  };
}

export async function handleLensTool(name, args = {}, runtimeOverride = null) {
  const runtime = runtimeOverride || getLensRuntime();
  const { store, browser, driver, bgRuns } = runtime;

  if (name === 'so_lens_ask') {
    const res = await startLensAsk(runtime, args, 'mcp');
    const uncollected = bgRuns.listUncollected();
    return okText(uncollected.length ? { ...res, uncollectedCompletedRuns: uncollected } : res);
  }
  if (name === 'so_lens_wait') {
    return okText(await bgRuns.wait(store, args));
  }
  if (name === 'so_lens_cancel') {
    return okText(await bgRuns.cancel(store, args));
  }
  if (name === 'so_lens_accounts') {
    const action = args.action || 'list';
    if (action === 'switch') {
      const acc = store.setActiveAccount(args.account);
      return okText({ ok: true, activeAccountId: acc.id, account: acc });
    }
    if (action === 'add') {
      const acc = store.addAccount({
        label: args.label,
        note: args.note,
        proxy: args.proxy,
        pendingLogin: args.openLogin === true,
      });
      if (args.openLogin === true) {
        try {
          const login = await browser.openLoginWindow(acc.id);
          return okText({ ok: true, added: acc, login });
        } catch (err) {
          await browser.stopAccount(acc.id).catch(() => {});
          store.removeAccount(acc.id, { deleteProfile: true, allowEmpty: true });
          throw err;
        }
      }
      return okText({ ok: true, added: acc, hint: '已创建独立 Profile 槽位，可调用 so_lens_accounts(action: "login") 或在哈基米控制台「网页副脑」打开登录窗完成登录。' });
    }
    if (action === 'login') {
      const acc = store.resolveAccount(args.account || '');
      if (!acc) throw new Error(`未找到账号槽位: ${args.account || '(default)'}`);
      const login = await browser.openLoginWindow(acc.id);
      return okText({ ok: true, accountId: acc.id, login });
    }
    if (action === 'inspect') {
      const info = await driver.inspectAccount(args.account || '', { autoLaunch: Boolean(args.autoLaunch) });
      return okText({ ok: true, ...info });
    }
    if (action === 'stop') {
      if (args.account) {
        const acc = store.resolveAccount(args.account);
        if (!acc) throw new Error(`未找到账号槽位: ${args.account}`);
        const res = await browser.stopAccount(acc.id);
        return okText({ ok: true, ...res });
      }
      const stopped = await browser.stopAll();
      return okText({ ok: true, stopped });
    }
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
    return okText({
      ok: true,
      activeAccountId: cfg.activeAccountId,
      accounts,
      activeBackgroundRuns: bgRuns.listActive(),
      selectorsVersion: runtime.selectorsVersion,
      dataDir: store.dataDir,
    });
  }
  throw new Error(`Unknown lens tool: ${name}`);
}
