import * as THREE from 'three';
import { afterAll, describe, expect, it } from 'vitest';
import type { ArmsMeta, Side } from '../src/client/render/arms.ts';
import { ArmPose, ArmRig, armGeometry } from '../src/client/render/arms.ts';
import type { CarMeta } from '../src/client/render/cars.ts';
import type { InMeta } from '../src/client/render/cockpit.ts';
import { DriverPose, driverEye } from '../src/client/render/driver.ts';
import { HandleHand, OuterArm } from '../src/client/render/handles.ts';
import { LIMITS } from '../src/client/render/ik.ts';
import { WheelAxes } from '../src/client/render/steering.ts';
import { doorAt, ENTER_SEC, EXIT_SEC, eyeAt, FIRST, HANDS, LAST, leanAt, lookAt, seatAt, wayAt } from '../src/client/ride.ts';
import { read } from './fixtures/pack.ts';

// The left hand opens the driver's door from outside, pulls it shut from the seat and goes on to the steering wheel. Checked on the meshes that the game draws.
const RAD = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);
const cabin = read<InMeta>('cars/pickup_in.bin');
const car = read<CarMeta>('cars/pickup.bin');
const pack = read<ArmsMeta>('guns/arms.bin');
const { hinge, open: WIDE } = car.meta.door;
const rigs = { L: new ArmRig(pack.meta.rig, 'L'), R: new ArmRig(pack.meta.rig, 'R') };
const geo = { L: armGeometry(pack, 0, 'L'), R: armGeometry(pack, 0, 'R') };
const { glove } = pack.meta.lods[0 as unknown as string]!;
const said: Record<string, string> = {};
afterAll(() => console.info(Object.entries(said).map(([k, v]) => `  ${k}: ${v}`).join('\n')));

type Mesh = { a: Record<string, ArrayLike<number>> };
type Keep = (x: number, y: number, z: number) => boolean;
const U = 4 / 32767;
/** Point of the world seen from a door that is open by w radians: the place on the closed door. */
const shut = (p: THREE.Vector3, w: number): THREE.Vector3 => {
  p.x -= hinge[0];
  p.z -= hinge[1];
  p.applyAxisAngle(UP, w);
  p.x += hinge[0];
  p.z += hinge[1];
  return p;
};
/** Calls f with every vertex of an arm as the shader would place it, and with the bone that holds it most. */
function skin(side: Side, rows: Float32Array, step: number, f: (p: THREE.Vector3, i: number, bone: number) => void): void {
  const [pos, joint, weight] = ['position', 'aJoint', 'aWeight'].map((k) => geo[side].getAttribute(k) as THREE.BufferAttribute) as [THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute];
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += step) {
    const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    v.set(0, 0, 0);
    let top = 0;
    let bone = 0;
    for (let k = 0; k < 4; k++) {
      const w = weight.array[i * 4 + k]! / 255;
      const b = joint.array[i * 4 + k]!;
      if (w > top) [top, bone] = [w, b];
      const o = b * 12;
      v.x += w * (rows[o]! * x + rows[o + 1]! * y + rows[o + 2]! * z + rows[o + 3]!);
      v.y += w * (rows[o + 4]! * x + rows[o + 5]! * y + rows[o + 6]! * z + rows[o + 7]!);
      v.z += w * (rows[o + 8]! * x + rows[o + 9]! * y + rows[o + 10]! * z + rows[o + 11]!);
    }
    f(v, i, bone);
  }
}

/** Triangles of the closed door that lie in a box, nine numbers each. */
function handle(m: Mesh, lo: number[], hi: number[]): Float32Array {
  const out: number[] = [];
  const p = m.a.door0_p!;
  const idx = m.a.door0_i!;
  for (let t = 0; t < idx.length; t += 3) {
    const q = [0, 1, 2].flatMap((k) => [0, 1, 2].map((c) => p[idx[t + k]! * 4 + c]! * U));
    if (q.every((v, i) => v > lo[i % 3]! && v < hi[i % 3]!)) out.push(...q);
  }
  return new Float32Array(out);
}
const T = new THREE.Triangle();
const C = new THREE.Vector3();
/** Distance to a closed shape, negative inside of it. */
function depth(t: Float32Array, p: THREE.Vector3): number {
  let best = 0.02;
  let turns = 0;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < t.length; i += 9) {
    T.a.fromArray(t, i);
    T.b.fromArray(t, i + 3);
    T.c.fromArray(t, i + 6);
    best = Math.min(best, T.closestPointToPoint(p, C).distanceTo(p));
    // Solid angle of the triangle: all of them together go once round a point inside.
    a.subVectors(T.a, p);
    b.subVectors(T.b, p);
    c.subVectors(T.c, p);
    const [x, y, z] = [a.length(), b.length(), c.length()];
    turns += Math.atan2(a.dot(C.crossVectors(b, c)), x * y * z + a.dot(b) * z + b.dot(c) * x + c.dot(a) * y);
  }
  return Math.abs(turns) > Math.PI ? -best : best;
}

describe('left hand on the handles of the door', () => {
  const lay = (name: 'OUTER' | 'INNER', bar: Float32Array, angles: readonly number[], shoulder: THREE.Vector3): void => {
    const hand = new HandleHand(rigs.L, name, hinge);
    const pose = new ArmPose(rigs.L);
    const nowhere = { wrist: new THREE.Vector3(), hand: new THREE.Quaternion() };
    let deep = 0;
    let least = 1e9;
    for (const deg of angles) {
      pose.solve(hand.solve(deg * RAD, 1, nowhere), shoulder, 10);
      const touch: Record<string, number> = { f2: 0, f3: 0, f4: 0, f5: 0 };
      skin('L', pose.rows, 1, (p, i, bone) => {
        if (i >= glove) return;
        const d = depth(bar, shut(p, deg * RAD));
        deep = Math.min(deep, d);
        const f = rigs.L.names[bone]!.slice(0, 2);
        if (d < 0.002 && f in touch) touch[f]!++;
      });
      for (const [f, n] of Object.entries(touch)) {
        least = Math.min(least, n);
        expect(n, `${name} ${deg} degrees ${f}`).toBeGreaterThan(5);
      }
    }
    said[`${name === 'OUTER' ? 'handle outside' : 'lever inside'}`] = `each of the four fingers touches it with at least ${least} points, pressed in by ${(-deep * 1000).toFixed(1)} mm at most`;
    expect(-deep).toBeLessThan(0.0055);
  };
  it('all four fingers hook the bar outside', () => {
    const bar = handle(car, [-0.945, 0.93, -0.16], [-0.905, 0.985, 0.08]);
    expect(bar.length / 9).toBeGreaterThan(100);
    // The door carries hand and bar together, so one angle says it all.
    lay('OUTER', bar, [0], new THREE.Vector3(-1.4, 1.34, 0.1));
  });
  it('and the lever inside at every angle of the door', () => {
    const lever = handle(cabin, [-0.85, 1, -0.53], [-0.815, 1.05, -0.41]);
    expect(lever.length / 9).toBeGreaterThan(100);
    lay('INNER', lever, [0, 16, 32, 48, 64], new THREE.Vector3(-0.6, 1.3, -0.05));
  });
});

/** Points on surfaces in small boxes, for the distance of anything to them. */
const CELL = 0.03;
class Near {
  private readonly box = new Map<number, number[]>();
  private readonly key = (x: number, y: number, z: number): number => ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512);
  constructor(m: Mesh, g: string, step: number, keep: Keep) {
    const p = m.a[`${g}_p`]!;
    const idx = m.a[`${g}_i`]!;
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    for (let t = 0; t < idx.length; t += 3) {
      [a, b, c].forEach((q, k) => q.set(p[idx[t + k]! * 4]! * U, p[idx[t + k]! * 4 + 1]! * U, p[idx[t + k]! * 4 + 2]! * U));
      if (![a, b, c].some((q) => keep(q.x, q.y, q.z))) continue;
      const n = Math.max(1, Math.ceil(Math.max(a.distanceTo(b), a.distanceTo(c), b.distanceTo(c)) / step));
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
        const [u, v] = [i / n, j / n];
        const at = [a.x + (b.x - a.x) * u + (c.x - a.x) * v, a.y + (b.y - a.y) * u + (c.y - a.y) * v, a.z + (b.z - a.z) * u + (c.z - a.z) * v] as const;
        const k = this.key(Math.floor(at[0] / CELL), Math.floor(at[1] / CELL), Math.floor(at[2] / CELL));
        const l = this.box.get(k);
        if (l) l.push(...at);
        else this.box.set(k, [...at]);
      }
    }
  }
  /** At most the size of one box. */
  to(p: THREE.Vector3): number {
    let best = CELL * CELL;
    const [x, y, z] = [Math.floor(p.x / CELL), Math.floor(p.y / CELL), Math.floor(p.z / CELL)];
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) {
      const l = this.box.get(this.key(x + i, y + j, z + k));
      if (l) for (let q = 0; q < l.length; q += 3) best = Math.min(best, (l[q]! - p.x) ** 2 + (l[q + 1]! - p.y) ** 2 + (l[q + 2]! - p.z) ** 2);
    }
    return Math.sqrt(best);
  }
}

describe('arms on the way into the vehicle and out of it', () => {
  const axes = new WheelAxes(cabin.meta);
  const body = new DriverPose(axes, cabin.meta, rigs, hinge);
  const outer = new OuterArm(rigs.L, hinge);
  const outside = new THREE.Vector3(-1.9, 1.66, 0.35);
  const seat = driverEye(cabin.meta, 0, FIRST, new THREE.Vector3());
  const eye = new THREE.Vector3();
  const look = { yaw: 0, pitch: 0, roll: 0 };
  const V = new THREE.Vector3();
  const LONG = { enter: ENTER_SEC, exit: EXIT_SEC } as const;
  interface Moment {
    phase: 'enter' | 'exit';
    t: number;
    open: number;
    /** Arm outside, or both arms inside. */
    arms: { side: Side; pose: ArmPose; wrist: THREE.Vector3; out: boolean }[];
  }
  /** The same steps as in the game, see Seat.draw. */
  function each(step: number, f: (m: Moment) => void): void {
    for (const phase of ['enter', 'exit'] as const) {
      const [a, b] = [{ yaw: -78 * RAD, pitch: -14 * RAD, roll: 0 }, { yaw: 0, pitch: FIRST, roll: 0 }];
      for (let i = 0; i * step <= LONG[phase] + 1e-9; i++) {
        const t = i * step;
        const open = doorAt(phase, t) * WIDE * RAD;
        if (phase === 'enter') lookAt(phase, t, a, b, look);
        else lookAt(phase, t, b, { ...LAST, roll: 0 }, look);
        eyeAt(phase, t, outside, driverEye(cabin.meta, look.yaw, look.pitch, V), eye);
        const m: Moment = { phase, t, open, arms: [] };
        const hold = HANDS.outer(phase, t);
        if (hold > 0.01) m.arms.push({ side: 'L', pose: outer.solve(open, hold, eye, look.yaw, look.pitch), wrist: outer.hand.now.wrist, out: true });
        if (seatAt(phase, t) > 0.8) {
          Object.assign(body, { lean: leanAt(phase, t), left: HANDS.left(phase, t), right: HANDS.right(phase, t), lever: HANDS.lever(phase, t), open });
          wayAt(phase, t, outside, seat, body.shift).sub(seat).clampLength(0, 0.4);
          body.solve();
          axes.column.updateMatrixWorld(true);
          for (const side of ['L', 'R'] as const) m.arms.push({ side, pose: body.arms.arms[side].pose, wrist: body.arms.arms[side].now.wrist, out: false });
        }
        f(m);
      }
    }
  }
  /** Place in the picture at 66 degrees and 16:9, -1..1. */
  const seen = (p: THREE.Vector3): [number, number] => {
    V.copy(p).sub(eye).applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(look.pitch, look.yaw, look.roll, 'YXZ')).invert());
    const k = Math.tan(33 * RAD);
    return V.z < 0 ? [V.x / -V.z / k / (16 / 9), V.y / -V.z / k] : [9, 9];
  };

  it('keep the joints within what an arm can do while they are in the picture', () => {
    let over = 0;
    let when = '';
    const forward = { out: 0, in: 0 };
    each(0.02, ({ phase, t, arms }) => {
      for (const { side, pose, wrist, out } of arms) {
        const [x, y] = seen(wrist);
        forward[out ? 'out' : 'in'] = Math.max(forward[out ? 'out' : 'in'], pose.ik.miss);
        if (Math.abs(x) > 1 || Math.abs(y) > 1) continue;
        for (const k of ['elbow', 'flex', 'side', 'roll'] as const) {
          const o = Math.max(LIMITS[k][0] - pose.ik[k], pose.ik[k] - LIMITS[k][1]);
          if (o > over) [over, when] = [o, `${phase} ${t.toFixed(2)} s ${side} ${k}`];
        }
      }
    });
    said['joints beyond their limits'] = `${over.toFixed(1)} degrees at most (${when || 'nowhere'}), shoulder comes along by ${(forward.out * 1000).toFixed(0)} mm outside and ${(forward.in * 1000).toFixed(0)} mm inside`;
    // Soft tissue gives a little more than the limits of the solver.
    expect(over).toBeLessThan(4);
    expect(forward.out).toBeLessThan(0.075);
    expect(forward.in).toBeLessThan(0.045);
  });

  it('show the hand on the handle and on the lever', () => {
    const at: string[] = [];
    each(0.02, ({ phase, t, arms }) => {
      const a = arms.find((q) => q.side === 'L');
      if (!a) return;
      const holds = a.out ? t >= 0.48 && t <= 0.68 : (phase === 'enter' ? t >= 1.9 && t <= 2.2 : t >= 0.26 && t <= 0.48);
      if (!holds) return;
      const [x, y] = seen(a.wrist);
      at.push(`${x.toFixed(2)} ${y.toFixed(2)}`);
      expect(Math.abs(x), `${phase} ${t.toFixed(2)}`).toBeLessThan(0.75);
      expect(Math.abs(y), `${phase} ${t.toFixed(2)}`).toBeLessThan(0.85);
    });
    expect(at.length).toBeGreaterThan(20);
  });

  it('move without jumps and end exactly on the wheel', () => {
    const last = new Map<string, { wrist: THREE.Vector3; elbow: THREE.Vector3; turns: THREE.Quaternion[] }>();
    let fast = 0;
    let twist = 0;
    let when = '';
    const step = 1 / 120;
    each(step, ({ phase, t, arms }) => {
      for (const { side, pose, wrist, out } of arms) {
        const key = `${phase}${side}${out}`;
        const is = { wrist: wrist.clone(), elbow: new THREE.Vector3(pose.ik.ex, pose.ik.ey, pose.ik.ez), turns: pose.q.map((q) => q.clone()) };
        const was = last.get(key);
        if (was) {
          // Below the edge of the picture the elbow of an arm that stretches out may be faster.
          const [x, y] = seen(is.elbow);
          const v = Math.max(is.wrist.distanceTo(was.wrist), Math.abs(x) < 1.1 && Math.abs(y) < 1.1 ? is.elbow.distanceTo(was.elbow) : 0) / step;
          if (v > fast) [fast, when] = [v, `${phase} ${t.toFixed(2)} s ${side}`];
          is.turns.forEach((q, i) => (twist = Math.max(twist, q.angleTo(was.turns[i]!) / RAD)));
        }
        last.set(key, is);
      }
    });
    said['fastest movement of a hand or an elbow'] = `${fast.toFixed(1)} m/s (${when}), largest turn of a bone in 1/120 s ${twist.toFixed(1)} degrees`;
    expect(fast).toBeLessThan(5);
    // A hand that lets go of the wheel opens within a twentieth of a second, the ends of the fingers turn the most.
    expect(twist).toBeLessThan(40);
    // At the end of the way in, and at the start of the way out, both hands hold the wheel exactly as they do while driving.
    const drive = new DriverPose(axes, cabin.meta, rigs, hinge);
    drive.solve();
    for (const phase of ['enter', 'exit'] as const) {
      const t = phase === 'enter' ? ENTER_SEC : 0;
      Object.assign(body, { lean: leanAt(phase, t), left: HANDS.left(phase, t), right: HANDS.right(phase, t), lever: HANDS.lever(phase, t), open: 0 });
      wayAt(phase, t, outside, seat, body.shift).sub(seat);
      body.solve();
      for (const side of ['L', 'R'] as const) {
        const [a, b] = [body.arms.arms[side].pose.rows, drive.arms.arms[side].pose.rows];
        expect(Math.max(...a.map((v, i) => Math.abs(v - b[i]!)))).toBeLessThan(1e-5);
      }
    }
  });

  it('go through nothing: sleeves keep clear of door, cabin and wheel', () => {
    const near: Keep = (x, _y, z) => x < 0.2 && z < 0.9 && z > -1.3;
    const fixed = [new Near(car, 'body0', 0.01, near), new Near(cabin, 'body0', 0.01, near), new Near(cabin, 'lever0', 0.01, near)];
    const swing = [new Near(car, 'door0', 0.01, near), new Near(cabin, 'door0', 0.01, near)];
    const rim = new Near(cabin, 'sw0', 0.008, near);
    let least = CELL;
    let when = '';
    each(0.06, ({ phase, t, open, arms }) => {
      const back = axes.wheel.matrixWorld.clone().invert();
      for (const { side, pose } of arms) {
        skin(side, pose.rows, 3, (p, i) => {
          if (i < glove) return;
          let d = Math.min(...fixed.map((n) => n.to(p)), rim.to(C.copy(p).applyMatrix4(back)));
          shut(p, open);
          d = Math.min(d, ...swing.map((n) => n.to(p)));
          if (d < least) [least, when] = [d, `${phase} ${t.toFixed(2)} s ${side}`];
        });
      }
    });
    said['free space of the sleeves'] = least >= CELL ? `more than ${CELL * 1000} mm everywhere` : `${(least * 1000).toFixed(0)} mm (${when})`;
    expect(least).toBeGreaterThan(0.012);
  });
});
