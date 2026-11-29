// 传输层冒烟：仅用本机 HTTP 服务，验证 Cookie 透传、Range 续传、
// 服务端忽略续传时的重下、字幕主机白名单与停滞判定；不触公网。
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';

import {SafeDownloadError, header} from '../src/download-reliability.ts';
import {downloadXiaohongshuSubtitle, downloadXiaohongshuVideo} from '../src/sources/xiaohongshu/fallback.ts';
import {decodeResponseBody} from '../src/sources/xiaohongshu/page.ts';
import {
  FetchXiaohongshuHttpClient,
  XHS_DOWNLOAD_CHUNK_BYTES,
  downloadSubtitleToPath,
  mapDownloadError,
  mediaHeaders,
  pageHeaders,
} from '../src/sources/xiaohongshu/transport.ts';

const PAYLOAD = Buffer.from('0123456789');

async function startServer(handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const {port} = server.address();
  return {server, port, base: `http://127.0.0.1:${port}`};
}

test('page get remembers cookies for later media requests', async () => {
  const seen = [];
  const {server, base} = await startServer((request, response) => {
    seen.push({url: request.url, cookie: request.headers.cookie ?? '', range: request.headers.range ?? ''});
    if (request.url === '/explore/note') {
      response.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Set-Cookie': 'a1=abc123; Path=/; HttpOnly',
      });
      response.end('<html>note</html>');
      return;
    }
    response.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Content-Length': String(PAYLOAD.length),
    });
    response.end(PAYLOAD);
  });
  const root = await mkdtemp(path.join(tmpdir(), 'locus-xhs-http-'));
  try {
    const client = new FetchXiaohongshuHttpClient();
    const page = await client.get(`${base}/explore/note`, pageHeaders());
    assert.equal(page.status, 200);
    assert.equal(Buffer.from(page.body).toString('utf8'), '<html>note</html>');

    const destination = path.join(root, 'note.mp4');
    const written = await client.downloadToPath(`${base}/media/note.mp4`, destination, {
      headers: mediaHeaders(),
    });
    assert.equal(written, PAYLOAD.length);
    assert.deepEqual(await readFile(destination), PAYLOAD);
    assert.equal(seen.at(-1).cookie, 'a1=abc123');
    assert.equal(seen.at(-1).range, '');
  } finally {
    server.closeAllConnections();
    server.close();
    await rm(root, {recursive: true, force: true});
  }
});

test('a gzip page is decoded once and loses its encoding header', async () => {
  // 真实公网回归：fetch 已解压正文，客户端记录响应头时去掉 Content-Encoding，
  // 否则页面解析会拿头再解一次并报 XHS_PAGE_UNAVAILABLE。
  const html = Buffer.from('<html><script>window.__INITIAL_STATE__={"note":{}}</script></html>');
  const {server, base} = await startServer((request, response) => {
    response.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Encoding': 'gzip',
    });
    response.end(gzipSync(html));
  });
  try {
    const client = new FetchXiaohongshuHttpClient();
    const page = await client.get(`${base}/explore/note`, pageHeaders());
    assert.equal(header(page.headers, 'Content-Encoding'), null);
    assert.deepEqual(Buffer.from(page.body), html);
    assert.equal(decodeResponseBody(page), html.toString('utf8'));
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test('resume sends Range and accepts a matching 206', async () => {
  const ranges = [];
  const {server, base} = await startServer((request, response) => {
    ranges.push(request.headers.range ?? '');
    const range = request.headers.range ?? '';
    if (range === 'bytes=4-') {
      response.writeHead(206, {
        'Content-Type': 'video/mp4',
        'Content-Range': `bytes 4-${PAYLOAD.length - 1}/${PAYLOAD.length}`,
      });
      response.end(PAYLOAD.subarray(4));
      return;
    }
    response.writeHead(200, {'Content-Type': 'video/mp4'});
    response.end(PAYLOAD);
  });
  const root = await mkdtemp(path.join(tmpdir(), 'locus-xhs-resume-'));
  try {
    const destination = path.join(root, 'note.mp4');
    await writeFile(`${destination}.part`, PAYLOAD.subarray(0, 4));
    const client = new FetchXiaohongshuHttpClient();
    const written = await client.downloadToPath(`${base}/media/note.mp4`, destination, {
      headers: mediaHeaders(),
    });
    assert.equal(written, PAYLOAD.length);
    assert.deepEqual(await readFile(destination), PAYLOAD);
    assert.deepEqual(ranges, ['bytes=4-']);
  } finally {
    server.closeAllConnections();
    server.close();
    await rm(root, {recursive: true, force: true});
  }
});

test('fallback resumes a mirror only within its stream candidate', async (t) => {
  const noteId = '0123456789abcdef01234567';
  const high = Buffer.from('0123456789');
  const low = Buffer.from('abcdefghij');
  const requests = [];
  const {server, base} = await startServer((request, response) => {
    if (request.url === `/explore/${noteId}`) {
      const stream = [
        {qualityType: 'hd', videoCodec: 'h265', size: high.length, masterUrl: `${base}/high`},
        {qualityType: 'sd', videoCodec: 'h264', size: low.length,
          masterUrl: `${base}/low`, backupUrls: [`${base}/low-mirror`]},
      ];
      const note = {video: {media: {stream}}};
      const state = {note: {noteDetailMap: {[noteId]: {note}}}};
      response.end(`<script>window.__INITIAL_STATE__=${JSON.stringify(state)}</script>`);
      return;
    }
    const range = request.headers.range;
    requests.push([request.url, range ?? null]);
    const bytes = request.url === '/high' ? high : low;
    const start = range ? Number(range.slice('bytes='.length, -1)) : 0;
    // 主地址只返回对象的一部分。备用地址可以返回剩余区间。
    const end = request.url === '/high' ? 4 : request.url === '/low' ? 6 : bytes.length;
    response.writeHead(206, {
      'Content-Type': 'video/mp4',
      'Content-Length': end - start,
      'Content-Range': `bytes ${start}-${end - 1}/${bytes.length}`,
    });
    response.end(bytes.subarray(start, end));
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const scratch = fileURLToPath(new URL('../../build/xhs-candidate-tests/', import.meta.url));
  await mkdir(scratch, {recursive: true});
  const root = await mkdtemp(path.join(scratch, 'attempt-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  await writeFile(path.join(root, `${noteId}.mp4.part`), '??');

  class LocalNoteClient extends FetchXiaohongshuHttpClient {
    get(url, headers, timeout) {
      return super.get(base + new URL(url).pathname, headers, timeout);
    }
  }
  const video = await downloadXiaohongshuVideo(noteId, root, {httpClient: new LocalNoteClient()});
  assert.deepEqual({bytes: await readFile(video), requests}, {
    bytes: low,
    requests: [['/high', null], ['/low', null], ['/low-mirror', 'bytes=6-']],
  });
  assert.deepEqual(await readdir(root), [`${noteId}.mp4`]);
});

test('ignored Range triggers one clean redownload', async () => {
  const ranges = [];
  const {server, base} = await startServer((request, response) => {
    ranges.push(request.headers.range ?? '');
    // 服务端不认续传：即使带了 Range 也回 200 全量。
    response.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Content-Length': String(PAYLOAD.length),
    });
    response.end(PAYLOAD);
  });
  const root = await mkdtemp(path.join(tmpdir(), 'locus-xhs-range-'));
  try {
    const destination = path.join(root, 'note.mp4');
    await writeFile(`${destination}.part`, PAYLOAD.subarray(0, 4));
    const client = new FetchXiaohongshuHttpClient();
    const written = await client.downloadToPath(`${base}/media/note.mp4`, destination, {
      headers: mediaHeaders(),
    });
    assert.equal(written, PAYLOAD.length);
    assert.deepEqual(await readFile(destination), PAYLOAD);
    // 第一次带 Range 被无视（错误被吞掉），第二次不带 Range 重下。
    assert.deepEqual(ranges, ['bytes=4-', '']);
  } finally {
    server.closeAllConnections();
    server.close();
    await rm(root, {recursive: true, force: true});
  }
});

test('subtitle download rejects hosts outside the allowlist', async () => {
  let requests = 0;
  const {server, base} = await startServer((request, response) => {
    requests += 1;
    response.writeHead(200, {'Content-Type': 'application/x-subrip'});
    response.end('1\n');
  });
  const root = await mkdtemp(path.join(tmpdir(), 'locus-xhs-host-'));
  try {
    const client = new FetchXiaohongshuHttpClient();
    await assert.rejects(
      downloadSubtitleToPath(`${base}/sub.srt`, path.join(root, 'sub.srt'), client),
      (error) => {
        assert.ok(error instanceof SafeDownloadError);
        assert.equal(error.code, 'DOWNLOAD_URL_INVALID');
        return true;
      },
    );
    assert.equal(requests, 0);
  } finally {
    server.closeAllConnections();
    server.close();
    await rm(root, {recursive: true, force: true});
  }
});

test('stalled stream keeps the partial file for the next attempt', async () => {
  const {server, base} = await startServer((request, response) => {
    response.writeHead(200, {'Content-Type': 'video/mp4'});
    response.write(Buffer.alloc(XHS_DOWNLOAD_CHUNK_BYTES));
    const timer = setTimeout(() => response.end('tail'), 800);
    response.on('close', () => clearTimeout(timer));
  });
  const root = await mkdtemp(path.join(tmpdir(), 'locus-xhs-stall-'));
  try {
    const destination = path.join(root, 'note.mp4');
    const client = new FetchXiaohongshuHttpClient();
    await assert.rejects(
      client.downloadToPath(`${base}/media/note.mp4`, destination, {
        headers: mediaHeaders(),
        noProgressTimeoutSeconds: 0.5,
      }),
      (error) => {
        assert.ok(error instanceof SafeDownloadError, String(error));
        assert.equal(error.code, 'DOWNLOAD_STALLED');
        return true;
      },
    );
    assert.equal((await stat(`${destination}.part`)).size, XHS_DOWNLOAD_CHUNK_BYTES);
  } finally {
    server.closeAllConnections();
    server.close();
    await rm(root, {recursive: true, force: true});
  }
});

test('a rate limited Xiaohongshu stream reports a stream download failure', async (t) => {
  const {server, base} = await startServer((_request, response) => {
    response.writeHead(429);
    response.end();
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const root = await mkdtemp(path.join(tmpdir(), 'locus-xhs-429-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  await assert.rejects(
    new FetchXiaohongshuHttpClient().downloadToPath(base, path.join(root, 'note.mp4')),
    (error) => mapDownloadError(error).code === 'XHS_STREAM_DOWNLOAD_FAILED',
  );
});

test('the optional subtitle probe skips a page whose response body times out', async (t) => {
  let requested = false;
  const {server, base} = await startServer((_request, response) => {
    requested = true;
    response.writeHead(200, {'Content-Type': 'text/html'});
    response.write('<html>');
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  class LocalNoteClient extends FetchXiaohongshuHttpClient {
    get(url, headers) {
      return super.get(base + new URL(url).pathname, headers, 0.5);
    }
  }
  assert.equal(await downloadXiaohongshuSubtitle('0123456789abcdef01234567', '.', {
    httpClient: new LocalNoteClient(),
  }), null);
  assert.equal(requested, true);
});

test('a note page keeps downloading while its socket receives data', async (t) => {
  const {server, base} = await startServer((_request, response) => {
    response.write('a');
    let count = 0;
    const timer = setInterval(() => {
      response.write('b');
      if (++count === 8) response.end();
    }, 150);
    response.on('close', () => clearInterval(timer));
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const page = await new FetchXiaohongshuHttpClient().get(base, {}, 0.9);
  assert.equal(new TextDecoder().decode(page.body), 'abbbbbbbb');
});

test('a media socket timeout discards its partial file before the progress timeout', async (t) => {
  const {server, base} = await startServer((_request, response) => {
    response.writeHead(200, {'Content-Type': 'video/mp4'});
    response.write(Buffer.alloc(XHS_DOWNLOAD_CHUNK_BYTES));
    const timer = setTimeout(() => response.end('tail'), 1200);
    response.on('close', () => clearTimeout(timer));
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const root = await mkdtemp(path.join(tmpdir(), 'locus-xhs-socket-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  await assert.rejects(new FetchXiaohongshuHttpClient().downloadToPath(base, path.join(root, 'note.mp4'),
    {timeoutSeconds: 0.6, noProgressTimeoutSeconds: 10}), {code: 'XHS_STREAM_DOWNLOAD_FAILED'});
  assert.deepEqual(await readdir(root), []);
});
