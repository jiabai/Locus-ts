import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { resolveYtdlpLauncher } from "../../worker/src/worker-service.ts";
import { createPlatformFallbackStrategies } from "../../worker/src/media/platform-strategies.ts";
import { YTDLP_PATH_ENV } from "../../worker/src/protocol/contract.ts";
import { buildDefaultSourceResolver } from "../../worker/src/sources/platform-short-links.ts";
import { TASK_SCHEMA_VERSION, WEB_TASK_SCHEMA_VERSION } from "../../worker/src/tasks/manifest.ts";
import {
  MAX_ARTICLE_MARKDOWN_BYTES, MAX_ARTICLE_TEXT_BYTES, MAX_WEB_PAGE_MESSAGE_BYTES,
  WEB_PAGE_CONTRACT_VERSION,
} from "../../worker/src/web/web-page-contract.ts";

const desktop = JSON.parse(await readFile(
  new URL("../../contracts/desktop-worker-contract.json", import.meta.url), "utf8",
));

test("platform download reasons are recognized by the desktop diagnostics", async () => {
  const requireWorker = createRequire(new URL("../../worker/package.json", import.meta.url));
  const ts = requireWorker("typescript");
  async function reasonCodes(url) {
    const codes = new Set();
    const source = ts.createSourceFile(url.pathname, await readFile(url, "utf8"), ts.ScriptTarget.Latest);
    function visit(node) {
      if (ts.isStringLiteral(node) && /^(?:BILIBILI|DOUYIN|XHS|YOUTUBE)_[A-Z_]+$/.test(node.text)) {
        codes.add(node.text);
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
    return [...codes];
  }
  const files = [new URL("../../worker/src/media/ytdlp.ts", import.meta.url)];
  for (const platform of ["bilibili", "douyin", "xiaohongshu"]) {
    const dir = new URL(`../../worker/src/sources/${platform}/`, import.meta.url);
    for (const file of await readdir(dir)) {
      if (file.endsWith(".ts")) files.push(new URL(file, dir));
    }
  }
  const produced = new Set((await Promise.all(files.map(reasonCodes))).flat());
  const supported = await reasonCodes(new URL("../../app/src/safeTechnicalDetails.ts", import.meta.url));
  // 已保存任务仍需显示旧版下载器产生的限流原因。
  const historical = ["BILIBILI_RATE_LIMITED", "DOUYIN_RATE_LIMITED"];
  assert.deepEqual([...new Set([...produced, ...historical])].sort(), supported.sort());
});

test("the worker selects the configured or bundled standalone downloader", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "locus-launcher-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.equal(YTDLP_PATH_ENV, desktop.env.ytdlpPath);
  assert.equal(resolveYtdlpLauncher({}, root), null);
  const name = { win32: "yt-dlp.exe", darwin: "yt-dlp_macos" }[process.platform] ?? "yt-dlp";
  const executable = path.join(root, "bin", name);
  await mkdir(path.dirname(executable));
  await writeFile(executable, "");
  assert.deepEqual(resolveYtdlpLauncher({}, root), [executable]);
  const configured = path.join(root, "override", name);
  assert.deepEqual(resolveYtdlpLauncher({ [desktop.env.ytdlpPath]: configured }, root), [configured]);
});

test("production registers the public short-link hosts and all three download fallbacks", () => {
  const adapters = buildDefaultSourceResolver().map(({platform, hosts}) => [platform, [...hosts].sort()]);
  assert.deepEqual(adapters, [
    ["xiaohongshu", ["www.xhslink.cn", "www.xhslink.com", "xhslink.cn", "xhslink.com"]],
    ["bilibili", ["b23.tv", "www.b23.tv"]],
    ["douyin", ["v.douyin.com"]],
  ]);
  assert.deepEqual(createPlatformFallbackStrategies().map(({commandName}) => commandName),
    ["douyin-fallback", "xiaohongshu-fallback", "bilibili-fallback"]);
});

test("media and web manifests use the versions accepted by the desktop", () => {
  assert.equal(TASK_SCHEMA_VERSION, desktop.sourceIdentity.manifestSchemaVersion);
  assert.equal(WEB_TASK_SCHEMA_VERSION, desktop.sourceIdentity.webManifestSchemaVersion);
});

test("web requests preserve the content and transport limits at the host boundary", async () => {
  assert.equal(WEB_PAGE_CONTRACT_VERSION, 2);
  assert.equal(MAX_ARTICLE_TEXT_BYTES, 2 * 1024 * 1024);
  assert.equal(MAX_ARTICLE_MARKDOWN_BYTES, 4 * 1024 * 1024);
  assert.equal(MAX_WEB_PAGE_MESSAGE_BYTES, 40 * 1024 * 1024);
  for (const [module, name] of [
    ["worker_runtime/command.rs", "MAX_WEB_PAGE_MESSAGE_BYTES"],
    ["web_page/host_protocol.rs", "MESSAGE_LIMIT"],
  ]) {
    const source = await readFile(new URL("../../app/src-tauri/src/" + module, import.meta.url), "utf8");
    assert.match(source, new RegExp(`const ${name}: usize = 40 \\* 1024 \\* 1024;`));
  }
});
