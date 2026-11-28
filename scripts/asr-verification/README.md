# TypeScript ASR 验证

从仓库根目录运行以下命令。验证程序直接调用 `worker-ts/src/asr/` 的 SenseVoice ONNX 适配器，读取已提交的音频样本、Python 参考结果和本机平台的回归基准。

## 准备依赖和模型

在 `worker-ts/` 安装依赖，然后返回仓库根目录。

```sh
cd worker-ts
npm ci
cd ..
```

默认模型缓存为仓库下的 `models/onnx`。已有桌面缓存时，运行时通过 `--cache-dir` 指向用户数据根下的 `models/onnx`。需要准备默认缓存时，可调用与桌面 worker 共用的模型下载器。

```sh
node --experimental-strip-types worker-ts/scripts/download-model.mjs --cache-dir models/onnx
```

## 运行

```sh
node --experimental-strip-types scripts/asr-verification/run.mjs
node --experimental-strip-types scripts/asr-verification/run.mjs --cache-dir "D:/LOCUS/models/onnx" --only speech-12s --json asr-report.json
```

`--json` 可以指定报告文件，其父目录需要已经存在。使用安装包采用的 Deno 2.9.1 复测时，指定门禁自身的配置。

```sh
deno run --config scripts/asr-verification/deno.json --allow-read --allow-write --allow-ffi scripts/asr-verification/run.mjs --cache-dir "D:/LOCUS/models/onnx"
```

退出码 0 表示全部检查通过。运行时版本、样本哈希或推理结果不符合基准时退出码为 1。缓存目录不存在、模型校验或加载失败、`--only` 未匹配样本时退出码为 2。

## 检查范围

1. 读取已安装的 `onnxruntime-node` 版本，对照 `assets.json`。检查样本 SHA-256，并由转写适配器校验模型的就绪标记和 `worker-ts/src/asr/model-assets.ts` 固定的资产哈希。
2. 对语音样本逐段比对 `golden/production-reference.json` 中的起止毫秒数。相对该 Python 基准的全文字符错误率（CER）须小于或等于 `golden/policy.json` 中的 `textCerTolerance`，当前为 0.5%。
3. 逐字比对本平台 `golden/<平台>/<样本>.json` 的全文与各段文字。静音样本单独检查错误码 `ASR_EMPTY_TRANSCRIPT`。

| 样本 | 音频来源 | 覆盖行为 |
| --- | --- | --- |
| `speech-12s` | `monologue-pharma.wav` 自第 10 秒起的 12 秒 | 连续语音跨越 10 秒 VAD 分块，输出一段 |
| `dialogue-32s` | `interview-finance.wav` 的前 32 秒 | 四个 VAD 分块，输出四段对话 |
| `silence-3s` | 三秒静音 | 报告空文字稿 |

## 复核或更新基准

现有样本与清单在 `fixtures/`。Windows PowerShell 下可用带有 Python 参考 worker 依赖的项目虚拟环境重新生成 `golden/production-reference.json`。

```powershell
$env:PYTHONPATH = (Resolve-Path worker).Path
& ./.venv/Scripts/python.exe scripts/asr-verification/tools/production_reference.py --cache-dir "D:/LOCUS/models/onnx"
```

复核新增平台或修改后的输出时，先正常运行验证程序，核对分段、文本与 CER。确认结果正确后，使用 `--freeze` 写入该平台的语音样本基准，再去掉该参数重新运行。

```sh
node --experimental-strip-types scripts/asr-verification/run.mjs --cache-dir "D:/LOCUS/models/onnx" --freeze
```

仓库已包含 `win32-x64` 的文本基准。macOS Apple Silicon 验收还需在该平台上生成并复核 `darwin-arm64` 基准。新增语料时需要先恢复裁剪工具 `tools/make-fixtures.mjs` 缺少的两个依赖 `src/wav.mjs` 和 `src/model-dir.mjs`。

门禁使用 `dither=0` 复现推理结果。日常转写的 `dither=1.0`、其他语料的分段边界和相对独立参考文本的识别质量另行验证。相关测量见[执行计划](../../docs/exec-plans/active/2026-11-13-worker-typescript-rewrite-plan.md)。
