import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtemp, mkdir, readFile, readdir, rm, writeFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";

import {inspectStorage} from "../src/storage-validation.ts";

const entry = fileURLToPath(new URL("../src/storage-validation-main.ts", import.meta.url));
const scratch = fileURLToPath(new URL("../../build/storage-validation-tests/", import.meta.url));

async function modelRoot(t) {
  await mkdir(scratch, {recursive: true});
  const root = await mkdtemp(join(scratch, "models-"));
  t.after(() => rm(root, {recursive: true, force: true}));
  return root;
}

test("model inspection requires a complete ONNX cache and preserves incomplete data", async (t) => {
  const root = await modelRoot(t);
  assert.deepEqual(await inspectStorage(root), {schema_version: 2, ready_models: []});
  assert.deepEqual(await readdir(root), []);
  const cache = join(root, "onnx");
  await mkdir(cache);
  const marker = join(cache, "MODEL_VERSION.txt");
  await writeFile(marker, "incomplete\n");
  assert.deepEqual(await inspectStorage(root), {schema_version: 2, ready_models: []});
  assert.equal(await readFile(marker, "utf8"), "incomplete\n");
});

test("storage CLI reports one result line, and no result for invalid invocations", async (t) => {
  const root = await modelRoot(t);
  const run = (arguments_, modelDir) => spawnSync(process.execPath, [
    "--experimental-strip-types", entry, ...arguments_,
  ], {encoding: "utf8", env: {...process.env, APP_MODEL_DIR: modelDir}});
  const success = run([], root);
  assert.equal(success.status, 0, success.stderr);
  assert.equal(success.stdout, '{"schema_version":2,"ready_models":[]}\n');
  const missing = run([], "");
  assert.equal(missing.status, 1, missing.stderr);
  assert.equal(missing.stdout, "");
  const unknown = run(["--unknown"], root);
  assert.equal(unknown.status, 2, unknown.stderr);
  assert.equal(unknown.stdout, "");
});
