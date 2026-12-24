import type { PlaceRef } from '../engine/reference.ts';
import { allCities, cityById, type City } from './gazetteer.ts';
import type { LatLon } from './geodesy.ts';
import { countryNames, stateNames, type Area } from './names.ts';
import { centerOf } from './outlines.ts';
import { chainOf, cityLabel, curatedPlaces, placeIdOf } from './places.ts';

export interface PlaceHit extends LatLon {
  readonly id: string;
  readonly scope: PlaceRef['scope'];
  readonly label: string;
  readonly detail: string;
  readonly country: string;
}

export type Words = readonly string[];

interface Name {
  readonly text: string;
  readonly words: Words;
  /** An alias ranks just below the same word as somebody's main name. */
  readonly alias: boolean;
}

/** One place that can be found by name. */
export interface Entry {
  readonly place: LatLon & { readonly id: string; readonly country: string };
  readonly area: Area;
  readonly names: readonly Name[];
  /** The words of all names. */
  readonly words: Words;
  /** Words that narrow the search but do not name the place: country, state, parent city. */
  readonly context: Words;
  readonly weight: number;
}

const SPECIAL_LETTERS: Readonly<Record<string, string>> = {
  ß: 'ss', ø: 'o', ł: 'l', đ: 'd', ı: 'i', æ: 'ae', œ: 'oe', ð: 'd', þ: 'th',
};

/** Case, accents, Hebrew points, quotes and hyphens make no difference to a search. */
export function normalise(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[ßøłđıæœðþ]/g, (letter) => SPECIAL_LETTERS[letter] ?? letter)
    .replace(/['"`´‘’“”׳״]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const wordsOf = (names: readonly string[]): string[] => [...new Set(names.flatMap((name) => normalise(name).split(' ')))].filter((word) => word !== '');

interface Naming {
  readonly main: readonly string[];
  readonly aliases: readonly string[];
}

function entry(place: Entry['place'], { main, aliases }: Naming, context: Words, weight: number, state = ''): Entry {
  const names = new Map<string, Name>();
  for (const [group, alias] of [[main, false], [aliases, true]] as const) {
    for (const text of group.map(normalise)) {
      if (text !== '' && !names.has(text)) names.set(text, { text, words: text.split(' '), alias });
    }
  }
  const all = [...names.values()];
  const area = { country: place.country, state: state === '' ? null : state };
  return { place, area, names: all, words: [...new Set(all.flatMap((name) => name.words))], context, weight };
}

export const isCountry = ({ place }: Entry): boolean => place.id.startsWith('c-');

/** Well-known places outrank gazetteer rows of the same name, which are often districts elsewhere. */
const CURATED_WEIGHT = 7;
/** All American places with data of their own are in New York. */
const CURATED_STATE = 'NY';
/** People and places weigh by order of magnitude: Berlin before Bermuda, Peru before Perth. */
const weightOf = (population: number): number => Math.log10(Math.max(1, population));
/** Visitors read Hebrew, so of two places with one name the nearby one comes first: Arad, Bethlehem. */
const NEARBY = new Set(['IL', 'PS']);
const NEARBY_BONUS = 1.5;

export function buildIndex(countries: readonly string[]): readonly Entry[] {
  // Thousands of cities share a country, so its words are prepared once.
  const contexts = new Map<string, Words>();
  const contextOf = (country: string, state: string): Words => {
    const key = `${country}-${state}`;
    const known = contexts.get(key) ?? wordsOf([...countryNames(country), country, ...stateNames(country, state)]);
    contexts.set(key, known);
    return known;
  };
  const curatedRows = new Set(curatedPlaces().flatMap((place) => place.rows));

  const curated = curatedPlaces().map((place) => {
    const rows = place.rows.map(cityById).filter((city) => city !== null);
    const state = place.country === 'US' ? CURATED_STATE : '';
    const parentNames = chainOf(place.id, place.country)
      .slice(1)
      .flatMap((parent) => [parent.name, ...(curatedPlaces().find((other) => other.id === parent.id)?.aliases ?? [])]);
    return entry(
      place,
      { main: [place.name, ...place.aliases], aliases: rows.flatMap((city) => [city.name, city.hebrew, ...city.aliases]) },
      [...new Set([...wordsOf(parentNames), ...contextOf(place.country, state)])],
      CURATED_WEIGHT,
      state,
    );
  });
  const cities = allCities()
    .filter((city) => !curatedRows.has(city.id))
    .map((city) =>
      entry(
        { id: placeIdOf(city), country: city.country, lat: city.lat, lon: city.lon },
        { main: [city.name, city.hebrew], aliases: city.aliases },
        contextOf(city.country, city.state),
        weightOf(city.population) + (NEARBY.has(city.country) ? NEARBY_BONUS : 0),
        city.state,
      ),
    );
  const urbanPopulation = new Map<string, number>();
  const largestCity = new Map<string, City>();
  for (const city of allCities()) {
    urbanPopulation.set(city.country, (urbanPopulation.get(city.country) ?? 0) + city.population);
    if (city.population > (largestCity.get(city.country)?.population ?? -1)) largestCity.set(city.country, city);
  }
  const wholeCountries = countries.flatMap((code) => {
    // Territories too small for the outlines are represented by their largest city.
    const center = centerOf(code) ?? largestCity.get(code);
    if (!center) return [];
    const place = { id: `c-${code.toLowerCase()}`, country: code, lat: center.lat, lon: center.lon };
    return [entry(place, { main: countryNames(code), aliases: [code] }, [], weightOf(urbanPopulation.get(code) ?? 1))];
  });
  return [...curated, ...wholeCountries, ...cities];
}

/** A place as it is shown to the user. */
export function describe({ place }: Entry): PlaceHit {
  const [own, ...parents] = chainOf(place.id.startsWith('c-') ? null : place.id, place.country);
  if (!own) throw new RangeError(`No such place: ${place.id}`);
  const city = place.id.startsWith('g-') ? cityById(place.id.slice(2)) : null;
  const latin = city && city.name !== cityLabel(city) ? [city.name] : [];
  const state = city && city.state !== '' && parents.length === 1 ? [city.state] : [];
  return {
    id: place.id,
    scope: own.scope,
    label: own.name,
    detail: [...latin, ...state, ...parents.map((parent) => parent.name)].join(', '),
    country: place.country,
    lat: place.lat,
    lon: place.lon,
  };
}
