import type { Box, CollisionWorld, Solid } from './collision.ts';
import type { Drive, Ground, Moving, Pedals, Pose } from './drive.ts';
import { makeDrive, stand, stepDrives, yawOf } from './drive.ts';
import { FULL_LOCK } from './ride.ts';
import type { CarBox } from './vehicles.ts';
import { SHAPES } from './vehicles.ts';
import type { Vehicle } from './village.ts';

/** Turn that the steering wheel was left in when the vehicle was parked. The first one stands straight. */
const leftIn = (v: Vehicle): number => (v.id === 0 ? 0 : ((((Math.floor(v.look * 997) * 13) % 44) - 22) / 33) * FULL_LOCK);
/** Seconds without movement after which a vehicle that nobody drives is left alone. */
const REST_SEC = 0.6;

/**
 * All vehicles of the village. As long as one stands where it was parked, its solids are boxes like those of a wall. The first time it moves they are taken away and
 * solids that turn with it come instead.
 */
export class Fleet {
  readonly list: Drive[];
  /** Vehicle of each box at rest, -1 = none. */
  readonly owner: Int16Array;
  private readonly vehicles: readonly Vehicle[];
  private readonly coll: CollisionWorld;
  private readonly parked: Pose[];
  private readonly engine: Uint8Array;
  private readonly moving: (Solid[] | null)[];
  private readonly bySolid = new Map<number, { id: number; engine: boolean }>();
  /** 1 = moved, 2 = has just left the place where it was parked. */
  private readonly loose: Uint8Array;

  constructor(vehicles: readonly Vehicle[], boxes: readonly Box[], coll: CollisionWorld) {
    this.vehicles = vehicles;
    this.coll = coll;
    this.owner = new Int16Array(boxes.length).fill(-1);
    this.engine = new Uint8Array(boxes.length);
    for (const v of vehicles) {
      for (const s of [v.engine, ...v.body]) this.owner[s] = v.id;
      this.engine[v.engine] = 1;
    }
    this.parked = vehicles.map((v) => stand(v.kind, v.x, v.z, (v.r * Math.PI) / 2, (x, z) => coll.terrain!.at(x, z)));
    this.list = vehicles.map((v) => makeDrive(v.id, v.kind, this.parked[v.id]!, leftIn(v)));
    this.moving = vehicles.map(() => null);
    this.loose = new Uint8Array(vehicles.length);
  }

  /** Every vehicle back where it was parked, with its engine off. */
  reset(): void {
    this.vehicles.forEach((v, i) => {
      Object.assign(this.list[i]!, makeDrive(v.id, v.kind, this.parked[i]!, leftIn(v)));
      for (const s of [v.engine, ...v.body]) this.coll.gone[s] = 0;
      for (const s of this.moving[i] ?? []) s.on = false;
      this.loose[i] = 0;
    });
  }

  /** The vehicle that a solid belongs to and whether it is its engine cover. */
  of(solid: number): { id: number; engine: boolean } | null {
    if (solid >= this.owner.length) return this.bySolid.get(solid) ?? null;
    const id = this.owner[solid]!;
    return id < 0 ? null : { id, engine: this.engine[solid] === 1 };
  }

  /** True once it no longer stands where it was parked. */
  moved(id: number): boolean {
    return this.loose[id]! > 0;
  }
  /** True once, after a vehicle has left the place where it was parked. */
  left(id: number): boolean {
    if (this.loose[id] !== 2) return false;
    this.loose[id] = 1;
    return true;
  }

  /** From now on its solids go along with it. */
  free(id: number): void {
    if (this.loose[id]) return;
    this.loose[id] = 2;
    const v = this.vehicles[id]!;
    for (const s of [v.engine, ...v.body]) this.coll.gone[s] = 1;
    if (!this.moving[id]) {
      const { engine, body } = SHAPES[v.kind];
      this.moving[id] = [engine, ...body].map((b: CarBox, k) => {
        const s = this.coll.addSolid((b[1] - b[0]) / 2, (b[5] - b[4]) / 2, 0, 1);
        this.bySolid.set(s.id, { id, engine: k === 0 });
        return s;
      });
    }
    for (const s of this.moving[id]!) s.on = true;
    this.hang(id);
  }

  /** Puts the solids where the vehicle is now. They stay upright, only their middle follows a slope. */
  private hang(id: number): void {
    const { at, kind } = this.list[id]!;
    const { engine, body } = SHAPES[kind];
    const yaw = yawOf(at);
    [engine, ...body].forEach((b: CarBox, k) => {
      const s = this.moving[id]![k]!;
      const [x, y, z] = place(at, (b[0] + b[1]) / 2, (b[2] + b[3]) / 2, (b[4] + b[5]) / 2);
      s.y0 = y - (b[3] - b[2]) / 2;
      s.y1 = y + (b[3] - b[2]) / 2;
      this.coll.place(s, x, z, yaw);
    });
  }

  /** Distance from a point to the nearest solid of a vehicle. */
  distance(id: number, x: number, y: number, z: number): number {
    const { at, kind } = this.list[id]!;
    const [a, b, c] = into(at, x, y, z);
    let best = Infinity;
    for (const q of [SHAPES[kind].engine, ...SHAPES[kind].body] as CarBox[]) best = Math.min(best, Math.hypot(Math.max(q[0] - a, 0, a - q[1]), Math.max(q[2] - b, 0, b - q[3]), Math.max(q[4] - c, 0, c - q[5])));
    return best;
  }

  /** A leaf of a door touches a vehicle that no longer stands where it was parked. */
  touches(leaf: Solid, only = -1): boolean {
    for (const d of this.list) {
      if (!this.loose[d.id] || (only >= 0 && d.id !== only) || Math.abs(d.at.x - leaf.x) > 5 || Math.abs(d.at.z - leaf.z) > 5) continue;
      for (const s of this.moving[d.id]!) {
        if (s.y0 >= leaf.y1 || s.y1 <= leaf.y0) continue;
        for (let a = -1; a <= 1; a += 0.25) if (this.coll.depthIn(s, leaf.x + leaf.c * a * leaf.hx, leaf.z - leaf.s * a * leaf.hx, 0.03) > 0) return true;
      }
    }
    return false;
  }

  /** Moves everything that is not at rest. pedals: what the driver of a vehicle does. power: what its engine still gives, 0-1. */
  step(g: Omit<Ground, 'skip'>, pedals: (d: Drive) => Pedals, power: (id: number) => number, done: (d: Drive) => void): void {
    const list: Moving[] = [];
    for (const d of this.list) {
      if (d.driver || d.engine !== 'OFF' || (this.loose[d.id] && d.still <= REST_SEC)) {
        list.push({ d, pedals: pedals(d), power: power(d.id), near: [], others: this.list.filter((o) => o !== d && Math.abs(o.at.x - d.at.x) < 8 && Math.abs(o.at.z - d.at.z) < 8) });
        continue;
      }
      Object.assign(d.was, d.at);
      d.wheelWas = d.wheel;
      d.crash = 0;
      for (const w of d.wheels) [w.was, w.angleWas, w.slide] = [w.up, w.angle, 0];
    }
    if (!list.length) return;
    stepDrives(list, { ...g, skip: this.owner }, (d) => this.free(d.id));
    for (const { d } of list) {
      if (this.loose[d.id]) this.hang(d.id);
      // The springs settle before anything rolls, that does not need new solids.
      else if (Math.hypot(d.at.x - this.parked[d.id]!.x, d.at.z - this.parked[d.id]!.z) > 0.02) this.free(d.id);
      done(d);
    }
  }
}

/** A point in the axes of a vehicle at its place in the world. */
export function place(p: Pose, x: number, y: number, z: number): [number, number, number] {
  const { qx, qy, qz, qw } = p;
  const a = 2 * (qy * z - qz * y);
  const b = 2 * (qz * x - qx * z);
  const c = 2 * (qx * y - qy * x);
  return [p.x + x + qw * a + qy * c - qz * b, p.y + y + qw * b + qz * a - qx * c, p.z + z + qw * c + qx * b - qy * a];
}
/** A point of the world in the axes of a vehicle. */
export function into(p: Pose, x: number, y: number, z: number): [number, number, number] {
  return place({ x: 0, y: 0, z: 0, qx: -p.qx, qy: -p.qy, qz: -p.qz, qw: p.qw }, x - p.x, y - p.y, z - p.z);
}
