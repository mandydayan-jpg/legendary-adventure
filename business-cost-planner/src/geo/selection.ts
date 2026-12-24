import type { PlaceRef } from '../engine/reference.ts';
import { LIMITS, TEXT_LIMITS, cleanText, type LocationSelection } from '../engine/schema.ts';
import type { LatLon } from './geodesy.ts';
import { chainOf, neighbourhoodsWithin, placeAt, type PointPlace } from './places.ts';
import type { PlaceHit } from './place-index.ts';

const label = (text: string): string => cleanText(text, TEXT_LIMITS.label);
/** Six decimals are about 10 cm; more digits only add noise to exports. */
const rounded = (degrees: number): number => Math.round(degrees * 1e6) / 1e6;

export function clampRadius(radius: number): number {
  return Math.min(LIMITS.radius_m.max, Math.max(LIMITS.radius_m.min, Math.round(radius)));
}

export function chainFor(selection: Pick<LocationSelection, 'place_id' | 'country'>): readonly PlaceRef[] {
  return chainOf(selection.place_id, selection.country);
}

export function nearbyFor(selection: LocationSelection): readonly PlaceRef[] {
  if (selection.radius_m === null) return [];
  return neighbourhoodsWithin(selection, selection.radius_m).filter((place) => place.id.startsWith(selection.country.toLowerCase()));
}

/** A radius turns any selection into a zone; without one the level comes from what was selected. */
export function withRadius(selection: LocationSelection, radius: number | null): LocationSelection {
  if (radius !== null) return { ...selection, radius_m: clampRadius(radius), precision: 'radius_zone' };
  const located = selection.kind === 'point' || selection.address_verified;
  const scope = chainFor(selection)[0]?.scope ?? 'country';
  return { ...selection, radius_m: null, precision: located ? 'exact_address' : scope };
}

export function selectPlace(hit: PlaceHit): LocationSelection {
  return {
    kind: 'place',
    label: label(hit.label),
    address: null,
    address_verified: false,
    lat: rounded(hit.lat),
    lon: rounded(hit.lon),
    radius_m: null,
    country: hit.country,
    place_id: hit.scope === 'country' ? null : hit.id,
    precision: hit.scope,
  };
}

/** Text the user typed as an address: it names a city we know, but nobody has placed the street. */
export function selectTypedAddress(address: string, city: PlaceHit): LocationSelection {
  return { ...selectPlace(city), kind: 'address', address: label(address) };
}

export interface PointSelection {
  readonly selection: LocationSelection;
  readonly place: PointPlace;
}

const pointLabel = (placeId: string | null, country: string): string =>
  label(chainOf(placeId, country).slice(0, 2).map((level) => level.name).join(', '));

/** The user settles which of the neighbouring places a point belongs to. */
export function assignPlace(selection: LocationSelection, placeId: string | null): LocationSelection {
  return { ...selection, place_id: placeId, label: pointLabel(placeId, selection.country) };
}

/** Null at open sea. */
export function selectPoint(
  point: LatLon,
  options: { readonly radius?: number | null; readonly country?: string; readonly address?: string } = {},
): PointSelection | null {
  const place = placeAt(point, options.country);
  if (!place) return null;
  const address = options.address === undefined ? null : label(options.address);
  const selection: LocationSelection = {
    kind: address === null ? 'point' : 'address',
    label: pointLabel(place.place_id, place.country),
    address,
    address_verified: address !== null,
    lat: rounded(point.lat),
    lon: rounded(point.lon),
    radius_m: null,
    country: place.country,
    place_id: place.place_id,
    precision: 'exact_address',
  };
  return { selection: withRadius(selection, options.radius ?? null), place };
}
