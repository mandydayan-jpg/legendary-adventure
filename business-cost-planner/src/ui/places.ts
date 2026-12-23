import { COUNTRY_CODES } from '../data/index.ts';
import type { LocationSelection } from '../engine/schema.ts';
import type { LatLon } from '../geo/geodesy.ts';
import { parseCoordinates } from '../geo/parse.ts';
import { chainOf } from '../geo/places.ts';
import type { PlaceHit } from '../geo/place-index.ts';
import { createPlaceSearch } from '../geo/search.ts';
import { selectPlace, selectPoint, selectTypedAddress } from '../geo/selection.ts';
import { ADDRESS_QUERY, type GeoResult } from '../shared/protocol.ts';

const { search, placeInAddress } = createPlaceSearch(COUNTRY_CODES);

/** The first search builds an index of 13,000 places; doing it while the page is idle keeps typing smooth. */
export function warmUpSearch(): void {
  const build = (): void => {
    search('a', 1);
  };
  // Safari has no idle callback.
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(build);
  else window.setTimeout(build, 300);
}

export type Suggestion =
  | { readonly kind: 'point'; readonly point: LatLon }
  | { readonly kind: 'place'; readonly hit: PlaceHit }
  /** A street nobody has checked, in a city we know. */
  | { readonly kind: 'typed'; readonly address: string; readonly city: PlaceHit }
  /** Sends the text to the geocoding service, only when chosen. */
  | { readonly kind: 'lookup'; readonly address: string }
  | { readonly kind: 'found'; readonly result: GeoResult };

export type SearchProblem = 'latitude' | 'longitude' | 'swapped' | 'no_city' | 'no_match';
export interface Suggestions {
  readonly list: readonly Suggestion[];
  readonly problem: SearchProblem | null;
}

const looksLikeAddress = (text: string): boolean => /\d/.test(text) || text.includes(',');

export function suggest(text: string, canLookUp: boolean): Suggestions {
  const query = text.trim();
  if (query === '') return { list: [], problem: null };
  const coordinates = parseCoordinates(query);
  if (coordinates) {
    return coordinates.ok
      ? { list: [{ kind: 'point', point: coordinates.point }], problem: null }
      : { list: [], problem: coordinates.reason };
  }

  const places = search(query, 7).map((hit): Suggestion => ({ kind: 'place', hit }));
  const isAddress = looksLikeAddress(query);
  const city = isAddress && places.length === 0 ? placeInAddress(query) : null;
  const typed: Suggestion[] = city ? [{ kind: 'typed', address: query, city }] : [];
  const lookup: Suggestion[] = canLookUp && query.length >= ADDRESS_QUERY.min ? [{ kind: 'lookup', address: query }] : [];
  // A name we know comes first. Only a text we cannot place by ourselves goes to the service first.
  const list = [...places, ...lookup, ...typed];
  return { list, problem: list.length > 0 ? null : isAddress ? 'no_city' : 'no_match' };
}

/** Null when the point is in the open sea. A lookup has no location of its own until the service answers. */
export function toSelection(suggestion: Exclude<Suggestion, { kind: 'lookup' }>): LocationSelection | null {
  switch (suggestion.kind) {
    case 'place':
      return selectPlace(suggestion.hit);
    case 'typed':
      return selectTypedAddress(suggestion.address, suggestion.city);
    case 'point':
      return selectPoint(suggestion.point)?.selection ?? null;
    case 'found': {
      const { label, lat, lon, country } = suggestion.result;
      const found = selectPoint({ lat, lon }, { address: label, ...(country === null ? {} : { country }) });
      return found?.selection ?? null;
    }
  }
}

export interface Example {
  readonly label: string;
  readonly query: string;
  /** With a radius the query is a pair of coordinates, shown after the label. */
  readonly radius: number | null;
}

/** One example for each way of choosing a place and for each country with local data. */
export const EXAMPLES: readonly Example[] = [
  { label: 'פלורנטין, תל אביב', query: 'פלורנטין', radius: null },
  { label: "שורדיץ', לונדון", query: 'Shoreditch', radius: null },
  { label: 'מיטה, ברלין', query: 'Mitte, Berlin', radius: null },
  { label: 'ויליאמסבורג, ניו יורק', query: 'Williamsburg', radius: null },
  { label: 'פריז', query: 'Paris', radius: null },
  { label: 'רדיוס 1 ק"מ סביב', query: '32.068, 34.772', radius: 1000 },
];

export function selectExample({ query, radius }: Example): LocationSelection | null {
  const coordinates = parseCoordinates(query);
  if (coordinates?.ok === true) return selectPoint(coordinates.point, { radius })?.selection ?? null;
  const [hit] = search(query, 1);
  return hit ? selectPlace(hit) : null;
}

/** All levels from the finest to the country, for people. */
export function fullName(location: LocationSelection): string {
  const names = chainOf(location.place_id, location.country).map((level) => level.name);
  return [...new Set(names)].join(', ');
}

export function coordinatesText({ lat, lon }: LatLon): string {
  return `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
}

/** What the search field shows for a chosen location. */
export function inputText(location: LocationSelection): string {
  if (location.address !== null) return location.address;
  return location.kind === 'point' ? coordinatesText(location) : fullName(location);
}

export function openStreetMapUrl({ lat, lon }: LatLon): string {
  const position = `${lat.toFixed(5)}/${lon.toFixed(5)}`;
  return `https://www.openstreetmap.org/?mlat=${lat.toFixed(5)}&mlon=${lon.toFixed(5)}#map=17/${position}`;
}
