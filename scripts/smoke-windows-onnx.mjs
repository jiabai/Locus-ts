import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// ONNX Runtime 自带的 datasets/mul_1.onnx。输入 X 与固定的 3×2 矩阵逐元素相乘。
const multiplyModel = "CAMSBmNoZW50YTpwChUKAVgKAVcSAVkaBW11bF8xIgNNdWwSCG11bCB0ZXN0KiMIAwgCEAEiGAAAgD8AAABAAABAQAAAgEAAAKBAAADAQEIBV1oTCgFYEg4KDAgBEggKAggDCgIIAmITCgFZEg4KDAgBEggKAggDCgIIAkIECgAQBw==";

async function verifyCpuInference(workerRoot) {
  const require = createRequire(join(workerRoot, "package.json"));
  const ort = require("onnxruntime-node");
  const session = await ort.InferenceSession.create(Buffer.from(multiplyModel, "base64"), {
    executionProviders: ["cpu"],
  });
  try {
    const input = new ort.Tensor("float32", new Float32Array(6).fill(2), [3, 2]);
    const { Y } = await session.run({ X: input });
    const expected = [2, 4, 6, 8, 10, 12];
    if (Y.data.length !== expected.length || !expected.every((value, i) => Y.data[i] === value)) {
      throw new Error("The packaged ONNX Runtime returned an incorrect CPU inference result.");
    }
  } finally {
    await session.release();
  }
}

function verifyLoadedModules(nativeDir, names) {
  const packagedDirectory = Deno.realPathSync(nativeDir);
  const kernel = Deno.dlopen("kernel32.dll", {
    GetModuleHandleW: { parameters: ["buffer"], result: "pointer" },
    GetModuleFileNameW: { parameters: ["pointer", "buffer", "u32"], result: "u32" },
  });
  try {
    const buffer = new Uint16Array(32768);
    for (const name of names) {
      const handle = kernel.symbols.GetModuleHandleW(Buffer.from(name + "\0", "utf16le"));
      if (handle === null) throw new Error(`The ONNX CPU session did not load ${name}.`);
      const length = kernel.symbols.GetModuleFileNameW(handle, buffer, buffer.length);
      if (length === 0 || length >= buffer.length) throw new Error(`Cannot resolve the loaded ${name} path.`);
      const loaded = Deno.realPathSync(Buffer.from(buffer.buffer, 0, length * 2).toString("utf16le"));
      const expected = join(packagedDirectory, name);
      if (relative(expected, loaded) !== "") {
        throw new Error(`Expected ${expected}, but Windows loaded ${loaded}.`);
      }
    }
  } finally {
    kernel.close();
  }
}

export function runWindowsOnnxSmoke({ denoBinary, workerRoot, cacheRoot, nativeDir, crtDllNames }) {
  const result = spawnSync(denoBinary, [
    "run", "--cached-only", "--no-lock", "--config", resolve(workerRoot, "deno.json"),
    "--allow-read", "--allow-env", "--allow-ffi", fileURLToPath(import.meta.url),
    resolve(workerRoot), resolve(nativeDir), ...crtDllNames,
  ], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 60000,
    env: { ...process.env, DENO_DIR: resolve(cacheRoot, "deno-cache"), DENO_NO_UPDATE_CHECK: "1" },
  });
  if (result.error) throw result.error;
  if (result.status !== 0 || result.stdout.trim() !== "ONNX CPU runtime verified") {
    throw new Error(`Packaged Windows ONNX smoke failed (exit ${result.status}): ${result.stderr.trim()}`);
  }
}

if (import.meta.main && typeof Deno !== "undefined") {
  const [workerRoot, nativeDir, ...crtDllNames] = Deno.args;
  await verifyCpuInference(workerRoot);
  verifyLoadedModules(nativeDir, ["onnxruntime_binding.node", "onnxruntime.dll", ...crtDllNames]);
  console.log("ONNX CPU runtime verified");
}
