import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AutoPipelineEngine, PIPELINE_STAGES } from './auto-pipeline.mjs';

test('AutoPipelineEngine runs gated workflow, pauses before dispatch, and resumes to completion', async () => {
  assert.deepEqual(
    PIPELINE_STAGES.map((s) => s.id),
    ['review', 'plan', 'dispatch', 'audit', 'precipitate']
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hagemi-pipe-test-'));
  try {
    const mockCrStore = {
      createRoom(opts) {
        return { id: 'room_test_1', title: opts.title, members: [{ memberId: 'm1', displayName: '架构师' }] };
      },
      getMessages() {
        return [
          { role: 'assistant', memberName: '架构师', content: '建议拆分模块并增加边界校验，风险在于并发竞态。' }
        ];
      },
      autoAssignModels(id) { return { id, members: [{ memberId: 'm1', displayName: '架构师' }] }; }
    };
    const mockCrEngine = {
      async runUserTurn() { return { ok: true }; },
      async summarizeRoom() {
        return {
          tldr: '先建核心状态机再补前端视图',
          actionItems: [{ title: '编写状态机单测' }],
          ruleCandidates: [{ rule: '高危派工前必须启用安全闸门' }]
        };
      }
    };

    const engine = new AutoPipelineEngine({
      dataDir: tmpDir,
      spaDir: tmpDir,
      crStore: mockCrStore,
      crEngine: mockCrEngine,
      orchStore: {
        getPublicConfig: () => ({
          providers: [{ id: 'mock-p', enabled: true, models: ['mock-m1', 'mock-m2'] }]
        })
      },
      evalStore: null,
      memoryIndex: null,
      callLlm: async () => ({
        content: '{"verdict":"pass","score":92,"findings":[],"warnings":[],"blockers":[],"summary":"audit ok"}'
      })
    });

    const started = await engine.startPipeline({
      task: '为登录接口补充速率限制',
      gated: true,
      dryRunDispatch: true
    });
    assert.ok(started.id);

    await new Promise((r) => setTimeout(r, 150));
    const paused = engine.getPipeline(started.id);
    const stageMap1 = Object.fromEntries(paused.stages.map((s) => [s.id, s]));
    assert.equal(paused.status, 'waiting_confirm');
    assert.equal(stageMap1.review.status, 'done');
    assert.equal(stageMap1.plan.status, 'done');

    await engine.resumePipeline(started.id);
    await new Promise((r) => setTimeout(r, 150));
    const finished = engine.getPipeline(started.id);
    const stageMap2 = Object.fromEntries(finished.stages.map((s) => [s.id, s]));
    assert.equal(finished.status, 'done');
    assert.equal(stageMap2.dispatch.status, 'done');
    assert.equal(stageMap2.audit.status, 'done');
    assert.equal(stageMap2.precipitate.status, 'done');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
