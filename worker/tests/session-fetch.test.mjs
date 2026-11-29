import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import test from 'node:test';

import {createSessionFetch} from '../src/sources/session-fetch.ts';

test('public redirects retain scoped cookies until expiration within one session', async () => {
  const server = createServer((request, response) => {
    if (request.url === '/start') {
      response.writeHead(302, {
        Location: '/video/final',
        'Set-Cookie': [
          'site=anywhere; Path=/',
          'work=video; Path=/video',
          'old=expired; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT',
        ],
      }).end();
    } else if (request.url === '/clear') {
      response.writeHead(200, {'Set-Cookie': 'work=deleted; Path=/video; Max-Age=0'}).end();
    } else {
      response.end(request.headers.cookie ?? '');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const fetchInSession = createSessionFetch();
  try {
    const final = await fetchInSession(origin + '/start');
    assert.equal(final.url, origin + '/video/final');
    assert.deepEqual((await final.text()).split('; ').sort(), ['site=anywhere', 'work=video']);
    assert.equal(await (await fetchInSession(origin + '/other')).text(), 'site=anywhere');
    const separateSession = createSessionFetch();
    assert.equal(await (await separateSession(origin + '/video/final')).text(), '');
    await (await fetchInSession(origin + '/clear')).text();
    assert.equal(await (await fetchInSession(origin + '/video/final')).text(), 'site=anywhere');
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
