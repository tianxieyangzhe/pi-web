import { DomainError } from '@/domain/errors';

function rejected(): never {
  throw new DomainError('ORIGIN_REJECTED', '请求来源必须同源', 403, false);
}

/** Next may construct request.url with its listening host instead of the browser's host. */
export function assertSameOrigin(request: Request): void {
  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') rejected();
  const host = request.headers.get('host');
  let expected = url.origin;
  if (host !== null) {
    // A single HTTP authority only. Never accept URLs, credentials, forwarding
    // lists, escaped delimiters or paths as a Host value.
    if (!/^(?:\[[0-9a-f:.]+\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::[0-9]+)?$/i.test(host)) rejected();
    try {
      const target = new URL(`${url.protocol}//${host}`);
      if (!target.hostname || target.username || target.password || target.pathname !== '/' || target.search || target.hash) rejected();
      expected = target.origin;
    } catch { rejected(); }
  }
  if (request.headers.get('origin') !== expected) rejected();
}
