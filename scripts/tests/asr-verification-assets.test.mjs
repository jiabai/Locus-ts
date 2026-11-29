import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { MODEL_DOWNLOAD_SOURCES, pinnedAssetHashes } from "../../worker-ts/src/asr/model-assets.ts";
import { validateReference } from "../asr-verification/src/reference.mjs";

// 这些检查不加载模型。真实推理由 scripts/asr-verification/run.mjs 验证。

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const gateRoot = resolve(repositoryRoot, "scripts/asr-verification");
const workerRoot = resolve(repositoryRoot, "worker-ts");

const readJson = async (...segments) =>
  JSON.parse(await readFile(resolve(gateRoot, ...segments), "utf8"));
const readJsonFile = async (filePath) => JSON.parse(await readFile(filePath, "utf8"));

test("production asset pins match the reviewed model file list", async () => {
  const {models} = await readJson("assets.json");
  assert.equal(models.pinnedBy, "worker-ts/src/asr/model-assets.ts");
  const hashes = pinnedAssetHashes();
  const paths = Object.keys(hashes).sort();
  assert.deepEqual(paths, Object.keys(MODEL_DOWNLOAD_SOURCES).sort());
  const inventory = paths.map((file) => file + "=" + hashes[file]).join("\n");
  assert.equal(createHash("sha256").update(inventory).digest("hex"), models.inventorySha256);
});

test("runtime pins agree across worker package, assets and deno config", async () => {
  const workerPackage = await readJsonFile(resolve(workerRoot, "package.json"));
  const gateAssets = await readJson("assets.json");
  const gatePackage = await readJson("package.json");
  const deno = await readJson("deno.json");

  assert.equal(
    workerPackage.dependencies["onnxruntime-node"],
    gateAssets.engine.version,
    "worker-ts 与门禁记录的 onnxruntime-node 版本必须一致",
  );
  assert.equal(workerPackage.dependencies["onnxruntime-node"], "1.29.0",
    "onnxruntime-node 版本偏离 1.29.0 会改变低置信帧的 argmax，须重新生成全部 golden");
  assert.equal(
    gatePackage.dependencies?.["onnxruntime-node"],
    undefined,
    "门禁必须复用 worker-ts 的依赖，不能再装一份原生库",
  );
  assert.equal(deno.nodeModulesDir, "manual",
    "Deno 需要 nodeModulesDir=manual 才能解析随包 node_modules");
  assert.deepEqual(
    gateAssets.deno.permissions,
    ["--allow-read", "--allow-write", "--allow-ffi"],
    "缺 --allow-ffi 时 Deno 无法加载 onnxruntime 原生模块",
  );
});

test("the native runtime stays behind the ASR adapter", async () => {
  // 任务流程只能依赖 `src/asr/index.ts`；原生库与实现细节不得泄漏到其他模块或门禁。
  const collect = async (dir) => {
    const entries = await readdir(dir, {withFileTypes: true, recursive: true});
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
      .map((entry) => resolve(entry.parentPath ?? entry.path, entry.name));
  };
  const sources = await collect(resolve(workerRoot, "src"));

  const nativeUsers = [];
  for (const file of sources) {
    const text = await readFile(file, "utf8");
    if (/from ['"]onnxruntime-node['"]|import\(['"]onnxruntime-node['"]\)/.test(text)) {
      nativeUsers.push(file.slice(repositoryRoot.length + 1).replaceAll("\\", "/"));
    }
  }
  assert.deepEqual(
    nativeUsers,
    ["worker-ts/src/asr/sensevoice.ts"],
    "只有 SenseVoice 适配器可以直接依赖 onnxruntime-node",
  );

  const gateEntry = await readFile(resolve(gateRoot, "run.mjs"), "utf8");
  assert.ok(
    gateEntry.includes("path.join(WORKER_TS, 'src', 'asr', 'index.ts')"),
    "门禁必须导入生产 ASR 代码（src/asr/index.ts），不能自带实现",
  );
  const asrSpecifiers = [...gateEntry.matchAll(/'src',\s*'asr',\s*'([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(
    asrSpecifiers,
    ["index.ts"],
    "门禁只能通过公共入口导入 ASR，不能直接摸实现细节",
  );
});

test("fixtures are hash-pinned and cover the required branches", async () => {
  const manifest = await readJson("fixtures/manifest.json");
  assert.ok(manifest.fixtures.length >= 3, "至少需要连续语音、多段对话、静音三类 fixture");

  for (const fixture of manifest.fixtures) {
    const bytes = await readFile(resolve(gateRoot, "fixtures", fixture.file));
    const digest = createHash("sha256").update(bytes).digest("hex");
    assert.equal(digest, fixture.sha256, `${fixture.file} 的 SHA-256 与 manifest 不一致`);
    assert.equal(bytes.subarray(0, 4).toString("ascii"), "RIFF", `${fixture.file} 不是 RIFF/WAVE`);
    assert.equal(bytes.readUInt32LE(24), 16000, `${fixture.file} 不是 16 kHz`);
    assert.equal(bytes.readUInt16LE(22), 1, `${fixture.file} 不是单声道`);
    assert.equal(bytes.readUInt16LE(34), 16, `${fixture.file} 不是 16 位`);
    assert.equal(Math.floor((bytes.length - 44) / 2), fixture.sampleCount,
      `${fixture.file} 的样本数与 manifest 不一致`);
  }

  assert.ok(manifest.fixtures.some((item) => item.source === null),
    "缺少静音或空输入用例，无语音分支不会被覆盖");
});

test("production reference and golden cover every fixture", async () => {
  const manifest = await readJson("fixtures/manifest.json");
  const reference = await readJson("golden/production-reference.json");
  const policy = await readJson("golden/policy.json");

  assert.equal(policy.dither, 0, "门禁必须用 dither=0，生产 dither=1.0 不可逐位复现");
  assert.equal(policy.textCerTolerance, 0.005, "CER 阈值必须与产品规格的 0.5 个百分点一致");

  validateReference(reference, manifest, policy);

  const platforms = await readdir(resolve(gateRoot, "golden"), {withFileTypes: true});
  const platformDirs = platforms.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  assert.ok(platformDirs.length > 0, "至少需要一个平台的 golden");

  for (const platform of platformDirs) {
    for (const fixture of manifest.fixtures) {
      if (reference.cases[fixture.id].empty === true) continue;
      const golden = await readJson("golden", platform, `${fixture.id}.json`);
      assert.equal(golden.wav_sha256, fixture.sha256, `${platform}/${fixture.id} 绑定了另一份音频`);
      assert.equal(golden.dither, 0, `${platform}/${fixture.id} 必须记录 dither=0`);
      assert.ok(golden.text.length > 0, `${platform}/${fixture.id} 的文本为空`);
      assert.equal(golden.segments.length, golden.segment_texts.length,
        `${platform}/${fixture.id} 的分段数与文本数不一致`);
      assert.deepEqual(golden.segments, reference.cases[fixture.id].segments,
        `${platform}/${fixture.id} 的分段必须与生产基线一致；不一致说明门禁会把已知偏差当成通过`);
      assert.equal(golden.segment_texts.join(" "), golden.text,
        `${platform}/${fixture.id} 的全文必须等于逐段文本以空格拼接`);
    }
  }
});

test("an independent reference must describe the complete original audio", async () => {
  const manifest = await readJson("fixtures/manifest.json");
  const reference = await readJson("golden/production-reference.json");
  const policy = await readJson("golden/policy.json");
  const speech = reference.cases["speech-12s"];
  const dialogue = reference.cases["dialogue-32s"];
  const checkSpeech = (changes) => validateReference({
    ...reference, cases: {...reference.cases, "speech-12s": {...speech, ...changes}},
  }, manifest, policy);

  assert.throws(() => validateReference({...reference, cases: {}}, manifest, policy), /全部样本/);
  assert.throws(() => checkSpeech({wav_sha256: dialogue.wav_sha256}), /不同的 WAV/);
  assert.throws(() => checkSpeech({segments: [[0, 12001]]}), /分段重叠或越界/);
  assert.throws(() => checkSpeech({text: "", segment_texts: [""]}), /空白分段/);
});
