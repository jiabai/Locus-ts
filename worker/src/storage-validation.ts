import path from 'node:path';
import {ONNX_CACHE_DIR_NAME, SENSEVOICE_MODEL_ID} from './asr/model-assets.ts';
import {validateModelCache} from './asr/model-cache.ts';
import {MODEL_DIR_ENV} from './protocol/contract.ts';

/** 迁移前后使用与转写相同的模型文件和 SHA-256 校验。 */
export async function inspectStorage(modelRoot: string | undefined) {
  if (!modelRoot?.trim()) {
    throw new Error(`${MODEL_DIR_ENV} is required for storage validation.`);
  }
  const cache = await validateModelCache(path.join(modelRoot, ONNX_CACHE_DIR_NAME));
  return {schema_version: 2, ready_models: cache.valid ? [SENSEVOICE_MODEL_ID] : []};
}
