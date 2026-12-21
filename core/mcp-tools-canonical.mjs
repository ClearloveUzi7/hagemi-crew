// core/mcp-tools-canonical.mjs
// MCP tools/list 的确定性排序与 Turn-0 预算估算（零依赖，可单测）。

/** 递归按 key 字典序排序对象，数组保持原顺序；不修改入参。 */
export function stableSortObject(value) {
  if (Array.isArray(value)) return value.map(stableSortObject);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = stableSortObject(value[key]);
    return out;
  }
  return value;
}

/** 按工具名升序排序（同名保持原相对顺序），并递归规范化每个工具对象。 */
export function sortToolsCanonical(tools) {
  const list = Array.isArray(tools) ? tools : [];
  return list
    .map((tool, index) => ({ tool, index }))
    .sort((a, b) => {
      const an = String(a.tool?.name ?? "");
      const bn = String(b.tool?.name ?? "");
      if (an < bn) return -1;
      if (an > bn) return 1;
      return a.index - b.index;
    })
    .map(({ tool }) => stableSortObject(tool));
}

/** 粗略 token 估算（CJK 约 1.5 字/token，其余约 3.8 字符/token），仅用于门禁基线对比。 */
export function estimateTokens(text) {
  const s = String(text || "");
  const cjk = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  const ascii = s.length - cjk;
  return Math.ceil(cjk / 1.5 + ascii / 3.8);
}
