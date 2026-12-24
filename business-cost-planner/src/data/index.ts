import * as z from 'zod';
import type { Jurisdiction, ReferenceData } from '../engine/reference.ts';
import { CountryCode, CurrencyCode, IsoDate } from '../engine/schema.ts';
import { childrenOf } from '../geo/places.ts';
import rawWorld from './generated/world.json' with { type: 'json' };
import { GERMANY, GERMANY_CONTRIBUTIONS, GERMANY_DATA } from './germany.ts';
import { HINTS } from './hints.ts';
import { ISRAEL, ISRAEL_CONTRIBUTIONS, ISRAEL_DATA } from './israel.ts';
import { SOURCES } from './sources.ts';
import { TRANSFERABLE } from './transferable.ts';
import {
  UNITED_KINGDOM,
  UNITED_KINGDOM_CONTRIBUTIONS,
  UNITED_KINGDOM_DATA,
  UNITED_KINGDOM_RATES,
} from './united-kingdom.ts';
import { UNITED_STATES, UNITED_STATES_CONTRIBUTIONS, UNITED_STATES_DATA } from './united-states.ts';
import { WORLD_DATA, genericJurisdiction } from './world.ts';

const World = z.object({
  fx: z.object({ base: CurrencyCode, as_of: IsoDate, rates: z.record(CurrencyCode, z.number().positive()) }),
  countries: z.record(
    CountryCode,
    z.object({
      iso3: z.string(),
      currency: CurrencyCode,
      price_level: z.number().positive().nullable(),
      price_year: z.string().nullable(),
    }),
  ),
});
const world = World.parse(rawWorld);

const PROFILES: Readonly<Record<string, Jurisdiction>> = {
  IL: ISRAEL,
  GB: UNITED_KINGDOM,
  DE: GERMANY,
  US: UNITED_STATES,
};

export const REFERENCE: ReferenceData = {
  sources: SOURCES,
  data: [...ISRAEL_DATA, ...UNITED_KINGDOM_DATA, ...GERMANY_DATA, ...UNITED_STATES_DATA, ...WORLD_DATA],
  transferable: TRANSFERABLE,
  contributions: [
    ...ISRAEL_CONTRIBUTIONS,
    ...UNITED_KINGDOM_CONTRIBUTIONS,
    ...GERMANY_CONTRIBUTIONS,
    ...UNITED_STATES_CONTRIBUTIONS,
  ],
  rent_based_taxes: UNITED_KINGDOM_RATES,
  hints: HINTS,
  countries: world.countries,
  fx: world.fx,
  jurisdiction: (country) => PROFILES[country] ?? genericJurisdiction(country),
  children: childrenOf,
};

/** Countries with a local profile; elsewhere most lines fall back to transferred ranges or stay empty. */
export const PROFILED_COUNTRIES: readonly string[] = Object.keys(PROFILES);
export const COUNTRY_CODES: readonly string[] = Object.keys(world.countries);
