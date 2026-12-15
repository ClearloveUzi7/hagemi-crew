// tree-hash.mjs — 计算源码目录的树哈希（SHA-256）
// 用法: node tree-hash.mjs <dirPath> [exclusions...]
// 输出: { path, fileCount, sha256 }
// 排除规则: .git, node_modules, tmp, *.log, *.bak*, *backup*, snapshots, runs, active-runs

import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

const DEFAULT_EXCLUDE = [
  '.git', 'node_modules', 'tmp', 'temp', '.cache',
  'snapshots', 'runs', 'active-runs', '__pycache__', '.pytest_cache',
];

const EXCLUDE_PATTERNS = [
  /\.log$/i,
  /\.bak/i,
  /backup/i,
  /\.tmp$/i,
  /\.swp$/i,
];

async function walk(dir, root, excludeSet, files) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); }
  catch { return; }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (excludeSet.has(e.name)) continue;
      await walk(full, root, excludeSet, files);
    } else if (e.isFile()) {
      const rel = relative(root, full).split(sep).join('/');
      if (EXCLUDE_PATTERNS.some(p => p.test(rel))) continue;
      files.push(rel);
    }
  }
}

async function fileHash(filePath) {
  const { readFile } = await import('node:fs/promises');
  const buf = await readFile(filePath);
  return createHash('sha256').update(buf).digest('hex');
}

async function main() {
  const dir = process.argv[2];
  if (!dir) { console.error('Usage: node tree-hash.mjs <dirPath>'); process.exit(1); }
  const extraExclude = process.argv.slice(3);
  const excludeSet = new Set([...DEFAULT_EXCLUDE, ...extraExclude]);
  const root = dir.replace(/\/$/, '');
  const files = [];
  await walk(root, root, excludeSet, files);
  files.sort();
  const hash = createHash('sha256');
  for (const f of files) {
    const fh = await fileHash(join(root, f));
    hash.update(f);
    hash.update(fh);
  }
  const treeSha = hash.digest('hex');
  console.log(JSON.stringify({ path: root, fileCount: files.length, sha256: treeSha }, null, 2));
}

main().catch(e => { console.error(e); process.exit(1); });
