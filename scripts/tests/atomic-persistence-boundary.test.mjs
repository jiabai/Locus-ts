import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const productionOwners = [
  "worker-ts/src/artifacts/transcript-artifacts.ts",
  "worker-ts/src/ai/artifacts.ts",
  "worker-ts/src/pipeline/insight-retry.ts",
  "worker-ts/src/pipeline/draft-step.ts",
  "worker-ts/src/pipeline/transcript-polish-step.ts",
  "worker-ts/src/tasks/note-title-store.ts",
  "app/src-tauri/src/task_manifest/storage.rs",
  "app/src-tauri/src/transcript_detail/edit_storage.rs",
  "app/src-tauri/src/transcript_detail/segments.rs",
];

const forbiddenWrites = [
  /\b(?:writeFile|writeFileSync|createWriteStream|unlink|unlinkSync|rename|renameSync|rm|rmSync)\s*\(/,
  /\bfs::write\s*\(/,
  /\bFile::create\s*\(/,
  /\.truncate\s*\(\s*true\s*\)/,
];

test("authoritative task writers delegate final-path mutation to atomic owners", async () => {
  const violations = [];
  for (const relativePath of productionOwners) {
    const source = await readFile(resolve(repositoryRoot, relativePath), "utf8");
    for (const pattern of forbiddenWrites) {
      if (pattern.test(source)) {
        violations.push(`${relativePath}: ${pattern}`);
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `direct authoritative writes bypass the reviewed atomic boundary:\n${violations.join("\n")}`,
  );
});
