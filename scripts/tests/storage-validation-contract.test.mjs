import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";

const repository = fileURLToPath(new URL("../../", import.meta.url));

test("the storage probe bundled by Rust returns the current migration result", async () => {
  const [runtime, protocol] = await Promise.all([
    readFile(join(repository, "app/src-tauri/src/runtime.rs"), "utf8"),
    readFile(join(repository, "app/src-tauri/src/worker_runtime/result_protocol.rs"), "utf8"),
  ]);
  const entry = runtime.match(/WORKER_TS_STORAGE_VALIDATION_ENTRY: &str = "([^"]+)"/)[1];
  const probe = spawnSync(process.execPath, [
    "--experimental-strip-types", join(repository, "worker-ts", entry),
  ], {
    encoding: "utf8",
    env: {...process.env, APP_MODEL_DIR: join(repository, "scripts", "tests")},
  });
  assert.equal(probe.status, 0, probe.stderr);
  const inspection = JSON.parse(probe.stdout);
  assert.deepEqual(inspection, {schema_version: 2, ready_models: []});
  const rustFields = protocol.match(/struct StorageValidationTerminalResult\s*\{([^}]+)\}/)[1];
  assert.deepEqual([...rustFields.matchAll(/pub\(crate\) (\w+):/g)].map(([, field]) => field), Object.keys(inspection));
});
