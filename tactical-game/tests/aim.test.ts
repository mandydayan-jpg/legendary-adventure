import { Matrix4, Vector3 } from 'three';
import { afterAll, describe, expect, it } from 'vitest';
import type { Drift } from '../src/client/render/viewmodel.ts';
import { AXIS, HOLD, holdAt, OPTIC_EYE, SCOPE_EYE } from '../src/client/render/viewmodel.ts';
import { muzzle, TUBE_M } from '../src/shared/aim.ts';
import type { Kit, RoleId } from '../src/shared/arsenal.ts';
import { flight, kitOf, ROLES, WEAPONS, ZERO_M, zeroAngle } from '../src/shared/arsenal.ts';
import type { Input } from '../src/shared/core.ts';
import { BTN, CALM, idleInput, spreadOf } from '../src/shared/core.ts';
import type { Fighter } from '../src/shared/game.ts';
import { Game, hitBody, look } from '../src/shared/game.ts';
import { lerp, Rng } from '../src/shared/math.ts';
import { generateVillage } from '../src/shared/village.ts';
import { arena, wall } from './fixtures/arena.ts';
import { read } from './fixtures/pack.ts';

const said: Record<string, string> = {};
afterAll(() => console.info(Object.entries(said).map(([k, v]) => `  ${k}: ${v}`).join('\n')));

const KITS = ROLES.flatMap((r) => r.sights.map((sight) => ({ role: r.id as RoleId, sight, weapon: r.weapon }))).filter((k) => k.role !== 'BREACHER');
const village = generateVillage();

interface Line {
  x: number;
  y: number;
  z: number;
  d: [number, number, number];
}
/** What the camera does, written down a second time and on purpose without the code of the game: the eye between two steps, and mouse, recoil and shaking hands. */
function picture(f: Fighter, i: Input, before: Fighter['core']): Line {
  const { core: c } = f;
  const k = i.share ?? 1;
  return {
    x: lerp(before.x, c.x, k), y: lerp(before.y + before.tall + before.sink, c.y + c.tall + c.sink, k), z: lerp(before.z, c.z, k),
    d: look(i.yaw + lerp(before.ky + before.wy, c.sy + c.wy, k), i.pitch + lerp(before.kp + before.wp, c.sp + c.wp, k)),
  };
}
/** Fires with the given input and returns how far every round that landed was from the middle of the sight, in metres, and the distance. */
function rounds(g: Game, f: Fighter, steps: number, input: (k: number) => Input): { off: number; far: number }[] {
  const open: { far: number; at: [number, number, number] }[] = [];
  const out: { off: number; far: number }[] = [];
  for (let k = 0; k < steps + 75; k++) {
    const before = { ...f.core };
    const i = k < steps ? input(k) : idleInput(f.yaw);
    g.events = [];
    g.step((o) => (o === f ? i : idleInput(o.yaw)));
    if (g.events.some((e) => e.t === 'shot')) {
      const l = picture(f, i, before);
      const far = g.coll.raycast(l.x, l.y, l.z, ...l.d, 1200);
      open.push({ far, at: [l.x + l.d[0] * far, l.y + l.d[1] * far, l.z + l.d[2] * far] });
    }
    for (const e of g.events) {
      if (e.t !== 'impact') continue;
      // The round belongs to the closest open point.
      let best = -1;
      let off = Infinity;
      open.forEach((o, n) => {
        const q = Math.hypot(e.x - o.at[0], e.y - o.at[1], e.z - o.at[2]);
        if (q < off) [best, off] = [n, q];
      });
      out.push({ off, far: open[best]!.far });
      open.splice(best, 1);
    }
  }
  return out;
}

describe('rounds land in the middle of the sight', () => {
  /** Places all over the map from which something solid can be seen. */
  function* spots(g: Game, f: Fighter, seed: number, n: number): Generator<{ yaw: number; pitch: number; far: number }> {
    const rng = new Rng(seed);
    for (let k = 0; k < n; ) {
      const [x, z] = [rng.range(-230, 230), rng.range(-230, 230)];
      if (g.coll.blocked(x, g.floor(x, z), z, 0.4, 1.8)) continue;
      const [yaw, pitch] = [rng.range(-Math.PI, Math.PI), rng.range(-0.16, 0.22)];
      g.place(f, x, z, yaw);
      f.core.crouch = 0;
      const [ex, ey, ez] = g.eye(f);
      const far = g.coll.raycast(ex, ey, ez, ...look(yaw, pitch), 1200);
      if (far > 420 || far < 1) continue;
      k++;
      yield { yaw, pitch, far };
    }
  }
  it.each(KITS)('$role with $sight, one round after the other from 60 places', ({ role, sight }) => {
    const g = new Game(village, 4);
    const f = g.add('BLUE', 'x', kitOf(role, sight), role, 0, 222, 0);
    const rng = new Rng(9);
    let worst = 0;
    let farthest = 0;
    for (const { yaw, pitch, far } of spots(g, f, 31, 60)) {
      g.resupply(f);
      const share = rng.next();
      const r = rounds(g, f, 24, (k) => ({ ...idleInput(yaw), pitch, share, b: BTN.ADS | (k === 23 ? BTN.FIRE : 0) }));
      expect(r).toHaveLength(1);
      worst = Math.max(worst, r[0]!.off);
      farthest = Math.max(farthest, far);
    }
    said[`${role} ${sight}: farthest from the middle of the sight, 60 rounds, 1 to ${farthest.toFixed(0)} m`] = `${(worst * 1000).toFixed(3)} mm`;
    expect(worst).toBeLessThan(0.001);
  });

  it('also in a long burst, while walking sideways, while getting down and up, and with shaking hands', () => {
    const g = arena([wall(-60, -61, 60, -60, 40)]);
    const f = g.add('BLUE', 'x', kitOf('RIFLEMAN', 'EOTECH'), 'RIFLEMAN', 0, 0, 0);
    const rng = new Rng(2);
    const ways: [string, (k: number) => Partial<Input>, number][] = [
      ['burst', () => ({}), 0], ['walking sideways', (k) => ({ mx: Math.sin(k / 9) > 0 ? 1 : -1 }), 0], ['getting down and up', (k) => ({ b: BTN.ADS | BTN.FIRE | (k % 24 < 12 ? BTN.CROUCH : 0) }), 0], ['under fire and in shock', () => ({}), 1],
    ];
    for (const [name, way, trouble] of ways) {
      g.place(f, 0, 0, 0);
      g.resupply(f);
      const all: { off: number; far: number }[] = [];
      for (let n = 0; n < 4; n++) {
        g.resupply(f);
        all.push(...rounds(g, f, 60, (k) => {
          if (trouble) f.supp = f.shock = f.shockMax = 100;
          const b = BTN.ADS | (k > 15 ? BTN.FIRE : 0);
          return { ...idleInput(0.02 * Math.sin(k / 7)), pitch: 0.05 + 0.03 * Math.cos(k / 11), share: rng.next(), ...way(k), b: k > 15 ? (way(k).b ?? b) : b };
        }));
      }
      const worst = Math.max(...all.map((r) => r.off));
      said[`${name}: ${all.length} rounds at 60 m, farthest from the middle of the sight`] = `${(worst * 1000).toFixed(3)} mm`;
      expect(all.length).toBeGreaterThan(60);
      expect(worst).toBeLessThan(0.001);
    }
  });

  it('on a person and on the plates of the range at every distance', () => {
    const g = arena();
    const f = g.add('BLUE', 'x', kitOf('MARKSMAN'), 'MARKSMAN', 0, 0, 0);
    for (const d of [3, 10, 25, 50, 100, 200, 300, 400]) {
      const o = g.addRed('AK47', 'y', 0, -d, 0);
      o.brainless = true;
      const [ex, ey, ez] = g.eye(f);
      // The middle of the head, 13.5 cm in radius.
      const [hx, hy, hz] = [o.core.x, o.core.y + o.core.tall + 0.07, o.core.z];
      const yaw = Math.atan2(-(hx - ex), -(hz - ez));
      const pitch = Math.atan2(hy - ey, Math.hypot(hx - ex, hz - ez));
      const far = hitBody(o, ex, ey, ez, ...look(yaw, pitch), 1200).t;
      const l = look(yaw, pitch);
      let hit: { x: number; y: number; z: number; part: string } | null = null;
      for (let k = 0; k < 60 && !hit; k++) {
        g.events = [];
        g.step((q) => (q === f ? { ...idleInput(yaw), pitch, b: BTN.ADS | (k === 20 ? BTN.FIRE : 0) } : idleInput(q.yaw)));
        const e = g.events.find((q) => q.t === 'blood');
        if (e?.t === 'blood') hit = e;
      }
      expect(hit?.part).toBe('HEAD');
      expect(Math.hypot(hit!.x - ex - l[0] * far, hit!.y - ey - l[1] * far, hit!.z - ez - l[2] * far)).toBeLessThan(0.002);
      g.remove(o);
      g.resupply(f);
      for (let k = 0; k < 12; k++) g.step((q) => idleInput(q.yaw));
    }
  });

  it('was off before: the sight was set to 100 m only', () => {
    const { v0, drag } = WEAPONS.M4;
    const off = (d: number): number => d * zeroAngle('M4') - flight(v0, drag, d).drop;
    said['before this change, M4 against the mark at 25 / 50 / 100 / 200 / 300 m'] = [25, 50, ZERO_M, 200, 300].map((d) => `${(off(d) * 100).toFixed(1)} cm`).join(', ');
    expect(Math.abs(off(300))).toBeGreaterThan(0.5);
  });
});

describe('cross without the sight', () => {
  it('the first round of a calm shooter goes exactly to its middle', () => {
    const g = arena([wall(-60, -21, 60, -20, 40)]);
    for (const role of ['RIFLEMAN', 'NEGEVIST', 'MAGIST', 'GRENADIER'] as const) {
      const f = g.add('BLUE', 'x', kitOf(role), role, 0, 0, 0);
      for (let n = 0; n < 12; n++) {
        const [r] = rounds(g, f, 40, (k) => ({ ...idleInput(0.01 * n), pitch: 0.02 * n, share: n / 11, b: k === 39 ? BTN.FIRE : 0 }));
        expect(r!.off).toBeLessThan(0.001);
      }
      g.remove(f);
    }
  });
  it('steps and bursts open it evenly round the middle', () => {
    const g = arena([wall(-60, -21, 60, -20, 40)]);
    const f = g.add('BLUE', 'x', kitOf('RIFLEMAN'), 'RIFLEMAN', 0, 0, 0);
    const at: [number, number][] = [];
    let shots = 0;
    for (let n = 0; n < 60; n++) {
      g.resupply(f);
      for (let k = 0; k < 75; k++) {
        g.events = [];
        const i = { ...idleInput(0), pitch: 0.1, b: k < 40 ? BTN.FIRE : 0 };
        // The view is held still, so only the spread is left.
        i.yaw -= f.core.ky;
        i.pitch -= f.core.kp;
        g.step((o) => (o === f ? i : idleInput(o.yaw)));
        for (const e of g.events) if (e.t === 'shot') {
          shots++;
          at.push([Math.atan2(-e.dx, -e.dz) - (i.yaw + f.core.sy), Math.asin(e.dy) - (i.pitch + f.core.sp)]);
        }
      }
    }
    const mean = [0, 1].map((a) => at.reduce((s, q) => s + q[a]!, 0) / at.length);
    const sigma = [0, 1].map((a) => Math.sqrt(at.reduce((s, q) => s + (q[a]! - mean[a]!) ** 2, 0) / at.length));
    said[`hip fire, ${shots} rounds in bursts: middle of the group from the middle of the cross, spread (one sigma)`] = `${mean.map((v) => (v * 1000).toFixed(2)).join(' / ')} mrad, ${sigma.map((v) => (v * 1000).toFixed(1)).join(' / ')} mrad`;
    // Three standard errors.
    for (const a of [0, 1]) expect(Math.abs(mean[a]!)).toBeLessThan((3 * sigma[a]!) / Math.sqrt(shots) + 0.0008);
    expect(sigma[0]!).toBeGreaterThan(0.004);
  });
  it('nothing opens it through the sight', () => {
    const g = arena();
    for (const { role, sight } of KITS) {
      const f = g.add('BLUE', 'x', kitOf(role, sight), role, 0, 0, 0);
      Object.assign(f.core, { ads: 1, vx: 3, bloom: 0.02 });
      expect(spreadOf(f.core, f.kit, { ...CALM, suppression: 100, stun: 1, shock: 1 })).toBe(0);
    }
  });
});

describe('barrel and eye', () => {
  type M4 = { muzzle: number[]; sight: number; rail: [number, number] };
  const near = (k: Kit): { line: number; eye: number; long: number } => {
    const h = HOLD[k.weapon]!;
    const m = read<{ meta: M4 }>(`guns/${h.set}.bin`).meta.meta;
    const long = -m.muzzle[2]!;
    if (k.sight === 'IRON' || k.sight === 'BUILT_IN') return { line: h.line, eye: h.eye, long };
    const o = read<{ meta: Record<string, { back: number }> }>('guns/optics.bin').meta.meta[k.sight]!;
    return { line: m.rail[0] + AXIS, eye: k.sight === 'TRIJICON' ? m.rail[1] + o.back + SCOPE_EYE : OPTIC_EYE, long };
  };
  const still: Drift = { x: 0, y: 0, z: 0, up: 0, left: 0, roll: 0 };

  it('the rules know where the muzzle is: the same place as in the picture', () => {
    let worst = 0;
    for (const { role, sight } of KITS) {
      const kit = kitOf(role, sight);
      const { line, eye, long } = near(kit);
      for (const a of [0, 1]) {
        const m = holdAt(new Matrix4(), HOLD[kit.weapon]!, { a, run: 0, crouch: 0, stow: 0, line, eye, window: false }, still);
        const p = new Vector3(0, 0, -long).applyMatrix4(m);
        const q = muzzle(kit, a)!;
        worst = Math.max(worst, Math.hypot(p.x - q[0], p.y - q[1], -p.z - q[2]));
      }
      const m = muzzle(kit, 1)!;
      if (role === 'RIFLEMAN' || role === 'NEGEVIST' || role === 'MAGIST') said[`${kit.weapon} ${sight}: muzzle against the line of sight`] = `${(-m[1] * 100).toFixed(1)} cm below, ${(m[0] * 100).toFixed(1)} cm to the side, ${(m[2] * 100).toFixed(0)} cm in front of the eye`;
    }
    expect(worst).toBeLessThan(0.002);
    const tube = read<{ meta: { muzzle: number[] } }>('guns/launcher.bin').meta.meta.muzzle;
    expect(tube[1]).toBeCloseTo(-TUBE_M, 5);
  });

  it('through the sight the weapon never turns against the view, whatever moves it', () => {
    const rng = new Rng(3);
    const axis = new Vector3();
    const on = new Vector3();
    for (const { role, sight } of KITS) {
      const kit = kitOf(role, sight);
      const { line, eye } = near(kit);
      const window = !(kit.sight === 'IRON' || kit.sight === 'BUILT_IN');
      for (let n = 0; n < 200; n++) {
        const r = (v: number): number => rng.range(-v, v);
        const m = holdAt(new Matrix4(), HOLD[kit.weapon]!, { a: 1, run: rng.next(), crouch: rng.next(), stow: 0, line, eye, window }, { x: r(0.02), y: r(0.02), z: r(0.05), up: r(6), left: r(6), roll: r(8) });
        axis.set(0, 0, -1).transformDirection(m);
        expect(Math.hypot(axis.x, axis.y)).toBeLessThan(1e-9);
        // Front post and rear sight stay on the line of sight. The window of an optic may move behind its mark by a few millimetres.
        on.set(0, line, -0.3).applyMatrix4(m);
        expect(Math.hypot(on.x, on.y)).toBeLessThan(window ? 0.0062 : 1e-9);
      }
    }
  });

  it('a wall that only the barrel touches stops the round, and the game says so before', () => {
    // A ledge 1 m in front of the eye that ends 3 cm below the line of sight. The barrel is 7 cm below it.
    const g = arena([wall(-5, -1.3, 5, -1, 1.63), wall(-60, -51, 60, -50, 40)]);
    const f = g.add('BLUE', 'x', kitOf('RIFLEMAN', 'EOTECH'), 'RIFLEMAN', 0, 0, 0);
    f.core.ads = 1;
    const from = { x: 0, y: 1.66, z: 0, yaw: 0, pitch: 0 };
    const b = g.barrel(f, from);
    expect(b).not.toBeNull();
    expect(b!.z + b!.dz * b!.d).toBeCloseTo(-1, 3);
    const [r] = rounds(g, f, 30, (k) => ({ ...idleInput(0), b: BTN.ADS | (k === 29 ? BTN.FIRE : 0) }));
    expect(r!.off).toBeGreaterThan(48);
    // 9 cm higher the barrel is free too, and the round goes to the middle again.
    expect(g.barrel(f, { ...from, y: 1.75 })).toBeNull();
    // The same wall does not count when it is behind the target or far away.
    const far = arena([wall(-5, -20.3, 5, -20, 1.63), wall(-60, -51, 60, -50, 40)]);
    const h = far.add('BLUE', 'x', kitOf('RIFLEMAN', 'EOTECH'), 'RIFLEMAN', 0, 0, 0);
    h.core.ads = 1;
    expect(far.barrel(h, from)).toBeNull();
  });
});

describe('launcher', () => {
  it('the round bursts at the point behind the mark', () => {
    let worst = 0;
    for (const d of [12, 25, 50, 100, 150, 200, 300, 400]) {
      const g = arena([wall(-60, -d - 1, 60, -d, 40)]);
      g.add('BLUE', 'x', kitOf('GRENADIER'), 'GRENADIER', 0, 0, 0);
      const pitch = 0.02;
      let boom: { x: number; y: number; z: number } | null = null;
      for (let k = 0; k < 400 && !boom; k++) {
        g.events = [];
        g.step(() => ({ ...idleInput(0), pitch, b: BTN.ADS | (k === 2 ? BTN.MODE : 0) | (k === 40 ? BTN.FIRE : 0) }));
        const e = g.events.find((q) => q.t === 'boom');
        if (e?.t === 'boom') boom = e;
      }
      const at = 1.66 + Math.tan(pitch) * d;
      // The blast is set 12 cm above the point where the round stops, 4 cm before the wall.
      const off = Math.hypot(boom!.x, boom!.y - 0.12 - at, boom!.z + d);
      worst = Math.max(worst, off);
      expect(off).toBeLessThan(0.08);
    }
    said['40 mm round, 12 to 400 m: farthest from the middle of the sight'] = `${(worst * 100).toFixed(1)} cm (stops 4 cm before the wall)`;
  });
});
