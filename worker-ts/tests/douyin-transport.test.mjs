// 传输层冒烟：用本机 HTTP 服务验证 `FetchDouyinHttpClient` 的真实行为
// （重定向后的最终 URL、Cookie 记忆、Range 续传、流式落盘），不触公网。
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {SafeDownloadError} from '../src/download-reliability.ts';
import {downloadDouyinVideo} from '../src/sources/douyin/fallback.ts';
import {FetchDouyinHttpClient} from '../src/sources/douyin/transport.ts';

const AWEME_ID = '7524373044106677544';
const PAYLOAD = Buffer.from('0123456789');

function declaredVideo(mediaUrl) {
  return {bit_rate: [{
    gear_name: '1080p',
    data_size: PAYLOAD.length,
    play_addr: {url_list: [mediaUrl]},
  }]};
}

function sharePageHtml(video) {
  return `<html><script>window._ROUTER_DATA = ${JSON.stringify({
    loaderData: {
      'video_(id)/page': {
        videoInfoRes: {
          item_list: [{
            aweme_id: AWEME_ID,
            video,
          }],
        },
      },
    },
  })};</script></html>`;
}

async function startServer(probeStatuses) {
  const seen = {cookies: [], ranges: [], probeRanges: []};
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname.startsWith('/share/video/')) {
      response.writeHead(200, {
        'Content-Type': 'text/html',
        'Set-Cookie': 'ttwid=abc123; Path=/; HttpOnly',
      });
      const video = probeStatuses
        ? {play_addr: {uri: 'test-video'}}
        : declaredVideo(`http://127.0.0.1:${server.address().port}/media.mp4`);
      response.end(sharePageHtml(video));
      return;
    }
    if (url.pathname === '/aweme/v1/play/' && probeStatuses) {
      seen.probeRanges.push(request.headers.range);
      const status = probeStatuses[url.searchParams.get('ratio')] ?? 404;
      if (status === 206) {
        response.writeHead(302, {Location: '/media.mp4'});
      } else {
        response.writeHead(status);
      }
      response.end();
      return;
    }
    if (url.pathname === '/media.mp4') {
      seen.cookies.push(request.headers.cookie ?? '');
      const range = request.headers.range ?? '';
      seen.ranges.push(range);
      if (range === '') {
        response.writeHead(200, {
          'Content-Type': 'video/mp4',
          'Content-Length': String(PAYLOAD.length),
        });
        response.end(PAYLOAD);
        return;
      }
      const [first, last] = range.slice('bytes='.length).split('-');
      const start = Number(first);
      const end = last === '' ? PAYLOAD.length - 1 : Number(last);
      response.writeHead(206, {
        'Content-Type': 'video/mp4',
        'Content-Range': `bytes ${start}-${end}/${PAYLOAD.length}`,
      });
      response.end(PAYLOAD.subarray(start, end + 1));
      return;
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {server, seen, port: server.address().port};
}

/** 把分享页域名改写成本机服务，其余行为与生产客户端一致。 */
class LocalShareClient extends FetchDouyinHttpClient {
  #port;

  constructor(port) {
    super();
    this.#port = port;
  }

  get(url, headers, timeoutSeconds) {
    return super.get(url.replace('https://www.iesdouyin.com', `http://127.0.0.1:${this.#port}`),
      headers, timeoutSeconds);
  }
}

test('downloadDouyinVideo streams through a local server and remembers cookies', async () => {
  const {server, seen, port} = await startServer();
  const root = await mkdtemp(path.join(tmpdir(), 'locus-douyin-http-'));
  try {
    const outputPath = await downloadDouyinVideo(`https://www.douyin.com/video/${AWEME_ID}`,
      root, {httpClient: new LocalShareClient(port)});
    assert.equal(path.basename(outputPath), `${AWEME_ID}.mp4`);
    assert.deepEqual(await readFile(outputPath), PAYLOAD);
    // 分享页种下的 Cookie 必须带到媒体请求上。
    assert.ok(seen.cookies.length >= 1);
    assert.equal(seen.cookies.at(-1), 'ttwid=abc123');
    assert.equal(seen.ranges.at(-1), '');
  } finally {
    server.closeAllConnections();
    server.close();
    await rm(root, {recursive: true, force: true});
  }
});

test('downloadToPath resumes from an existing part file with a range request', async () => {
  const {server, seen} = await startServer();
  const root = await mkdtemp(path.join(tmpdir(), 'locus-douyin-range-'));
  try {
    const destination = path.join(root, 'video.mp4');
    await writeFile(`${destination}.part`, PAYLOAD.subarray(0, 4));
    const written = await new FetchDouyinHttpClient().downloadToPath(
      `http://127.0.0.1:${server.address().port}/media.mp4`,
      destination,
      {resumeFromBytes: 4, totalBytes: PAYLOAD.length},
    );
    assert.equal(written, PAYLOAD.length);
    assert.deepEqual(await readFile(destination), PAYLOAD);
    assert.equal(seen.ranges.at(-1), 'bytes=4-');
  } finally {
    server.close();
    await rm(root, {recursive: true, force: true});
  }
});

test('a stalled stream keeps the partial file and reports DOWNLOAD_STALLED', async () => {
  const server = createServer((request, response) => {
    response.writeHead(200, {'Content-Type': 'video/mp4', 'Content-Length': '10'});
    response.write('0123');
    // 之后不再发送任何字节，等客户端看门狗掐断。
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const root = await mkdtemp(path.join(tmpdir(), 'locus-douyin-stall-'));
  try {
    const destination = path.join(root, 'video.mp4');
    await assert.rejects(
      new FetchDouyinHttpClient().downloadToPath(
        `http://127.0.0.1:${server.address().port}/media.mp4`,
        destination,
        {noProgressTimeoutSeconds: 0.2, timeoutSeconds: 0.2},
      ),
      (error) => {
        assert.equal(error.code, 'DOWNLOAD_STALLED');
        return true;
      },
    );
    assert.deepEqual(await readFile(`${destination}.part`), Buffer.from('0123'));
  } finally {
    server.closeAllConnections();
    server.close();
    await rm(root, {recursive: true, force: true});
  }
});

test('a 429 share page reports DOUYIN_RATE_LIMITED after the retries', async () => {
  // 分享页地址是固定主机，测试直接注入客户端，避免把限流用例变成公网请求。
  let attempts = 0;
  const client = {
    async get() {
      attempts += 1;
      return {status: 429, headers: {}, body: new Uint8Array(0),
        url: `https://www.iesdouyin.com/share/video/${AWEME_ID}/`};
    },
    async downloadToPath() {
      throw new Error('the share page never produced a media URL');
    },
  };
  const root = await mkdtemp(path.join(tmpdir(), 'locus-douyin-limit-'));
  try {
    await assert.rejects(
      downloadDouyinVideo(
        `https://www.iesdouyin.com/share/video/${AWEME_ID}/`,
        root,
        {httpClient: client, sleeper: async () => {}, random: () => 0},
      ),
      (error) => {
        assert.equal(error.code, 'DOUYIN_RATE_LIMITED');
        return true;
      },
    );
    assert.equal(attempts, 3);
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});

for (const [label, probeStatuses, errorCode] of [
  ['all probes rate limited',
    {'1080p': 429, '720p': 429, '540p': 429, '480p': 429, '360p': 429}, 'DOUYIN_RATE_LIMITED'],
  ['one probe rate limited, all others missing', {'1080p': 429}, 'DOUYIN_RATE_LIMITED'],
  ['all probes missing', {}, 'DOUYIN_NO_PLAYABLE_STREAM'],
  ['playable stream after a rate limited probe', {'1080p': 429, '720p': 206}, null],
]) {
  test(`play_addr.uri Range probes: ${label}`, async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'locus-douyin-probe-'));
    const {server, seen, port} = await startServer(probeStatuses);
    try {
      const download = downloadDouyinVideo(`https://www.douyin.com/video/${AWEME_ID}`,
        root, {httpClient: new LocalShareClient(port)});
      if (errorCode) {
        await assert.rejects(download, {code: errorCode});
        assert.deepEqual(seen.ranges, []);
      } else {
        assert.deepEqual(await readFile(await download), PAYLOAD);
        assert.deepEqual(seen.ranges, ['bytes=0-1', '']);
      }
      assert.deepEqual(seen.probeRanges, Array(5).fill('bytes=0-1'));
    } finally {
      server.closeAllConnections();
      server.close();
      await rm(root, {recursive: true, force: true});
    }
  });
}

test('a 429 media stream reports DOUYIN_RATE_LIMITED instead of a generic failure', async () => {
  const client = {
    async get() {
      return {status: 200, headers: {}, url: '',
        body: Buffer.from(sharePageHtml(declaredVideo('https://cdn.example/media.mp4')))};
    },
    async downloadToPath() {
      throw new SafeDownloadError('DOWNLOAD_RATE_LIMITED',
        'Download was rate limited by the server.');
    },
  };
  const root = await mkdtemp(path.join(tmpdir(), 'locus-douyin-media-limit-'));
  try {
    await assert.rejects(
      downloadDouyinVideo(
        `https://www.iesdouyin.com/share/video/${AWEME_ID}/`,
        root,
        {httpClient: client, sleeper: async () => {}, random: () => 0},
      ),
      (error) => {
        assert.equal(error.code, 'DOUYIN_RATE_LIMITED');
        return true;
      },
    );
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});
