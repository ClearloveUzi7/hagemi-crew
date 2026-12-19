/**
 * core/chatroom-lorebook.mjs
 * 轻量世界书（Lite Lorebook）：按最近消息关键词按需触发，未命中零 Token 消耗。
 * 兼容 SillyTavern character_book.entries 结构。
 */
export function matchLorebookEntries(entries = [], recentMessages = [], maxEntries = 4, maxChars = 1200) {
  if (!Array.isArray(entries) || !entries.length) return "";
  const haystack = (recentMessages || [])
    .slice(-4)
    .map((m) => String(m?.content || ""))
    .join("\n")
    .toLowerCase();
  if (!haystack.trim()) return "";

  const hits = [];
  for (const e of entries) {
    if (!e || e.enabled === false) continue;
    const keys = Array.isArray(e.keys) ? e.keys : String(e.keys || "").split(/[,，]/);
    const matched = e.constant === true || keys.some((k) => {
      const kw = String(k || "").trim().toLowerCase();
      return kw && haystack.includes(kw);
    });
    if (matched && e.content) {
      hits.push({
        priority: Number(e.priority) || 50,
        title: String(e.title || e.comment || ""),
        content: String(e.content).trim()
      });
    }
  }
  hits.sort((a, b) => b.priority - a.priority);

  let out = "";
  for (const h of hits.slice(0, maxEntries)) {
    const block = h.title ? `【${h.title}】${h.content}` : h.content;
    if ((out.length + block.length + 2) > maxChars) break;
    out += (out ? "\n" : "") + block;
  }
  return out ? `\n[世界书触发设定]\n${out}\n` : "";
}

export default { matchLorebookEntries };
