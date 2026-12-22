#!/usr/bin/env node
// scripts/check-site-sync.mjs
// 官网防漂移门禁：校验 index.html 的版本号、注册工具数、中英 i18n 键、本地资源、页内锚点，
// 以及 README 安装段不再指向旧 stitu-o-workbench 目录。工具数与 check-prefix-budget 同源（--dump-tools）。

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fetchToolsFromMcpServer } from "./check-prefix-budget.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readDataFactValues(html, factName) {
  const re = new RegExp(`<([a-zA-Z0-9]+)[^>]*\\bdata-fact="${factName}"[^>]*>([^<]*)<\\/\\1>`, "g");
  return [...html.matchAll(re)].map((m) => m[2].trim());
}

function parseDict(html) {
  const m = html.match(/const\s+DICT\s*=\s*(\{[\s\S]*?\});\s*(?:\r?\n)?\s*let\s+lang/);
  if (!m) return { error: "index.html 未找到可解析的 DICT 定义" };
  try {
    const dict = new Function(`return (${m[1]});`)();
    if (!dict || typeof dict !== "object" || !dict.zh || !dict.en) {
      return { error: "DICT 缺少 zh 或 en 对象" };
    }
    return { dict };
  } catch (e) {
    return { error: `DICT 解析失败: ${e.message}` };
  }
}

export async function collectSiteSyncReport({ root = ROOT } = {}) {
  const errors = [];
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const version = String(pkg.version || "").trim();
  const htmlPath = path.join(root, "index.html");
  if (!fs.existsSync(htmlPath)) {
    return { ok: false, version, toolCount: 0, usedKeys: 0, anchors: 0, assetRefs: 0, errors: ["缺少 index.html"] };
  }
  const html = fs.readFileSync(htmlPath, "utf8");

  // 1) data-fact="version"
  const versionNodes = readDataFactValues(html, "version");
  if (versionNodes.length === 0) {
    errors.push('index.html 缺少 data-fact="version" 节点');
  }
  for (const raw of versionNodes) {
    const normalized = raw.replace(/^v/i, "");
    if (normalized !== version) {
      errors.push(`data-fact="version" 期望 "${version}"，实际 "${raw}"`);
    }
  }

  // 2) 禁止残留过期的 vX.Y.Z 字面量
  const versionLiterals = [...html.matchAll(/\bv(\d+\.\d+\.\d+)\b/g)].map((m) => m[1]);
  const stale = [...new Set(versionLiterals.filter((v) => v !== version))];
  if (stale.length > 0) {
    errors.push(`index.html 出现过期版本字面量: ${stale.map((v) => "v" + v).join(", ")}`);
  }

  // 3) data-fact="toolCount" 与真实注册工具数一致（复用 mcp-server --dump-tools）
  const tools = await fetchToolsFromMcpServer({ root });
  const toolCount = tools.length;
  const toolNodes = readDataFactValues(html, "toolCount");
  if (toolNodes.length === 0) {
    errors.push('index.html 缺少 data-fact="toolCount" 节点');
  }
  for (const raw of toolNodes) {
    const n = Number(raw);
    if (!Number.isFinite(n) || n !== toolCount) {
      errors.push(`data-fact="toolCount" 期望 ${toolCount}，实际 "${raw}"`);
    }
  }

  // 4) data-i 键必须在 DICT.zh / DICT.en 同时存在，且两套字典键集合一致
  const usedKeys = [...new Set([...html.matchAll(/\bdata-i="([^"]+)"/g)].map((m) => m[1]))];
  const parsed = parseDict(html);
  if (parsed.error) {
    errors.push(parsed.error);
  } else {
    const zhKeys = new Set(Object.keys(parsed.dict.zh));
    const enKeys = new Set(Object.keys(parsed.dict.en));
    const onlyZh = [...zhKeys].filter((k) => !enKeys.has(k));
    const onlyEn = [...enKeys].filter((k) => !zhKeys.has(k));
    if (onlyZh.length > 0) errors.push(`DICT.en 缺少键: ${onlyZh.join(", ")}`);
    if (onlyEn.length > 0) errors.push(`DICT.zh 缺少键: ${onlyEn.join(", ")}`);
    for (const k of usedKeys) {
      if (!zhKeys.has(k)) errors.push(`data-i="${k}" 在 DICT.zh 中不存在`);
      if (!enKeys.has(k)) errors.push(`data-i="${k}" 在 DICT.en 中不存在`);
    }
  }

  // 5) 本地 ./assets/... 引用必须存在
  const assetRefs = [...new Set(
    [...html.matchAll(/\b(?:src|href)="\.\/(assets\/[^"#?]+)"/g)].map((m) => m[1])
  )];
  for (const rel of assetRefs) {
    if (!fs.existsSync(path.join(root, rel))) {
      errors.push(`index.html 引用不存在的本地资源: ${rel}`);
    }
  }

  // 6) 截图文件在中文与英文目录均存在
  const shotFiles = [...new Set([...html.matchAll(/data-file="([^"]+)"/g)].map((m) => m[1]))];
  for (const file of shotFiles) {
    for (const sub of ["assets/screenshots/", "assets/screenshots/en/"]) {
      if (!fs.existsSync(path.join(root, sub + file))) {
        errors.push(`缺少截图文件: ${sub}${file}`);
      }
    }
  }

  // 7) 页内锚点目标必须存在
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
  const anchors = [...new Set([...html.matchAll(/\bhref="#([^"]+)"/g)].map((m) => m[1]))];
  for (const a of anchors) {
    if (!ids.has(a)) errors.push(`index.html 缺少锚点目标 #${a}`);
  }

  // 8) README 安装段不再指向旧目录 stitu-o-workbench（允许带 legacy / 旧 / backed up 的历史说明行）
  for (const name of ["README.zh-CN.md", "README.md"]) {
    const p = path.join(root, name);
    if (!fs.existsSync(p)) {
      errors.push(`缺少 ${name}`);
      continue;
    }
    const badLines = fs.readFileSync(p, "utf8")
      .split(/\r?\n/)
      .filter((line) => line.includes("stitu-o-workbench") && !/backed up|legacy|旧/i.test(line));
    if (badLines.length > 0) {
      errors.push(`${name} 仍含旧目录路径 stitu-o-workbench: ${badLines[0].trim().slice(0, 100)}`);
    }
  }

  return {
    ok: errors.length === 0,
    version,
    toolCount,
    usedKeys: usedKeys.length,
    anchors: anchors.length,
    assetRefs: assetRefs.length,
    errors
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const report = await collectSiteSyncReport();
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}
