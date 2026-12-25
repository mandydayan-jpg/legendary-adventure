import { afterAll, describe, expect, it } from 'vitest';
import { loudness } from '../src/shared/ai.ts';
import { CLIMB, climbAt, holdOn, posture } from '../src/shared/climb.ts';
import type { Box } from '../src/shared/collision.ts';
import type { Input } from '../src/shared/core.ts';
import { BTN, bodyHeight, DT, idleInput, RADIUS } from '../src/shared/core.ts';
import type { Fighter, GameEvent } from '../src/shared/game.ts';
import { Game } from '../src/shared/game.ts';
import { generateVillage } from '../src/shared/village.ts';
import { arena, wall } from './fixtures/arena.ts';

const said: Record<string, string> = {};
afterAll(() => console.info(Object.entries(said).map(([k, v]) => `  ${k}: ${v}`).join('\n')));

/** Yard walls of the village are 1.1 or 2.1 m high and .28 m thick. This one stands 3 m to the north and the soldier looks at it. */
const LOW = wall(-6, -3.28, 6, -3, 1.1);
const HIGH = wall(-6, -3.28, 6, -3, 2.1);
type Frame = { x: number; y: number; z: number; eye: number; vz: number; climbing: boolean; air: boolean };
interface Run {
  g: Game;
  f: Fighter;
  events: GameEvent[];
  frames: Frame[];
}
function go(boxes: Box[], role: 'RIFLEMAN' | 'MAGIST' = 'RIFLEMAN'): Run {
  const g = arena(boxes);
  const f = g.addBlue(role, 'x', 0, 0, 0);
  return { g, f, events: [], frames: [] };
}
/** Runs the game with the same buttons, collects events and where the body was. */
function run(r: Run, sec: number, i: Partial<Input> | ((k: number) => Partial<Input>)): Run {
  for (let k = 0; k < Math.round(sec / DT); k++) {
    r.g.events = [];
    r.g.step((f) => (f === r.f ? { ...idleInput(0), ...(typeof i === 'function' ? i(k) : i) } : idleInput(f.yaw)));
    r.events.push(...r.g.events);
    const c = r.f.core;
    r.frames.push({ x: c.x, y: c.y, z: c.z, eye: c.y + c.tall + c.sink, vz: c.vz, climbing: c.climb !== null, air: c.air });
  }
  return r;
}
/** Shortest distance from the eye to a solid while the body is on its way. */
function clearance(r: Run, b: Box): number {
  let least = 9;
  for (const p of r.frames) least = Math.min(least, Math.hypot(Math.max(b.x0 - p.x, 0, p.x - b.x1), Math.max(b.y0 - p.eye, 0, p.eye - b.y1), Math.max(b.z0 - p.z, 0, p.z - b.z1)));
  return least;
}
const time = (r: Run): number => r.frames.filter((p) => p.climbing).length * DT;
const kinds = (r: Run): string[] => r.events.filter((e) => e.t === 'climb' || e.t === 'land' || e.t === 'step').map((e) => e.t);

describe('over a wall in a fight', () => {
  it('runs up to a chest-high wall and vaults it without losing its speed', () => {
    const r = run(go([LOW]), 3, { mz: 1, b: BTN.SPRINT | BTN.JUMP });
    const c = r.events.find((e) => e.t === 'climb');
    expect(c).toMatchObject({ high: false, quiet: false });
    const before = Math.abs(r.frames[r.frames.findIndex((p) => p.climbing) - 1]!.vz);
    const after = Math.abs(r.frames[r.frames.findLastIndex((p) => p.climbing) + 1]!.vz);
    said['low wall, running'] = `${time(r).toFixed(2)} s, ${before.toFixed(1)} m/s before and ${after.toFixed(1)} m/s after it, eye never closer than ${clearance(r, LOW).toFixed(2)} m to the wall`;
    expect(time(r)).toBeLessThan(0.75);
    expect(after).toBeGreaterThan(2.4);
    expect(r.f.core.z).toBeLessThan(-6);
    expect(r.f.core.y).toBe(0);
    expect(clearance(r, LOW)).toBeGreaterThan(0.25);
  });

  it('pulls itself up on a wall higher than a person', () => {
    const r = run(go([HIGH]), 3.5, { mz: 1, b: BTN.SPRINT | BTN.JUMP });
    expect(r.events.find((e) => e.t === 'climb')).toMatchObject({ high: true, quiet: false });
    said['high wall, running'] = `${time(r).toFixed(2)} s on the wall, eye never closer than ${clearance(r, HIGH).toFixed(2)} m to it`;
    expect(time(r)).toBeLessThan(1.35);
    expect(r.f.core.z).toBeLessThan(-4.5);
    expect(clearance(r, HIGH)).toBeGreaterThan(0.2);
    // Lets go on top and drops down.
    expect(r.events.filter((e) => e.t === 'land')).toEqual([expect.objectContaining({ hard: false, quiet: false })]);
  });

  it('moves the eye smoothly from the first to the last moment', () => {
    const limits: [string, number, number][] = [];
    for (const [name, box, b] of [['low', LOW, BTN.SPRINT | BTN.JUMP], ['high', HIGH, BTN.SPRINT | BTN.JUMP], ['low quiet', LOW, BTN.CROUCH | BTN.JUMP], ['high quiet', HIGH, BTN.CROUCH | BTN.JUMP]] as const) {
      const r = run(go([box]), 7, { mz: 1, b });
      const i0 = r.frames.findIndex((p) => p.climbing);
      const i1 = r.frames.findLastIndex((p) => p.climbing);
      expect(i0).toBeGreaterThan(0);
      let fastest = 0;
      let jolt = 0;
      let when = 0;
      for (let i = i0 - 1; i <= i1 + 1; i++) {
        const [a, p, q] = [r.frames[i - 1]!, r.frames[i]!, r.frames[i + 1]!];
        fastest = Math.max(fastest, Math.hypot(q.z - p.z, q.eye - p.eye) / DT);
        const now = Math.hypot(q.z - 2 * p.z + a.z, q.eye - 2 * p.eye + a.eye) / DT;
        if (now > jolt) [jolt, when] = [now, (i - i0 + 1) / (i1 - i0 + 1)];
      }
      said[`eye, ${name}`] = `at most ${fastest.toFixed(1)} m/s, largest change of speed in one step ${jolt.toFixed(2)} m/s, after ${(when * 100).toFixed(0)} % of ${((i1 - i0 + 1) * DT).toFixed(2)} s`;
      limits.push([name, fastest, jolt]);
    }
    for (const [name, fastest, jolt] of limits) {
      expect(fastest).toBeLessThan(name.includes('quiet') ? 3 : 6.5);
      expect(jolt).toBeLessThan(name.includes('quiet') ? 0.9 : 1.6);
    }
  });

  it('works from standing in front of the wall and out of a jump', () => {
    const stand = run(go([LOW]), 0.1, {});
    stand.g.place(stand.f, 0, -2.4, 0);
    run(stand, 1.5, (k) => ({ b: k === 0 ? BTN.JUMP : 0 }));
    expect(stand.f.core.z).toBeLessThan(-3.28 - RADIUS);
    // Too far away at first: jumps, and grips the edge as soon as it is in reach.
    const jump = run(go([HIGH]), 0.1, {});
    jump.g.place(jump.f, 0, -1.2, 0);
    run(jump, 2.6, { mz: 1, b: BTN.JUMP });
    expect(jump.frames.findIndex((p) => p.air)).toBeLessThan(jump.frames.findIndex((p) => p.climbing));
    expect(jump.f.core.z).toBeLessThan(-3.28 - RADIUS);
  });

  it('takes longer with a machine gun', () => {
    const [m4, mag] = (['RIFLEMAN', 'MAGIST'] as const).map((role) => time(run(go([HIGH], role), 4.5, { mz: 1, b: BTN.JUMP })));
    said['high wall with M4 and MAG'] = `${m4!.toFixed(2)} s and ${mag!.toFixed(2)} s`;
    expect(mag).toBeGreaterThan(m4! * 1.1);
  });
});

describe('over a wall without noise', () => {
  it('goes slowly, stays low and hardly makes a sound', () => {
    for (const box of [LOW, HIGH]) {
      const fast = run(go([box]), 3.5, { mz: 1, b: BTN.JUMP });
      const slow = run(go([box]), 8, { mz: 1, b: BTN.CROUCH | BTN.JUMP });
      expect(slow.events.find((e) => e.t === 'climb')).toMatchObject({ quiet: true, high: box === HIGH });
      expect(slow.f.core.z).toBeLessThan(-3.28 - RADIUS);
      const top = (r: Run): number => Math.max(...r.frames.map((p) => p.eye)) - box.y1;
      const loud = (r: Run): number => Math.max(...r.events.map(loudness));
      said[`${box.y1} m high`] = `fast ${time(fast).toFixed(2)} s, head ${top(fast).toFixed(2)} m above the wall, heard at ${loud(fast)} m; quiet ${time(slow).toFixed(2)} s, ${top(slow).toFixed(2)} m, ${loud(slow)} m`;
      expect(time(slow)).toBeGreaterThan(time(fast) * 1.4);
      expect(top(slow)).toBeLessThan(top(fast) - 0.12);
      expect(loud(slow)).toBeLessThanOrEqual(3);
      expect(loud(fast)).toBeGreaterThanOrEqual(14);
      // Lands on the feet, crouched, and the wall never touches the eye.
      expect(slow.f.core.crouch).toBe(1);
      expect(clearance(slow, box)).toBeGreaterThan(0.2);
    }
  });
});

describe('what cannot be climbed', () => {
  const tries = (boxes: Box[], b = BTN.JUMP | BTN.SPRINT): Run => run(go(boxes), 3, { mz: 1, b });
  it('walls that are too high, too low, blocked above or without a place behind them', () => {
    expect(kinds(tries([wall(-6, -3.28, 6, -3, 2.4)]))).not.toContain('climb');
    // A kerb is simply stepped onto.
    expect(kinds(tries([wall(-6, -3.28, 6, -3, 0.4)]))).not.toContain('climb');
    expect(kinds(tries([LOW, wall(-6, -3.4, 6, -2.8, 2.6, 2.15)]))).not.toContain('climb');
    expect(kinds(tries([LOW, wall(-6, -3.6, 6, -3.28, 3)]))).not.toContain('climb');
    // A chasm behind a parapet on a roof 6 m above the street.
    const roof = [wall(-6, -3, 6, 4, 6), wall(-6, -3, 6, -2.8, 6.85)];
    const r = go(roof);
    r.g.place(r.f, 0, 1, 0, 6);
    run(r, 2, { mz: 1, b: BTN.JUMP });
    expect(kinds(r)).not.toContain('climb');
    expect(r.f.core.y).toBeGreaterThanOrEqual(6);
  });

  it('nothing behind the back or beside the shoulder', () => {
    for (const move of [{ mz: -1 }, { mx: 1 }, { mx: -1 }]) {
      const r = go([LOW]);
      r.g.place(r.f, 0, -2.6, 0);
      const yaw = move.mz ? Math.PI : (Math.PI / 2) * move.mx!;
      run(r, 1, { ...move, yaw, b: BTN.JUMP });
      expect(kinds(r)).not.toContain('climb');
    }
  });

  it('deep things are climbed onto, not over', () => {
    const block = wall(-3, -6, 3, -3, 1.4);
    const r = go([block]);
    run(r, 2, (k) => ({ mz: k < 26 ? 1 : 0, b: BTN.JUMP }));
    expect(r.f.core.y).toBeCloseTo(1.4, 3);
    expect(r.f.core.z).toBeLessThan(-3);
  });

  it('nobody gets through a window or into a house that is closed', () => {
    const v = generateVillage();
    const g = new Game(v, 3);
    const f = g.addBlue('RIFLEMAN', 'x', 0, 222, 0);
    let n = 0;
    for (const b of v.buildings)
      for (const o of b.openings) {
        if (o.kind !== 'window' || (!o.nx && !o.nz)) continue;
        for (const crouch of [0, 1]) {
          const x = (o.x0 + o.x1) / 2 + o.nx * 0.62;
          const z = (o.z0 + o.z1) / 2 + o.nz * 0.62;
          if (v.coll.blocked(x, v.terrain.at(x, z), z, RADIUS, 1.7)) continue;
          const yaw = Math.atan2(o.nx, o.nz);
          g.place(f, x, z, yaw);
          for (let k = 0; k < 4; k++) g.step((q) => ({ ...idleInput(q === f ? yaw : 0), mz: 1, b: BTN.JUMP | (crouch ? BTN.CROUCH : 0) }));
          expect(f.core.climb).toBeNull();
          n++;
        }
      }
    said['windows tried from outside'] = String(n);
    expect(n).toBeGreaterThan(100);
  });
});

describe('strength and interruptions', () => {
  it('costs strength and gives the arms a moment of rest', () => {
    const r = go([LOW]);
    r.g.place(r.f, 0, -2.4, 0);
    run(r, DT, { mz: 1, b: BTN.JUMP });
    expect(r.f.core.stamina).toBeLessThanOrEqual(100 - CLIMB.stamina.vault.fast);
    while (r.f.core.climb) run(r, DT, { mz: 1 });
    expect(r.f.core.climbRest).toBeCloseTo(CLIMB.rest.fast, 5);
    const tired = go([HIGH]);
    tired.g.place(tired.f, 0, -2.4, 0);
    tired.f.core.stamina = CLIMB.stamina.pull.fast - 1;
    run(tired, DT, { b: BTN.JUMP });
    expect(tired.f.core.climb).toBeNull();
  });

  it('goes back down when the player pulls back in time, not after that', () => {
    const r = go([HIGH]);
    r.g.place(r.f, 0, -2.4, 0);
    run(r, 0.4, { b: BTN.JUMP });
    expect(r.f.core.climb).not.toBeNull();
    run(r, 0.6, { mz: -1 });
    expect(r.f.core.climb).toBeNull();
    expect([r.f.core.y, r.f.core.air]).toEqual([0, false]);
    expect(r.f.core.z).toBeGreaterThan(-2.6);
    const late = go([HIGH]);
    late.g.place(late.f, 0, -2.4, 0);
    run(late, 0.9, { b: BTN.JUMP });
    run(late, 1, { mz: -0.5 });
    expect(late.f.core.z).toBeLessThan(-3.28);
  });

  it('keeps both hands busy: no round, no sight, and a reload has to begin again', () => {
    const r = go([HIGH]);
    r.g.place(r.f, 0, -2.4, 0);
    r.f.core.ammo = 10;
    run(r, 0.3, { b: BTN.RELOAD });
    expect(r.f.core.reloadT).toBeGreaterThan(0);
    run(r, 0.7, { b: BTN.JUMP | BTN.FIRE | BTN.ADS });
    expect([r.f.core.reloadT, r.f.core.ammo, r.f.core.ads]).toEqual([0, 10, 0]);
    expect(r.events.some((e) => e.t === 'shot')).toBe(false);
  });

  it('falls from the wall when hit on the way', () => {
    const r = go([HIGH]);
    r.g.place(r.f, 0, -2.4, 0);
    run(r, 0.75, { b: BTN.JUMP });
    expect(r.f.core.y).toBeGreaterThan(0.6);
    r.f.alive = false;
    run(r, 1.5, {});
    expect(r.f.core.climb).toBeNull();
    expect(r.g.coll.blocked(r.f.core.x, r.f.core.y, r.f.core.z, 0.05, 0.4)).toBe(false);
  });
});

describe('walls of the village', () => {
  it('can be climbed in both ways, from both sides, and always end in a free place', () => {
    const v = generateVillage();
    const g = new Game(v, 3);
    const f = g.addBlue('RIFLEMAN', 'x', 0, 222, 0);
    const out = posture();
    const sum = { walls: 0, tried: 0, over: 0, onto: 0, low: 0, high: 0 };
    const fails: string[] = [];
    v.yardWalls.forEach((w, id) => {
      sum.walls++;
      const alongX = w.x1 - w.x0 > w.z1 - w.z0;
      for (const side of [1, -1]) {
        const [nx, nz] = alongX ? [0, side] : [side, 0];
        for (let s = 0.7; s < (alongX ? w.x1 - w.x0 : w.z1 - w.z0) - 0.7; s += 1.7) {
          const x = alongX ? w.x0 + s : (side > 0 ? w.x1 : w.x0) + nx * 0.6;
          const z = alongX ? (side > 0 ? w.z1 : w.z0) + nz * 0.6 : w.z0 + s;
          const y = g.floor(x, z);
          if (v.coll.blocked(x, y, z, RADIUS, 1.7) || Math.abs(y - v.terrain.at(x, z)) > 0.3) continue;
          for (const crouch of [0, 1]) {
            const yaw = Math.atan2(nx, nz);
            f.core.stamina = 100;
            f.core.crouch = crouch ? 1 : 0;
            f.core.climbRest = 0;
            g.place(f, x, z, yaw);
            const key = (b: number) => (q: Fighter): Input => ({ ...idleInput(q === f ? yaw : 0), b: b | (crouch ? BTN.CROUCH : 0) });
            g.step(key(BTN.JUMP));
            sum.tried++;
            const p = f.core.climb;
            if (!p) continue;
            sum[p.high ? 'high' : 'low']++;
            sum[p.onto ? 'onto' : 'over']++;
            for (let k = 0; k <= 40; k++) {
              climbAt(p, k / 40, out);
              const eye = [p.x + p.dx * out.along, out.y + out.tall, p.z + p.dz * out.along] as const;
              // A ball of 9 cm around the eye stays out of everything, so the picture never cuts into a wall.
              if (v.coll.blocked(eye[0], eye[1] - 0.09, eye[2], 0.09, 0.18)) fails.push(`wall ${id} eye in a solid after ${(k / 40).toFixed(2)}`);
            }
            const hold = holdOn(p, 0, { x: 0, y: 0, z: 0 });
            if (Math.abs(v.coll.ground(hold.x, hold.y - 0.2, hold.z) - p.top) > 0.03) fails.push(`wall ${id}: no edge under the hand`);
            for (let k = 0; k < 90 && (f.core.climb || f.core.air); k++) g.step(key(0));
            const c = f.core;
            // Nothing pushes the body away from where it came to rest.
            const m = { x: c.x, y: c.y, z: c.z };
            v.coll.move(m, 0, 0, RADIUS, bodyHeight(c.crouch));
            if (Math.hypot(m.x - c.x, m.z - c.z) > 0.002) fails.push(`wall ${id}: ends inside something`);
            if (!p.onto && ((c.x - x) * -nx + (c.z - z) * -nz < 0.9)) fails.push(`wall ${id}: not on the other side`);
            const inside = v.buildings.find((b) => b.kind === 'block' && c.y < 2 && c.x > b.x0 && c.x < b.x1 && c.z > b.z0 && c.z < b.z1);
            if (inside) fails.push(`wall ${id}: inside sealed building ${inside.id}`);
          }
        }
      }
    });
    said['yard walls'] = `${sum.walls}, ${sum.tried} tries: ${sum.low} vaults, ${sum.high} pull-ups, ${sum.tried - sum.low - sum.high} refused (no free place), ${sum.onto} ended on top`;
    expect([...new Set(fails)]).toEqual([]);
    expect(sum.low + sum.high).toBeGreaterThan(sum.tried * 0.8);
  });
});
