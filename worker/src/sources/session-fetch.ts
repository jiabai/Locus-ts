import fetchCookie from 'fetch-cookie';

/** 每次解析创建独立的内存 CookieJar，按域名、路径和有效期处理公开页及其跳转。 */
export function createSessionFetch(): (url: string, init?: RequestInit) => Promise<Response> {
  const sessionFetch = fetchCookie(fetch);
  return (url, init) => sessionFetch(url, {...init, maxRedirect: 10});
}
