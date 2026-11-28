# Locus 架构

## 概述

Locus 将视频链接、本地音视频和网页保存为本地笔记。React 界面提交任务，Tauri 的 Rust 宿主管理文件访问和进程生命周期，随包 Deno 运行 TypeScript worker，完成媒体处理、语音识别（ASR）、产物保存和 AI 生成。

视频、音频、文字稿、网页正文、模型缓存和笔记历史默认保存在用户设备上。生成媒体笔记标题时，worker 会向模型供应商发送文字稿样本，上限为 12,000 个字符。短稿发送全文，长稿从开头、中间和结尾取样。用户确认工作间工具或文字稿整理后，worker 直接向供应商发送该功能需要的文本。Locus 账号服务负责身份、权益、额度和托管调用配置。[标题取样实现](../worker-ts/src/ai/note-title.ts)

```mermaid
flowchart LR
    subgraph Device["用户设备"]
        UI["React 界面"]
        Host["Tauri / Rust 宿主"]
        Web["系统 WebView 辅助进程"]
        Worker["Deno / TypeScript worker"]
        Media["yt-dlp、ffprobe、ffmpeg"]
        ASR["SenseVoice ONNX"]
        Data[("本地任务、产物与模型")]
        UI <-->|"Tauri 命令与事件"| Host
        Host <-->|"网页提取"| Web
        Host <-->|"请求、进度与结果"| Worker
        Worker --> Media
        Worker --> ASR
        Worker <-->|"读写任务"| Data
        ASR -->|"读取模型"| Data
        Host <-->|"历史、编辑与数据迁移"| Data
    end
    Host -->|"登录与权益"| Account["Locus 账号服务"]
    Worker -->|"托管调用授权"| Account
    Worker -->|"生成所需文本"| Supplier["LLM 供应商"]
    Worker -->|"成稿检索"| Search["AnySearch MCP"]
```

## 代码地图与关键文件

| 模块 | 职责 | 代码入口 |
| --- | --- | --- |
| 桌面界面 | 组合首页、笔记和工作间，接收用户确认，展示处理进度、取消和恢复状态。 | [应用入口](../app/src/App.tsx) · [任务控制器](../app/src/features/workflow/useTaskProcessingController.ts) |
| Rust 宿主 | 校验 IPC 请求、授权文件访问、启动指定作业、监督子进程并核验结果。 | [媒体处理命令](../app/src-tauri/src/video_processing.rs) · [任务与模型作业](../app/src-tauri/src/worker_runtime/facade.rs) · [进程运行器](../app/src-tauri/src/worker_runtime/runner.rs) |
| 网页提取 | 宿主协调独立的原生辅助进程，在系统 WebView 中提取正文。 | [网页操作](../app/src-tauri/src/web_page.rs) · [原生宿主](../app/native-webview-host/) · [提取脚本](../app/src/articleExtraction/) |
| TypeScript worker | 解析请求，按任务类型调用来源识别、媒体处理、ASR、工作间工具和产物存储。 | [命令入口](../worker-ts/src/cli.ts) · [作业入口](../worker-ts/src/worker-service.ts) · [任务流程](../worker-ts/src/pipeline/) |
| 本地任务库 | worker 写入任务清单和产物。Rust 为历史读取、编辑、导出和删除提供经过校验的访问入口。 | [任务目录布局](../worker-ts/src/tasks/paths.ts) · [产物事务](../worker-ts/src/artifacts/task-transaction.ts) · [Rust 任务访问](../app/src-tauri/src/task_manifest.rs) |
| 账号服务 | Fastify 处理邮箱登录、激活、权益和调用授权，通过 Prisma 访问私有 SQLite 数据库。 | [服务入口](../server/src/server.ts) · [HTTP 路由](../server/src/routes/) · [数据模型](../server/prisma/schema.prisma) |
| 开发与发行 | Python worker 是开发期参考实现，用于生成跨语言测试基准。构建脚本为 Windows x64 和 macOS Apple Silicon 组装 Deno、TypeScript worker、原生依赖和媒体工具。 | [Python 参考实现](../worker/worker_core/) · [worker 组装](../scripts/build-worker-ts.mjs) · [安装包构建](../scripts/build-installer.mjs) |

## 从输入到本地笔记

| 用户输入 | 处理路径 | 正式产物 |
| --- | --- | --- |
| 视频链接 | worker 识别 YouTube、哔哩哔哩、抖音和小红书链接，使用随包 yt-dlp 下载。后三个平台另有公开来源下载实现。媒体校验完成后优先采用有效的平台字幕，缺少有效字幕时调用本地 ASR。 | 媒体任务清单（schema 3）、媒体文件、文字稿及可用的时间分段。[链接任务流程](../worker-ts/src/pipeline/url-media.ts) |
| 本地音频或视频 | 原生文件选择器授权本次导入，界面提交选择令牌。worker 将源文件复制到任务缓存，用 ffprobe 验证媒体流，为 ASR 准备音频。 | 媒体任务清单（schema 3）、归一化音频和文字稿。视频任务另有视频文件。[原生文件授权](../app/src-tauri/src/video_processing/local_media.rs) · [本地媒体流程](../worker-ts/src/pipeline/local-media.ts) |
| 网页链接 | Rust 登记与窗口绑定的操作。独立的 WebView2（Windows）或 WKWebView（macOS）加载页面并提取标题、正文和 Markdown。Rust 核验操作身份、来源和内容，再交给 worker 保存。 | 网页任务清单（schema 4，`source_kind=web_page`）、`article/article.txt` 和 `article/article.md`。[网页保存协议](../contracts/web-page-save-request-v2.json) · [网页保存流程](../worker-ts/src/pipeline/web-page-save.ts) |

视频平台的原始分享链接只用于本次解析和下载。清单保存经过验证的平台身份和规范链接。网页脚本与桌面 IPC 隔离，由 Rust 决定任务目录并管理辅助进程的取消、清理和中断恢复。[平台来源契约](../contracts/platform-url-support-contract.json) · [系统 WebView 的隔离与恢复](design-docs/2026-11-02-system-webview-extraction.md)

### 本地语音识别

1. 用户提交通过验证的媒体任务后，桌面端检查当前数据根的 `models/onnx/`。缺少就绪模型时按需准备资源，显示进度并支持取消。worker 按固定 SHA-256 校验资源，完整后才发布就绪缓存。启动应用和保存网页均无需下载模型。[桌面模型准备](../app/src-tauri/src/asr_model.rs) · [模型资源清单](../worker-ts/src/asr/model-assets.ts) · [缓存准备](../worker-ts/src/asr/model-download.ts)
2. 识别输入是 16 kHz、单声道、16 位 PCM WAV。任务流程通过 `Transcriber` 调用唯一支持的模型 `iic/SenseVoiceSmall-onnx`。适配器通过 `onnxruntime-node` 在本机运行 FSMN VAD 找出语音区间，再用 SenseVoice 逐段识别并通过 CTC 解码生成文本。[音频归一化](../worker-ts/src/media/audio.ts) · [转写接口](../worker-ts/src/asr/types.ts) · [模型适配器](../worker-ts/src/asr/sensevoice.ts)
3. 成功后保存 `transcript/transcript.txt`、`transcript/transcript.md` 及可用的 `transcript/segments.json`。模型不可用、识别失败或没有有效语音时，worker 返回对应错误码。安装包提供推理运行库，模型权重保存在用户数据根。[文字稿写入](../worker-ts/src/artifacts/transcript-artifacts.ts) · [ASR 验证方法](../scripts/asr-verification/README.md)

## 工作间与云端调用

工作间处理已经保存的任务。界面传递任务 ID、生成目标及该目标允许的选项，Rust 校验请求，worker 从任务库读取所需材料。文字稿和网页正文都保留原始 UTF-8 字节及 SHA-256，使解剖报告中的引文可以定位到生成时的原文。提示词、工具调用和交付结果校验由 worker 自己的 AI 模块负责。[生成入口](../worker-ts/src/pipeline/insight-retry.ts) · [来源文本读取](../worker-ts/src/tasks/source-text.ts) · [AI 模块](../worker-ts/src/ai/)

| 用户操作 | worker 目标 | 输入与产物 |
| --- | --- | --- |
| 要点总结 | `summary` | 根据正式来源生成 Mermaid 脑图 `ai/mindmap.mmd` 和摘要 `ai/summary.md`。 |
| 文字稿解剖 | `dissection` | 按来源分段分析，保存带原文引用的 `ai/dissection.json` 和可阅读的 `ai/dissection.md`。 |
| 启发灵感 | `insights` | 结合正式来源与本次确认的偏好，保存 `ai/insights.json`、`ai/insights.md` 和偏好快照。 |
| 生成文字稿 | `draft` | 从选中的一条灵感、目标平台、偏好及可用摘要生成 `ai/draft.md`。成稿工具通过 AnySearch MCP 检索资料，完整文字稿和媒体文件留在本机。 |

媒体笔记另有两个生成目标。新建媒体笔记保存文字稿后，界面自动发起独立的 `title` 请求，worker 将标题状态写入清单。打开历史笔记或复用已有任务时沿用已有标题。工具栏的 `transcript` 从原稿生成独立的 `transcript/polished.txt`，以原稿哈希判断整理稿是否仍有效。网页笔记使用网页标题，支持上表四个目标。AI 生成失败时，已保存的来源仍可阅读，也可以单独重试该操作。[标题生成](../worker-ts/src/ai/note-title.ts) · [文字稿整理](../worker-ts/src/pipeline/transcript-polish-step.ts)

**托管模型。** Rust 为生成任务提供账号会话与调用授权（checkout）地址。worker 用请求标识向账号服务申请额度和供应商配置，随后直连供应商。要点总结、文字稿解剖和启发灵感按实际模型调用分别申请额度。标题最多调用一次模型。一次成稿或整理任务中的多轮调用共用一次授权。[worker 调用配置](../worker-ts/src/ai/config.ts) · [服务端授权](../server/src/routes/desktopLlm.ts)

**自带密钥（BYOK）。** 供应商密钥由系统凭据库保管，Rust 按选中的配置提供给对应的 worker 调用。模型请求直达用户配置的端点，不消耗 Locus AI 额度。桌面端手动生成入口仍会检查账号返回的 AI 资格，条件包括有效权益、剩余托管额度和服务端模型配置。成稿检索还需通过账号会话取得 AnySearch 配置。媒体转写和网页保存均不使用模型供应商凭据。[桌面任务控制器](../app/src/features/workflow/useTaskProcessingController.ts) · [账号资格计算](../server/src/routes/desktopAccount.ts) · [凭据管理](../app/src-tauri/src/llm_providers.rs) · [成稿与检索](../worker-ts/src/pipeline/draft-step.ts)

## 进程与协议边界

- React 通过 Tauri 命令提交请求，并校验原生层返回的数据。来源解析、媒体处理、网页保存和工作间任务由 `TaskWorkerFacade` 调度。ASR 模型准备使用独立作业，存储校验与 BYOK 连接测试各有专用入口。[前端协议](../app/src/desktopWorkerProtocol.ts) · [宿主作业接口](../app/src-tauri/src/worker_runtime/facade.rs) · [存储校验入口](../worker-ts/src/storage-validation-main.ts)
- Rust 从安装资源目录解析 Deno 和 worker 入口，构造命令及环境。任务请求通过有大小上限的标准输入传递，worker 向标准输出写入单行 JSON 结果，向标准错误发送带前缀的进度事件。Rust 按作业类型验证消息，再将有效进度转给界面。桌面契约当前为 v13，各命令的请求版本和磁盘清单版本分别维护。[启动配置](../app/src-tauri/src/runtime.rs) · [桌面与 worker 契约](../contracts/desktop-worker-contract.json)
- Rust 对受监督作业设置绝对时限，媒体处理、AI 生成和模型下载另有进度空闲时限。取消绑定具体作业实例，超时或取消时由宿主终止并回收对应进程树。宿主按作业类型校验返回结果。读取历史、播放媒体和导出产物时，Rust 根据磁盘任务清单核验访问目标。[时限与进度判定](../app/src-tauri/src/worker_runtime/runner/watchdog.rs) · [任务访问边界](design-docs/2026-07-18-task-access-facade.md)

## 本地存储与恢复

| 位置 | 保存内容 | 管理边界 |
| --- | --- | --- |
| 安装资源目录 | Deno、`worker-ts/`、ONNX 原生库、yt-dlp、ffmpeg、ffprobe 及网页提取组件 | 构建时组装。Windows x64 随包提供 ONNX 所需的 VC++ 运行库，并验证实际加载路径。 |
| 系统应用配置目录 | 账号会话、本机配置、偏好、日志、`data-storage.json` 及其进程锁 | 位置固定。存储控制记录决定当前数据位置和恢复阶段。BYOK 密钥由系统凭据库单独保管。 |
| 用户数据根 | `outputs/tasks/<task_id>/`、`cache/`、`models/`、`runtime/` 和 `collections.json` | 每次本地操作使用同一份位置快照。正式产物与可清理缓存分开保存。 |

**任务读写。** `task.json` 记录任务身份、来源、处理状态和相对产物路径。历史列表读取清单，详情按需打开已验证的产物。手动标题和置顶状态归属于任务，合集通过任务 ID 记录成员。永久删除经过确认后写入删除意图，随后清理对应任务、缓存和合集成员。中断后按已记录的目录身份继续。[清单生成](../worker-ts/src/tasks/manifest.ts) · [历史读取](../app/src-tauri/src/history.rs) · [删除与恢复](../app/src-tauri/src/history_deletion.rs)

**一致性。** 单文件写入在同目录暂存后原子替换。需要同时发布的多份产物按契约写入事务日志。恢复时撤销仍处于 `prepared` 的事务，对 `committed` 事务保留结果并清理临时材料。Rust 与 worker 识别同一套日志、目标路径和恢复规则，拒绝越出任务目录或经由链接替换的目标。[产物事务契约](../contracts/task-artifact-transaction-v1.json)

**数据位置。** Rust 为每次数据操作持有访问许可。迁移前等待正在使用任务库的操作结束，核验源和目标的物理身份、文件清单及内容哈希。复制到空目标时保留源文件，合并到已有目录时同名文件以目标为准。提交新位置后受控重启，再核验任务库和 ONNX 缓存。旧副本清理以本次操作的记录为依据。[存储管理入口](../app/src-tauri/src/data_storage.rs) · [数据位置与恢复规范](product-specs/2026-11-01-data-storage-location.md)

## 账号、隐私与分发

- **账号与额度。** 邮箱验证码用于登录，桌面端以短期票据换取会话。自助邮件激活码和管理员签发的激活码共用兑换流程。服务端分别判断本地处理资格与托管 AI 生成资格。生产服务通过 Prisma 访问启用 WAL 的 SQLite，认证凭据消费、激活兑换和额度扣减在数据库事务中执行，调用请求标识约束重复扣费。[桌面账号路由](../server/src/routes/desktopAccount.ts) · [认证与额度设计](design-docs/2026-07-22-server-auth-quota-operations-hardening.md) · [部署手册](../deploy/server-deployment.md)
- **数据传输。** 平台访问限于公开、自有或已授权来源。账号服务处理账号、授权和计费元数据，视频、音频、文字稿、生成内容、平台 Cookie、模型缓存和本地历史均不发送给该服务。诊断导出由用户在本机保存，内容限于经过脱敏的诊断记录。[安全边界](SECURITY.md) · [诊断导出](design-docs/2026-08-09-desktop-diagnostic-export.md)
- **分发与验证。** 发布工作流从版本标签构建安装包，通过 GitHub Releases 分发。桌面应用、Deno 和 worker 随安装包一起交付。平台验收结果和待办记录在执行计划中。[发布工作流](../.github/workflows/desktop-release.yml) · [worker 规格](product-specs/2026-11-13-worker-typescript-rewrite.md) · [执行计划](exec-plans/active/2026-11-13-worker-typescript-rewrite-plan.md) · [验收规则](EXECUTION_GATES.md)

桌面交互、模块设计决策和用户可见行为分别见对应文档。[交互设计](DESIGN.md) · [设计文档索引](design-docs/index.md) · [产品规格索引](product-specs/index.md)
