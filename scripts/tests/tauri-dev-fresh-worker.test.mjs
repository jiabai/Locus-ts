import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  buildTauriDevSpawnSpec,
  prepareFreshWorkerResource,
  resolveFreshWorkerPaths,
} from "../tauri-dev-fresh-worker.mjs";

async function tempRoot() {
  return mkdtemp(join(tmpdir(), "app-tauri-dev-"));
}

test("points the dev worker mirror at the packaged TypeScript runtime", () => {
  const paths = resolveFreshWorkerPaths("D:\\Github\\Locus", "win32");

  assert.equal(paths.workerTsRoot, join(paths.resourcesRoot, "worker-ts"));
  assert.equal(paths.denoBinary, join(paths.resourcesRoot, "bin", "deno.exe"));
  assert.equal(
    resolveFreshWorkerPaths("/home/dev/Locus", "darwin").denoBinary,
    join(resolveFreshWorkerPaths("/home/dev/Locus", "darwin").resourcesRoot, "bin", "deno"),
  );
});

test("refuses to refresh the dev runtime when the bundled Deno is missing", async () => {
  const root = await tempRoot();
  try {
    await mkdir(join(root, "app", "src-tauri", "resources", "bin"), { recursive: true });
    await assert.rejects(
      prepareFreshWorkerResource(root, { platform: "win32" }),
      /Bundled Deno is missing/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("launches npm through cmd.exe on Windows to avoid npm.cmd spawn failures", () => {
  const spec = buildTauriDevSpawnSpec("D:\\Github\\Locus", "win32", {
    ComSpec: "C:\\Windows\\System32\\cmd.exe",
  });

  assert.equal(spec.command, "C:\\Windows\\System32\\cmd.exe");
  assert.deepEqual(spec.args, [
    "/d",
    "/s",
    "/c",
    "npm --prefix app run tauri dev",
  ]);
});

test("limits Windows Tauri dev builds to one Cargo job", () => {
  const spec = buildTauriDevSpawnSpec("D:\\Github\\Locus", "win32", {
    ComSpec: "C:\\Windows\\System32\\cmd.exe",
  });

  assert.equal(spec.env.CARGO_BUILD_JOBS, "1");
});
