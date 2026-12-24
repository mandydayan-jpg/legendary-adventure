import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import { createGeocoder, type GeocoderOptions } from '../../server/geocoder.ts';
import { BusyError } from '../../server/limits.ts';
import { createTileSource, parseTile } from '../../server/tiles.ts';
import { UpstreamError, requestUpstream } from '../../server/upstream.ts';
import { listen } from './helpers.ts';

/** A stand-in for the real service. The live services cannot be reached from the test environment. */
async function service(reply: (response: ServerResponse, request: IncomingMessage) => void) {
  const requests: { url: URL; headers: IncomingMessage['headers'] }[] = [];
  const listener: RequestListener = (request, response) => {
    requests.push({ url: new URL(request.url ?? '', 'http://service.test'), headers: request.headers });
    reply(response, request);
  };
  return { base: `http://127.0.0.1:${String(await listen(listener))}`, requests };
}
const sendJson = (value: unknown, status = 200) => (response: ServerResponse): void => {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(value));
};
const geocoderAt = (baseUrl: string, options: Partial<GeocoderOptions> = {}) =>
  createGeocoder({ provider: 'nominatim', baseUrl, key: null, agent: 'planner-tests/1.0 (tests)', intervalMs: 0, timeoutMs: 500, ...options });

const HOUSE = {
  lat: '32.0601',
  lon: '34.7702',
  display_name: '10, הרצל, פלורנטין, תל אביב-יפו, נפת תל אביב, מחוז תל אביב, 6688501, ישראל',
  name: '',
  place_rank: 30,
  address: { house_number: '10', road: 'הרצל', suburb: 'פלורנטין', city: 'תל אביב-יפו', country: 'ישראל', country_code: 'il' },
};
const STREET = { ...HOUSE, name: 'הרצל', place_rank: 26, address: { ...HOUSE.address, house_number: undefined } };
const CITY = { lat: '32.08', lon: '34.78', display_name: 'תל אביב-יפו, ישראל', place_rank: 16, address: { city: 'תל אביב-יפו', country: 'ישראל', country_code: 'il' } };

describe('geocoder', () => {
  it('asks only the configured host and identifies the application', async () => {
    const { base, requests } = await service(sendJson([HOUSE]));
    const nasty = 'http://169.254.169.254/latest/meta-data?a=1&key=stolen#x\r\nHost: evil';
    await geocoderAt(base).search(nasty);
    expect(requests).toHaveLength(1);
    const [{ url, headers }] = requests as [(typeof requests)[number]];
    expect(url.pathname).toBe('/search');
    expect(url.searchParams.get('q')).toBe(nasty);
    expect(url.searchParams.get('key')).toBeNull();
    expect(url.searchParams.get('format')).toBe('jsonv2');
    expect(headers['user-agent']).toBe('planner-tests/1.0 (tests)');
    expect(headers.cookie).toBeUndefined();
  });

  it('adds the key for LocationIQ', async () => {
    const { base, requests } = await service(sendJson([HOUSE]));
    await geocoderAt(base, { provider: 'locationiq', key: 'k&1' }).search('Herzl 10');
    expect(requests[0]?.url.searchParams.get('key')).toBe('k&1');
    expect(requests[0]?.url.searchParams.get('format')).toBe('json');
  });

  it('tells buildings, streets and whole cities apart', async () => {
    const { base } = await service(sendJson([STREET, HOUSE, CITY, HOUSE]));
    expect(await geocoderAt(base).search('הרצל 10')).toEqual([
      { label: 'הרצל, תל אביב-יפו, ישראל', lat: 32.0601, lon: 34.7702, country: 'IL', exact: false },
      { label: 'הרצל 10, תל אביב-יפו, ישראל', lat: 32.0601, lon: 34.7702, country: 'IL', exact: true },
    ]);
  });

  it('keeps the name of a business and falls back to the full text', async () => {
    const named = { ...HOUSE, name: 'Cafe Levinsky' };
    const bare = { ...HOUSE, address: { house_number: '10' } };
    const { base } = await service(sendJson([named, bare]));
    const labels = (await geocoderAt(base).search('קפה')).map((result) => result.label);
    expect(labels).toEqual(['Cafe Levinsky, הרצל 10, תל אביב-יפו, ישראל', HOUSE.display_name]);
  });

  it('skips malformed entries and cleans what it keeps', async () => {
    const { base } = await service(
      sendJson([
        null,
        'text',
        { ...HOUSE, lat: '91' },
        { ...HOUSE, lat: '' },
        { ...HOUSE, lon: 'Infinity' },
        { ...HOUSE, lon: null },
        { ...HOUSE, display_name: 5 },
        { ...HOUSE, address: { ...HOUSE.address, road: '\u202e<b>evil</b>\u0000', country_code: '<x>' } },
        { ...HOUSE, display_name: 'x'.repeat(5000), address: { house_number: '1' } },
      ]),
    );
    const results = await geocoderAt(base).search('test');
    expect(results.map((result) => result.label)).toEqual(['<b>evil</b> 10, תל אביב-יפו, ישראל', 'x'.repeat(160)]);
    expect(results[0]?.country).toBeNull();
  });

  it('asks once for the same thing, also at the same moment', async () => {
    const { base, requests } = await service((response) => {
      setTimeout(() => {
        sendJson([HOUSE])(response);
      }, 30);
    });
    const geocoder = geocoderAt(base);
    await Promise.all([geocoder.search('Herzl 10'), geocoder.search('herzl 10'), geocoder.search('HERZL 10')]);
    await geocoder.search('Herzl 10');
    expect(requests).toHaveLength(1);
    await geocoder.reverse(32.060101, 34.770201);
    await geocoder.reverse(32.060102, 34.770202);
    expect(requests).toHaveLength(2);
    expect(requests[1]?.url.searchParams.get('lat')).toBe('32.06010');
  });

  it('does not remember a failure', async () => {
    let healthy = false;
    const { base } = await service((response) => {
      sendJson(healthy ? [HOUSE] : {}, healthy ? 200 : 500)(response);
    });
    const geocoder = geocoderAt(base);
    await expect(geocoder.search('Herzl 10')).rejects.toMatchObject({ problem: 'bad_answer' });
    healthy = true;
    expect(await geocoder.search('Herzl 10')).toHaveLength(1);
  });

  it('understands "nothing found" from both services', async () => {
    const nominatim = await service(sendJson({ error: 'Unable to geocode' }));
    expect(await geocoderAt(nominatim.base).reverse(0, 0)).toBeNull();
    const locationiq = await service(sendJson({ error: 'Unable to geocode' }, 404));
    expect(await geocoderAt(locationiq.base, { provider: 'locationiq', key: 'k' }).search('nowhere')).toEqual([]);
  });

  it('does not take a wrong address of the service for an empty answer', async () => {
    const { base } = await service(sendJson({ error: 'Not Found' }, 404));
    await expect(geocoderAt(base).search('Herzl 10')).rejects.toMatchObject({ problem: 'bad_answer' });
  });

  it.each([401, 403, 429])('stays away for a while after %d', async (status) => {
    const { base, requests } = await service(sendJson({}, status));
    const geocoder = geocoderAt(base);
    await expect(geocoder.search('first')).rejects.toMatchObject({ problem: 'refused' });
    await expect(geocoder.search('second')).rejects.toBeInstanceOf(BusyError);
    expect(requests).toHaveLength(1);
  });

  it('keeps requests apart by the interval the service allows', async () => {
    const times: number[] = [];
    const { base } = await service((response) => {
      times.push(performance.now());
      sendJson([])(response);
    });
    const geocoder = geocoderAt(base, { intervalMs: 80 });
    await Promise.all(['one', 'two', 'three'].map((query) => geocoder.search(query)));
    const gaps = times.slice(1).map((time, index) => time - (times[index] ?? 0));
    // Timers may fire a few milliseconds early or late.
    for (const gap of gaps) expect(gap).toBeGreaterThan(60);
  });
});

describe('talking to a service', () => {
  const request = (base: string, options: { types?: string[]; maxBytes?: number; timeoutMs?: number } = {}) =>
    requestUpstream({ url: new URL(base), agent: 'planner-tests/1.0', types: ['application/json'], maxBytes: 1000, timeoutMs: 300, ...options });
  const problemOf = async (work: Promise<unknown>): Promise<string> => {
    const error: unknown = await work.then(
      () => null,
      (reason: unknown) => reason,
    );
    return error instanceof UpstreamError ? error.problem : 'none';
  };

  it('does not follow a redirect', async () => {
    const secret = await service(sendJson({ secret: true }));
    const { base } = await service((response) => {
      response.writeHead(302, { location: `${secret.base}/latest/meta-data` }).end();
    });
    expect(await problemOf(request(base))).toBe('unreachable');
    expect(secret.requests).toEqual([]);
  });

  it('gives up on a service that is slow, silent halfway, or gone', async () => {
    const slow = await service(() => undefined);
    expect(await problemOf(request(slow.base))).toBe('timeout');
    const halfway = await service((response) => {
      response.writeHead(200, { 'content-type': 'application/json' }).write('{"a":');
    });
    expect(await problemOf(request(halfway.base))).toBe('timeout');
    expect(await problemOf(request('http://127.0.0.1:1'))).toBe('unreachable');
  });

  it('stops reading at the limit, whatever length was declared', async () => {
    const declared = await service((response) => {
      response.writeHead(200, { 'content-type': 'application/json', 'content-length': '5000' }).end('x'.repeat(5000));
    });
    const streamed = await service((response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      for (let part = 0; part < 50; part += 1) response.write('x'.repeat(100));
      response.end();
    });
    expect(await problemOf(request(declared.base))).toBe('too_large');
    expect(await problemOf(request(streamed.base))).toBe('too_large');
  });

  it('accepts only the expected type', async () => {
    const { base } = await service((response) => {
      response.writeHead(200, { 'content-type': 'text/html' }).end('<script>');
    });
    expect(await problemOf(request(base))).toBe('wrong_type');
  });

  it('never puts the address or the key in an error', async () => {
    const error: unknown = await request('http://127.0.0.1:1/search?key=secret&q=my-street').catch((reason: unknown) => reason);
    expect(JSON.stringify(error) + String(error) + String((error as Error).stack)).not.toMatch(/secret|my-street|127\.0\.0\.1/);
  });
});

describe('street map tiles', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  const sourceAt = (base: string) => createTileSource({ template: `${base}/{z}/{x}/{y}.png?key=k`, agent: 'planner-tests/1.0', timeoutMs: 500 });

  it('fills in the template and remembers the image', async () => {
    const { base, requests } = await service((response) => {
      response.writeHead(200, { 'content-type': 'image/png' }).end(PNG);
    });
    const source = sourceAt(base);
    expect(await source.get({ z: 3, x: 4, y: 2 })).toEqual({ type: 'image/png', body: PNG });
    await source.get({ z: 3, x: 4, y: 2 });
    expect(requests.map(({ url }) => url.pathname + url.search)).toEqual(['/3/4/2.png?key=k']);
  });

  it('refuses anything that is not a picture', async () => {
    const svg = await service((response) => {
      response.writeHead(200, { 'content-type': 'image/svg+xml' }).end('<svg onload="alert(1)"/>');
    });
    await expect(sourceAt(svg.base).get({ z: 0, x: 0, y: 0 })).rejects.toMatchObject({ problem: 'wrong_type' });
    const missing = await service((response) => {
      response.writeHead(404).end();
    });
    expect(await sourceAt(missing.base).get({ z: 0, x: 0, y: 0 })).toBeNull();
    const denied = await service((response) => {
      response.writeHead(403).end();
    });
    await expect(sourceAt(denied.base).get({ z: 0, x: 0, y: 0 })).rejects.toMatchObject({ problem: 'refused' });
  });

  it('stays away for a while when the provider asks for it', async () => {
    const { base, requests } = await service((response) => {
      response.writeHead(429).end();
    });
    const source = sourceAt(base);
    await expect(source.get({ z: 1, x: 0, y: 0 })).rejects.toMatchObject({ problem: 'refused' });
    await expect(source.get({ z: 1, x: 1, y: 0 })).rejects.toBeInstanceOf(BusyError);
    expect(requests).toHaveLength(1);
  });

  it('knows which tiles exist', () => {
    expect(parseTile('0/0/0')).toEqual({ z: 0, x: 0, y: 0 });
    expect(parseTile('19/524287/524287')).toEqual({ z: 19, x: 524_287, y: 524_287 });
    for (const path of ['0/1/0', '19/524288/0', '20/0/0', '1/0/0/', '01/0/0x', '']) expect(parseTile(path)).toBeNull();
  });
});
