import * as z from 'zod';
import { cleanText } from '../src/engine/schema.ts';
import { ADDRESS_QUERY, type GeoResult } from '../src/shared/protocol.ts';
import { REFUSED_PAUSE_MS, createCache, createPacer, type Cache, type Pacer } from './limits.ts';
import { UpstreamError, requestUpstream } from './upstream.ts';

export type Provider = 'nominatim' | 'locationiq';

export interface GeocoderOptions {
  readonly provider: Provider;
  /** Without a trailing slash. */
  readonly baseUrl: string;
  /** Stays on the server. */
  readonly key: string | null;
  readonly agent: string;
  readonly intervalMs: number;
  readonly timeoutMs?: number;
}

export interface Geocoder {
  readonly search: (query: string) => Promise<readonly GeoResult[]>;
  readonly reverse: (lat: number, lon: number) => Promise<GeoResult | null>;
}

const DAY_MS = 86_400_000;
const MAX_ANSWER_BYTES = 256 * 1024;
const MAX_RESULTS = 6;

/* ---------- What the service sends ---------- */

const optionalText = z.string().trim().min(1).optional().catch(undefined);
const Coordinate = z.union([z.number(), z.string().regex(/^-?\d{1,3}(\.\d{1,20})?$/).transform(Number)]);
const ServicePlace = z.object({
  lat: Coordinate.pipe(z.number().min(-90).max(90)),
  lon: Coordinate.pipe(z.number().min(-180).max(180)),
  display_name: z.string(),
  name: optionalText,
  /** Nominatim's level of detail: 26 is a street, 30 a building or a business. */
  place_rank: z.number().optional().catch(undefined),
  address: z
    .object({
      house_number: optionalText,
      road: optionalText,
      pedestrian: optionalText,
      city: optionalText,
      town: optionalText,
      village: optionalText,
      municipality: optionalText,
      country: optionalText,
      country_code: optionalText,
    })
    .optional()
    .catch(undefined),
});
type ServicePlace = z.infer<typeof ServicePlace>;

const BUILDING_RANK = 30;

/** Null for whole districts and cities, which the page finds by itself, and for anything malformed. */
function toResult(value: unknown): GeoResult | null {
  const parsed = ServicePlace.safeParse(value);
  if (!parsed.success) return null;
  const { lat, lon, display_name: fullText, name, place_rank: rank = 0, address = {} } = parsed.data;
  const road = address.road ?? address.pedestrian;
  const exact = address.house_number !== undefined || rank >= BUILDING_RANK;
  if (!exact && road === undefined) return null;

  const label = cleanText(describe({ address, road, name }) ?? fullText, ADDRESS_QUERY.max);
  if (label === '') return null;
  const country = address.country_code?.toUpperCase() ?? '';
  return { label, lat, lon, country: /^[A-Z]{2}$/.test(country) ? country : null, exact };
}

/** `הרצל 10, תל אביב-יפו, ישראל`: the full text of the service also lists districts and postcodes. */
function describe({ address = {}, road, name }: Pick<ServicePlace, 'address' | 'name'> & { readonly road: string | undefined }): string | null {
  const town = address.city ?? address.town ?? address.village ?? address.municipality;
  if (road === undefined || town === undefined) return null;
  const street = [road, address.house_number].filter((part) => part !== undefined).join(' ');
  const business = name === road || name === address.house_number ? undefined : name;
  return [business, street, town, address.country].filter((part) => part !== undefined).join(', ');
}

/* ---------- Asking ---------- */

function buildUrl({ provider, baseUrl, key }: GeocoderOptions, path: 'search' | 'reverse', query: Readonly<Record<string, string>>): URL {
  const url = new URL(`${baseUrl}/${path}`);
  url.search = new URLSearchParams({
    ...query,
    format: provider === 'nominatim' ? 'jsonv2' : 'json',
    addressdetails: '1',
    'accept-language': 'he,en',
    ...(key === null ? {} : { key }),
  }).toString();
  return url;
}

export function createGeocoder(
  options: GeocoderOptions,
  pacer: Pacer = createPacer({ intervalMs: options.intervalMs, maxWaiting: 5 }),
  cache: Cache<readonly GeoResult[]> = createCache({ ttlMs: DAY_MS, capacity: 5000 }),
): Geocoder {
  /** Two visitors who ask for the same thing at once share one request. */
  const pending = new Map<string, Promise<readonly GeoResult[]>>();

  async function ask(url: URL): Promise<readonly GeoResult[]> {
    const { status, body } = await requestUpstream({
      url,
      agent: options.agent,
      types: ['application/json'],
      maxBytes: MAX_ANSWER_BYTES,
      timeoutMs: options.timeoutMs ?? 6000,
    });
    // LocationIQ says this when nothing matches. From Nominatim it means a wrong address in the settings.
    if (status === 404 && options.provider === 'locationiq') return [];
    if (status === 401 || status === 403 || status === 429) {
      pacer.pause(REFUSED_PAUSE_MS);
      throw new UpstreamError('refused');
    }
    if (status !== 200) throw new UpstreamError('bad_answer');
    let answer: unknown;
    try {
      answer = JSON.parse(body.toString('utf8'));
    } catch {
      throw new UpstreamError('bad_answer');
    }
    const places: readonly unknown[] = Array.isArray(answer) ? answer : [answer];
    const results = places.map(toResult).filter((result) => result !== null);
    // A long street comes back in several pieces with one name; the first is the best match.
    return results.filter(({ label }, index) => results.findIndex((other) => other.label === label) === index).slice(0, MAX_RESULTS);
  }

  async function cached(key: string, url: URL): Promise<readonly GeoResult[]> {
    const known = cache.get(key);
    if (known) return known;
    const running = pending.get(key) ?? pacer.run(() => ask(url));
    pending.set(key, running);
    try {
      const results = await running;
      cache.set(key, results);
      return results;
    } finally {
      pending.delete(key);
    }
  }

  return {
    search: (query) => cached(`search ${query.toLowerCase()}`, buildUrl(options, 'search', { q: query, limit: String(MAX_RESULTS) })),
    async reverse(lat, lon) {
      // Five decimals are about a metre, so taps on the same doorstep share an answer.
      const [north, east] = [lat.toFixed(5), lon.toFixed(5)];
      const [nearest = null] = await cached(`reverse ${north} ${east}`, buildUrl(options, 'reverse', { lat: north, lon: east, zoom: '18' }));
      return nearest;
    },
  };
}
