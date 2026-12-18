import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

// Side-effect import: the module publishes HagemiLang on globalThis under node.
import "../assets/modules/lang-detect.js";

const { pickLang } = globalThis.HagemiLang;

test("an explicit pick always wins over the host locale", () => {
  assert.equal(pickLang("en", ["zh-CN"]), "en");
  assert.equal(pickLang("zh", ["en-US"]), "zh");
});

test("a Chinese host starts in Chinese", () => {
  assert.equal(pickLang(null, ["zh-CN"]), "zh");
  assert.equal(pickLang(undefined, ["zh-Hant-TW"]), "zh");
  assert.equal(pickLang("", ["ZH-cn"]), "zh");
});

test("any other host starts in English, never in Chinese", () => {
  assert.equal(pickLang(null, ["en-US"]), "en");
  assert.equal(pickLang(null, ["ja-JP"]), "en");
  assert.equal(pickLang(null, ["ru-RU", "en-US"]), "en");
  assert.equal(pickLang(null, ["de-DE", "fr-FR"]), "en");
});

test("an unknown stored value falls through to the host locale", () => {
  assert.equal(pickLang("fr", ["zh-CN"]), "zh");
  assert.equal(pickLang("klingon", ["en-GB"]), "en");
});

test("a missing or empty locale list degrades to English", () => {
  assert.equal(pickLang(null, []), "en");
  assert.equal(pickLang(null, [""]), "en");
  assert.equal(pickLang(null, null), "en");
});

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("the console loads lang-detect before i18n", () => {
  const html = fs.readFileSync(path.join(ROOT, "stitu_console.html"), "utf8");
  const detect = html.indexOf("/assets/modules/lang-detect.js");
  const i18n = html.indexOf("/assets/modules/i18n.js");
  assert.ok(detect > 0, "stitu_console.html must include assets/modules/lang-detect.js");
  assert.ok(i18n > 0, "stitu_console.html must include assets/modules/i18n.js");
  assert.ok(
    detect < i18n,
    "lang-detect.js must load before i18n.js, otherwise CUR_LANG falls back to the old zh default"
  );
});

test("i18n.js asks lang-detect for the first-run language", () => {
  const src = fs.readFileSync(path.join(ROOT, "assets", "modules", "i18n.js"), "utf8");
  assert.match(src, /HagemiLang\.pickLang\(/, "i18n.js must resolve CUR_LANG through HagemiLang.pickLang");
});
