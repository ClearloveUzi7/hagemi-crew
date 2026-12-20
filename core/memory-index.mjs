/**
 * core/memory-index.mjs
 * 蓝汐启发的全项目统一认知记忆与 CJK FTS5 检索引擎（零外部依赖，基于 Node 24 内置 node:sqlite）。
 *
 * 核心特性：
 * 1. CJK 双字切词 + FTS5 毫秒级全文检索（聊天室消息 / 长期记忆 / 避坑规则 / 哈基米索引）
 * 2. 五层认知模型（anchor / knowledge / structural / episodic / transient）
 * 3. importance >= 0.7 & anchor 硬保护（删除需 force: true）
 * 4. 双时态冲突演化（supersedes 自动淘汰旧结论，保留溯源）
 * 5. 私密分区（intimate = 1）严格隔离守卫，绝不跨房串场
 * 6. 潮汐衰减清理（仅清低重要度 transient/episodic）
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { DatabaseSync } from "node:sqlite";

function resolveDefaultDbPath() {
  const base = process.env.STITUO_DATA_DIR || path.join(os.homedir(), ".gemini", "stitu-o-studio");
  return path.join(base, "memory-index.sqlite");
}
const DEFAULT_DB_PATH = resolveDefaultDbPath();

export const MEMORY_LAYERS = new Set(["anchor", "knowledge", "structural", "episodic", "transient"]);

const LAYER_WEIGHT = {
  anchor: 1.4,
  knowledge: 1.25,
  structural: 1.15,
  episodic: 1.0,
  transient: 0.75
};

/**
 * 将中英文混合文本切分为 FTS5 友好的词元序列：
 * - 中文/日韩连续片段切出 bigram（双字）与 unigram，避免中文长串无法分词
 * - 英文/数字保留原词与小写词元
 * @param {string} text
 * @returns {string}
 */
export function tokenizeCjk(text) {
  const raw = String(text || "").trim();
  if (!raw) return "";
  const tokens = [];
  // 匹配连续 CJK 字符或英文数字词
  const parts = raw.match(/[\u4e00-\u9fff]+|[A-Za-z0-9_.\-]+/g) || [];
  for (const part of parts) {
    if (/^[\u4e00-\u9fff]+$/.test(part)) {
      if (part.length === 1) {
        tokens.push(part);
      } else {
        for (let i = 0; i < part.length - 1; i++) {
          tokens.push(part.slice(i, i + 2));
        }
        if (part.length <= 4) tokens.push(part);
      }
    } else {
      const low = part.toLowerCase();
      if (low.length >= 2) tokens.push(low);
    }
  }
  return tokens.join(" ");
}

/**
 * 构建 FTS5 安全查询表达式（AND / OR 容错）。
 */
function buildFtsQuery(query) {
  const tokStr = tokenizeCjk(query);
  const terms = [...new Set(tokStr.split(/\s+/).filter((t) => t.length >= 1))].slice(0, 12);
  if (terms.length === 0) return "";
  return terms.map((t) => `"${t.replace(/"/g, '""')}"`).join(" OR ");
}

export class MemoryIndex {
  /**
   * @param {string} dbPath 传 ':memory:' 可用于纯内存单测
   */
  constructor(dbPath = resolveDefaultDbPath()) {
    this.dbPath = dbPath;
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this._initSchema();
  }

  _initSchema() {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL DEFAULT 'chatroom_mem',
        room_id TEXT NOT NULL DEFAULT '',
        persona_key TEXT NOT NULL DEFAULT '',
        layer TEXT NOT NULL DEFAULT 'episodic',
        importance REAL NOT NULL DEFAULT 0.5,
        intimate INTEGER NOT NULL DEFAULT 0,
        superseded_by TEXT NOT NULL DEFAULT '',
        hit_count INTEGER NOT NULL DEFAULT 0,
        title TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        tokens TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_memories_source ON memories(source);
      CREATE INDEX IF NOT EXISTS idx_memories_room ON memories(room_id);
      CREATE INDEX IF NOT EXISTS idx_memories_layer ON memories(layer);
      CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
        id UNINDEXED,
        title,
        tokens
      );
    `);
  }

  close() {
    try { this.db.close(); } catch {}
  }

  /**
   * 写入或更新一条记忆，支持双时态 supersedes 自动取代旧结论。
   */
  upsert(doc = {}) {
    const id = String(doc.id || `mem_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`);
    const source = String(doc.source || "chatroom_mem");
    const roomId = String(doc.roomId || "");
    const personaKey = String(doc.personaKey || "");
    const layer = MEMORY_LAYERS.has(doc.layer) ? doc.layer : "episodic";
    const importance = Math.max(0, Math.min(1, Number(doc.importance ?? (layer === "anchor" ? 1.0 : layer === "knowledge" ? 0.8 : 0.5))));
    const intimate = doc.intimate ? 1 : 0;
    const title = String(doc.title || "").slice(0, 200);
    const content = String(doc.content || "").trim();
    if (!content) throw new Error("记忆内容不能为空");
    const tokens = tokenizeCjk(`${title} ${content}`);
    const now = Number(doc.createdAt) || Date.now();

    const stmt = this.db.prepare(`
      INSERT INTO memories (id, source, room_id, persona_key, layer, importance, intimate, superseded_by, hit_count, title, content, tokens, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, '', 0, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        source = excluded.source,
        room_id = excluded.room_id,
        persona_key = excluded.persona_key,
        layer = excluded.layer,
        importance = excluded.importance,
        intimate = excluded.intimate,
        title = excluded.title,
        content = excluded.content,
        tokens = excluded.tokens,
        updated_at = excluded.updated_at
    `);
    stmt.run(id, source, roomId, personaKey, layer, importance, intimate, title, content, tokens, now, Date.now());

    // 同步 FTS5 虚表
    this.db.prepare("DELETE FROM memories_fts WHERE id = ?").run(id);
    this.db.prepare("INSERT INTO memories_fts (id, title, tokens) VALUES (?, ?, ?)").run(id, tokenizeCjk(title), tokens);

    // 双时态演化：若指定 supersedes，标记旧条目退出默认召回
    if (doc.supersedes) {
      this.db.prepare("UPDATE memories SET superseded_by = ?, updated_at = ? WHERE id = ?").run(id, Date.now(), String(doc.supersedes));
    }

    return this.get(id);
  }

  get(id) {
    const row = this.db.prepare("SELECT * FROM memories WHERE id = ?").get(String(id || ""));
    return row ? this._mapRow(row) : null;
  }

  /**
   * 检索记忆（默认过滤已替代条目与私密分区条目）。
   */
  search(query, opts = {}) {
    const q = String(query || "").trim();
    const limit = Math.max(1, Math.min(50, Number(opts.limit) || 12));
    const source = opts.source ? String(opts.source) : "";
    const roomId = opts.roomId ? String(opts.roomId) : "";
    const includeIntimate = Boolean(opts.includeIntimate && roomId);
    const includeSuperseded = Boolean(opts.includeSuperseded);

    const ftsQuery = buildFtsQuery(q);
    let rows = [];

    if (ftsQuery) {
      const sql = `
        SELECT m.*, bm25(memories_fts) AS rank
        FROM memories_fts f
        JOIN memories m ON m.id = f.id
        WHERE memories_fts MATCH ?
          ${source ? "AND m.source = ?" : ""}
          ${roomId && opts.strictRoom ? "AND m.room_id = ?" : ""}
          ${includeSuperseded ? "" : "AND m.superseded_by = ''"}
          ${includeIntimate ? "AND (m.intimate = 0 OR m.room_id = ?)" : "AND m.intimate = 0"}
        ORDER BY rank ASC
        LIMIT ?
      `;
      const params = [ftsQuery];
      if (source) params.push(source);
      if (roomId && opts.strictRoom) params.push(roomId);
      if (includeIntimate) params.push(roomId);
      params.push(limit * 3);
      try {
        rows = this.db.prepare(sql).all(...params);
      } catch {
        rows = [];
      }
    } else {
      // 空查询返回最近高重要度条目
      const sql = `
        SELECT *, 0 AS rank FROM memories
        WHERE 1=1
          ${source ? "AND source = ?" : ""}
          ${roomId && opts.strictRoom ? "AND room_id = ?" : ""}
          ${includeSuperseded ? "" : "AND superseded_by = ''"}
          ${includeIntimate ? "AND (intimate = 0 OR room_id = ?)" : "AND intimate = 0"}
        ORDER BY importance DESC, updated_at DESC
        LIMIT ?
      `;
      const params = [];
      if (source) params.push(source);
      if (roomId && opts.strictRoom) params.push(roomId);
      if (includeIntimate) params.push(roomId);
      params.push(limit);
      rows = this.db.prepare(sql).all(...params);
    }

    const now = Date.now();
    const scored = rows.map((r) => {
      const lw = LAYER_WEIGHT[r.layer] || 1.0;
      const ageDays = Math.max(0, (now - (r.updated_at || now)) / 86400000);
      const decay = r.layer === "anchor" || r.importance >= 0.7 ? 1.0 : Math.pow(0.5, ageDays / 30);
      const textScore = ftsQuery ? Math.max(0.1, 1 / (1 + Math.abs(Number(r.rank) || 0))) : 0.5;
      const tidalScore = textScore * lw * (0.6 + 0.4 * r.importance) * decay + Math.min(0.2, (r.hit_count || 0) * 0.02);
      return { ...this._mapRow(r), score: Number(tidalScore.toFixed(4)) };
    });

    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, limit);

    // 涨潮：命中条目 hit_count + 1
    if (ftsQuery && top.length > 0 && opts.touch !== false) {
      const upd = this.db.prepare("UPDATE memories SET hit_count = hit_count + 1 WHERE id = ?");
      for (const item of top) {
        try { upd.run(item.id); } catch {}
      }
    }
    return top;
  }

  /**
   * 删除条目：importance >= 0.7 或 anchor 层默认受硬保护，必须传 force: true。
   */
  remove(id, { force = false } = {}) {
    const cur = this.get(id);
    if (!cur) return false;
    if ((cur.layer === "anchor" || cur.importance >= 0.7) && !force) {
      const err = new Error(`HARD_PROTECTED: 记忆 ${id} 受硬保护（layer=${cur.layer}, importance=${cur.importance}），删除需二次确认 force=true`);
      err.code = "HARD_PROTECTED";
      throw err;
    }
    this.db.prepare("DELETE FROM memories WHERE id = ?").run(id);
    this.db.prepare("DELETE FROM memories_fts WHERE id = ?").run(id);
    return true;
  }

  /**
   * 潮汐遗忘清扫：仅清理超龄的低重要度 transient/episodic 条目，绝不触碰 anchor/knowledge/硬保护条目。
   */
  sweepDecayed({ maxAgeDays = 30, minImportance = 0.7 } = {}) {
    const cutoff = Date.now() - Math.max(1, maxAgeDays) * 86400000;
    const targets = this.db.prepare(`
      SELECT id FROM memories
      WHERE layer IN ('transient', 'episodic')
        AND importance < ?
        AND updated_at < ?
    `).all(minImportance, cutoff);
    const delMem = this.db.prepare("DELETE FROM memories WHERE id = ?");
    const delFts = this.db.prepare("DELETE FROM memories_fts WHERE id = ?");
    for (const t of targets) {
      delMem.run(t.id);
      delFts.run(t.id);
    }
    return { swept: targets.length };
  }

  /**
   * 同步项目避坑规则（.agy/rules/rules.json）进统一索引。
   */
  syncProjectRules(workspacePath) {
    const rulesFile = path.join(workspacePath || process.cwd(), ".agy", "rules", "rules.json");
    if (!fs.existsSync(rulesFile)) return 0;
    let parsed = null;
    try {
      parsed = JSON.parse(fs.readFileSync(rulesFile, "utf8"));
    } catch {
      return 0;
    }
    const list = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.rules) ? parsed.rules : []);
    let count = 0;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      const text = typeof r === "string" ? r : String(r?.rule || r?.text || r?.content || "").trim();
      if (!text) continue;
      const rid = String(r?.id || `rule_${i}`);
      this.upsert({
        id: `project_rule:${rid}`,
        source: "project_rule",
        layer: "anchor",
        importance: 0.9,
        title: String(r?.scope || "project") + " 避坑规则",
        content: text,
        createdAt: r?.createdAt ? new Date(r.createdAt).getTime() || Date.now() : Date.now()
      });
      count++;
    }
    return count;
  }

  /**
   * 同步聊天室房间记忆、跨房记忆与历史消息进统一索引。
   */
  syncChatroomStore(store) {
    if (!store) return { rooms: 0, docs: 0 };
    let docs = 0;
    const rooms = typeof store.listRooms === "function" ? store.listRooms() : [];
    for (const room of rooms) {
      const isIntimate = Boolean(room?.rules?.intimate);
      const mem = typeof store.getRoomMemory === "function" ? store.getRoomMemory(room.id) : null;
      for (const f of (mem?.sharedFacts || [])) {
        if (!f?.text) continue;
        this.upsert({
          id: `room_fact:${room.id}:${f.id}`,
          source: "chatroom_mem",
          roomId: room.id,
          layer: f.layer || (f.source === "summary" ? "knowledge" : "structural"),
          importance: f.importance ?? (f.source === "summary" ? 0.75 : 0.65),
          intimate: isIntimate,
          title: room.title || room.id,
          content: f.text,
          createdAt: f.createdAt || Date.now()
        });
        docs++;
      }
      const msgs = typeof store.listMessages === "function" ? store.listMessages(room.id).slice(-100) : [];
      for (const m of msgs) {
        if (!m?.content || m?.status === "passed") continue;
        this.upsert({
          id: `room_msg:${room.id}:${m.id}`,
          source: "chatroom_msg",
          roomId: room.id,
          personaKey: m.memberId || "",
          layer: "episodic",
          importance: 0.45,
          intimate: isIntimate,
          title: `${room.title || room.id} · ${m.senderName || m.memberName || m.role}`,
          content: String(m.content).slice(0, 1200),
          createdAt: m.ts ? new Date(m.ts).getTime() || Date.now() : Date.now()
        });
        docs++;
      }
    }
    return { rooms: rooms.length, docs };
  }

  stats() {
    const total = this.db.prepare("SELECT COUNT(*) AS c FROM memories").get()?.c || 0;
    const hardProtected = this.db.prepare("SELECT COUNT(*) AS c FROM memories WHERE layer = 'anchor' OR importance >= 0.7").get()?.c || 0;
    const superseded = this.db.prepare("SELECT COUNT(*) AS c FROM memories WHERE superseded_by != ''").get()?.c || 0;
    const intimate = this.db.prepare("SELECT COUNT(*) AS c FROM memories WHERE intimate = 1").get()?.c || 0;
    const bySource = this.db.prepare("SELECT source, COUNT(*) AS c FROM memories GROUP BY source").all();
    return { total, hardProtected, superseded, intimate, bySource };
  }

  _mapRow(r) {
    return {
      id: r.id,
      source: r.source,
      roomId: r.room_id,
      personaKey: r.persona_key,
      layer: r.layer,
      importance: r.importance,
      intimate: Boolean(r.intimate),
      supersededBy: r.superseded_by || "",
      hitCount: r.hit_count || 0,
      title: r.title,
      content: r.content,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }
}
