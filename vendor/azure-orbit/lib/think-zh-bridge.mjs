// 苍蓝星轨 ↔ 思语中文 · 零 Prompt 污染 System 尾段联动桥（Wave 3）
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const BRIDGE_MARKER = "[think-zh-bridge]";

export function defaultThinkZhBridgePath() {
  if (process.env.AZURE_THINK_ZH_BRIDGE_PATH) {
    return path.resolve(process.env.AZURE_THINK_ZH_BRIDGE_PATH);
  }
  return path.join(os.homedir(), ".gemini", "azure-think-zh-bridge.json");
}

export function readThinkZhBridge(bridgePath = defaultThinkZhBridgePath()) {
  try {
    if (!fs.existsSync(bridgePath)) return null;
    const raw = JSON.parse(fs.readFileSync(bridgePath, "utf8"));
    return raw && typeof raw === "object" ? raw : null;
  } catch {
    return null;
  }
}

export function resolveBridgeDirectiveForModel(modelName, bridge) {
  if (!bridge || typeof bridge !== "object") return "";
  const m = String(modelName || "").trim().toLowerCase();
  const overrides = bridge.modelOverrides && typeof bridge.modelOverrides === "object" ? bridge.modelOverrides : {};
  for (const [pat, mode] of Object.entries(overrides)) {
    const p = String(pat || "").trim().toLowerCase();
    const v = String(mode || "").trim().toLowerCase();
    if (p && m.includes(p)) {
      if (v === "off" || v === "en") return "";
      if (v === "zh") return String(bridge.systemDirective || "").trim();
    }
  }
  return bridge.thinkingLanguage === "zh" ? String(bridge.systemDirective || "").trim() : "";
}

export function applyThinkZhSystemDirective(systemText, modelName, bridge) {
  const base = String(systemText || "");
  if (base.includes(BRIDGE_MARKER)) return base;
  const directive = resolveBridgeDirectiveForModel(modelName, bridge);
  if (!directive) return base;
  const block = `${BRIDGE_MARKER}\n${directive}`;
  return base.trim() ? `${base.trimEnd()}\n\n${block}` : block;
}
