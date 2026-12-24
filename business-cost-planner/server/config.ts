import * as z from 'zod';
import type { Credit } from '../src/shared/protocol.ts';
import type { GeocoderOptions } from './geocoder.ts';
import type { TileOptions } from './tiles.ts';

/* Everything the operator can set. See .env.example. */

const httpsUrl = z.url({ protocol: /^https$/, error: 'must be an https:// address' });
const text = z.string().min(1);
/** Goes into an HTTP header, so printable ASCII only. */
const agent = z.string().regex(/^[\x20-\x7e]{8,200}$/, 'must be 8 to 200 plain characters');

const Environment = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65_535).default(8080),
    HOST: text.default('127.0.0.1'),
    ALLOWED_HOSTS: text.default('localhost,127.0.0.1,[::1]'),
    TRUSTED_PROXIES: z.coerce.number().int().min(0).max(5).default(0),
    GEOCODER: z.enum(['none', 'nominatim', 'locationiq']).default('none'),
    GEOCODER_URL: httpsUrl.optional(),
    GEOCODER_KEY: text.optional(),
    USER_AGENT: agent.optional(),
    TILES_URL: httpsUrl.optional(),
    TILES_CREDIT: z.string().min(1).max(100).optional(),
    TILES_CREDIT_URL: httpsUrl.optional(),
  })
  .superRefine((env, context) => {
    const need = (name: string, message: string): void => {
      context.addIssue({ code: 'custom', path: [name], message });
    };
    if (env.GEOCODER === 'locationiq' && env.GEOCODER_KEY === undefined) need('GEOCODER_KEY', 'is required for LocationIQ');
    if ((env.GEOCODER !== 'none' || env.TILES_URL !== undefined) && env.USER_AGENT === undefined) {
      need('USER_AGENT', 'must name your application and a way to reach you; the services require it');
    }
    if (env.TILES_URL === undefined) return;
    // Zod keeps the text as typed, so the placeholders survive the URL check.
    if (!['{z}', '{x}', '{y}'].every((part) => env.TILES_URL?.includes(part))) need('TILES_URL', 'must contain {z}, {x} and {y}');
    if (env.TILES_CREDIT === undefined) need('TILES_CREDIT', 'is required: map providers must be credited');
    if (env.TILES_CREDIT_URL === undefined) need('TILES_CREDIT_URL', 'is required: map providers must be credited');
  });

export interface Config {
  readonly port: number;
  readonly host: string;
  readonly allowedHosts: readonly string[];
  /** How many proxies of our own stand in front and append to X-Forwarded-For. */
  readonly trustedProxies: number;
  readonly geocoder: GeocoderOptions | null;
  readonly tiles: TileOptions | null;
  readonly credits: readonly Credit[];
}

const OSM: Credit = { text: '© OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright' };
const LOCATIONIQ: Credit = { text: 'LocationIQ', url: 'https://locationiq.com/' };

/** The public Nominatim server allows one request per second for the whole application. */
const SERVICES = {
  nominatim: { baseUrl: 'https://nominatim.openstreetmap.org', intervalMs: 1100, credits: [OSM] },
  locationiq: { baseUrl: 'https://eu1.locationiq.com/v1', intervalMs: 550, credits: [OSM, LOCATIONIQ] },
} as const;

export type ConfigResult = { readonly ok: true; readonly config: Config } | { readonly ok: false; readonly problems: readonly string[] };

/** The problems name the variable and never repeat its value, which may be a key. */
export function readConfig(variables: Readonly<Record<string, string | undefined>>): ConfigResult {
  // An empty line in the .env file means "not set".
  const set = Object.fromEntries(Object.entries(variables).filter(([, value]) => value !== undefined && value.trim() !== ''));
  const parsed = Environment.safeParse(set);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map((issue) => `${issue.path.join('.')} ${issue.message}`) };

  const env = parsed.data;
  const service = env.GEOCODER === 'none' ? null : SERVICES[env.GEOCODER];
  const userAgent = env.USER_AGENT ?? '';
  const tileCredit = env.TILES_CREDIT !== undefined && env.TILES_CREDIT_URL !== undefined ? [{ text: env.TILES_CREDIT, url: env.TILES_CREDIT_URL }] : [];
  const credits = [...(service?.credits ?? []), ...(env.TILES_URL === undefined ? [] : tileCredit)];
  return {
    ok: true,
    config: {
      port: env.PORT,
      host: env.HOST,
      allowedHosts: env.ALLOWED_HOSTS.split(',').map((name) => name.trim().toLowerCase()).filter((name) => name !== ''),
      trustedProxies: env.TRUSTED_PROXIES,
      geocoder:
        env.GEOCODER === 'none' || service === null
          ? null
          : {
              provider: env.GEOCODER,
              baseUrl: (env.GEOCODER_URL ?? service.baseUrl).replace(/\/+$/, ''),
              key: env.GEOCODER_KEY ?? null,
              agent: userAgent,
              intervalMs: service.intervalMs,
            },
      tiles: env.TILES_URL === undefined ? null : { template: env.TILES_URL, agent: userAgent },
      credits: [...new Map(credits.map((credit) => [credit.url, credit])).values()],
    },
  };
}
