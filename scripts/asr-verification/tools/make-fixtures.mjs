// 从本地语料重建 WAV 和 manifest.json，写入指定的新目录。
// 语料本身不进仓库（体积与授权），fixture 进仓库并由 sha256 固定，
// 因此门禁运行时不需要语料，只需要 fixtures 与模型缓存。
//
// 用法：node tools/make-fixtures.mjs <语料目录> <新建的输出目录>
//   语料目录需含 monologue-pharma.wav 与 interview-finance.wav（16 kHz 单声道 16 位）。
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {readWavMono16, SAMPLE_RATE} from '../../../worker-ts/src/asr/audio.ts';

const [corpusDir, outputDir] = process.argv.slice(2);
if (!corpusDir || !outputDir || process.argv.length !== 4) {
  throw new Error('用法：node tools/make-fixtures.mjs <语料目录> <新建的输出目录>');
}

// 裁剪位置固定为采样点编号，便于逐字节复核原始语料。
const SPECS = [
  {
    id: 'speech-12s',
    source: 'monologue-pharma.wav',
    offsetSamples: 160000,
    sampleCount: 12 * SAMPLE_RATE,
    note: '连续说话、单段但跨越 10 秒 VAD 分块边界，覆盖跨块缓存传递',
  },
  {
    id: 'dialogue-32s',
    source: 'interview-finance.wav',
    offsetSamples: 0,
    sampleCount: 32 * SAMPLE_RATE,
    note: '对话、4 段、4 个 VAD 分块，覆盖多段切分与块边界上的端点闭合',
  },
  {
    id: 'silence-3s',
    source: null,
    offsetSamples: 0,
    sampleCount: 3 * SAMPLE_RATE,
    note: '纯静音：VAD 必须给出零段并抛 ASR_EMPTY_TRANSCRIPT',
  },
];

const manifest = {
  note: 'tools/make-fixtures.mjs 从本地语料按采样点裁剪 WAV。清单中的 SHA-256 用于复核重建结果。',
  sampleRate: SAMPLE_RATE,
  fixtures: [],
};

mkdirSync(outputDir);
for (const spec of SPECS) {
  let inputs = ['-f', 'lavfi', '-i', `anullsrc=r=${SAMPLE_RATE}:cl=mono`];
  if (spec.source !== null) {
    const sourcePath = path.join(corpusDir, spec.source);
    const info = JSON.parse(execFileSync('ffprobe', [
      '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name,channels,sample_rate',
      '-of', 'json', sourcePath,
    ], {encoding: 'utf8'}));
    const stream = info.streams[0];
    if (stream?.codec_name !== 'pcm_s16le' || stream.channels !== 1 || Number(stream.sample_rate) !== SAMPLE_RATE) {
      throw new Error(`${sourcePath} 需要 16 kHz 单声道 16 位 PCM 音频`);
    }
    inputs = ['-i', sourcePath];
  }
  const file = `${spec.id}.wav`;
  const destination = path.join(outputDir, file);
  execFileSync('ffmpeg', [
    '-v', 'error', '-nostdin', '-n', ...inputs, '-map', '0:a:0', '-af',
    `atrim=start_sample=${spec.offsetSamples}:end_sample=${spec.offsetSamples + spec.sampleCount}`,
    '-map_metadata', '-1', '-c:a', 'pcm_s16le', '-fflags', '+bitexact', destination,
  ]);
  const bytes = readFileSync(destination);
  const samples = readWavMono16(file, bytes);
  if (samples.length !== spec.sampleCount) throw new Error(`${spec.id} 音频长度不足`);
  manifest.fixtures.push({
    id: spec.id,
    file,
    source: spec.source,
    offsetSamples: spec.offsetSamples,
    sampleCount: spec.sampleCount,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    note: spec.note,
  });
  console.log(`${file}  ${samples.length} 样本  ${bytes.length} 字节  ${manifest.fixtures.at(-1).sha256}`);
}

writeFileSync(path.join(outputDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
