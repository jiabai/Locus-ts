# 自定义 LLM 配置（BYOK）架构设计

2026-11-10 确认的设计由 Rust 管理凭据，桌面 worker 调用用户选择的 OpenAI 兼容供应商。桌面默认使用 Locus 托管服务。[产品规格](../product-specs/2026-11-10-llm-byok-custom-providers.md) · [实施与验收记录](../exec-plans/completed/2026-11-10-v0.6.1-llm-byok-plan.md)

## 设置和凭据

用户在「设置 → 模型」添加、编辑、删除或启用供应商。预设提供接口地址和候选模型，也可以手动输入。保存新密钥时由密码输入框通过 Tauri IPC 交给 Rust。编辑已有配置时，界面通过 `has_key` 判断是否有已保存的密钥，仅显示占位提示。[模型设置窗口](../../app/src/features/settings/LlmProviderSheet.tsx) · [前端 IPC 客户端](../../app/src/settingsClient.ts)

`llm_providers.json` 保存在固定的应用数据目录，包含 `schema_version`、`source`、`active_id`、`providers`。每条配置保存 `id`、`label`、`provider`、`base_url`、`model`、`timeout_seconds`。Rust 使用系统凭据管理器单独保存密钥，服务名为 `pro.8xf.app.llm`，账户标识为配置 ID。托管密钥由服务端管理员维护。[本机配置和凭据存储](../../app/src-tauri/src/llm_providers.rs)

Tauri 顶层命令参数使用 camelCase，例如保存和测试连接传入 `apiKey`。嵌套的 `provider` 和 `config` 对象使用 serde 定义的 snake_case，包括 `base_url` 和 `timeout_seconds`。[IPC 参数测试](../../app/src/settingsClient.test.ts)

## 测试连接

Rust 通过随包 Deno 启动 TypeScript worker 的 `--probe-llm-stdin` 模式，将 `base_url`、`api_key`、`model`、`provider` 写入子进程标准输入。探针向所选供应商发送一次真实 chat 请求，输出上限为 1 token，超时为 15 秒。供应商可按实际请求计费。标准输出仅返回 `ok`、`error_code`、`latency_ms`。前端通过固定错误码展示失败原因。[探针实现](../../worker-ts/src/ai/llm-probe.ts) · [桌面契约](../../contracts/desktop-worker-contract.json)

## 生成和计费

| 来源 | Rust 提供的配置 | LLM 调用 |
| --- | --- | --- |
| Locus 托管 | 为 AI 任务提供结账地址、会话及请求标识，移除本地供应商环境变量 | worker 向账号服务申请结账，按托管调用尝试扣除 AI Credit，再请求供应商 |
| 我自己的 API | 为 AI 任务设置 `APP_LLM_PROVIDER`、`APP_LLM_BASE_URL`、`APP_LLM_API_KEY`、`APP_LLM_MODEL`、`APP_LLM_TIMEOUT_SECONDS` | worker 使用所选供应商凭据直接发起请求，费用由供应商结算 |

工作间四件工具、笔记标题和文字稿整理通过 `retry_insights` 使用所选来源。草稿检索使用服务端 anysearch。Rust 收到已退出登录用户的 BYOK 草稿请求时返回 `AI_DRAFT_REQUIRES_LOGIN`。密钥只通过子进程运行配置或探针标准输入传递，任务文件和诊断导出不得包含密钥。[命令构造](../../app/src-tauri/src/worker_runtime/command.rs) · [生成入口](../../app/src-tauri/src/video_processing/retry_insights.rs) · [worker 模型配置](../../worker-ts/src/ai/config.ts)

桌面界面目前仍按 `canGenerateAiWithAccount` 判断能否手动生成。工作间生成、重试标题和整理文字稿都会使用账号状态；未登录、权益失效、托管模型未配置或额度耗尽时，即使已选择 BYOK，操作也可能先打开账号面板。产品规格中「使用自己的 API 无需登录」在这些界面入口仍有实现缺口。[工作流程控制器](../../app/src/features/workflow/useTaskProcessingController.ts) · [文字稿整理控制器](../../app/src/features/transcript/useTranscriptPolishController.ts) · [账号判定](../../app/src/accountState.ts)
