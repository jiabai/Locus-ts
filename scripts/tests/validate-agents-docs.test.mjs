import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { validateProject } from "../validate-agents-docs.mjs";

const script = fileURLToPath(new URL("../validate-agents-docs.mjs", import.meta.url));
const testDirectory = resolve(dirname(script), "../build/validate-agents-docs-tests");
const rootInstructions = [
  "# Sample project", "", "## 快速入口", "- `AGENTS.md`", "",
  "## 核心信念", "本地优先", "", "## 开发流程", "轻量流程", "",
  "## 约束机制", "模式：`agents-only`", "配置：`N/A`", "",
  "## 常用命令", "node --test", "", "## 架构", "CLI",
  "", "## 完成门禁", "验证项目文档", "",
].join("\n");

function write(root, path, contents) {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, contents);
}

function project(t) {
  mkdirSync(testDirectory, { recursive: true });
  const root = mkdtempSync(join(testDirectory, "project-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const validator = join(root, "scripts/validate-agents-docs.mjs");
  mkdirSync(dirname(validator));
  copyFileSync(script, validator);
  write(root, "AGENTS.md", rootInstructions);
  return root;
}

function run(...args) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
  if (result.error) throw result.error;
  return result;
}

test("compact CLI projects can declare workflow, architecture and gates in AGENTS.md", t => {
  const root = project(t);
  for (const ignored of ["lib-external/vendor", "child/lib-external/vendor", "build/copy", "node_modules/pkg", "work/copy"]) {
    write(root, join(ignored, "AGENTS.md"), "External instructions");
  }
  mkdirSync(join(root, "docs/exec-plans/active"), { recursive: true });
  mkdirSync(join(root, "docs/exec-plans/completed"));
  assert.deepEqual(validateProject(root).filter(result => result.level !== "INFO"), []);

  write(root, "child/readme.md", "# Child");
  write(root, "child/AGENTS.md", rootInstructions.replace("约束机制", "参考").replace("`AGENTS.md`", "`readme.md`"));
  assert.equal(run("--project", root, "--level", "WARN").stdout.trim(), "验证完成: 0 个错误, 0 个警告");
  write(root, "child/AGENTS.md", "# Incomplete");
  assert.ok(validateProject(root).some(result => result.level === "ERROR" && result.path === join(root, "child/AGENTS.md")));
});

test("checks root constraints, task markers and line numbers, and required architecture content", t => {
  const root = project(t);
  write(root, "AGENTS.md", rootInstructions.replace("agents-only", "linter+agents").replace("N/A", "lint.json"));
  write(root, "tasks.md", "## 进行中\r\n## 已完成\r\n- [x] 未记录验证条件\r\n- [ ] 检查 ✅\r\n");
  write(root, "docs/ARCHITECTURE.md", "Overview and Module");
  const issues = validateProject(root);
  const messages = issues.map(issue => issue.message);
  assert.ok(issues.some(issue => issue.path === join(root, "lint.json") && issue.level === "ERROR"));
  assert.ok(messages.includes("旧命名 tasks.md 已存在；请重命名为根目录 TASKS.md"));
  assert.ok(messages.includes("缺少标准区段: 待办"));
  assert.ok(messages.includes("任务缺少验证条件（缺少 `✅`）: 第3行"));
  assert.ok(messages.includes("1 项待办, 1 项已完成"));
  assert.ok(messages.includes("架构文档缺少必含内容: 架构约束信息"));
  assert.ok(messages.includes("架构文档缺少必含内容: 关键文件"));
  const errors = run("--level=ERROR", "--project", root);
  assert.equal(errors.status, 1);
  assert.doesNotMatch(errors.stdout, /\[WARN\]|\[INFO\]/);
  assert.match(errors.stdout, /3 个错误, 3 个警告/);
});

test("full instructions enforce their own section list and length limit", t => {
  const root = project(t);
  const full = ["Scope", "Do", "Avoid", "Commands", "Tests", "Related Skills"]
    .map(section => `## ${section}`).join("\n");
  write(root, "library/AGENTS.md", full + "\n" + "line\n".repeat(135));
  const issues = validateProject(root).filter(result => result.level !== "INFO");
  assert.deepEqual(issues.map(issue => issue.message), ["完整版行数超限: 141 > 140"]);
  write(root, "library/AGENTS.md", full.replace("## Do", "## #Do"));
  assert.ok(validateProject(root).some(issue => issue.message === "完整版缺少章节: Do"));
});

test("checks dead quick-entry links, mandatory core docs, and optional plan directories", t => {
  const root = project(t);
  write(root, "AGENTS.md", rootInstructions.replace("轻量流程", "workflow").replace("完成门禁", "目标")
    .replace("`AGENTS.md`", "`guide.md`").replace("## 约束机制", "## 其他"));
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "docs/exec-plans"), { recursive: true });
  const messages = validateProject(root).map(issue => issue.message);
  assert.ok(messages.includes("快速入口死链: guide.md"));
  assert.ok(messages.includes("缺少'约束机制'章节"));
  assert.ok(messages.includes("文件不存在，且 AGENTS.md 未包含轻量流程替代"));
  assert.ok(messages.includes("文件不存在，且 AGENTS.md 未包含完成门禁摘要"));
  assert.ok(messages.includes("必需路径不存在"));
  assert.ok(messages.includes("exec-plans 子目录缺失: active"));
  assert.ok(messages.includes("exec-plans 子目录缺失: completed"));
});

test("CLI accepts a project path and returns separate validation and usage exit codes", t => {
  const root = project(t);
  assert.equal(run("--project", root).status, 0);
  const local = spawnSync(process.execPath, [join(root, "scripts/validate-agents-docs.mjs"), "--level", "WARN"], {
    cwd: dirname(root), encoding: "utf8",
  });
  assert.equal(local.status, 0);
  assert.equal(local.stdout.trim(), "验证完成: 0 个错误, 0 个警告");
  const missing = run("--project", join(root, "missing"));
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /Project root not found/);
  for (const args of [["--level", "DEBUG"], ["--project"], ["--unknown"]]) {
    assert.equal(run(...args).status, 2);
  }
  assert.equal(run("--help").status, 0);
});
