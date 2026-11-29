import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { CHECKOUT_ERROR_MESSAGES, GENERATION_ERROR_MESSAGES } from "../../worker-ts/src/ai/errors.ts";
import { LLM_PROBE_ERROR_CODES } from "../../worker-ts/src/ai/llm-probe.ts";

test("the desktop handles every checkout, generation and probe failure", async () => {
  const copy = await readFile(new URL("../../app/src/workerErrorCopy.ts", import.meta.url), "utf8");
  for (const code of [...Object.keys(CHECKOUT_ERROR_MESSAGES), ...Object.keys(GENERATION_ERROR_MESSAGES)]) {
    assert.match(copy, new RegExp(`^  ${code}: "[^"]+"`, "m"), code);
  }
  const ui = await readFile(new URL("../../app/src/i18n/uiMessage.ts", import.meta.url), "utf8");
  const probeCodes = [...ui.matchAll(/case "(LLM_PROBE_[A-Z_]+)":/g)].map((match) => match[1]);
  assert.deepEqual(probeCodes.sort(), [...LLM_PROBE_ERROR_CODES].sort());
});

test("checkout and provider errors retain their public code sets", () => {
  assert.deepEqual(Object.keys(CHECKOUT_ERROR_MESSAGES).sort(), [
    "AI_CONFIG_MISSING", "AI_LLM_AUTH_REQUIRED", "AI_LLM_CHECKOUT_FAILED",
    "AI_LLM_CHECKOUT_INVALID_RESPONSE", "AI_LLM_CHECKOUT_TIMEOUT", "AI_LLM_CONFIG_MISSING",
    "AI_LLM_QUOTA_UNAVAILABLE",
  ]);
  assert.deepEqual(Object.keys(GENERATION_ERROR_MESSAGES).sort(), [
    "AI_LLM_INVALID_RESPONSE", "AI_LLM_KEY_REJECTED", "AI_LLM_MODEL_UNAVAILABLE",
    "AI_LLM_NETWORK_FAILED", "AI_LLM_RATE_LIMITED", "AI_LLM_REQUEST_TIMEOUT",
  ]);
});
