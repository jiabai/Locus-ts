import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const script = fileURLToPath(import.meta.url);
const repository = resolve(dirname(script), "..");
const severity = ["ERROR", "WARN", "INFO"];
const ignoredDirectories = new Set([
  ".git", ".venv", ".tmp", ".worktrees", ".pytest_cache", ".ruff_cache", "__pycache__", "node_modules",
  "build", "dist", "target", "lib-external",
]);

function read(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

function linesOf(content) {
  const lines = content.split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/u);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

function headingsOf(lines) {
  return lines.map(line => line.trim())
    .filter(line => line.startsWith("## ") && !line.startsWith("## #"))
    .map(line => line.slice(3).trim());
}

function checkConstraints(path, lines, report) {
  const heading = lines.findIndex(line => line.trim() === "## 约束机制");
  const section = [];
  if (heading >= 0) {
    for (const line of lines.slice(heading + 1)) {
      if (line.trim().startsWith("## ")) break;
      section.push(line);
    }
  }
  if (!section.length) {
    report(path, "ERROR", "缺少'约束机制'章节");
    return;
  }
  const content = section.join("\n");
  const mode = /模式[：:][^\S\n]*`([^`\n]+)`/u.exec(content)?.[1];
  const config = /配置[：:][^\S\n]*`([^`\n]+)`/u.exec(content)?.[1];
  if (!mode) {
    report(path, "ERROR", "缺少'约束机制.模式'声明");
  } else if (mode !== "agents-only" && mode !== "linter+agents") {
    report(path, "ERROR", `'约束机制.模式' 非法: ${mode}（必须是 agents-only 或 linter+agents）`);
  }
  if (!config) {
    report(path, "ERROR", "缺少'约束机制.配置'声明");
  } else if (mode === "agents-only" && config !== "N/A") {
    report(path, "ERROR", "'约束机制.配置' 在 agents-only 模式下必须为 `N/A`");
  } else if (mode === "linter+agents") {
    if (config === "N/A") {
      report(path, "ERROR", "'约束机制.配置' 在 linter+agents 模式下必须为真实配置文件路径");
    } else {
      const configPath = resolve(dirname(path), config);
      if (!existsSync(configPath)) {
        report(configPath, "ERROR", `约束配置文件不存在（在 '约束机制.配置' 中声明）: ${config}`);
      }
    }
  }
}

function checkAgents(path, content, report, { root = false, cli = false } = {}) {
  if (content === null) {
    report(path, "ERROR", "文件不存在");
    return;
  }
  const lines = linesOf(content);
  const headings = headingsOf(lines);
  const full = headings.includes("Scope");
  const required = full
    ? ["Scope", "Do", "Avoid", "Commands", "Tests", "Related Skills"]
    : ["快速入口", "核心信念", "开发流程", "常用命令"];
  const kind = full ? "完整版" : "简化版";
  const maximum = full ? 140 : 150;
  if (lines.length < 20) report(path, "ERROR", `行数不足: ${lines.length} < 20`);
  if (lines.length > maximum) report(path, "WARN", `${kind}行数超限: ${lines.length} > ${maximum}`);
  for (const section of required) {
    if (!headings.includes(section)) report(path, "ERROR", `${kind}缺少章节: ${section}`);
  }
  report(path, "INFO", `${kind}, ${lines.length} 行`);
  if (cli && !headings.includes("架构")) {
    report(path, "ERROR", "CLI/单文件项目缺少'架构'章节（替代 docs/ARCHITECTURE.md）");
  }
  let inQuickEntry = false;
  for (const line of lines) {
    if (line.includes("快速入口") || line.includes("Quick Entry")) {
      inQuickEntry = true;
    } else if (inQuickEntry) {
      if (line.startsWith("##")) break;
      for (const [, link] of line.matchAll(/`([^`]+\.md)`/g)) {
        if (!existsSync(resolve(dirname(path), link))) report(path, "WARN", `快速入口死链: ${link}`);
      }
    }
  }
  if (root) checkConstraints(path, lines, report);
}

function checkTasks(root, names, report) {
  const legacy = names.filter(name => name.toLowerCase() === "tasks.md" && name !== "TASKS.md").sort();
  const canonical = names.includes("TASKS.md");
  if (legacy.length) {
    report(join(root, legacy[0]), "WARN", canonical
      ? "旧命名 tasks.md 仍存在；根目录任务清单统一使用 TASKS.md"
      : "旧命名 tasks.md 已存在；请重命名为根目录 TASKS.md");
  }
  const path = join(root, canonical ? "TASKS.md" : legacy[0] ?? "TASKS.md");
  const content = read(path);
  if (content === null) {
    report(path, "INFO", "文件不存在（项目可能已全部完成）");
    return;
  }
  const lines = linesOf(content);
  const headings = headingsOf(lines);
  const missing = ["进行中", "待办", "已完成"].filter(name => !headings.includes(name));
  if (missing.length) report(path, "ERROR", `缺少标准区段: ${missing.join(", ")}`);
  let pending = 0;
  let completed = 0;
  const unverified = [];
  for (const [index, line] of lines.entries()) {
    const task = /^- \[([ x])\]\s+/.exec(line);
    if (!task) continue;
    if (task[1] === "x") completed++;
    else pending++;
    if (!line.includes("✅")) unverified.push(`第${index + 1}行`);
  }
  if (!pending && !completed) report(path, "ERROR", "没有使用 checkbox 格式");
  if (unverified.length) report(path, "ERROR", "任务缺少验证条件（缺少 `✅`）: " + unverified.join(", "));
  report(path, "INFO", `${pending} 项待办, ${completed} 项已完成`);
}

function checkOptionalDocument(path, alternative, label, report) {
  const content = read(path);
  if (content !== null) {
    report(path, "INFO", `${linesOf(content).length} 行`);
  } else if (alternative) {
    report(path, "INFO", `文件不存在（AGENTS.md 已包含${label}）`);
  } else {
    report(path, "ERROR", `文件不存在，且 AGENTS.md 未包含${label}`);
  }
}

function checkArchitecture(path, cli, report) {
  const content = read(path);
  if (content === null) {
    if (cli) report(path, "INFO", "文件不存在（CLI/单文件项目，架构信息在 AGENTS.md 中）");
    else report(path, "ERROR", "文件不存在");
    return;
  }
  const groups = {
    "概述": ["概述", "Overview"],
    "模块或代码地图": ["代码地图", "模块", "Module"],
    "关键文件": ["关键文件", "Key Files"],
    "架构约束信息": ["不变量", "边界", "Invariant", "Boundary"],
  };
  for (const [label, words] of Object.entries(groups)) {
    if (!words.some(word => content.includes(word))) report(path, "WARN", `架构文档缺少必含内容: ${label}`);
  }
  report(path, "INFO", `${linesOf(content).length} 行`);
}

function checkChildAgents(root, directory, entries, report) {
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (ignoredDirectories.has(entry.name) || (directory === root && entry.name === "work")) continue;
      checkChildAgents(root, path, readdirSync(path, { withFileTypes: true }), report);
    } else if (directory !== root && entry.name === "AGENTS.md") {
      checkAgents(path, read(path), report);
    }
  }
}

export function validateProject(root) {
  const results = [];
  const report = (path, level, message) => results.push({ path, level, message });
  const entries = readdirSync(root, { withFileTypes: true });
  const docs = join(root, "docs");
  const docNames = existsSync(docs) ? readdirSync(docs) : null;
  const cli = !existsSync(join(root, "src"))
    && (docNames === null || (docNames.length === 1 && docNames[0] === "exec-plans"));
  const validator = join(root, "scripts", basename(script));
  if (!existsSync(validator)) report(validator, "ERROR", "核心验证脚本不存在");

  const agentsPath = join(root, "AGENTS.md");
  const agents = read(agentsPath);
  checkAgents(agentsPath, agents, report, { root: true, cli });
  const instructions = agents ?? "";
  const lightweight = instructions.includes("Lightweight Path")
    || (instructions.includes("轻量") && instructions.includes("流程"));
  checkOptionalDocument(join(root, "WORKFLOW.md"), lightweight, "轻量流程替代", report);
  checkTasks(root, entries.filter(entry => entry.isFile()).map(entry => entry.name), report);
  const architecture = join(docs, "ARCHITECTURE.md");
  checkArchitecture(architecture, cli, report);
  const hasGate = ["完成门禁", "收尾标准", "Definition Of Done", "Hard Gates"].some(s => instructions.includes(s));
  const hasSignal = ["验证", "Residual risk", "残余风险"].some(s => instructions.includes(s));
  checkOptionalDocument(join(docs, "EXECUTION_GATES.md"), hasGate && hasSignal, "完成门禁摘要", report);
  if (docNames === null) {
    if (cli) report(docs, "INFO", "docs/ 目录不存在（CLI/单文件项目，无需生成）");
    else report(docs, "ERROR", "docs/ 目录不存在");
  } else {
    if (!cli && !existsSync(architecture)) report(architecture, "ERROR", "必需路径不存在");
    const plans = join(docs, "exec-plans");
    if (existsSync(plans)) {
      for (const name of ["active", "completed"]) {
        const path = join(plans, name);
        if (!existsSync(path)) report(path, "WARN", `exec-plans 子目录缺失: ${name}`);
      }
    } else {
      report(plans, "INFO", "目录不存在（按需生成，无需修复）");
    }
  }
  checkChildAgents(root, root, entries, report);
  return results;
}

function main() {
  const usage = "Usage: node scripts/validate-agents-docs.mjs [--level ERROR|WARN|INFO] [--project PATH]";
  let values;
  try {
    ({ values } = parseArgs({ options: {
      level: { type: "string", default: "INFO" },
      project: { type: "string", default: repository },
      help: { type: "boolean", short: "h" },
    } }));
  } catch (error) {
    console.error(`${error.message}\n${usage}`);
    return 2;
  }
  if (values.help) {
    console.log(usage);
    return 0;
  }
  if (!severity.includes(values.level)) {
    console.error(usage);
    return 2;
  }
  const root = resolve(values.project);
  if (!existsSync(root)) {
    console.log(`[ERROR] Project root not found: ${values.project}`);
    return 1;
  }
  const results = validateProject(root);
  const counts = { ERROR: 0, WARN: 0, INFO: 0 };
  for (const level of severity) {
    for (const result of results.filter(result => result.level === level)) {
      counts[level]++;
      if (severity.indexOf(level) <= severity.indexOf(values.level)) {
        console.log(`[${level}] ${relative(root, result.path)}: ${result.message}`);
      }
    }
  }
  console.log(`\n验证完成: ${counts.ERROR} 个错误, ${counts.WARN} 个警告`);
  return counts.ERROR ? 1 : 0;
}

if (process.argv[1] && existsSync(process.argv[1]) && relative(realpathSync(process.argv[1]), script) === "") {
  process.exitCode = main();
}
