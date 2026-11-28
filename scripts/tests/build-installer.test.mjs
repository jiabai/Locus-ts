import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  copyDenoFromArchive,
  copyYtdlpAsset,
  defaultDenoArchiveUrl,
  defaultYtdlpAssetUrl,
  parseArgs,
  requireBundledDeno,
  requireBundledYtdlp,
  requiredDenoBinary,
  requiredYtdlpBinary,
  verifyFileSha256,
  ytdlpSha256,
} from "../build-installer.mjs";

const testDir = dirname(fileURLToPath(import.meta.url));
const buildInstallerPath = join(testDir, "..", "build-installer.mjs");
const repoRoot = join(testDir, "..", "..");

async function tempRoot(name) {
  return mkdtemp(join(tmpdir(), `app-${name}-`));
}

async function createFakeDenoArchive(binaryName) {
  const root = await tempRoot("deno-archive");
  const source = join(root, "source");
  const archive = join(root, "deno.tar");
  await mkdir(source, { recursive: true });
  const binary = join(source, binaryName);
  await writeFile(binary, "#!/usr/bin/env sh\nprintf 'deno fake\\n'\n");
  await chmod(binary, 0o755);

  // 相对归档路径同时兼容 Git Bash 的 GNU tar 与系统自带的 bsdtar。
  const result = spawnSync("tar", ["-cf", "deno.tar", "-C", "source", binaryName], {
    cwd: root,
    stdio: "pipe",
    windowsHide: true,
  });
  assert.equal(
    result.status,
    0,
    `create fake deno archive: ${result.stderr.toString()}`,
  );
  return { root, archive };
}

test("maps supported targets to bundled Deno binary names", () => {
  assert.equal(requiredDenoBinary("windows-x64"), "deno.exe");
  assert.equal(requiredDenoBinary("macos-arm64"), "deno");
  assert.throws(() => requiredDenoBinary("macos-x64"), /Unsupported target/);
});

test("builds official Deno release archive URLs per target", () => {
  assert.equal(
    defaultDenoArchiveUrl("windows-x64", "v2.9.1"),
    "https://github.com/denoland/deno/releases/download/v2.9.1/deno-x86_64-pc-windows-msvc.zip",
  );
  assert.equal(
    defaultDenoArchiveUrl("macos-arm64", "v2.9.1"),
    "https://github.com/denoland/deno/releases/download/v2.9.1/deno-aarch64-apple-darwin.zip",
  );
});

test("maps supported targets to the bundled yt-dlp asset and pins its digest", () => {
  assert.equal(requiredYtdlpBinary("windows-x64"), "yt-dlp.exe");
  assert.equal(requiredYtdlpBinary("macos-arm64"), "yt-dlp_macos");
  assert.throws(() => requiredYtdlpBinary("macos-x64"), /Unsupported target/);
  assert.equal(ytdlpSha256("windows-x64"), "622ed48023cac1daa52a3bf3a6ac38f03514de214b5f0fa069389fd0f6d17e5c");
  assert.equal(ytdlpSha256("macos-arm64"), "57654854886d0398a798895aadf5173e2749fbb5e249b9f3728022ab376e11fb");
  assert.throws(() => ytdlpSha256("macos-x64"), /Unsupported target/);
});

test("builds official yt-dlp release asset URLs per target", () => {
  assert.equal(
    defaultYtdlpAssetUrl("windows-x64"),
    "https://github.com/yt-dlp/yt-dlp/releases/download/2026.11.23/yt-dlp.exe",
  );
  assert.equal(
    defaultYtdlpAssetUrl("macos-arm64"),
    "https://github.com/yt-dlp/yt-dlp/releases/download/2026.11.23/yt-dlp_macos",
  );
});

test("verifies a file digest before a bundled asset is accepted", async () => {
  const root = await tempRoot("ytdlp-digest");
  try {
    const file = join(root, "yt-dlp.exe");
    await writeFile(file, "not the official binary");
    const expected = createHash("sha256").update("not the official binary").digest("hex");

    assert.doesNotThrow(() => verifyFileSha256(file, expected, "fixture"));
    assert.throws(
      () => verifyFileSha256(file, "0".repeat(64), "fixture"),
      /fixture SHA-256 mismatch/,
    );
    assert.throws(() => requireBundledYtdlp(root, "windows-x64"), /yt-dlp \(windows-x64\) SHA-256 mismatch/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("copyYtdlpAsset rejects a local source whose digest does not match", async () => {
  const root = await tempRoot("ytdlp-copy");
  try {
    const source = join(root, "source", "yt-dlp.exe");
    const destination = join(root, "bin");
    const buildRoot = join(root, "build");
    await mkdir(dirname(source), { recursive: true });
    await mkdir(destination, { recursive: true });
    await writeFile(source, "fake yt-dlp");

    await assert.rejects(
      copyYtdlpAsset({ target: "windows-x64", ytdlpUrl: source }, destination, buildRoot),
      /yt-dlp \(windows-x64\) SHA-256 mismatch/,
    );
    assert.equal(existsSync(join(destination, "yt-dlp.exe")), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("parseArgs accepts Deno archive and version overrides", () => {
  const options = parseArgs([
    "--target",
    "macos-arm64",
    "--deno-archive-url",
    "file:///tmp/deno.zip",
    "--deno-version",
    "v2.9.1",
  ]);

  assert.equal(options.target, "macos-arm64");
  assert.equal(options.denoArchiveUrl, "file:///tmp/deno.zip");
  assert.equal(options.denoVersion, "v2.9.1");
});

test("parseArgs accepts a yt-dlp asset URL override", () => {
  const options = parseArgs(["--target", "windows-x64", "--ytdlp-url", "file:///tmp/yt-dlp.exe"]);

  assert.equal(options.ytdlpUrl, "file:///tmp/yt-dlp.exe");
  assert.equal(parseArgs(["--target", "windows-x64"]).ytdlpUrl, "");
});

test("installer downloads and verifies yt-dlp before assembling the TypeScript worker", () => {
  const buildScript = readFileSync(buildInstallerPath, "utf8");

  assert.match(buildScript, /await copyYtdlpAsset\(options, binRoot, buildRoot\)/);
  assert.match(buildScript, /requireBundledYtdlp\(binRoot, options\.target\)/);
  assert.ok(
    buildScript.indexOf("await copyYtdlpAsset(options, binRoot, buildRoot)") <
      buildScript.indexOf("const workerTsDependencies"),
  );
});

test("installer requires the TypeScript worker runtime and packages no Python", () => {
  const buildScript = readFileSync(buildInstallerPath, "utf8");
  const tauriConfig = readFileSync(join(repoRoot, "app", "src-tauri", "tauri.conf.json"), "utf8");

  assert.match(buildScript, /worker-ts\/node_modules is missing/);
  assert.match(buildScript, /prepareWorkerTsRuntime\(/);
  assert.doesNotMatch(buildScript, /pip install|ensurepip|Python runtime smoke test/);
  assert.doesNotMatch(buildScript, /"worker", "worker_core"/);
  assert.match(tauriConfig, /"resources\/worker-ts\/\*\*\/\*"/);
  assert.doesNotMatch(tauriConfig, /resources\/python|\/worker\/\*\*|pyproject\.toml|\.env\.template/);
});

test("installer assembles worker-ts after the yt-dlp asset and before the Tauri build", () => {
  const buildScript = readFileSync(buildInstallerPath, "utf8");

  const ytdlp = buildScript.indexOf("await copyYtdlpAsset(options, binRoot, buildRoot)");
  const worker = buildScript.indexOf("const workerTsDependencies");
  const tauri = buildScript.indexOf('run(commandName("npm")');
  assert.ok(ytdlp > 0 && worker > ytdlp);
  assert.ok(tauri > worker);
});

test("requireBundledDeno fails clearly when skip-download resources lack Deno", async () => {
  const root = await tempRoot("deno-required");
  try {
    await mkdir(root, { recursive: true });

    assert.throws(
      () => requireBundledDeno(root, "macos-arm64"),
      /Could not find bundled Deno runtime/,
    );

    await writeFile(join(root, "deno"), "");
    assert.doesNotThrow(() => requireBundledDeno(root, "macos-arm64"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("copyDenoFromArchive extracts Deno into resources bin", async () => {
  const { root, archive } = await createFakeDenoArchive("deno");
  const destination = join(root, "resources-bin");

  try {
    await copyDenoFromArchive(archive, destination, "macos-arm64");

    const copied = join(destination, "deno");
    assert.equal(existsSync(copied), true);
    assert.deepEqual(
      readFileSync(copied),
      readFileSync(join(root, "source", "deno")),
    );
    if (process.platform !== "win32") {
      const mode = (await stat(copied)).mode;
      assert.notEqual(mode & 0o111, 0);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
