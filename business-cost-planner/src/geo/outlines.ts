import { feature } from 'topojson-client';
import type { GeometryCollection, Topology } from 'topojson-specification';
import raw from '../data/generated/outlines.json' with { type: 'json' };
import { wrapLongitude, type LatLon } from './geodesy.ts';

type Position = readonly [lon: number, lat: number];
type Ring = readonly Position[];

export interface CountryOutline {
  /** ISO 3166-1 alpha-2, or '' for territories without a code. */
  readonly code: string;
  /** Longitudes run on past 180 in shapes that cross the date line, so that every shape is in one piece. */
  readonly polygons: readonly (readonly Ring[])[];
  readonly bounds: readonly [west: number, south: number, east: number, north: number][];
}

type OutlineTopology = Topology<{ countries: GeometryCollection<{ c: string }> }>;

/**
 * The source stitches shapes together across the date line, where longitudes
 * jump from 180 to -180. Followed literally, that is an edge around the globe.
 * `turned` is not 0 when the ring ends a full turn away: it goes around a pole.
 */
function unroll(ring: Ring): { readonly points: Position[]; readonly turned: number } {
  let turned = 0;
  let previous = ring[0]?.[0] ?? 0;
  const points = ring.map(([lon, lat]): Position => {
    if (lon - previous > 180) turned -= 360;
    else if (previous - lon > 180) turned += 360;
    previous = lon;
    return [lon + turned, lat];
  });
  return { points, turned };
}

const middleOf = (ring: Ring): number => ring.reduce((sum, [lon]) => sum + lon, 0) / Math.max(1, ring.length);

/** Of the equal positions a full turn apart, the one closest to `target`. */
function moveNear(ring: Ring, target: number): Ring {
  const shift = Math.round((target - middleOf(ring)) / 360) * 360;
  return shift === 0 ? ring : ring.map(([lon, lat]): Position => [lon + shift, lat]);
}

function continuousPolygon(rings: readonly Ring[]): Ring[] {
  const unrolled = rings.map(unroll);
  const [coast] = unrolled.filter(({ turned }) => turned !== 0).toSorted((a, b) => b.points.length - a.points.length);
  const start = coast?.points[0];
  if (coast && start) {
    // Antarctica, whose other ring is the pole itself. The land goes on from the coast to the edge of the map.
    return [moveNear([...coast.points, [start[0] + coast.turned, -90], [start[0], -90], start], 0)];
  }
  const [border = [], ...holes] = unrolled.map(({ points }) => points);
  const outer = moveNear(border, 0);
  return [outer, ...holes.map((hole) => moveNear(hole, middleOf(outer)))];
}

function toOutline(code: string, polygons: Ring[][]): CountryOutline {
  const bounds = polygons.map((polygon): [number, number, number, number] => {
    let [west, south, east, north] = [540, 90, -540, -90];
    for (const [lon, lat] of polygon[0] ?? []) {
      west = Math.min(west, lon);
      east = Math.max(east, lon);
      south = Math.min(south, lat);
      north = Math.max(north, lat);
    }
    return [west, south, east, north];
  });
  return { code, polygons, bounds };
}

let cache: readonly CountryOutline[] | undefined;

/** Decoded once, on first use. */
export function countryOutlines(): readonly CountryOutline[] {
  if (cache) return cache;
  const topology = raw as unknown as OutlineTopology;
  const outlines: CountryOutline[] = [];
  for (const { geometry, properties } of feature(topology, topology.objects.countries).features) {
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
    outlines.push(toOutline(properties.c, (polygons as unknown as Ring[][]).map(continuousPolygon)));
  }
  cache = outlines;
  return outlines;
}

function insideRing(ring: Ring, lon: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i];
    const b = ring[j];
    if (!a || !b) continue;
    if (a[1] > lat !== b[1] > lat && lon < ((b[0] - a[0]) * (lat - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function insidePolygon([outer, ...holes]: readonly Ring[], lon: number, lat: number): boolean {
  return outer !== undefined && insideRing(outer, lon, lat) && !holes.some((hole) => insideRing(hole, lon, lat));
}

/** Country that contains the point, or null at sea and in uncoded territories. */
export function countryAt({ lat, lon }: LatLon): string | null {
  for (const country of countryOutlines()) {
    for (const [index, polygon] of country.polygons.entries()) {
      const [west, south, east, north] = country.bounds[index] ?? [0, 0, 0, 0];
      if (lat < south || lat > north) continue;
      const found = [lon, lon + 360, lon - 360].some((turned) => turned >= west && turned <= east && insidePolygon(polygon, turned, lat));
      if (found) return country.code === '' ? null : country.code;
    }
  }
  return null;
}

export type Bounds = readonly [west: number, south: number, east: number, north: number];

/** Box around a country's largest landmass, which leaves out remote islands and overseas territories. */
export function boundsOf(code: string): Bounds | null {
  const boxes = countryOutlines().find((country) => country.code === code)?.bounds ?? [];
  const area = ([west, south, east, north]: Bounds): number => (east - west) * (north - south);
  return boxes.toSorted((a, b) => area(b) - area(a))[0] ?? null;
}

export function centerOf(code: string): LatLon | null {
  const box = boundsOf(code);
  return box && { lat: (box[1] + box[3]) / 2, lon: wrapLongitude((box[0] + box[2]) / 2) };
}
