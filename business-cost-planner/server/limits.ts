import { isIP } from 'node:net';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';

export type Clock = () => number;
/** Unlike Date.now, it never jumps when the system clock is corrected. */
export const monotonic: Clock = () => performance.now();

/* ---------- Per visitor ---------- */

/** Idle visitors are forgotten first, so the table cannot grow without end. */
const MAX_VISITORS = 10_000;

export interface Limiter {
  /** Takes one request from the visitor's allowance. Returns 0, or the seconds to wait when it is used up. */
  readonly take: (visitor: string) => number;
}

/** A token bucket: a short burst is fine, and then a steady rate. */
export function createLimiter({ burst, perMinute }: { readonly burst: number; readonly perMinute: number }, now: Clock = monotonic): Limiter {
  const buckets = new Map<string, { readonly tokens: number; readonly at: number }>();
  return {
    take(visitor) {
      const time = now();
      const known = buckets.get(visitor);
      const tokens = known ? Math.min(burst, known.tokens + ((time - known.at) / 60_000) * perMinute) : burst;
      // A token that is full but for a rounding error counts.
      const allowed = tokens >= 1 - 1e-9;
      // A map keeps insertion order, so re-inserting puts the visitor behind all idle ones.
      buckets.delete(visitor);
      buckets.set(visitor, { tokens: allowed ? Math.max(0, tokens - 1) : tokens, at: time });
      const [oldest] = buckets.keys();
      if (buckets.size > MAX_VISITORS && oldest !== undefined) buckets.delete(oldest);
      // Rounded to milliseconds first, or a floating-point remainder would add a whole second.
      return allowed ? 0 : Math.max(1, Math.ceil(Math.round(((1 - tokens) / perMinute) * 60_000) / 1000));
    },
  };
}

/**
 * The key a visitor is counted under. One IPv6 customer holds at least a /64
 * network, so counting single addresses would let them start over at will.
 */
export function visitorKey(address: string): string {
  const plain = address.replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '');
  const version = isIP(plain);
  if (version === 0) return 'unknown';
  if (version === 4) return plain;
  const [head = '', tail] = plain.toLowerCase().split('::');
  const groups = head.split(':').filter((group) => group !== '');
  const after = (tail ?? '').split(':').filter((group) => group !== '');
  const zeros = tail === undefined ? 0 : 8 - groups.length - after.length;
  const network = [...groups, ...Array<string>(zeros).fill('0'), ...after].slice(0, 4);
  return `${network.map((group) => Number.parseInt(group, 16).toString(16)).join(':')}::/64`;
}

/* ---------- For the whole server ---------- */

/** How long to stay away from a service that refused us. */
export const REFUSED_PAUSE_MS = 60_000;

export class BusyError extends Error {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super('Too many requests are waiting');
    this.name = 'BusyError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface Pacer {
  /** Runs the task in its turn. Throws BusyError when the line is full. */
  readonly run: <T>(task: () => Promise<T>) => Promise<T>;
  /** Refuses everything for a while, after the service asked us to stop. */
  readonly pause: (milliseconds: number) => void;
}

/** Starts tasks at a fixed distance from each other, because providers limit the application as a whole. */
export function createPacer({ intervalMs, maxWaiting }: { readonly intervalMs: number; readonly maxWaiting: number }, now: Clock = monotonic): Pacer {
  let nextStart = 0;
  let pausedUntil = 0;
  const refuseWhilePaused = (): void => {
    const left = pausedUntil - now();
    if (left > 0) throw new BusyError(Math.ceil(left / 1000));
  };
  return {
    async run(task) {
      refuseWhilePaused();
      const time = now();
      const start = Math.max(time, nextStart);
      if (start - time > maxWaiting * intervalMs) throw new BusyError(Math.ceil((start - time) / 1000));
      nextStart = start + intervalMs;
      if (start > time) {
        await delay(start - time);
        // The service may have asked us to stop while this task was in line.
        refuseWhilePaused();
      }
      return task();
    },
    pause(milliseconds) {
      pausedUntil = Math.max(pausedUntil, now() + milliseconds);
    },
  };
}

/* ---------- Cache ---------- */

export interface Cache<T> {
  readonly get: (key: string) => T | undefined;
  readonly set: (key: string, value: T) => void;
}

interface CacheOptions<T> {
  readonly ttlMs: number;
  /** Total weight to keep; the least recently used entries leave first. */
  readonly capacity: number;
  /** By default every entry weighs one. */
  readonly weigh?: (value: T) => number;
}

export function createCache<T>({ ttlMs, capacity, weigh = () => 1 }: CacheOptions<T>, now: Clock = monotonic): Cache<T> {
  const entries = new Map<string, { readonly value: T; readonly expires: number; readonly weight: number }>();
  let total = 0;
  const remove = (key: string): void => {
    total -= entries.get(key)?.weight ?? 0;
    entries.delete(key);
  };
  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (entry.expires <= now()) {
        remove(key);
        return undefined;
      }
      entries.delete(key);
      entries.set(key, entry);
      return entry.value;
    },
    set(key, value) {
      remove(key);
      const weight = weigh(value);
      if (weight > capacity) return;
      entries.set(key, { value, expires: now() + ttlMs, weight });
      total += weight;
      for (const oldest of entries.keys()) {
        if (total <= capacity) break;
        remove(oldest);
      }
    },
  };
}
