import { CONFIG, CORE_HALF, MAP_HALF } from './config.ts';
import { clamp } from './math.ts';

// Heights use only + - * / sqrt and integer maths, so every browser computes the same ground.

export const smooth = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
function hash(x: number, z: number, s: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(s, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function value(x: number, z: number, s: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  let fx = x - ix;
  let fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz, s) * (1 - fx) + hash(ix + 1, iz, s) * fx;
  const b = hash(ix, iz + 1, s) * (1 - fx) + hash(ix + 1, iz + 1, s) * fx;
  return a * (1 - fz) + b * fz;
}
/** Smooth noise, about 0..1. */
export function noise(x: number, z: number, s: number, octaves = 3): number {
  let v = 0;
  let amp = 0.5;
  let sum = 0;
  for (let o = 0; o < octaves; o++) {
    v += value(x, z, s + o * 17) * amp;
    sum += amp;
    amp *= 0.5;
    x = x * 2.03 + 11.3;
    z = z * 2.03 + 5.7;
  }
  return v / sum;
}

/** Straight piece of road: axis it runs along, centre line, from, to, half width. */
export interface Road {
  id: string;
  axis: 'x' | 'z';
  c: number;
  a: number;
  b: number;
  w: number;
}
const A = CONFIG.access;
const RW = A.roadWidthM / 2;
const RING = A.ringRoadFromCenterM;
const OUTER = Math.min(A.outerRoadFromCenterM, MAP_HALF - 22);
const EDGE = MAP_HALF + 900;

/** Village streets reach the core border at these places, see village.ts. */
export const GATES = { south: 0, north: 13, east: 0, west: 8 } as const;

/** Everything a vehicle or an incoming helicopter would use. They are open and almost level. */
export const ROADS: readonly Road[] = [
  { id: 'south', axis: 'z', c: GATES.south, a: CORE_HALF - 12, b: EDGE, w: RW + 1 },
  { id: 'north', axis: 'z', c: GATES.north, a: -EDGE, b: -CORE_HALF + 12, w: RW + 1 },
  { id: 'east', axis: 'x', c: GATES.east, a: CORE_HALF - 12, b: EDGE, w: RW },
  { id: 'west', axis: 'x', c: GATES.west, a: -EDGE, b: -CORE_HALF + 12, w: RW },
  ...[RING, OUTER].flatMap((r, i): Road[] => {
    const id = i ? 'outer' : 'ring';
    return [
      { id, axis: 'x', c: r, a: -r - RW, b: r + RW, w: RW }, { id, axis: 'x', c: -r, a: -r - RW, b: r + RW, w: RW },
      { id, axis: 'z', c: r, a: -r - RW, b: r + RW, w: RW }, { id, axis: 'z', c: -r, a: -r - RW, b: r + RW, w: RW },
    ];
  }),
];

/** Shooting lane next to the southern road: targets stand at 25, 50, 100, 200 and 300 m. */
export const RANGE = { x: 26, z: 226, length: CONFIG.access.rangeLengthM, half: 9 } as const;
export const LANDING_ZONES: readonly (readonly [number, number])[] = (A.landingZones as [number, number][]).filter(([x, z]) => Math.max(Math.abs(x), Math.abs(z)) < MAP_HALF - 40);

/** Distance to the nearest road edge, negative on the road. */
export function roadDistance(x: number, z: number): number {
  let best = 1e9;
  for (const r of ROADS) {
    const s = r.axis === 'x' ? x : z;
    const t = (r.axis === 'x' ? z : x) - r.c;
    const along = Math.max(r.a - s, s - r.b, 0);
    const across = Math.abs(t) - r.w;
    if (along > 60 || across > 60) continue;
    const d = along > 0 ? Math.sqrt(along * along + Math.max(across, 0) * Math.max(across, 0)) : across;
    if (d < best) best = d;
  }
  return best;
}

/** 0 on roads, landing zones and the shooting lane, 1 in the open dunes. */
export function levelFactor(x: number, z: number): number {
  let k = smooth(0.5, 19, roadDistance(x, z) + 9 * (noise(x * 0.045, z * 0.045, 81, 2) - 0.5));
  for (const [lx, lz] of LANDING_ZONES) {
    const d = Math.sqrt((x - lx) * (x - lx) + (z - lz) * (z - lz));
    k = Math.min(k, smooth(A.landingZoneRadiusM, A.landingZoneRadiusM + 26, d));
  }
  const rx = Math.max(RANGE.x - 14 - x, x - RANGE.x - RANGE.length - 6, 0);
  const rz = Math.max(Math.abs(z - RANGE.z) - RANGE.half, 0);
  return Math.min(k, smooth(0, 14, Math.sqrt(rx * rx + rz * rz)));
}

const D = CONFIG.dunes;
/** Unit vector the wind blows along (x east, z south), from a compass direction. */
export const WIND_DIR: readonly [number, number] = ((deg: number): [number, number] => {
  // Quarter waves by a polynomial are precise enough and equal everywhere.
  const t = ((((deg + 180) % 360) + 360) % 360) / 90;
  const q = Math.floor(t);
  const f = (t - q) * 1.5707963267948966;
  const s = f * (1 - (f * f) / 6 * (1 - (f * f) / 20 * (1 - (f * f) / 42)));
  const c = Math.sqrt(Math.max(0, 1 - s * s));
  const [sn, cs] = q === 0 ? [s, c] : q === 1 ? [c, -s] : q === 2 ? [-s, -c] : [-c, s];
  return [sn, -cs];
})(D.windFromDeg);

/** One set of ridges across the wind: a long slope up, a short steep one down, 0..1. */
function ridges(x: number, z: number, len: number, seed: number, bend: number): number {
  const p = (x * WIND_DIR[0] + z * WIND_DIR[1]) / len + bend * noise(x / (len * 2.4), z / (len * 2.4), seed, 2) + 0.1 * noise((x * 5) / len, (z * 5) / len, seed + 3, 2);
  const t = p - Math.floor(p);
  const u = t < 0.66 ? t / 0.66 : 1 - (t - 0.66) / 0.34;
  return u * u * (3 - 2 * u) * 0.6 + u * 0.4;
}

/** Height of the sand outside the village. Zero at the village border, valid far beyond the edge of the map. */
export function duneHeight(x: number, z: number): number {
  const ax = Math.abs(x);
  const az = Math.abs(z);
  const dx = Math.max(ax - CORE_HALF, 0);
  const dz = Math.max(az - CORE_HALF, 0);
  const d = Math.sqrt(dx * dx + dz * dz);
  if (d <= 0) return 0;
  const env = smooth(0, D.blendM * (0.7 + 0.8 * noise(x * 0.021, z * 0.021, 5, 2)), d);
  const far = smooth(MAP_HALF, MAP_HALF + 500, Math.max(ax, az));
  const big = ridges(x, z, D.ridgeSpacingM * (1 + far * 1.4), 9, 1.7);
  const swell = smooth(0.26, 0.74, noise(x * 0.0125, z * 0.0125, 33, 2));
  const small = ridges(x, z, D.ridgeSpacingM * 0.27, 51, 1.1);
  const h = big * (0.16 + 0.84 * swell) * D.maxHeightM * (1 + far * 1.6) + small * (0.25 + 0.75 * (1 - big)) * 0.85 + 0.22 * noise(x * 0.31, z * 0.31, 41, 2);
  const k = levelFactor(x, z);
  // The map ends in high sand; the roads cut through it.
  const rim = smooth(MAP_HALF - 34, MAP_HALF + 10, Math.max(ax, az)) * 6.5;
  return env * (h * k + rim * (0.12 + 0.88 * k)) + env * (1 - k) * 0.07 * noise(x * 0.2, z * 0.2, 71, 2);
}

/** Sand blown into a corner or against a wall inside the village. */
export interface Mound {
  x: number;
  z: number;
  rx: number;
  rz: number;
  h: number;
}
export const moundHeight = (m: Mound, x: number, z: number): number => {
  const u = (x - m.x) / m.rx;
  const v = (z - m.z) / m.rz;
  const r = u * u + v * v;
  if (r >= 1) return 0;
  return m.h * (1 - r) * (1 - r) * (0.8 + 0.4 * noise(x * 0.9, z * 0.9, 61, 2));
};

export const TILE = 31.25;
const N = 33;
const CELL = 8;

/** Walkable ground of the whole map. Heights outside the village are worked out tile by tile when somebody gets there. */
export class Terrain {
  readonly half = MAP_HALF;
  private readonly tiles = new Map<number, Float32Array>();
  private readonly top = new Map<number, number>();
  private readonly mounds = new Map<number, Mound[]>();
  private readonly count = Math.round((MAP_HALF * 2) / TILE);

  constructor(mounds: readonly Mound[] = []) {
    for (const m of mounds) {
      for (let cz = Math.floor((m.z - m.rz) / CELL); cz <= Math.floor((m.z + m.rz) / CELL); cz++)
        for (let cx = Math.floor((m.x - m.rx) / CELL); cx <= Math.floor((m.x + m.rx) / CELL); cx++) {
          const k = (cz + 512) * 1024 + cx + 512;
          const l = this.mounds.get(k);
          if (l) l.push(m);
          else this.mounds.set(k, [m]);
        }
    }
  }

  private tile(tx: number, tz: number): Float32Array {
    const k = tz * 4096 + tx;
    let t = this.tiles.get(k);
    if (!t) {
      t = new Float32Array(N * N);
      const s = TILE / (N - 1);
      for (let iz = 0; iz < N; iz++) for (let ix = 0; ix < N; ix++) t[iz * N + ix] = duneHeight(tx * TILE - MAP_HALF + ix * s, tz * TILE - MAP_HALF + iz * s);
      this.tiles.set(k, t);
    }
    return t;
  }

  at(x: number, z: number): number {
    if (x > -CORE_HALF && x < CORE_HALF && z > -CORE_HALF && z < CORE_HALF) {
      const l = this.mounds.get((Math.floor(z / CELL) + 512) * 1024 + Math.floor(x / CELL) + 512);
      if (!l) return 0;
      let h = 0;
      for (const m of l) h = Math.max(h, moundHeight(m, x, z));
      return h;
    }
    const lim = MAP_HALF - 0.001;
    const u = (clamp(x, -lim, lim) + MAP_HALF) / TILE;
    const v = (clamp(z, -lim, lim) + MAP_HALF) / TILE;
    const tx = Math.min(this.count - 1, Math.floor(u));
    const tz = Math.min(this.count - 1, Math.floor(v));
    const t = this.tile(tx, tz);
    const a = (u - tx) * (N - 1);
    const b = (v - tz) * (N - 1);
    const ix = Math.min(N - 2, Math.floor(a));
    const iz = Math.min(N - 2, Math.floor(b));
    const fx = a - ix;
    const fz = b - iz;
    const i = iz * N + ix;
    // Same diagonal as the drawn mesh.
    return fx + fz <= 1 ? t[i]! + (t[i + 1]! - t[i]!) * fx + (t[i + N]! - t[i]!) * fz : t[i + N + 1]! + (t[i + N]! - t[i + N + 1]!) * (1 - fx) + (t[i + 1]! - t[i + N + 1]!) * (1 - fz);
  }

  normal(x: number, z: number): [number, number, number] {
    const e = 0.45;
    const nx = this.at(x - e, z) - this.at(x + e, z);
    const nz = this.at(x, z - e) - this.at(x, z + e);
    const l = Math.sqrt(nx * nx + nz * nz + 4 * e * e);
    return [nx / l, (2 * e) / l, nz / l];
  }

  /** Highest ground in an 8 m cell, lets long rays skip open air. */
  private roof(cx: number, cz: number): number {
    const k = (cz + 512) * 1024 + cx + 512;
    let v = this.top.get(k);
    if (v === undefined) {
      const x0 = cx * CELL;
      const z0 = cz * CELL;
      v = 0;
      const step = x0 >= -CORE_HALF && x0 + CELL <= CORE_HALF && z0 >= -CORE_HALF && z0 + CELL <= CORE_HALF ? (this.mounds.has(k) ? 0.5 : 8) : 1;
      for (let z = z0; z <= z0 + CELL; z += step) for (let x = x0; x <= x0 + CELL; x += step) v = Math.max(v, this.at(x, z));
      v += 0.12;
      this.top.set(k, v);
    }
    return v;
  }

  /** Distance along a unit direction to the ground, or max. */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number): number {
    const flat = Math.sqrt(dx * dx + dz * dz);
    if (flat < 1e-6) {
      if (dy >= 0) return max;
      const t = Math.max(0, oy - this.at(ox, oz));
      return t < max ? t : max;
    }
    if (oy < this.at(ox, oz) - 0.05) return dy < 0 ? 0 : max;
    let t = 0;
    let last = 0;
    for (let guard = 0; t < max && guard < 4000; guard++) {
      const x = ox + dx * t;
      const y = oy + dy * t;
      const z = oz + dz * t;
      if (Math.abs(x) > MAP_HALF + 40 || Math.abs(z) > MAP_HALF + 40) return max;
      const cx = Math.floor(x / CELL);
      const cz = Math.floor(z / CELL);
      const top = this.roof(cx, cz);
      if (y > top) {
        // Open air above this cell: go on to its border or down to that height.
        const bx = dx > 1e-9 ? ((cx + 1) * CELL - x) / dx : dx < -1e-9 ? (cx * CELL - x) / dx : 1e9;
        const bz = dz > 1e-9 ? ((cz + 1) * CELL - z) / dz : dz < -1e-9 ? (cz * CELL - z) / dz : 1e9;
        const by = dy < -1e-9 ? (top - y) / dy : 1e9;
        last = t;
        t += Math.max(0.001, Math.min(bx, bz, by)) + 0.001;
        continue;
      }
      const h = this.at(x, z);
      if (y <= h) {
        let a = last;
        let b = t;
        for (let i = 0; i < 10; i++) {
          const m = (a + b) / 2;
          if (oy + dy * m <= this.at(ox + dx * m, oz + dz * m)) b = m;
          else a = m;
        }
        return b < max ? b : max;
      }
      last = t;
      t += clamp((y - h) * 0.7, 0.1, 0.6) / Math.max(flat, 0.3);
    }
    return max;
  }
}
