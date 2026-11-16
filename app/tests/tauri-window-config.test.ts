import { describe, expect, test } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

type TauriWindowConfig = {
  title: string;
  width: number;
  height: number;
  minWidth?: number;
  minHeight?: number;
  decorations?: boolean;
  shadow?: boolean;
  center?: boolean;
};

type TauriConfig = {
  app: {
    windows: TauriWindowConfig[];
    security?: {
      csp?: unknown;
      assetProtocol?: {
        enable?: boolean;
        scope?: string[];
      };
    };
  };
  bundle: {
    targets: string[];
    resources: string[];
    macOS?: {
      signingIdentity?: string | null;
      hardenedRuntime?: boolean;
    };
  };
};

const configPath = resolve(import.meta.dirname, "../src-tauri/tauri.conf.json");
const capabilityPath = resolve(import.meta.dirname, "../src-tauri/capabilities/default.json");
const cargoManifestPath = resolve(import.meta.dirname, "../src-tauri/Cargo.toml");
const installerScriptPath = resolve(import.meta.dirname, "../../scripts/build-installer.mjs");
const desktopReleaseWorkflowPath = resolve(
  import.meta.dirname,
  "../../.github/workflows/desktop-release.yml",
);
const workerManifestPath = resolve(import.meta.dirname, "../../pyproject.toml");

describe("Tauri desktop window configuration", () => {
  test("uses the custom macOS-style app chrome instead of the native titlebar", () => {
    const config = JSON.parse(readFileSync(configPath, "utf8")) as TauriConfig;
    const [mainWindow] = config.app.windows;

    expect(mainWindow).toMatchObject({
      title: "Locus",
      width: 1180,
      height: 760,
      minWidth: 720,
      minHeight: 640,
      decorations: false,
      shadow: true,
      center: true,
    });
  });

  test("allows the custom chrome to control the Tauri window", () => {
    const capability = JSON.parse(readFileSync(capabilityPath, "utf8")) as {
      permissions: string[];
    };

    expect(capability.permissions).toEqual(
      expect.arrayContaining([
        "core:window:allow-start-dragging",
        "core:window:allow-close",
        "core:window:allow-minimize",
        "core:window:allow-toggle-maximize",
      ]),
    );
  });

  test("bundles the local runtime resources required for ordinary users", () => {
    const config = JSON.parse(readFileSync(configPath, "utf8")) as TauriConfig;

    expect(config.bundle.targets).toEqual(expect.arrayContaining(["nsis", "dmg"]));
    expect(config.bundle.resources).toEqual(
      expect.arrayContaining([
        "resources/worker-ts/**/*",
        "resources/bin/**/*",
        "resources/web/**/*",
        "resources/webview-host/**/*",
      ]),
    );
    expect(config.bundle.resources).not.toContain("resources/python/**/*");
    expect(config.bundle.resources).not.toContain("resources/worker/**/*");
    expect(config.bundle.resources).not.toContain("resources/models/**/*");
  });

  test("starts with no media access until the verified active library is authorized", () => {
    const config = JSON.parse(readFileSync(configPath, "utf8")) as TauriConfig;
    const manifest = readFileSync(cargoManifestPath, "utf8");

    expect(config.app.security?.assetProtocol).toEqual({
      enable: true,
      scope: [],
    });
    expect(manifest).toContain('tauri = { version = "2", features = ["protocol-asset"] }');
  });

  test("ships no updater and does not bundle model resources", () => {
    const config = JSON.parse(readFileSync(configPath, "utf8")) as TauriConfig;

    expect(config.bundle).not.toHaveProperty("createUpdaterArtifacts");
    expect(config.plugins).not.toHaveProperty("updater");
    expect(config.bundle.resources).not.toContain("resources/models/**/*");
  });

  test("ad-hoc signs the macOS bundle so downloaded DMGs avoid the damaged-app Gatekeeper failure", () => {
    const config = JSON.parse(readFileSync(configPath, "utf8")) as TauriConfig;

    // Free ad-hoc signing (no paid Apple Developer ID): re-seals the injected
    // python/ffmpeg/worker resources so first launch degrades to the bypassable
    // "unidentified developer" prompt instead of the "app is damaged" dead end.
    expect(config.bundle.macOS?.signingIdentity).toBe("-");
    // Hardened runtime enforces library validation, which would block loading the
    // bundled torch/ffmpeg/python dylibs under an ad-hoc (team-less) signature.
    expect(config.bundle.macOS?.hardenedRuntime).toBe(false);
  });

  test("keeps restart behind the application storage guard without updater permissions", () => {
    const capability = JSON.parse(readFileSync(capabilityPath, "utf8")) as {
      permissions: string[];
    };

    expect(capability.permissions).not.toContain("updater:default");
    expect(capability.permissions).not.toContain("process:default");
    const library = readFileSync(resolve(import.meta.dirname, "../src-tauri/src/lib.rs"), "utf8");
    expect(library).toContain("data_storage::restart_application");
    expect(library).not.toContain(".plugin(tauri_plugin_process::init())");
    expect(library).not.toContain("tauri_plugin_updater");
  });

  test("uses release-grade application metadata", () => {
    const manifest = readFileSync(cargoManifestPath, "utf8");

    expect(manifest).toContain('description = "Locus desktop video transcription client"');
    expect(manifest).toContain('authors = ["Locus contributors"]');
    expect(manifest).not.toContain("tauri-plugin-updater");
    expect(manifest).not.toContain("tauri-plugin-process");
    expect(manifest).not.toContain('description = "A Tauri App"');
    expect(manifest).not.toContain('authors = ["you"]');
  });

  test("installer script builds a lightweight runtime without bundled model resources", () => {
    const script = readFileSync(installerScriptPath, "utf8");

    expect(script).not.toContain("SenseVoiceModelDir");
    expect(script).not.toContain("APP_SENSEVOICE_MODEL_DIR");
    expect(script).not.toContain("resources\\models");
    expect(script).not.toContain("Copy-SenseVoiceModelCache");
    expect(script).not.toContain("Require-DirectoryWithFiles");
    expect(script).toContain("prepareWorkerTsRuntime");
    expect(script).toContain("worker-ts/node_modules is missing");
    expect(script).not.toContain("copyWorkerRuntime");
    expect(script).not.toContain('join(repoRoot, "worker", "worker_core")');
    expect(script).not.toContain("findPythonExecutable");
    expect(script).not.toContain("bundleWindowsVcRuntimeDlls");
    expect(script).not.toContain("PYTHONDONTWRITEBYTECODE");
    expect(script).not.toContain("powershell");
    expect(script).not.toContain("pwsh");
  });

  test("installer script can use a separate ffprobe archive when ffmpeg is split", () => {
    const script = readFileSync(installerScriptPath, "utf8");

    expect(script).toContain("ffprobeArchiveUrl");
    expect(script).toContain("APP_FFPROBE_ARCHIVE_URL");
    expect(script).toContain("--ffprobe-archive-url");
    expect(script).toContain("const ffprobeArchive = options.ffprobeArchiveUrl");
    expect(script).toContain("await copyFfmpegFromArchive(ffmpegArchive, ffprobeArchive, binRoot, options.target)");
    // Archives download into per-role directories so URLs that share a leaf name
    // (e.g. evermeet .../ffmpeg/zip and .../ffprobe/zip) cannot overwrite each other.
    expect(script).toContain('basename(fallbackName, ".archive")');
  });

  test("installer script invokes uv through PATH without requiring a Windows cmd shim", () => {
    const script = readFileSync(installerScriptPath, "utf8");
    const commandNameBody = script.match(/function commandName\(name\) \{([\s\S]*?)\r?\n\}/)?.[1] ?? "";

    expect(commandNameBody).toContain('name === "npm"');
    expect(commandNameBody).not.toContain('name === "uv"');
  });

  test("installer selects the TypeScript worker root when reusing runtime resources", () => {
    const script = readFileSync(installerScriptPath, "utf8");
    const mainScript = script.slice(script.indexOf("async function main("));
    const skipDownloadsBranch =
      mainScript.match(/} else \{([\s\S]*?)\r?\n  \}\r?\n\r?\n  await resetDirectory\(buildRoot\);/)?.[1] ?? "";

    expect(skipDownloadsBranch).toContain("requireBundledFfmpeg(binRoot, options.target)");
    expect(skipDownloadsBranch).toContain("requireBundledDeno(binRoot, options.target)");
    expect(skipDownloadsBranch).toContain("requireBundledYtdlp(binRoot, options.target)");
    expect(skipDownloadsBranch).not.toContain("python");
  });

  test("installer script maps macOS targets to explicit Tauri triples", () => {
    const script = readFileSync(installerScriptPath, "utf8");

    expect(script).toContain("resolveTauriTargetTriple");
    expect(script).toContain('case "macos-arm64":');
    expect(script).toContain('return "aarch64-apple-darwin"');
    expect(script).not.toContain('case "macos-x64":');
    expect(script).not.toContain('return "x86_64-apple-darwin"');
    expect(script).toContain('"tauri", "--", "build", "--target", tauriTarget');
  });

  test("desktop release workflow uploads the installer without updater metadata", () => {
    expect(existsSync(desktopReleaseWorkflowPath)).toBe(true);
    const workflow = readFileSync(desktopReleaseWorkflowPath, "utf8");

    expect(workflow).toContain("build_windows:");
    expect(workflow).toContain("if: ${{ github.event_name == 'push' || inputs.build_windows }}");
    expect(workflow).toContain("tauri-apps/tauri-action@v0");
    expect(workflow).not.toContain("includeUpdaterJson");
    expect(workflow).not.toContain("updaterJsonPreferNsis");
    expect(workflow).not.toContain("TAURI_SIGNING_PRIVATE_KEY");
    expect(workflow).not.toContain("APP_PYTHON_STANDALONE_URL");
    expect(workflow).toContain("APP_FFMPEG_ARCHIVE_URL");
    expect(workflow).toContain("npm ci --prefix worker-ts");
    expect(workflow).toContain("node scripts\\build-installer.mjs --target windows-x64 --skip-tauri-build");
    expect(workflow).not.toContain("shell: pwsh");
    expect(workflow).not.toContain("build-installer.ps1");
  });

  test("desktop release workflow builds the macOS Apple Silicon DMG", () => {
    const workflow = readFileSync(desktopReleaseWorkflowPath, "utf8");

    expect(workflow).not.toContain("macos-x64-dmg-artifact");
    expect(workflow).not.toContain("build_macos_x64:");
    expect(workflow).not.toContain("macos-15-intel");
    expect(workflow).not.toContain("x86_64-apple-darwin");

    expect(workflow).toContain("macos-arm64-dmg-artifact");
    expect(workflow).toContain("build_macos_arm64:");
    expect(workflow).toContain("github.event_name == 'push' || inputs.build_macos_arm64");
    expect(workflow).toContain("runs-on: macos-15");
    // Consumption stays neutral (APP_*); the arch suffix lives on the repository
    // Secret, which cannot be renamed without re-entering its value.
    expect(workflow).toContain("secrets.FRAMEQ_FFMPEG_ARCHIVE_URL_ARM64");
    expect(workflow).toContain("secrets.FRAMEQ_FFPROBE_ARCHIVE_URL_ARM64");
    expect(workflow).not.toContain("FRAMEQ_PYTHON_STANDALONE_URL_ARM64");
    expect(workflow).toContain("node scripts/build-installer.mjs --target macos-arm64 --skip-tauri-build");
    expect(workflow).toContain("npm --prefix app run tauri -- build --bundles app --target aarch64-apple-darwin");
    expect(workflow).toContain("bash scripts/make-macos-dmg.sh aarch64-apple-darwin Locus");
    expect(workflow).toContain("target/aarch64-apple-darwin/release/bundle/dmg/*.dmg");
    expect(workflow).toContain(
      'APP="app/src-tauri/target/aarch64-apple-darwin/release/bundle/macos/Locus.app"',
    );
    expect(workflow).toContain('RES="$APP/Contents/Resources/resources"');

    // The macOS job checks the packaged runtime: Deno runs, the TypeScript worker
    // is present, and no Python runtime ships inside the app.
    expect(workflow).toContain('"$RES/bin/deno" eval');
    expect(workflow).toContain('test -f "$RES/worker-ts/src/cli.ts"');
    expect(workflow).toContain('test -d "$RES/worker-ts/node_modules"');
    expect(workflow).toContain("Packaged resources must not contain a Python runtime.");
  });

  test("desktop release workflow does not mutate signed macOS app bundles during smoke tests", () => {
    const workflow = readFileSync(desktopReleaseWorkflowPath, "utf8");

    expect(workflow).toContain("name __pycache__");
    expect(workflow).toContain("codesign --verify --deep --strict --verbose=4 \"$APP\"");
    expect(workflow).toContain("bash scripts/make-macos-dmg.sh aarch64-apple-darwin Locus");
  });

  test("installer assembles only the TypeScript worker runtime", () => {
    const script = readFileSync(installerScriptPath, "utf8");

    expect(script).toContain("prepareWorkerTsRuntime");
    expect(script).toContain("smokeTestDenoRuntime");
    expect(script).not.toContain("findPythonExecutable");
    expect(script).not.toContain("copyStandalonePythonFromArchive");
    expect(script).not.toContain("pruneBundledPythonRuntime");
    expect(script).not.toContain("runtime-manifest.json");
  });

  test("macOS DMG packaging verifies the signed app bundle before creating the image", () => {
    const script = readFileSync(resolve(import.meta.dirname, "../../scripts/make-macos-dmg.sh"), "utf8");

    expect(script).toContain("codesign --verify --deep --strict --verbose=4 \"${APP}\"");
    expect(script).toContain("must not contain a Python runtime");
    expect(script).toContain("Refusing to package");
  });

  test("installer runtime ships no Python and no PyTorch component", () => {
    const script = readFileSync(installerScriptPath, "utf8");

    // 发行包只有 TypeScript worker；PyTorch 运行时组件随账号服务一并下线。
    expect(script).not.toContain("pip install");
    expect(script).not.toContain("ensurepip");
    expect(script).not.toContain("funasr_onnx");
    expect(script).not.toContain('"--extra", "pytorch"');
    expect(script).not.toContain("MODEL_VERSION.txt");
  });

  test("installer release manifest keeps the pytorch family in an extra, not base deps", () => {
    const manifest = readFileSync(workerManifestPath, "utf8");
    const projectDependencies = manifest.match(/dependencies = \[([\s\S]*?)\]\s*\n/)?.[1] ?? "";
    const pytorchExtra = manifest.match(/pytorch = \[([\s\S]*?)\]/)?.[1] ?? "";

    expect(projectDependencies).not.toContain("qwen");
    expect(manifest).not.toContain("qwen-asr");
    // PyTorch 族的运行时全部移到 pytorch extra，包内基础依赖不含它们。
    // 断言用带引号的形式，避免撞上注释里的文字。
    expect(pytorchExtra).toContain('"funasr>=1.2.7"');
    expect(pytorchExtra).toContain('"torch==2.2.2');
    expect(pytorchExtra).toContain('"torch>=2.10.0');
    expect(pytorchExtra).toContain('"torchaudio==2.2.2');
    expect(pytorchExtra).toContain('"torchaudio>=2.10.0');
    expect(projectDependencies).not.toContain('"funasr>=1.2.7"');
    expect(projectDependencies).not.toContain('"torch==2.2.2');
    expect(projectDependencies).not.toContain('"torch>=2.10.0');
    expect(projectDependencies).not.toContain('"torchaudio==2.2.2');
    expect(projectDependencies).not.toContain('"torchaudio>=2.10.0');
    expect(projectDependencies).toContain("numpy<2");
    expect(projectDependencies).toContain("funasr-onnx==0.4.2");
    expect(projectDependencies).toContain("platform_machine == 'x86_64'");
    // macOS Intel pins numba/llvmlite to the last releases with prebuilt x86_64
    // wheels, so pip never source-builds llvmlite (which needs LLVM). 两条路径
    // 都会用到 numba（librosa），pin 留在基础依赖里保证两侧版本一致。
    expect(projectDependencies).toContain("llvmlite==0.45.1");
    expect(projectDependencies).toContain("numba==0.62.1");
    expect(projectDependencies).toContain("cryptography<49");
  });

  test("installer script fails when external build commands fail", () => {
    const script = readFileSync(installerScriptPath, "utf8");

    expect(script).toContain("function run(command, args, description");
    expect(script).toContain("failed with exit code");
  });
});
