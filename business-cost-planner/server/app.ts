import { createHash } from 'node:crypto';
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import * as z from 'zod';
import { cleanText } from '../src/engine/schema.ts';
import { ADDRESS_QUERY, type Credit, type GeoResult, type ReverseAnswer, type SearchAnswer, type ServerConfig } from '../src/shared/protocol.ts';
import type { Geocoder } from './geocoder.ts';
import { BusyError, createLimiter, visitorKey, type Limiter } from './limits.ts';
import { parseTile, type TileSource } from './tiles.ts';
import { UpstreamError } from './upstream.ts';

export interface AppOptions {
  /** The built page. */
  readonly html: string;
  readonly allowedHosts: readonly string[];
  readonly trustedProxies: number;
  readonly geocoder: Geocoder | null;
  readonly tiles: TileSource | null;
  readonly credits: readonly Credit[];
  readonly lookupLimiter?: Limiter;
  readonly tileLimiter?: Limiter;
  /** Receives a short code. Queries, coordinates, addresses and keys are never logged. */
  readonly onProblem?: (code: string) => void;
}

interface Reply {
  readonly status: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | Buffer;
}

const MAX_URL_LENGTH = 2048;

/* ---------- Headers ---------- */

const PERMISSIONS = [
  'geolocation=(self)',
  ...['accelerometer', 'camera', 'display-capture', 'gyroscope', 'magnetometer', 'microphone', 'midi', 'payment', 'usb'].map((name) => `${name}=()`),
].join(', ');

function securityHeaders(policy: string, isHttps: boolean): Record<string, string> {
  return {
    'content-security-policy': policy,
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'permissions-policy': PERMISSIONS,
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-resource-policy': 'same-origin',
    // The standard forbids this header on plain HTTP, and browsers ignore it there. It speaks for this host only:
    // for the other names under the domain, the decision belongs to whoever runs them.
    ...(isHttps ? { 'strict-transport-security': 'max-age=63072000' } : {}),
  };
}

const json = (status: number, body: unknown, headers: Readonly<Record<string, string>> = {}): Reply => ({
  status,
  // Addresses and coordinates must not stay in shared caches or on disk.
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  body: JSON.stringify(body),
});
const problem = (status: number, error: string, headers?: Readonly<Record<string, string>>): Reply => json(status, { error }, headers);

/* ---------- The page ---------- */

const escapeAttribute = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll("'", '&#39;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

interface Page {
  /** The policy the build wrote into the page, plus the directives a meta tag cannot carry. */
  readonly policy: string;
  readonly reply: (request: IncomingMessage) => Reply;
}

function preparePage({ html, geocoder, tiles, credits }: AppOptions): Page {
  const built = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)?.[1];
  const slotFor = (content: string): string => `<meta name="app-config" content="${escapeAttribute(content)}">`;
  if (built === undefined || !html.includes(slotFor(''))) throw new Error('dist/index.html is not a build of this version');
  const config: ServerConfig = { geocoding: geocoder !== null, tiles: tiles !== null, credits: [...credits] };
  const plain = Buffer.from(html.replace(slotFor(''), () => slotFor(JSON.stringify(config))));

  const variants = {
    br: brotliCompressSync(plain, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: plain.length } }),
    gzip: gzipSync(plain, { level: 9 }),
  };
  const etag = `W/"${createHash('sha256').update(plain).digest('base64url').slice(0, 27)}"`;
  const headers = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', etag, vary: 'accept-encoding' };
  return {
    policy: `${built}; frame-ancestors 'none'`,
    reply(request) {
      if (request.headers['if-none-match']?.includes(etag) === true) return { status: 304, headers };
      const accepted = (request.headers['accept-encoding'] ?? '').split(',').map((entry) => entry.trim());
      const encoding = (['br', 'gzip'] as const).find((name) => accepted.some((entry) => entry === name || (entry.startsWith(`${name};`) && !/;\s*q=0(\.0+)?$/.test(entry))));
      return encoding ? { status: 200, headers: { ...headers, 'content-encoding': encoding }, body: variants[encoding] } : { status: 200, headers, body: plain };
    },
  };
}

/* ---------- Requests ---------- */

/** Exactly the expected parameters, each exactly once. */
function readQuery<T extends z.ZodType>(url: URL, shape: T): z.output<T> | null {
  const names = [...url.searchParams.keys()];
  if (new Set(names).size !== names.length) return null;
  const parsed = shape.safeParse(Object.fromEntries(url.searchParams));
  return parsed.success ? parsed.data : null;
}

const SearchQuery = z.strictObject({
  q: z
    .string()
    .max(500)
    .transform((text) => cleanText(text, ADDRESS_QUERY.max))
    .refine((text) => text.length >= ADDRESS_QUERY.min),
});
const degrees = (limit: number): z.ZodType<number> =>
  z.string().regex(/^-?\d{1,3}(\.\d{1,10})?$/).transform(Number).refine((value) => Math.abs(value) <= limit);
const ReverseQuery = z.strictObject({ lat: degrees(90), lon: degrees(180) });

const publicResult = ({ label, lat, lon, country, exact }: GeoResult): GeoResult => ({ label, lat, lon, country, exact });

export function createApp(options: AppOptions): RequestListener {
  const { allowedHosts, trustedProxies, geocoder, tiles, onProblem } = options;
  const lookups = options.lookupLimiter ?? createLimiter({ burst: 10, perMinute: 10 });
  const tileLoads = options.tileLimiter ?? createLimiter({ burst: 400, perMinute: 600 });
  const page = preparePage(options);

  /** Each of our own proxies appends one entry at the end; everything before those is the visitor's claim. */
  const forwarded = (request: IncomingMessage, header: string): string | undefined => {
    const value = request.headers[header];
    if (trustedProxies === 0 || value === undefined) return undefined;
    const entries = (Array.isArray(value) ? value.join(',') : value).split(',').map((entry) => entry.trim());
    return entries.at(-trustedProxies) ?? entries[0];
  };
  const visitorOf = (request: IncomingMessage): string => visitorKey(forwarded(request, 'x-forwarded-for') ?? request.socket.remoteAddress ?? '');
  const isHttps = (request: IncomingMessage): boolean => forwarded(request, 'x-forwarded-proto') === 'https';
  const hostAllowed = ({ headers: { host = '' } }: IncomingMessage): boolean => allowedHosts.includes(host.toLowerCase().replace(/:\d{1,5}$/, ''));

  async function lookUp(url: URL, geo: Geocoder): Promise<Reply> {
    if (url.pathname === '/api/geo/search') {
      const query = readQuery(url, SearchQuery);
      if (!query) return problem(400, 'invalid');
      const answer: z.infer<typeof SearchAnswer> = { results: (await geo.search(query.q)).map(publicResult) };
      return json(200, answer);
    }
    const query = readQuery(url, ReverseQuery);
    if (!query) return problem(400, 'invalid');
    const result = await geo.reverse(query.lat, query.lon);
    const answer: z.infer<typeof ReverseAnswer> = { result: result && publicResult(result) };
    return json(200, answer);
  }

  async function api(request: IncomingMessage, url: URL): Promise<Reply> {
    // Another site must not spend our allowance through its visitors. Clients that are not browsers send no such header.
    const site = request.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin') return problem(403, 'cross_site');

    const isLookup = url.pathname === '/api/geo/search' || url.pathname === '/api/geo/reverse';
    const tile = url.pathname.startsWith('/api/tiles/') ? parseTile(url.pathname.slice('/api/tiles/'.length)) : null;
    if (isLookup && geocoder) {
      const wait = lookups.take(visitorOf(request));
      return wait > 0 ? problem(429, 'busy', { 'retry-after': String(wait) }) : lookUp(url, geocoder);
    }
    if (tile && tiles) {
      const wait = tileLoads.take(visitorOf(request));
      if (wait > 0) return problem(429, 'busy', { 'retry-after': String(wait) });
      const image = await tiles.get(tile);
      return image ? { status: 200, headers: { 'content-type': image.type, 'cache-control': 'private, max-age=604800' }, body: image.body } : problem(404, 'not_found');
    }
    return problem(404, 'not_found');
  }

  async function answer(request: IncomingMessage): Promise<Reply> {
    const { method = '', url: target = '' } = request;
    if (method !== 'GET' && method !== 'HEAD') return problem(405, 'method', { allow: 'GET, HEAD' });
    // Load balancers check this path by address, so it comes before the host name is checked.
    if (target === '/healthz') return { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }, body: 'ok' };
    // A foreign name means DNS rebinding or a misconfigured proxy.
    if (!hostAllowed(request)) return problem(421, 'unknown_host');
    if (target.length > MAX_URL_LENGTH) return problem(414, 'too_long');
    const url = URL.parse(target, 'http://page.invalid');
    if (url?.host !== 'page.invalid') return problem(400, 'invalid');
    if (url.pathname === '/') return page.reply(request);
    if (url.pathname.startsWith('/api/')) return api(request, url);
    return problem(404, 'not_found');
  }

  function failure(error: unknown): Reply {
    if (error instanceof BusyError) return problem(503, 'busy', { 'retry-after': String(error.retryAfterSeconds) });
    onProblem?.(error instanceof UpstreamError ? `upstream ${error.problem}` : 'internal error');
    return error instanceof UpstreamError ? problem(502, 'unavailable') : problem(500, 'internal');
  }

  function write(request: IncomingMessage, response: ServerResponse, { status, headers = {}, body = '' }: Reply): void {
    response.writeHead(status, { ...securityHeaders(page.policy, isHttps(request)), ...headers, ...(status === 304 ? {} : { 'content-length': Buffer.byteLength(body) }) });
    response.end(request.method === 'HEAD' || status === 304 ? undefined : body);
  }

  return (request, response) => {
    void answer(request)
      .catch(failure)
      .then((reply) => {
        write(request, response, reply);
      });
  };
}
