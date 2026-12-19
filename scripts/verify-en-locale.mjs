/**
 * scripts/verify-en-locale.mjs
 * 英文界面可见中文残留扫描脚本。
 * 用法：在英文模式下的浏览器 DevTools Console 中粘贴输出的函数并调用 `scanVisibleChineseAcrossViews()`；
 * 或在 CLI 运行 `node scripts/verify-en-locale.mjs` 打印可粘贴片段。
 */
import { pathToFileURL } from "node:url";

export const VIEWS = ["models", "experts", "skills", "prompt", "cockpit", "guard", "chatroom"];

/**
 * 浏览器端扫描函数（在 DevTools 中执行）。
 * 遍历 7 大视角，收集所有可见且含 CJK 的文本节点与属性（placeholder / title / aria-label），
 * 兼容 position: fixed 浮层（逐级检查祖先 display/visibility，而非 offsetParent）。
 */
export function scanVisibleChineseAcrossViews() {
  const CJK = /[\u4e00-\u9fff]/;
  const views = ["models", "experts", "skills", "prompt", "cockpit", "guard", "chatroom"];
  const isVisible = (el) => {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const st = getComputedStyle(cur);
      if (st.display === "none" || st.visibility === "hidden" || st.visibility === "collapse") return false;
      cur = cur.parentElement;
    }
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const report = {};
  for (const v of views) {
    if (typeof window.switchPerspective === "function") window.switchPerspective(v);
    const leaks = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walk.nextNode())) {
      const txt = (node.nodeValue || "").trim();
      if (!txt || !CJK.test(txt)) continue;
      const el = node.parentElement;
      if (!el || ["SCRIPT", "STYLE", "CODE"].includes(el.tagName)) continue;
      if (!isVisible(el)) continue;
      leaks.push({ kind: "text", id: el.id || "", cls: String(el.className || "").slice(0, 40), sample: txt.slice(0, 50) });
    }
    document.querySelectorAll("[placeholder], [title], [aria-label]").forEach((el) => {
      if (["SCRIPT", "STYLE"].includes(el.tagName) || !isVisible(el)) return;
      for (const attr of ["placeholder", "title", "aria-label"]) {
        const val = el.getAttribute(attr) || "";
        if (!CJK.test(val)) continue;
        leaks.push({ kind: attr, id: el.id || "", cls: String(el.className || "").slice(0, 40), sample: val.slice(0, 50) });
      }
    });
    report[v] = leaks;
  }
  console.table(Object.entries(report).map(([view, list]) => ({ view, leakCount: list.length })));
  return report;
}

export const BROWSER_SCAN_SNIPPET = `(function () {
  const CJK = /[\\u4e00-\\u9fff]/;
  const views = ${JSON.stringify(VIEWS)};
  const isVisible = (el) => {
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const st = getComputedStyle(cur);
      if (st.display === 'none' || st.visibility === 'hidden' || st.visibility === 'collapse') return false;
      cur = cur.parentElement;
    }
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const report = {};
  for (const v of views) {
    if (typeof window.switchPerspective === 'function') window.switchPerspective(v);
    const leaks = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walk.nextNode())) {
      const txt = (node.nodeValue || '').trim();
      if (!txt || !CJK.test(txt)) continue;
      const el = node.parentElement;
      if (!el || ['SCRIPT', 'STYLE', 'CODE'].includes(el.tagName)) continue;
      if (!isVisible(el)) continue;
      leaks.push({ kind: 'text', id: el.id || '', cls: String(el.className || '').slice(0, 40), sample: txt.slice(0, 50) });
    }
    document.querySelectorAll('[placeholder], [title], [aria-label]').forEach((el) => {
      if (['SCRIPT', 'STYLE'].includes(el.tagName) || !isVisible(el)) return;
      for (const attr of ['placeholder', 'title', 'aria-label']) {
        const val = el.getAttribute(attr) || '';
        if (!CJK.test(val)) continue;
        leaks.push({ kind: attr, id: el.id || '', cls: String(el.className || '').slice(0, 40), sample: val.slice(0, 50) });
      }
    });
    report[v] = leaks;
  }
  console.table(Object.entries(report).map(([view, list]) => ({ view, leakCount: list.length })));
  return report;
})();`;

const isCli = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) {
  console.log("HaGemi Crew · English Locale Visible-Chinese Scanner");
  console.log("1) Switch the console UI to English in the browser.");
  console.log("2) Paste the snippet below into DevTools Console and inspect the returned report:\n");
  console.log(BROWSER_SCAN_SNIPPET);
  console.log("\nTip: run `npm run audit:i18n` for the static dictionary gate as well.");
}
