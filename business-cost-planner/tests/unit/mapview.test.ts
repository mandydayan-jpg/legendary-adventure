import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { distanceMeters } from '../../src/geo/geodesy.ts';
import {
  MAX_ZOOM,
  clampView,
  fitBounds,
  fitCircle,
  landPath,
  metersPerPixel,
  minZoom,
  pan,
  placeLabels,
  projectLand,
  scaleBar,
  tilesFor,
  toPoint,
  toScreen,
  worldPixels,
  zoomAt,
  type View,
} from '../../src/geo/mapview.ts';
import { boundsOf, countryOutlines } from '../../src/geo/outlines.ts';

const size = { width: 640, height: 420 };
const view = (lat: number, lon: number, zoom: number): View => {
  const start = clampView({ x: 0.5, y: 0.5, zoom }, size);
  const { x, y } = toScreen({ lat, lon }, start, size);
  return pan(start, size.width / 2 - x, size.height / 2 - y, size);
};

describe('screen and ground', () => {
  it('returns to the same point', async () => {
    await fc.assert(
      fc.property(
        fc.double({ min: -80, max: 80, noNaN: true }),
        fc.double({ min: -180, max: 179.99, noNaN: true }),
        fc.double({ min: 1.4, max: MAX_ZOOM, noNaN: true }),
        fc.record({ x: fc.integer({ min: 0, max: 640 }), y: fc.integer({ min: 0, max: 420 }) }),
        (lat, lon, zoom, pixel) => {
          const current = view(lat, lon, zoom);
          const back = toScreen(toPoint(pixel, current, size), current, size);
          expect(Math.abs(back.x - pixel.x)).toBeLessThan(0.01);
          expect(Math.abs(back.y - pixel.y)).toBeLessThan(0.01);
        },
      ),
    );
  });

  it('keeps the point under the pointer while zooming', () => {
    const before = view(32.08, 34.78, 9);
    const anchor = { x: 100, y: 300 };
    const after = zoomAt(before, 2.5, anchor, size);
    expect(after.zoom).toBeCloseTo(11.5);
    expect(distanceMeters(toPoint(anchor, before, size), toPoint(anchor, after, size))).toBeLessThan(1);
  });

  it('never shows space outside the world', () => {
    const out = clampView({ x: 7.25, y: -3, zoom: -5 }, size);
    expect(out.zoom).toBe(minZoom(size));
    expect(out.x).toBeCloseTo(0.25);
    expect(toPoint({ x: 0, y: 0 }, out, size).lat).toBeCloseTo(85.05, 1);
    expect(clampView({ x: 0, y: 0.5, zoom: 40 }, size).zoom).toBe(MAX_ZOOM);
  });
});

describe('framing', () => {
  it('shows a whole circle and little more', () => {
    for (const center of [{ lat: 32.08, lon: 34.78 }, { lat: 64.1, lon: -21.9 }, { lat: -17.7, lon: 179.98 }]) {
      const fitted = fitCircle(center, 5000, size);
      const pixels = 5000 / metersPerPixel(fitted);
      expect(pixels).toBeGreaterThan(170);
      expect(pixels).toBeLessThan(200);
      expect(toScreen(center, fitted, size).x).toBeCloseTo(320, 0);
    }
  });

  it('shows a whole country', () => {
    const box = boundsOf('IL');
    if (!box) throw new Error('Expected an outline');
    const fitted = fitBounds(box, size);
    const [west, south, east, north] = box;
    for (const corner of [{ lat: north, lon: west }, { lat: south, lon: east }]) {
      const { x, y } = toScreen(corner, fitted, size);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(size.width);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(size.height);
    }
  });

  it('draws a round distance on the scale bar', () => {
    for (let zoom = 2; zoom <= MAX_ZOOM; zoom += 0.7) {
      const { meters, pixels } = scaleBar(view(32, 34, zoom), 100);
      expect(String(meters)).toMatch(/^[125]0*$/);
      expect(pixels).toBeGreaterThan(35);
      expect(pixels).toBeLessThanOrEqual(100);
    }
  });
});

describe('drawing', () => {
  const land = projectLand(countryOutlines());
  const pathOf = (code: string, at: View): string => landPath(land.find((entry) => entry.code === code)!, at, size);
  const numbers = (path: string): number[] => (path.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

  it('draws what is in view and nothing else', () => {
    expect(pathOf('IL', view(31.5, 34.9, 7))).toMatch(/^M[-\d.]+,[-\d.]+L/);
    expect(pathOf('JP', view(31.5, 34.9, 7))).toBe('');
  });

  it('cuts shapes at the frame, however close the view is', () => {
    const inside = pathOf('RU', view(55.75, 37.62, 16));
    expect(inside).not.toBe('');
    for (const value of numbers(inside)) expect(Math.abs(value)).toBeLessThanOrEqual(size.width + 8);
  });

  it('repeats the world across the date line', () => {
    const pacific = view(0, 180, 1.4);
    expect(pathOf('US', pacific)).not.toBe('');
    expect(pathOf('AU', pacific)).not.toBe('');
    expect(pathOf('NZ', pacific)).not.toBe('');
  });

  it('writes only finite numbers', () => {
    for (const zoom of [1.4, 5, 11, 17]) {
      for (const entry of land) expect(landPath(entry, view(48.2, 16.37, zoom), size)).not.toMatch(/NaN|Infinity/);
    }
  });

  it('drops labels that overlap a more important one', () => {
    const at = view(32.08, 34.78, 10);
    const labels = placeLabels(
      [
        { id: 'a', text: 'תל אביב-יפו', lat: 32.08, lon: 34.78, dot: true },
        { id: 'b', text: 'גבעתיים', lat: 32.071, lon: 34.81, dot: true },
        { id: 'c', text: 'הרצליה', lat: 32.166, lon: 34.84, dot: true },
        { id: 'd', text: 'טוקיו', lat: 35.68, lon: 139.69, dot: true },
      ],
      at,
      size,
      10,
    );
    expect(labels.map((label) => label.id)).toEqual(['a', 'c']);
  });

  it('covers the frame with existing tiles', () => {
    for (const zoom of [1.4, 3.6, 12.2, MAX_ZOOM]) {
      const at = view(70, -179, zoom);
      const tiles = tilesFor(at, size);
      const count = 2 ** Math.round(zoom);
      expect(tiles.length).toBeLessThan(30);
      expect(new Set(tiles.map((tile) => tile.key)).size).toBe(tiles.length);
      for (const { row, column } of tiles) {
        expect(row).toBeGreaterThanOrEqual(0);
        expect(row).toBeLessThan(count);
        expect(column).toBeGreaterThanOrEqual(0);
        expect(column).toBeLessThan(count);
      }
      expect(Math.min(...tiles.map((tile) => tile.x))).toBeLessThanOrEqual(0);
      expect(Math.max(...tiles.map((tile) => tile.x + tile.size))).toBeGreaterThanOrEqual(size.width);
      expect(worldPixels(zoom) / count / 256).toBeLessThan(1.5);
    }
  });
});
