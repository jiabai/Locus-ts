# 有界的 yt-dlp 下载子进程

## 意图

视频下载可能遇到已经建立却停止传输的连接。桌面 worker 为每次 yt-dlp 调用设置 20 分钟上限，到期终止子进程并报告下载失败。Rust 宿主另行监督整个任务的无进度时限与绝对时限。

## 边界

- `worker-ts/src/media/download.ts` 调用随包 yt-dlp 可执行文件时向 `CommandRunner` 传入 `timeoutMs`。该 20 分钟上限只用于 yt-dlp 调用。
- 超时结果沿现有 `CommandExecutionError` 到 `VIDEO_DOWNLOAD_FAILED` 的路径上报。前端原因码集合、错误文案与三语文案都不新增条目。
- yt-dlp 超时后直接结束本次下载，跳过字幕重试、通用下载重试和三个平台的备用下载路径。
- `worker-ts/src/media/command.ts` 终止该 yt-dlp 子进程；任务取消、宿主超时及其子进程树的清理由 Rust 负责。

## 失败与恢复

- 预算到期时，`runCommand` 返回带 `VIDEO_DOWNLOAD_TIMEOUT` 前缀的非零结果。`downloadVideo` 抛出 `CommandExecutionError`，媒体准备阶段向任务报告 `VIDEO_DOWNLOAD_FAILED`。用户可重新提交任务。

## 验收

- 用真实挂起的子进程验证 `runCommand` 到期终止，并返回带 `VIDEO_DOWNLOAD_TIMEOUT` 前缀的非零结果。
- 检查每次 yt-dlp 调用的固定上限、超时错误分类及后续重试次数。相关用例见 [下载编排测试](../../worker-ts/tests/download-orchestration.test.mjs)和[下载器测试](../../worker-ts/tests/downloader.test.mjs)。
- 公网验收使用允许访问的公开视频、随包 yt-dlp 与 ffprobe。下载成功后用 ffprobe 确认媒体文件有效。
