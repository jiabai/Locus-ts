# Python 参考实现退役

This ExecPlan is a living document. The sections Progress, Surprises & Discoveries, Decision Log, and Outcomes & Retrospective must be kept up to date as work proceeds.

## Purpose / Big Picture

保留现有桌面行为与独立测试基准。先在隔离副本验证开发、测试与打包流程，再从工作树移除旧 Python 实现。

## Context and Orientation

规格见 [worker 重写规格](../../product-specs/2026-11-13-worker-typescript-rewrite.md)。涉及目录为脚本与契约测试、ASR 基准、桌面测试和 GitHub Actions。

## Plan of Work

1. 让契约检查使用发行版实现、共享 JSON 契约和已冻结的期望值。
2. 迁移文档校验、ASR 参考结果维护与 Rust 互操作测试，并调整自动化工作流。
3. 核对安装包版本检查，更新开发入口并在隔离副本运行验收。

## Progress

- [x] 2026-11-29 已定位 CI、辅助工具、前端依赖检查、Rust 进程树与网页互操作用例对旧源码的读取。
- [x] 文档校验、CI 和 yt-dlp 版本检查已使用 Node.js 与发行包的版本来源。脚本 CI 在 Windows、macOS 的检出规则都排除旧 worker、Python 源文件与根目录的 Python 配置。
- [x] TypeScript 功能测试读取 23 份固定 JSON。Rust 与实际 worker 验证网页任务结果与双向事务恢复，子进程测试使用 Node 创建真实进程树。
- [x] Windows 上分别使用 Node 24.5.0 与随包 Deno 2.9.1 执行三个真实 ASR 样本。两份语音分别生成 1 段和 4 段，字符错误率均为 0%，静音返回 `ASR_EMPTY_TRANSCRIPT`。重新裁剪的三个 WAV 与原文件哈希相同。
- [x] 删除旧 `worker/` 中的 150 个 Python 文件和重复的成稿技能副本、`scripts/` 中的 18 个 Python 文件，以及根目录的四个 Python 工具文件。脚本 CI 改用完整检出目录。

## Surprises & Discoveries

桌面端的默认 Rust 测试也使用 Python 辅助进程验证继承管道的子进程回收。两个网页互操作测试通过旧 worker 产生事务与终态。这些用例需要真实的进程行为。

## Decision Log

保留已提交的契约、固定样本和独立 ASR 参考。历史实现与已提交的生成器可从 `33eca211d8eaffb234edf5da2cf46f7776b4435c` 查阅。更新期望值时，按 [worker 样本维护说明](../../../worker-ts/README.md) 或 [ASR 参考复核步骤](../../../scripts/asr-verification/README.md) 保留依据。

## Validation and Acceptance

隔离副本排除整个 `worker/`、仓库的 168 个 `.py` 文件及根目录的 `.python-version`、`pyproject.toml`、`ruff.toml`、`uv.lock`。旧 worker 中的成稿技能文件与 `worker-ts/skills/viral-writer/SKILL.md` 的 SHA-256 相同。

- `node --test scripts/tests/*.test.mjs` 通过 121 项，包含使用随包 Deno 启动 worker 的检查。`npm --prefix worker-ts test` 通过 414 项，类型检查通过。
- `npm --prefix app test` 通过 1543 项，沿用套件中的 1 项跳过。前端 lint 和 build 通过。
- 使用缓存的 Deno、固定 SHA-256 的 yt-dlp 和 FFmpeg 运行 `node scripts/build-installer.mjs --target windows-x64 --skip-downloads --skip-tauri-build`，成功组装 Windows 发行资源并启动随包 Deno。
- `cargo test --manifest-path app/src-tauri/Cargo.toml -- --test-threads=3` 通过 567 项，26 项按套件设置忽略。运行的用例涵盖进程树回收、TypeScript 与 Rust 双向恢复以及网页保存和四次重算的终态核验。
- Tauri 的 `build --no-bundle` 生成 Windows x64 release 可执行文件，`build --bundles nsis` 生成 `Locus_0.6.1_x64-setup.exe`。NSIS 文件清单包含 Deno、TypeScript worker、ONNX、FFmpeg、ffprobe 和固定版本的独立 yt-dlp。
- 服务端通过 375 项测试，套件跳过 1 项。TypeScript 构建、SQLite 迁移、完整性检查与恢复验证均通过。
- 在独立 ASR 副本使用候选参考执行 `--freeze` 并再次验证，三个样本通过，原独立参考哈希保持一致。

实际删除后，在主工作树复跑 worker 类型检查、414 项 worker 测试、121 项脚本与契约测试和三个真实 ASR 样本，全部通过。8 项 Rust 网页用例通过，其中一项将真实 worker 的失败结果写为历史详情。用 `APP_WEB_HISTORY_DETAIL` 将该文件交给前端，8 项网页协议测试全部通过。文档校验为 0 错误、0 警告。

## Outcomes & Retrospective

工作树中的发行实现位于 `worker-ts/`，23 份固定 JSON 样本与独立 ASR 参考继续用于回归测试。macOS Apple Silicon 的实际运行与逐平台 ASR 参考继续由 [worker 发布验收](../active/2026-11-13-worker-typescript-rewrite-plan.md) 跟踪。
