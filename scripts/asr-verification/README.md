# TypeScript ASR 验证

从仓库根目录运行以下命令。验证程序直接调用 `worker-ts/src/asr/` 的 SenseVoice ONNX 适配器，读取已提交的 WAV、独立参考和本机平台的回归基准。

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
2. 核对独立参考的来源、识别参数、样本 SHA-256、采样点数量及分段范围。语音样本的起止毫秒数必须与 `golden/production-reference.json` 逐段相同。相对独立参考的全文字符错误率（CER）须小于或等于 `golden/policy.json` 中的 `textCerTolerance`，当前为 0.5%。
3. 逐字比对本平台 `golden/<平台>/<样本>.json` 的全文与各段文字。静音样本单独检查错误码 `ASR_EMPTY_TRANSCRIPT`。

| 样本 | 音频来源 | 覆盖行为 |
| --- | --- | --- |
| `speech-12s` | `monologue-pharma.wav` 自第 10 秒起的 12 秒 | 连续语音跨越 10 秒 VAD 分块，输出一段 |
| `dialogue-32s` | `interview-finance.wav` 的前 32 秒 | 四个 VAD 分块，输出四段对话 |
| `silence-3s` | 三秒静音 | 报告空文字稿 |

## 复核或更新基准

现有独立参考由 SenseVoice ONNX 的 Python 实现生成，首次记录于提交 `7d464e8dc4abd74e1e90033f1353642065e1692e`。日常验证直接读取该 JSON。

修改模型、样本或参考识别结果时，用同一份 WAV 在独立的 SenseVoice ONNX 实现中运行固定模型和参数。保存参考实现名称、版本或提交号及其原始输出，试听样本并核对分段和文字。将已复核的输出整理为候选 JSON，字段与现有独立参考一致。

- `source` 记录参考实现及版本。`asr_config` 使用 `language=Chinese`、`textnorm=withitn`、`dither=0`。
- `cases` 以全部样本 ID 为键。每项均记录 WAV 的 `wav_sha256` 与 `sample_count`。语音样本还需记录整数毫秒区间 `segments`、对应的 `segment_texts` 和用空格拼接的 `text`。静音样本记录 `empty: true`。
- 模型文件发生变化时，逐项核对原始模型文件 SHA-256 和下载路径，按 `assets.json` 中的规则更新清单摘要。

用 `--reference` 读取候选文件，让待测 worker 与其比较。逐项检查 JSON 报告中的分段、CER 和平台文字差异。确认参考来源与差异后，将候选文件复制到 `scripts/asr-verification/golden/production-reference.json`，提交时记录原始输出的来源与变更原因。

```sh
node --experimental-strip-types scripts/asr-verification/run.mjs --cache-dir "D:/LOCUS/models/onnx" --reference work/asr-reference.json --json work/asr-comparison.json
```

新增平台或更新平台文字时，先阅读报告，核对该平台输出与独立参考。使用 `--freeze` 运行全部检查，通过后会写入 `golden/<平台>/` 的语音样本文件。再去掉该参数复跑一次。

```sh
node --experimental-strip-types scripts/asr-verification/run.mjs --cache-dir "D:/LOCUS/models/onnx" --freeze
```

仓库已包含 `win32-x64` 的文本基准。macOS Apple Silicon 验收还需在该平台上生成并复核 `darwin-arm64` 基准。

## 重建音频样本

准备可从命令行调用的 FFmpeg 和 ffprobe，以及上表中的两份 16 kHz 单声道 16 位 PCM 源文件。指定一个尚未创建的输出目录。脚本按采样点裁剪语音并生成静音，然后写入三个 WAV 和清单。

```sh
node --experimental-strip-types scripts/asr-verification/tools/make-fixtures.mjs work/asr-spike/corpus/wav work/rebuilt-asr-fixtures
git diff --no-index -- scripts/asr-verification/fixtures/manifest.json work/rebuilt-asr-fixtures/manifest.json
```

使用相同源文件时，两份清单及其中记录的 WAV 哈希应完全一致。增加样本时，在脚本中记录来源与裁剪范围，复核新 WAV、清单及对应的独立参考。

门禁使用 `dither=0` 复现推理结果。日常转写的 `dither=1.0`、其他语料的分段边界和相对独立参考文本的识别质量另行验证。相关测量见[执行计划](../../docs/exec-plans/active/2026-11-13-worker-typescript-rewrite-plan.md)。
