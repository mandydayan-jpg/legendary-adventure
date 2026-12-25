import { describe, expect, it } from 'vitest';
import { LIGHT_UNIFORMS } from '../src/client/render/glsl.ts';
import { dipped, glow, LAMPS, power, wire } from '../src/client/render/lamps.ts';
import { DT } from '../src/shared/core.ts';
import type { Drive } from '../src/shared/drive.ts';
import { CRANK_SEC, start, stop } from '../src/shared/drive.ts';
import type { Game } from '../src/shared/game.ts';
import { arena } from './fixtures/arena.ts';
import { read } from './fixtures/pack.ts';

interface Shown {
  lit: number;
  tail: number;
  back: number;
}
/** Vehicles on an empty plain, and what the picture shows of their lamps after every step. */
function yard(cars: [number, number, 0 | 1 | 2 | 3][] = [[0, 0, 0]]): { g: Game; list: Drive[]; seen: Shown[]; step(p?: { go?: number; hand?: boolean }): Shown | null } {
  const g = arena([], 5, cars);
  const { list } = g.v.fleet;
  const seen = list.map(() => ({ lit: 0, tail: 0, back: 0 }));
  const ground = { coll: g.coll, kind: () => 'ASPHALT' as const, wet: 0 };
  return {
    g, list, seen,
    step: (p = {}) => {
      g.v.fleet.step(ground, () => ({ go: 0, steer: 0, hand: false, ...p }), () => 1, () => {});
      return wire(list, seen, { x: 0, z: 0 }, DT);
    },
  };
}

describe('what the lamps show', () => {
  it('nothing before the ignition and while the starter turns, everything a tenth of a second after the engine runs', () => {
    const y = yard();
    const d = y.list[0]!;
    d.driver = 7;
    for (let i = 0; i < 30; i++) expect(y.step()).toBeNull();
    start(d);
    let on = 0;
    for (let t = DT; t < CRANK_SEC + 0.4; t += DT) {
      const lights = y.step();
      if (d.engine === 'CRANK') {
        expect(y.seen[0]).toEqual({ lit: 0, tail: 0, back: 0 });
        expect(lights).toBeNull();
      } else if (y.seen[0]!.lit === 1 && !on) on = t;
    }
    expect(on).toBeGreaterThan(CRANK_SEC - DT);
    expect(on).toBeLessThan(CRANK_SEC + 0.1 + 2 * DT);
  });

  it('nothing a sixth of a second after a stall, and after every other way to lose the engine', () => {
    const y = yard();
    const d = y.list[0]!;
    d.driver = 7;
    start(d);
    for (let t = 0; t < CRANK_SEC + 0.4; t += DT) y.step();
    expect(y.step()).toBe(y.seen[0]);
    stop(d);
    for (let t = 0; t < 0.2; t += DT) y.step();
    expect(y.seen[0]).toEqual({ lit: 0, tail: 0, back: 0 });
    expect(y.step()).toBeNull();
    // The village is put back: the light is gone as well, without a rest of it.
    start(d);
    for (let t = 0; t < CRANK_SEC + 0.4; t += DT) y.step();
    expect(y.seen[0]!.lit).toBe(1);
    y.g.restore();
    for (let t = 0; t < 0.2; t += DT) y.step();
    expect(y.seen[0]).toEqual({ lit: 0, tail: 0, back: 0 });
  });

  it('rear lamps that grow brighter with the foot brake but not with the handbrake, and white ones in reverse', () => {
    const y = yard();
    const d = y.list[0]!;
    d.driver = 7;
    start(d);
    for (let t = 0; t < CRANK_SEC + 0.4; t += DT) y.step({ hand: true });
    const calm = y.seen[0]!.tail;
    expect(calm).toBeGreaterThan(0.1);
    expect(calm).toBeLessThan(0.4);
    for (let t = 0; t < 3; t += DT) y.step({ go: 1 });
    expect(y.seen[0]!.tail).toBeCloseTo(calm, 6);
    expect(y.seen[0]!.back).toBe(0);
    for (let t = 0; t < 0.4; t += DT) y.step({ go: -1 });
    expect(y.seen[0]!.tail).toBe(1);
    for (let t = 0; t < 6; t += DT) y.step({ go: -1 });
    expect(d.gear).toBe(-1);
    expect(y.seen[0]!.back).toBe(1);
  });

  it('beams of the nearest vehicle whose lamps are on', () => {
    const y = yard([[0, -40, 0], [0, 12, 0], [30, 5, 0]]);
    for (const d of [y.list[0]!, y.list[2]!]) {
      d.driver = 7 + d.id;
      start(d);
    }
    let lights: Shown | null = null;
    for (let t = 0; t < CRANK_SEC + 0.4; t += DT) lights = y.step();
    // The second one stands nearer but is parked.
    expect(lights).toBe(y.seen[2]);
    expect(y.seen[1]!.lit).toBe(0);
  });
});

describe('light of the lamps', () => {
  it('is far stronger at night, and rises and falls without a jump', () => {
    expect(power(0, 1)).toBe(0);
    expect(power(1, 1)).toBeGreaterThan(30 * power(1, 0));
    expect(power(1, 0)).toBeGreaterThan(0);
    let v = 0;
    for (let t = 0; t < 0.2; t += 1 / 120) {
      const to = glow(v, 1, 1 / 120);
      expect(to - v).toBeLessThan(0.1);
      v = to;
    }
    expect(v).toBe(1);
  });

  it('ends just below the horizon and climbs at the side of the road', () => {
    // Per metre ahead: at the height of the lamps nothing dazzles.
    for (const a of [-0.6, -0.2, 0, 0.02]) expect(dipped(a, 0.012)).toBeLessThan(0.01);
    expect(dipped(0, -0.03)).toBeGreaterThan(0.6);
    expect(dipped(0.17, 0.02)).toBeGreaterThan(0.3);
    expect(dipped(-0.17, 0.02)).toBeLessThan(0.01);
    // A lamp at .94 m reaches the ground at least 60 m ahead on its left side, further on its right side.
    expect(dipped(0, -0.94 / 60)).toBeGreaterThan(0.35);
    expect(dipped(0.17, -0.94 / 100)).toBeGreaterThan(0.35);
    for (const [a, b] of [[1.01, -0.1], [-1.01, -0.1], [0, -1]] as const) expect(dipped(a, b)).toBe(0);
  });

  it('has the same pattern in the shaders as in the rules for the glare', () => {
    const body = /float dipped\(float a, float b, float soft\) \{([\s\S]*?)\n\}/.exec(LIGHT_UNIFORMS)![1]!.replace(/\bfloat\b/g, 'let');
    const clamp = (x: number, lo: number, hi: number): number => Math.min(Math.max(x, lo), hi);
    const smoothstep = (p: number, q: number, x: number): number => {
      const t = clamp((x - p) / (q - p), 0, 1);
      return t * t * (3 - 2 * t);
    };
    const shader = new Function('a', 'b', 'soft', 'clamp', 'smoothstep', 'min', 'exp', 'abs', body) as (...x: unknown[]) => number;
    let most = 0;
    for (let a = -1.1; a <= 1.1; a += 0.013) for (let b = -1; b <= 0.2; b += 0.0037) most = Math.max(most, Math.abs(shader(a, b, 0.011, clamp, smoothstep, Math.min, Math.exp, Math.abs) - dipped(a, b)));
    expect(most).toBeLessThan(1e-9);
  });

  it('comes from the places where the model has its lamps', () => {
    // Numbers of the materials in the model, see TABLE in cars.ts.
    const BULB = 21;
    const LED = 18;
    const S = 4 / 32767;
    const p = read<unknown>('cars/pickup.bin');
    const at = p.a.body0_p as Int16Array;
    const mat = p.a.body0_n as Int8Array;
    const middle = (kind: number, keep: (x: number, y: number, z: number) => boolean): { x: number; y: number; z: number } => {
      const lo = [9, 9, 9];
      const hi = [-9, -9, -9];
      for (let i = 0; i < at.length; i += 4) {
        const q = [Math.abs(at[i]! * S), at[i + 1]! * S, at[i + 2]! * S];
        if (Math.round(mat[i + 3]!) !== kind || !keep(q[0]!, q[1]!, q[2]!)) continue;
        q.forEach((v, k) => {
          lo[k] = Math.min(lo[k]!, v);
          hi[k] = Math.max(hi[k]!, v);
        });
      }
      const [x, y, z] = lo.map((v, k) => (v + hi[k]!) / 2) as [number, number, number];
      return { x, y, z };
    };
    const { head, tail } = LAMPS.pickup;
    // Two projectors on each side in front, a strip on each side behind.
    const a = middle(BULB, (_x, y, z) => z < -2 && y > 0.8);
    const b = middle(LED, (_x, _y, z) => z > 2);
    for (const [want, is, room] of [[head, a, 0.05], [tail, b, 0.06]] as const) for (const k of ['x', 'y', 'z'] as const) expect(Math.abs(want[k] - is[k]), `${k}: ${want[k]} for ${is[k].toFixed(3)}`).toBeLessThan(room);
  });
});
