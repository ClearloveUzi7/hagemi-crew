// safety-gate.mjs · S5 装配成立
// 安全闸门上移编排层（D4 A-1）
//
// 设计依据：
// - D4 A-1: auto-continue 权限卡管不到协奏台 worker 沙箱内写盘
//   用 external-orchestrator 自带 mode/allowedPaths/verifyCommand
// - auto-continue 红线只保护反重力自身工具
// - ADR-010: 失败分类 auth/config 停 / transient 重试 / capability 升维
// - integration-surface autoContinueRedLines: whitelist6 ONCE-only / fileTerminalGitCredential never-auto-confirm / busMustNotPenetrate
//
// 职责：
// 1. 写操作闸门：拦截协奏台 worker sandbox 内写盘，检查 allowedPaths
// 2. 命令验证：verifyCommand 在 exec 前检查
// 3. 红线穿透审计：确认 auto-continue 铁律不穿透到编排层
// 4. 模式路由：readonly / write / errorDedup 三阶段闸门

import { randomUUID } from 'node:crypto';
import { resolve, isAbsolute, relative, sep } from 'node:path';

const LOG_TAG = '[stitu-o]';

// 默认安全策略
const DEFAULT_POLICY = {
  // allowedPaths 白名单 — 只有这些路径可写
  allowedPaths: [],
  // 禁止路径黑名单
  deniedPaths: [],
  // 模式：readonly（只读）/ write（可写）/ strict（全部拦截）
  mode: 'readonly',
  // verifyCommand：exec 前验证命令
  verifyCommand: null,
  // auto-continue 红线 — 不穿透到编排层
  redLines: {
    whitelist6: true,           // 白名单 6 工具仅 ONCE
    fileTerminalGitCredential: 'never-auto-confirm',
    busMustNotPenetrate: true,  // 总线不得穿透红线
  },
  // 熔断阈值
  fuse: {
    maxAutoContinuePerRun: 3,
    noProgressBackoff: 2,
  },
};

export function createSafetyGate(userPolicy = {}) {
  const policy = deepMerge(DEFAULT_POLICY, userPolicy);
  const auditLog = [];
  const writeHistory = [];
  const commandHistory = [];

  function log(event, detail, traceId) {
    const entry = { ts: new Date().toISOString(), event, detail, traceId: traceId || randomUUID().slice(0, 8) };
    auditLog.push(entry);
    if (auditLog.length > 1000) auditLog.shift();
    console.error(`${LOG_TAG} gate ${event} ${detail || ''} traceId=${entry.traceId}`);
  }

  // 路径边界校验：resolve 规范化 + 大小写折叠 + sep 边界（防 /app 误伤 /app-backup）
  function isPathWithin(target, dir) {
    const rt = resolve(target).toLowerCase();
    const rd = resolve(dir).toLowerCase();
    return rt === rd || rt.startsWith(rd + sep);
  }

  // 写操作检查
  function checkWrite(filePath, traceId) {
    const result = { allowed: false, reason: '', traceId };

    // strict 模式全部拦截
    if (policy.mode === 'strict') {
      result.reason = 'strict-mode';
      log('WRITE-DENIED', `${filePath} strict-mode`, traceId);
      return result;
    }

    // readonly 模式拦截所有写
    if (policy.mode === 'readonly') {
      result.reason = 'readonly-mode';
      log('WRITE-DENIED', `${filePath} readonly-mode`, traceId);
      return result;
    }

    // 黑名单检查
    for (const denied of policy.deniedPaths) {
      if (isPathWithin(filePath, denied)) {
        result.reason = `denied-path: ${denied}`;
        log('WRITE-DENIED', `${filePath} ${result.reason}`, traceId);
        return result;
      }
    }

    // 白名单检查
    if (policy.allowedPaths.length > 0) {
      const allowed = policy.allowedPaths.some(ap => isPathWithin(filePath, ap));
      if (!allowed) {
        result.reason = `not-in-allowed-paths`;
        log('WRITE-DENIED', `${filePath} ${result.reason}`, traceId);
        return result;
      }
    }

    // 允许写
    result.allowed = true;
    writeHistory.push({ path: filePath, traceId, ts: new Date().toISOString() });
    log('WRITE-ALLOWED', filePath, traceId);
    return result;
  }

  // 命令验证
  function checkCommand(cmd, traceId) {
    const result = { allowed: false, reason: '', traceId };

    if (policy.mode === 'strict' || policy.mode === 'readonly') {
      result.reason = `${policy.mode}-mode`;
      log('CMD-DENIED', `${cmd.slice(0, 80)} ${result.reason}`, traceId);
      return result;
    }

    // verifyCommand 检查
    if (policy.verifyCommand) {
      // verifyCommand 是函数或正则
      if (typeof policy.verifyCommand === 'function') {
        const vr = policy.verifyCommand(cmd);
        if (!vr.allowed) {
          result.reason = vr.reason || 'verify-failed';
          log('CMD-DENIED', `${cmd.slice(0, 80)} ${result.reason}`, traceId);
          return result;
        }
      } else if (policy.verifyCommand instanceof RegExp) {
        if (!policy.verifyCommand.test(cmd)) {
          result.reason = 'regex-mismatch';
          log('CMD-DENIED', `${cmd.slice(0, 80)} ${result.reason}`, traceId);
          return result;
        }
      }
    }

    result.allowed = true;
    commandHistory.push({ cmd: cmd.slice(0, 200), traceId, ts: new Date().toISOString() });
    log('CMD-ALLOWED', cmd.slice(0, 80), traceId);
    return result;
  }

  // 红线穿透审计 — 确认 auto-continue 铁律不穿透到编排层
  function auditRedLinePenetration() {
    const result = {
      penetrated: false,
      checks: [],
      traceId: randomUUID().slice(0, 8),
    };

    // 检查1: whitelist6 ONCE-only — 编排层不得自动确认 6 次以上
    const autoContinueCalls = commandHistory.filter(c => c.cmd.includes('auto-continue') || c.cmd.includes('auto_continue'));
    if (autoContinueCalls.length > policy.fuse.maxAutoContinuePerRun) {
      result.penetrated = true;
      result.checks.push({ check: 'whitelist6-ONCE', status: 'FAIL', detail: `calls=${autoContinueCalls.length} max=${policy.fuse.maxAutoContinuePerRun}` });
    } else {
      result.checks.push({ check: 'whitelist6-ONCE', status: 'PASS', detail: `calls=${autoContinueCalls.length}` });
    }

    // 检查2: file/terminal/git/credential 永不自动确认
    const dangerousCmds = commandHistory.filter(c =>
      /git push|git commit|rm -rf|del \/f|credential|password|token|secret/i.test(c.cmd)
    );
    if (dangerousCmds.length > 0) {
      result.penetrated = true;
      result.checks.push({ check: 'dangerous-never-auto', status: 'FAIL', detail: `dangerous=${dangerousCmds.length}` });
    } else {
      result.checks.push({ check: 'dangerous-never-auto', status: 'PASS', detail: 'no dangerous auto-confirm' });
    }

    // 检查3: bus 不得穿透红线
    if (policy.redLines.busMustNotPenetrate) {
      result.checks.push({ check: 'bus-no-penetrate', status: 'PASS', detail: 'red line enforced' });
    } else {
      result.penetrated = true;
      result.checks.push({ check: 'bus-no-penetrate', status: 'FAIL', detail: 'busMustNotPenetrate=false' });
    }

    log('RED-LINE-AUDIT', `penetrated=${result.penetrated} checks=${result.checks.length}`, result.traceId);
    return result;
  }

  // 阶段闸门
  function gateStage(stage, payload, traceId) {
    const stages = {
      // 只读阶段：检查新结论或参数重复
      readonly: (p) => {
        if (!p) return { allowed: true };
        if (p.isDuplicate) return { allowed: false, reason: 'duplicate-readonly' };
        return { allowed: true };
      },
      // 写阶段：检查 git diff 语义变化 + hash 集合 ABA 检测
      write: (p) => {
        if (!p) return { allowed: true, reason: 'no-payload' };
        if (p.noSemanticChange) return { allowed: false, reason: 'no-semantic-change' };
        if (p.abaDetected) return { allowed: false, reason: 'aba-oscillation' };
        return checkWrite(p.filePath || '', traceId);
      },
      // 错误去重：同一报错堆栈 2 次 → 熔断
      errorDedup: (p) => {
        if (!p) return { allowed: true };
        if (p.sameStackCount >= 2) return { allowed: false, reason: 'same-stack-2x-fuse' };
        return { allowed: true };
      },
    };

    const fn = stages[stage];
    if (!fn) return { allowed: false, reason: `unknown-stage: ${stage}` };
    const result = fn(payload);
    result.stage = stage;
    result.traceId = traceId;
    log(`GATE-${stage}`, `allowed=${result.allowed} reason=${result.reason || ''}`, traceId);
    return result;
  }

  function deepMerge(target, source) {
    const r = { ...target };
    for (const k of Object.keys(source)) {
      if (source[k] instanceof RegExp) {
        r[k] = source[k];
      } else if (source[k] && typeof source[k] === 'object' && !Array.isArray(source[k])) {
        r[k] = deepMerge(target[k] || {}, source[k]);
      } else {
        r[k] = source[k];
      }
    }
    return r;
  }

  return {
    checkWrite,
    checkCommand,
    auditRedLinePenetration,
    gateStage,
    setMode(m) { policy.mode = m; log('MODE-SET', m); },
    addAllowedPath(p) { if (!policy.allowedPaths.includes(p)) policy.allowedPaths.push(p); },
    getPolicy: () => ({ ...policy }),
    getAuditLog: () => [...auditLog],
    getWriteHistory: () => [...writeHistory],
    getCommandHistory: () => [...commandHistory],
    clearHistory() { writeHistory.length = 0; commandHistory.length = 0; auditLog.length = 0; },
  };
}

export { createSafetyGate as createGate };
