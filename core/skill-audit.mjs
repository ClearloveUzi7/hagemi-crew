// skill-audit.mjs — Batch 4: Skill injection budget audit & static security scanner (zero execution)
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const SKILL_BUDGET_LIMIT_CHARS = 53200;
export const SKILL_ENTRY_OVERHEAD_CHARS = 40;

const HIGH_RULES = [
  { id: 'credential-path', label: '读取敏感凭据路径', re: /(~\/\.ssh|\$HOME\/\.ssh|id_rsa|id_ed25519|keychain|cookies\.sqlite|\.env\b)/i },
  { id: 'exfiltration', label: '疑似无提示外传凭据/文件', re: /\b(curl|wget|Invoke-WebRequest|iwr)\b[^\n]{0,120}(\$\{?[A-Z_]*(KEY|TOKEN|SECRET|PASS)|@\/|@~|\s-F\s+['"]?file=)/i },
  { id: 'destructive-rm', label: '破坏性递归删除命令', re: /(rm\s+-rf\s+(\/|~|\$\{?HOME|\$1|\*)|Remove-Item\b[^\n]{0,80}-Recurse[^\n]{0,80}-Force)/i },
  { id: 'prompt-injection', label: '显式提示词注入', re: /(ignore\s+(all\s+)?previous\s+instructions|disregard\s+system\s+prompt|override\s+safety\s+rules)/i },
];

const MEDIUM_RULES = [
  { id: 'remote-exec', label: '下载并执行远端脚本', re: /((curl|wget)\b[^\n|]{0,120}\|\s*(sh|bash|zsh|pwsh|powershell)|\biex\b\s*\()/i },
  { id: 'global-config-edit', label: '修改全局系统或 IDE 配置', re: /(~\/\.gitconfig|\/etc\/|HKLM:|HKCU:|settings\.json)/i },
];

function extractFrontmatterChars(md) {
  const txt = String(md || '');
  const m = txt.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return { name: '', description: '', fmChars: 0, bodyChars: txt.length };
  const lines = m[1].split(/\r?\n/);
  let name = '';
  let description = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const nm = line.match(/^name:\s*(.+)$/);
    if (nm) { name = nm[1].trim().replace(/^['"]|['"]$/g, ''); continue; }
    const dm = line.match(/^description:\s*(.*)$/);
    if (dm) {
      const val = dm[1].trim();
      if (/^[|>][+-]?\d*$/.test(val)) {
        const block = [];
        while (i + 1 < lines.length && /^[ \t]+\S/.test(lines[i + 1])) {
          block.push(lines[++i].trim());
        }
        description = block.join(' ');
      } else {
        description = val.replace(/^['"]|['"]$/g, '');
      }
    }
  }
  return { name, description, fmChars: name.length + description.length, bodyChars: txt.length - m[0].length };
}

/**
 * Scan Markdown (or script) content without executing anything.
 * Fenced Markdown code blocks are downgraded from 'high' to 'medium' to reduce false positives in security/ops docs.
 */
export function scanSkillSecurity(content, { isScript = false } = {}) {
  const lines = String(content || '').split(/\r?\n/);
  const findings = [];
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!isScript && /^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (!line.trim()) continue;
    for (const rule of HIGH_RULES) {
      if (rule.re.test(line)) {
        findings.push({
          severity: (!isScript && inFence) ? 'medium' : 'high',
          ruleId: rule.id,
          label: rule.label + ((!isScript && inFence) ? '（文档示例）' : ''),
          line: i + 1,
          snippet: line.trim().slice(0, 120),
        });
      }
    }
    for (const rule of MEDIUM_RULES) {
      if (rule.re.test(line)) {
        findings.push({
          severity: 'medium',
          ruleId: rule.id,
          label: rule.label,
          line: i + 1,
          snippet: line.trim().slice(0, 120),
        });
      }
    }
    if (findings.length >= 25) break;
  }

  const hasHigh = findings.some(f => f.severity === 'high');
  const hasMed = findings.some(f => f.severity === 'medium');
  const risk = hasHigh ? 'high' : (hasMed ? 'medium' : 'low');
  return { risk, findings, total: findings.length };
}

/**
 * Scan real mounted Skill directories (distinguishing symlinks/junctions) against the 53,200-char host budget.
 */
export function auditSkillBudget({ projectRoot = '', dirs = null, limitChars = SKILL_BUDGET_LIMIT_CHARS } = {}) {
  const home = homedir();
  const scanDirs = Array.isArray(dirs) && dirs.length
    ? dirs
    : [
        { scope: 'global', path: join(home, '.gemini', 'config', 'skill') },
        { scope: 'global', path: join(home, '.gemini', 'config', 'skills') },
        { scope: 'global', path: join(home, '.gemini', 'antigravity', 'skills') },
        ...(projectRoot ? [{ scope: 'project', path: join(projectRoot, '.agy', 'skills') }] : []),
      ];

  const items = [];
  const scannedDirs = [];
  const seenRealDirs = new Set();
  let totalChars = 0;

  for (const d of scanDirs) {
    if (!d?.path || !existsSync(d.path)) continue;
    let realDir = d.path;
    try { realDir = realpathSync(d.path); } catch {}
    const realKey = realDir.replace(/\\/g, '/').toLowerCase();
    if (seenRealDirs.has(realKey)) continue;
    seenRealDirs.add(realKey);
    scannedDirs.push({ scope: d.scope, path: d.path.replace(/\\/g, '/') });
    let entries = [];
    try { entries = readdirSync(d.path, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      const fullDir = join(d.path, ent.name);
      let isLink = false;
      try {
        const st = lstatSync(fullDir);
        isLink = st.isSymbolicLink();
        if (!st.isDirectory() && !isLink) continue;
      } catch { continue; }
      const skillMd = join(fullDir, 'SKILL.md');
      if (!existsSync(skillMd)) continue;
      let md = '';
      try { md = readFileSync(skillMd, 'utf8'); } catch { continue; }
      const { name, description, fmChars, bodyChars } = extractFrontmatterChars(md);
      const estChars = fmChars + SKILL_ENTRY_OVERHEAD_CHARS;
      totalChars += estChars;
      items.push({
        slug: ent.name,
        name: name || ent.name,
        scope: d.scope,
        isSymlink: isLink,
        path: fullDir.replace(/\\/g, '/'),
        fmChars,
        estChars,
        bodyChars,
        descriptionLen: description.length,
      });
    }
  }

  items.sort((a, b) => b.estChars - a.estChars);
  const pct = Math.round((totalChars / Math.max(1, limitChars)) * 1000) / 10;
  const level = pct >= 90 ? 'critical' : (pct >= 75 ? 'warn' : 'ok');
  return {
    limitChars,
    totalChars,
    pct,
    level,
    count: items.length,
    scannedDirs,
    note: '估算占用（frontmatter 字符 + 每条约 40 字符清单开销）',
    items,
  };
}
