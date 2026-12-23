import { REFUSED_PAUSE_MS, createCache, createPacer, type Cache, type Pacer } from './limits.ts';
import { UpstreamError, requestUpstream } from './upstream.ts';

export interface Tile {
  readonly z: number;
  readonly x: number;
  readonly y: number;
}
export interface TileImage {
  readonly type: string;
  readonly body: Buffer;
}
export interface TileSource {
  readonly get: (tile: Tile) => Promise<TileImage | null>;
}

export interface TileOptions {
  /** `https://host/{z}/{x}/{y}.png?key=…`, set by whoever runs the server. */
  readonly template: string;
  readonly agent: string;
  readonly timeoutMs?: number;
}

const MAX_TILE_ZOOM = 19;
const WEEK_MS = 7 * 86_400_000;
const MAX_TILE_BYTES = 512 * 1024;
const CACHE_BYTES = 64 * 1024 * 1024;
/** Raster images only: an SVG could carry a script. */
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

/** Reads `12/2445/1658`. Null when the tile does not exist in the grid. */
export function parseTile(path: string): Tile | null {
  const match = /^(\d{1,2})\/(\d{1,7})\/(\d{1,7})$/.exec(path);
  if (!match) return null;
  const [z = 0, x = 0, y = 0] = match.slice(1).map(Number);
  const side = 2 ** z;
  return z <= MAX_TILE_ZOOM && x < side && y < side ? { z, x, y } : null;
}

export function createTileSource(
  { template, agent, timeoutMs = 8000 }: TileOptions,
  pacer: Pacer = createPacer({ intervalMs: 20, maxWaiting: 200 }),
  cache: Cache<TileImage> = createCache({ ttlMs: WEEK_MS, capacity: CACHE_BYTES, weigh: ({ body }) => body.byteLength }),
): TileSource {
  return {
    async get({ z, x, y }) {
      const key = `${String(z)}/${String(x)}/${String(y)}`;
      const known = cache.get(key);
      if (known) return known;
      const url = new URL(template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)));
      const { status, type, body } = await pacer.run(() => requestUpstream({ url, agent, types: IMAGE_TYPES, maxBytes: MAX_TILE_BYTES, timeoutMs }));
      if (status === 404) return null;
      // Some providers answer 403 for a single tile outside their coverage, so that one does not stop the rest.
      if (status === 401 || status === 429) pacer.pause(REFUSED_PAUSE_MS);
      if (status !== 200) throw new UpstreamError('refused');
      const image = { type, body };
      cache.set(key, image);
      return image;
    },
  };
}
