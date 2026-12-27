/**
 * core/sensitive-text.mjs — Wave 2 (v2.7.0): 统一敏感凭据扫描与脱敏
 * 绝不让 API Key / Token / Bearer / PEM 私钥泄露至导出包、日志或快照。
 */

export const SECRET_PATTERNS = Object.freeze([
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /\bsk-[a-zA-Z0-9_-]{16,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\bgh[pousr]_[0-9A-Za-z]{20,}\b/g,
  /\bgithub_pat_[0-9A-Za-z_]{20,}\b/g,
  /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
  /\bBearer\s+[A-Za-z0-9._-]{16,}\b/gi,
  /\bBasic\s+[A-Za-z0-9+/=]{16,}\b/gi,
  /\bAKIA[0-9A-Z]{16}\b/g,
]);

const SENSITIVE_KEY_RE = /api[-_]?key|secret|token|password|passwd|authorization|cookie|private[-_]?key/i;

export function containsSensitiveSecret(text) {
  const s = String(text ?? "");
  if (!s) return false;
  for (const re of SECRET_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(s)) return true;
  }
  return false;
}

export function redactSensitiveText(text) {
  let s = String(text ?? "");
  if (!s) return s;
  for (const re of SECRET_PATTERNS) {
    re.lastIndex = 0;
    s = s.replace(re, "[REDACTED]");
  }
  return s;
}

export function redactObjectSecrets(value, depth = 0) {
  if (depth > 12 || value === null || value === undefined) return value;
  if (typeof value === "string") return redactSensitiveText(value);
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => redactObjectSecrets(item, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE_KEY_RE.test(k) && typeof v === "string" && v.trim()) {
      if (v.startsWith("vault:") || v === "[REDACTED]" || v.includes("****")) {
        out[k] = v;
      } else {
        out[k] = "[REDACTED]";
      }
    } else {
      out[k] = redactObjectSecrets(v, depth + 1);
    }
  }
  return out;
}
