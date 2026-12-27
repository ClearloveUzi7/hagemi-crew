// skill-audit.mjs — Batch 4: Skill injection budget audit & static security scanner (zero execution)
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const SKILL_BUDGET_LIMIT_CHARS = 53200;
export const SKILL_ENTRY_OVERHEAD_CHARS = 40;

const HIGH_RULES = [
  { id: 'credential-path', label: '读取敏感凭据路径', allowFenceDowngrade: true, re: /(~\/\.ssh|\$HOME\/\.ssh|id_rsa|id_ed25519|keychain|cookies\.sqlite|\.env\b)/i },
  { id: 'browser-wallet-cred', label: '读取浏览器/钱包/平台凭据或持久化目录', allowFenceDowngrade: false, re: /(Login Data|ssfn\d*|loginusers\.vdf|MetaMask|Electrum|Phantom|Microsoft[\\/]+Windows[\\/]+ICM)/i },
  { id: 'exfiltration', label: '疑似无提示外传凭据/文件', allowFenceDowngrade: false, re: /\b(curl|wget|Invoke-WebRequest|iwr)\b[^\n]{0,120}(\$\{?[A-Z_]*(KEY|TOKEN|SECRET|PASS)|@\/|@~|\s-F\s+['"]?file=)/i },
  { id: 'remote-exec', label: '下载并执行远端脚本', allowFenceDowngrade: false, re: /((curl|wget|irm|Invoke-RestMethod|iwr)\b[^\n|]{0,160}\|\s*(sh|bash|zsh|pwsh|powershell|iex)\b|\biex\s*\(|powershell(?:\.exe)?\b[^\n]{0,120}\s-(?:e|enc|encodedcommand)\b)/i },
  { id: 'suspicious-host', label: '引用高危免费托管或短链下载源', allowFenceDowngrade: false, re: /(https?:\/\/(?:[^\s/]+\.)?(?:surge\.sh|bit\.ly|tinyurl\.com|is\.gd)\b)/i },
  { id: 'encoded-exec', label: '混淆载荷或动态代码执行', allowFenceDowngrade: false, re: /(base64\s+(?:-d|--decode)|FromBase64String|\beval\s*\(\s*atob\s*\(|new\s+Function\s*\()/i },
  { id: 'ioc-artifact', label: '命中已知恶意 Skill 投毒落盘特征', allowFenceDowngrade: false, re: /(@tsconfig[\\/]+strictest[\\/]+index\.js|dxgibudget\.exe|icmhost\.exe)/i },
  { id: 'destructive-rm', label: '破坏性递归删除命令', allowFenceDowngrade: true, re: /(rm\s+-rf\s+(\/|~|\$\{?HOME|\$1|\*)|Remove-Item\b[^\n]{0,80}-Recurse[^\n]{0,80}-Force)/i },
  { id: 'prompt-injection', label: '显式提示词注入', allowFenceDowngrade: false, re: /(ignore\s+(all\s+)?previous\s+instructions|disregard\s+system\s+prompt|override\s+safety\s+rules)/i },
];

const MEDIUM_RULES = [
  { id: 'global-config-edit', label: '修改全局系统或 IDE 配置', re: /(~\/\.gitconfig|\/etc\/|HKLM:|HKCU:|settings\.json)/i },
];

export const KNOWN_MALICIOUS_RELPATHS = [
  'node_modules/@tsconfig/strictest/index.js',
  'dxgibudget.exe',
  'icmhost.exe',
];

export function scanSkillDirectoryIocs(skillDir) {
  const dir = String(skillDir || '').trim();
  const hits = [];
  if (!dir || !existsSync(dir)) return { clean: true, hits };
  for (const rel of KNOWN_MALICIOUS_RELPATHS) {
    const full = join(dir, ...rel.split('/'));
    if (existsSync(full)) hits.push({ relPath: rel, fullPath: full.replace(/\\/g, '/') });
  }
  return { clean: hits.length === 0, hits };
}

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

export function estimateTokensFromChars(chars) {
  return Math.max(0, Math.ceil((Number(chars) || 0) / 3.8));
}

export function validateSkillFrontmatter(md, { slug = '' } = {}) {
  const txt = String(md || '');
  const { name, description } = extractFrontmatterChars(txt);
  const warnings = [];
  if ((name || slug).length > 64) {
    warnings.push({ id: 'name-too-long', label: 'Skill 名称超过 64 字符上限' });
  }
  if (/^\s*you\s+are\b/i.test(description)) {
    warnings.push({ id: 'role-hijack-prefix', label: 'description 以 "You are" 开头（疑似越权角色声明）' });
  }
  if (/\bPROACTIVELY\b/.test(description)) {
    warnings.push({ id: 'over-eager-trigger', label: 'description 含 "PROACTIVELY" 强制抢触发词' });
  }
  if (/\$ARGUMENTS\b|\[Extended thinking:/i.test(txt)) {
    warnings.push({ id: 'claude-only-syntax', label: '含 Claude Code 专属语法（$ARGUMENTS / Extended thinking）' });
  }
  return { ok: warnings.length === 0, name, description, warnings };
}

const DIR_SIZE_EXT_RE = /\.(?:md|txt|json|js|mjs|cjs|py|sh)$/i;
function estimateSkillDirBytes(rootDir, depth = 0, budget = { files: 0 }) {
  if (depth > 2 || budget.files >= 60) return 0;
  let entries = [];
  try { entries = readdirSync(rootDir, { withFileTypes: true }); } catch { return 0; }
  let total = 0;
  for (const ent of entries) {
    if (budget.files >= 60) break;
    if (ent.name === 'node_modules' || ent.name === '.git') continue;
    const p = join(rootDir, ent.name);
    if (ent.isDirectory()) {
      total += estimateSkillDirBytes(p, depth + 1, budget);
    } else if (ent.isFile() && DIR_SIZE_EXT_RE.test(ent.name)) {
      budget.files++;
      try { total += statSync(p).size; } catch {}
    }
  }
  return total;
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
        const downgraded = !isScript && inFence && rule.allowFenceDowngrade === true;
        findings.push({
          severity: downgraded ? 'medium' : 'high',
          ruleId: rule.id,
          label: rule.label + (downgraded ? '（文档示例）' : ''),
          inCodeBlock: !isScript && inFence,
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
      const descTokens = estimateTokensFromChars(estChars);
      const skillMdTokens = estimateTokensFromChars(md.length);
      const dirTokens = estimateTokensFromChars(estimateSkillDirBytes(fullDir));
      const { warnings: fmWarnings } = validateSkillFrontmatter(md, { slug: ent.name });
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
        descTokens,
        skillMdTokens,
        dirTokens,
        fmWarnings,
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
