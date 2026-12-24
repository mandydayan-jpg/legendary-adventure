import { afterAll, describe, expect, it } from 'vitest';
import { FRAGMENTS, GRENADES, kitOf, SHELLS } from '../src/shared/arsenal.ts';
import { BTN, CMD, DT, idleInput, PIN_SEC } from '../src/shared/core.ts';
import type { Fighter, Game } from '../src/shared/game.ts';
import { arena, wall } from './fixtures/arena.ts';

const said: string[] = [];
afterAll(() => console.info(said.join('\n')));
/** Height of a grenade that lies on the ground, as the rules set off its blast. */
const LYING = 0.14;
const KINDS = ['FRAG', 'HE'] as const;

const stand = (g: Game, side: 'BLUE' | 'RED', x: number, z: number): Fighter => {
  const f = side === 'BLUE' ? g.addBlue('RIFLEMAN', 'x', x, z, 0) : g.addRed('AK47', 'y', x, z, 0);
  f.brainless = true;
  return f;
};
const wait = (g: Game, sec: number): void => {
  for (let t = 0; t < sec - 1e-6; t += DT) g.step((f) => idleInput(f.yaw));
};
const untouched = (f: Fighter): void => {
  expect(f.alive).toBe(true);
  expect([f.hp, f.wound, f.shock, f.slow]).toEqual([100, 0, 0, 0]);
};

describe('0 to 5 m from a grenade', () => {
  it('has the radii that were asked for', () => {
    expect(FRAGMENTS.lethalM).toBe(5);
    expect([GRENADES[0]!.radiusM, SHELLS[0]!.radiusM]).toEqual([15, 15]);
  });
  it.each(KINDS)('%s kills everyone in the open: enemy, friend and the one who threw it, standing or crouching', (kind) => {
    for (const d of [0, 0.5, 1, 2, 3, 4, 4.5, 4.99, 5]) for (const crouch of [0, 1] as const) {
      const g = arena();
      const all = [stand(g, 'RED', d, 0), stand(g, 'BLUE', -d, 0), stand(g, 'BLUE', 0, d)];
      for (const f of all) f.core.crouch = crouch;
      g.blast(kind, 0, LYING, 0, all[2]!.id);
      for (const f of all) {
        expect(f.alive, `${d} m`).toBe(false);
        expect(f.hp).toBe(0);
      }
      expect(g.events.filter((e) => e.t === 'down')).toHaveLength(3);
    }
  });
  it('partly hidden is not hidden: whoever shows any part of the body dies', () => {
    // A wall of 1 m, 2 m from the grenade, over which the head can be reached. Then a wall that leaves one shoulder free.
    const low = arena([wall(1.8, -4, 2, 4, 1)]);
    const a = stand(low, 'RED', 3, 0);
    low.blast('FRAG', 0, LYING, 0, 0);
    expect(a.alive).toBe(false);
    const thin = arena([wall(1.8, -4, 2, 0.05, 3)]);
    const b = stand(thin, 'RED', 3, 0);
    thin.blast('FRAG', 0, LYING, 0, 0);
    expect(b.alive).toBe(false);
  });
  it('cover that hides the whole body takes all damage, only the pressure of being under fire is left', () => {
    for (const kind of KINDS) {
      const g = arena([wall(1.8, -4, 2, 4, 2.6)]);
      const near = stand(g, 'RED', 2.4, 0);
      const far = stand(g, 'RED', 4.9, 1);
      g.blast(kind, 0, LYING, 0, 0);
      for (const f of [near, far]) {
        untouched(f);
        expect(f.supp).toBeGreaterThan(20);
      }
    }
  });
  it('behind sandbags of 1.05 m getting down saves, standing does not', () => {
    for (const crouch of [0, 1] as const) {
      const g = arena([wall(1.6, -3, 2, 3, 1.05)]);
      const f = stand(g, 'RED', 2.4, 0);
      f.core.crouch = crouch;
      g.blast('FRAG', 0, LYING, 0, 0);
      expect(f.alive).toBe(crouch === 1);
    }
  });
  it('an opening lets fragments through, the wall beside it does not', () => {
    // A wall with a doorway of 1 m.
    const g = arena([wall(-6, 1.9, -0.5, 2.1, 3), wall(0.5, 1.9, 6, 2.1, 3)]);
    const inDoor = stand(g, 'RED', 0, 4);
    const beside = stand(g, 'RED', 2.5, 3);
    g.blast('FRAG', 0, LYING, 0, 0);
    expect(inDoor.alive).toBe(false);
    untouched(beside);
  });
});

describe('more than 5 and up to 15 m', () => {
  const at = (kind: (typeof KINDS)[number], d: number): Fighter => {
    const g = arena();
    const f = stand(g, 'RED', d, 0);
    g.blast(kind, 0, LYING, 0, 0);
    return f;
  };
  it.each(KINDS)('%s wounds, shocks and slows down, less and less with the distance, and never kills a healthy fighter', (kind) => {
    let last = { dmg: Infinity, wound: Infinity, shock: Infinity, slow: Infinity };
    for (let d = 5.01; d <= 15.0001; d += 0.333) {
      const f = at(kind, Math.min(15, d));
      expect(f.alive).toBe(true);
      const now = { dmg: 100 - f.hp, wound: f.wound, shock: f.shock, slow: f.slow };
      for (const k of ['dmg', 'wound', 'shock', 'slow'] as const) {
        expect(now[k], `${k} at ${d.toFixed(2)} m`).toBeGreaterThan(0);
        expect(now[k]).toBeLessThan(last[k]);
      }
      last = now;
    }
    if (kind === 'FRAG') {
      said.push('  m      damage  wound s  shock s  slower s');
      for (const d of [5, 5.01, 6, 8, 10, 12, 14, 15, 15.01, 20]) {
        const f = at(kind, d);
        said.push(`  ${d.toFixed(2).padStart(5)}  ${(100 - f.hp).toFixed(1).padStart(6)}  ${f.wound.toFixed(1).padStart(7)}  ${f.shock.toFixed(1).padStart(7)}  ${f.slow.toFixed(1).padStart(8)}${f.alive ? '' : '  dead'}`);
      }
    }
  });
  it('still wounds at exactly 15 m', () => {
    const f = at('FRAG', 15);
    expect(100 - f.hp).toBeCloseTo(FRAGMENTS.damage[0], 6);
    expect(f.wound).toBeGreaterThan(0);
  });
  it('does nothing behind a wall', () => {
    const g = arena([wall(6, -3, 6.2, 3, 2.6)]);
    const f = stand(g, 'RED', 8, 0);
    g.blast('FRAG', 0, LYING, 0, 0);
    untouched(f);
  });
  it('kills someone who had little left', () => {
    const g = arena();
    const f = stand(g, 'RED', 10, 0);
    f.hp = 20;
    g.blast('FRAG', 0, LYING, 0, 0);
    expect(f.alive).toBe(false);
  });
  it('slows the steps to about half, stops running, shakes the view and keeps the wound open until its time is over', () => {
    const go = (hit: boolean, b: number): { way: number; sprint: number; shake: number; f: Fighter; g: Game } => {
      const g = arena();
      const f = g.addBlue('RIFLEMAN', 'x', 8, 0, 0);
      if (hit) g.blast('FRAG', 0, LYING, 0, 0);
      let sprint = 0;
      let shake = 0;
      const { z } = f.core;
      for (let k = 0; k < 60; k++) {
        g.step(() => ({ ...idleInput(0), mz: 1, b }));
        sprint = Math.max(sprint, f.core.sprint);
        shake = Math.max(shake, Math.hypot(f.core.wp, f.core.wy));
      }
      return { way: z - f.core.z, sprint, shake, f, g };
    };
    const [well, hurt, runs, limps] = [go(false, 0), go(true, 0), go(false, BTN.SPRINT), go(true, BTN.SPRINT)];
    expect(hurt.way / well.way).toBeGreaterThan(0.35);
    expect(hurt.way / well.way).toBeLessThan(0.6);
    expect([runs.sprint, limps.sprint]).toEqual([1, 0]);
    expect(well.shake).toBe(0);
    expect(hurt.shake).toBeGreaterThan(0.004);
    said.push(`  8 m away: ${(100 - hurt.f.hp).toFixed(0)} damage, 2 seconds of walking bring ${hurt.way.toFixed(1)} m instead of ${well.way.toFixed(1)} m, the view shakes by up to ${((hurt.shake * 180) / Math.PI).toFixed(2)} degrees`);
    const { f, g } = hurt;
    const { hp, wound } = f;
    wait(g, wound - 0.2);
    expect(f.hp).toBe(hp);
    wait(g, 6);
    expect(f.hp).toBeGreaterThan(hp);
    expect([f.wound, f.shock, f.slow]).toEqual([0, 0, 0]);
  });
});

describe('more than 15 m', () => {
  it.each(KINDS)('%s does nothing at all', (kind) => {
    for (const d of [15.01, 15.5, 17, 20, 30, 60]) {
      const g = arena();
      const all = [stand(g, 'RED', d, 0), stand(g, 'BLUE', 0, d)];
      g.blast(kind, 0, LYING, 0, 0);
      for (const f of all) {
        untouched(f);
        expect(f.supp).toBe(0);
      }
      expect(g.events.filter((e) => e.t === 'fragments' || e.t === 'down')).toHaveLength(0);
      expect(g.events.filter((e) => e.t === 'boom')).toHaveLength(1);
    }
  });
});

describe('a whole throw', () => {
  it('goes off once after its time, and the three zones hold round the place where it came to rest', () => {
    const plan = (reds: [number, number][]): { g: Game; boom: { x: number; z: number; t: number }[]; reds: Fighter[]; me: Fighter; thrown: number } => {
      const g = arena();
      const me = g.addBlue('RIFLEMAN', 'x', 0, 0, 0);
      const list = reds.map(([x, z]) => stand(g, 'RED', x, z));
      const boom: { x: number; z: number; t: number }[] = [];
      let thrown = 0;
      for (let k = 0; k < 200; k++) {
        g.events = [];
        g.step((f) => (f === me ? { ...idleInput(0), pitch: 0.42, cmd: k === 0 ? CMD.FRAG : 0, b: k * DT < PIN_SEC + 0.3 ? BTN.THROW : 0 } : idleInput(f.yaw)));
        for (const e of g.events) {
          if (e.t === 'throw') thrown = g.time;
          if (e.t === 'boom') boom.push({ x: e.x, z: e.z, t: g.time });
        }
      }
      return { g, boom, reds: list, me, thrown };
    };
    const first = plan([]);
    expect(first.boom).toHaveLength(1);
    const { x, z, t } = first.boom[0]!;
    expect(t - first.thrown).toBeCloseTo(GRENADES[0]!.fuseSec, 1);
    expect(Math.hypot(x, z)).toBeGreaterThan(15);
    // The same throw again, now with people in the three zones.
    const { reds, boom, me } = plan([[x + 3, z], [x, z - 5], [x + 9, z], [x, z - 14.9], [x + 15.1, z], [x - 22, z]]);
    expect(Math.hypot(boom[0]!.x - x, boom[0]!.z - z)).toBeLessThan(1e-6);
    expect(reds.map((f) => f.alive)).toEqual([false, false, true, true, true, true]);
    expect(reds.map((f) => f.wound > 0 || !f.alive)).toEqual([true, true, true, true, false, false]);
    expect(reds.slice(4).map((f) => f.hp)).toEqual([100, 100]);
    expect(me.hp).toBe(100);
    said.push(`  thrown at 24 degrees and set off after ${(t - first.thrown).toFixed(2)} s, ${Math.hypot(x, z).toFixed(1)} m away: 3 and 5 m dead, 9 and 14.9 m wounded, 15.1 and 22 m unhurt`);
  });
  it('the round of the launcher follows the same rule at the wall it hits', () => {
    const g = arena([wall(-8, -31, 8, -30, 6)]);
    const me = g.add('BLUE', 'x', kitOf('GRENADIER'), 'GRENADIER', 0, 0, 0);
    const reds = [stand(g, 'RED', 3, -29), stand(g, 'RED', 9, -28), stand(g, 'RED', 4, -14), stand(g, 'RED', 0, -34)];
    for (let k = 0; k < 90; k++) g.step((f) => (f === me ? { ...idleInput(0), pitch: 0, b: BTN.ADS | (k === 2 ? BTN.MODE : 0) | (k === 40 ? BTN.FIRE : 0) } : idleInput(f.yaw)));
    // In the open, wounded, too far away, and behind the wall.
    expect(reds.map((f) => f.alive)).toEqual([false, true, true, true]);
    expect(reds[1]!.wound).toBeGreaterThan(0);
    untouched(reds[2]!);
    untouched(reds[3]!);
  });
});
