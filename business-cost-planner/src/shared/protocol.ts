import * as z from 'zod';
import { CountryCode, TEXT_LIMITS } from '../engine/schema.ts';

/* What the page and its own server say to each other. Both sides check it. */

export const ADDRESS_QUERY = { min: 3, max: TEXT_LIMITS.label } as const;

export const GeoResult = z.strictObject({
  label: z.string().min(1).max(TEXT_LIMITS.label),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  country: CountryCode.nullable(),
  /** False when the service knows the street but not the building. */
  exact: z.boolean(),
});
export type GeoResult = z.infer<typeof GeoResult>;

export const SearchAnswer = z.strictObject({ results: z.array(GeoResult).max(10) });
export const ReverseAnswer = z.strictObject({ result: GeoResult.nullable() });

/** A service that asks to be credited wherever its data appears. */
export const Credit = z.strictObject({
  text: z.string().min(1).max(100),
  url: z.url({ protocol: /^https$/ }).max(200),
});
export type Credit = z.infer<typeof Credit>;

/** What the server offers. It writes this into a meta tag of the page. */
export const ServerConfig = z.strictObject({
  geocoding: z.boolean(),
  tiles: z.boolean(),
  credits: z.array(Credit).max(4),
});
export type ServerConfig = z.infer<typeof ServerConfig>;
