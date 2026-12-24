import { geodesicCircle, project, unproject, wrapLongitude, type LatLon } from './geodesy.ts';
import type { Bounds, CountryOutline } from './outlines.ts';

/**
 * Geometry of the map, free of React and of the DOM. A view is a centre in the
 * unit square of Web Mercator and a zoom level, where the world is 256 x 2^zoom
 * pixels wide, as in tiled maps.
 */
export interface View {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}
export interface Size {
  readonly width: number;
  readonly height: number;
}
export interface Pixel {
  readonly x: number;
  readonly y: number;
}

export const MAX_ZOOM = 17;
const TILE = 256;
const EQUATOR_M = 40_075_016.7;
const wrapUnit = (value: number): number => value - Math.floor(value);

export function worldPixels(zoom: number): number {
  return TILE * 2 ** zoom;
}

/** The world always covers the frame, so there is no empty space around it. */
export function minZoom(size: Size): number {
  return Math.log2(Math.max(size.width, size.height, 1) / TILE);
}

export function clampView(view: View, size: Size): View {
  const zoom = Math.min(MAX_ZOOM, Math.max(minZoom(size), view.zoom));
  const halfHeight = size.height / 2 / worldPixels(zoom);
  return { x: wrapUnit(view.x), y: Math.min(1 - halfHeight, Math.max(halfHeight, view.y)), zoom };
}

/** Screen position of a point, in the copy of the world that is closest to the centre. */
export function toScreen(point: LatLon, view: View, size: Size): Pixel {
  const { x, y } = project(point);
  const world = worldPixels(view.zoom);
  const dx = wrapUnit(x - view.x + 0.5) - 0.5;
  return { x: size.width / 2 + dx * world, y: size.height / 2 + (y - view.y) * world };
}

export function toPoint(pixel: Pixel, view: View, size: Size): LatLon {
  const world = worldPixels(view.zoom);
  const point = unproject(view.x + (pixel.x - size.width / 2) / world, view.y + (pixel.y - size.height / 2) / world);
  return { lat: point.lat, lon: wrapLongitude(point.lon) };
}

export function pan(view: View, dx: number, dy: number, size: Size): View {
  const world = worldPixels(view.zoom);
  return clampView({ ...view, x: view.x - dx / world, y: view.y - dy / world }, size);
}

/** Zooms while the point under `anchor` stays where it is. */
export function zoomAt(view: View, delta: number, anchor: Pixel, size: Size): View {
  const zoom = Math.min(MAX_ZOOM, Math.max(minZoom(size), view.zoom + delta));
  const dx = anchor.x - size.width / 2;
  const dy = anchor.y - size.height / 2;
  const shift = 1 / worldPixels(view.zoom) - 1 / worldPixels(zoom);
  return clampView({ x: view.x + dx * shift, y: view.y + dy * shift, zoom }, size);
}

/** The closest view that shows the whole box, with a margin. */
export function fitBounds([west, south, east, north]: Bounds, size: Size, margin = 24): View {
  const topLeft = project({ lat: north, lon: west });
  const bottomRight = project({ lat: south, lon: east });
  const width = Math.max(1e-9, bottomRight.x - topLeft.x);
  const height = Math.max(1e-9, bottomRight.y - topLeft.y);
  const room = { width: Math.max(1, size.width - 2 * margin), height: Math.max(1, size.height - 2 * margin) };
  const zoom = Math.log2(Math.min(room.width / width, room.height / height) / TILE);
  return clampView({ x: topLeft.x + width / 2, y: topLeft.y + height / 2, zoom }, size);
}

export function fitCircle(center: LatLon, radiusMeters: number, size: Size): View {
  const ring = geodesicCircle(center, radiusMeters, 8);
  const lats = ring.map((point) => point.lat);
  // Longitudes are taken relative to the centre, so a circle across the date line stays one piece.
  const lons = ring.map((point) => wrapLongitude(point.lon - center.lon));
  return fitBounds(
    [center.lon + Math.min(...lons), Math.min(...lats), center.lon + Math.max(...lons), Math.max(...lats)],
    size,
  );
}

export function metersPerPixel(view: View): number {
  const { lat } = unproject(view.x, view.y);
  return (EQUATOR_M * Math.cos((lat * Math.PI) / 180)) / worldPixels(view.zoom);
}

/** A round distance and its length on screen, for the scale bar. */
export function scaleBar(view: View, maxPixels: number): { readonly meters: number; readonly pixels: number } {
  const perPixel = metersPerPixel(view);
  const power = 10 ** Math.floor(Math.log10(perPixel * maxPixels));
  const meters = [5, 2, 1].map((step) => step * power).find((length) => length <= perPixel * maxPixels) ?? power;
  return { meters, pixels: meters / perPixel };
}

/* ---------- Land ---------- */

interface Shape {
  /** Rings as x, y pairs in the unit square. */
  readonly rings: readonly Float64Array[];
  readonly west: number;
  readonly north: number;
  readonly east: number;
  readonly south: number;
}
export interface Land {
  readonly code: string;
  readonly shapes: readonly Shape[];
}

export function projectLand(outlines: readonly CountryOutline[]): readonly Land[] {
  return outlines.map(({ code, polygons, bounds }) => ({
    code,
    shapes: polygons.map((polygon, index): Shape => {
      const [west, south, east, north] = bounds[index] ?? [-180, -90, 180, 90];
      const topLeft = project({ lat: north, lon: west });
      const bottomRight = project({ lat: south, lon: east });
      return {
        rings: polygon.map((ring) => {
          const flat = new Float64Array(ring.length * 2);
          ring.forEach(([lon, lat], position) => {
            const { x, y } = project({ lat, lon });
            flat[position * 2] = x;
            flat[position * 2 + 1] = y;
          });
          return flat;
        }),
        west: topLeft.x,
        north: topLeft.y,
        east: bottomRight.x,
        south: bottomRight.y,
      };
    }),
  }));
}

/** Outside the frame by this much, so the cut edges of the shapes stay out of sight. */
const CLIP_MARGIN = 8;

/** Sutherland-Hodgman against one side of the frame. */
function clipSide(points: number[], axis: 0 | 1, limit: number, keepBelow: boolean): number[] {
  const result: number[] = [];
  const count = points.length / 2;
  const at = (index: number, offset: 0 | 1): number => points[index * 2 + offset] ?? 0;
  const inside = (index: number): boolean => (keepBelow ? at(index, axis) <= limit : at(index, axis) >= limit);
  for (let index = 0; index < count; index += 1) {
    const previous = (index + count - 1) % count;
    if (inside(index) !== inside(previous)) {
      const other: 0 | 1 = axis === 0 ? 1 : 0;
      const share = (limit - at(previous, axis)) / (at(index, axis) - at(previous, axis));
      const crossing = at(previous, other) + share * (at(index, other) - at(previous, other));
      result.push(...(axis === 0 ? [limit, crossing] : [crossing, limit]));
    }
    if (inside(index)) result.push(at(index, 0), at(index, 1));
  }
  return result;
}

function clip(points: number[], size: Size): number[] {
  const left = clipSide(points, 0, -CLIP_MARGIN, false);
  const right = clipSide(left, 0, size.width + CLIP_MARGIN, true);
  const top = clipSide(right, 1, -CLIP_MARGIN, false);
  return clipSide(top, 1, size.height + CLIP_MARGIN, true);
}

/** Points closer than this to the last one are left out; they would share its pixel. */
const MIN_STEP = 0.8;

/** SVG path of one country in the current view, or an empty string when it is out of sight. */
export function landPath(land: Land, view: View, size: Size): string {
  const world = worldPixels(view.zoom);
  let path = '';
  for (const shape of land.shapes) {
    for (const copy of [-1, 0, 1]) {
      const offsetX = size.width / 2 + (copy - view.x) * world;
      const offsetY = size.height / 2 - view.y * world;
      const west = shape.west * world + offsetX;
      const east = shape.east * world + offsetX;
      const north = shape.north * world + offsetY;
      const south = shape.south * world + offsetY;
      if (east < 0 || west > size.width || south < 0 || north > size.height) continue;
      if (east - west < MIN_STEP && south - north < MIN_STEP) continue;
      const cut = west < -CLIP_MARGIN || east > size.width + CLIP_MARGIN || north < -CLIP_MARGIN || south > size.height + CLIP_MARGIN;

      for (const ring of shape.rings) {
        const points: number[] = [];
        let [lastX, lastY] = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
        for (let index = 0; index < ring.length; index += 2) {
          const x = (ring[index] ?? 0) * world + offsetX;
          const y = (ring[index + 1] ?? 0) * world + offsetY;
          if (Math.abs(x - lastX) < MIN_STEP && Math.abs(y - lastY) < MIN_STEP) continue;
          points.push(x, y);
          [lastX, lastY] = [x, y];
        }
        const visible = cut ? clip(points, size) : points;
        if (visible.length < 6) continue;
        path += 'M';
        for (let index = 0; index < visible.length; index += 2) {
          path += `${index === 0 ? '' : 'L'}${(visible[index] ?? 0).toFixed(1)},${(visible[index + 1] ?? 0).toFixed(1)}`;
        }
        path += 'Z';
      }
    }
  }
  return path;
}

/* ---------- Labels ---------- */

export interface LabelRequest extends LatLon {
  readonly id: string;
  readonly text: string;
  /** Marks the exact position with a dot and puts the text beside it. */
  readonly dot: boolean;
}
export interface PlacedLabel extends Pixel {
  readonly id: string;
  readonly text: string;
  readonly dot: boolean;
}

const LABEL_HEIGHT = 18;
const LETTER_WIDTH = 7.2;

/** Takes requests in order of importance and drops those that would overlap an earlier one. */
export function placeLabels(requests: readonly LabelRequest[], view: View, size: Size, limit: number): readonly PlacedLabel[] {
  const taken: { left: number; right: number; top: number; bottom: number }[] = [];
  const placed: PlacedLabel[] = [];
  for (const { id, text, dot, ...point } of requests) {
    if (placed.length >= limit) break;
    const { x, y } = toScreen(point, view, size);
    const half = (text.length * LETTER_WIDTH) / 2 + 3;
    const offset = dot ? 12 : 0;
    const box = { left: x - half, right: x + half, top: y + offset - LABEL_HEIGHT / 2, bottom: y + offset + LABEL_HEIGHT / 2 };
    if (box.left < 0 || box.right > size.width || box.top < 0 || box.bottom > size.height) continue;
    if (taken.some((other) => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top)) continue;
    taken.push({ ...box, top: Math.min(box.top, y - 4) });
    placed.push({ id, text, dot, x, y });
  }
  return placed;
}

/* ---------- Tiles ---------- */

export interface Tile extends Pixel {
  readonly key: string;
  readonly z: number;
  readonly column: number;
  readonly row: number;
  readonly size: number;
}

export function tilesFor(view: View, size: Size): readonly Tile[] {
  const z = Math.max(0, Math.min(MAX_ZOOM, Math.round(view.zoom)));
  const count = 2 ** z;
  const side = worldPixels(view.zoom) / count;
  const left = view.x * count - size.width / 2 / side;
  const top = view.y * count - size.height / 2 / side;
  const tiles: Tile[] = [];
  for (let row = Math.max(0, Math.floor(top)); row < Math.min(count, top + size.height / side); row += 1) {
    for (let column = Math.floor(left); column < left + size.width / side; column += 1) {
      tiles.push({
        key: `${String(z)}/${String(column)}/${String(row)}`,
        z,
        column: ((column % count) + count) % count,
        row,
        x: (column - left) * side,
        y: (row - top) * side,
        size: side,
      });
    }
  }
  return tiles;
}
