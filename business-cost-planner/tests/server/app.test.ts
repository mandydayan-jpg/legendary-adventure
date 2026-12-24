import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { AppOptions } from '../../server/app.ts';
import { createApp } from '../../server/app.ts';
import type { Geocoder } from '../../server/geocoder.ts';
import { BusyError, createLimiter } from '../../server/limits.ts';
import { UpstreamError } from '../../server/upstream.ts';
import { ReverseAnswer, SearchAnswer, ServerConfig, type GeoResult } from '../../src/shared/protocol.ts';
import { PAGE, POLICY, call, startApp } from './helpers.ts';

const HERZL: GeoResult = { label: 'הרצל 10, תל אביב-יפו, ישראל', lat: 32.06, lon: 34.77, country: 'IL', exact: true };

function recorder(overrides: Partial<Geocoder> = {}): Geocoder & { readonly asked: unknown[] } {
  const asked: unknown[] = [];
  return {
    asked,
    search: (query) => {
      asked.push(query);
      return Promise.resolve([HERZL]);
    },
    reverse: (lat, lon) => {
      asked.push([lat, lon]);
      return Promise.resolve(HERZL);
    },
    ...overrides,
  };
}
const search = (query: string): string => `/api/geo/search?${new URLSearchParams({ q: query }).toString()}`;

describe('security headers', () => {
  it.each(['/', '/healthz', '/api/geo/search?q=abc', '/missing', '/api/tiles/1/0/0'])('are on every answer: %s', async (path) => {
    const { headers } = await call(await startApp(), path);
    expect(headers['content-security-policy']).toBe(`${POLICY}; frame-ancestors 'none'`);
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['referrer-policy']).toBe('no-referrer');
    expect(headers['permissions-policy']).toContain('camera=()');
    expect(headers['permissions-policy']).toContain('geolocation=(self)');
    expect(headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(headers['access-control-allow-origin']).toBeUndefined();
    expect(headers['x-powered-by']).toBeUndefined();
    expect(headers['server']).toBeUndefined();
  });

  it('sends HSTS only when a trusted proxy reports HTTPS', async () => {
    const https = { headers: { 'x-forwarded-proto': 'https' } };
    expect((await call(await startApp(), '/', https)).headers['strict-transport-security']).toBeUndefined();
    const behindProxy = await startApp({ trustedProxies: 1 });
    expect((await call(behindProxy, '/', https)).headers['strict-transport-security']).toBe('max-age=63072000');
    expect((await call(behindProxy, '/')).headers['strict-transport-security']).toBeUndefined();
  });
});

describe('the page', () => {
  it('tells the page what the server offers, escaped for the attribute', async () => {
    const credits = [{ text: `"><script>alert('x')</script>&`, url: 'https://example.com/?a=1&b=2' }];
    const { status, text, headers } = await call(await startApp({ geocoder: recorder(), credits }), '/');
    expect(status).toBe(200);
    expect(headers['content-type']).toBe('text/html; charset=utf-8');
    expect(text).not.toContain('<script>');
    const content = /<meta name="app-config" content="([^"]*)">/.exec(text)?.[1] ?? '';
    const decoded = content.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
    expect(ServerConfig.parse(JSON.parse(decoded))).toEqual({ geocoding: true, tiles: false, credits });
  });

  it('compresses, and answers 304 when nothing changed', async () => {
    const port = await startApp();
    const plain = await call(port, '/');
    const brotli = await call(port, '/', { headers: { 'accept-encoding': 'gzip, deflate, br' } });
    const gzip = await call(port, '/', { headers: { 'accept-encoding': 'gzip;q=0.8, br;q=0' } });
    expect(plain.headers['content-encoding']).toBeUndefined();
    expect([brotli.headers['content-encoding'], gzip.headers['content-encoding']]).toEqual(['br', 'gzip']);
    expect(brotliDecompressSync(brotli.body).equals(plain.body)).toBe(true);
    expect(gunzipSync(gzip.body).equals(plain.body)).toBe(true);
    const again = await call(port, '/', { headers: { 'if-none-match': String(plain.headers.etag) } });
    expect([again.status, again.body.length]).toEqual([304, 0]);
    const head = await call(port, '/', { method: 'HEAD' });
    expect([head.status, head.body.length, head.headers['content-length']]).toEqual([200, 0, String(plain.body.length)]);
  });

  it('refuses to start with a file that is not our build', () => {
    const options: AppOptions = { html: '<html></html>', allowedHosts: [], trustedProxies: 0, geocoder: null, tiles: null, credits: [] };
    expect(() => createApp(options)).toThrow('not a build');
    expect(() => createApp({ ...options, html: PAGE })).not.toThrow();
  });
});

describe('requests that are turned away', () => {
  it.each(['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'TRACE'])('%s', async (method) => {
    const answer = await call(await startApp({ geocoder: recorder() }), search('Herzl 10'), { method });
    expect([answer.status, answer.headers.allow]).toEqual([405, 'GET, HEAD']);
  });

  it('a host name that is not ours, except for the health check', async () => {
    const port = await startApp();
    for (const host of ['evil.example', 'localhost.evil.example', '169.254.169.254']) {
      expect((await call(port, '/', { headers: { host } })).status).toBe(421);
    }
    expect((await call(port, '/', { headers: { host: 'LOCALHOST:8080' } })).status).toBe(200);
    expect((await call(port, '/healthz', { headers: { host: '10.0.0.7:8080' } })).text).toBe('ok');
  });

  it.each(['/../../etc/passwd', '/..%2f..%2fetc/passwd', '/dist/index.html', '/server/config.ts', '/.env', '/%00', '/index.html/'])(
    'paths outside the page: %s',
    async (path) => {
      expect((await call(await startApp(), path)).status).toBe(404);
    },
  );

  it.each(['//evil.example/api/geo/search?q=abc', 'http://evil.example/'])('a target on another host: %s', async (path) => {
    expect((await call(await startApp(), path)).status).toBe(400);
  });

  it('an address that is too long', async () => {
    expect((await call(await startApp({ geocoder: recorder() }), search('a'.repeat(3000)))).status).toBe(414);
  });

  it.each(['cross-site', 'same-site', 'none'])('API calls from elsewhere: %s', async (site) => {
    const geocoder = recorder();
    const port = await startApp({ geocoder });
    expect((await call(port, search('Herzl 10'), { headers: { 'sec-fetch-site': site } })).status).toBe(403);
    expect(geocoder.asked).toEqual([]);
    expect((await call(port, search('Herzl 10'), { headers: { 'sec-fetch-site': 'same-origin' } })).status).toBe(200);
  });
});

describe('address search', () => {
  it('answers in the agreed form and is never cached outside', async () => {
    const geocoder = recorder();
    const answer = await call(await startApp({ geocoder }), search('  הרצל   10,\tתל אביב '));
    expect(SearchAnswer.parse(answer.json)).toEqual({ results: [HERZL] });
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(geocoder.asked).toEqual(['הרצל 10, תל אביב']);
  });

  it('passes on only the agreed fields', async () => {
    const chatty = { ...HERZL, key: 'secret', place_id: 5 } as GeoResult;
    const port = await startApp({ geocoder: recorder({ search: () => Promise.resolve([chatty]), reverse: () => Promise.resolve(chatty) }) });
    expect((await call(port, search('Herzl'))).json).toEqual({ results: [HERZL] });
    expect((await call(port, '/api/geo/reverse?lat=32&lon=34')).json).toEqual({ result: HERZL });
  });

  it.each([
    '/api/geo/search',
    '/api/geo/search?q=',
    '/api/geo/search?q=ab',
    '/api/geo/search?q=%00%01%02%03',
    '/api/geo/search?q=abc&q=def',
    '/api/geo/search?q=abc&limit=1000',
    '/api/geo/search?q=abc&__proto__=1',
    '/api/geo/search?q[]=abc',
    '/api/geo/reverse?lat=32',
    '/api/geo/reverse?lat=91&lon=34',
    '/api/geo/reverse?lat=32&lon=181',
    '/api/geo/reverse?lat=NaN&lon=34',
    '/api/geo/reverse?lat=1e1&lon=34',
    '/api/geo/reverse?lat=&lon=',
    '/api/geo/reverse?lat=0x20&lon=34',
    '/api/geo/reverse?lat=32&lon=34&host=169.254.169.254',
  ])('rejects %s', async (path) => {
    const geocoder = recorder();
    const answer = await call(await startApp({ geocoder }), path);
    expect([answer.status, answer.json]).toEqual([400, { error: 'invalid' }]);
    expect(geocoder.asked).toEqual([]);
  });

  it('finds the address of a point, or none', async () => {
    const geocoder = recorder();
    const answer = await call(await startApp({ geocoder }), '/api/geo/reverse?lat=32.05&lon=-34.7');
    expect(ReverseAnswer.parse(answer.json)).toEqual({ result: HERZL });
    expect(geocoder.asked).toEqual([[32.05, -34.7]]);
    const empty = await startApp({ geocoder: recorder({ reverse: () => Promise.resolve(null) }) });
    expect((await call(empty, '/api/geo/reverse?lat=0&lon=0')).json).toEqual({ result: null });
  });

  it('does not exist when no service is configured', async () => {
    expect((await call(await startApp(), search('Herzl 10'))).status).toBe(404);
  });

  it('limits each visitor, and says when to come back', async () => {
    const port = await startApp({ geocoder: recorder(), trustedProxies: 1, lookupLimiter: createLimiter({ burst: 2, perMinute: 6 }) });
    const as = (visitor: string) => call(port, search('Herzl 10'), { headers: { 'x-forwarded-for': visitor } });
    const statuses: number[] = [];
    for (const visitor of ['1.1.1.1', '1.1.1.1', '1.1.1.1', '2.2.2.2']) statuses.push((await as(visitor)).status);
    expect(statuses).toEqual([200, 200, 429, 200]);
    const refused = await as('1.1.1.1');
    expect(refused.json).toEqual({ error: 'busy' });
    expect(Number(refused.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    // A visitor cannot pose as someone else by sending the header first.
    expect((await as('9.9.9.9, 1.1.1.1')).status).toBe(429);
  });

  it('ignores the forwarding header without a trusted proxy', async () => {
    const port = await startApp({ geocoder: recorder(), lookupLimiter: createLimiter({ burst: 1, perMinute: 1 }) });
    const as = (visitor: string) => call(port, search('Herzl 10'), { headers: { 'x-forwarded-for': visitor } });
    expect([(await as('1.1.1.1')).status, (await as('2.2.2.2')).status]).toEqual([200, 429]);
  });
});

describe('failures', () => {
  it.each([
    [new UpstreamError('timeout'), 502, { error: 'unavailable' }, 'upstream timeout'],
    [new Error('secret path /home/x and key=abc'), 500, { error: 'internal' }, 'internal error'],
  ])('say nothing about the cause: %s', async (error, status, body, logged) => {
    const log: string[] = [];
    const port = await startApp({ geocoder: recorder({ search: () => Promise.reject(error) }), onProblem: (code) => log.push(code) });
    const answer = await call(port, search('Herzl 10'));
    expect([answer.status, answer.json]).toEqual([status, body]);
    expect(log).toEqual([logged]);
  });

  it('ask the visitor to wait when the line is full', async () => {
    const port = await startApp({ geocoder: recorder({ search: () => Promise.reject(new BusyError(7)) }) });
    const answer = await call(port, search('Herzl 10'));
    expect([answer.status, answer.headers['retry-after'], answer.json]).toEqual([503, '7', { error: 'busy' }]);
  });
});

describe('street map', () => {
  const png = { type: 'image/png', body: Buffer.from([0x89, 0x50, 0x4e, 0x47]) };

  it('passes an image through', async () => {
    const asked: unknown[] = [];
    const port = await startApp({
      tiles: {
        get: (tile) => {
          asked.push(tile);
          return Promise.resolve(png);
        },
      },
    });
    const answer = await call(port, '/api/tiles/12/2445/1658');
    expect([answer.status, answer.headers['content-type'], answer.body.equals(png.body)]).toEqual([200, 'image/png', true]);
    expect(answer.headers['cache-control']).toBe('private, max-age=604800');
    expect(asked).toEqual([{ z: 12, x: 2445, y: 1658 }]);
  });

  it.each(['2/4/0', '2/0/4', '20/0/0', '1/0', '1/0/0/0', '-1/0/0', '1/0/0.png', 'a/b/c', '..%2f..%2f1'])('rejects %s', async (path) => {
    const port = await startApp({ tiles: { get: () => Promise.resolve(png) } });
    expect((await call(port, `/api/tiles/${path}`)).status).toBe(404);
  });

  it('limits each visitor', async () => {
    const port = await startApp({ tiles: { get: () => Promise.resolve(png) }, tileLimiter: createLimiter({ burst: 1, perMinute: 1 }) });
    const first = await call(port, '/api/tiles/1/0/0');
    const second = await call(port, '/api/tiles/1/0/1');
    expect([first.status, second.status]).toEqual([200, 429]);
  });
});
