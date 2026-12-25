import * as THREE from 'three';
import { afterAll, describe, expect, it } from 'vitest';
import type { CarMeta } from '../src/client/render/cars.ts';
import type { InMeta } from '../src/client/render/cockpit.ts';
import { driverEye } from '../src/client/render/driver.ts';
import { FULL_LOCK } from '../src/client/render/steering.ts';
import type { Phase } from '../src/client/ride.ts';
import { canReach, doorAt, ENTER_SEC, EXIT_SEC, eyeAt, handsAt, seatAt, steerTo } from '../src/client/ride.ts';
import { BESIDE_DOOR } from '../src/shared/vehicles.ts';
import { read } from './fixtures/pack.ts';

const car = read<CarMeta>('cars/pickup.bin');
const cabin = read<InMeta>('cars/pickup_in.bin');
const said: Record<string, string> = {};
afterAll(() => console.info(Object.entries(said).map(([k, v]) => `  ${k}: ${v}`).join('\n')));

/** Triangles of the given parts, nine numbers each, in metres and in the axes of the vehicle. */
function triangles(pack: { a: Record<string, ArrayLike<number>> }, parts: readonly string[]): Float32Array {
  const out: number[] = [];
  for (const g of parts) {
    const p = pack.a[`${g}_p`]!;
    const idx = pack.a[`${g}_i`]!;
    for (let t = 0; t < idx.length; t++) for (let c = 0; c < 3; c++) out.push((p[idx[t]! * 4 + c]! * 4) / 32767);
  }
  return new Float32Array(out);
}
/** Distance from a point to the nearest triangle, looked for within 0.3 m. */
function free(t: Float32Array, p: THREE.Vector3): number {
  let best = 0.3;
  const [a, b, c, q] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const tri = new THREE.Triangle(a, b, c);
  for (let i = 0; i < t.length; i += 9) {
    if (Math.min(t[i]!, t[i + 3]!, t[i + 6]!) - p.x > best || p.x - Math.max(t[i]!, t[i + 3]!, t[i + 6]!) > best) continue;
    if (Math.min(t[i + 1]!, t[i + 4]!, t[i + 7]!) - p.y > best || p.y - Math.max(t[i + 1]!, t[i + 4]!, t[i + 7]!) > best) continue;
    if (Math.min(t[i + 2]!, t[i + 5]!, t[i + 8]!) - p.z > best || p.z - Math.max(t[i + 2]!, t[i + 5]!, t[i + 8]!) > best) continue;
    a.fromArray(t, i);
    b.fromArray(t, i + 3);
    c.fromArray(t, i + 6);
    best = Math.min(best, tri.closestPointToPoint(p, q).distanceTo(p));
  }
  return best;
}
const seat = driverEye(cabin.meta, 0, 0, new THREE.Vector3());
const UP = new THREE.Vector3(0, 1, 0);
/** Corner of the near plane at 66 degrees and 16:9, metres from the eye. */
const CORNER = 0.035 * Math.hypot(1, Math.tan(33 * (Math.PI / 180)), (Math.tan(33 * (Math.PI / 180)) * 16) / 9);

describe('way into the vehicle and out of it', () => {
  it('leaves room to everything that is solid', () => {
    const fixed = [triangles(car, ['body0']), triangles(cabin, ['body0', 'lever0'])];
    const swing = [triangles(car, ['door0']), triangles(cabin, ['door0'])];
    const [hx, hz] = car.meta.door.hinge;
    const p = new THREE.Vector3();
    let still = 1;
    let door = 1;
    let when = '';
    for (const [phase, sec] of [['enter', ENTER_SEC], ['exit', EXIT_SEC]] as const) {
      for (const out of [[BESIDE_DOOR.x, 1.66, BESIDE_DOOR.z], [-1.9, 1.7, 0.35], [-1.35, 1.6, 0.9], [-1.4, 1.66, 1.2]]) {
        for (let t = 0; t <= sec; t += 0.05) {
          eyeAt(phase, t, new THREE.Vector3(...out), seat, p);
          for (const f of fixed) {
            const d = free(f, p);
            if (d < still) [still, when] = [d, `${phase} ${t.toFixed(2)} s`];
          }
          // The door turns to the right about the upward axis with everything on it, so the eye is turned back to the left instead.
          const w = doorAt(phase, t) * car.meta.door.open * (Math.PI / 180);
          const q = p.clone().sub(new THREE.Vector3(hx, 0, hz)).applyAxisAngle(UP, w).add(new THREE.Vector3(hx, 0, hz));
          for (const f of swing) door = Math.min(door, free(f, q));
        }
      }
    }
    said['least distance of the eye'] = `to roof, pillars, seat and dashboard ${(still * 1000).toFixed(0)} mm (${when}), to the door ${(door * 1000).toFixed(0)} mm, corner of the near plane ${(CORNER * 1000).toFixed(0)} mm`;
    expect(still).toBeGreaterThan(CORNER);
    expect(door).toBeGreaterThan(CORNER);
  });

  it('begins and ends where it should and has no jumps', () => {
    const p = new THREE.Vector3();
    const last = new THREE.Vector3();
    const outside = new THREE.Vector3(-1.9, 1.66, 0.35);
    let fast = 0;
    for (const [phase, sec] of [['enter', ENTER_SEC], ['exit', EXIT_SEC]] as const) {
      eyeAt(phase, 0, outside, seat, last);
      expect(last.distanceTo(phase === 'enter' ? outside : seat)).toBeLessThan(1e-6);
      for (let t = 0; t < sec; t += 1 / 60) {
        eyeAt(phase, t, outside, seat, p);
        fast = Math.max(fast, p.distanceTo(last) * 60);
        last.copy(p);
      }
      eyeAt(phase, sec, outside, seat, p);
      expect(p.distanceTo(phase === 'enter' ? seat : outside)).toBeLessThan(1e-6);
    }
    said['fastest movement of the eye'] = `${fast.toFixed(1)} m/s`;
    expect(fast).toBeLessThan(4);
  });

  it('opens the door before the driver moves in and takes the wheel after he sits', () => {
    const at = (f: (p: Phase, t: number) => number, p: Phase, v: number, up: boolean): number => {
      for (let t = 0; t < 3; t += 0.01) if (up ? f(p, t) >= v : f(p, t) <= v) return t;
      return 9;
    };
    // Half way in, the door is open all the way.
    expect(doorAt('enter', at(seatAt, 'enter', 0.4, true))).toBe(1);
    expect(at(handsAt, 'enter', 0.2, true)).toBeGreaterThan(at(seatAt, 'enter', 0.98, true));
    expect(doorAt('exit', at(seatAt, 'exit', 0.6, false))).toBe(1);
    for (const p of ['walk', 'seat'] as const) expect(doorAt(p, 1)).toBe(0);
    expect([doorAt('enter', ENTER_SEC), seatAt('enter', ENTER_SEC), handsAt('enter', ENTER_SEC)]).toEqual([0, 1, 1]);
    expect([doorAt('exit', EXIT_SEC), seatAt('exit', EXIT_SEC), handsAt('exit', EXIT_SEC)]).toEqual([0, 0, 0]);
  });

  it('is offered only beside the door of the driver and only to someone who looks at it', () => {
    expect(canReach(-1.6, 0, 1, 0)).toBe(true);
    expect(canReach(-1.6, 0, -1, 0)).toBe(false);
    expect(canReach(1.6, 0, -1, 0)).toBe(false);
    expect(canReach(-1.6, 2.4, 1, 0)).toBe(false);
    expect(canReach(0, -3, 0, 1)).toBe(false);
  });
});

describe('steering wheel', () => {
  it('turns no farther than the hands can hold it and comes back by itself', () => {
    let w = 0;
    let most = 0;
    for (let t = 0; t < 3; t += 1 / 60) most = Math.max(most, Math.abs((w = steerTo(w, 1, 1 / 60, FULL_LOCK))));
    expect(most).toBeLessThanOrEqual(FULL_LOCK);
    expect(w).toBeGreaterThan(FULL_LOCK * 0.99);
    for (let t = 0; t < 3; t += 1 / 60) w = steerTo(w, 0, 1 / 60, FULL_LOCK);
    expect(Math.abs(w)).toBeLessThan(0.001);
    expect(steerTo(0, 5, 10, FULL_LOCK)).toBeLessThanOrEqual(FULL_LOCK);
  });
});
