// 抖音传输层：对齐 `worker/worker_core/douyin/transport.py`。
//
// 分享页、清晰度探测和媒体下载共用 HTTP 会话。
import {mkdir, rm, stat} from 'node:fs/promises';
import path from 'node:path';
import {readMediaChunks, readResponseBytes, socketTimeout} from '../http-response.ts';
import {createSessionFetch} from '../session-fetch.ts';

import {
  RESUMABLE_DOWNLOAD_ERROR_CODES,
  SafeDownloadError,
  header,
  writeHttpStreamAtomically,
} from '../../download-reliability.ts';
import type {HttpDownloadResponse} from '../../download-reliability.ts';
import {
  DouyinFallbackError,
} from './types.ts';
import type {
  DouyinHttpClient,
  DouyinStreamCandidate,
  DownloadToPathOptions,
  HttpResponse,
} from './types.ts';

export const DOUYIN_MOBILE_USER_AGENT = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) '
  + 'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.5 Mobile/15E148 Safari/604.1';
export const DOUYIN_DOWNLOAD_CHUNK_BYTES = 256 * 1024;
export const DOUYIN_NO_PROGRESS_TIMEOUT_SECONDS = 60;
export const DOUYIN_STREAM_SOCKET_TIMEOUT_SECONDS = 15;

export type CandidateFailed = (failedIndex: number, total: number) => void;

/** 页面与流请求共用的公开头；与 Python `public_headers` 逐字段一致。 */
export function publicHeaders(
  extra?: Readonly<Record<string, string>>,
): Record<string, string> {
  return {
    'User-Agent': DOUYIN_MOBILE_USER_AGENT,
    Accept: '*/*',
    Referer: 'https://www.iesdouyin.com/',
    ...extra,
  };
}

/** 已声明的总大小内才续传；越界或读不到的部分文件直接丢弃。 */
export async function resumablePartSize(
  partPath: string,
  declaredTotal: number,
): Promise<number> {
  let size: number;
  try {
    size = (await stat(partPath)).size;
  } catch {
    return 0;
  }
  if (size <= 0 || size >= declaredTotal) {
    if (size > 0) await rm(partPath, {force: true});
    return 0;
  }
  return size;
}

/**
 * 按顺序尝试候选流：每个候选最多两次（原始下载 + 用部分文件续传一次）。
 * 只有「还有别的候选」且这次确实失败时才报重试事件。
 */
export async function downloadOrderedCandidates(
  awemeId: string,
  candidates: readonly DouyinStreamCandidate[],
  outputDir: string,
  httpClient: DouyinHttpClient,
  timeoutSeconds: number = DOUYIN_STREAM_SOCKET_TIMEOUT_SECONDS,
  onCandidateFailed?: CandidateFailed,
  onProgress?: (downloadedBytes: number, totalBytes: number) => void,
): Promise<string> {
  await mkdir(outputDir, {recursive: true});
  const outputPath = path.join(outputDir, `${awemeId}.mp4`);
  const partPath = `${outputPath}.part`;
  const total = candidates.length;

  for (const [index, candidate] of candidates.entries()) {
    let failed = false;
    for (const attempt of [1, 2]) {
      try {
        await httpClient.downloadToPath(candidate.url, outputPath, {
          headers: candidate.headers,
          timeoutSeconds,
          noProgressTimeoutSeconds: DOUYIN_NO_PROGRESS_TIMEOUT_SECONDS,
          resumeFromBytes: await resumablePartSize(partPath, candidate.sizeBytes),
          totalBytes: candidate.sizeBytes,
          ...(onProgress === undefined ? {} : {onProgress}),
        });
        return outputPath;
      } catch (error) {
        if (attempt === 1 && error instanceof SafeDownloadError
          && RESUMABLE_DOWNLOAD_ERROR_CODES.has(error.code)) {
          continue;
        }
        await rm(partPath, {force: true});
        failed = true;
        break;
      }
    }
    if (failed && onCandidateFailed !== undefined && index < total - 1) {
      onCandidateFailed(index, total);
    }
  }

  throw new DouyinFallbackError(
    'DOUYIN_STREAM_DOWNLOAD_FAILED',
    'All Douyin fallback streams failed to download.',
  );
}

export class FetchDouyinHttpClient implements DouyinHttpClient {
  readonly #fetch = createSessionFetch();

  async get(
    url: string,
    headers: Readonly<Record<string, string>> = {},
    timeoutSeconds = 10,
  ): Promise<HttpResponse> {
    const socket = socketTimeout(timeoutSeconds);
    try {
      let response: Response;
      try {
        response = await this.#fetch(url, {headers, signal: socket.signal});
      } catch {
        throw new DouyinFallbackError(
          'DOUYIN_SHARE_PAGE_UNAVAILABLE',
          'Douyin public share page request failed.',
        );
      }
      socket.pause();
      return {
        status: response.status,
        headers: recordHeaders(response.headers),
        body: await readResponseBytes(response, socket),
        url: response.url,
      };
    } finally {
      socket.close();
    }
  }

  async downloadToPath(
    url: string,
    destination: string,
    options: DownloadToPathOptions = {},
  ): Promise<number> {
    const timeoutSeconds = options.timeoutSeconds ?? DOUYIN_STREAM_SOCKET_TIMEOUT_SECONDS;
    const noProgressSeconds = options.noProgressTimeoutSeconds ?? DOUYIN_NO_PROGRESS_TIMEOUT_SECONDS;
    const resumeFromBytes = options.resumeFromBytes ?? 0;
    const totalBytes = options.totalBytes ?? null;
    const requestHeaders: Record<string, string> = {...options.headers};
    if (resumeFromBytes > 0) requestHeaders.Range = `bytes=${resumeFromBytes}-`;

    const socket = socketTimeout(timeoutSeconds);
    try {
      const response = await this.#fetch(url, {
        headers: requestHeaders,
        signal: socket.signal,
      });
      socket.pause();
      const metadata: HttpDownloadResponse = {
        status: response.status,
        headers: recordHeaders(response.headers),
        body: new Uint8Array(0),
        url: response.url,
      };
      const chunks = readMediaChunks(response, socket, DOUYIN_DOWNLOAD_CHUNK_BYTES,
        resumeFromBytes, totalBytes, options.onProgress);
      return await writeHttpStreamAtomically(metadata, chunks, destination, {
        noProgressTimeoutSeconds: noProgressSeconds,
        ...(resumeFromBytes > 0 ? {resumeFromBytes} : {}),
      });
    } catch (error) {
      if (error instanceof SafeDownloadError) throw error;
      throw new DouyinFallbackError(
        'DOUYIN_STREAM_DOWNLOAD_FAILED',
        'Douyin media stream request failed.',
      );
    } finally {
      socket.close();
    }
  }
}

/** 响应头转普通对象；同名多值用 `, ` 合并，取头时仍大小写不敏感。 */
export function recordHeaders(headers: Headers): Record<string, string> {
  const record: Record<string, string> = {};
  headers.forEach((value, key) => {
    const existing = header(record, key);
    record[key] = existing === null ? value : `${existing}, ${value}`;
  });
  return record;
}
