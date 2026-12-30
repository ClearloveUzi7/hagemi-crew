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
  const conflicts = detectSkillConflicts(items);
  return {
    limitChars,
    totalChars,
    pct,
    level,
    count: items.length,
    scannedDirs,
    conflicts,
    note: '估算占用（frontmatter 字符 + 每条约 40 字符清单开销）',
    items,
  };
}

const WORKFLOW_HEAVY_RE = /\b(superpowers|spec[- ]?kit|full[- ]?send|mandatory\s+tdd|write\s+a\s+plan\s+before|multi[- ]?round\s+review|spec[- ]driven\s+development|prd\s*->\s*spec)\b|强制头脑风暴|先写完整计划再|多轮评审|需求.{0,4}方案.{0,4}任务/i;
const WORKFLOW_MINIMAL_RE = /\b(ponytail|karpathy|caveman|minimal\s+steps|no\s+extra\s+docs|surgical\s+changes?|yagni|keep\s+it\s+simple|least\s+work)\b|最少步骤|拒绝多余文档|简单至上|外科手术式修改|防过度设计/i;

/**
 * 判断单个 Skill 的工作流风格标签：
 * - 'workflow:heavy'（重流程派）
 * - 'workflow:minimal'（极简派）
 * - null（中性/领域型）
 */
export function classifyWorkflowStyle(skill = {}) {
  const hay = [skill.slug, skill.name, skill.description, skill.content].filter(Boolean).join('\n');
  const isHeavy = WORKFLOW_HEAVY_RE.test(hay);
  const isMinimal = WORKFLOW_MINIMAL_RE.test(hay);
  if (isHeavy && !isMinimal) return 'workflow:heavy';
  if (isMinimal && !isHeavy) return 'workflow:minimal';
  return null;
}

/**
 * 零 Token 确定性检测 Skill 列表中的工作流互斥冲突（workflow:heavy ↔ workflow:minimal）与触发词重叠。
 */
export function detectSkillConflicts(items = []) {
  const heavy = [];
  const minimal = [];
  for (const item of items) {
    const tag = item.workflowStyle || classifyWorkflowStyle(item);
    if (tag === 'workflow:heavy') heavy.push(item.slug || item.name || 'unknown');
    else if (tag === 'workflow:minimal') minimal.push(item.slug || item.name || 'unknown');
  }
  const conflicts = [];
  if (heavy.length > 0 && minimal.length > 0) {
    conflicts.push({
      id: 'workflow-style-conflict',
      severity: 'warn',
      heavy,
      minimal,
      message: `检测到互斥工作流同时存在：重流程 [${heavy.join(', ')}] ↔ 极简派 [${minimal.join(', ')}]，建议二选一避免指令打架`,
    });
  }
  return conflicts;
}

const AI_SLOP_PATTERNS = [
  { id: 'fake-green-or-true', label: '包含 || true 假绿掩盖', re: /\|\|\s*true\b/ },
  { id: 'fake-green-silently', label: '包含 ErrorAction SilentlyContinue', re: /-ErrorAction\s+SilentlyContinue\b/i },
  { id: 'ui-purple-gradient', label: '常见 AI 模板紫蓝渐变', re: /linear-gradient\([^)]*(?:#(?:7c3aed|6366f1|8b5cf6|a855f7)|purple|indigo)/i },
  { id: 'todo-placeholder', label: '残留 TODO/FIXME 占位符', re: /\b(?:TODO|FIXME|PLACEHOLDER)\b/ },
];

const FLUFF_LINE_RE = /^(?:you are an? expert|always be helpful|think step by step|make sure to|it is important to|please ensure|remember to|don't forget to)/i;

/**
 * Impeccable 式零 LLM Token 确定性质量扫描（预算超标、空话占比、假绿占位、前端 AI 模板味、工作流风格）。
 */
export function scanDeterministicQuality(content, { slug = '', name = '', maxChars = 16000 } = {}) {
  const txt = String(content || '');
  const lines = txt.split(/\r?\n/);
  const nonEmpty = lines.map(l => l.trim()).filter(Boolean);
  const fluffLines = nonEmpty.filter(l => FLUFF_LINE_RE.test(l)).length;
  const fluffRatio = nonEmpty.length ? Math.round((fluffLines / nonEmpty.length) * 1000) / 1000 : 0;
  const findings = [];

  if (txt.length > maxChars) {
    findings.push({
      id: 'char-budget-exceeded',
      severity: 'warn',
      label: `内容长度 ${txt.length} 字符，超过建议上限 ${maxChars}`,
    });
  }
  if (fluffRatio >= 0.2 && fluffLines >= 3) {
    findings.push({
      id: 'high-fluff-ratio',
      severity: 'warn',
      label: `空话/套话行占比 ${(fluffRatio * 100).toFixed(1)}%（${fluffLines}/${nonEmpty.length}）`,
    });
  }
  for (const rule of AI_SLOP_PATTERNS) {
    if (rule.re.test(txt)) {
      findings.push({ id: rule.id, severity: 'warn', label: rule.label });
    }
  }

  const workflowStyle = classifyWorkflowStyle({ slug, name, content: txt });
  return {
    ok: findings.length === 0,
    chars: txt.length,
    estimatedTokens: estimateTokensFromChars(txt.length),
    fluffRatio,
    workflowStyle,
    findings,
  };
}

function textBigrams(text) {
  const s = String(text || '').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ').trim();
  const out = new Set();
  for (const tok of s.split(/\s+/).filter(Boolean)) {
    if (tok.length <= 2) { out.add(tok); continue; }
    for (let i = 0; i < tok.length - 1; i += 1) out.add(tok.slice(i, i + 2));
  }
  return out;
}

function jaccardSimilarity(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  return inter / (a.size + b.size - inter);
}

/**
 * Hermes 式 Skill 下半场生命周期审计：
 * - 标出超过 staleDays 未调用（或调用为 0）的冷 Skill（只提示建议归档，绝不自动删除）
 * - 标出描述/名称高度相似的疑似重复 Skill 对，建议人工合并
 */
export function auditSkillLifecycle(items = [], usageMap = {}, { staleDays = 30, nowMs = Date.now(), duplicateThreshold = 0.65 } = {}) {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  const staleMs = Math.max(1, Number(staleDays) || 30) * 24 * 3600 * 1000;
  const cold = [];
  const grams = list.map((it) => ({
    key: it.slug || it.name || '',
    set: textBigrams([it.name, it.slug, it.description].filter(Boolean).join(' ')),
  }));

  for (const it of list) {
    const key = it.slug || it.name || '';
    const stat = usageMap && usageMap[key] ? usageMap[key] : null;
    if (!stat) continue;
    const count = Number(stat.count || 0);
    const lastUsedAt = Number(stat.lastUsedAt || 0);
    if (count === 0) {
      cold.push({ slug: key, reason: 'never_used', count: 0, lastUsedAt: null });
    } else if (lastUsedAt > 0 && nowMs - lastUsedAt > staleMs) {
      cold.push({
        slug: key,
        reason: 'stale',
        count,
        lastUsedAt,
        idleDays: Math.floor((nowMs - lastUsedAt) / (24 * 3600 * 1000)),
      });
    }
  }

  const duplicatePairs = [];
  for (let i = 0; i < grams.length; i += 1) {
    for (let j = i + 1; j < grams.length; j += 1) {
      const sim = jaccardSimilarity(grams[i].set, grams[j].set);
      if (sim >= duplicateThreshold) {
        duplicatePairs.push({
          a: grams[i].key,
          b: grams[j].key,
          similarity: Math.round(sim * 1000) / 1000,
        });
      }
    }
  }
  duplicatePairs.sort((x, y) => y.similarity - x.similarity);

  return {
    staleDays,
    cold,
    duplicatePairs,
    summary: `冷 Skill ${cold.length} 个，疑似重复 ${duplicatePairs.length} 对（仅提示，不自动删除）`,
  };
}
