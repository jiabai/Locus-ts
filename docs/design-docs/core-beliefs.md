# Core Beliefs

## Installer-ready local runtime

安装包提供 Deno、TypeScript worker、ONNX 推理运行库、媒体工具和网页提取组件。用户提交通过验证的媒体任务后，应用检查当前数据位置的 SenseVoice Small ONNX 模型，缺少时显示下载进度并允许取消。模型权重、供应商密钥和用户设置保存在安装资源之外。[安装包构建](../../scripts/build-installer.mjs) · [模型准备](../../app/src-tauri/src/asr_model.rs)

<!-- 由 vibe-coding-launcher 生成。 -->

## 1. Local-first by default

视频、音频、文字稿、网页正文和导出文件默认保存在本机。新建媒体笔记自动生成标题时，worker 向模型供应商发送文字稿样本。用户确认工作间工具或文字稿整理后，worker 向所选供应商发送该功能需要的文本。账号服务处理身份、权益和托管调用授权。[数据传输边界](../ARCHITECTURE.md)

## 2. Worker owns heavy processing

TypeScript worker 承担下载、媒体校验、音频提取、ASR 和 AI 生成。Rust 宿主管理文件访问、进程生命周期和取消，React 界面负责输入、确认、展示进度与结果。

## 3. Runtime independence

工作间的四件工具由 `worker-ts/src/ai/` 和 `worker-ts/src/pipeline/` 实现。Python 参考实现用于开发测试和生成跨语言比较样本。[worker 目录说明](../../worker-ts/README.md)

## 4. Recoverable partial success

标题或工作间生成失败时，保留已经保存的文字稿或网页正文。用户可以从原笔记单独重试相应操作。

## 5. Observable progress

每个长耗时阶段都必须有可见状态、取消入口或可恢复错误；不能让用户面对无反馈等待。
