// B 站输入解析：对齐 `worker/worker_core/bilibili/source.py`。
//
// 先认纯 BV/av 号，再从文本里挑 B 站链接；`b23.tv` 短链最多展开 5 层，
// http 失败还会换 https 再试一次。番剧、影视与课程入口明确拒绝——
// 那些内容需要登录或付费，不在本工具的公开视频范围内。
import {pythonIntegerString} from '../python-integer.ts';
import {queryFirstValue, rebuildUrl, resolveLocation, splitUrl, urlparsePath} from '../platform-url.ts';
import {decodeResponseBody, header, isBilibiliRequestError, pageHeaders} from './transport.ts';
import {BilibiliFallbackError} from './types.ts';
import type {BilibiliParseResult, BilibiliRequestClient} from './types.ts';

const BILIBILI_URL_PATTERN = /https?:\/\/[^\s"'<>]+/giu;
const BILIBILI_BVID_PATTERN = /^BV[0-9A-Za-z]{10,}$/iu;
const BILIBILI_AVID_PATTERN = /^av(\d+)$/iu;
export const BILIBILI_SHORT_HOSTS: ReadonlySet<string> = new Set(['b23.tv', 'www.b23.tv']);
export const BILIBILI_MAX_REDIRECT_DEPTH = 5;
const TRAILING_PUNCTUATION: ReadonlySet<string> = new Set([
  ' ', '\t', '\r', '\n', '"', "'", '<', '>', '[', ']', '{', '}', '(',
  ')', '，', '。', '！', '？', '；', '：', '、', ',', '.', ';', ':', '!', '?',
]);

export async function parseBilibiliInput(
  rawInput: string,
  httpClient: BilibiliRequestClient,
): Promise<BilibiliParseResult> {
  const normalized = rawInput.trim();
  const direct = parseDirectId(normalized);
  if (direct !== null) return direct;

  let lastError: BilibiliFallbackError | null = null;
  for (const candidateUrl of extractBilibiliUrls(normalized)) {
    try {
      return await parseBilibiliUrlCandidate(candidateUrl, httpClient, 0);
    } catch (error) {
      if (!(error instanceof BilibiliFallbackError)) throw error;
      lastError = error;
    }
  }
  if (lastError !== null) throw lastError;
  throw new BilibiliFallbackError(
    'BILIBILI_ID_PARSE_FAILED',
    'Could not extract Bilibili BV or av ID from input.',
  );
}

export function parseDirectId(value: string): BilibiliParseResult | null {
  if (BILIBILI_BVID_PATTERN.test(value)) {
    return {videoId: value, idKind: 'bvid', partIndex: 0, fullUrl: ''};
  }
  const avid = BILIBILI_AVID_PATTERN.exec(value);
  if (avid !== null) {
    return {videoId: avid[1], idKind: 'aid', partIndex: 0, fullUrl: ''};
  }
  return null;
}

async function parseBilibiliUrlCandidate(
  rawUrl: string,
  httpClient: BilibiliRequestClient,
  depth: number,
): Promise<BilibiliParseResult> {
  if (depth > BILIBILI_MAX_REDIRECT_DEPTH) {
    throw new BilibiliFallbackError(
      'BILIBILI_SHORT_LINK_RESOLVE_FAILED',
      'Bilibili short link redirected too many times.',
    );
  }

  const parsed = parseBilibiliVideoUrl(rawUrl);
  if (parsed !== null) return parsed;
  if (!isBilibiliShortLink(rawUrl)) {
    throw new BilibiliFallbackError(
      'BILIBILI_ID_PARSE_FAILED',
      'Could not extract Bilibili BV or av ID from URL.',
    );
  }

  const resolvedUrl = await resolveShortLink(rawUrl, httpClient);
  return parseBilibiliUrlCandidate(resolvedUrl, httpClient, depth + 1);
}

/** 返回 null 表示这是短链，需要先展开；不是短链也不是普通视频时抛错。 */
export function parseBilibiliVideoUrl(rawUrl: string): BilibiliParseResult | null {
  const trimmed = stripWrappingChars(rawUrl.trim());
  const parsed = splitUrl(trimmed);
  if (parsed.scheme !== 'http' && parsed.scheme !== 'https') {
    throw new BilibiliFallbackError(
      'BILIBILI_ID_PARSE_FAILED',
      'Bilibili URL must use http or https.',
    );
  }

  const host = (parsed.hostname ?? '').toLowerCase().replace(/\.+$/u, '');
  if (isBilibiliShortHost(host)) return null;
  if (!isBilibiliHost(host)) {
    throw new BilibiliFallbackError('BILIBILI_ID_PARSE_FAILED', 'Unsupported Bilibili host.');
  }

  // urlparse 将最后一段的路径参数单独保存，并保留路径中的点段。
  const path = urlparsePath(parsed.path);
  const loweredPath = path.toLowerCase();
  for (const prefix of ['/bangumi/', '/movie/', '/cheese/', '/festival/']) {
    if (loweredPath.startsWith(prefix)) {
      throw new BilibiliFallbackError(
        'BILIBILI_UNSUPPORTED_CONTENT',
        'Only ordinary public Bilibili videos are supported.',
      );
    }
  }

  const segments = path.split('/').filter((segment) => segment !== '');
  if (segments.length < 2 || segments[0].toLowerCase() !== 'video') {
    throw new BilibiliFallbackError(
      'BILIBILI_ID_PARSE_FAILED',
      'Could not extract Bilibili BV or av ID from URL.',
    );
  }
  const direct = parseDirectId(segments[1]);
  if (direct === null) {
    throw new BilibiliFallbackError(
      'BILIBILI_ID_PARSE_FAILED',
      'Could not extract Bilibili BV or av ID from URL.',
    );
  }

  const partValue = queryFirstValue(parsed.query, 'p');
  const partIndex = parsePartIndex(partValue);
  return {
    videoId: direct.videoId,
    idKind: direct.idKind,
    partIndex,
    fullUrl: rebuildUrl(parsed),
  };
}

export function parsePartIndex(value: unknown): number {
  const page = parsePythonInt(value) ?? 1;
  return Math.max(0, page - 1);
}

async function resolveShortLink(
  shortUrl: string,
  httpClient: BilibiliRequestClient,
): Promise<string> {
  for (const attemptUrl of shortLinkAttempts(shortUrl)) {
    try {
      return await resolveShortLinkOnce(attemptUrl, httpClient);
    } catch (error) {
      if (!isBilibiliRequestError(error)) throw error;
    }
  }
  throw new BilibiliFallbackError(
    'BILIBILI_SHORT_LINK_RESOLVE_FAILED',
    'Bilibili short link could not be resolved.',
  );
}

async function resolveShortLinkOnce(
  shortUrl: string,
  httpClient: BilibiliRequestClient,
): Promise<string> {
  const response = await httpClient.get(shortUrl, pageHeaders(), 10);
  const location = header(response.headers, 'Location');
  if (response.status >= 300 && response.status < 400 && location) {
    return resolveLocation(response.url || shortUrl, location);
  }

  if (parseBilibiliVideoUrl(response.url) !== null) return response.url;

  const body = decodeResponseBody(response, 256 * 1024);
  for (const embeddedUrl of extractBilibiliUrls(body)) {
    if (parseBilibiliVideoUrl(embeddedUrl) !== null) return embeddedUrl;
  }
  throw new BilibiliFallbackError(
    'BILIBILI_SHORT_LINK_RESOLVE_FAILED',
    'Bilibili short link response did not contain an ordinary video URL.',
  );
}

export function extractBilibiliUrls(rawInput: string): string[] {
  const urls: string[] = [];
  for (const match of rawInput.matchAll(new RegExp(BILIBILI_URL_PATTERN))) {
    const candidate = stripTrailingPunctuation(match[0]);
    const host = hostnameOf(candidate);
    if (host !== null && isAcceptableBilibiliHost(host)) urls.push(candidate);
  }
  return urls;
}

function shortLinkAttempts(shortUrl: string): string[] {
  const parsed = splitUrl(shortUrl);
  return parsed.scheme === 'http'
    ? [shortUrl, rebuildUrl({...parsed, scheme: 'https'})]
    : [shortUrl];
}

function isBilibiliShortLink(url: string): boolean {
  const host = hostnameOf(url);
  return host !== null && isBilibiliShortHost(host);
}

function isBilibiliShortHost(host: string): boolean {
  return BILIBILI_SHORT_HOSTS.has(host.toLowerCase().replace(/\.+$/u, ''));
}

function isAcceptableBilibiliHost(host: string): boolean {
  const normalized = host.toLowerCase().replace(/\.+$/u, '');
  return isBilibiliHost(normalized) || isBilibiliShortHost(normalized);
}

function isBilibiliHost(host: string): boolean {
  const normalized = host.toLowerCase().replace(/\.+$/u, '');
  return normalized === 'bilibili.com' || normalized.endsWith('.bilibili.com');
}

function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

function stripWrappingChars(value: string): string {
  const points = [...value];
  const wrappers: ReadonlySet<string> = new Set(['"', "'", '<', '>', '[', ']', '{', '}', '(', ')']);
  while (points.length > 0 && wrappers.has(points[0])) points.shift();
  while (points.length > 0 && wrappers.has(points[points.length - 1])) points.pop();
  return points.join('');
}

function stripTrailingPunctuation(value: string): string {
  const points = [...value];
  while (points.length > 0 && TRAILING_PUNCTUATION.has(points[points.length - 1])) points.pop();
  return points.join('');
}

function parsePythonInt(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.trunc(value) : null;
  }
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string') return pythonIntegerString(value);
  return null;
}
