#!/usr/bin/env node

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { WORKER_TS_RESOURCE_DIR, prepareWorkerTsRuntime } from "./build-worker-ts.mjs";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const defaultRepoRoot = resolve(scriptDir, "..");

/**
 * `tauri dev` 的宿主只认随包资源目录：`resources/bin/deno` 与
 * `resources/worker-ts/`。随包 Deno 由安装脚本准备，这里只负责把 `worker/`
 * 源码树与裁剪后的 `node_modules` 刷新到资源目录。
 */
export function resolveFreshWorkerPaths(repoRoot = defaultRepoRoot, platform = process.platform) {
  const root = resolve(repoRoot);
  const resourcesRoot = resolve(root, "app", "src-tauri", "resources");
  return {
    repoRoot: root,
    resourcesRoot,
    workerTsRoot: resolve(resourcesRoot, WORKER_TS_RESOURCE_DIR),
    denoBinary: resolve(resourcesRoot, "bin", platform === "win32" ? "deno.exe" : "deno"),
  };
}

export async function prepareFreshWorkerResource(
  repoRoot = defaultRepoRoot,
  { platform = process.platform } = {},
) {
  const paths = resolveFreshWorkerPaths(repoRoot, platform);
  if (!existsSync(paths.denoBinary)) {
    throw new Error(
      `Bundled Deno is missing at ${paths.denoBinary}; run node scripts/build-installer.mjs --skip-downloads first.`,
    );
  }
  const target = platform === "win32" ? "windows-x64" : "macos-arm64";
  const runtime = await prepareWorkerTsRuntime({
    repoRoot: paths.repoRoot,
    destination: paths.workerTsRoot,
    target,
    denoBinary: paths.denoBinary,
    cacheRoot: join(paths.repoRoot, "build", "dev-worker-ts"),
  });
  console.log(
    `[tauri-dev] Refreshed worker-ts runtime (${(runtime.bytes / 1024 / 1024).toFixed(1)} MB): ${paths.workerTsRoot}`,
  );
  return paths;
}

export function buildTauriDevSpawnSpec(
  repoRoot = defaultRepoRoot,
  platform = process.platform,
  env = process.env,
) {
  const childEnv = { ...env };
  if (platform === "win32" && !childEnv.CARGO_BUILD_JOBS) {
    childEnv.CARGO_BUILD_JOBS = "1";
  }

  if (platform === "win32") {
    return {
      command: env.ComSpec || "cmd.exe",
      args: ["/d", "/s", "/c", "npm --prefix app run tauri dev"],
      cwd: resolve(repoRoot),
      env: childEnv,
    };
  }

  return {
    command: "npm",
    args: ["--prefix", "app", "run", "tauri", "dev"],
    cwd: resolve(repoRoot),
    env: childEnv,
  };
}

export function runTauriDev(repoRoot = defaultRepoRoot) {
  return new Promise((resolveExitCode, reject) => {
    const spec = buildTauriDevSpawnSpec(repoRoot);
    const child = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      env: spec.env,
      stdio: "inherit",
      windowsHide: false,
    });

    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (typeof code === "number") {
        resolveExitCode(code);
        return;
      }

      if (signal) {
        console.error(`[tauri-dev] npm exited from signal ${signal}`);
      }
      resolveExitCode(1);
    });
  });
}

function isDirectCli() {
  return process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
}

async function main() {
  await prepareFreshWorkerResource(defaultRepoRoot);
  const exitCode = await runTauriDev(defaultRepoRoot);
  process.exitCode = exitCode;
}

if (isDirectCli()) {
  main().catch((error) => {
    console.error(`[tauri-dev] ${error.message}`);
    process.exitCode = 1;
  });
}
