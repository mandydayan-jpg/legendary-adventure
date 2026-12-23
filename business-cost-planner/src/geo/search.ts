import type { PlaceRef } from '../engine/reference.ts';
import { allCities, cityById, type City } from './gazetteer.ts';
import type { LatLon } from './geodesy.ts';
import { centerOf } from './outlines.ts';
import { chainOf, cityLabel, countryNames, curatedPlaces, placeIdOf } from './places.ts';

export interface PlaceHit extends LatLon {
  readonly id: string;
  readonly scope: PlaceRef['scope'];
  readonly label: string;
  readonly detail: string;
  readonly country: string;
}

interface Entry {
  readonly place: LatLon & { readonly id: string; readonly country: string };
  /** Every name of the place, normalised. */
  readonly names: readonly string[];
  readonly words: readonly string[];
  /** Words that narrow the search but do not name the place: country, state, parent city. */
  readonly context: readonly string[];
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

const wordsOf = (names: readonly string[]): string[] => [...new Set(names.flatMap((name) => name.split(' ')))];

function entry(place: Entry['place'], names: readonly string[], context: readonly string[], weight: number): Entry {
  const clean = [...new Set(names.map(normalise).filter((name) => name !== ''))];
  return { place, names: clean, words: wordsOf(clean), context, weight };
}

/** Well-known places outrank gazetteer rows of the same name, which are often districts elsewhere. */
const CURATED_WEIGHT = 7;
/** People and places weigh by order of magnitude: Berlin before Bermuda, Peru before Perth. */
const weightOf = (population: number): number => Math.log10(Math.max(1, population));

function buildIndex(countries: readonly string[]): readonly Entry[] {
  // Thousands of cities share a country, so its words are prepared once.
  const contexts = new Map<string, readonly string[]>();
  const contextOf = (country: string, state: string): readonly string[] => {
    const key = `${country}-${state}`;
    const known = contexts.get(key) ?? wordsOf([...countryNames(country), state].map(normalise));
    contexts.set(key, known);
    return known;
  };
  const curatedRows = new Set(curatedPlaces().flatMap((place) => place.rows));

  const curated = curatedPlaces().map((place) => {
    const rows = place.rows.map(cityById).filter((city) => city !== null);
    const parents = chainOf(place.id, place.country).slice(1);
    const parentNames = parents.flatMap((parent) => {
      const known = curatedPlaces().find((other) => other.id === parent.id);
      return [parent.name, ...(known?.aliases ?? [])];
    });
    return entry(
      place,
      [place.name, ...place.aliases, ...rows.flatMap((city) => [city.name, city.hebrew])],
      wordsOf([...parentNames, ...countryNames(place.country)].map(normalise)),
      CURATED_WEIGHT,
    );
  });
  const cities = allCities()
    .filter((city) => !curatedRows.has(city.id))
    .map((city: City) =>
      entry(
        { id: placeIdOf(city), country: city.country, lat: city.lat, lon: city.lon },
        [city.name, city.hebrew],
        contextOf(city.country, city.state),
        weightOf(city.population),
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
    return [entry(place, countryNames(code), [], weightOf(urbanPopulation.get(code) ?? 1))];
  });
  return [...curated, ...wholeCountries, ...cities];
}

function describe(place: Entry['place']): PlaceHit {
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

export interface PlaceSearch {
  /** Best matches for a half-typed name, best first. */
  readonly search: (query: string, limit?: number) => readonly PlaceHit[];
  /** The place a free-text address ends with: `12 Baker Street, London`. */
  readonly placeInAddress: (address: string) => PlaceHit | null;
}

export function createPlaceSearch(countries: readonly string[]): PlaceSearch {
  let index: readonly Entry[] | undefined;
  const entries = (): readonly Entry[] => (index ??= buildIndex(countries));

  function search(query: string, limit = 8): readonly PlaceHit[] {
    const text = normalise(query);
    if (text === '') return [];
    const tokens = text.split(' ');
    const scored: { entry: Entry; score: number }[] = [];
    for (const candidate of entries()) {
      const inName = tokens.filter((token) => candidate.words.some((word) => word.startsWith(token)));
      if (inName.length === 0) continue;
      const rest = tokens.filter((token) => !inName.includes(token));
      if (!rest.every((token) => candidate.context.some((word) => word.startsWith(token)))) continue;
      let match = 0;
      if (candidate.names.includes(text)) match = 30;
      else if (candidate.names.some((name) => name.startsWith(text))) match = 20;
      else if (rest.length === 0) match = 10;
      else if (inName.some((token) => candidate.words.includes(token))) match = 12;
      scored.push({ entry: candidate, score: match + candidate.weight });
    }
    return scored
      .toSorted((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((item) => describe(item.entry.place));
  }

  /** Every word must match in full, and one of the place's names must be there completely. */
  function exact(text: string): PlaceHit | null {
    const tokens = text.split(' ');
    let best: Entry | null = null;
    for (const candidate of entries()) {
      if (best && candidate.weight <= best.weight) continue;
      const name = candidate.names.find((option) => option.split(' ').every((word) => tokens.includes(word)));
      if (name === undefined) continue;
      const nameWords = name.split(' ');
      if (tokens.every((token) => nameWords.includes(token) || candidate.context.includes(token))) best = candidate;
    }
    return best && describe(best.place);
  }

  function placeInAddress(address: string): PlaceHit | null {
    const parts = address.split(/[,\n;]/).map(normalise).filter((part) => part !== '');
    for (let start = 1; start < parts.length; start += 1) {
      const hit = exact(parts.slice(start).join(' '));
      if (hit) return hit;
    }
    // A postcode may stand between the street and the city, so the parts are also tried one by one.
    for (const part of parts.slice(1)) {
      const hit = exact(part.replace(/\b[\p{L}\p{N}]*\d[\p{L}\p{N}]*\b/gu, '').replaceAll(/ +/g, ' ').trim());
      if (hit) return hit;
    }
    const tokens = parts.join(' ').split(' ');
    for (let start = 1; start < tokens.length; start += 1) {
      const hit = exact(tokens.slice(start).join(' '));
      if (hit) return hit;
    }
    return null;
  }

  return { search, placeInAddress };
}
