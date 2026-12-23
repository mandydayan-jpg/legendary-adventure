import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { readConfig } from '../../server/config.ts';
import { BusyError, createCache, createLimiter, createPacer, visitorKey } from '../../server/limits.ts';

function clock(start = 0) {
  let time = start;
  return {
    now: () => time,
    advance: (milliseconds: number) => {
      time += milliseconds;
    },
  };
}

describe('limiter', () => {
  it('allows a burst, then a steady rate', () => {
    const time = clock();
    const limiter = createLimiter({ burst: 3, perMinute: 6 }, time.now);
    expect([1, 2, 3].map(() => limiter.take('a'))).toEqual([0, 0, 0]);
    expect(limiter.take('a')).toBe(10);
    time.advance(9_000);
    expect(limiter.take('a')).toBe(1);
    time.advance(1_000);
    expect(limiter.take('a')).toBe(0);
    expect(limiter.take('b')).toBe(0);
  });

  it('never lets more through than the burst plus the rate', async () => {
    await fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 5_000 }), { maxLength: 200 }), (pauses) => {
        const time = clock();
        const limiter = createLimiter({ burst: 5, perMinute: 60 }, time.now);
        let allowed = 0;
        for (const pause of pauses) {
          time.advance(pause);
          if (limiter.take('a') === 0) allowed += 1;
        }
        expect(allowed).toBeLessThanOrEqual(5 + time.now() / 1000 + 1e-6);
      }),
    );
  });

  it('forgets idle visitors instead of growing without end', () => {
    const limiter = createLimiter({ burst: 1, perMinute: 1 }, () => 0);
    limiter.take('first');
    expect(limiter.take('first')).toBeGreaterThan(0);
    for (let index = 0; index < 10_000; index += 1) limiter.take(`visitor ${String(index)}`);
    expect(limiter.take('first')).toBe(0);
  });
});

describe('visitor key', () => {
  it.each([
    ['203.0.113.7', '203.0.113.7'],
    ['::ffff:203.0.113.7', '203.0.113.7'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
    ['2001:0db8:0001:0002::1', '2001:db8:1:2::/64'],
    ['2001:DB8:1:2:ffff:ffff:ffff:ffff', '2001:db8:1:2::/64'],
    ['fe80::1%eth0', 'fe80:0:0:0::/64'],
    ['::1', '0:0:0:0::/64'],
    ['', 'unknown'],
    ['<script>', 'unknown'],
  ])('%s', (address, key) => {
    expect(visitorKey(address)).toBe(key);
  });
});

describe('pacer', () => {
  it('refuses when the line is full and after a pause', async () => {
    const time = clock();
    const pacer = createPacer({ intervalMs: 20, maxWaiting: 1 }, time.now);
    const run = () => pacer.run(() => Promise.resolve('done'));
    const first = run();
    const second = run();
    await expect(run()).rejects.toBeInstanceOf(BusyError);
    expect(await Promise.all([first, second])).toEqual(['done', 'done']);
    pacer.pause(5_000);
    await expect(run()).rejects.toMatchObject({ retryAfterSeconds: 5 });
    time.advance(5_001);
    expect(await run()).toBe('done');
  });

  it('a pause also stops the tasks that are already in line', async () => {
    const pacer = createPacer({ intervalMs: 20, maxWaiting: 5 });
    let runs = 0;
    const task = () => {
      runs += 1;
      pacer.pause(5_000);
      return Promise.resolve();
    };
    const outcomes = await Promise.allSettled([pacer.run(task), pacer.run(task), pacer.run(task)]);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(['fulfilled', 'rejected', 'rejected']);
    expect(runs).toBe(1);
  });
});

describe('cache', () => {
  it('expires, and drops what was not used for longest', () => {
    const time = clock();
    const cache = createCache<string>({ ttlMs: 100, capacity: 2 }, time.now);
    cache.set('a', 'A');
    cache.set('b', 'B');
    expect(cache.get('a')).toBe('A');
    cache.set('c', 'C');
    expect([cache.get('a'), cache.get('b'), cache.get('c')]).toEqual(['A', undefined, 'C']);
    time.advance(100);
    expect(cache.get('a')).toBeUndefined();
  });

  it('stays within its capacity by weight', async () => {
    await fc.assert(
      fc.property(fc.array(fc.tuple(fc.constantFrom('a', 'b', 'c', 'd', 'e'), fc.nat(12))), (writes) => {
        const cache = createCache<number>({ ttlMs: 1000, capacity: 10, weigh: (value) => value }, () => 0);
        for (const [key, value] of writes) {
          cache.set(key, value);
          expect(cache.get(key)).toBe(value > 10 ? undefined : value);
        }
        const kept = ['a', 'b', 'c', 'd', 'e'].map((key) => cache.get(key) ?? 0);
        expect(kept.reduce((sum, value) => sum + value, 0)).toBeLessThanOrEqual(10);
      }),
    );
  });
});

describe('configuration', () => {
  const problems = (variables: Record<string, string>): readonly string[] => {
    const result = readConfig(variables);
    return result.ok ? [] : result.problems;
  };

  it('works without any settings: local, and without outside services', () => {
    expect(readConfig({ PORT: '', GEOCODER: ' ' })).toEqual({
      ok: true,
      config: { port: 8080, host: '127.0.0.1', allowedHosts: ['localhost', '127.0.0.1', '[::1]'], trustedProxies: 0, geocoder: null, tiles: null, credits: [] },
    });
  });

  it('knows the services and credits them', () => {
    const result = readConfig({
      GEOCODER: 'locationiq',
      GEOCODER_KEY: 'pk.1',
      USER_AGENT: 'planner/1.0 (ops@example.com)',
      TILES_URL: 'https://tiles.example/{z}/{x}/{y}.png?key=abc',
      TILES_CREDIT: 'Tiles Inc',
      TILES_CREDIT_URL: 'https://tiles.example/about',
      ALLOWED_HOSTS: 'Planner.example, www.planner.example',
    });
    expect(result).toMatchObject({
      ok: true,
      config: {
        allowedHosts: ['planner.example', 'www.planner.example'],
        geocoder: { baseUrl: 'https://eu1.locationiq.com/v1', key: 'pk.1' },
        tiles: { template: 'https://tiles.example/{z}/{x}/{y}.png?key=abc' },
      },
    });
    expect(result.ok && result.config.credits.map((credit) => credit.text)).toEqual(['© OpenStreetMap contributors', 'LocationIQ', 'Tiles Inc']);
  });

  it('allows the public Nominatim server at most one request per second', () => {
    const result = readConfig({ GEOCODER: 'nominatim', USER_AGENT: 'planner/1.0 (ops@example.com)' });
    expect(result.ok && (result.config.geocoder?.intervalMs ?? 0)).toBeGreaterThanOrEqual(1000);
  });

  it('explains what is missing', () => {
    expect(problems({ GEOCODER: 'locationiq' })).toHaveLength(2);
    expect(problems({ GEOCODER: 'nominatim' })[0]).toMatch(/^USER_AGENT /);
    expect(problems({ GEOCODER: 'other' })[0]).toMatch(/^GEOCODER /);
    expect(problems({ PORT: '99999' })[0]).toMatch(/^PORT /);
    expect(problems({ PORT: '80 80' })[0]).toMatch(/^PORT /);
    const tiles = { USER_AGENT: 'planner/1.0 (ops@example.com)', TILES_CREDIT: 'x', TILES_CREDIT_URL: 'https://x.example' };
    expect(problems({ ...tiles, TILES_URL: 'https://tiles.example/{z}/{x}.png' })).toEqual(['TILES_URL must contain {z}, {x} and {y}']);
    expect(problems({ ...tiles, TILES_URL: 'http://tiles.example/{z}/{x}/{y}.png' })).toEqual(['TILES_URL must be an https:// address']);
  });

  it('refuses unsafe addresses and never repeats a value', () => {
    const secret = 'super-secret-key';
    for (const url of [`http://geo.example/?k=${secret}`, `file:///etc/${secret}`, `javascript:${secret}`, secret]) {
      const found = problems({ GEOCODER: 'nominatim', USER_AGENT: 'planner/1.0 (ops)', GEOCODER_URL: url });
      expect(found).toEqual(['GEOCODER_URL must be an https:// address']);
    }
    expect(problems({ GEOCODER: secret, USER_AGENT: `${secret}\r\nX-Evil: 1` }).join(' ')).not.toContain(secret);
  });
});
