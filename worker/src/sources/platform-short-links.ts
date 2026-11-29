import {BILIBILI_SHORT_HOSTS, parseBilibiliInput} from './bilibili/source.ts';
import {FetchBilibiliHttpClient} from './bilibili/transport.ts';
import {BilibiliFallbackError, type BilibiliRequestClient} from './bilibili/types.ts';
import {DOUYIN_SHORT_HOSTS, resolveAwemeIdFromInput} from './douyin/source.ts';
import {FetchDouyinHttpClient} from './douyin/transport.ts';
import {DouyinFallbackError, type DouyinHttpClient} from './douyin/types.ts';
import {parseXiaohongshuInput} from './xiaohongshu/fallback.ts';
import {XHS_SHORT_HOSTS} from './xiaohongshu/source.ts';
import {XiaohongshuFallbackError, type XiaohongshuHttpClient} from './xiaohongshu/types.ts';
import type {ShortLinkAdapter} from './source-resolution.ts';

interface PlatformClients {
  readonly xiaohongshu?: XiaohongshuHttpClient;
  readonly bilibili?: BilibiliRequestClient;
  readonly douyin?: DouyinHttpClient;
}

/** 来源登记和实际下载共用解析器；生产请求各自创建临时 HTTP 会话。 */
export function buildDefaultSourceResolver(clients: PlatformClients = {}): ShortLinkAdapter[] {
  return [
    {
      platform: 'xiaohongshu',
      hosts: XHS_SHORT_HOSTS,
      resolve: async (url) => {
        try {
          return (await parseXiaohongshuInput(url, clients.xiaohongshu)).fullUrl || null;
        } catch (error) {
          if (error instanceof XiaohongshuFallbackError) return null;
          throw error;
        }
      },
    },
    {
      platform: 'bilibili',
      hosts: BILIBILI_SHORT_HOSTS,
      resolve: async (url) => {
        try {
          const client = clients.bilibili ?? new FetchBilibiliHttpClient();
          return (await parseBilibiliInput(url, client)).fullUrl || null;
        } catch (error) {
          if (error instanceof BilibiliFallbackError) return null;
          throw error;
        }
      },
    },
    {
      platform: 'douyin',
      hosts: DOUYIN_SHORT_HOSTS,
      resolve: async (url) => {
        try {
          const client = clients.douyin ?? new FetchDouyinHttpClient();
          const id = await resolveAwemeIdFromInput(url, client);
          return id ? `https://www.douyin.com/video/${id}` : null;
        } catch (error) {
          if (error instanceof DouyinFallbackError) return null;
          throw error;
        }
      },
    },
  ];
}
