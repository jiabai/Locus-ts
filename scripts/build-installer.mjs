#!/usr/bin/env node

import { createWriteStream, existsSync, readFileSync } from "node:fs";
import { chmod, copyFile, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { buildSystemWebViewHost } from "./build-system-webview-host.mjs";
import {
  WORKER_TS_RESOURCE_DIR,
  prepareWorkerTsRuntime,
} from "./build-worker-ts.mjs";

const validTargets = new Set(["windows-x64", "macos-arm64"]);
const defaultDenoVersion = "v2.9.1";
export const defaultYtdlpVersion = "2026.11.23";
const ytdlpSha256ByTarget = {
  "windows-x64": "622ed48023cac1daa52a3bf3a6ac38f03514de214b5f0fa069389fd0f6d17e5c",
  "macos-arm64": "57654854886d0398a798895aadf5173e2749fbb5e249b9f3728022ab376e11fb",
};

export function assertSupportedTarget(target) {
  if (!validTargets.has(target)) {
    throw new Error(`Unsupported target: ${target}`);
  }
}
const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "..");
const appRoot = join(repoRoot, "app");
const tauriRoot = join(appRoot, "src-tauri");
const resourcesRoot = join(tauriRoot, "resources");

// 归档一律用 Windows 自带的 bsdtar（System32）：本地 Git Bash 的 GNU tar 会把
// `D:/...` 当成远程主机（"Cannot connect to D: resolve failed"），也不支持
// `-a` 按扩展名打包 zip。CI 与本机都直接给绝对路径，绕开 PATH 差异。
const tarCommand =
  process.platform === "win32"
    ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
    : "tar";

export function parseArgs(argv) {
  const options = {
    target: "windows-x64",
    ffmpegArchiveUrl: process.env.APP_FFMPEG_ARCHIVE_URL ?? "",
    ffprobeArchiveUrl: process.env.APP_FFPROBE_ARCHIVE_URL ?? "",
    denoArchiveUrl: process.env.APP_DENO_ARCHIVE_URL ?? "",
    denoVersion: process.env.APP_DENO_VERSION ?? defaultDenoVersion,
    ytdlpUrl: process.env.APP_YTDLP_URL ?? "",
    skipDownloads: false,
    skipTauriBuild: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const rawArg = argv[index];
    const [flag, inlineValue] = rawArg.includes("=") ? rawArg.split(/=(.*)/s, 2) : [rawArg, undefined];
    const normalized = flag.toLowerCase();
    const readValue = () => {
      if (inlineValue !== undefined) {
        return inlineValue;
      }
      index += 1;
      if (index >= argv.length) {
        throw new Error(`Missing value for ${flag}`);
      }
      return argv[index];
    };

    switch (normalized) {
      case "--target":
      case "-target":
        options.target = readValue();
        break;
      case "--ffmpeg-archive-url":
      case "-ffmpegarchiveurl":
        options.ffmpegArchiveUrl = readValue();
        break;
      case "--ffprobe-archive-url":
      case "-ffprobearchiveurl":
        options.ffprobeArchiveUrl = readValue();
        break;
      case "--deno-archive-url":
      case "-denoarchiveurl":
        options.denoArchiveUrl = readValue();
        break;
      case "--deno-version":
      case "-denoversion":
        options.denoVersion = normalizeDenoVersion(readValue());
        break;
      case "--ytdlp-url":
      case "-ytdlpurl":
        options.ytdlpUrl = readValue();
        break;
      case "--skip-downloads":
      case "-skipdownloads":
        options.skipDownloads = true;
        break;
      case "--skip-tauri-build":
      case "-skiptauribuild":
        options.skipTauriBuild = true;
        break;
      default:
        throw new Error(`Unknown argument: ${rawArg}`);
    }
  }

  if (!validTargets.has(options.target)) {
    throw new Error(`Unsupported target: ${options.target}`);
  }
  options.denoVersion = normalizeDenoVersion(options.denoVersion);

  return options;
}

const binRoot = join(resourcesRoot, "bin");

async function resetDirectory(path) {
  await rm(path, { recursive: true, force: true });
  await mkdir(path, { recursive: true });
}

function requireFileOrUrl(value, name) {
  if (!value || value.trim().length === 0) {
    throw new Error(`${name} is required. Pass the parameter or set the matching APP_* environment variable.`);
  }
}

function normalizeDenoVersion(version) {
  const trimmed = version.trim();
  if (!trimmed) {
    throw new Error("DenoVersion is required.");
  }
  return trimmed.startsWith("v") ? trimmed : `v${trimmed}`;
}

function commandName(name) {
  if (process.platform === "win32" && name === "npm") {
    return `${name}.cmd`;
  }
  return name;
}

function run(command, args, description, extraOptions = {}) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    stdio: "inherit",
    env: { ...process.env, ...(extraOptions.env ?? {}) },
    windowsHide: true,
  });

  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${description} failed with exit code ${result.status}.`);
  }
}

async function ensureGitKeep(path) {
  await writeFile(join(path, ".gitkeep"), "\n");
}

async function downloadArchive(url, destination) {
  console.log(`Downloading ${url}`);
  const response = await fetch(url);
  if (!response.ok || !response.body) {
    throw new Error(`Failed to download ${url}: HTTP ${response.status}`);
  }
  await pipeline(Readable.fromWeb(response.body), createWriteStream(destination));
}

function getArchiveLeafName(value, fallbackName) {
  if (existsSync(value)) {
    return basename(value);
  }

  try {
    const leaf = basename(new URL(value).pathname);
    return leaf || fallbackName;
  } catch {
    return fallbackName;
  }
}

async function prepareArchiveInput(value, destinationDirectory, fallbackName) {
  // Isolate each archive in its own directory keyed by the (unique) fallback
  // name. URLs can share a leaf name — for example evermeet's .../ffmpeg/zip and
  // .../ffprobe/zip both end in "zip" — and without isolation the second
  // download would overwrite the first, silently swapping ffmpeg for ffprobe.
  const isolatedDirectory = join(destinationDirectory, basename(fallbackName, ".archive"));
  await mkdir(isolatedDirectory, { recursive: true });
  const archivePath = join(isolatedDirectory, getArchiveLeafName(value, fallbackName));
  if (existsSync(value)) {
    await copyFile(value, archivePath);
  } else {
    await downloadArchive(value, archivePath);
  }
  return archivePath;
}

async function expandArchiveFile(archive, destination) {
  await mkdir(destination, { recursive: true });
  run(tarCommand, ["-xf", archive, "-C", destination], `Extract archive ${archive}`);
}

async function walkFiles(root) {
  const files = [];
  if (!existsSync(root)) {
    return files;
  }

  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const entryPath = join(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkFiles(entryPath)));
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      files.push(entryPath);
    }
  }
  return files;
}

async function findFirstFile(root, names) {
  const wanted = new Set(names);
  for (const file of await walkFiles(root)) {
    if (wanted.has(basename(file))) {
      return file;
    }
  }
  return undefined;
}

function requiredFfmpegBinaries(target) {
  return target === "windows-x64" ? ["ffmpeg.exe", "ffprobe.exe"] : ["ffmpeg", "ffprobe"];
}

function requireBundledFfmpeg(root, target) {
  const missingBinaries = requiredFfmpegBinaries(target).filter((binaryName) => !existsSync(join(root, binaryName)));
  if (missingBinaries.length > 0) {
    throw new Error(`Could not find bundled media binaries under ${root}: ${missingBinaries.join(", ")}`);
  }
}

export function requiredDenoBinary(target) {
  assertSupportedTarget(target);
  return target === "windows-x64" ? "deno.exe" : "deno";
}

export function requiredYtdlpBinary(target) {
  assertSupportedTarget(target);
  return target === "windows-x64" ? "yt-dlp.exe" : "yt-dlp_macos";
}

export function defaultYtdlpAssetUrl(target, version = defaultYtdlpVersion) {
  return `https://github.com/yt-dlp/yt-dlp/releases/download/${version}/${requiredYtdlpBinary(target)}`;
}

export function ytdlpSha256(target) {
  const digest = ytdlpSha256ByTarget[target];
  if (!digest) {
    throw new Error(`Unsupported target for the bundled yt-dlp asset: ${target}`);
  }
  return digest;
}

export function requireBundledYtdlp(root, target) {
  const binaryName = requiredYtdlpBinary(target);
  const binary = join(root, binaryName);
  if (!existsSync(binary)) {
    throw new Error(`Could not find the bundled yt-dlp asset under ${root}: ${binaryName}`);
  }
  verifyFileSha256(binary, ytdlpSha256(target), `yt-dlp (${target})`);
}

export function verifyFileSha256(file, expected, label) {
  const actual = createHash("sha256").update(readFileSync(file)).digest("hex");
  if (actual !== expected) {
    throw new Error(`${label} SHA-256 mismatch: expected ${expected}, got ${actual}`);
  }
}

function denoArchiveAssetName(target) {
  switch (target) {
    case "windows-x64":
      return "deno-x86_64-pc-windows-msvc.zip";
    case "macos-arm64":
      return "deno-aarch64-apple-darwin.zip";
    default:
      throw new Error(`Unsupported target: ${target}`);
  }
}

export function defaultDenoArchiveUrl(target, version = defaultDenoVersion) {
  const normalizedVersion = normalizeDenoVersion(version);
  return `https://github.com/denoland/deno/releases/download/${normalizedVersion}/${denoArchiveAssetName(target)}`;
}

export function requireBundledDeno(root, target) {
  const binaryName = requiredDenoBinary(target);
  if (!existsSync(join(root, binaryName))) {
    throw new Error(`Could not find bundled Deno runtime under ${root}: ${binaryName}`);
  }
}

export async function copyDenoFromArchive(archive, destination, target) {
  const binaryName = requiredDenoBinary(target);
  const extractRoot = join(dirname(archive), "deno");
  await resetDirectory(extractRoot);
  await expandArchiveFile(archive, extractRoot);

  const binary = await findFirstFile(extractRoot, [binaryName]);
  if (!binary) {
    const extractedNames = (await walkFiles(extractRoot)).map((file) => basename(file));
    const preview =
      extractedNames.length > 0 ? [...new Set(extractedNames)].slice(0, 40).join(", ") : "(archive extracted no files)";
    throw new Error(`${binaryName} was not found in the Deno archive (${basename(archive)}). Extracted files: ${preview}`);
  }

  await mkdir(destination, { recursive: true });
  const destinationPath = join(destination, binaryName);
  await copyFile(binary, destinationPath);
  if (target !== "windows-x64") {
    await chmod(destinationPath, 0o755);
  }
}

export async function copyYtdlpAsset(options, destination, buildRoot) {
  const source = await prepareArchiveInput(
    options.ytdlpUrl || defaultYtdlpAssetUrl(options.target),
    buildRoot,
    `ytdlp-${options.target}.bin`,
  );
  const binaryName = requiredYtdlpBinary(options.target);
  // 固定版本与固定哈希：镜像或本地文件可以替换来源，但不能替换内容。
  // 先校验来源再落到 `resources/bin`，避免坏的下载覆盖上一份可用资产。
  verifyFileSha256(source, ytdlpSha256(options.target), `yt-dlp (${options.target})`);
  const destinationPath = join(destination, binaryName);
  await copyFile(source, destinationPath);
  if (options.target !== "windows-x64") {
    await chmod(destinationPath, 0o755);
  }
}

function smokeTestDenoRuntime(root, target, cacheRoot) {
  const deno = join(root, requiredDenoBinary(target));
  run(deno, ["eval", "console.log('deno runtime OK')"], "Deno runtime smoke test", {
    env: {
      DENO_DIR: join(cacheRoot, "deno-cache"),
      DENO_NO_UPDATE_CHECK: "1",
    },
  });
}

function resolveTauriTargetTriple(target) {
  switch (target) {
    case "windows-x64":
      return "x86_64-pc-windows-msvc";
    case "macos-arm64":
      return "aarch64-apple-darwin";
    default:
      throw new Error(`Unsupported target: ${target}`);
  }
}

async function copyMediaBinariesFromArchive(archive, destination, target, binaryNames, extractDirectoryName) {
  const extractRoot = join(dirname(archive), extractDirectoryName);
  await resetDirectory(extractRoot);
  await expandArchiveFile(archive, extractRoot);

  for (const binaryName of binaryNames) {
    const binary = await findFirstFile(extractRoot, [binaryName]);
    if (!binary) {
      const extractedNames = (await walkFiles(extractRoot)).map((file) => basename(file));
      const preview =
        extractedNames.length > 0
          ? [...new Set(extractedNames)].slice(0, 40).join(", ")
          : "(archive extracted no files)";
      throw new Error(
        `${binaryName} was not found in the media archive (${basename(archive)}). Extracted files: ${preview}`,
      );
    }
    const destinationPath = join(destination, binaryName);
    await copyFile(binary, destinationPath);
    if (target !== "windows-x64") {
      await chmod(destinationPath, 0o755);
    }
  }
}

async function copyFfmpegFromArchive(ffmpegArchive, ffprobeArchive, destination, target) {
  const [ffmpegBinary, ffprobeBinary] = requiredFfmpegBinaries(target);
  await copyMediaBinariesFromArchive(ffmpegArchive, destination, target, [ffmpegBinary], "ffmpeg");
  await copyMediaBinariesFromArchive(ffprobeArchive, destination, target, [ffprobeBinary], "ffprobe");
}

async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  const buildRoot = join(repoRoot, "build", "installer-runtime", options.target);
  const articleReadme = readFileSync(join(resourcesRoot, "web", "README.txt"));

  if (!options.skipDownloads) {
    requireFileOrUrl(options.ffmpegArchiveUrl, "FfmpegArchiveUrl");
  } else {
    requireBundledFfmpeg(binRoot, options.target);
    requireBundledDeno(binRoot, options.target);
    requireBundledYtdlp(binRoot, options.target);
  }

  await resetDirectory(buildRoot);
  if (!options.skipDownloads) {
    await resetDirectory(resourcesRoot);
  }
  await mkdir(binRoot, { recursive: true });
  await mkdir(join(resourcesRoot, "web"), { recursive: true });
  await writeFile(join(resourcesRoot, "web", "README.txt"), articleReadme);
  await ensureGitKeep(resourcesRoot);
  await ensureGitKeep(binRoot);

  if (!options.skipDownloads) {
    const ffmpegArchive = await prepareArchiveInput(options.ffmpegArchiveUrl, buildRoot, "ffmpeg.archive");
    const ffprobeArchive = options.ffprobeArchiveUrl
      ? await prepareArchiveInput(options.ffprobeArchiveUrl, buildRoot, "ffprobe.archive")
      : ffmpegArchive;
    await copyFfmpegFromArchive(ffmpegArchive, ffprobeArchive, binRoot, options.target);

    const denoArchiveUrl = options.denoArchiveUrl || defaultDenoArchiveUrl(options.target, options.denoVersion);
    const denoArchive = await prepareArchiveInput(denoArchiveUrl, buildRoot, "deno.archive");
    await copyDenoFromArchive(denoArchive, binRoot, options.target);
    await copyYtdlpAsset(options, binRoot, buildRoot);
  }

  // TypeScript worker 的随包运行时：源码树 + 外置 node_modules（已按目标平台裁剪）。
  // 用随包 Deno 验证来源解析协议；Windows 还验证 CPU 推理及原生 DLL 的加载路径。
  const workerTsDependencies = join(repoRoot, "worker-ts", "node_modules");
  if (!existsSync(workerTsDependencies)) {
    throw new Error("worker-ts/node_modules is missing; run npm ci --prefix worker-ts first");
  }
  const workerTsRuntime = await prepareWorkerTsRuntime({
    repoRoot,
    destination: join(resourcesRoot, WORKER_TS_RESOURCE_DIR),
    target: options.target,
    denoBinary: join(binRoot, requiredDenoBinary(options.target)),
    cacheRoot: buildRoot,
  });
  console.log(
    `worker-ts runtime prepared (${(workerTsRuntime.bytes / 1024 / 1024).toFixed(1)} MB)`,
  );

  run(process.execPath, [join(repoRoot, "scripts", "build-article-extractor.mjs")], "Build article extraction bundle");
  buildSystemWebViewHost({ target: options.target });
  smokeTestDenoRuntime(binRoot, options.target, buildRoot);

  if (!options.skipTauriBuild) {
    const tauriTarget = resolveTauriTargetTriple(options.target);
    run(commandName("npm"), ["--prefix", appRoot, "run", "tauri", "--", "build", "--target", tauriTarget], "Build Tauri installer");
  }

  console.log(`Installer resources prepared at ${resourcesRoot}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
