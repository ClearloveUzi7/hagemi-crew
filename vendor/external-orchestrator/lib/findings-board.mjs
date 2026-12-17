/**
 * findings-board.mjs — 并发对抗审计防重登记板 + 文件软锁 + 交叉修验状态机
 *
 * 借鉴 hakimi-hiss 的核心工程机制，零 LLM 消耗、基于 fs-atomic 文件锁持久化：
 * 1. registerFinding: 同文件 ±5 行或高相似描述实时拦截去重
 * 2. claimFiles / releaseFiles: 并发写文件软锁防踩踏（支持 TTL 自动过期）
 * 3. markFixed / verifyFix: 强制「发现者 ≠ 修复者」交叉修复 + 「原发现者」复验（支持 REJECT_WITH_HISS 打回）
 */
import path from "node:path";
import { readJsonSafe, writeJsonAtomic, withFileLock } from "./fs-atomic.mjs";
import { resolveDataDir } from "./store.mjs";

const DEFAULT_BOARD_ID = "default";
const DEFAULT_CLAIM_TTL_MS = 5 * 60 * 1000;

function normalizeFilePath(file) {
  return String(file || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .toLowerCase();
}

function tokenize(text) {
  const s = String(text || "").toLowerCase().trim();
  if (!s) return new Set();
  const words = s.match(/[a-z0-9_]+|[\u4e00-\u9fff]{1,2}/g) || [];
  return new Set(words);
}

function jaccardSimilarity(a, b) {
  const sa = tokenize(a);
  const sb = tokenize(b);
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const t of sa) {
    if (sb.has(t)) inter++;
  }
  const union = sa.size + sb.size - inter;
  return union > 0 ? inter / union : 0;
}

function isDuplicateFinding(existing, candidate) {
  const f1 = normalizeFilePath(existing.file);
  const f2 = normalizeFilePath(candidate.file);
  if (!f1 || !f2 || f1 !== f2) return false;

  const l1 = Number(existing.line || 0);
  const l2 = Number(candidate.line || 0);
  if (l1 > 0 && l2 > 0 && Math.abs(l1 - l2) <= 5) {
    return true;
  }

  const sim = jaccardSimilarity(
    `${existing.title || ""} ${existing.description || ""}`,
    `${candidate.title || ""} ${candidate.description || ""}`
  );
  return sim >= 0.72;
}

export class FindingsBoard {
  constructor(dataDir) {
    this.dataDir = resolveDataDir(dataDir);
    this.boardFile = path.join(this.dataDir, "findings-board.json");
    this.lockFile = `${this.boardFile}.lock`;
  }

  _readAll() {
    const raw = readJsonSafe(this.boardFile, null);
    if (raw && typeof raw === "object" && raw.boards && typeof raw.boards === "object") {
      return raw;
    }
    return { schemaVersion: 1, boards: {} };
  }

  _ensureBoard(state, boardId = DEFAULT_BOARD_ID) {
    const id = String(boardId || DEFAULT_BOARD_ID).trim() || DEFAULT_BOARD_ID;
    if (!state.boards[id] || typeof state.boards[id] !== "object") {
      state.boards[id] = {
        boardId: id,
        seq: 0,
        findings: [],
        claims: {},
        updatedAt: Date.now()
      };
    }
    const b = state.boards[id];
    if (!Array.isArray(b.findings)) b.findings = [];
    if (!b.claims || typeof b.claims !== "object") b.claims = {};
    if (typeof b.seq !== "number") b.seq = b.findings.length;
    return b;
  }

  _pruneExpiredClaims(board, now = Date.now()) {
    for (const [f, claim] of Object.entries(board.claims)) {
      if (!claim || (claim.expiresAt && Number(claim.expiresAt) <= now)) {
        delete board.claims[f];
      }
    }
  }

  registerFinding({
    boardId = DEFAULT_BOARD_ID,
    finder = "unknown",
    file = "",
    line = 0,
    severity = "medium",
    title = "",
    description = "",
    evidence = ""
  } = {}) {
    const normFile = String(file || "").trim().replace(/\\/g, "/").replace(/^\.\//, "");
    if (!normFile) {
      return { accepted: false, error: "MISSING_FILE: file is required" };
    }
    const lineNum = Math.max(0, Number.parseInt(line, 10) || 0);
    const finderName = String(finder || "unknown").trim() || "unknown";

    return withFileLock(this.lockFile, () => {
      const state = this._readAll();
      const board = this._ensureBoard(state, boardId);
      const candidate = { file: normFile, line: lineNum, title, description };

      for (const existing of board.findings) {
        if (isDuplicateFinding(existing, candidate)) {
          return {
            accepted: false,
            duplicate: true,
            existingId: existing.id,
            existingFinder: existing.finder,
            existingLine: existing.line,
            reason: `DUPLICATE_WITHIN_5_LINES: 已由 ${existing.finder} 在 ${existing.file}:${existing.line} 登记 (${existing.id})`,
            totalCount: board.findings.length
          };
        }
      }

      board.seq += 1;
      const id = `F-${String(board.seq).padStart(3, "0")}`;
      const finding = {
        id,
        finder: finderName,
        file: normFile,
        line: lineNum,
        severity: String(severity || "medium").toLowerCase(),
        title: String(title || "").trim(),
        description: String(description || "").trim(),
        evidence: String(evidence || "").trim(),
        status: "open",
        fixer: null,
        fixSummary: "",
        verifyCmd: "",
        verifyPassed: null,
        verifier: null,
        verdict: null,
        verifyNotes: "",
        hissCount: 0,
        hissTag: false,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      board.findings.push(finding);
      board.updatedAt = Date.now();
      writeJsonAtomic(this.boardFile, state);
      return {
        accepted: true,
        duplicate: false,
        finding,
        totalCount: board.findings.length
      };
    });
  }

  claimFiles({ boardId = DEFAULT_BOARD_ID, owner = "unknown", files = [], ttlMs = DEFAULT_CLAIM_TTL_MS } = {}) {
    const ownerName = String(owner || "unknown").trim() || "unknown";
    const list = (Array.isArray(files) ? files : [files])
      .map((f) => String(f || "").trim().replace(/\\/g, "/").replace(/^\.\//, ""))
      .filter(Boolean);
    if (list.length === 0) return { ok: true, claimed: [] };

    return withFileLock(this.lockFile, () => {
      const now = Date.now();
      const state = this._readAll();
      const board = this._ensureBoard(state, boardId);
      this._pruneExpiredClaims(board, now);

      const conflicts = [];
      for (const f of list) {
        const key = normalizeFilePath(f);
        const cur = board.claims[key];
        if (cur && cur.owner !== ownerName) {
          conflicts.push({ file: f, owner: cur.owner, expiresAt: cur.expiresAt });
        }
      }
      if (conflicts.length > 0) {
        return { ok: false, conflicts };
      }

      const exp = now + Math.max(5000, Number(ttlMs) || DEFAULT_CLAIM_TTL_MS);
      for (const f of list) {
        board.claims[normalizeFilePath(f)] = { file: f, owner: ownerName, claimedAt: now, expiresAt: exp };
      }
      board.updatedAt = now;
      writeJsonAtomic(this.boardFile, state);
      return { ok: true, claimed: list, owner: ownerName, expiresAt: exp };
    });
  }

  releaseFiles({ boardId = DEFAULT_BOARD_ID, owner = "unknown", files = [] } = {}) {
    const ownerName = String(owner || "unknown").trim() || "unknown";
    const list = (Array.isArray(files) ? files : [files]).map(normalizeFilePath).filter(Boolean);

    return withFileLock(this.lockFile, () => {
      const state = this._readAll();
      const board = this._ensureBoard(state, boardId);
      let released = 0;
      if (list.length === 0) {
        for (const [k, v] of Object.entries(board.claims)) {
          if (v && v.owner === ownerName) {
            delete board.claims[k];
            released++;
          }
        }
      } else {
        for (const k of list) {
          if (board.claims[k] && board.claims[k].owner === ownerName) {
            delete board.claims[k];
            released++;
          }
        }
      }
      board.updatedAt = Date.now();
      writeJsonAtomic(this.boardFile, state);
      return { ok: true, released };
    });
  }

  markFixed({
    boardId = DEFAULT_BOARD_ID,
    findingId,
    fixer,
    summary = "",
    verifyCmd = "",
    verifyPassed = null,
    enforceCrossFix = true
  } = {}) {
    const id = String(findingId || "").trim();
    const fixerName = String(fixer || "").trim();
    if (!id || !fixerName) {
      return { ok: false, error: "INVALID_ARGS: findingId and fixer are required" };
    }

    return withFileLock(this.lockFile, () => {
      const state = this._readAll();
      const board = this._ensureBoard(state, boardId);
      const finding = board.findings.find((x) => x.id === id);
      if (!finding) return { ok: false, error: `NOT_FOUND: ${id}` };
      if (enforceCrossFix && finding.finder === fixerName) {
        return {
          ok: false,
          error: `CROSS_FIX_REQUIRED: 修复者 (${fixerName}) 不能与发现者 (${finding.finder}) 相同`
        };
      }
      finding.fixer = fixerName;
      finding.fixSummary = String(summary || "").trim();
      finding.verifyCmd = String(verifyCmd || "").trim();
      finding.verifyPassed = verifyPassed === null ? null : Boolean(verifyPassed);
      finding.status = "fixed";
      finding.updatedAt = Date.now();
      board.updatedAt = Date.now();
      writeJsonAtomic(this.boardFile, state);
      return { ok: true, finding };
    });
  }

  verifyFix({
    boardId = DEFAULT_BOARD_ID,
    findingId,
    verifier,
    verdict = "PASS",
    notes = "",
    enforceOriginalFinder = true
  } = {}) {
    const id = String(findingId || "").trim();
    const verifierName = String(verifier || "").trim();
    const normVerdict = String(verdict || "PASS").trim().toUpperCase();
    if (!id || !verifierName) {
      return { ok: false, error: "INVALID_ARGS: findingId and verifier are required" };
    }
    if (!["PASS", "PERFECT", "REJECT_WITH_HISS"].includes(normVerdict)) {
      return { ok: false, error: `INVALID_VERDICT: ${verdict}` };
    }

    return withFileLock(this.lockFile, () => {
      const state = this._readAll();
      const board = this._ensureBoard(state, boardId);
      const finding = board.findings.find((x) => x.id === id);
      if (!finding) return { ok: false, error: `NOT_FOUND: ${id}` };
      if (enforceOriginalFinder && finding.finder !== verifierName) {
        return {
          ok: false,
          error: `ORIGINAL_FINDER_REQUIRED: 必须由原发现者 (${finding.finder}) 复验，当前为 ${verifierName}`
        };
      }
      finding.verifier = verifierName;
      finding.verdict = normVerdict;
      finding.verifyNotes = String(notes || "").trim();
      if (normVerdict === "REJECT_WITH_HISS") {
        finding.status = "open";
        finding.hissCount = Number(finding.hissCount || 0) + 1;
        finding.hissTag = true;
      } else {
        finding.status = "verified";
        finding.hissTag = false;
      }
      finding.updatedAt = Date.now();
      board.updatedAt = Date.now();
      writeJsonAtomic(this.boardFile, state);
      return { ok: true, finding };
    });
  }

  getBoard({ boardId = DEFAULT_BOARD_ID } = {}) {
    const state = this._readAll();
    const id = String(boardId || DEFAULT_BOARD_ID).trim() || DEFAULT_BOARD_ID;
    const board = state.boards[id] || { boardId: id, seq: 0, findings: [], claims: {}, updatedAt: 0 };
    const now = Date.now();
    const activeClaims = Object.values(board.claims || {}).filter((c) => c && (!c.expiresAt || Number(c.expiresAt) > now));
    const findings = Array.isArray(board.findings) ? board.findings : [];
    const byFinder = {};
    for (const f of findings) {
      byFinder[f.finder] = (byFinder[f.finder] || 0) + 1;
    }
    return {
      boardId: id,
      total: findings.length,
      open: findings.filter((f) => f.status === "open").length,
      fixed: findings.filter((f) => f.status === "fixed").length,
      verified: findings.filter((f) => f.status === "verified").length,
      hissed: findings.filter((f) => f.hissTag).length,
      byFinder,
      activeClaims,
      findings,
      updatedAt: board.updatedAt || 0
    };
  }

  resetBoard({ boardId = DEFAULT_BOARD_ID } = {}) {
    const id = String(boardId || DEFAULT_BOARD_ID).trim() || DEFAULT_BOARD_ID;
    return withFileLock(this.lockFile, () => {
      const state = this._readAll();
      delete state.boards[id];
      writeJsonAtomic(this.boardFile, state);
      return { ok: true, boardId: id };
    });
  }
}

export default { FindingsBoard };
