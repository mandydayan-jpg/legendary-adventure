import type { Box } from '../../src/shared/collision.ts';
import { CollisionWorld } from '../../src/shared/collision.ts';
import { Doors } from '../../src/shared/doors.ts';
import { Game } from '../../src/shared/game.ts';
import type { Terrain } from '../../src/shared/terrain.ts';
import type { Village } from '../../src/shared/village.ts';
import { generateVillage, MAT } from '../../src/shared/village.ts';

/** Level ground at height 0. */
const flat = {
  half: 500,
  at: () => 0,
  normal: () => [0, 1, 0],
  raycast: (_x: number, y: number, _z: number, _dx: number, dy: number, _dz: number, max: number) => (dy < 0 && y >= 0 ? Math.min(max, -y / dy) : max),
} as unknown as Terrain;

const v = generateVillage();
/** The rules on an empty plain with only the given solids, so that distances and cover are known exactly. */
export function arena(boxes: readonly Box[] = [], seed = 5): Game {
  const coll = new CollisionWorld(boxes, 500, flat);
  const plain: Village = {
    ...v, terrain: flat, boxes: [...boxes], mats: boxes.map(() => MAT.STONE), coll, doors: new Doors([], coll), panes: [], vehicles: [], breaches: [], buildings: [], streets: [],
    outside: { ...v.outside, targets: [] },
  } as unknown as Village;
  const g = new Game(plain, seed);
  g.events = [];
  return g;
}
export const wall = (x0: number, z0: number, x1: number, z1: number, high: number, low = 0): Box => ({ x0, y0: low, z0, x1, y1: high, z1 });
