import type { Box } from './collision.ts';
import { CONFIG, CORE_HALF, MAP_HALF } from './config.ts';
import { Rng } from './math.ts';
import type { Terrain } from './terrain.ts';
import { duneHeight, GATES, LANDING_ZONES, noise, RANGE, roadDistance, smooth } from './terrain.ts';

/** One object in the open country. `part` is a name in the part library of the level. */
export interface Thing {
  part: string;
  x: number;
  y: number;
  z: number;
  /** Degrees, positive turns left. */
  yaw: number;
  s: number;
}
export interface Target {
  x: number;
  y: number;
  z: number;
  /** Metres from the firing line. */
  range: number;
}
export interface Outskirts {
  things: Thing[];
  targets: Target[];
  boxes: Box[];
  /** Material of each solid, see MAT in village.ts. */
  mats: number[];
}

/** Where the player starts: on the southern road outside the village, next to the shooting lane. */
export const START = { x: 0, z: 222, yaw: 0 } as const;
/** Middle of the vehicle beside the road at the start. r: quarter turns to the left, 0 = front to the village. */
export const START_CAR = { x: 4.6, z: 214, r: 0, look: 0.02 } as const;
export const FIRING_LINE = { x: RANGE.x - 1, z: RANGE.z } as const;
/** Distance and place across the lane. Seen from the middle position no plate hides another one. */
export const TARGETS: readonly (readonly [number, number])[] = [[25, -5.3], [25, 4], [50, -5.7], [50, 4.8], [100, -5.6], [100, 4.5], [200, -3.8], [300, 3.7]];

/** Things with a solid core outside the village. Loose shrubs and stones are added by the client, see scatter.ts. */
export function outskirts(seed: number, terrain: Terrain): Outskirts {
  const rng = new Rng(seed ^ 0x51a7);
  const things: Thing[] = [];
  const boxes: Box[] = [];
  const mats: number[] = [];
  const put = (part: string, x: number, z: number, yaw: number, solid: readonly [number, number, number] | null, s = 1, sink = 0.05): void => {
    const y = terrain.at(x, z) - sink;
    things.push({ part, x, y, z, yaw, s });
    if (!solid) return;
    const turned = Math.round(yaw / 90) % 2 !== 0;
    const hx = ((turned ? solid[2] : solid[0]) * s) / 2;
    const hz = ((turned ? solid[0] : solid[2]) * s) / 2;
    mats.push(/sandbag|hesco/.test(part) ? 3 : /wreck|barrel|ammobox|marker/.test(part) ? 1 : /crate|pole|palm|tree/.test(part) ? 2 : 4);
    boxes.push({ x0: x - hx, x1: x + hx, z0: z - hz, z1: z + hz, y0: y - 0.4, y1: y + solid[1] * s });
  };
  const near = (x: number, z: number, r: number): boolean => things.some((t) => (t.x - x) * (t.x - x) + (t.z - z) * (t.z - z) < r * r);

  // Shooting lane beside the start: three positions behind sandbags and targets at known distances.
  for (const dz of [-6, 0, 6]) put(`sandbags_${dz === 0 ? 1 : 0}`, FIRING_LINE.x + 1.1, FIRING_LINE.z + dz, 90, [3, 1.05, 0.75]);
  put('crate_b', FIRING_LINE.x - 1.6, FIRING_LINE.z - 3, 4, [1.12, 0.44, 0.5]);
  put('ammobox', FIRING_LINE.x - 1.5, FIRING_LINE.z + 2.6, 30, null);
  put('ammobox', FIRING_LINE.x - 1.1, FIRING_LINE.z + 3.1, 75, null);
  const targets: Target[] = [];
  for (const [d, side] of TARGETS) {
    if (d > CONFIG.access.rangeLengthM) continue;
    const x = FIRING_LINE.x + d;
    const z = FIRING_LINE.z + side;
    // Plates fold back when they are hit, so they are no solids. The game tests them itself.
    put('target', x, z, -90, null, 1, 0.02);
    targets.push({ x, y: terrain.at(x, z), z, range: d });
    if (side < 0 || d > 200) put('marker', x, FIRING_LINE.z - RANGE.half + 0.6, 0, null, 1, 0.1);
  }

  // Staging place at the start.
  for (const [x, z, y] of [[-8.6, 214, 0], [-8.6, 215.25, 0], [-8.6, 216.5, 0], [-8.6, 226, 0], [-8.6, 227.25, 0]] as const) put('hesco', x, z, y, [1.2, 1.4, 1.2]);
  put('barrel_b', -9.4, 223.9, 0, [0.6, 0.9, 0.6]);
  put('barrel_a', -10.1, 224.3, 40, [0.6, 0.9, 0.6]);
  put('jerrycan', -9.5, 219.1, 20, null);
  put('crate_d', -8.9, 218.4, 85, [0.5, 0.42, 0.92]);

  // Landing zones: cloth panels in the corners and drums further out.
  for (const [lx, lz] of LANDING_ZONES) {
    const r = CONFIG.access.landingZoneRadiusM * 0.72;
    for (const [sx, sz] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) {
      put('panel_mark', lx + sx * r * 0.7, lz + sz * r * 0.7, sx * sz * 45, null, 1, -0.01);
      put('barrel_b', lx + sx * (r + 6), lz + sz * (r + 6) * 0.8, 0, [0.6, 0.9, 0.6]);
    }
  }

  // Barriers where the ring road meets the four roads into the village, posts along all roads.
  const ring = CONFIG.access.ringRoadFromCenterM;
  for (const [x, z, a] of [[GATES.south - 4.4, ring - 9, 0], [GATES.south + 4.2, ring - 14, 0], [GATES.north + 4.4, -ring + 9, 0], [GATES.north - 4.2, -ring + 14, 0], [ring - 9, GATES.east - 3.6, 90], [-ring + 9, GATES.west + 3.6, 90]] as const) put('barrier_a', x, z, a, [1.75, 0.95, 0.7]);
  for (let d = CORE_HALF + 12; d < MAP_HALF - 24; d += 24)
    for (const s of [-1, 1]) {
      const o = (CONFIG.access.roadWidthM / 2 + 2) * s;
      for (const [x, z] of [[GATES.south + o, d], [GATES.north + o, -d], [d, GATES.east + o], [-d, GATES.west + o]] as const) if (roadDistance(x, z) > 0.4 && !near(x, z, 3) && !(Math.abs(z - RANGE.z) < 12 && x > 0 && x < 30)) put('marker', x, z, 0, null, 1, 0.12);
    }
  // Power line along the southern and the eastern road.
  for (let d = CORE_HALF + 18; d < Math.min(MAP_HALF - 40, 420); d += 41) {
    put('pole', GATES.south - 8.6, d, 0, [0.28, 8, 0.28], 1, 0.3);
    put('pole', d, GATES.east + 8.4, 90, [0.28, 8, 0.28], 1, 0.3);
  }

  // Palms and trees close to the village and in some hollows, boulders and a few burnt out cars in the dunes.
  const open = (x: number, z: number, r: number): boolean => roadDistance(x, z) > r && !(x > 8 && x < RANGE.x + RANGE.length + 14 && Math.abs(z - RANGE.z) < RANGE.half + 7) && LANDING_ZONES.every(([a, b]) => (x - a) * (x - a) + (z - b) * (z - b) > 44 * 44);
  for (let i = 0; i < 260; i++) {
    const a = rng.range(-1, 1);
    const b = rng.range(-1, 1);
    const l = Math.max(Math.abs(a), Math.abs(b));
    const r = CORE_HALF + 6 + rng.next() * rng.next() * (MAP_HALF - CORE_HALF - 40);
    const x = (a / l) * r;
    const z = (b / l) * r;
    const h = duneHeight(x, z);
    if (!open(x, z, 4) || h > 2.2 || noise(x * 0.02, z * 0.02, 97, 2) < 0.47 || near(x, z, 4.5)) continue;
    const palm = rng.chance(0.62);
    put(`${palm ? 'palm' : 'tree'}_${rng.int(0, 2)}`, x, z, rng.range(0, 360), palm ? [0.36, 5, 0.36] : [0.4, 3, 0.4], rng.range(0.85, 1.25), 0.12);
  }
  for (let i = 0; i < 190; i++) {
    const x = rng.range(-MAP_HALF + 12, MAP_HALF - 12);
    const z = rng.range(-MAP_HALF + 12, MAP_HALF - 12);
    if (Math.max(Math.abs(x), Math.abs(z)) < CORE_HALF + 8 || !open(x, z, 3) || near(x, z, 6)) continue;
    const s = rng.range(0.45, 1.5) * (0.7 + 0.5 * smooth(CORE_HALF, MAP_HALF, Math.max(Math.abs(x), Math.abs(z))));
    put('boulder', x, z, rng.int(0, 3) * 90, [1.9, 1.15, 1.5], s, 0.22 * s);
  }
  for (const [x, z, a, k] of [[-33, 158, 0, 'wreck_a'], [152, 34, 90, 'wreck_van'], [-186, -60, 0, 'wreck_a'], [40, -196, 90, 'wreck_a'], [205, 118, 0, 'wreck_van'], [-300, 120, 90, 'wreck_a'], [330, -60, 0, 'wreck_a']] as const)
    if (Math.max(Math.abs(x), Math.abs(z)) < MAP_HALF - 20) put(k, x, z, a, [1.8, 1.25, 4.3], 1, 0.12);
  return { things, targets, boxes, mats };
}
