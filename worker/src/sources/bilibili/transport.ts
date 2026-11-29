// B 站传输层：对齐 `worker/worker_core/bilibili/transport.py`。
//
// API 响应可能带 gzip/br/deflate，正文上限 4 MiB；媒体流上限 2 GiB，
// 默认 120 秒无进展即中断。Python 用 urllib + 手动解压，这里用 fetch：
// 请求头与 Python 一致地声明 Accept-Encoding，正文由 fetch 透明解压，
// 因此记录响应头时去掉 `Content-Encoding`；`decodeResponseBody` 的解压分支
// 留给直接传入压缩正文的调用方（测试夹具与自定义客户端）。
import {rm, stat} from 'node:fs/promises';
import {gunzipSync, brotliDecompressSync, inflateRawSync, inflateSync} from 'node:zlib';

import {
  SafeDownloadError,
  dropContentEncoding,
  header,
  writeHttpResponseAtomically,
  writeHttpStreamAtomically,
} from '../../download-reliability.ts';
import type {HttpDownloadResponse} from '../../download-reliability.ts';
import {readMediaChunks, readResponseBytes, socketTimeout} from '../http-response.ts';
import {BilibiliFallbackError} from './types.ts';
import type {
  BilibiliRequestClient,
  DownloadToPathOptions,
  HttpResponse,
} from './types.ts';

export {header};

export const BILIBILI_DESKTOP_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) '
  + 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';
export const BILIBILI_REFERER = 'https://www.bilibili.com/';
export const BILIBILI_ORIGIN = 'https://www.bilibili.com';
export const BILIBILI_MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
export const BILIBILI_MAX_STREAM_BYTES = 2 * 1024 * 1024 * 1024;
export const BILIBILI_DOWNLOAD_CHUNK_BYTES = 256 * 1024;
export const BILIBILI_NO_PROGRESS_TIMEOUT_SECONDS = 120;

export function isBilibiliRequestError(error: unknown): boolean {
  return error instanceof BilibiliFallbackError || error instanceof SafeDownloadError
    || typeof (error as NodeJS.ErrnoException | null)?.syscall === 'string';
}

export function pageHeaders(
  extra?: Readonly<Record<string, string>>,
): Record<string, string> {
  return {
    'User-Agent': BILIBILI_DESKTOP_USER_AGENT,
    Referer: BILIBILI_REFERER,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,'
      + 'image/avif,image/webp,image/apng,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    'Accept-Encoding': 'gzip, deflate, br',
    Connection: 'keep-alive',
    ...extra,
  };
}

export function apiHeaders(
  extra?: Readonly<Record<string, string>>,
): Record<string, string> {
  return {
    'User-Agent': BILIBILI_DESKTOP_USER_AGENT,
    Referer: BILIBILI_REFERER,
    Origin: BILIBILI_ORIGIN,
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    'Accept-Encoding': 'gzip, deflate, br',
    ...extra,
  };
}

export function mediaHeaders(): Record<string, string> {
  return {
    'User-Agent': BILIBILI_DESKTOP_USER_AGENT,
    Referer: BILIBILI_REFERER,
    Origin: BILIBILI_ORIGIN,
    Accept: '*/*',
  };
}

/** 按 `Content-Encoding` 解压到文本；必须也能识别已解压的普通正文。 */
export function decodeResponseBody(
  response: HttpResponse,
  maxBytes: number = BILIBILI_MAX_RESPONSE_BYTES,
): string {
  let body: Buffer<ArrayBufferLike> = Buffer.from(response.body);
  requireBoundedBody(body, maxBytes);
  const encoding = (header(response.headers, 'Content-Encoding') ?? '')
    .split(',', 1)[0]
    .trim()
    .toLowerCase();
  try {
    if (encoding === 'gzip') {
      body = gunzipSync(body);
    } else if (encoding === 'br') {
      body = brotliDecompressSync(body);
    } else if (encoding === 'deflate') {
      try {
        body = inflateSync(body);
      } catch {
        body = inflateRawSync(body);
      }
    }
  } catch {
    throw new BilibiliFallbackError(
      'BILIBILI_VIDEO_INFO_UNAVAILABLE',
      'Bilibili response body could not be decoded.',
    );
  }
  requireBoundedBody(body, maxBytes);
  return body.toString('utf8');
}

/** 下载一条 DASH 分片；有 `downloadToPath` 就走流式，否则整块落盘。 */
export async function downloadUrlToPath(
  url: string,
  outputPath: string,
  httpClient: BilibiliRequestClient,
): Promise<number> {
  if (typeof httpClient.downloadToPath === 'function') {
    return httpClient.downloadToPath(url, outputPath, {
      headers: mediaHeaders(),
      timeoutSeconds: 30,
      maxBytes: BILIBILI_MAX_STREAM_BYTES,
      noProgressTimeoutSeconds: BILIBILI_NO_PROGRESS_TIMEOUT_SECONDS,
    });
  }
  const response = await httpClient.get(url, mediaHeaders(), 30);
  return writeHttpResponseAtomically(response, outputPath, {
    maxBytes: BILIBILI_MAX_STREAM_BYTES,
  });
}

/** `fetch` 实现：跟随重定向、保最终 URL、正文按上限截断读取。 */
export class FetchBilibiliHttpClient implements BilibiliRequestClient {
  async get(
    url: string,
    headers: Readonly<Record<string, string>> = {},
    timeoutSeconds = 10,
  ): Promise<HttpResponse> {
    const timeout = socketTimeout(timeoutSeconds);
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers,
        redirect: 'follow',
        signal: timeout.signal,
      });
      timeout.pause();
      return {
        status: response.status,
        headers: dropContentEncoding(recordHeaders(response.headers)),
        body: await readResponseBytes(response, timeout, BILIBILI_MAX_RESPONSE_BYTES + 1),
        url: response.url,
      };
    } catch {
      throw new BilibiliFallbackError(
        'BILIBILI_VIDEO_INFO_UNAVAILABLE',
        'Bilibili public API request failed.',
      );
    } finally {
      timeout.close();
    }
  }

  async downloadToPath(
    url: string,
    destination: string,
    options: DownloadToPathOptions = {},
  ): Promise<number> {
    const resumeFrom = await partialFileSize(destination);
    try {
      return await this.#attempt(url, destination, options, resumeFrom);
    } catch (error) {
      if (resumeFrom <= 0 || !(error instanceof SafeDownloadError)
        || error.code !== 'DOWNLOAD_CONTENT_RANGE_INVALID') throw error;
    }
    await rm(`${destination}.part`, {force: true});
    return this.#attempt(url, destination, options, 0);
  }

  async #attempt(
    url: string,
    destination: string,
    options: DownloadToPathOptions,
    resumeFromBytes: number,
  ): Promise<number> {
    const headers: Record<string, string> = {...(options.headers ?? {})};
    if (resumeFromBytes > 0) headers.Range = `bytes=${resumeFromBytes}-`;
    const timeout = socketTimeout(options.timeoutSeconds ?? 30);

    try {
      const response = await fetch(url, {
        method: 'GET',
        headers,
        redirect: 'follow',
        signal: timeout.signal,
      });
      timeout.pause();
      const metadata: HttpDownloadResponse = {
        status: response.status,
        headers: recordHeaders(response.headers),
        body: new Uint8Array(0),
        url: response.url,
      };
      const chunks = readMediaChunks(response, timeout, BILIBILI_DOWNLOAD_CHUNK_BYTES);
      return await writeHttpStreamAtomically(metadata, chunks, destination, {
        maxBytes: options.maxBytes ?? BILIBILI_MAX_STREAM_BYTES,
        noProgressTimeoutSeconds: options.noProgressTimeoutSeconds ?? BILIBILI_NO_PROGRESS_TIMEOUT_SECONDS,
        resumeFromBytes,
      });
    } catch (error) {
      if (isBilibiliRequestError(error)) throw error;
      throw new BilibiliFallbackError(
        'BILIBILI_DASH_DOWNLOAD_FAILED',
        'Bilibili DASH media request failed.',
      );
    } finally {
      timeout.close();
    }
  }
}

async function partialFileSize(destination: string): Promise<number> {
  try {
    return (await stat(`${destination}.part`)).size;
  } catch {
    return 0;
  }
}

export function recordHeaders(headers: Headers): Record<string, string> {
  const record: Record<string, string> = {};
  headers.forEach((value, key) => {
    const existing = header(record, key);
    record[key] = existing === null ? value : `${existing}, ${value}`;
  });
  return record;
}

function requireBoundedBody(body: Uint8Array, maxBytes: number): void {
  if (body.length > maxBytes) {
    throw new BilibiliFallbackError(
      'BILIBILI_VIDEO_INFO_UNAVAILABLE',
      'Bilibili response exceeded the safety limit.',
    );
  }
}
