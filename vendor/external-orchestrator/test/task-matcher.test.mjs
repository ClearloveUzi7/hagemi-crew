import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  MAX_SUMMARY_CHARS,
  MIN_CONFIDENCE,
  matchTaskConstraints,
  buildConstraintHint,
  clearMatcherCache
} from "../lib/task-matcher.mjs";
import { mkTmp, rmTmp } from "./helpers.mjs";

const EXPERT_MD = `---
name: Data Pipeline Engineer
description: 负责数据管道异常数据修复与校验，保证零丢失。
tags: pipeline, data
---
# Data Pipeline Engineer

## 定位
- 负责数据管道异常数据修复

## 验收标准
- 每个异常分组给出确定性修复逻辑
- 修复后必须附带抽检报告

## 禁区
- 禁止直接覆盖生产数据
- 不要引入新依赖
`;

const SKILL_MD = `---
name: ui-verify
description: 界面视觉验收与截图核对流程
tags: ui, verify
---
# UI Verify

## 何时使用
- 界面产出需要截图核对时

## 定位
- 对界面视觉产出做截图核对与验收

## 验收标准
- 输出截图对比结论
- 列出与设计稿不一致的条目

## 禁区
- 严禁跳过截图步骤
- 写入 src/ 源码文件并提交
`;

const RUST_EXPERT_MD = `---
name: Rust 重构工程师
description: 负责 Rust 项目重构、生命周期与性能优化，熟悉 cargo 与 clippy。
tags: rust, refactor, cargo
---
# Rust 重构工程师

## 定位
- 负责 Rust 代码重构与性能优化

## 验收标准
- cargo test 全部通过
- clippy 无警告

## 禁区
- 不要引入 unsafe 代码
`;

function makeFixture() {
  const root = mkTmp("tm-fixture-");
  const skillsRoot = path.join(root, "skills");
  const expertsRoot = path.join(root, "agency", "engineering");
  fs.mkdirSync(path.join(skillsRoot, "ui-verify"), { recursive: true });
  fs.mkdirSync(expertsRoot, { recursive: true });
  fs.writeFileSync(path.join(skillsRoot, "ui-verify", "SKILL.md"), SKILL_MD, "utf8");
  fs.writeFileSync(path.join(expertsRoot, "engineering-data-pipeline-engineer.md"), EXPERT_MD, "utf8");
  return { root, roots: { skillDirs: [skillsRoot], expertDirs: [path.join(root, "agency")] } };
}

test("匹配器：高相关任务命中 1 位专家 + 1 条 Skill，摘要只含定位/验收/禁区", () => {
  const { root, roots } = makeFixture();
  try {
    clearMatcherCache();
    const res = matchTaskConstraints({
      task: "修复数据管道异常数据，并核对界面视觉截图验收",
      mode: "edit",
      roots
    });
    assert.equal(res.injected, true);
    assert.ok(res.expert, "应命中专家");
    assert.ok(res.skill, "应命中 Skill");
    assert.equal(res.expert.name, "Data Pipeline Engineer");
    assert.equal(res.skill.name, "ui-verify");
    assert.ok(res.expert.confidence >= MIN_CONFIDENCE);
    assert.ok(res.skill.confidence >= MIN_CONFIDENCE);
    assert.match(res.summary, /定位:/);
    assert.match(res.summary, /验收标准:/);
    assert.match(res.summary, /禁区:/);
    assert.ok([...res.summary].length <= MAX_SUMMARY_CHARS);
    assert.equal(buildConstraintHint(res), res.summary);
  } finally {
    rmTmp(root);
  }
});

test("匹配器：低置信度任务宁缺毋滥，不注入任何约束", () => {
  const { root, roots } = makeFixture();
  try {
    clearMatcherCache();
    const res = matchTaskConstraints({ task: "嗯嗯随便转转", mode: "edit", roots });
    assert.equal(res.injected, false);
    assert.equal(res.expert, null);
    assert.equal(res.skill, null);
    assert.equal(res.summary, "");
    assert.equal(buildConstraintHint(res), "");
    assert.ok(res.confidence < MIN_CONFIDENCE);
  } finally {
    rmTmp(root);
  }
});

test("匹配器：长文档摘要截断到 600 字符以内", () => {
  const root = mkTmp("tm-big-");
  try {
    const skillsRoot = path.join(root, "skills");
    const dir = path.join(skillsRoot, "bulk-skill");
    fs.mkdirSync(dir, { recursive: true });
    const many = Array.from({ length: 30 }, (_, i) => `- 验收条目${i}：必须逐条核对产物并输出结论说明文字以避免返工`).join("\n");
    fs.writeFileSync(
      path.join(dir, "SKILL.md"),
      `---\nname: bulk-skill\ndescription: 批量产物核对与验收\n---\n# Bulk\n\n## 定位\n- 批量产物核对\n\n## 验收标准\n${many}\n\n## 禁区\n${many}\n`,
      "utf8"
    );
    clearMatcherCache();
    const res = matchTaskConstraints({
      task: "批量产物核对与验收",
      mode: "edit",
      roots: { skillDirs: [skillsRoot], expertDirs: [] }
    });
    assert.ok(res.skill, "应命中 bulk-skill");
    assert.ok(res.summary.length > 0);
    assert.ok([...res.summary].length <= MAX_SUMMARY_CHARS, `超长: ${[...res.summary].length}`);
    assert.ok(res.summary.endsWith("…") || [...res.summary].length <= MAX_SUMMARY_CHARS);
  } finally {
    rmTmp(root);
  }
});

test("匹配器：readonly 模式过滤写操作指令", () => {
  const { root, roots } = makeFixture();
  try {
    clearMatcherCache();
    const readonly = matchTaskConstraints({
      task: "界面视觉截图验收，核对数据管道异常修复",
      mode: "readonly",
      roots
    });
    assert.equal(readonly.injected, true);
    assert.match(readonly.summary, /只读任务/);
    assert.doesNotMatch(readonly.summary, /写入 src/);
    assert.match(readonly.summary, /严禁跳过截图步骤/);

    const edit = matchTaskConstraints({ task: "界面视觉截图验收", mode: "edit", roots });
    assert.equal(edit.injected, true);
    // 非只读模式不附加只读横幅
    assert.doesNotMatch(edit.summary, /只读任务/);
  } finally {
    rmTmp(root);
  }
});

test("匹配器：C++ 头文件任务不再误匹配 Rust 专家（不混入模式词、语言过滤）", () => {
  const root = mkTmp("tm-lang-");
  try {
    const expertsRoot = path.join(root, "agency", "engineering");
    fs.mkdirSync(expertsRoot, { recursive: true });
    fs.writeFileSync(path.join(expertsRoot, "engineering-rust-refactor.md"), RUST_EXPERT_MD, "utf8");
    const roots = { skillDirs: [], expertDirs: [path.join(root, "agency")] };
    clearMatcherCache();

    const cpp = matchTaskConstraints({
      task: "重构 C++ 头文件 client/l3_eval.h 中的评估逻辑",
      mode: "edit",
      roots
    });
    assert.equal(cpp.expert, null, "C++ 任务不得命中 Rust 专家");
    assert.doesNotMatch(cpp.summary, /Rust 重构工程师/);

    const cppWithContext = matchTaskConstraints({
      task: "改一下这个头文件的常量定义",
      mode: "edit",
      contextFiles: ["client/l3_eval.h"],
      roots
    });
    assert.equal(cppWithContext.expert, null, "contextFiles 指向 .h 头文件时也不得命中 Rust 专家");
  } finally {
    rmTmp(root);
  }
});

test("匹配器：Rust 任务正常命中 Rust 重构工程师", () => {
  const root = mkTmp("tm-rust-");
  try {
    const expertsRoot = path.join(root, "agency", "engineering");
    fs.mkdirSync(expertsRoot, { recursive: true });
    fs.writeFileSync(path.join(expertsRoot, "engineering-rust-refactor.md"), RUST_EXPERT_MD, "utf8");
    const roots = { skillDirs: [], expertDirs: [path.join(root, "agency")] };
    clearMatcherCache();

    const res = matchTaskConstraints({
      task: "重构 Rust 模块 src/eval.rs，运行 cargo test 并修复 clippy 警告",
      mode: "edit",
      roots
    });
    assert.ok(res.expert, "Rust 任务应命中专家");
    assert.equal(res.expert.name, "Rust 重构工程师");
    assert.ok(res.expert.confidence >= MIN_CONFIDENCE);
  } finally {
    rmTmp(root);
  }
});
