# Locus：AI 协作规则

本文件是给 AI coding agent 的工作指令：只放"下一个进来干活的 agent 需要知道的事"。历史台账（发布记录、release notes、已完成的执行计划）在 `docs/` 下维护，不在此展开。

`RULES.md` 与本文同时生效，其中每一条都是强制性的语言与行为规则，动手前必须先读。两者冲突时以 `RULES.md` 为准。

## 项目概述

Locus 将公开或已授权的视频链接、本地音视频和网页保存为本地笔记。视频任务可复用平台字幕或在本机转写，网页任务提取正文。新建媒体笔记会使用文字稿节选生成标题。工作间的要点总结、文字稿解剖、启发灵感和生成文字稿在用户确认后调用所选供应商。托管调用使用账号额度，自带密钥调用使用用户的供应商配置。

- 桌面端：Tauri + React + TypeScript（`app/`）
- 发行版 worker 使用 Deno 和 TypeScript（`worker-ts/`）。桌面契约 v13 的新任务与模型准备仅接受 ONNX。Python v12（`worker/`）用于生成跨语言测试基准。
- 服务端：Fastify + SQLite（`server/`），负责账号、激活码月费、LLM 结账与额度

## 目录地图

| 路径 | 职责 | 纳入 git |
| --- | --- | --- |
| `app/` | Tauri + React + TypeScript 桌面客户端 | 是 |
| `worker/` | Python 基线：下载、媒体校验、音频提取、ASR 与工作间工具的参考实现，用于生成跨语言 golden 与开发期测试；发行包不携带 | 是 |
| `worker-ts/` | 发行版 worker。`src/cli.ts` 和 `src/protocol/` 处理命令与协议，`src/pipeline/` 编排任务，`src/sources/` 和 `src/media/` 处理链接与媒体，`src/asr/` 管理 ONNX 模型与识别，`src/web/` 校验网页正文，`src/tasks/` 和 `src/artifacts/` 保存清单与产物，`src/ai/` 实现工作间工具、标题、文字稿整理和模型连接测试。存储迁移通过 `src/storage-validation-main.ts` 校验数据。见 [worker 开发说明](worker-ts/README.md)。 | 是 |
| `worker/worker_core/summary_agent.py`、`dissection_agent.py`、`topic_agent.py`、`draft_agent.py` | 工作间四件工具的 Python 参考实现，提示词与产物格式以它们为 golden；发行包运行的是 `worker-ts/src/ai/` 的对应实现 | 是 |
| `server/` | Fastify 账号/额度/LLM 结账服务 | 是 |
| `site/` | Astro 营销站。版本号唯一来源是 `site/src/consts.ts` 的 `LATEST_VERSION`，构建用 `npm --prefix site run build` | 否 |
| `video/` | Remotion 宣传视频工程（`promo-video`、`remotion-video1`） | 否 |
| `scripts/` | 文档校验、版本检查、安装包构建与开发辅助脚本 | 是 |
| `lib-external/` | 外部下载实现的阅读参考（`EasyDownload`、`videodl`），运行期不得 import | 否 |
| `design-system/` | 营销站设计参考与设计变量种子，`banners/` 为生成的图片素材 | 部分 |
| `build/` | 安装包构建的本地运行期缓存（Deno 与 npm 缓存） | 否 |
| `deploy/` | 服务端部署 runbook + Nginx/systemd 参考配置 | 是 |
| `contracts/` | desktop-worker 契约 JSON | 是 |
| `docs/` | 架构、设计、安全、产品规格、执行计划、发布记录 | 是 |
| `outputs/` | 任务产物（视频/音频/文字稿/总结/脑图/灵感 + task manifest） | 否 |
| `models/` | 本地 ASR 模型缓存 | 否 |

标注为「否」的目录由 `.gitignore` 排除，改动不会出现在 `git status`，也不进入代码审查。`design-system/` 只提交 `README.md`、`apple-DESIGN.md`、`globals.css`，`banners/` 同样被排除。`lib-external/` 内部另有 `AGENTS.md`，那是外部项目自带的文件，不构成本仓库的协作规则。

## 常用命令

- 安装依赖：`npm ci --prefix app`、`npm ci --prefix worker-ts`、`npm ci --prefix server`。Python 参考环境使用 `uv sync --dev`。
- Worker 检查：`uv run ruff check worker`、`uv run pytest worker/tests`
- 前端检查：`npm --prefix app test`、`npm --prefix app run lint`、`npm --prefix app run build`
- 服务端检查：`npm --prefix server test`、`npm --prefix server run build`
- Rust 检查：`cargo test --manifest-path app/src-tauri/Cargo.toml`
- 脚本检查：`node --test scripts/tests/*.test.mjs`、`python -m pytest scripts/tests`
- 文档治理：`uv run python scripts/validate_agents_docs.py --level ERROR`、`uv run python scripts/validate_agents_docs.py --level WARN`
- 打包冒烟：`npm --prefix app run tauri -- build --no-bundle`
- ASR 门禁：`node --experimental-strip-types scripts/asr-verification/run.mjs --cache-dir <模型缓存目录>`，直接跑生产代码 `worker-ts/src/asr`，用固定 fixture、模型哈希与逐平台 golden 判定；改 ASR 代码或模型资产后必须复跑。说明见 `scripts/asr-verification/README.md`。
- TypeScript worker：`npm --prefix worker-ts run typecheck`、`npm --prefix worker-ts test`（不需要模型）。
- worker-ts 发行包运行时由 `node scripts/build-worker-ts.mjs <目标目录> <deno 可执行文件> <缓存目录> [windows-x64|macos-arm64]` 组装。`scripts/build-installer.mjs` 自动调用此入口。Windows 构建机需安装带 x64 可再发行运行库的 Visual Studio C++ Build Tools。构建时从 `VCToolsRedistDir` 或 Visual Studio 默认工具集复制 DLL，用随包 Deno 核验 ONNX 和 VC++ 模块的实际加载路径，并运行来源解析协议测试。

`npm --prefix app test` 使用 Vitest 串行运行 `app/src/` 与 `app/tests/` 中的测试文件。TypeScript worker 和 Python 参考实现的用例分别位于 `worker-ts/tests/` 和 `worker/tests/`。完整验证条件见 `docs/EXECUTION_GATES.md`。

## 核心信念

1. **本地优先**：视频、音频、文字稿、模型缓存与本地历史默认留在用户本机。
2. **处理阶段可见**：界面按来源显示进度。媒体任务显示下载或导入、字幕处理或语音识别及标题生成；网页任务显示提取与保存。工作间工具另行显示生成进度与结果。
3. **安装包轻量**：安装包不得内置 ASR 权重、LLM key、云端 LLM 模型或用户私有配置；核心本地 ASR 模型仅在用户提交已验证任务且所选模型缺失时按需下载到 app-local data，启动时不得自动下载。模型版本、缓存、下载进度、取消、失败降级与离线行为必须在产品与 worker 中显式处理。
4. **代码边界**：worker 运行期不得跨目录 import 本仓库的其他模块，尤其不得 import `server/` 的代码。发行版工作间能力由 `worker-ts/src/ai/` 与 `worker-ts/src/pipeline/` 维护，Python 参考实现位于 `worker/worker_core/`。
5. **安全边界**：只处理公开、自有或已授权视频，不绕过平台登录墙、访问控制、CAPTCHA、版权或隐私限制；account 服务不得接收视频/音频/文字稿/洞察/cookie/模型缓存/本地历史内容；真实 `.env`、SQLite、备份、日志、模型缓存、产物与密钥一律不进 git。

## 约束机制

- 模式：`linter+agents`
- 配置：`ruff.toml`

代码风格：

- Python 用 ruff（`ruff.toml`）。
- TypeScript 由 `npm --prefix app run lint` 检查，内含 `tsc --noEmit` 与 `scripts/check-i18n-literals.mjs`。
- 提交信息用英文 conventional commits（如 `fix(server): ...`）。

## 开发流程

非平凡改动（改变用户可见行为或新增边界）按 `WORKFLOW.md` 推进：先读 `RULES.md` 与相关文档 → 更新 product spec → 更新 ExecPlan → 确认后实现。轻量改动仍需 inspect、最小验证、文档同步，并在最终说明列出验证结果与残余风险。

Git 工作流：提交直接进入 `main`，无 feature-branch 工作流。桌面端发布走 `v*` tag → GitHub Releases，发布完成后有三件事必须做：

- 用 `gh release edit vX.Y.Z --notes-file docs/releases/vX.Y.Z.md` 写入已审阅的发布说明，并回读比对正文。`desktop-release.yml` 为 Windows 构建设置初始正文 `Locus desktop installer.`。
- 在 `TASKS.md` 新增版本台账条目，记录发布时间、tag、发布链接、验收要点与残余风险。
- 确认 `docs/releases/vX.Y.Z.md` 与 release notes、completed ExecPlan 的表述一致。

## 快速入口

动手前先读 `RULES.md` 与 `WORKFLOW.md`，收尾对照 `docs/EXECUTION_GATES.md`。

按改动范围查阅：`docs/ARCHITECTURE.md`、`docs/DESIGN.md`、`docs/SECURITY.md`。

索引：`docs/product-specs/index.md`、`docs/design-docs/index.md`、`docs/references/index.md`、`docs/exec-plans/index.md`、`docs/exec-plans/active/index.md`。

台账：`docs/exec-plans/tech-debt-tracker.md`、`docs/releases/`、`TASKS.md`。
