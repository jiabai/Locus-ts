# 要点总结生成规格

## 用户可见行为

- 「工作间」的「要点总结」仍在用户确认后独立生成 `ai/summary.md` 与 `ai/mindmap.mmd`，前端命令、产物路径、输出语言、结果合并和失败重试方式不变。
- 桌面 worker 的 `generateSummary` 先接收 Mermaid 脑图，再根据任务原文和该脑图接收 Markdown 总结。工具校验两项产物。
- 托管模式每次实际调用前执行一次服务端 checkout，修正无效交付所需的调用同样消费 AI Credit。BYOK 模式使用用户配置的供应商。打开确认页或在发起调用前取消均不扣费。
- 启发灵感与文字稿解剖的 agent 生成契约见 `2026-10-25-intelligent-extraction-agent-runtime.md`；成稿生成和文字稿整理使用各自入口。

## 生成契约

- worker 先校验任务原文的路径、内容与输出语言。媒体任务读取 `transcript/transcript.txt`，网页任务读取 `article/article.txt`。
- 初始请求使用 `buildMindmapPrompt`，只提供 `submit_mindmap` 工具。工具拒收空白内容或缺少 `mindmap` 根行的内容，并允许在调用预算内修正后重新提交。
- 脑图通过校验后，运行器追加 `buildSummaryPrompt`，只提供 `submit_summary` 工具。总结沿用既有 Markdown 规范化规则。
- 两个交付物都有效时才算成功。总结有效交付直接结束 agent，避免额外的收尾 LLM 调用；模型提前给出普通回复时，hook 拒绝完成并提示当前必须交付的产物。
- agent 达到步数上限、LLM 调用失败或任一交付物缺失时返回 `partial_completed`，不写入不完整的新产物。
- worker 使用 `writeSummaryFiles` 准备总结和脑图，把两个文件与任务清单一起提交。配置缺失、登录失效、额度不足分别返回对应的 `AI_*` 错误码。

## 隐私与边界

- worker 向本次配置的 LLM 供应商发送任务原文、生成指令及本轮工具交互，包括已经提交的脑图。该工具只开放脑图和总结交付。
- 视频、音频、来源 URL、任务清单、用户偏好和其他本地文件不进入提示词。
- 服务端只收到既有 checkout 请求，不接收文字稿、脑图、总结或 agent 运行记录。

## 验收

- 直接执行真实工具与 hook 验证交付顺序、产物与语言规范化；真实 LLM 冒烟验证完整 agent 循环和逐调用计费。
- 覆盖无效脑图重试、提前普通回复、agent 错误、缺失交付物、服务端逐调用 checkout 及失败错误码。
- 桌面 worker 通过 `npm --prefix worker-ts run typecheck` 和 `npm --prefix worker-ts test`，覆盖总结重试、产物合并、原子写入与输出语言。
