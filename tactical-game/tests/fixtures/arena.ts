import type { Box } from '../../src/shared/collision.ts';
import { CollisionWorld } from '../../src/shared/collision.ts';
import { Doors } from '../../src/shared/doors.ts';
import { Fleet } from '../../src/shared/fleet.ts';
import { Game } from '../../src/shared/game.ts';
import type { Terrain } from '../../src/shared/terrain.ts';
import { SHAPES } from '../../src/shared/vehicles.ts';
import type { Vehicle, Village } from '../../src/shared/village.ts';
import { generateVillage, MAT, turned } from '../../src/shared/village.ts';

/** Level ground at height 0. */
export const flat = {
  half: 500,
  at: () => 0,
  normal: () => [0, 1, 0],
  raycast: (_x: number, y: number, _z: number, _dx: number, dy: number, _dz: number, max: number) => (dy < 0 && y >= 0 ? Math.min(max, -y / dy) : max),
} as unknown as Terrain;

const v = generateVillage();
/** The rules on an empty plain with only the given solids, so that distances and cover are known exactly. cars: place and quarter turns to the left of parked vehicles. */
export function arena(solids: readonly Box[] = [], seed = 5, cars: readonly (readonly [number, number, 0 | 1 | 2 | 3])[] = [], terrain = flat): Game {
  const boxes = [...solids];
  const { engine, body } = SHAPES.PICKUP;
  const vehicles = cars.map(([x, z, r], id): Vehicle => {
    const first = boxes.length;
    boxes.push(...[engine, ...body].map((q) => turned(q, x, terrain.at(x, z), z, r)));
    return { id, kind: 'PICKUP', x, y: terrain.at(x, z), z, r, look: 0, engine: first, body: body.map((_, k) => first + 1 + k) };
  });
  const coll = new CollisionWorld(boxes, 500, terrain);
  const plain: Village = {
    ...v, terrain, boxes, mats: boxes.map((_, i) => (i < solids.length ? MAT.STONE : MAT.METAL)), coll, doors: new Doors([], coll), fleet: new Fleet(vehicles, boxes, coll), panes: [], vehicles, breaches: [], buildings: [], streets: [],
    outside: { ...v.outside, targets: [] },
  } as unknown as Village;
  const g = new Game(plain, seed);
  g.events = [];
  return g;
}
export const wall = (x0: number, z0: number, x1: number, z1: number, high: number, low = 0): Box => ({ x0, y0: low, z0, x1, y1: high, z1 });
