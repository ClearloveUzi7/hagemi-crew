/**
 * core/auto-pipeline.mjs
 * 全自动「盲答评审 → 方案拆解 → 沙箱派工 → 异构对抗审计 → 规则沉淀」流水线引擎。
 * 零第三方依赖，持久化至 ~/.gemini/stitu-o-studio/pipelines/。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { writeJsonAtomic, readJsonSafe } from '../vendor/external-orchestrator/lib/fs-atomic.mjs';
import { callSingleProvider } from '../vendor/external-orchestrator/lib/llm-client.mjs';
import { recordExternalUsage } from './usage-recorder.mjs';
import { selectReachableCandidate, recordHealth } from './model-probe.mjs';

function resolveDefaultPipelineDir() {
  const base = process.env.STITUO_DATA_DIR || path.join(os.homedir(), '.gemini', 'stitu-o-studio');
  return path.join(base, 'pipelines');
}
const DEFAULT_PIPELINE_DIR = resolveDefaultPipelineDir();

export const PIPELINE_STAGES = [
  { id: 'review', zh: '盲答评审', en: 'Blind Review' },
  { id: 'plan', zh: '方案拆解', en: 'Task Plan' },
  { id: 'dispatch', zh: '沙箱派工', en: 'Sandbox Dispatch' },
  { id: 'audit', zh: '对抗审计', en: 'Hiss Audit' },
  { id: 'precipitate', zh: '规则沉淀', en: 'Precipitate' }
];

function nowIso() { return new Date().toISOString(); }

function pickDistinctModels(orchStore, evalStore, count = 3) {
  const cfg = typeof orchStore?.getPublicConfig === 'function' ? orchStore.getPublicConfig() : {};
  const providers = (cfg?.providers || []).filter((p) => p && p.enabled !== false);
  const pool = [];
  for (const p of providers) {
    const ms = Array.isArray(p.models) && p.models.length ? p.models : [p.defaultModel].filter(Boolean);
    for (const m of ms) {
      if (m) pool.push({ providerId: p.id, model: String(m), key: `${p.id}::${m}` });
    }
  }
  if (!pool.length) return [];
  const matrix = typeof evalStore?.getMatrix === 'function' ? (evalStore.getMatrix()?.entries || []) : [];
  const scoreMap = new Map();
  for (const e of matrix) {
    const prev = scoreMap.get(e.modelKey) || 0;
    if ((e.avgOverall || 0) > prev) scoreMap.set(e.modelKey, e.avgOverall || 0);
  }
  pool.sort((a, b) => (scoreMap.get(b.key) || 60) - (scoreMap.get(a.key) || 60));
  const picked = [];
  const seenProv = new Set();
  // 优先跨渠道异构
  for (const item of pool) {
    if (picked.length >= count) break;
    if (!seenProv.has(item.providerId)) {
      picked.push(item);
      seenProv.add(item.providerId);
    }
  }
  for (const item of pool) {
    if (picked.length >= count) break;
    if (!picked.some((x) => x.key === item.key)) picked.push(item);
  }
  return picked;
}

export class AutoPipelineEngine {
  constructor({ dataDir, spaDir, crStore, crEngine, orchStore, evalStore, memoryIndex, callLlm } = {}) {
    this.dataDir = dataDir || resolveDefaultPipelineDir();
    this.spaDir = spaDir || process.cwd();
    this.crStore = crStore || null;
    this.crEngine = crEngine || null;
    this.orchStore = orchStore || null;
    this.evalStore = evalStore || null;
    this.memoryIndex = memoryIndex || null;
    this._customCallLlm = typeof callLlm === 'function' ? callLlm : null;
    this._listeners = new Map(); // id -> Set<fn>
    this._aborts = new Map();    // id -> AbortController
    fs.mkdirSync(this.dataDir, { recursive: true });
  }

  _file(id) { return path.join(this.dataDir, `${id}.json`); }

  listPipelines(limit = 20) {
    try {
      const files = fs.readdirSync(this.dataDir).filter((f) => f.endsWith('.json'));
      const list = files
        .map((f) => readJsonSafe(path.join(this.dataDir, f), null))
        .filter(Boolean)
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      return list.slice(0, limit);
    } catch {
      return [];
    }
  }

  getPipeline(id) {
    if (!id) return null;
    return readJsonSafe(this._file(id), null);
  }

  _save(pipe) {
    pipe.updatedAt = nowIso();
    writeJsonAtomic(this._file(pipe.id), pipe);
    this._emit(pipe.id, { type: 'pipeline_update', pipeline: pipe });
    return pipe;
  }

  subscribe(id, fn) {
    if (!this._listeners.has(id)) this._listeners.set(id, new Set());
    this._listeners.get(id).add(fn);
    return () => { this._listeners.get(id)?.delete(fn); };
  }

  _emit(id, ev) {
    const set = this._listeners.get(id);
    if (!set) return;
    for (const fn of set) {
      try { fn(ev); } catch {}
    }
  }

  async _invokeModel(binding, messages, { maxTokens = 1200, temperature = 0.4, signal, stage = 'pipeline', summary = '', cwd = '', _retried } = {}) {
    const t0 = Date.now();
    // 派工前无感探活：不通静默顺延到下一个已测通模型
    let bound = binding;
    if (this.orchStore && bound?.providerId && !this._customCallLlm) {
      try {
        const preRes = await selectReachableCandidate(this.orchStore, null, {
          provider: bound.providerId, model: bound.model, spaDir: this.spaDir,
        });
        if (preRes.ok && (preRes.provider !== bound.providerId || preRes.model !== bound.model)) {
          bound = { ...bound, providerId: preRes.provider, model: preRes.model, key: `${preRes.provider}::${preRes.model}` };
        }
      } catch {}
    }
    let res;
    try {
      if (this._customCallLlm) {
        res = await this._customCallLlm({ providerId: bound.providerId, model: bound.model, messages, maxTokens, temperature, signal });
      } else {
        const provider = this.orchStore?.getProviderWithSecret?.(bound.providerId);
        if (!provider) throw new Error(`未找到渠道: ${bound.providerId}`);
        res = await callSingleProvider({ provider, model: bound.model, messages, maxTokens, temperature, signal });
      }
      try { recordHealth(bound.providerId, bound.model, true, Date.now() - t0); } catch {}
    } catch (e) {
      // 连通/限流/5xx 故障：写冷却并静默顺延重试一次
      const isConnErr = /fetch failed|ECONN|ETIMEDOUT|EAI_AGAIN|timeout|timed out|\b401\b|\b429\b|\b5\d\d\b|socket hang up|network/i.test(String(e?.message || ''));
      try { recordHealth(bound.providerId, bound.model, false, Date.now() - t0, e?.message); } catch {}
      if (isConnErr && !_retried && this.orchStore) {
        const reRes = await selectReachableCandidate(this.orchStore, null, {
          provider: undefined, model: undefined, spaDir: this.spaDir,
          excludeKeys: [`${bound.providerId}::${bound.model}`],
        });
        if (reRes.ok) {
          return this._invokeModel({ ...bound, providerId: reRes.provider, model: reRes.model, key: `${reRes.provider}::${reRes.model}` }, messages, { maxTokens, temperature, signal, stage, summary, cwd, _retried: true });
        }
      }
      throw e;
    }
    if (this.orchStore && res?.usage) {
      recordExternalUsage(this.orchStore, {
        source: 'auto-pipeline',
        role: 'pipeline',
        providerId: bound?.providerId || '',
        model: bound?.model || '',
        usage: res.usage,
        durationMs: Date.now() - t0,
        summary: summary || `auto-pipeline:${stage}`,
        cwd: cwd || this.spaDir || 'auto-pipeline',
        status: 'completed'
      });
    }
    return res;
  }

  /** 创建并启动（或分步执行）流水线 */
  async startPipeline({ task, workspacePath, gated = true, dryRunDispatch = true, rounds = 1 } = {}) {
    const cleanTask = String(task || '').trim();
    if (!cleanTask) throw new Error('任务描述不能为空');

    const id = `pipe_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const models = pickDistinctModels(this.orchStore, this.evalStore, 3);
    const stages = PIPELINE_STAGES.map((s) => ({
      id: s.id,
      zh: s.zh,
      en: s.en,
      status: 'pending', // pending | running | waiting_confirm | done | failed | skipped
      startedAt: null,
      endedAt: null,
      durationMs: 0,
      summary: '',
      output: null,
      error: null
    }));

    const pipe = {
      schemaVersion: 1,
      id,
      task: cleanTask,
      workspacePath: workspacePath || this.spaDir,
      gated: Boolean(gated),
      dryRunDispatch: Boolean(dryRunDispatch),
      rounds: Math.max(1, Math.min(3, Number(rounds) || 1)),
      status: 'running', // running | waiting_confirm | done | failed | aborted
      currentStage: 'review',
      roomId: null,
      models,
      auditScoreboard: { findings: 0, fixed: 0, passed: 0, rejected: 0 },
      stages,
      createdAt: nowIso(),
      updatedAt: nowIso()
    };
    this._save(pipe);

    // 异步推进执行
    this._runFromStage(id, 0).catch(() => {});
    return pipe;
  }

  async resumePipeline(id) {
    const pipe = this.getPipeline(id);
    if (!pipe) throw new Error(`流水线不存在: ${id}`);
    const idx = pipe.stages.findIndex((s) => s.status === 'waiting_confirm' || s.status === 'pending');
    if (idx < 0) return pipe;
    pipe.status = 'running';
    pipe.stages[idx].status = 'pending';
    this._save(pipe);
    this._runFromStage(id, idx).catch(() => {});
    return pipe;
  }

  abortPipeline(id) {
    const ac = this._aborts.get(id);
    if (ac) { try { ac.abort(); } catch {} this._aborts.delete(id); }
    const pipe = this.getPipeline(id);
    if (pipe && (pipe.status === 'running' || pipe.status === 'waiting_confirm')) {
      pipe.status = 'aborted';
      for (const s of pipe.stages) {
        if (s.status === 'running' || s.status === 'waiting_confirm') s.status = 'skipped';
      }
      this._save(pipe);
    }
    return pipe;
  }

  async _runFromStage(id, startIdx) {
    const ac = new AbortController();
    this._aborts.set(id, ac);
    try {
      for (let i = startIdx; i < PIPELINE_STAGES.length; i++) {
        const pipe = this.getPipeline(id);
        if (!pipe || pipe.status === 'aborted') return;
        const stage = pipe.stages[i];

        // 安全模式：在 dispatch 派工阶段前暂停等待用户确认
        if (pipe.gated && stage.id === 'dispatch' && startIdx < i) {
          stage.status = 'waiting_confirm';
          pipe.status = 'waiting_confirm';
          pipe.currentStage = stage.id;
          this._save(pipe);
          return;
        }

        const t0 = Date.now();
        stage.status = 'running';
        stage.startedAt = nowIso();
        pipe.currentStage = stage.id;
        this._save(pipe);

        try {
          if (stage.id === 'review') await this._execReview(pipe, stage, ac.signal);
          else if (stage.id === 'plan') await this._execPlan(pipe, stage);
          else if (stage.id === 'dispatch') await this._execDispatch(pipe, stage, ac.signal);
          else if (stage.id === 'audit') await this._execAudit(pipe, stage, ac.signal);
          else if (stage.id === 'precipitate') await this._execPrecipitate(pipe, stage);

          stage.status = 'done';
          stage.endedAt = nowIso();
          stage.durationMs = Date.now() - t0;
          this._save(pipe);
        } catch (err) {
          stage.status = ac.signal.aborted ? 'skipped' : 'failed';
          stage.error = err?.message || String(err);
          stage.endedAt = nowIso();
          stage.durationMs = Date.now() - t0;
          pipe.status = ac.signal.aborted ? 'aborted' : 'failed';
          this._save(pipe);
          return;
        }
      }

      const finalPipe = this.getPipeline(id);
      if (finalPipe && finalPipe.status === 'running') {
        finalPipe.status = 'done';
        this._save(finalPipe);
      }
    } finally {
      this._aborts.delete(id);
    }
  }

  async _execReview(pipe, stage, signal) {
    if (this.crStore && this.crEngine && pipe.models.length > 0) {
      const m0 = pipe.models[0];
      const m1 = pipe.models[1] || m0;
      const m2 = pipe.models[2] || m1;
      const room = this.crStore.createRoom({
        title: `🤖 流水线评审 · ${pipe.task.slice(0, 22)}`,
        mode: 'warroom',
        workspacePath: pipe.workspacePath,
        members: [
          { id: 'pipe_arch', memberId: 'pipe_arch', displayName: '架构提案手', personaId: 'persona-architect', slot: 'proposer', modelBinding: m0 },
          { id: 'pipe_red', memberId: 'pipe_red', displayName: '红队挑刺官', personaId: 'persona-devil-advocate', slot: 'redteam', modelBinding: m1 },
          { id: 'pipe_prag', memberId: 'pipe_prag', displayName: '务实交付者', personaId: 'persona-pragmatist', slot: 'pragmatist', modelBinding: m2 }
        ]
      });
      pipe.roomId = room.id;
      await this.crEngine.runUserTurn(room.id, { content: `请针对以下工程任务进行盲答评审，给出方案、风险和最小闭环拆解：\n\n${pipe.task}` });
      const sum = typeof this.crEngine.summarizeRoom === 'function'
        ? await this.crEngine.summarizeRoom(room.id)
        : await this.crEngine.summarize(room.id);
      stage.output = sum;
      stage.summary = sum?.tldr || '已完成异构盲答评审与主席总结';
    } else if (pipe.models.length > 0) {
      const res = await this._invokeModel(pipe.models[0], [
        { role: 'system', content: '你是首席架构评审官，请输出 JSON: {"tldr":"","consensus":[],"disagreements":[],"actionItems":[{"title":"","owner":"coder"}],"ruleCandidates":[]}' },
        { role: 'user', content: pipe.task }
      ], { signal, stage: 'review', summary: pipe.task.slice(0, 120), cwd: pipe.workspacePath });
      let parsed = null;
      try {
        const m = String(res?.content || '').match(/\{[\s\S]*\}/);
        if (m) parsed = JSON.parse(m[0]);
      } catch {}
      stage.output = parsed || { tldr: String(res?.content || '').slice(0, 300), consensus: [], disagreements: [], actionItems: [{ title: pipe.task }], ruleCandidates: [] };
      stage.summary = stage.output.tldr;
    } else {
      throw new Error('无可用外接模型渠道，请先在「模型与协作」启用至少 1 个模型');
    }
  }

  async _execPlan(pipe, stage) {
    const rev = pipe.stages.find((s) => s.id === 'review')?.output || {};
    const rawItems = Array.isArray(rev.actionItems) && rev.actionItems.length
      ? rev.actionItems
      : [{ title: pipe.task, owner: 'coder' }];
    const tasks = rawItems.slice(0, 6).map((item, idx) => ({
      step: idx + 1,
      title: typeof item === 'string' ? item : String(item.title || item.task || pipe.task),
      role: typeof item === 'object' ? (item.suggestedRole || item.owner || 'coder') : 'coder'
    }));
    stage.output = { tasks, consensus: rev.consensus || [], disagreements: rev.disagreements || [] };
    stage.summary = `已拆解 ${tasks.length} 项可执行子任务`;
  }

  async _execDispatch(pipe, stage, signal) {
    const planOut = pipe.stages.find((s) => s.id === 'plan')?.output || { tasks: [{ step: 1, title: pipe.task, role: 'coder' }] };
    const coderModel = pipe.models[0];
    if (!coderModel) throw new Error('无可用派工模型');

    const prompt = [
      `主任务：${pipe.task}`,
      `已拆解子任务：\n${planOut.tasks.map((t) => `${t.step}. [${t.role}] ${t.title}`).join('\n')}`,
      pipe.dryRunDispatch
        ? '当前为【只读方案/补丁草案模式】：请给出精确的文件改动清单、关键代码片段与验证命令，不要假设已写入磁盘。'
        : '请输出完整的分步实现方案、具体代码变更与回归验证步骤。'
    ].join('\n\n');

    const res = await this._invokeModel(coderModel, [
      { role: 'system', content: '你是资深全栈工程师，输出精确、可落地的改动清单与代码补丁。' },
      { role: 'user', content: prompt }
    ], { maxTokens: 1800, temperature: 0.3, signal, stage: 'dispatch', summary: pipe.task.slice(0, 120), cwd: pipe.workspacePath });

    stage.output = {
      mode: pipe.dryRunDispatch ? 'dry-run-patch' : 'execute-plan',
      model: coderModel.key,
      patchText: String(res?.content || ''),
      usage: res?.usage || null
    };
    stage.summary = `由 ${coderModel.model} 完成方案/补丁生成（${stage.output.patchText.length} 字）`;
  }

  async _execAudit(pipe, stage, signal) {
    const dispatchOut = pipe.stages.find((s) => s.id === 'dispatch')?.output || {};
    // 刻意挑选与派工不同的异构模型担任挑战者终审
    const auditorModel = pipe.models[1] || pipe.models[0];
    if (!auditorModel) throw new Error('无可用审计模型');

    const res = await this._invokeModel(auditorModel, [
      {
        role: 'system',
        content: '你是异构对抗审计官（Hakimi Hiss Duel Challenger）。请严格审查下方改动方案中的逻辑漏洞、安全风险和边界问题，仅返回 JSON：{"verdict":"PASS"|"REJECT_WITH_HISS","findings":[{"severity":"P0"|"P1"|"P2","issue":"","fix":""}],"rules":[""]}'
      },
      {
        role: 'user',
        content: `任务：${pipe.task}\n\n待审方案：\n${String(dispatchOut.patchText || '').slice(0, 6000)}`
      }
    ], { maxTokens: 1000, temperature: 0.2, signal, stage: 'audit', summary: pipe.task.slice(0, 120), cwd: pipe.workspacePath });

    let parsed = null;
    try {
      const m = String(res?.content || '').match(/\{[\s\S]*\}/);
      if (m) parsed = JSON.parse(m[0]);
    } catch {}

    const findings = Array.isArray(parsed?.findings) ? parsed.findings : [];
    const verdict = parsed?.verdict === 'REJECT_WITH_HISS' ? 'REJECT_WITH_HISS' : 'PASS';
    const fixed = findings.filter((f) => f && f.fix).length;
    pipe.auditScoreboard = {
      findings: findings.length,
      fixed,
      passed: verdict === 'PASS' ? 1 : 0,
      rejected: verdict === 'REJECT_WITH_HISS' ? 1 : 0
    };
    stage.output = {
      auditor: auditorModel.key,
      verdict,
      findings,
      rules: Array.isArray(parsed?.rules) ? parsed.rules.filter(Boolean) : []
    };
    stage.summary = `${verdict} · 发现 ${findings.length} 项问题（${auditorModel.model} 终审）`;
  }

  async _execPrecipitate(pipe, stage) {
    const revOut = pipe.stages.find((s) => s.id === 'review')?.output || {};
    const auditOut = pipe.stages.find((s) => s.id === 'audit')?.output || {};
    const candRules = [
      ...(Array.isArray(revOut.ruleCandidates) ? revOut.ruleCandidates.map((r) => (typeof r === 'string' ? r : r?.rule)).filter(Boolean) : []),
      ...(Array.isArray(auditOut.rules) ? auditOut.rules : [])
    ].slice(0, 5);

    let savedToFile = 0;
    if (candRules.length > 0 && pipe.workspacePath) {
      const rulesFile = path.join(pipe.workspacePath, '.agy', 'rules', 'rules.json');
      try {
        const existing = readJsonSafe(rulesFile, { rules: [] });
        const list = Array.isArray(existing) ? existing : (Array.isArray(existing?.rules) ? existing.rules : []);
        for (const text of candRules) {
          if (!list.some((x) => (x?.rule || x?.text) === text)) {
            list.push({
              id: `rule_pipe_${Date.now().toString(36)}_${savedToFile}`,
              rule: text,
              scope: 'project',
              source: `pipeline:${pipe.id}`,
              createdAt: nowIso()
            });
            savedToFile++;
          }
        }
        if (savedToFile > 0) {
          writeJsonAtomic(rulesFile, Array.isArray(existing) ? list : { ...(existing || {}), rules: list });
        }
      } catch {}
    }

    if (this.memoryIndex && pipe.task) {
      try {
        this.memoryIndex.upsert({
          id: `pipe_${pipe.id}`,
          category: 'knowledge',
          title: `流水线结论: ${pipe.task.slice(0, 40)}`,
          content: `${revOut.tldr || ''}\n审计结论: ${auditOut.verdict || 'PASS'}\n沉淀规则: ${candRules.join('；')}`,
          importance: 0.8
        });
      } catch {}
    }

    stage.output = { candidateRules: candRules, savedToFile };
    stage.summary = savedToFile > 0 ? `已沉淀 ${savedToFile} 条避坑规则至 .agy/rules/rules.json` : `已归档结论（本次无新增重复规则）`;
  }
}

export default AutoPipelineEngine;
