// 三平台短链适配器的解析与本机 HTTP 传输测试。
// 场景对齐 `worker/tests/test_source_resolution.py` 的短链分组与各平台 source 测试：
// 重定向 / 最终 URL / 正文内嵌 URL / http→https 重试 / 平台不匹配拒止 / 失败收敛 null。
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {test} from 'node:test';

import {buildDefaultSourceResolver} from '../src/sources/platform-short-links.ts';
import {BilibiliFallbackError} from '../src/sources/bilibili/types.ts';
import {FetchDouyinHttpClient} from '../src/sources/douyin/transport.ts';
import {SourceResolver} from '../src/sources/source-resolution.ts';
import {SourceIdentityError} from '../src/sources/source-identity.ts';

const XHS_NOTE_ID = '64a1b2c3d4e5f67890123456';

/** 极简 fake fetch：按注册表返回响应；支持 302 与正文。 */
function fakeFetch(routes) {
  return async (url) => {
    const key = Object.keys(routes).find((candidate) => url.startsWith(candidate));
    const route = key === undefined ? undefined : routes[key];
    if (!route) {
      throw new BilibiliFallbackError('BILIBILI_VIDEO_INFO_UNAVAILABLE', 'No response.');
    }
    if (route.redirect) {
      return {
        status: 302,
        headers: {Location: route.redirect},
        url,
        body: new TextEncoder().encode(''),
      };
    }
    return {
      status: 200,
      headers: {},
      url: route.finalUrl ?? url,
      body: new TextEncoder().encode(route.body ?? ''),
    };
  };
}

function resolverWith(routes) {
  const client = {get: fakeFetch(routes)};
  return new SourceResolver(buildDefaultSourceResolver({
    xiaohongshu: client, douyin: client, bilibili: client,
  }));
}

test('bilibili short link resolves via redirect, final url and embedded url', async () => {
  // 302 Location
  const viaRedirect = await resolverWith({
    'https://b23.tv/demo': {redirect: 'https://b23.tv/second'},
    'https://b23.tv/second': {redirect: 'https://www.bilibili.com/video/BV1Aa411c7mD?p=2&spm_id_from=x'},
  }).resolveRequest('https://b23.tv/demo?token=secret');
  assert.equal(viaRedirect.identity.canonicalUrl, 'https://www.bilibili.com/video/BV1Aa411c7mD?p=2');
  assert.equal(viaRedirect.identity.effectivePart, 2);

  // 最终 URL（fetch 跟随后的 response.url）
  const viaFinalUrl = await resolverWith({
    'https://b23.tv/direct': {body: '', finalUrl: 'https://www.bilibili.com/video/BV1Aa411c7mD'},
  }).resolveRequest('https://b23.tv/direct');
  assert.equal(viaFinalUrl.identity.canonicalUrl, 'https://www.bilibili.com/video/BV1Aa411c7mD');
});

test('douyin short link resolves via final url or embedded aweme id', async () => {
  // Python 的 douyin 客户端跟随重定向后从 response.url 提取 ID：fake 直接给最终 URL。
  const viaRedirect = await resolverWith({
    'https://v.douyin.com/demo': {finalUrl: 'https://www.douyin.com/video/7524373044106677544?previous_page=x'},
  }).resolveRequest('https://v.douyin.com/demo?token=secret');
  assert.equal(viaRedirect.identity.canonicalUrl, 'https://www.douyin.com/video/7524373044106677544');

  const viaBody = await resolverWith({
    'https://v.douyin.com/page': {
      body: 'something <a href="https://www.douyin.com/note/1?modal_id=7524373044106677544">x</a>',
    },
  }).resolveRequest('https://v.douyin.com/page');
  assert.equal(viaBody.identity.canonicalUrl, 'https://www.douyin.com/video/7524373044106677544');

  // 输入里带 modal_id 的直连：不过网络。
  const direct = await resolverWith({}).resolveRequest(
    'https://www.douyin.com/note/123?modal_id=7524373044106677544&token=secret',
  );
  assert.equal(direct.identity.canonicalUrl, 'https://www.douyin.com/video/7524373044106677544');
});

test('douyin short links resolve a work whose only URL appears after 4 MiB of HTML', async () => {
  const shortUrl = 'https://v.douyin.com/shared';
  const workUrl = 'https://www.douyin.com/video/7524373044106677544';
  const server = createServer((_request, response) => {
    response.writeHead(200, {'Content-Type': 'text/html'});
    response.write(' '.repeat(4 * 1024 * 1024 + 1));
    response.end(`<a href="${workUrl}">作品</a>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const transport = new FetchDouyinHttpClient();
  const loopbackClient = {
    get(url, headers, timeout) {
      assert.equal(url, shortUrl);
      return transport.get(`http://127.0.0.1:${server.address().port}/shared`, headers, timeout);
    },
  };
  try {
    const resolver = new SourceResolver(buildDefaultSourceResolver({douyin: loopbackClient}));
    const {identity} = await resolver.resolveRequest(shortUrl);
    assert.equal(identity.canonicalUrl, workUrl);
    assert.equal(identity.stableId, '7524373044106677544');
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('xiaohongshu short link resolves and html entities in the body are unescaped', async () => {
  const viaRedirect = await resolverWith({
    'https://xhslink.com/o/demo': {
      redirect: `https://www.xiaohongshu.com/explore/${XHS_NOTE_ID}?xsec_token=resolved-secret`,
    },
  }).resolveRequest('https://xhslink.com/o/demo?xsec_token=review-secret#share');
  assert.equal(viaRedirect.identity.canonicalUrl, `https://www.xiaohongshu.com/explore/${XHS_NOTE_ID}`);

  const viaEscapedBody = await resolverWith({
    'https://xhslink.cn/page': {
      body: `<a href="https&colon;//www.xiaohongshu.com/explore/${XHS_NOTE_ID}?xsec_token=t&amp;source=x">l</a>`,
    },
  }).resolveRequest('https://xhslink.cn/page');
  assert.equal(viaEscapedBody.identity.canonicalUrl, `https://www.xiaohongshu.com/explore/${XHS_NOTE_ID}`);
});

test('http short links retry over https before giving up', async () => {
  const seen = [];
  const fetch = async (url) => {
    seen.push(url);
    if (url.startsWith('http://')) throw new BilibiliFallbackError('BILIBILI_VIDEO_INFO_UNAVAILABLE', 'HTTP refused.');
    return {
      status: 302,
      headers: {Location: 'https://www.bilibili.com/video/BV1Aa411c7mD'},
      url,
      body: new TextEncoder().encode(''),
    };
  };
  const request = await new SourceResolver(buildDefaultSourceResolver({bilibili: {get: fetch}}))
    .resolveRequest('http://b23.tv/demo');
  assert.equal(request.identity.canonicalUrl, 'https://www.bilibili.com/video/BV1Aa411c7mD');
  assert.deepEqual(seen, ['http://b23.tv/demo', 'https://b23.tv/demo']);
});

test('cross-platform adapter output is rejected and the direct error is preserved', async () => {
  // b23.tv 展开成 douyin URL：平台不匹配，继续找下一个适配器，最终抛直连错误。
  await assert.rejects(
    () => resolverWith({
      'https://b23.tv/evil': {redirect: 'https://www.douyin.com/video/7524373044106677544'},
    }).resolveRequest('https://b23.tv/evil'),
    SourceIdentityError,
  );
  // 短链解析失败（无路由 = 网络失败）→ 适配器返回 null → 保留直连错误。
  await assert.rejects(
    () => resolverWith({}).resolveRequest('https://b23.tv/nowhere'),
    /Source URL does not contain a supported stable video ID/u,
  );
});

test('unsupported bilibili content raises through to the identity error', async () => {
  await assert.rejects(
    () => resolverWith({
      'https://b23.tv/bangumi': {redirect: 'https://www.bilibili.com/bangumi/play/ep1'},
    }).resolveRequest('https://b23.tv/bangumi'),
    SourceIdentityError,
  );
});
