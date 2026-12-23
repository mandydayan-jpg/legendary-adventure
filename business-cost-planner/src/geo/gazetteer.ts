import raw from '../data/generated/gazetteer.json' with { type: 'json' };
import { distanceMeters, type LatLon } from './geodesy.ts';

/** A populated place from GeoNames (CC BY 4.0). */
export interface City extends LatLon {
  /** Base-36 GeoNames id. */
  readonly id: string;
  readonly name: string;
  readonly hebrew: string;
  /** Two-letter state code, United States only. */
  readonly state: string;
  readonly population: number;
  readonly country: string;
  /** Other spellings and former names. */
  readonly aliases: readonly string[];
}

/** Rows are `id|name|hebrew|state|lat|lon|thousands|alias;alias`, under `#CC` country headers. */
export function parseGazetteer(text: string): City[] {
  const cities: City[] = [];
  let country = '';
  for (const row of text.split('\n')) {
    if (row.startsWith('#')) {
      country = row.slice(1);
      continue;
    }
    const [id, name, hebrew = '', state = '', lat, lon, thousands, aliases = ''] = row.split('|');
    if (!id || !name || country === '') continue;
    cities.push({
      id,
      name,
      hebrew,
      state,
      country,
      lat: Number(lat),
      lon: Number(lon),
      population: Number(thousands) * 1000,
      aliases: aliases === '' ? [] : aliases.split(';'),
    });
  }
  return cities;
}

let cities: readonly City[] | undefined;
let byId: ReadonlyMap<string, City> | undefined;

/** Parsed once, on first use. */
export function allCities(): readonly City[] {
  cities ??= parseGazetteer(raw.lines);
  return cities;
}

export function cityById(id: string): City | null {
  byId ??= new Map(allCities().map((city) => [city.id, city]));
  return byId.get(id) ?? null;
}

/** Radius of a disc that would hold the population at 4,000 people per square kilometre. */
export function urbanRadius(population: number): number {
  return 1000 * Math.sqrt(population / (4000 * Math.PI));
}

export interface NearCity {
  readonly city: City;
  readonly distance: number;
  /** Distance to the edge of the built-up disc; negative inside it. */
  readonly edge: number;
}

export interface CitiesAround {
  /** Cities the point may belong to, likeliest first: it is inside them or within the margin of their edge. */
  readonly inside: readonly NearCity[];
  /** The city whose edge is closest, however far. */
  readonly nearest: NearCity | null;
}

/** Keeps villages from shrinking to a dot. */
const MIN_RADIUS_M = 800;
/**
 * New York's own row sits at City Hall, three kilometres from New Jersey, with a
 * disc that covers half of it. Its boroughs have rows of their own, so it needs no reach.
 */
const FIXED_RADIUS_M: Readonly<Record<string, number>> = { '31x8l': 1500 };

/**
 * Among the cities around a point, distance counts relative to the size of each
 * city. Plain distance would hand the outskirts of a metropolis to its small
 * neighbours, and the distance to the edge would hand the neighbours to the metropolis.
 */
export function citiesAround(point: LatLon, margin: number, country?: string): CitiesAround {
  const inside: (NearCity & { ratio: number })[] = [];
  let nearest: NearCity | null = null;
  for (const city of allCities()) {
    if (country !== undefined && city.country !== country) continue;
    // A degree of latitude is 111 km and no disc exceeds 60 km, so this skips most of the exact distances.
    if (nearest && Math.abs(city.lat - point.lat) * 111_000 - 60_000 > Math.max(nearest.edge, margin)) continue;
    const distance = distanceMeters(point, city);
    const radius = FIXED_RADIUS_M[city.id] ?? Math.max(MIN_RADIUS_M, urbanRadius(city.population));
    const near = { city, distance, edge: distance - radius };
    if (near.edge <= margin) inside.push({ ...near, ratio: distance / radius });
    if (!nearest || near.edge < nearest.edge) nearest = near;
  }
  return { inside: inside.toSorted((a, b) => a.ratio - b.ratio), nearest };
}
