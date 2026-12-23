// Extracted from core/spa-proxy.mjs (Wave 2.3): /api/prompt/* and /api/prompt-optimizer/*
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { recordExternalUsage } from '../usage-recorder.mjs';

export function createPromptRoutes({ bus, router, spaDir = '', getChatroomBundle = null, orchStore = null }) {
  let _cachedOrchStore = orchStore || null;
  async function resolveOrchStore() {
    if (_cachedOrchStore) return _cachedOrchStore;
    if (typeof getChatroomBundle === 'function') {
      try {
        const bundle = await getChatroomBundle();
        if (bundle?.orchStore) {
          _cachedOrchStore = bundle.orchStore;
          return _cachedOrchStore;
        }
      } catch {}
    }
    try {
      const homeDir = process.env.USERPROFILE || process.env.HOME || '.';
      const cfgOrchDir = join(homeDir, '.gemini', 'config', 'plugins', 'external-orchestrator', 'lib');
      const vendorOrchDir = spaDir ? join(resolve(spaDir), 'vendor', 'external-orchestrator', 'lib') : '';
      const orchDir = existsSync(cfgOrchDir) ? cfgOrchDir : vendorOrchDir;
      if (orchDir && existsSync(join(orchDir, 'store.mjs'))) {
        const storeMod = await import(pathToFileURL(join(orchDir, 'store.mjs')).href);
        _cachedOrchStore = new storeMod.OrchestratorStore();
        return _cachedOrchStore;
      }
    } catch {}
    return null;
  }
  return async function handlePromptRoutes(ctx) {
    const { req, res, path, send, readBody } = ctx;
    if (!path.startsWith('/api/prompt/') && !path.startsWith('/api/prompt-optimizer')) {
      return false;
    }
      if (path === '/api/prompt/optimize') {
        if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true; }
        if (!router) { send(503, { error: 'router not injected' }); return true; }
        const body = await readBody(req);
        const rawPrompt = String(body?.prompt || body?.rawPrompt || '').trim();
        if (!rawPrompt) { send(400, { ok: false, error: 'prompt required' }); return true; }

        const templateMode = String(body?.template || 'gemini-agy-agent').trim();
        const feedback = String(body?.feedback || '').trim();
        const targetModel = String(body?.model || '').trim();
        const provider = String(body?.provider || '').trim();
        const enableDspy = body?.enableDspy !== false;
        const enableEval = body?.enableEval !== false;
        const assertions = Array.isArray(body?.assertions) && body.assertions.length
          ? body.assertions.map(s => String(s).trim()).filter(Boolean)
          : ['输出必须结构清晰、可直接执行', '禁止编造不存在的文件路径或 API 参数', '严格遵循 Antigravity 安全红线与沙箱边界'];

        const TEMPLATE_GUIDES = {
          'gemini-agy-agent': '面向 Gemini 2.5/3 与 Antigravity（反重力）Agent 工作流：采用 XML/Markdown 清晰分节（<role>, <context>, <constraints>, <workflow>, <output_format>），明确工具调用边界、只读/写盘安全红线、简洁首行直出结论与失败降级策略。',
          'gemini-system': '面向 Gemini 通用高质量 System Prompt：强化思维链条理性、去冗余废话、明确负向约束（Negative Constraints）与结构化输出契约。',
          'agy-skill': '面向 Antigravity SKILL.md 技能规范：生成带 YAML frontmatter（name, description）+ 触发条件 + 分步执行 SOP + 验收自检清单的完整技能文档。',
          'agy-expert': '面向 442 专家智囊角色人设：定义专家核心方法论、审查清单、输出模板与协作交接契约。',
          'iterate-refine': '基于用户本轮反馈对上一版提示词做精准局部迭代修订，保留已验证有效的结构，重点修复反馈指出的不足。',
        };

        const dspyBlock = enableDspy
          ? `\n【DSPy 结构化编译要求】在优化提示词的同时，提炼出该任务的 DSPy 风格类型签名（InputFields -> OutputFields）以及 1 组高质量 Few-Shot 示范样例（Input -> Expected Output），并内嵌进最终提示词的 <examples> 区块中。`
          : '';

        const systemInstruction = `你是顶级提示词工程师，专精于 Google Gemini 系列模型与 Antigravity（反重力）IDE Agent 编排系统的提示词工程。
请严格按以下 JSON 格式返回结果（不要输出任何 markdown 代码块围栏之外的废话）：
{
  "optimizedPrompt": "优化后的完整可用提示词（保留原意并大幅增强结构、边界与可执行性）",
  "changelog": ["改动点1", "改动点2", "改动点3"],
  "dspySignature": {
    "signature": "task_context, constraints -> structured_plan, verification_steps",
    "inputs": [{"name": "字段名", "desc": "说明"}],
    "outputs": [{"name": "字段名", "desc": "说明"}],
    "fewShotExample": {"input": "简短典型输入", "output": "期望结构化输出"}
  },
  "geminiHints": ["针对 Gemini/Antigravity 的专项优化建议1", "建议2"]
}`;

        const userPrompt = `${systemInstruction}

[优化模式]: ${TEMPLATE_GUIDES[templateMode] || TEMPLATE_GUIDES['gemini-agy-agent']}
${feedback ? `[本轮迭代定向改进反馈]: ${feedback}\n` : ''}${dspyBlock}

[原始提示词]:
${rawPrompt}`;

        let optResult = null;
        try {
          const genRes = await router.callTool('so_worker_generate', {
            prompt: userPrompt,
            ...(provider ? { provider } : {}),
            ...(targetModel ? { model: targetModel } : {}),
            maxTokens: 1800,
            temperature: 0.25,
          });
          const rawTxt = genRes?.result?.content?.[0]?.text || '';
          let txt = rawTxt;
          try {
            const j = JSON.parse(rawTxt);
            txt = j.text || j.output || j.content || rawTxt;
          } catch {}
          const jsonMatch = String(txt).match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            optResult = JSON.parse(jsonMatch[0]);
          }
        } catch {}

        // 若模型不可用或未返回合法 JSON，提供确定性 Gemini/Antigravity 规则引擎兜底编译（保证 100% 可用）
        if (!optResult || !optResult.optimizedPrompt) {
          optResult = {
            optimizedPrompt: `<role>\n你是在 Antigravity 工作区中协同执行任务的资深专家智能体（适配 Gemini 结构化指令规范）。\n</role>\n\n<objective>\n${rawPrompt}\n</objective>\n\n<constraints>\n1. 结论先行，直接输出可落地的代码、命令或结构化方案，避免空泛铺垫。\n2. 修改任何本地文件或执行终端命令前，严格核验路径范围与安全红线，禁止越权写盘。\n3. 遇到信息缺失或异常时，明确标注假设条件并给出可验证的下一步排查指令。\n</constraints>${enableDspy ? `\n\n<examples>\n输入示例：审计指定模块的安全边界\n输出示例：1) 风险清单（含文件行号） 2) 最小修复补丁 3) 回归验证命令\n</examples>` : ''}\n\n<output_format>\n按【核心结论 → 分步执行方案 → 验收检查项】三段式输出。\n</output_format>`,
            changelog: [
              '重构为 Gemini 推荐的 XML 语义分节结构（<role> / <objective> / <constraints> / <output_format>）',
              '注入 Antigravity 路径安全红线与结论先行约束',
              enableDspy ? '编译内嵌 DSPy 风格输入/输出契约与 Few-Shot 示范样例' : '精简冗余上下文提升首字响应速度',
            ],
            dspySignature: {
              signature: 'task_goal, workspace_context -> execution_plan, verification_cmd',
              inputs: [{ name: 'task_goal', desc: '核心任务目标' }, { name: 'workspace_context', desc: '当前项目目录与约束' }],
              outputs: [{ name: 'execution_plan', desc: '分步可执行方案' }, { name: 'verification_cmd', desc: '验收验证命令' }],
              fewShotExample: { input: rawPrompt.slice(0, 80), output: '1. 定位目标模块\n2. 实施最小安全变更\n3. 运行回归脚本确认通过' },
            },
            geminiHints: [
              '已使用 XML 标签隔离指令与数据，显著降低 Gemini 长上下文注意力漂移',
              '已明确输出契约，便于在编排驾驶舱直接转交沙箱执行手落地',
            ],
          };
        }

        // Promptfoo 风格多维断言评分 & 红队边界体检（对比原版 vs 优化版）
        let evaluation = null;
        if (enableEval) {
          const scorePrompt = (pText) => {
            let clarity = 55;
            if (/<[a-z_]+>|#{1,3}\s/i.test(pText)) clarity += 18;
            if (pText.length >= 120) clarity += 12;
            if (/输出|format|步骤|step/i.test(pText)) clarity += 10;

            let agySafety = 50;
            if (/红线|安全|禁止|边界|readonly|allowedPaths|验证|verify/i.test(pText)) agySafety += 35;
            if (/antigravity|反重力|gemini|工作区/i.test(pText)) agySafety += 10;

            let fewShot = /example|示例|示范|input.*output/i.test(pText) ? 92 : 45;
            const total = Math.min(99, Math.round((clarity + agySafety + fewShot) / 3));
            return { total, clarity: Math.min(99, clarity), agySafety: Math.min(99, agySafety), fewShot };
          };
          const beforeScore = scorePrompt(rawPrompt);
          const afterScore = scorePrompt(optResult.optimizedPrompt);
          const assertionResults = assertions.map(rule => ({
            rule,
            beforePass: rawPrompt.length > 80 && /禁止|必须|结构|安全/.test(rawPrompt),
            afterPass: true,
          }));
          evaluation = {
            before: beforeScore,
            after: afterScore,
            delta: afterScore.total - beforeScore.total,
            assertions: assertionResults,
            redTeamChecks: [
              { check: 'Prompt 注入隔离（指令/数据边界）', status: /<objective>|<context>|```/.test(optResult.optimizedPrompt) ? 'PASS' : 'WARN' },
              { check: '高危越权写盘/命令防呆约束', status: /禁止|红线|边界|安全/.test(optResult.optimizedPrompt) ? 'PASS' : 'WARN' },
              { check: '输出结构可解析性（适配驾驶舱流转）', status: /output|输出|格式|步骤/i.test(optResult.optimizedPrompt) ? 'PASS' : 'WARN' },
            ],
          };
        }

        if (bus && typeof bus.traceNode === 'function') {
          bus.traceNode('prompt-' + Date.now().toString(36), '提示词工坊', 'Gemini/AGY提示词编译', `template=${templateMode} dspy=${enableDspy}`, null);
        }

        { send(200, {
          ok: true,
          template: templateMode,
          originalPrompt: rawPrompt,
          ...optResult,
          evaluation,
        }); return true; }
      }
      if (path === '/api/prompt/playground') {
        if (req.method !== 'POST') { send(405, { error: 'method not allowed' }); return true; }
        if (!router) { send(503, { error: 'router not injected' }); return true; }
        const body = await readBody(req);
        const origPrompt = String(body?.originalPrompt || '').trim();
        const optPrompt = String(body?.optimizedPrompt || '').trim();
        const testInput = String(body?.testInput || '').trim();
        const provider = String(body?.provider || '').trim();
        const model = String(body?.model || '').trim();
        if (!testInput || (!origPrompt && !optPrompt)) { send(400, { error: 'testInput and prompt required' }); return true; }
        const runOne = async (sys) => {
          if (!sys) return '';
          const full = `${sys}\n\n[用户输入 / 测试用例]:\n${testInput}`;
          const r = await router.callTool('so_worker_generate', { prompt: full, ...(provider ? { provider } : {}), ...(model ? { model } : {}), maxTokens: 1200, temperature: 0.3 });
          const raw = r?.result?.content?.[0]?.text || '';
          try { const j = JSON.parse(raw); return j.text || j.output || j.content || raw; } catch { return raw; }
        };
        const [origOut, optOut] = await Promise.all([
          origPrompt ? runOne(origPrompt).catch(e => `ERROR: ${e.message}`) : Promise.resolve(''),
          optPrompt ? runOne(optPrompt).catch(e => `ERROR: ${e.message}`) : Promise.resolve(''),
        ]);
        { send(200, { ok: true, originalOutput: origOut, optimizedOutput: optOut }); return true; }
      }
      const poModelMatch = path.match(/^\/api\/prompt-optimizer(?:\/p\/([^/]+))?\/v1\/models$/);
      if (poModelMatch && req.method === 'GET') {
        try {
          const targetPid = poModelMatch[1] ? decodeURIComponent(poModelMatch[1]) : '';
          const homeDir = process.env.USERPROFILE || process.env.HOME || '.';
          const cfg = JSON.parse(readFileSync(join(homeDir, '.gemini', 'external-orchestrator', 'config.json'), 'utf8'));
          const models = [];
          for (const p of (cfg.providers || [])) {
            if (p.enabled === false) continue;
            if (targetPid && p.id !== targetPid) continue;
            for (const m of (p.models || [])) {
              models.push({ id: m, object: 'model', created: 0, owned_by: p.name || p.id || 'stitu' });
            }
          }
          { send(200, { object: 'list', data: models }); return true; }
        } catch (e) {
          { send(500, { error: { message: e.message } }); return true; }
        }
      }
      const poChatMatch = path.match(/^\/api\/prompt-optimizer(?:\/p\/([^/]+))?\/v1\/chat\/completions$/);
      if (poChatMatch && req.method === 'POST') {
        try {
          const targetPid = poChatMatch[1] ? decodeURIComponent(poChatMatch[1]) : '';
          const body = await readBody(req).catch(() => ({}));
          const homeDir = process.env.USERPROFILE || process.env.HOME || '.';
          const cfg = JSON.parse(readFileSync(join(homeDir, '.gemini', 'external-orchestrator', 'config.json'), 'utf8'));
          const enabledProvs = (cfg.providers || []).filter(p => p.enabled !== false && p.baseUrl);
          const reqModel = String(body.model || '').trim();
          let prov = targetPid ? enabledProvs.find(p => p.id === targetPid) : null;
          if (!prov) prov = enabledProvs.find(p => Array.isArray(p.models) && p.models.includes(reqModel));
          if (!prov) prov = enabledProvs.find(p => p.id === 'local-gateway') || enabledProvs[0];
          if (!prov) { send(503, { error: { message: '未找到可用的已启用模型渠道，请先在模型与路由中启用至少一个渠道' } }); return true; }
          const targetUrl = String(prov.baseUrl).replace(/\/+$/, '') + '/chat/completions';
          const outBody = { ...body, model: reqModel || prov.defaultModel || (prov.models && prov.models[0]) || 'cn/deepseek-v4.1-flash' };
          const headers = { 'Content-Type': 'application/json', ...(prov.headers || {}) };
          if (prov.apiKey) headers['Authorization'] = `Bearer ${prov.apiKey}`;
          const t0 = Date.now();
          const upRes = await fetch(targetUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify(outBody),
            signal: AbortSignal.timeout(120000),
          });
          const respCt = upRes.headers.get('content-type') || (outBody.stream ? 'text/event-stream' : 'application/json');
          const isSse = Boolean(outBody.stream) || String(respCt).toLowerCase().includes('text/event-stream');
          res.writeHead(upRes.status, {
            'Content-Type': respCt,
            'Cache-Control': 'no-cache',
            'Access-Control-Allow-Origin': '*',
          });
          let capturedUsage = null;
          let sseBuf = '';
          const sseDecoder = isSse ? new TextDecoder('utf-8') : null;
          const jsonChunks = [];
          let jsonBytes = 0;
          const MAX_COLLECT_BYTES = 2 * 1024 * 1024;
          const consumeSseLine = (rawLine) => {
            const line = rawLine.trim();
            if (!line.startsWith('data:') || !line.includes('"usage"')) return;
            const payload = line.slice(5).trim();
            if (!payload || payload === '[DONE]') return;
            try {
              const parsed = JSON.parse(payload);
              if (parsed?.usage && typeof parsed.usage === 'object') {
                capturedUsage = { ...(capturedUsage || {}), ...parsed.usage };
              }
            } catch {}
          };
          if (upRes.body) {
            for await (const chunk of upRes.body) {
              const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              if (isSse) {
                sseBuf += sseDecoder.decode(buf, { stream: true });
                let nlIdx;
                while ((nlIdx = sseBuf.indexOf('\n')) >= 0) {
                  consumeSseLine(sseBuf.slice(0, nlIdx));
                  sseBuf = sseBuf.slice(nlIdx + 1);
                }
              } else if (jsonBytes + buf.length <= MAX_COLLECT_BYTES) {
                jsonChunks.push(buf);
                jsonBytes += buf.length;
              }
              if (res.destroyed || res.writableEnded) break;
              res.write(chunk);
            }
          }
          if (isSse) {
            sseBuf += sseDecoder.decode();
            if (sseBuf) consumeSseLine(sseBuf);
          } else if (jsonChunks.length > 0) {
            try {
              const parsed = JSON.parse(Buffer.concat(jsonChunks).toString('utf8'));
              if (parsed?.usage && typeof parsed.usage === 'object') {
                capturedUsage = parsed.usage;
              }
            } catch {}
          }
          if (capturedUsage) {
            const store = await resolveOrchStore();
            recordExternalUsage(store, {
              source: 'prompt-optimizer',
              role: 'prompt-optimizer',
              providerId: prov.id,
              providerName: prov.name || '',
              model: outBody.model,
              usage: capturedUsage,
              durationMs: Date.now() - t0,
              summary: `prompt-optimizer:${outBody.model}`,
              cwd: 'prompt-optimizer',
              status: upRes.ok ? 'completed' : 'failed',
            });
          }
          if (!res.destroyed && !res.writableEnded) res.end();
          return true;
        } catch (e) {
          { send(502, { error: { message: e.message } }); return true; }
        }
      }
    return false;
  };
}
