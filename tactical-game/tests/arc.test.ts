import { afterAll, describe, expect, it } from 'vitest';
import type { Gaze } from '../src/shared/aim.ts';
import { gaze, gazeOf } from '../src/shared/aim.ts';
import { FRAGMENTS, GRENADES } from '../src/shared/arsenal.ts';
import type { Input } from '../src/shared/core.ts';
import { BTN, CMD, DT, idleInput, PIN_SEC } from '../src/shared/core.ts';
import type { Fighter, Flight } from '../src/shared/game.ts';
import { Game, makeFlight } from '../src/shared/game.ts';
import { Rng } from '../src/shared/math.ts';
import { generateVillage } from '../src/shared/village.ts';
import { arena, wall } from './fixtures/arena.ts';

const said: string[] = [];
afterAll(() => console.info(said.join('\n')));
const RAD = Math.PI / 180;

/** Eye and direction as the picture after this step shows them. */
const seen = (f: Fighter, yaw: number, pitch: number): Gaze => {
  const e = gazeOf(f.core, gaze());
  e.yaw += yaw;
  e.pitch += pitch;
  return e;
};
interface Thrown {
  /** Where the preview says it goes, taken in the moment the hand opens, and the same one step earlier. */
  plan: Flight;
  before: Flight;
  /** Places of the grenade after each step, and where and when it went off. */
  way: [number, number, number][];
  boom: { x: number; y: number; z: number; t: number } | null;
}
/** Pulls the arm back, holds it and lets go. `walk` moves the thrower during all of it. */
function hurl(g: Game, f: Fighter, yaw: number, pitch: number, walk: Partial<Input> = {}): Thrown {
  const others = (o: Fighter): Input => idleInput(o.yaw);
  const hold = Math.ceil((PIN_SEC + 0.2) / DT);
  const input = (b: number, cmd = 0): Input => ({ ...idleInput(yaw), pitch, ...walk, b: (walk.b ?? 0) | b, cmd });
  g.step((o) => (o === f ? input(0, CMD.FRAG) : others(o)));
  for (let k = 0; k < hold; k++) g.step((o) => (o === f ? input(BTN.THROW) : others(o)));
  const before = g.predict(f, seen(f, yaw, pitch), false, makeFlight())!;
  g.events = [];
  g.step((o) => (o === f ? input(0) : others(o)));
  expect(g.events.filter((e) => e.t === 'throw')).toHaveLength(1);
  const plan = g.predict(f, seen(f, yaw, pitch), false, makeFlight())!;
  const p = g.flyers.at(-1)!;
  const way: [number, number, number][] = [[p.x, p.y, p.z]];
  let boom: Thrown['boom'] = null;
  for (let k = 2; k < 200 && !boom; k++) {
    g.events = [];
    g.step(others);
    way.push([p.x, p.y, p.z]);
    for (const e of g.events) if (e.t === 'boom') boom = { x: p.x, y: p.y, z: p.z, t: k * DT };
  }
  return { plan, before, way, boom };
}
/** Largest distance between the preview and the flight, in metres. */
function apart(plan: Flight, way: readonly [number, number, number][]): number {
  let most = 0;
  way.forEach(([x, y, z], k) => {
    const i = Math.min(k + 1, plan.n - 1) * 3;
    most = Math.max(most, Math.hypot(plan.path[i]! - x, plan.path[i + 1]! - y, plan.path[i + 2]! - z));
  });
  return most;
}

describe('arc of a grenade in the hand', () => {
  it('is exactly the way the grenade then takes, over all bounces, to the place where it goes off', () => {
    const boxes = [wall(-6, -14, 6, -13.5, 3), wall(5, -12, 5.3, 4, 2.1), wall(-9, -20, -4, -18, 1), wall(-3, -8, -1, -7, 0.9)];
    let most = 0;
    let n = 0;
    let bounced = 0;
    for (const yaw of [0, 25, -40, 90, 180]) for (const pitch of [-50, -12, 0, 14, 30, 62]) {
      const g = arena(boxes);
      const f = g.addBlue('RIFLEMAN', 'x', 0, 0, 0);
      const { plan, before, way, boom } = hurl(g, f, yaw * RAD, pitch * RAD);
      most = Math.max(most, apart(plan, way), apart(before, way));
      expect(boom).not.toBeNull();
      expect(Math.hypot(boom!.x - plan.end.x, boom!.y - plan.end.y, boom!.z - plan.end.z)).toBeLessThan(1e-9);
      expect(plan.end.t).toBeCloseTo(boom!.t, 9);
      expect(plan.end.t).toBeCloseTo(GRENADES[0]!.fuseSec, 1);
      if (plan.hit && plan.hit.n < plan.n) bounced++;
      n++;
    }
    expect(most).toBeLessThan(1e-9);
    expect(bounced).toBeGreaterThan(20);
    said.push(`  ${n} throws from a standstill: the preview and the flight differ by ${(most * 1000).toFixed(6)} mm at most, bounces included`);
  });

  it('carries the speed of the thrower and still shows the true place', () => {
    const go = (walk: Partial<Input>): Thrown => {
      const g = arena();
      return hurl(g, g.addBlue('RIFLEMAN', 'x', 0, 0, 0), 0, 20 * RAD, walk);
    };
    const start = (t: Thrown): [number, number] => [t.plan.path[0]!, t.plan.path[2]!];
    const rel = (t: Thrown): [number, number] => [t.plan.hit!.x - start(t)[0], t.plan.hit!.z - start(t)[1]];
    const [still, ahead, back, side] = [go({}), go({ mz: 1 }), go({ mz: -1 }), go({ mx: 1 })];
    expect(-rel(ahead)[1]).toBeGreaterThan(-rel(still)[1] + 3);
    expect(-rel(back)[1]).toBeLessThan(-rel(still)[1] - 2);
    expect(rel(side)[0]).toBeGreaterThan(rel(still)[0] + 3);
    let late = 0;
    for (const t of [still, ahead, back, side]) {
      expect(apart(t.plan, t.way)).toBeLessThan(1e-9);
      late = Math.max(late, apart(t.before, t.way));
    }
    // One step earlier the thrower was one step farther back.
    expect(late).toBeLessThan(0.2);
    said.push(`  first impact ${(-rel(still)[1]).toFixed(1)} m ahead when standing, ${(-rel(ahead)[1]).toFixed(1)} m when walking forward, ${(-rel(back)[1]).toFixed(1)} m when walking back, ${rel(side)[0].toFixed(1)} m to the side when walking sideways`);
  });

  it('puts the mark on the surface that is really hit, and turns it to face the way the surface does', () => {
    const g = arena([wall(-4, -10.3, 4, -10, 3)]);
    const f = g.addBlue('RIFLEMAN', 'x', 0, 0, 0);
    const front = g.predict(f, seen(f, 0, 0), false, makeFlight())!.hit!;
    expect(front.z).toBeCloseTo(-10, 6);
    expect([front.nx, front.ny, front.nz]).toEqual([0, 0, 1]);
    const ground = g.predict(f, seen(f, 90 * RAD, 0), false, makeFlight())!.hit!;
    expect(ground.y).toBeCloseTo(0, 6);
    expect([ground.nx, ground.ny, ground.nz]).toEqual([0, 1, 0]);
    // Over the wall when the view is raised.
    const over = g.predict(f, seen(f, 0, 38 * RAD), false, makeFlight())!.hit!;
    expect(over.z).toBeLessThan(-10.3);
    expect(over.y).toBeCloseTo(0, 6);
  });

  it('starts at the hand, and a wall beside or in front of the thrower keeps the hand on this side of it', () => {
    const v = generateVillage();
    const g = new Game(v);
    const f = g.addBlue('RIFLEMAN', 'x', 0, 222, 0);
    const rng = new Rng(77);
    const out = makeFlight();
    let near = 0;
    let least = Infinity;
    let n = 0;
    for (let k = 0; k < 60000 && n < 6000; k++) {
      const x = (rng.next() - 0.5) * 240;
      const z = (rng.next() - 0.5) * 240;
      // Pressed against something: this is where a hand could reach through it.
      const p = { x, y: g.floor(x, z), z };
      if (v.coll.blocked(p.x, p.y, p.z, 0.32, 1.8)) continue;
      const a = rng.next() * Math.PI * 2;
      for (let s = 0; s < 14; s++) v.coll.move(p, Math.cos(a) * 0.15, Math.sin(a) * 0.15, 0.32, 1.8);
      if (v.coll.blocked(p.x, p.y, p.z, 0.3, 1.8)) continue;
      g.place(f, p.x, p.z, 0, p.y);
      const yaw = rng.next() * Math.PI * 2;
      const e = seen(f, yaw, (rng.next() - 0.5) * 2);
      g.predict(f, e, false, out);
      const [hx, hy, hz] = [out.path[0]!, out.path[1]!, out.path[2]!];
      const reach = Math.hypot(hx - e.x, hy - e.y, hz - e.z);
      if (reach < 0.465) near++;
      least = Math.min(least, reach);
      // Nothing solid between the eye and the open hand, nor around the grenade in it.
      expect(v.coll.clear(e.x, e.y, e.z, hx, hy, hz)).toBe(true);
      for (const b of v.boxes) if (hx > b.x0 && hx < b.x1 && hy > b.y0 && hy < b.y1 && hz > b.z0 && hz < b.z1) expect.unreachable('the hand is inside of a wall');
      n++;
    }
    expect(near).toBeGreaterThan(200);
    said.push(`  ${n} places in the village: the hand is held back by a wall in ${near} of them, least ${(least * 100).toFixed(0)} cm from the eye, never inside or behind something`);
  });

  it('shows the same place as the rules for the round in the launcher', () => {
    const g = arena([wall(-20, -60.4, 20, -60, 9), wall(-3, -31, 3, -30, 1.2)]);
    const f = g.addBlue('GRENADIER', 'x', 0, 0, 0);
    for (let k = 0; k < 40; k++) g.step(() => ({ ...idleInput(0), b: BTN.ADS | (k === 2 ? BTN.MODE : 0) }));
    for (const pitch of [0, 0.03, -0.04]) {
      // Loaded and through the sight again after the round before.
      Object.assign(f.core, { shell: 0, reloadT: 0, ads: 1 });
      const plan = g.predict(f, seen(f, 0, pitch), true, makeFlight())!;
      expect(plan.hit).not.toBeNull();
      const boom: { x: number; y: number; z: number }[] = [];
      f.core.fireT = -1;
      for (let k = 0; k < 90; k++) {
        g.events = [];
        g.step(() => ({ ...idleInput(0), pitch, b: BTN.ADS | (k === 1 ? BTN.FIRE : 0) }));
        for (const e of g.events) if (e.t === 'boom') boom.push(e);
      }
      expect(boom).toHaveLength(1);
      expect(Math.hypot(boom[0]!.x - plan.end.x, boom[0]!.y - 0.12 - plan.end.y, boom[0]!.z - plan.end.z)).toBeLessThan(1e-6);
    }
  });
});

describe('warning of the own fragments', () => {
  const danger = (g: Game, yaw: number, pitch: number, x = 0, z = 0): Flight => {
    const f = g.addBlue('RIFLEMAN', 'x', x, z, 0);
    return g.predict(f, seen(f, yaw, pitch), false, makeFlight())!;
  };
  it('kill at up to 5 m, wound at up to 15 m, nothing beyond', () => {
    const at = (f: Flight): number => Math.hypot(f.end.x, f.end.z);
    // Against a wall three steps ahead it comes back to the feet.
    const [feet, close, far] = [danger(arena([wall(-4, -3.4, 4, -3, 4)]), 0, 0), danger(arena(), 0, -0.42), danger(arena(), 0, 0.35)];
    expect(at(feet)).toBeLessThan(FRAGMENTS.lethalM);
    expect(at(close)).toBeGreaterThan(FRAGMENTS.lethalM);
    expect(at(close)).toBeLessThan(GRENADES[0]!.radiusM);
    expect(at(far)).toBeGreaterThan(GRENADES[0]!.radiusM);
    expect([feet.danger, close.danger, far.danger]).toEqual([2, 1, 0]);
  });
  it('is gone when a wall hides the whole body, and stays when the wall is too low', () => {
    // Thrown steeply over a wall right in front: it comes down close behind it.
    for (const [high, danger_] of [[2.4, 0], [1.1, 1]] as const) {
      const g = arena([wall(-8, -2.3, 8, -2, high)]);
      const f = danger(g, 0, 1.12);
      expect(f.end.z).toBeLessThan(-2.3);
      expect(Math.hypot(f.end.x, f.end.z)).toBeLessThan(15);
      expect(f.danger, `wall of ${high} m`).toBe(danger_);
      // And the rules agree with the warning.
      const [me] = g.fighters;
      g.blast('FRAG', f.end.x, f.end.y + 0.1, f.end.z, me!.id);
      expect(me!.hp < 100).toBe(danger_ > 0);
    }
  });
});
