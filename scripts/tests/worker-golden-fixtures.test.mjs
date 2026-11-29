import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

// 执行结果由 worker-ts 的各功能测试与 JSON 逐项比较。这里保存退役时的独立基准，
// 避免兼容性测试通过空数组或随实现一同改写的期望值。忽略 JSON 缩进与文件换行。
const frozen = {
  "bilibili": "840030749b7c6f5dfb32a3df7686da813a48897cbec49e17b859e4c1235bf167",
  "dissection": "0e022323882f206ea6fc7cbe43963a4b28a84e5b64c69dc661e8b0bdf14e208e",
  "douyin": "d563e7f90cf662e61dfd0f4b50ab0b986c0c7ccaaa10fb556c399f19c6ed023a",
  "download-orchestration": "79cd6a8ab20cd786f0a722ac77fb8c801020e65e8c566b47b2f4b285b4e6edcb",
  "download-reliability": "8b0e11d280ff5d1cc2ce2ed4b795fe7ff3007d5bbcba81ddde6f92f69d99e16a",
  "downloader-files": "3e717af69b9da2a061cf136a1fc118074e48e070156aade0d3842c7de2c93207",
  "downloader": "c3660526715d9579be72202d307bade4b071a844639f667285bae516d33906ac",
  "draft": "36ba33a102503980969809c52bb7f20fce7733c5754203ee087f3a6a2a7854d3",
  "insight-request": "55c2a8ad6dd4ce5fd3b8259750e93331b3ab7666422daeeb2a4c954a4a20756b",
  "insights-markdown": "c2172277150a65a9786ba46513584f344052e2d61a8dfb7f7100ae0df7d8a20d",
  "insights-prompts": "6c17581180f3d76797280403da58dc3bf57a28d4bdbc3ee6148e686b27ea8a9a",
  "note-title": "03b7bb9ab5c83087378162b5cbacd42f2de3374a9d5bcb5d9d53b6d335316507",
  "output-language": "11fd285c74892971d83249ddfa8df17fb5ecc63ff200efd54daaf26becb89396",
  "preference-options": "28121a9ba13ba3da39785b671a77ba797cd8828d41bed26016d0946e136c9b2f",
  "preference-parser": "95a16796e95d8121aba83168b585ee32224991a801e214ad8d541a1ded71885e",
  "process-request": "29d416cf1dcf20313c72ffb6f88a326f13acd8d712e17fb4335f8faeab646cf6",
  "summary-prompts": "f3e1b2c237510c64aa5e8d92e164d3ffc2ae774d07a5e4a48205f0a1d13d367d",
  "transcript-chunks": "1dadbbdb1d9db542eaecd24740d6b4ef836364585e2e4f6504db22ed061f0712",
  "transcript-polish": "990b7d05fc8ab90d9b17add98c66537142c4aef6a9c2f66ea34677d8d7dd9d99",
  "url-media": "81b7f2dea2878210b2a9859b8f80e72d26f813ddb23ba2bb37c0ad1c2e4dbd85",
  "url-task": "736d76d8f3e8bb8f34ff729d0227087258430cc2ed046af7710ae5d4fcd9a893",
  "web-page": "fbd8a6cb612451b95f50c0fb6716b3a0149cde7578f1494d13083eeec1b772a7",
  "xiaohongshu": "12062dda228ec7c6db615ebe20d35f4237e0db6f5ccdb53af29df0494c8bdd35",
};

for (const [name, digest] of Object.entries(frozen)) {
  test(`preserves the frozen ${name} reference cases`, async () => {
    const path = new URL(`../../worker-ts/tests/fixtures/${name}-golden.json`, import.meta.url);
    const normalized = JSON.stringify(JSON.parse(await readFile(path, "utf8")));
    assert.equal(createHash("sha256").update(normalized).digest("hex"), digest);
  });
}
