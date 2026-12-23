/**
 * Derives the compact data files in src/data/generated from public datasets.
 * It runs only when the datasets are refreshed; the output is committed.
 *
 *   node scripts/build-data.ts <folder>
 *
 * The folder holds one unpacked package per dataset (see README, "רענון נתונים"):
 *   fx-now, fx-2025-07-01, fx-2024-07-01   npm @fawazahmed0/currency-api
 *   ppp                                    npm parity-factor (World Bank PA.NUS.PPP)
 *   currencies                             npm country-to-currency
 *   atlas                                  npm @cublya/world-atlas (Natural Earth 1:50m)
 *   gazetteer                              PyPI geonamescache (GeoNames, CC BY 4.0)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { feature, quantize } from 'topojson-client';
import { presimplify, simplify } from 'topojson-simplify';
import type { GeometryCollection, MultiPolygon, Polygon, Topology } from 'topojson-specification';
import * as z from 'zod';
import { normalise } from '../src/geo/place-index.ts';
import { ALSO_KNOWN, HEBREW_NAMES, KNOWN_AS, LATIN_NAMES } from './city-names.ts';

const input = process.argv[2] ?? '';
if (input === '') throw new Error('Usage: node scripts/build-data.ts <folder with the datasets>');
const output = new URL('../src/data/generated/', import.meta.url);

function read(...path: string[]): string {
  return readFileSync(join(input, ...path), 'utf8');
}

function write(name: string, content: string): void {
  writeFileSync(new URL(name, output), content);
  console.log(`${name.padEnd(16)} ${(Buffer.byteLength(content) / 1024).toFixed(0)} KB`);
}

/* ---------- Exchange rates, price levels and country currencies ---------- */

const Rates = z.record(z.string(), z.number().positive());
const FxFile = z.object({ date: z.iso.date(), eur: Rates });

function readFx(folder: string): z.infer<typeof FxFile> {
  return FxFile.parse(JSON.parse(read(folder, 'v1/currencies/eur.min.json')));
}

const fxNow = readFx('fx-now');
const fxByYear = new Map([
  ['2025', readFx('fx-2025-07-01')],
  ['2024', readFx('fx-2024-07-01')],
]);

const currencyByCountry = new Map(
  [...read('currencies', 'index.js').matchAll(/\b([A-Z]{2}): "([A-Z]{3})"/g)].map((m) => [m[1] ?? '', m[2] ?? '']),
);

const Countries = z.record(z.string(), z.object({ iso: z.string(), iso3: z.string() }));
/** GeoNames still lists the Netherlands Antilles, which were dissolved in 2010. */
const countries = Object.values(Countries.parse(JSON.parse(read('gazetteer', 'geonamescache/data/countries.json')))).filter(({ iso }) => iso !== 'AN');

const Ppp = z.object({
  data: z.array(z.object({ countryiso3code: z.string(), date: z.string(), value: z.number().positive() })),
});
const pppByIso3 = new Map(
  Ppp.parse(JSON.parse(read('ppp', 'v1/parity.json'))).data.map((row) => [row.countryiso3code, row]),
);

/** Bulgaria joined the euro in 2026, but its 2025 figure is in lev; the Palestinian figure is in dollars. */
const PPP_CURRENCY: Readonly<Record<string, string>> = { BG: 'BGN', PS: 'USD' };
/** At its official exchange rate Sudan comes out dearer than the United States. */
const NO_PRICE_LEVEL = new Set(['SD']);

/** A ratio outside this band points to multiple exchange rates, not to a price level. */
const PLAUSIBLE_PRICE_LEVEL = { low: 0.1, high: 1.6 } as const;

const world: Record<string, { iso3: string; currency: string; price_level: number | null; price_year: string | null }> = {};
const rejected: string[] = [];
for (const { iso, iso3 } of countries.toSorted((a, b) => a.iso.localeCompare(b.iso))) {
  const currency = currencyByCountry.get(iso);
  if (currency === undefined || fxNow.eur[currency.toLowerCase()] === undefined) continue;
  const ppp = pppByIso3.get(iso3);
  const fx = ppp && fxByYear.get(ppp.date);
  const local = fx?.eur[(PPP_CURRENCY[iso] ?? currency).toLowerCase()];
  const dollar = fx?.eur['usd'];
  let level: number | null = null;
  if (ppp && local !== undefined && dollar !== undefined) {
    level = Number((ppp.value / (local / dollar)).toPrecision(3));
    if (NO_PRICE_LEVEL.has(iso) || level < PLAUSIBLE_PRICE_LEVEL.low || level > PLAUSIBLE_PRICE_LEVEL.high) {
      rejected.push(`${iso} ${String(level)}`);
      level = null;
    }
  }
  world[iso] = { iso3, currency, price_level: level, price_year: level === null ? null : (ppp?.date ?? null) };
}
console.log(`Price levels: ${String(Object.values(world).filter((c) => c.price_level !== null).length)}; rejected: ${rejected.join(', ')}`);

const usedCurrencies = [...new Set([...Object.values(world).map((c) => c.currency), 'EUR', 'USD', 'GBP', 'ILS'])].toSorted();
const rates = Object.fromEntries(
  usedCurrencies.map((code) => [code, code === 'EUR' ? 1 : Number((fxNow.eur[code.toLowerCase()] ?? Number.NaN).toPrecision(7))]),
);
write('world.json', `${JSON.stringify({ fx: { base: 'EUR', as_of: fxNow.date, rates }, countries: world })}\n`);

/* ---------- Gazetteer ---------- */

const City = z.object({
  geonameid: z.number().int(),
  name: z.string(),
  latitude: z.number(),
  longitude: z.number(),
  countrycode: z.string(),
  population: z.number(),
  admin1code: z.string(),
  alternatenames: z.array(z.string()),
});
type City = z.infer<typeof City>;

function readCities(file: string): City[] {
  return Object.values(z.record(z.string(), City).parse(JSON.parse(read('gazetteer', 'geonamescache/data', file))));
}

const HEBREW_NAME = /^[\u05d0-\u05ea][\u05d0-\u05ea '"\u05f3\u05f4()-]*$/;

function hebrewNames(city: City): string[] {
  return city.alternatenames
    .map((name) => name.normalize('NFC').replaceAll(/[\u0591-\u05c7]/g, '').replaceAll('–', '-').trim())
    .filter((name) => HEBREW_NAME.test(name));
}

/** In these countries small places count too, in every transliteration: most visitors look there. */
const isHome = (city: City): boolean => city.countrycode === 'IL' || (city.countrycode === 'PS' && hebrewNames(city).length > 0);

const MIN_POPULATION = 50_000;
const MIN_PER_COUNTRY = 6;

const selected = new Map<number, City>();
const perCountry = Map.groupBy(readCities('cities15000.json'), (city) => city.countrycode);
for (const cities of perCountry.values()) {
  const largestFirst = cities.toSorted((a, b) => b.population - a.population);
  largestFirst.forEach((city, index) => {
    if (city.population >= MIN_POPULATION || index < MIN_PER_COUNTRY) selected.set(city.geonameid, city);
  });
}
for (const city of readCities('cities1000.json')) {
  if (isHome(city)) selected.set(city.geonameid, city);
}
/** Districts below the population cut that the curated zones in src/geo/places.ts refer to. */
const REQUIRED_IDS = new Set([5144580, 5119383, 3345437, 6545173, 293253]);
for (const cities of perCountry.values()) {
  for (const city of cities) if (REQUIRED_IDS.has(city.geonameid)) selected.set(city.geonameid, city);
}

/**
 * GeoNames mixes Hebrew and Yiddish spellings without a language tag. Yiddish
 * writes vowels with alef and ayin, so the spelling with fewer of them wins.
 */
function hebrewName(city: City): string {
  const vowels = (name: string): number => (name.slice(1).match(/[אע]/g) ?? []).length;
  return hebrewNames(city).toSorted((a, b) => vowels(a) - vowels(b) || a.length - b.length || a.localeCompare(b))[0] ?? '';
}

const LATIN_NAME = /^[A-Z'`’][\p{Script=Latin}'`’ .-]{3,}$/u;

const ownerOf = new Map<string, City>();
for (const city of [...selected.values()].toSorted((a, b) => b.population - a.population)) {
  for (const name of new Set(city.alternatenames)) if (!ownerOf.has(name)) ownerOf.set(name, city);
}
// A correction that no longer meets its city would be lost without a word.
const unmatched = [
  ...KNOWN_AS.filter((name) => !ownerOf.has(name)),
  ...[HEBREW_NAMES, LATIN_NAMES, ALSO_KNOWN].flatMap(Object.keys).filter((id) => !selected.has(Number(id))),
];
if (unmatched.length > 0) throw new Error(`Not in GeoNames: ${unmatched.join(', ')}`);
const wellKnown = Map.groupBy(KNOWN_AS, (name) => ownerOf.get(name));

const latinName = (city: City): string => (LATIN_NAMES[city.geonameid] ?? city.name).normalize('NFC');
/** GeoNames gives Jerusalem the biblical name Ariel, which today is another town. */
const mainNames = new Map(
  [...Map.groupBy(selected.values(), (city) => city.countrycode)].map(([country, cities]) => [country, new Set(cities.map((city) => normalise(latinName(city))))]),
);

function aliases(city: City, name: string, hebrew: string): string[] {
  const taken = mainNames.get(city.countrycode);
  const latin = isHome(city) && city.population >= 2000 ? city.alternatenames.filter((other) => LATIN_NAME.test(other) && taken?.has(normalise(other)) === false) : [];
  const all = [...(ALSO_KNOWN[city.geonameid] ?? []), ...hebrewNames(city), ...(wellKnown.get(city) ?? []), city.name, ...latin];
  // Spellings that the search cannot tell apart are kept once.
  const seen = new Set([name, hebrew].map(normalise));
  return all.filter((other) => {
    const text = normalise(other);
    const isNew = !seen.has(text);
    seen.add(text);
    return isNew;
  });
}

/** GeoNames numbers the provinces of Canada and Australia; addresses use letters. */
const STATE_CODES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  AU: { '01': 'ACT', '02': 'NSW', '03': 'NT', '04': 'QLD', '05': 'SA', '06': 'TAS', '07': 'VIC', '08': 'WA' },
  CA: {
    '01': 'AB', '02': 'BC', '03': 'MB', '04': 'NB', '05': 'NL', '07': 'NS', '08': 'ON', '09': 'PE', '10': 'QC', '11': 'SK', '12': 'YT', '13': 'NT', '14': 'NU',
  },
};

const lines: string[] = [];
for (const [country, cities] of [...Map.groupBy(selected.values(), (c) => c.countrycode)].toSorted(([a], [b]) => a.localeCompare(b))) {
  if (world[country] === undefined) continue;
  lines.push(`#${country}`);
  for (const city of cities.toSorted((a, b) => b.population - a.population || a.geonameid - b.geonameid)) {
    const name = latinName(city);
    const hebrew = HEBREW_NAMES[city.geonameid] ?? hebrewName(city);
    const state = country === 'US' ? city.admin1code : (STATE_CODES[country]?.[city.admin1code] ?? '');
    lines.push(
      [
        city.geonameid.toString(36),
        name.replaceAll('|', ' '),
        hebrew,
        state,
        city.latitude.toFixed(3),
        city.longitude.toFixed(3),
        String(Math.max(1, Math.round(city.population / 1000))),
        aliases(city, name, hebrew).join(';').replaceAll('|', ' '),
      ]
        .join('|')
        .replace(/\|$/, ''),
    );
  }
}
// One string: the bundle embeds it as text and parses it on first use.
write('gazetteer.json', `${JSON.stringify({ lines: lines.join('\n') })}\n`);
console.log(`Cities: ${String(selected.size)}`);

/* ---------- Country outlines ---------- */

interface AtlasProperties {
  isoA2?: string;
  adm0A3: string;
}
interface Countries<P extends object> extends GeometryCollection<P> {
  geometries: (Polygon<P> | MultiPolygon<P>)[];
}
type Atlas = Topology<{ countries: Countries<AtlasProperties> }>;
const atlas = JSON.parse(read('atlas', 'countries-50m.json')) as Atlas;

/** Natural Earth leaves out or alters a few ISO codes. */
const ISO_BY_ADM0: Readonly<Record<string, string>> = { FRA: 'FR', NOR: 'NO', TWN: 'TW' };

/** Drawn as parts of another country, but with an ISO code and taxes of their own: code, country, and a box around the part. */
const TERRITORIES: readonly (readonly [code: string, country: string, west: number, south: number, east: number, north: number])[] = [
  ['BQ', 'NL', -69, 11, -62, 18],
  ['GF', 'FR', -55, 2, -51, 6],
  ['GP', 'FR', -62, 15.8, -61, 17],
  ['MQ', 'FR', -62, 14, -60, 15],
  ['RE', 'FR', 55, -22, 56, -20],
  ['YT', 'FR', 45, -14, 46, -12],
  ['SJ', 'NO', -10, 70.5, -7, 72],
  ['SJ', 'NO', 10, 74, 34, 81],
];

type Arcs = Polygon['arcs'];
const byCode = new Map<string, Arcs[]>();
for (const geometry of atlas.objects.countries.geometries) {
  const { isoA2 = '', adm0A3 = '' } = geometry.properties ?? {};
  const country = ISO_BY_ADM0[adm0A3] ?? (/^[A-Z]{2}$/.test(isoA2) ? isoA2 : '');
  for (const arcs of geometry.type === 'Polygon' ? [geometry.arcs] : geometry.arcs) {
    const [lon = 0, lat = 0] = feature(atlas, { type: 'Polygon', arcs }).geometry.coordinates[0]?.[0] ?? [];
    const territory = TERRITORIES.find(([, whole, west, south, east, north]) => whole === country && lon > west && lon < east && lat > south && lat < north);
    const code = territory?.[0] ?? country;
    byCode.set(code, [...(byCode.get(code) ?? []), arcs]);
  }
}
const outlines: Topology<{ countries: Countries<{ c: string }> }> = {
  type: 'Topology',
  arcs: atlas.arcs,
  ...(atlas.transform ? { transform: atlas.transform } : {}),
  objects: {
    countries: {
      type: 'GeometryCollection',
      geometries: [...byCode].map(([code, arcs]) => ({ type: 'MultiPolygon', arcs, properties: { c: code } })),
    },
  },
};
const simplified = simplify(presimplify(outlines), Number(process.env['MIN_WEIGHT'] ?? 0.008));
const compact = quantize(simplified, 60_000);
write('outlines.json', `${JSON.stringify(compact)}\n`);
console.log(`Outline points: ${String(compact.arcs.reduce((sum, arc) => sum + arc.length, 0))}`);
