// uninstall.mjs · S9 更新回滚卸载 P6
// 原子卸载 + 恢复原 4 插件 + 同名 MCP server 前置验证
//
// 设计依据：
// - S9 定义：uninstall.mjs + 卸载演练 + 同名 MCP server 前置验证（D13 B-11）
// - D13 B-11: 同名 MCP server 硬错，A/C 无法并行 A/B，只能串行切换 + 回滚窗口
// - 门4（交付确认）：卸载演练完整退回原 4 插件 + 无残留 + 同名 MCP 前置闭环
//
// 卸载流程：
// 1. 备份当前单插件状态（junction 目标 + .versions）
// 2. 删除单插件 junction
// 3. 恢复原 4 插件 MCP 配置（从备份）
// 4. 验证无残留（单插件目录/配置/进程）
// 5. 同名 MCP 串行切换验证
// 6. C5 回滚验证（一键重装单插件）

import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, lstatSync, readlinkSync, readdirSync, cpSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { atomicPublish } from './publish.mjs';

const LOG_TAG = '[stitu-o-uninstall]';
const ROOT = resolve(import.meta.dirname, '..');
const PLUGIN_LINK = join(ROOT, 'plugin');
const VERSIONS_DIR = join(ROOT, '.versions');
const BACKUP_DIR = join(ROOT, '.uninstall-backup');

// 原 4 插件 MCP 配置目录
const MCP_ROOT = resolve(homedir(), '.gemini/antigravity/mcp');
const ORIGINAL_MCP_DIRS = [
  'azure-orbit_azure-orbit',
  'external-orchestrator_orch',
  'agy-agency-agents_agy-agency-agents',
  'auto-continue_auto-continue',
];
// 单插件 MCP server 名
const SINGLE_MCP_NAME = 'stitu-o-workbench';

function log(msg) { console.error(`${LOG_TAG} ${msg}`); }

// 备份当前状态
function backup() {
  log('BACKUP start');
  mkdirSync(BACKUP_DIR, { recursive: true });
  const manifest = { backedUpAt: new Date().toISOString(), pluginLink: PLUGIN_LINK, versions: [] };
  // 备份 junction 目标
  if (existsSync(PLUGIN_LINK)) {
    const st = lstatSync(PLUGIN_LINK);
    manifest.junctionTarget = st.isSymbolicLink() ? readlinkSync(PLUGIN_LINK, 'utf8') : 'not-symlink';
  }
  // 备份 .versions 列表
  if (existsSync(VERSIONS_DIR)) {
    manifest.versions = readdirSync(VERSIONS_DIR).filter(d => d.startsWith('plugin-v'));
  }
  // 备份原 4 插件 MCP 配置（如果存在）
  manifest.mcpBackups = [];
  for (const d of ORIGINAL_MCP_DIRS) {
    const p = join(MCP_ROOT, d);
    if (existsSync(p)) {
      const dest = join(BACKUP_DIR, d);
      cpSync(p, dest, { recursive: true });
      manifest.mcpBackups.push(d);
    }
  }
  writeFileSync(join(BACKUP_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  log(`BACKUP done mcp=${manifest.mcpBackups.length} versions=${manifest.versions.length}`);
  return manifest;
}

// 卸载单插件
export async function uninstall() {
  const results = { test: 'uninstall', steps: [], ok: true };
  function step(name, detail, status = 'ok') {
    results.steps.push({ step: name, detail, status });
    if (status === 'fail') results.ok = false;
    log(`UNINSTALL ${name} ${detail} [${status}]`);
  }

  // 1. 备份
  let manifest;
  try { manifest = backup(); step('BACKUP', `mcp=${manifest.mcpBackups.length}`); }
  catch (e) { step('BACKUP', e.message, 'fail'); return results; }

  // 2. 删除单插件 junction
  if (existsSync(PLUGIN_LINK)) {
    try {
      rmSync(PLUGIN_LINK, { recursive: true, force: true });
      step('REMOVE-JUNCTION', `removed ${PLUGIN_LINK}`);
    } catch (e) { step('REMOVE-JUNCTION', e.message, 'fail'); }
  } else {
    step('REMOVE-JUNCTION', 'not-exist');
  }

  // 3. 恢复原 4 插件 MCP 配置
  let restored = 0;
  for (const d of ORIGINAL_MCP_DIRS) {
    const backupPath = join(BACKUP_DIR, d);
    const origPath = join(MCP_ROOT, d);
    if (existsSync(backupPath)) {
      if (!existsSync(origPath)) {
        mkdirSync(origPath, { recursive: true });
        cpSync(backupPath, origPath, { recursive: true });
        restored++;
      } else {
        // 已存在，跳过（不覆盖）
        restored++;
      }
    }
  }
  step('RESTORE-MCP', `restored=${restored}/${ORIGINAL_MCP_DIRS.length}`);
  if (restored < ORIGINAL_MCP_DIRS.length) results.ok = false;

  // 4. 验证无残留
  const junctionGone = !existsSync(PLUGIN_LINK);
  step('NO-JUNCTION-RESIDUE', `junctionGone=${junctionGone}`, junctionGone ? 'ok' : 'fail');
  // 检查单插件 MCP 配置目录不存在 — 卸载时必须删除单插件 MCP 配置
  const singleMcpPath = join(MCP_ROOT, SINGLE_MCP_NAME);
  let singleMcpRemoved = true;
  if (existsSync(singleMcpPath)) {
    try {
      rmSync(singleMcpPath, { recursive: true, force: true });
      singleMcpRemoved = !existsSync(singleMcpPath);
      log(`REMOVED-SINGLE-MCP ${singleMcpPath}`);
    } catch (e) {
      singleMcpRemoved = false;
      log(`REMOVE-SINGLE-MCP-FAIL ${e.message}`);
    }
  }
  const noSingleMcp = !existsSync(singleMcpPath);
  step('NO-SINGLE-MCP-RESIDUE', `noSingleMcp=${noSingleMcp} removed=${singleMcpRemoved}`, noSingleMcp ? 'ok' : 'fail');
  // .versions 保留（回滚目标）
  const versionsExist = existsSync(VERSIONS_DIR);
  step('VERSIONS-RETAINED', `versionsExist=${versionsExist}`, versionsExist ? 'ok' : 'fail');

  // 5. 同名 MCP 串行切换验证（D13 B-11）
  // 不变量：单插件 MCP server 名与原 4 插件不同名 → 不会硬错
  const singleName = SINGLE_MCP_NAME;
  const origNames = ORIGINAL_MCP_DIRS.map(d => d.split('_')[0]);
  const noNameCollision = !origNames.includes(singleName);
  step('MCP-NO-COLLISION', `single=${singleName} orig=${origNames.join(',')} collision=${!noNameCollision}`, noNameCollision ? 'ok' : 'fail');

  // 串行切换验证：卸载后原 4 插件目录可独立访问
  const allOrigAccessible = ORIGINAL_MCP_DIRS.every(d => existsSync(join(MCP_ROOT, d)));
  step('MCP-SERIAL-ACCESS', `allAccessible=${allOrigAccessible}`, allOrigAccessible ? 'ok' : 'fail');

  // 注：C5 回滚验证（一键重装单插件）已拆到独立演练脚本 scratch/reinstall-drill.mjs
  // 真实 uninstall() 不再混入重装逻辑 — 卸载就是卸载，不自己重装回来

  results.ok = results.steps.every(s => s.status !== 'fail');
  return results;
}

// 同名 MCP 前置验证（D13 B-11）
function verifySameNameMcp() {
  const results = { test: 'same-name-mcp', steps: [], ok: true };
  function step(name, detail, status = 'ok') {
    results.steps.push({ step: name, detail, status });
    if (status === 'fail') results.ok = false;
    log(`MCP-VERIFY ${name} ${detail} [${status}]`);
  }

  // D13 B-11: 同名 MCP server 硬错 — A/C 无法并行 A/B，只能串行切换 + 回滚窗口
  // 验证：单插件 server 名 ≠ 原 4 plugin server 名
  const singleServer = SINGLE_MCP_NAME;
  const origServers = ORIGINAL_MCP_DIRS.map(d => d.split('_')[0]);
  const collision = origServers.includes(singleServer);
  step('NO-NAME-COLLISION', `single=${singleServer} orig=${origServers.join(',')}`, collision ? 'fail' : 'ok');

  // 验证：串行切换可行 — 卸载单插件后原 4 插件可独立恢复
  const canSerialSwitch = ORIGINAL_MCP_DIRS.every(d => {
    const p = join(MCP_ROOT, d);
    return existsSync(p);
  });
  step('SERIAL-SWITCH-FEASIBLE', `all4Exist=${canSerialSwitch}`, canSerialSwitch ? 'ok' : 'fail');

  // 验证：回滚窗口存在 — .versions 或 .uninstall-backup 保留历史版本可回滚
  const versions = existsSync(VERSIONS_DIR) ? readdirSync(VERSIONS_DIR).filter(d => d.startsWith('plugin-v')) : [];
  const backupExists = existsSync(BACKUP_DIR);
  const rollbackWindow = versions.length >= 1 || backupExists;
  step('ROLLBACK-WINDOW', `versions=${versions.length} backup=${backupExists}`, rollbackWindow ? 'ok' : 'fail');

  results.ok = results.steps.every(s => s.status !== 'fail');
  return results;
}

// CLI 入口
const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename);
if (isMain) {
  const cmd = process.argv[2];
  if (cmd === 'uninstall') {
    uninstall().then(r => {
      console.log(JSON.stringify(r, null, 2));
      process.exit(r.ok ? 0 : 1);
    });
  } else if (cmd === 'verify-mcp') {
    const r = verifySameNameMcp();
    console.log(JSON.stringify(r, null, 2));
    process.exit(r.ok ? 0 : 1);
  } else {
    console.log('Usage: uninstall.mjs [uninstall|verify-mcp]');
  }
}

export { verifySameNameMcp, backup, ORIGINAL_MCP_DIRS, SINGLE_MCP_NAME };
