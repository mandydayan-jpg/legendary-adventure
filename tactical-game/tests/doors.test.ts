import { afterAll, describe, expect, it } from 'vitest';
import { Brain, Opponents } from '../src/shared/ai.ts';
import { BTN, DT, idleInput, RADIUS } from '../src/shared/core.ts';
import type { Door } from '../src/shared/doors.ts';
import { DOOR_H, DOOR_REACH, DOOR_W, doorYaw } from '../src/shared/doors.ts';
import type { Fighter, GameEvent } from '../src/shared/game.ts';
import { Game } from '../src/shared/game.ts';
import { generateVillage } from '../src/shared/village.ts';

const village = generateVillage();
const { list } = village.doors;
const said: Record<string, string> = {};
afterAll(() => console.info(Object.entries(said).map(([k, v]) => `  ${k}: ${v}`).join('\n')));

const start = (): Game => {
  const g = new Game(village, 3);
  g.events = [];
  return g;
};
/** Yaw of someone who looks at the doorway from outside (1) or from inside (-1). */
const facing = (q: Door, side: 1 | -1): number => Math.atan2(q.nx * side, q.nz * side);
/** Puts a soldier in front of a door. across: metres to the right of its middle, seen from outside. */
function before(g: Game, q: Door, side: 1 | -1, d: number, crouch = 0, across = 0): Fighter {
  const f = g.fighters[0] ?? g.addBlue('RIFLEMAN', 'x', 0, 222, 0);
  f.core.crouch = crouch ? 1 : 0;
  g.place(f, q.x + q.nx * d * side + q.nz * across, q.z + q.nz * d * side - q.nx * across, facing(q, side));
  return f;
}
/** Behind some doorways the wall between the rooms ends in the middle, so one walks past it on one side. */
const lane = (q: Door): number => (q.in ? 0 : 0.42);
/** Runs the game, collects events. b: buttons held in the first step and in the others. */
function run(g: Game, sec: number, yaw: number, first = 0, rest = 0, mz = 0): GameEvent[] {
  const out: GameEvent[] = [];
  for (let k = 0; k < Math.round(sec / DT); k++) {
    g.events = [];
    g.step((f) => (f === g.fighters[0] ? { ...idleInput(yaw), mz, b: rest | (k ? 0 : first) } : idleInput(f.yaw)));
    out.push(...g.events);
  }
  return out;
}
const barred = (q: Door, y: number, across: number): boolean => {
  const [ux, uz] = [q.nz, -q.nx];
  const [x, z] = [q.x + ux * across, q.z + uz * across];
  return !village.coll.clear(x + q.nx * 0.5, q.y + y, z + q.nz * 0.5, x - q.nx * 0.5, q.y + y, z - q.nz * 0.5);
};

describe('doors of the village', () => {
  it('hang in every doorway that can be walked through and are closed at the start', () => {
    const open = village.buildings.flatMap((b) => b.openings.filter((o) => o.kind === 'open' && o.door));
    expect(list.length).toBe(open.length);
    said['doors'] = `${list.length}: ${list.filter((q) => !q.inner).length} from outside, ${list.filter((q) => q.inner).length} between rooms; ${village.breaches.filter((b) => b.kind === 'DOOR').length} more are locked steel doors`;
    for (const q of list) {
      expect([q.at, q.to, q.leaves.every((s) => s.on)]).toEqual([0, 0, true]);
      // Nothing can be seen, shot or thrown through, from the threshold to the lintel and from jamb to jamb.
      for (const y of [0.1, 1.1, 1.66, 2.1]) for (const a of [-0.7, -0.35, -0.05, 0.05, 0.35, 0.7]) expect(barred(q, y, a)).toBe(true);
    }
  });

  it('stop a person who runs into them', () => {
    const g = start();
    for (const side of [1, -1] as const) {
      const q = list[0]!;
      const f = before(g, q, side, 1.5);
      run(g, 1.5, facing(q, side), 0, BTN.SPRINT, 1);
      const left = ((f.core.x - q.x) * q.nx + (f.core.z - q.z) * q.nz) * side;
      expect(left).toBeGreaterThan(RADIUS);
      expect(left).toBeLessThan(RADIUS + 0.06);
    }
  });

  it('open away from the person, let them pass, and close behind them', () => {
    const g = start();
    let slowest = 0;
    expect(list.every((q) => q.out)).toBe(true);
    said['doors with room on one side only'] = `${list.filter((q) => !q.in).length}, they open to the outside`;
    for (const q of list) {
      for (const side of [1, -1] as const) {
        const f = before(g, q, side, 1.25, 0, lane(q));
        const yaw = facing(q, side);
        expect(g.doorHint(f)).toEqual({ door: q, open: false });
        const seen = run(g, 0.9, yaw, BTN.USE);
        expect(seen.filter((e) => e.t === 'door').map((e) => (e as { act: string }).act)).toEqual(['OPEN']);
        const way = q.in ? -side : 1;
        expect([q.at, q.to]).toEqual([way, way]);
        let t = 0;
        const through = (): number => ((f.core.x - q.x) * q.nx + (f.core.z - q.z) * q.nz) * side;
        for (; through() > -1.25 && t < 3; t += DT) run(g, DT, yaw, 0, 0, 1);
        slowest = Math.max(slowest, t);
        expect(t).toBeLessThan(1.2);
        // Turns round and closes it again.
        const back = facing(q, -side as 1 | -1);
        run(g, DT * 2, back);
        expect(g.doorHint(f)).toEqual({ door: q, open: true });
        const acts = run(g, 1.2, back, BTN.USE).filter((e) => e.t === 'door').map((e) => (e as { act: string }).act);
        expect(acts).toEqual(['CLOSE', 'SHUT']);
        expect(barred(q, 1.1, 0.3)).toBe(true);
      }
    }
    said['walking through an open door'] = `at most ${slowest.toFixed(2)} s for 2.45 m`;
  });

  it('do not cut into walls, furniture or anything else on their way', () => {
    const near = (q: Door): number[] => village.boxes.flatMap((b, i) => (b.x0 < q.x + 2 && b.x1 > q.x - 2 && b.z0 < q.z + 2 && b.z1 > q.z - 2 && b.y0 < q.y + DOOR_H - 0.06 && b.y1 > q.y + 0.03 ? [i] : []));
    const g = start();
    let deepest = 0;
    let where = '';
    for (const q of list) {
      const boxes = near(q);
      for (const side of [1, -1] as const) {
        before(g, q, side, 1.2);
        const yaw = facing(q, side);
        for (let k = 0; k < 30; k++) {
          run(g, DT, yaw, k ? 0 : BTN.USE);
          for (const s of q.leaves)
            for (let a = -1; a <= 1; a += 0.1)
              for (const b of [-1, 1]) {
                const x = s.x + s.c * a * s.hx + s.s * b * s.hz;
                const z = s.z - s.s * a * s.hx + s.c * b * s.hz;
                for (const i of boxes) {
                  const w = village.boxes[i]!;
                  const d = Math.min(x - w.x0, w.x1 - x, z - w.z0, w.z1 - z);
                  if (d > deepest) [deepest, where] = [d, `door ${q.id}, solid ${i}`];
                }
              }
        }
        g.v.doors.reset();
      }
    }
    said['deepest cut of a leaf into a solid'] = `${(deepest * 1000).toFixed(0)} mm ${where}`;
    expect(deepest).toBeLessThan(0.03);
  });

  it('move the person back who opens one towards themselves', () => {
    const g = start();
    const q = list.find((d) => !d.in)!;
    const f = before(g, q, 1, 0.42, 0, 0.42);
    let least = 9;
    for (let k = 0; k < 40; k++) {
      run(g, DT, facing(q, 1), k ? 0 : BTN.USE);
      for (const s of q.leaves) least = Math.min(least, RADIUS - village.coll.depthIn(s, f.core.x, f.core.z, RADIUS));
    }
    expect(q.at).toBe(1);
    expect(least).toBeGreaterThan(RADIUS - 0.035);
  });

  it('wait for somebody who stands in the way and go on afterwards', () => {
    const g = start();
    const q = list[0]!;
    const f = before(g, q, 1, 1.2);
    const other = g.addRed('AK47', 'y', q.x - q.nx * 0.55, q.z - q.nz * 0.55, 0);
    run(g, 1.5, facing(q, 1), BTN.USE);
    expect(q.to).toBe(-1);
    expect(Math.abs(q.at)).toBeLessThan(0.9);
    for (const s of q.leaves) expect(village.coll.depthIn(s, other.core.x, other.core.z, RADIUS - 0.03)).toBe(0);
    g.remove(other);
    run(g, 1.2, facing(q, 1));
    expect(q.at).toBe(-1);
    void f;
  });

  it('are opened slowly and quietly by someone who crouches', () => {
    const time = (crouch: number): { sec: number; quiet: boolean } => {
      const g = start();
      const q = list[0]!;
      before(g, q, 1, 1.1, crouch);
      let quiet = false;
      let sec = 0;
      for (; Math.abs(q.at) < 0.8 && sec < 4; sec += DT)
        for (const e of run(g, DT, facing(q, 1), sec ? 0 : BTN.USE, crouch ? BTN.CROUCH : 0)) if (e.t === 'door' && e.act === 'OPEN') quiet = e.quiet;
      return { sec, quiet };
    };
    const [fast, slow] = [time(0), time(1)];
    said['time until a door is open wide enough'] = `${fast.sec.toFixed(2)} s standing, ${slow.sec.toFixed(2)} s crouched`;
    expect([fast.quiet, slow.quiet]).toEqual([false, true]);
    expect(fast.sec).toBeLessThan(0.5);
    expect(slow.sec).toBeGreaterThan(fast.sec * 2);
  });
});

describe('prompt at a door', () => {
  it('only appears in reach, in front and in sight', () => {
    const g = start();
    for (const q of list) {
      const f = before(g, q, 1, 1.2);
      expect(g.doorHint(f)?.door).toBe(q);
      f.yaw = facing(q, -1);
      expect(g.doorHint(f)).toBeNull();
      f.yaw = facing(q, 1) + 1.2;
      expect(g.doorHint(f)?.door === q).toBe(false);
      // Looking down at the threshold or a little to the side is good enough.
      f.yaw = facing(q, 1) + 0.3;
      f.pitch = -0.5;
      expect(g.doorHint(f)?.door).toBe(q);
      g.place(f, q.x + q.nx * (DOOR_REACH + 0.25), q.z + q.nz * (DOOR_REACH + 0.25), facing(q, 1));
      expect(g.doorHint(f)).toBeNull();
    }
    // From inside a wall's width beside the doorway the wall hides the leaf.
    let hidden = 0;
    for (const q of list) {
      if (q.inner) continue;
      const [ux, uz] = [q.nz, -q.nx];
      const f = before(g, q, 1, 1.2);
      g.place(f, q.x + q.nx * 0.55 + ux * (DOOR_W / 2 + 0.7), q.z + q.nz * 0.55 + uz * (DOOR_W / 2 + 0.7), facing(q, 1));
      expect(g.doorHint(f)).toBeNull();
      hidden++;
    }
    said['doors not offered through a wall'] = `${hidden} of ${hidden}`;
  });

  it('says that a locked door needs a charge and never opens it by hand', () => {
    const g = start();
    const locked = village.breaches.filter((b) => b.kind === 'DOOR');
    expect(locked.length).toBeGreaterThan(5);
    for (const b of locked) {
      const [x, z] = [(b.box.x0 + b.box.x1) / 2 + b.nx * 1.2, (b.box.z0 + b.box.z1) / 2 + b.nz * 1.2];
      const f = g.fighters[0] ?? g.addBlue('RIFLEMAN', 'x', x, z, 0);
      g.place(f, x, z, Math.atan2(b.nx, b.nz));
      expect(g.doorHint(f)).toBeNull();
      expect(g.useHint(f)).toMatchObject({ breach: b, can: false, why: 'ROLE' });
      run(g, 0.5, f.yaw, BTN.USE);
      expect(village.coll.gone[b.solid]).toBe(0);
    }
  });
});

describe('path behind a door that was blown open', () => {
  it('leads into the room and back to the square', () => {
    const g = start();
    const { nav } = village;
    let more = 0;
    for (const b of village.breaches.filter((q) => q.kind === 'DOOR')) {
      const [x, z] = [(b.box.x0 + b.box.x1) / 2, (b.box.z0 + b.box.z1) / 2];
      expect(nav.isFree(x, z)).toBe(false);
      g.openBreach(b.id);
      expect(nav.comp[nav.idx(0, 9)]).toBe(nav.mainComp);
      expect(nav.findPath(x + b.nx * 1.5, z + b.nz * 1.5, 0, 9)).not.toBeNull();
      if (nav.isFree(x, z)) more++;
    }
    said['locked doors that opponents can walk through after a charge'] = `${more} of ${village.breaches.filter((q) => q.kind === 'DOOR').length}`;
    expect(more).toBeGreaterThan(5);
    g.restore();
  });
});

describe('reset of the village', () => {
  it('closes every door, also those that were left open, and puts blown panels back', () => {
    const g = start();
    const paths = Uint8Array.from(village.nav.blocked);
    const f = before(g, list[0]!, 1, 1.2);
    for (const q of list) g.swing(q, f, false);
    for (const b of village.breaches) g.openBreach(b.id);
    run(g, 1.5, 0);
    expect(list.every((q) => Math.abs(q.at) === 1)).toBe(true);
    expect(barred(list[0]!, 1.1, 0.3)).toBe(false);
    expect(village.breaches.every((b) => village.coll.gone[b.solid] === 1)).toBe(true);
    g.restore();
    for (const q of list) {
      expect([q.at, q.was, q.to]).toEqual([0, 0, 0]);
      expect(barred(q, 1.1, 0.3)).toBe(true);
    }
    expect(village.breaches.every((b) => village.coll.gone[b.solid] === 0)).toBe(true);
    const other = village.nav.blocked.reduce((n, v, i) => n + (v === paths[i] ? 0 : 1), 0);
    expect(other).toBe(0);
    // Half way open when it happens.
    g.swing(list[5]!, f, false);
    run(g, 0.2, 0);
    expect(list[5]!.at).not.toBe(0);
    g.restore();
    run(g, 0.5, 0);
    expect(list[5]!.at).toBe(0);
  });

  it('happens for every new game', () => {
    const g = start();
    const f = before(g, list[2]!, -1, 1.2);
    g.swing(list[2]!, f, false);
    run(g, 1, 0);
    expect(list[2]!.at).toBe(1);
    new Game(village, 9);
    expect(list.every((q) => q.at === 0 && q.to === 0)).toBe(true);
  });
});

describe('opponents and doors', () => {
  it('open the doors on their way', () => {
    const g = start();
    // From inside a house to a place in the street.
    let tried = 0;
    for (const q of list.filter((d) => !d.inner && d.in).slice(0, 12)) {
      g.restore();
      for (const f of [...g.fighters]) g.remove(f);
      const f = g.addRed('AK47', 'y', q.x - q.nx * 2.2, q.z - q.nz * 2.2, doorYaw(q));
      const b = new Brain(f, false, 5);
      const walk = b as unknown as { go: (g: Game, x: number, z: number, hug: boolean) => void; path: number[] | null; set: (s: string, t: number) => void };
      walk.go(g, q.x + q.nx * 1.2, q.z + q.nz * 1.2, false);
      walk.set('MOVE', 0);
      if (walk.path?.length !== 2) continue;
      tried++;
      for (let t = 0; t < 8 && walk.path; t += DT) {
        g.events = [];
        g.step(() => b.think(g));
      }
      expect(Math.hypot(f.core.x - q.x - q.nx * 1.2, f.core.z - q.z - q.nz * 1.2)).toBeLessThan(0.8);
    }
    said['opponents who walked out of a closed house'] = `${tried} of ${tried}`;
    expect(tried).toBeGreaterThan(5);
  });

  it('hear a door that is thrown open, not one that is opened with care', () => {
    for (const [crouch, heard] of [[0, true], [1, false]] as const) {
      const g = start();
      const q = list[0]!;
      before(g, q, 1, 1.1, crouch);
      const foes = new Opponents(g, 1);
      const f = g.addRed('AK47', 'y', q.x + q.nx * 9, q.z + q.nz * 9, facing(q, -1));
      foes.brains.set(f.id, new Brain(f, true, 1));
      const got: number[] = [];
      foes.brains.get(f.id)!.hear = (_, x, z, loud) => {
        const d = Math.hypot(x - f.core.x, z - f.core.z);
        if (d <= loud) got.push(d);
      };
      for (let k = 0; k < 40; k++) {
        g.events = [];
        g.step((o) => (o === g.fighters[0] ? { ...idleInput(facing(q, 1)), b: (k ? 0 : BTN.USE) | (crouch ? BTN.CROUCH : 0) } : idleInput(o.yaw)));
        foes.update();
      }
      expect(got.length > 0).toBe(heard);
    }
  });
});
