// publish.mjs · S5 装配成立
// 原子发布 + 防双注册 + C5 回滚验证
//
// 设计依据：
// - D7: 发布形态 junction vs 目录，补 managedFiles junction 哈希
// - C5: 原子发布回滚验证，确认可一键退回
// - ADR-013: 版本号策略
//
// 发布策略：
// 1. 新版本写入 plugin-v<timestamp>/ 目录
// 2. 健康检查通过
// 3. 原子切换：junction 重指向（Windows junction 不需要管理员）
// 4. 旧版本保留为回滚目标
// 5. C5 验证：一键回滚到旧版本

import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, statSync, readdirSync, cpSync, symlinkSync } from 'node:fs';
import { resolve, join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { antiDoubleRegistration } from './assemble.mjs';

const LOG_TAG = '[stitu-o]';
const ROOT = resolve(import.meta.dirname, '..');
const PLUGIN_LINK = join(ROOT, 'plugin');
const VERSIONS_DIR = join(ROOT, '.versions');

// 计算目录树哈希
export function dirHash(dir) {
  const hash = createHash('sha256');
  function walk(d) {
    const entries = readdirSync(d).sort();
    for (const e of entries) {
      const full = join(d, e);
      const rel = relative(dir, full);
      hash.update(rel);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else hash.update(readFileSync(full));
    }
  }
  if (existsSync(dir)) walk(dir);
  return hash.digest('hex');
}

// 创建 junction（Windows，不需要管理员权限）
async function createJunction(linkPath, targetPath) {
  try {
    if (existsSync(linkPath)) {
      rmSync(linkPath, { recursive: true, force: true });
    }
    symlinkSync(targetPath, linkPath, 'junction');
    return { ok: true };
  } catch (err) {
    try {
      rmSync(linkPath, { recursive: true, force: true });
      cpSync(targetPath, linkPath, { recursive: true });
      return { ok: true, method: 'copy' };
    } catch (e2) {
      return { ok: false, error: e2.message };
    }
  }
}

// 原子发布
export async function atomicPublish(pluginDir, options = {}) {
  const { verify = true, maxRollback = 3 } = options;
  const results = { steps: [], ok: true };
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const versionDir = join(VERSIONS_DIR, `plugin-v-${ts}`);

  function step(name, detail, status = 'ok') {
    results.steps.push({ step: name, detail, status, ts: new Date().toISOString() });
    console.error(`${LOG_TAG} publish ${name} ${detail}`);
  }

  // Step 1: 创建版本目录
  mkdirSync(versionDir, { recursive: true });
  step('VERSION-DIR', versionDir);

  // Step 2: 复制插件文件到版本目录
  cpSync(pluginDir, versionDir, { recursive: true });
  const hash = dirHash(versionDir);
  step('COPY', `hash=${hash.slice(0, 16)}`);

  // Step 3: 健康检查（如果 verify）
  if (verify) {
    const pluginJson = JSON.parse(readFileSync(join(versionDir, 'plugin.json'), 'utf8'));
    const manifestName = String(pluginJson.name || pluginJson.id || '').trim();
    const okName = pluginJson.id === 'stitu-o-workbench' || manifestName === 'stitu-o-workbench' || manifestName === 'hagemi-crew';
    if (!okName) {
      step('HEALTH-CHECK', 'invalid plugin.json', 'fail');
      results.ok = false;
    } else {
      step('HEALTH-CHECK', `name=${manifestName}`);
    }
  }

  if (!results.ok) {
    rmSync(versionDir, { recursive: true, force: true });
    return { ...results, error: 'health check failed, version discarded' };
  }

  // Step 4: 记录当前版本（回滚目标）
  const currentHash = existsSync(PLUGIN_LINK) ? dirHash(PLUGIN_LINK) : null;
  const rollbackFile = join(VERSIONS_DIR, 'rollback-info.json');
  const rollbackInfo = {
    previousVersion: currentHash,
    newVersion: hash,
    versionDir,
    publishedAt: new Date().toISOString(),
  };
  writeFileSync(rollbackFile, JSON.stringify(rollbackInfo, null, 2), 'utf8');
  step('ROLLBACK-INFO', `prev=${currentHash ? currentHash.slice(0, 16) : 'null'} new=${hash.slice(0, 16)}`);

  // Step 5: 原子切换 — junction 重指向
  const junctionResult = await createJunction(PLUGIN_LINK, versionDir);
  if (!junctionResult.ok) {
    step('JUNCTION', junctionResult.error, 'fail');
    results.ok = false;
    return { ...results, error: 'junction failed' };
  }
  step('JUNCTION', `method=${junctionResult.method || 'junction'} link=${PLUGIN_LINK} -> ${versionDir}`);

  // Step 6: 验证切换后哈希一致
  const verifyHash = dirHash(PLUGIN_LINK);
  if (verifyHash !== hash) {
    step('VERIFY', `hash mismatch ${verifyHash.slice(0,16)} != ${hash.slice(0,16)}`, 'fail');
    results.ok = false;
    // 自动回滚
    if (currentHash) {
      await rollback();
    }
    return { ...results, error: 'hash mismatch after publish' };
  }
  step('VERIFY', `hash match ${hash.slice(0, 16)}`);

  step('PUBLISH-DONE', `ok=true versionDir=${versionDir}`);
  return { ...results, versionDir, hash };
}

// 回滚到上一个版本
export async function rollback() {
  const results = { steps: [], ok: true };
  function step(name, detail, status = 'ok') {
    results.steps.push({ step: name, detail, status, ts: new Date().toISOString() });
    console.error(`${LOG_TAG} rollback ${name} ${detail}`);
  }

  const rollbackFile = join(VERSIONS_DIR, 'rollback-info.json');
  if (!existsSync(rollbackFile)) {
    step('NO-ROLLBACK', 'no rollback-info.json');
    return { ok: false, error: 'no rollback info' };
  }

  const info = JSON.parse(readFileSync(rollbackFile, 'utf8'));
  if (!info.previousVersion) {
    step('NO-PREVIOUS', 'no previous version to rollback to');
    return { ok: false, error: 'no previous version' };
  }

  // 找到 previousVersion 对应的版本目录
  const versions = existsSync(VERSIONS_DIR) ? readdirSync(VERSIONS_DIR).filter(d => d.startsWith('plugin-v-')) : [];
  let targetDir = null;
  for (const v of versions) {
    const dir = join(VERSIONS_DIR, v);
    const h = dirHash(dir);
    if (h === info.previousVersion) { targetDir = dir; break; }
  }

  if (!targetDir) {
    step('NOT-FOUND', `previous version dir not found for hash ${info.previousVersion.slice(0,16)}`);
    return { ok: false, error: 'previous version dir not found' };
  }

  // 原子切换回旧版本
  const junctionResult = await createJunction(PLUGIN_LINK, targetDir);
  if (!junctionResult.ok) {
    step('ROLLBACK-JUNCTION', junctionResult.error, 'fail');
    return { ok: false, error: junctionResult.error };
  }
  step('ROLLBACK-JUNCTION', `link -> ${targetDir}`);

  // 验证
  const verifyHash = dirHash(PLUGIN_LINK);
  if (verifyHash !== info.previousVersion) {
    step('VERIFY', 'hash mismatch after rollback', 'fail');
    return { ok: false, error: 'hash mismatch after rollback' };
  }
  step('VERIFY', `hash match ${verifyHash.slice(0, 16)}`);

  step('ROLLBACK-DONE', `ok=true target=${targetDir}`);
  return { ok: true, targetDir, hash: verifyHash };
}

// C5 回滚验证测试：发布 → rollback → 验证一致
export async function c5RollbackTest(pluginDir) {
  const results = { test: 'C5-rollback', steps: [], ok: true };
  function step(name, detail, status = 'ok') {
    results.steps.push({ step: name, detail, status });
    console.error(`${LOG_TAG} c5 ${name} ${detail}`);
  }

  // 发布 v1
  const pub1 = await atomicPublish(pluginDir);
  step('PUBLISH-1', `ok=${pub1.ok} hash=${pub1.hash?.slice(0, 16)}`);
  if (!pub1.ok) { results.ok = false; return results; }

  // 记录 v1 hash
  const v1Hash = pub1.hash;

  // 修改 plugin.json 模拟新版本
  const pluginJsonPath = join(pluginDir, 'plugin.json');
  const origJson = readFileSync(pluginJsonPath, 'utf8');
  const modified = JSON.parse(origJson);
  modified.version = '2.0.4-test';
  writeFileSync(pluginJsonPath, JSON.stringify(modified, null, 2), 'utf8');

  // 发布 v2
  const pub2 = await atomicPublish(pluginDir);
  step('PUBLISH-2', `ok=${pub2.ok} hash=${pub2.hash?.slice(0, 16)}`);
  if (!pub2.ok) { results.ok = false; return results; }

  // 验证 v2 已生效
  const currentHash = dirHash(PLUGIN_LINK);
  if (currentHash !== pub2.hash) {
    step('VERIFY-V2', `hash mismatch`, 'fail');
    results.ok = false;
  } else {
    step('VERIFY-V2', 'v2 active');
  }

  // 回滚到 v1
  const rb = await rollback();
  step('ROLLBACK', `ok=${rb.ok}`);
  if (!rb.ok) { results.ok = false; return results; }

  // 验证回滚后 hash = v1Hash
  const afterRollbackHash = dirHash(PLUGIN_LINK);
  if (afterRollbackHash !== v1Hash) {
    step('VERIFY-ROLLBACK', `hash mismatch ${afterRollbackHash.slice(0,16)} != ${v1Hash.slice(0,16)}`, 'fail');
    results.ok = false;
  } else {
    step('VERIFY-ROLLBACK', `hash match v1 ${v1Hash.slice(0, 16)}`);
  }

  // 恢复原始 plugin.json
  writeFileSync(pluginJsonPath, origJson, 'utf8');

  results.ok = results.steps.every(s => s.status !== 'fail');
  return results;
}

// CLI 入口
const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename);
if (isMain) {
  const cmd = process.argv[2];
  if (cmd === 'publish') {
    const pluginDir = process.argv[3] || PLUGIN_LINK;
    atomicPublish(pluginDir).then(r => {
      console.log(JSON.stringify(r, null, 2));
      process.exit(r.ok ? 0 : 1);
    });
  } else if (cmd === 'rollback') {
    rollback().then(r => {
      console.log(JSON.stringify(r, null, 2));
      process.exit(r.ok ? 0 : 1);
    });
  } else if (cmd === 'c5-test') {
    const pluginDir = process.argv[3] || PLUGIN_LINK;
    c5RollbackTest(pluginDir).then(r => {
      console.log(JSON.stringify(r, null, 2));
      process.exit(r.ok ? 0 : 1);
    });
  } else {
    console.log('Usage: publish.mjs [publish|rollback|c5-test] [pluginDir]');
  }
}
