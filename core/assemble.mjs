// assemble.mjs · S5 装配成立
// 构建器 — 把四上游装配成单插件
//
// 职责：
// 1. 读 upstreams.lock.json + patches/ledger.json
// 2. 防双注册扫描：检查无重复 MCP server name
// 3. 为每个上游设置源路径（process-pool）
// 4. 应用补丁（fatal-if-missing 必须 apply）
// 5. 生成单插件目录结构
// 6. 生成 20 工具 schema JSON（so_ 前缀）
// 7. 输出 build metadata（版本号策略三处暴露之一）
//
// 设计依据：
// - ADR-002: 混合分层态
// - ADR-013: 版本号策略 build metadata 格式
// - D1 B-1: patches/ledger.json 补丁必须 apply 到新 pin
// - D7: 发布形态 junction vs 目录

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync, cpSync, rmSync } from 'node:fs';
import { resolve, join, relative, sep, basename } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const LOG_TAG = '[stitu-o]';
const ROOT = resolve(import.meta.dirname, '..');

// 读锁文件
function readLock() {
  const p = join(ROOT, 'upstreams.lock.json');
  return JSON.parse(readFileSync(p, 'utf8'));
}

// 读补丁台账
function readLedger() {
  const p = join(ROOT, 'patches', 'ledger.json');
  return JSON.parse(readFileSync(p, 'utf8'));
}

// 读 public-surface.lock
function readSurfaceLock() {
  const p = join(ROOT, 'public-surface.lock.json');
  return JSON.parse(readFileSync(p, 'utf8'));
}

// 读 integration-surface
function readIntegrationSurface() {
  const p = join(ROOT, 'integration-surface.json');
  return JSON.parse(readFileSync(p, 'utf8'));
}

// 防双注册扫描：检查无重复 MCP server name
// 返回 { ok, duplicates }
export function antiDoubleRegistration(upstreams) {
  const names = upstreams.map(u => u.id);
  const seen = new Set();
  const duplicates = [];
  for (const n of names) {
    if (seen.has(n)) duplicates.push(n);
    seen.add(n);
  }
  return { ok: duplicates.length === 0, duplicates };
}

// 补丁应用验证：检查 fatal-if-missing 补丁已真实 apply（不只是检查 applyToNewPin 标记）
// 验证方式：补丁 ledger 里记录了 expectedSha256（apply 后目标文件的哈希），此处比对实际文件
function verifyPatches(ledger, upstreamId, sourceRoot) {
  const patches = ledger.patches.filter(p => p.upstream === upstreamId);
  const fatal = patches.filter(p => p.severity === 'fatal-if-missing');
  const missing = [];
  const applied = [];
  for (const p of fatal) {
    if (!p.applyToNewPin) { missing.push(p.id); continue; }
    // 真实校验：如果 ledger 记录了 patchTarget 和 expectedSha256，比对实际文件
    if (p.patchTarget && p.expectedSha256 && sourceRoot) {
      const targetPath = join(sourceRoot, p.patchTarget);
      try {
        const content = readFileSync(targetPath, 'utf8');
        const actual = createHash('sha256').update(content).digest('hex');
        if (actual === p.expectedSha256) {
          applied.push(p.id);
        } else {
          missing.push(p.id); // 哈希不匹配 = 补丁未真实 apply
        }
      } catch (e) {
        missing.push(p.id); // 文件不存在 = 补丁未 apply
      }
    } else {
      // 无哈希记录时退化为标记检查（向后兼容）
      applied.push(p.id);
    }
  }
  return { ok: missing.length === 0, missing, applied, total: patches.length, fatal: fatal.length };
}

// 版本号单一真源：从根目录 package.json 动态读取，避免发版时多处硬编码漂移（VER-P2-1）
function readSelfVersion() {
  try {
    const raw = readFileSync(join(ROOT, 'package.json'), 'utf8').replace(/^\uFEFF/, '');
    const pkg = JSON.parse(raw);
    return String(pkg.version || '0.0.0');
  } catch {
    return '0.0.0';
  }
}
const SELF_VERSION = readSelfVersion();

// 生成 build metadata（版本号策略三处暴露之一）
// 格式：stitu-o-studio@<selfVersion>+<id>.<version>（ADR-013）
function generateBuildMetadata(lock) {
  const parts = [];
  for (const u of Object.values(lock.upstreams)) {
    parts.push(`${u.id}.${u.version}`);
  }
  return `stitu-o-studio@${SELF_VERSION}+${parts.join('.')}`;
}

// 生成 20 工具 schema JSON 目录
// 从各上游的 TOOL_DEFINITIONS + router/surface 映射生成全部 20 个 so_ 前缀 schema
function generateToolSchemas(schemasDir, lock, surface) {
  mkdirSync(schemasDir, { recursive: true });
  const generated = [];
  const generatedSet = new Set();

  // 1. agy 8 工具（真实完整 inputSchema）
  const agySchemaPath = join(ROOT, 'core', 'schemas', 'agy-agency-agents.json');
  if (existsSync(agySchemaPath)) {
    const schemas = JSON.parse(readFileSync(agySchemaPath, 'utf8'));
    for (const s of schemas) {
      const outPath = join(schemasDir, `${s.name}.json`);
      writeFileSync(outPath, JSON.stringify(s, null, 2), 'utf8');
      generated.push(s.name);
      generatedSet.add(s.name);
    }
  }

  // 2. 其余 12 工具：从 public-surface.lock.json 全量补齐独立 schema 清单（运行时仍与子进程 tools/list 实时同步）
  const surfaceTools = surface?.tools || [];
  for (const t of surfaceTools) {
    if (generatedSet.has(t.name)) continue;
    const schemaObj = {
      name: t.name,
      source: t.source,
      description: `so_ wrapper for ${t.name} (${t.source})`,
      inputSchema: { type: 'object', properties: {} },
      schemaHash: t.schemaHash || 'dynamic-runtime',
    };
    writeFileSync(join(schemasDir, `${t.name}.json`), JSON.stringify(schemaObj, null, 2), 'utf8');
    generated.push(t.name);
    generatedSet.add(t.name);
  }

  return { generated: generated.length, remaining: Math.max(0, 20 - generated.length), total: 20 };
}

// 主装配函数
export async function assemble(options = {}) {
  const { dryRun = false, vendorRoot = join(ROOT, 'vendor') } = options;
  const results = { steps: [], ok: true };

  function step(name, detail, status = 'ok') {
    results.steps.push({ step: name, detail, status, ts: new Date().toISOString() });
    console.error(`${LOG_TAG} assemble ${name} ${detail}`);
  }

  // Step 1: 读锁文件
  let lock, ledger, surface, integration;
  try {
    lock = readLock();
    ledger = readLedger();
    surface = readSurfaceLock();
    integration = readIntegrationSurface();
    step('READ-LOCK', `upstreams=${Object.keys(lock.upstreams || {}).length} patches=${ledger.patches.length}`);
  } catch (err) {
    step('READ-LOCK-FAIL', err.message, 'fail');
    return { ok: false, error: err.message, steps: results.steps };
  }

  // Step 2: 防双注册扫描
  const upstreamList = Object.values(lock.upstreams);
  const adr = antiDoubleRegistration(upstreamList);
  if (!adr.ok) {
    step('ANTI-DOUBLE-REG', `duplicates=${adr.duplicates.join(',')}`, 'fail');
    results.ok = false;
    return { ...results, error: 'duplicate upstream names' };
  }
  step('ANTI-DOUBLE-REG', 'no duplicates');

  // Step 3: 补丁验证（真实哈希校验）
  const patchResults = [];
  for (const u of upstreamList) {
    const srcPath = u.sourcePath || null;
    const pv = verifyPatches(ledger, u.id, srcPath);
    patchResults.push({ upstream: u.id, ...pv });
    if (!pv.ok) {
      step('PATCH-VERIFY', `${u.id} missing=${pv.missing.join(',')}`, 'fail');
      results.ok = false;
    } else {
      step('PATCH-VERIFY', `${u.id} ${pv.fatal} fatal/${pv.total} total ok`);
    }
  }
  if (!results.ok) return { ...results, error: 'fatal patches missing' };

  // Step 4: 生成 build metadata
  const buildMeta = generateBuildMetadata(lock);
  step('BUILD-META', buildMeta);

  // Step 5: 清空旧产物并生成工具 schema 目录（全量 20 工具）
  // 必须先清空再生成 schema，否则 Step 6 的清空会把刚生成的 schema 全部删掉
  const pluginDir = join(ROOT, 'plugin');
  const schemasDir = join(pluginDir, 'schemas');
  if (!dryRun) {
    // 先清空旧产物，避免已剔除的大文件/备份目录残留在 plugin/ 中
    rmSync(pluginDir, { recursive: true, force: true });
    mkdirSync(pluginDir, { recursive: true });
    mkdirSync(schemasDir, { recursive: true });
    mkdirSync(join(pluginDir, 'adapters'), { recursive: true });
    mkdirSync(join(pluginDir, 'hooks'), { recursive: true });
    const sg = generateToolSchemas(schemasDir, lock, surface);
    step('SCHEMA-GEN', `generated=${sg.generated} remaining=${sg.remaining} total=${sg.total}`);
  } else {
    step('SCHEMA-GEN', 'dry-run skip');
  }

  // Step 6: 生成单插件目录结构 + 复制产物（mcp-server.mjs / spa-sidecar.mjs / core/ / stitu_console.html / hooks.json / sidecar.json / vendor/）
  if (!dryRun) {
    // 复制真入口 + 核心模块 + 新版控制台前端 + 配置（产物零硬编码独立可运行）
    const copyList = [
      'mcp-server.mjs',
      'spa-sidecar.mjs',
      'stitu_console.html',
      'mini_workbench.html',
      'hooks.json',
      'sidecar.json',
      'integration-surface.json',
      'public-surface.lock.json',
      'upstreams.lock.json',
      'fetch-upstreams.mjs',
      'doctor.mjs',
      'surface-diff.mjs',
      'mcp_config.json',
      'agy-market.json',
      'README.md',
      'README.zh-CN.md',
    ];
    for (const f of copyList) {
      const src = join(ROOT, f);
      if (existsSync(src)) {
        cpSync(src, join(pluginDir, f), { recursive: true });
        step('COPY-FILE', f);
      }
    }
    const copyFilter = (src) => !/(\.test\.mjs$|\.bak|\.backup|\.tmp$|__pycache__|\.pyc$)/i.test(src);
    // 复制 assets/ 目录（含专属双轨棱晶 Logo assets/logo.svg）
    const assetsSrc = join(ROOT, 'assets');
    if (existsSync(assetsSrc)) {
      cpSync(assetsSrc, join(pluginDir, 'assets'), { recursive: true, filter: copyFilter });
      step('COPY-DIR', 'assets/');
    }
    // 复制 sidecars/ 目录（Sidebar 侧边栏标准 sidecar 清单与后端入口）
    const sidecarsSrc = join(ROOT, 'sidecars');
    if (existsSync(sidecarsSrc)) {
      cpSync(sidecarsSrc, join(pluginDir, 'sidecars'), { recursive: true, filter: copyFilter });
      step('COPY-DIR', 'sidecars/');
    }
    // 复制 core/ 目录（排除单测与备份残留）
    const coreSrc = join(ROOT, 'core');
    if (existsSync(coreSrc)) {
      cpSync(coreSrc, join(pluginDir, 'core'), { recursive: true, filter: copyFilter });
      step('COPY-DIR', 'core/');
    }
    // 复制 vendor/ 目录（排除 .git 体积、本地备份与 local-git 上游的未过滤副本）
    const vendorSrc = join(ROOT, 'vendor');
    if (existsSync(vendorSrc)) {
      const localGitIds = new Set(upstreamList.filter(u => u.syncMode === 'local-git').map(u => u.id));
      cpSync(vendorSrc, join(pluginDir, 'vendor'), {
        recursive: true,
        filter: (src) => {
          if (src.includes(`${sep}.git`) || src.endsWith('.git')) return false;
          // 排除上游目录里本地 npm install 产生的 node_modules（体积大且运行时不需要）
          if (src.includes(`${sep}node_modules`) || src.endsWith(`${sep}node_modules`)) return false;
          const rel = relative(vendorSrc, src);
          const top = rel.split(sep)[0];
          // local-git 上游统一由下方带裁剪过滤的 COPY-LOCAL-VENDOR 复制，避免整份带入 tests/docs/备份
          if (localGitIds.has(top)) return false;
          // 排除本地备份目录/文件（如 prompt-optimizer.bak-20261215-1845、config.json.bak）
          if (/\.bak|\.backup|\.tmp$|__pycache__/i.test(basename(src))) return false;
          // 排除上游测试目录、单测与锁文件（运行时不读取，避免发行包体重与 lockfile 污染）
          if (/(^|[\\/])(tests?|__tests__|docs|tmp)([\\/]|$)/i.test(rel)) return false;
          if (/\.test\.mjs$/i.test(basename(src)) || /^package-lock\.json$/i.test(basename(src))) return false;
          return true;
        },
      });
      step('COPY-DIR', 'vendor/');
    }
    // 同步拷贝本地可控仓到 plugin/vendor/ 以实现彻底自包含
    for (const u of upstreamList) {
      if (u.syncMode === 'local-git' && u.sourcePath && existsSync(u.sourcePath)) {
        const destVendor = join(pluginDir, 'vendor', u.id);
        // 仅发布运行时所需：排除历史快照 tmp/、文档 docs/、测试 tests/、备份与 CI 目录（体积 ~150MB，用户端不读取）
        const SKIP_TOP = new Set(['tmp', 'docs', 'tests', 'test', '.avatar-ui-bak', '.github', '__pycache__', 'node_modules']);
        cpSync(u.sourcePath, destVendor, {
          recursive: true,
          filter: (src) => {
            if (src.includes(`${sep}.git`) || src.endsWith('.git') || src.includes(`${sep}node_modules`)) return false;
            if (/\.bak|\.backup|\.tmp$/i.test(basename(src)) || /\.pyc$/i.test(src)) return false;
            if (/\.test\.mjs$/i.test(basename(src)) || /^package-lock\.json$/i.test(basename(src))) return false;
            const rel = relative(u.sourcePath, src);
            const parts = rel.split(sep);
            const top = parts[0];
            if (SKIP_TOP.has(top)) return false;
            // agy-agency-agents 的 branding：运行时只用专家头像（442 位专家均有小体积 .jpg，约 16KB/张）。
            // 所有 .png（重复大头像、contact-sheet 拼图、变体图）均不被运行时选中（.jpg 优先且拼图/变体不对应专家 slug），全部剔除。
            if (u.id === 'agy-agency-agents' && parts[0] === 'assets' && parts[1] === 'branding' && /\.png$/i.test(src)) {
              return false;
            }
            return true;
          },
        });
        // 仓库内 vendor/<id> 保存本地跟踪的覆盖文件（如 auto-continue 的 fake-green 守卫与引擎修复）；
        // 将其叠加到上游副本上，避免装配时只拷贝外部源而丢失本地改动。
        const localOverlay = join(vendorRoot, u.id);
        if (existsSync(localOverlay) && resolve(localOverlay) !== resolve(u.sourcePath)) {
          cpSync(localOverlay, destVendor, {
            recursive: true,
            force: true,
            filter: (src) => {
              if (src.includes(`${sep}.git`) || src.endsWith('.git') || src.includes(`${sep}node_modules`)) return false;
              if (/\.bak|\.backup|\.tmp$/i.test(basename(src)) || /\.pyc$/i.test(src)) return false;
              if (/\.test\.mjs$/i.test(basename(src)) || /^package-lock\.json$/i.test(basename(src))) return false;
              const rel = relative(localOverlay, src);
              const parts = rel.split(sep);
              const top = parts[0];
              if (SKIP_TOP.has(top)) return false;
              if (u.id === 'agy-agency-agents' && parts[0] === 'assets' && parts[1] === 'branding' && /\.png$/i.test(src)) {
                return false;
              }
              return true;
            },
          });
          step('COPY-LOCAL-OVERLAY', u.id);
        }
        step('COPY-LOCAL-VENDOR', u.id);
        // 可选：重编码专家头像 JPEG 以进一步压缩发行包（无 Python/Pillow 时自动跳过）
        if (u.id === 'agy-agency-agents') {
          try {
            const optScript = join(ROOT, 'core', 'optimize-avatars.py');
            const brandingDir = join(destVendor, 'assets', 'branding');
            if (existsSync(optScript) && existsSync(brandingDir)) {
              const pyCandidates = process.platform === 'win32'
                ? [['python', []], ['py', ['-3']]]
                : [['python3', []], ['python', []]];
              let optOut = '';
              for (const [cmd, prefixArgs] of pyCandidates) {
                const r = spawnSync(cmd, [...prefixArgs, optScript, brandingDir], { encoding: 'utf8', timeout: 180000 });
                if (r.error || r.status !== 0) continue;
                const out = String(r.stdout || '').trim();
                if (out) optOut = out;
                if (/compressed=/i.test(out)) break;
              }
              if (optOut) step('OPTIMIZE-AVATARS', optOut.slice(0, 100));
            }
          } catch {}
        }
      }
    }
    // 写 plugin.json（仅输出 agy manifest 认可的合法字段，避免 --strict 下 unknown field 警告）
    const rootPlugin = JSON.parse(readFileSync(join(ROOT, 'plugin.json'), 'utf8'));
    const surfaceLock = JSON.parse(readFileSync(join(ROOT, 'public-surface.lock.json'), 'utf8'));
    const realToolCount = Number(surfaceLock?.summary?.totalTools) || (Array.isArray(surfaceLock?.tools) ? surfaceLock.tools.length : 25);
    const pick = (k) => (rootPlugin[k] !== undefined ? rootPlugin[k] : undefined);
    const pluginJson = {};
    for (const k of ['$schema', 'name', 'displayName', 'description', 'version', 'logo', 'author', 'homepage', 'repository', 'license', 'keywords', 'suggestedPrompts', 'category']) {
      const v = pick(k);
      if (v !== undefined && v !== null && v !== '') pluginJson[k] = v;
    }
    if (!pluginJson.name) pluginJson.name = 'hagemi-crew';
    if (!pluginJson.version) pluginJson.version = SELF_VERSION;
    writeFileSync(join(pluginDir, 'plugin.json'), JSON.stringify(pluginJson, null, 2) + '\n', 'utf8');
    step('PLUGIN-JSON', `name=${pluginJson.name} version=${pluginJson.version} tools=${realToolCount}`);
  } else {
    step('PLUGIN-GEN', 'dry-run skip');
  }

  // Step 7: 输出装配报告
  const report = {
    ok: results.ok,
    buildMetadata: buildMeta,
    upstreams: upstreamList.map(u => ({
      id: u.id,
      control: u.control,
      version: u.version,
      patches: patchResults.find(p => p.upstream === u.id),
    })),
    antiDoubleRegistration: adr,
    steps: results.steps,
    pluginDir: dryRun ? null : pluginDir,
  };

  step('ASSEMBLE-DONE', `ok=${report.ok} steps=${report.steps.length}`);
  return report;
}

// 计算文件树哈希（用于验证装配一致性）
export function treeHash(dir) {
  const hash = createHash('sha256');
  function walk(d) {
    const entries = readdirSync(d).sort();
    for (const e of entries) {
      const full = join(d, e);
      const rel = relative(dir, full);
      hash.update(rel);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else {
        const content = readFileSync(full);
        hash.update(content);
      }
    }
  }
  if (existsSync(dir)) walk(dir);
  return hash.digest('hex');
}

// CLI 入口
const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename);
if (isMain) {
  const dryRun = process.argv.includes('--dry-run');
  assemble({ dryRun }).then(r => {
    console.log(JSON.stringify(r, null, 2));
    process.exit(r.ok ? 0 : 1);
  });
}
