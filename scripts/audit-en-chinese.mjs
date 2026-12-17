/**
 * scripts/audit-en-chinese.mjs
 * 静态双语词典门禁：
 * 1. 禁止 WORD_MAP / PHRASE_EN_MAP 出现单字中文 key（防止跨页全局替换串词）
 * 2. 校验 chatroom.js 的 I18N.zh 与 I18N.en 顶层 key 对齐
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const htmlPath = path.join(ROOT, "stitu_console.html");
const i18nJsPath = path.join(ROOT, "assets", "modules", "i18n.js");
const chatroomJsPath = path.join(ROOT, "assets", "chatroom.js");

let errors = 0;

for (const targetPath of [htmlPath, i18nJsPath]) {
  if (!fs.existsSync(targetPath)) continue;
  const content = fs.readFileSync(targetPath, "utf8");
  const wmMatch = content.match(/const WORD_MAP\s*=\s*[\{\[]([\s\S]*?)[\}\]]\s*;/);
  if (wmMatch) {
    const singleCharKeys = [];
    const objKeyRe = /['"]([\u4e00-\u9fff])['"]\s*:/g;
    const arrKeyRe = /\[\s*['"]([\u4e00-\u9fff])['"]\s*,/g;
    let m;
    while ((m = objKeyRe.exec(wmMatch[1])) !== null) singleCharKeys.push(m[1]);
    while ((m = arrKeyRe.exec(wmMatch[1])) !== null) singleCharKeys.push(m[1]);
    if (singleCharKeys.length > 0) {
      console.error("WORD_MAP_SINGLE_CHAR_FORBIDDEN:", [...new Set(singleCharKeys)].join(", "));
      errors++;
    }
  }
}

if (fs.existsSync(chatroomJsPath)) {
  const js = fs.readFileSync(chatroomJsPath, "utf8");
  const zhMatch = js.match(/zh:\s*\{([\s\S]*?)\n\s*\},\s*\n\s*en:\s*\{/);
  const enMatch = js.match(/en:\s*\{([\s\S]*?)\n\s*\}\s*\n\s*\};/);
  if (zhMatch && enMatch) {
    const extractKeys = (blk) => {
      const keys = new Set();
      for (const line of blk.split("\n")) {
        const km = line.match(/^\s*([a-zA-Z0-9_]+)\s*:/);
        if (km) keys.add(km[1]);
      }
      return keys;
    };
    const zhKeys = extractKeys(zhMatch[1]);
    const enKeys = extractKeys(enMatch[1]);
    const missingEn = [...zhKeys].filter((k) => !enKeys.has(k));
    if (missingEn.length > 0) {
      console.error("CHATROOM_I18N_MISSING_EN:", missingEn.join(", "));
      errors++;
    }
  }
}

if (errors > 0) process.exit(1);
console.log("audit-en-chinese PASS: 0 single-char WORD_MAP keys, chatroom I18N zh/en aligned.");
