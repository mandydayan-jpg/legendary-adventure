import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import grips from '../data/grips.json' with { type: 'json' };
import { ArmIk, LIMITS } from '../src/client/render/ik.ts';
import cases from './fixtures/ik.json' with { type: 'json' };

const v = (a: number[]): Vector3 => new Vector3(a[0], a[1], a[2]);
describe('arm with limited joints', () => {
  it('gives the same arm as the solver that placed the hands', () => {
    const k = new ArmIk();
    for (const c of cases) {
      k.solve(v(c.S), v(c.W), v(c.d), v(c.s), v(c.n), c.up, c.fore, c.left, c.prefer);
      expect(Math.hypot(k.ex - c.elbow[0]!, k.ey - c.elbow[1]!, k.ez - c.elbow[2]!)).toBeLessThan(1e-3);
      for (const a of ['elbow', 'flex', 'side', 'roll'] as const) expect(Math.abs(k[a] - c.angles[a])).toBeLessThan(0.5);
      expect(k.miss).toBeCloseTo(c.miss, 6);
    }
  });
  it('never stretches the arm', () => {
    const k = new ArmIk();
    for (const c of cases) {
      k.solve(v(c.S), v(c.W), v(c.d), v(c.s), v(c.n), c.up, c.fore, c.left, c.prefer);
      expect(Math.hypot(k.ex - k.sx, k.ey - k.sy, k.ez - k.sz)).toBeCloseTo(c.up, 4);
      expect(Math.hypot(k.ex - c.W[0]!, k.ey - c.W[1]!, k.ez - c.W[2]!)).toBeCloseTo(c.fore, 4);
    }
  });
});
describe('hands on the weapons', () => {
  const joints = Object.entries(grips).flatMap(([w, g]) => Object.entries(g).flatMap(([side, h]) => Object.entries((h as { check: { joints: Record<string, Record<string, number>> } }).check.joints).map(([pose, j]) => ({ w, side, pose, j }))));
  it.each(joints)('$w $side $pose stays inside the limits of the joints', ({ j }) => {
    for (const k of ['elbow', 'flex', 'side', 'roll'] as const) {
      expect(j[k]).toBeGreaterThanOrEqual(LIMITS[k][0] - 1);
      expect(j[k]).toBeLessThanOrEqual(LIMITS[k][1] + 1);
    }
  });
});
