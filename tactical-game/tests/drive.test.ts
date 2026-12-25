import { afterAll, describe, expect, it } from 'vitest';
import type { Box } from '../src/shared/collision.ts';
import type { Input } from '../src/shared/core.ts';
import { BTN, DT, idleInput } from '../src/shared/core.ts';
import type { Drive } from '../src/shared/drive.ts';
import { CRANK_SEC, lampsOn, lockAt, speedOf, STALL_M_S, start, WHEEL_LOCK, yawOf } from '../src/shared/drive.ts';
import { place } from '../src/shared/fleet.ts';
import type { Fighter, Game, GameEvent, GroundKind } from '../src/shared/game.ts';
import { Game as Rules } from '../src/shared/game.ts';
import { doorAt, ENTER_SEC, EXIT_SEC, FULL_LOCK, seatAt } from '../src/shared/ride.ts';
import type { Terrain } from '../src/shared/terrain.ts';
import { ENGINE_HITS_TO_BURN, SHAPES, STAGE } from '../src/shared/vehicles.ts';
import { generateVillage } from '../src/shared/village.ts';
import { arena, flat, wall } from './fixtures/arena.ts';

const said: Record<string, string> = {};
afterAll(() => console.info(Object.entries(said).map(([k, v]) => `  ${k}: ${v}`).join('\n')));
const DEG = 180 / Math.PI;
const n = (v: number, d = 1): string => v.toFixed(d);

/** A plain that rises towards -z. */
const slope = (deg: number): Terrain => {
  const k = Math.tan(deg / DEG);
  return { ...flat, at: (_x: number, z: number) => -z * k, normal: () => [0, Math.cos(deg / DEG), Math.sin(deg / DEG)], raycast: (_x: number, _y: number, _z: number, _dx: number, _dy: number, _dz: number, max: number) => max } as unknown as Terrain;
};
interface Yard {
  g: Game;
  d: Drive;
  step(p?: { go?: number; steer?: number; hand?: boolean }): void;
  /** Full throttle up to a speed in km/h. Returns the seconds. */
  until(kmh: number): number;
}
/** One vehicle at 0, 0 that looks towards -z, with its engine running, driven without anybody of the game. */
function yard(o: { boxes?: Box[]; kind?: GroundKind; wet?: number; terrain?: Terrain; run?: boolean } = {}): Yard {
  const g = arena(o.boxes, 5, [[0, 0, 0]], o.terrain);
  const d = g.v.fleet.list[0]!;
  const ground = { coll: g.coll, kind: () => o.kind ?? ('ASPHALT' as const), wet: o.wet ?? 0 };
  const y: Yard = {
    g, d,
    step: (p = {}) => g.v.fleet.step(ground, () => ({ go: 0, steer: 0, hand: false, ...p }), () => 1, () => {}),
    until: (kmh) => {
      let t = 0;
      for (; kph(d) < kmh && t < 60; t += DT) y.step({ go: 1 });
      return t;
    },
  };
  if (o.run !== false) {
    d.driver = 99;
    start(d);
    for (let t = 0; t < CRANK_SEC + 0.7; t += DT) y.step();
  }
  return y;
}
const kph = (d: Drive): number => speedOf(d) * 3.6;
/** Degrees that the body leans to the left and that its nose points up. */
const lean = (d: Drive): { left: number; up: number } => {
  const q = d.at;
  return { left: Math.asin(2 * (q.qx * q.qy + q.qw * q.qz)) * DEG, up: -Math.asin(2 * (q.qy * q.qz - q.qw * q.qx)) * DEG };
};
/** Degrees between where the vehicle looks and where it goes. */
const drift = (d: Drive): number => {
  const a = yawOf(d.at) - Math.atan2(-d.vx, -d.vz);
  return Math.atan2(Math.sin(a), Math.cos(a)) * DEG;
};

describe('physics of a vehicle', () => {
  it('stands without creeping, on the level and on a steep slope', () => {
    for (const deg of [0, 15, 25]) {
      const y = yard({ terrain: slope(deg) });
      const at = { ...y.d.at };
      for (let k = 0; k < 900; k++) y.step();
      expect(Math.hypot(y.d.at.x - at.x, y.d.at.y - at.y, y.d.at.z - at.z)).toBeLessThan(0.002);
      expect(Math.abs(kph(y.d))).toBeLessThan(0.01);
    }
  });

  it('accelerates through its gears one after the other and does not hunt between them', () => {
    const { d, step } = yard();
    const gears: number[] = [];
    const at: Record<number, number> = {};
    let t = 0;
    let revs = 0;
    for (; t < 25; t += DT) {
      step({ go: 1 });
      if (gears.at(-1) !== d.gear) gears.push(d.gear);
      for (const v of [50, 100, 140]) if (kph(d) >= v) at[v] ??= t;
      revs = Math.max(revs, d.revs);
    }
    said['full throttle on dry asphalt'] = `50 km/h after ${n(at[50]!)} s, 100 after ${n(at[100]!)} s, 140 after ${n(at[140]!)} s, gears ${gears.join('-')}, most ${n((revs * 30) / Math.PI, 0)} r/min`;
    expect(gears).toEqual([1, 2, 3, 4, 5].slice(0, gears.length));
    expect(gears.length).toBeGreaterThanOrEqual(4);
    expect(at[100]).toBeGreaterThan(9);
    expect(at[100]).toBeLessThan(14);
    expect((revs * 30) / Math.PI).toBeLessThan(4600);
    // A steady 50 km/h stays in one gear.
    const y = yard();
    y.until(50);
    for (let k = 0; k < 90; k++) y.step({ go: kph(y.d) < 50 ? 0.4 : 0 });
    const { gear } = y.d;
    for (let k = 0; k < 300; k++) {
      y.step({ go: kph(y.d) < 50 ? 0.4 : 0 });
      expect(y.d.gear).toBe(gear);
    }
  });

  it('stops within a length that depends on the ground, and the wheels do not lock', () => {
    const way = (kind: GroundKind, wet: number): number => {
      const y = yard({ kind, wet });
      y.until(100);
      const z = y.d.at.z;
      let turning = 0;
      let k = 0;
      for (; speedOf(y.d) > 0.3 && k < 600; k++) {
        y.step({ go: -1 });
        if (kph(y.d) > 20 && y.d.wheels.every((w) => w.spin > 1)) turning++;
      }
      expect(turning / k).toBeGreaterThan(0.7);
      expect(Math.abs(y.d.at.x)).toBeLessThan(0.3);
      return z - y.d.at.z;
    };
    const [dry, wet, dirt, sand] = [way('ASPHALT', 0), way('ASPHALT', 1), way('DIRT', 0), way('SAND', 0)];
    said['from 100 km/h to a stop'] = `dry asphalt ${n(dry)} m, wet ${n(wet)} m, dirt ${n(dirt)} m, sand ${n(sand)} m`;
    expect(dry).toBeGreaterThan(38);
    expect(dry).toBeLessThan(50);
    expect(wet).toBeGreaterThan(dry * 1.2);
    expect(dirt).toBeGreaterThan(dry * 1.1);
    expect(sand).toBeGreaterThan(dirt);
  });

  it('goes back only after it has stopped, and not fast', () => {
    const y = yard();
    y.until(40);
    let back = 0;
    let k = 0;
    for (; k < 400; k++) {
      y.step({ go: -1 });
      if (y.d.gear < 0) back ||= speedOf(y.d);
    }
    expect(back).toBeLessThan(0.9);
    said.reverse = `full ${n(-kph(y.d), 0)} km/h`;
    expect(kph(y.d)).toBeLessThan(-25);
    expect(kph(y.d)).toBeGreaterThan(-50);
  });

  it('stands for a moment under a foot that stays on the brake, and a new press goes back at once', () => {
    const y = yard();
    y.until(40);
    while (speedOf(y.d) > 0.3) y.step({ go: -1 });
    let stood = 0;
    const { z } = y.d.at;
    let moved = 0;
    for (; y.d.gear > 0 && stood < 90; stood++) {
      y.step({ go: -1 });
      moved = Math.max(moved, Math.abs(y.d.at.z - z));
    }
    said['standing before it goes back'] = `${n(stood * DT, 2)} s, the springs move it by ${n(moved * 100)} cm in that time`;
    expect(moved).toBeLessThan(0.08);
    expect(stood * DT).toBeGreaterThan(0.5);
    expect(stood * DT).toBeLessThan(0.75);
    const q = yard();
    q.until(40);
    while (speedOf(q.d) > 0.3) q.step({ go: -1 });
    q.step({ go: 0 });
    q.step({ go: -1 });
    expect(q.d.gear).toBe(-1);
  });

  it('steers far when slow and little when fast', () => {
    expect(lockAt(0)).toBe(1);
    let last = 1;
    for (let v = 0; v < 45; v++) {
      expect(lockAt(v)).toBeLessThanOrEqual(last);
      last = lockAt(v);
    }
    // Full turn at walking pace: the circle that the outer front wheel drives.
    const y = yard();
    let [x0, x1] = [Infinity, -Infinity];
    for (let k = 0; k < 800; k++) {
      y.step({ go: speedOf(y.d) < 2.5 ? 0.35 : 0.05, steer: 1 });
      if (k < 400) continue;
      const [x] = place(y.d.at, SHAPES.PICKUP.wheel.x, 0, SHAPES.PICKUP.wheel.front);
      [x0, x1] = [Math.min(x0, x), Math.max(x1, x)];
    }
    expect(y.d.wheel).toBeCloseTo(FULL_LOCK, 2);
    expect(y.d.wheels[1].turn * DEG).toBeGreaterThan(WHEEL_LOCK * DEG);
    expect(x1 - x0).toBeGreaterThan(11);
    expect(x1 - x0).toBeLessThan(14.5);
    // The same full pull on the wheel at 80 km/h turns the front wheels only a little, and the tyres hold.
    const q = yard();
    q.until(80);
    let [turn, side, slip] = [0, 0, 0];
    for (let k = 0; k < 120; k++) {
      q.step({ go: kph(q.d) < 80 ? 0.6 : 0, steer: 1 });
      turn = Math.max(turn, q.d.wheels[1].turn * DEG);
      if (k > 45) side = Math.max(side, Math.abs(q.d.wy) * Math.hypot(q.d.vx, q.d.vz));
      slip = Math.max(slip, Math.abs(drift(q.d)));
    }
    said.steering = `turning circle ${n(x1 - x0)} m; front wheels turn ${n(y.d.wheels[1].turn * DEG, 0)} deg at walking pace, ${n(turn)} deg at 80 km/h with ${n(side / 9.81, 2)} g to the side`;
    expect(turn).toBeLessThan(12);
    expect(side / 9.81).toBeGreaterThan(0.6);
    expect(side / 9.81).toBeLessThan(1);
    expect(slip).toBeLessThan(6);
  });

  it('leans out of a bend, dives when it brakes and lifts its nose when it sets off', () => {
    const y = yard();
    let [up, down, out] = [0, 0, 0];
    for (let k = 0; k < 40; k++) {
      y.step({ go: 1 });
      up = Math.max(up, lean(y.d).up);
    }
    y.until(70);
    for (let k = 0; k < 45; k++) {
      y.step({ go: -1 });
      down = Math.min(down, lean(y.d).up);
    }
    const q = yard();
    q.until(60);
    for (let k = 0; k < 90; k++) {
      q.step({ go: kph(q.d) < 60 ? 0.6 : 0, steer: 1 });
      out = Math.min(out, lean(q.d).left);
    }
    // A bend to the left presses the springs on the right and lets those on the left out.
    expect(q.d.wheels[0].up).toBeGreaterThan(q.d.wheels[1].up + 0.02);
    said['movement of the body'] = `nose up ${n(up)} deg when setting off, down ${n(-down)} deg under the brakes, ${n(-out)} deg out of a bend`;
    expect(up).toBeGreaterThan(0.6);
    expect(down).toBeLessThan(-1.2);
    expect(down).toBeGreaterThan(-4);
    expect(out).toBeLessThan(-2.5);
    expect(out).toBeGreaterThan(-7);
  });

  it('slides with the handbrake and can be caught again', () => {
    for (const kind of ['ASPHALT', 'SAND'] as const) {
      const y = yard({ kind });
      y.until(60);
      let slip = 0;
      for (let k = 0; k < 20; k++) {
        y.step({ steer: 1, hand: true });
        slip = Math.max(slip, Math.abs(drift(y.d)));
      }
      expect(y.d.wheels[2].slide + y.d.wheels[3].slide).toBeGreaterThan(5);
      for (let k = 0; k < 100; k++) {
        const a = drift(y.d);
        slip = Math.max(slip, Math.abs(a));
        y.step({ go: 0.6, steer: Math.max(-1, Math.min(1, -a / 18)) });
      }
      said[`handbrake at 60 km/h, ${kind.toLowerCase()}`] = `body ${n(slip, 0)} deg across its way, ${n(Math.abs(drift(y.d)), 0)} deg after 3.3 s of countersteering`;
      expect(slip).toBeGreaterThan(22);
      expect(Math.abs(drift(y.d))).toBeLessThan(15);
    }
  });

  it('spins its wheels on sand but not on asphalt', () => {
    const spin = (kind: GroundKind): number => {
      const y = yard({ kind });
      let most = 0;
      for (let k = 0; k < 60; k++) {
        y.step({ go: 1 });
        most = Math.max(most, ...y.d.wheels.map((w) => w.spin * 0.386 - speedOf(y.d)));
      }
      return most;
    };
    const [road, sand] = [spin('ASPHALT'), spin('SAND')];
    said['wheels faster than the vehicle when setting off'] = `asphalt ${n(road)} m/s, sand ${n(sand)} m/s`;
    expect(road).toBeLessThan(1);
    expect(sand).toBeGreaterThan(1.5);
    // Rolling free, the wheels turn exactly as far as the way.
    const y = yard();
    y.until(30);
    for (let k = 0; k < 20; k++) y.step({ go: 0.1 });
    const [a, z] = [y.d.wheels[2].angle, y.d.at.z];
    for (let k = 0; k < 60; k++) y.step({ go: 0.1 });
    expect(((y.d.wheels[2].angle - a) * 0.386) / (z - y.d.at.z)).toBeCloseTo(1, 1);
  });

  it('is stopped by a wall at any speed, and stalls when it hits hard', () => {
    for (const kmh of [8, 40, 90, 140]) {
      const y = yard({ boxes: [wall(-10, -480, 10, -479.72, 2.1)] });
      y.d.at.z = 480;
      y.until(kmh);
      Object.assign(y.d.at, { z: -479.72 - SHAPES.PICKUP.front + 4, x: 0 });
      let deepest = 0;
      let lost = 0;
      for (let k = 0; k < 90; k++) {
        y.step();
        deepest = Math.max(deepest, -479.72 - (y.d.at.z + SHAPES.PICKUP.front));
        lost = Math.max(lost, y.d.crash);
      }
      expect(deepest).toBeLessThan(0.03);
      expect(y.d.engine).toBe(lost > STALL_M_S ? 'OFF' : 'RUN');
      expect(lampsOn(y.d)).toBe(lost <= STALL_M_S);
      if (kmh === 8) expect(y.d.engine).toBe('RUN');
      if (kmh >= 40) expect(y.d.engine).toBe('OFF');
    }
  });

  it('slides along a wall made of many pieces without catching on them', () => {
    const boxes = Array.from({ length: 60 }, (_, k) => wall(1.2, -k * 3 - 3, 1.48, -k * 3, 2.1));
    const y = yard({ boxes });
    y.until(20);
    let [last, worst] = [speedOf(y.d), 0];
    for (let k = 0; k < 240; k++) {
      y.step({ go: 0.6, steer: -0.12 });
      if (k > 30) worst = Math.max(worst, last - speedOf(y.d));
      last = speedOf(y.d);
    }
    expect(worst).toBeLessThan(0.4);
    expect(kph(y.d)).toBeGreaterThan(12);
    expect(y.d.at.x).toBeLessThan(1.2 - SHAPES.PICKUP.side + 0.06);
  });

  it('climbs a kerb, but not a wall', () => {
    for (const [h, over] of [[0.15, true], [0.25, true], [0.28, false], [0.5, false]] as const) {
      const y = yard({ boxes: [wall(-20, -60, 20, -12, h)] });
      let top = 0;
      for (let k = 0; k < 220; k++) {
        y.step({ go: kph(y.d) < 18 ? 0.6 : 0 });
        top = Math.max(top, y.d.at.y);
      }
      expect(y.d.at.z < -20).toBe(over);
      if (over) expect(y.d.at.y).toBeCloseTo(h, 1);
      // It bounces, but it does not fly.
      if (over) expect(top).toBeLessThan(h + 0.3);
    }
  });

  it('gives the same result for the same input', () => {
    const run = (): string => {
      const y = yard({ kind: 'GRAVEL', boxes: [wall(-4, -40, 4, -39, 1)] });
      for (let k = 0; k < 500; k++) y.step({ go: Math.sin(k / 30), steer: Math.cos(k / 17), hand: k % 90 < 8 });
      return JSON.stringify(y.d);
    };
    expect(run()).toBe(run());
  });
});

// ---------------------------------------------------------------- people and vehicles together
const press = (f: Fighter, b = 0, o: Partial<Input> = {}): Input => ({ ...idleInput(f.yaw), b, ...o });
/** Somebody beside the driver's door of the vehicle at 0, 0. */
function beside(boxes: Box[] = [], cars: readonly (readonly [number, number, 0 | 1 | 2 | 3])[] = [[0, 0, 0]]): { g: Game; f: Fighter; d: Drive; run(sec: number, o?: Partial<Input>): GameEvent[]; tap(o?: Partial<Input>): GameEvent[]; board(): GameEvent[] } {
  const g = arena(boxes, 5, cars);
  const f = g.addBlue('RIFLEMAN', 'x', -1.75, 0.35, -Math.PI / 2);
  const d = g.v.fleet.list[0]!;
  const run = (sec: number, o: Partial<Input> = {}): GameEvent[] => {
    const out: GameEvent[] = [];
    for (let k = 0; k < Math.round(sec / DT); k++) {
      g.events = [];
      g.step((q) => (q === f ? press(f, 0, o) : idleInput(q.yaw)));
      out.push(...g.events);
    }
    return out;
  };
  const tap = (o: Partial<Input> = {}): GameEvent[] => [...run(DT, { ...o, b: BTN.USE }), ...run(DT, o)];
  return { g, f, d, run, tap, board: () => [...tap(), ...run(ENTER_SEC + CRANK_SEC + 0.2)] };
}
const acts = (e: GameEvent[]): string[] => e.flatMap((q) => (q.t === 'ride' ? [q.act] : q.t === 'ignition' ? [`engine ${q.state}`] : []));

describe('getting in and out', () => {
  it('is offered beside the door only, and says why it is not possible', () => {
    const { g, f, d } = beside();
    expect(g.rideHint(f)).toEqual({ vehicle: 0, why: '' });
    f.yaw = Math.PI / 2;
    expect(g.rideHint(f)).toBeNull();
    f.yaw = -Math.PI / 2;
    d.driver = 77;
    expect(g.rideHint(f)?.why).toBe('TAKEN');
    d.driver = 0;
    g.vehicles[0]!.stage = STAGE.FIRE;
    expect(g.rideHint(f)?.why).toBe('FIRE');
    const narrow = beside([wall(-1.7, -3, -1.6, -0.2, 2)]);
    expect(narrow.g.rideHint(narrow.f)?.why).toBe('ROOM');
    const behind = beside([wall(-1.3, -1, -1.2, 1, 2)]);
    expect(behind.g.rideHint(behind.f)).toBeNull();
  });

  it('goes step by step without a jump: handle, door, seat, door, wheel, engine', () => {
    const { g, f, d, tap, run } = beside();
    const from = { ...f.core };
    let [fastest, t] = [0, 0];
    const all = tap();
    let last = g.eye(f);
    for (; f.ride?.phase === 'enter' && t < 9; t += DT) {
      all.push(...run(DT));
      const e = g.eye(f);
      fastest = Math.max(fastest, Math.hypot(e[0] - last[0], e[1] - last[1], e[2] - last[2]) / DT);
      last = e;
      expect(d.engine).toBe(f.ride?.phase === 'enter' ? 'OFF' : 'CRANK');
      expect(lampsOn(d)).toBe(false);
      // The door is open while the body is in its way.
      const k = seatAt('enter', f.ride!.t);
      if (f.ride!.phase === 'enter' && k > 0.25 && k < 0.85) expect(doorAt('enter', f.ride!.t)).toBeGreaterThan(0.85);
    }
    all.push(...run(CRANK_SEC + 0.1));
    expect(acts(all)).toEqual(['BEGIN', 'HANDLE', 'OPEN', 'SIT', 'SHUT', 'SEATED', 'engine CRANK', 'engine RUN']);
    said['getting in'] = `${n(t + 2 * DT)} s, the eye never faster than ${n(fastest)} m/s, from ${n(Math.hypot(from.x - f.core.x, from.z - f.core.z))} m away`;
    expect(fastest).toBeLessThan(4);
    const [x, , z] = place(d.at, -0.37, 0, -0.05);
    expect(Math.hypot(f.core.x - x, f.core.z - z)).toBeLessThan(0.01);
  });

  it('can be called off at any moment and ends exactly where it began', () => {
    for (const [after, how] of [[0.3, 'key'], [0.9, 'key'], [1.5, 'key'], [2.4, 'key'], [1.2, 'pull back']] as const) {
      const { g, f, d, tap, run } = beside();
      const at = [f.core.x, f.core.y, f.core.z];
      const all = [...tap(), ...run(after)];
      all.push(...(how === 'key' ? tap() : run(DT, { mz: -1 })));
      let t = 0;
      for (; f.ride && t < 5; t += DT) all.push(...run(DT));
      expect(f.ride).toBeNull();
      expect([f.core.x, f.core.y, f.core.z].map((v) => +v.toFixed(3))).toEqual(at.map((v) => +v.toFixed(3)));
      expect([d.driver, d.engine]).toEqual([0, 'OFF']);
      expect(acts(all).at(-1)).toBe('OUT');
      expect(acts(all)).not.toContain('engine CRANK');
      expect(t).toBeLessThan(after + 0.3);
      expect(g.rideHint(f)).toEqual({ vehicle: 0, why: '' });
    }
  });

  it('brakes to a stop before the driver gets out, who then stands beside the closed door', () => {
    const { g, f, d, tap, run, board } = beside();
    board();
    run(4, { mz: 1 });
    expect(kph(d)).toBeGreaterThan(30);
    const all = tap();
    let t = 0;
    for (; f.ride && t < 12; t += DT) all.push(...run(DT));
    expect(acts(all)).toEqual(['engine OFF', 'OPEN', 'GROUND', 'SHUT', 'OUT']);
    expect(f.ride).toBeNull();
    expect(lampsOn(d)).toBe(false);
    const [x, , z] = place(d.at, -1.5, 0, 0.3);
    expect(Math.hypot(f.core.x - x, f.core.z - z)).toBeLessThan(0.05);
    expect(g.coll.blocked(f.core.x, f.core.y, f.core.z, 0.3, 1.7)).toBe(false);
    said['getting out at 40 km/h'] = `${n(t)} s with braking, the way out itself ${EXIT_SEC} s`;
    // It can be entered again where it stands now.
    f.yaw = yawOf(d.at) - Math.PI / 2;
    expect(g.rideHint(f)).toEqual({ vehicle: 0, why: '' });
  });

  it('is refused where a wall blocks the door, unless the vehicle burns', () => {
    const { g, f, d, tap, run, board } = beside([wall(-1.9, -60, -1.6, -8, 2)]);
    board();
    for (let k = 0; k < 400 && d.at.z > -20; k++) run(DT, { mz: kph(d) < 25 ? 0.6 : 0 });
    const all = tap();
    for (let k = 0; k < 200 && !acts(all).includes('STUCK'); k++) all.push(...run(DT));
    expect(acts(all)).toContain('STUCK');
    expect(f.ride?.phase).toBe('seat');
    expect(d.engine).toBe('RUN');
    g.vehicles[0]!.blasted = true;
    run(6);
    expect(g.vehicles[0]!.stage).toBe(STAGE.FIRE);
    expect([d.engine, lampsOn(d)]).toEqual(['OFF', false]);
    expect(acts(tap())).toContain('ESCAPE');
    expect(f.ride).toBeNull();
    expect(g.coll.blocked(f.core.x, f.core.y, f.core.z, 0.3, 1.7)).toBe(false);
  });
});

describe('head lamps', () => {
  it('burn from the moment the engine runs until it stops, never before', () => {
    const { g, f, d, tap, run, board } = beside();
    const seen: string[] = [];
    const watch = (sec: number, o: Partial<Input> = {}): void => {
      for (let k = 0; k < Math.round(sec / DT); k++) {
        run(DT, o);
        const s = `${f.ride ? f.ride.phase : 'outside'} ${d.engine} ${lampsOn(d) ? 'light' : 'dark'}`;
        if (seen.at(-1) !== s) seen.push(s);
      }
    };
    watch(0.2);
    tap();
    watch(ENTER_SEC + CRANK_SEC + 1);
    tap();
    watch(EXIT_SEC + 1);
    expect(seen).toEqual(['outside OFF dark', 'enter OFF dark', 'seat CRANK dark', 'seat RUN light', 'exit OFF dark', 'outside OFF dark']);
    expect(g.v.fleet.list.every((q) => !lampsOn(q))).toBe(true);
    // Standing up again and sitting down starts it anew.
    f.yaw = -Math.PI / 2;
    board();
    expect(lampsOn(d)).toBe(true);
  });

  it('go out when the engine stalls in a crash and come back with the next start', () => {
    const { d, run, board } = beside([wall(-10, -60, 10, -59, 2)]);
    board();
    let e: GameEvent[] = [];
    for (let k = 0; k < 400 && d.engine === 'RUN'; k++) e = run(DT, { mz: 1 });
    expect([d.engine, lampsOn(d)]).toEqual(['OFF', false]);
    expect(e.some((q) => q.t === 'crash' && q.v > STALL_M_S)).toBe(true);
    expect(acts(e)).toEqual(['engine OFF']);
    run(1.5);
    expect(lampsOn(d)).toBe(false);
    const again = run(CRANK_SEC + 0.3, { mz: -1 });
    expect(acts(again)).toEqual(['engine CRANK', 'engine RUN']);
    expect(lampsOn(d)).toBe(true);
  });

  it('go out when the driver is hit, when the vehicle burns and when the village is reset', () => {
    const a = beside();
    a.board();
    a.g.hurt(a.f, 200, a.f.id, 'M4', false, 0);
    expect([a.d.engine, lampsOn(a.d), a.d.driver]).toEqual(['OFF', false, 0]);
    const b = beside();
    b.board();
    b.g.vehicles[0]!.engineHits = ENGINE_HITS_TO_BURN;
    const seen: boolean[] = [];
    for (let k = 0; k < 200 && b.g.vehicles[0]!.stage < STAGE.FIRE; k++) {
      seen.push(lampsOn(b.d));
      b.run(DT);
    }
    b.run(DT * 2);
    expect(seen.every(Boolean)).toBe(true);
    expect(lampsOn(b.d)).toBe(false);
    // It cannot be started any more.
    b.run(3, { mz: 1 });
    expect(b.d.engine).toBe('OFF');
    const c = beside();
    c.board();
    c.run(2, { mz: 1 });
    c.g.restore();
    expect([lampsOn(c.d), c.d.driver, c.f.ride, c.d.at.z]).toEqual([false, 0, null, 0]);
  });
});

describe('a vehicle that has moved', () => {
  it('takes its solids, its engine cover and its fire rule along', () => {
    const { g, f, d, run, board, tap } = beside();
    const hit = (z: number): number => g.coll.raycast(-6, 0.8, z, 1, 0, 0, 20);
    expect(hit(0)).toBeCloseTo(6 - 0.93, 2);
    board();
    for (let k = 0; k < 500 && d.at.z > -30; k++) run(DT, { mz: kph(d) < 30 ? 0.7 : 0 });
    tap();
    for (let k = 0; k < 400 && f.ride; k++) run(DT);
    expect(hit(0)).toBe(20);
    expect(hit(d.at.z)).toBeCloseTo(6 - 0.93 + d.at.x, 1);
    // Rounds in its engine cover count where it is now.
    const [x, y, z] = place(d.at, 0, 0.9, -1.9);
    g.place(f, d.at.x + 0.2, d.at.z - 12, Math.PI);
    const [ex, ey, ez] = g.eye(f);
    const aim = { yaw: Math.atan2(-(x - ex), -(z - ez)), pitch: Math.atan2(y - ey, Math.hypot(x - ex, z - ez)) };
    for (let k = 0; k < 40; k++) run(DT, { ...aim, b: BTN.ADS | (k > 12 ? BTN.FIRE : 0) });
    expect(g.vehicles[0]!.engineHits).toBeGreaterThan(3);
    // A grenade where it was parked does nothing to it, one beside it does.
    g.blast('FRAG', -1.5, 0.3, 0, 0);
    expect(g.vehicles[0]!.blasted).toBe(false);
    g.blast('FRAG', d.at.x - 1.5, 0.3, d.at.z, 0);
    expect(g.vehicles[0]!.blasted).toBe(true);
    g.restore();
    expect(hit(0)).toBeCloseTo(6 - 0.93, 2);
    expect(hit(-30)).toBe(20);
  });

  it('pushes a parked one, and people out of its way', () => {
    const { g, d, run, board } = beside([], [[0, 0, 0], [0.3, -24, 1]]);
    const other = g.v.fleet.list[1]!;
    const man = g.addRed('AK47', 'y', 0.4, -14, 0);
    board();
    const e = run(5, { mz: 1 });
    expect(man.hp).toBeLessThan(60);
    expect(e.some((q) => q.t === 'crash')).toBe(true);
    said['hit by a vehicle'] = `at about ${n(Math.sqrt(2 * 3.2 * 11) * 3.6, 0)} km/h: health ${n(man.hp, 0)}`;
    const way = Math.hypot(other.at.x - 0.3, other.at.z + 24);
    expect(way).toBeGreaterThan(0.3);
    expect(g.v.fleet.moved(1)).toBe(true);
    // Neither of them stands inside of the other or of a person.
    expect(g.coll.depthIn({ ...g.coll.solidOf(g.v.boxes.length)! }, man.core.x, man.core.z, 0.3)).toBeLessThan(0.05);
    // Two that touch let go of the tension in their tyres and then stand still. They do not push each other on.
    const crept = (sec: number): number => {
      const at = [other.at.x, other.at.z, d.at.x, d.at.z];
      run(sec);
      return Math.hypot(other.at.x - at[0]!, other.at.z - at[1]!) + Math.hypot(d.at.x - at[2]!, d.at.z - at[3]!);
    };
    run(3);
    const [first, later] = [crept(11), crept(8)];
    said['two vehicles that touch'] = `move ${n(first * 1000, 1)} mm in the 11 s after they have come to a stop and ${n(later * 1000, 2)} mm in the 8 s after that, engine running`;
    expect(first).toBeLessThan(0.04);
    expect(later).toBeLessThan(0.001);
  });
});

describe('vehicles in the village', () => {
  const v = generateVillage();
  it('can be driven out of their places: every free one starts and rolls without being caught', () => {
    const g = new Rules(v, 5);
    let [ok, blocked] = [0, 0];
    for (const d of v.fleet.list) {
      d.driver = 99;
      start(d);
      const ground = { coll: g.coll, wet: 0, kind: (x: number, z: number, y: number) => g.ground(x, z, y) };
      for (let k = 0; k < 60; k++) v.fleet.step(ground, () => ({ go: 0, steer: 0, hand: false }), () => 1, () => {});
      expect(d.engine).toBe('RUN');
      expect(Math.hypot(d.at.x - d.was.x, d.at.z - d.was.z)).toBeLessThan(0.001);
      let far = 0;
      for (const go of [1, -1]) {
        const at = { ...d.at };
        for (let k = 0; k < 75; k++) v.fleet.step(ground, (q) => ({ go: q === d ? go * 0.6 : 0, steer: 0, hand: false }), () => 1, () => {});
        far = Math.max(far, Math.hypot(d.at.x - at.x, d.at.z - at.z));
      }
      if (far > 2) ok++;
      else blocked++;
      v.fleet.reset();
      g.restore();
    }
    said['vehicles of the village'] = `${ok} of ${v.fleet.list.length} roll away at once, ${blocked} are closed in`;
    expect(ok).toBeGreaterThan(24);
  });

  it('take a while of driving through the streets without falling through the ground', () => {
    const g = new Rules(v, 5);
    const s = v.vehicles[0]!;
    const f = g.addBlue('RIFLEMAN', 'x', s.x - 1.75, s.z + 0.35, -Math.PI / 2);
    const d = v.fleet.list[0]!;
    const go = (b: number, mz = 0, mx = 0): void => g.step((q) => (q === f ? { ...idleInput(f.yaw), b, mz, mx } : idleInput(q.yaw)));
    go(BTN.USE);
    for (let k = 0; k < 130; k++) go(0);
    expect(f.ride?.phase).toBe('seat');
    expect(lampsOn(d)).toBe(true);
    const t0 = performance.now();
    let [far, ms] = [0, 0];
    for (let k = 0; k < 1800; k++) {
      // Backs out of whatever it runs into.
      const back = k % 240 > 190;
      go(0, back ? -0.8 : 0.7, Math.sin(k / 55));
      far = Math.max(far, Math.hypot(d.at.x - s.x, d.at.z - s.z));
      expect(d.at.y).toBeGreaterThan(v.terrain.at(d.at.x, d.at.z) - 0.35);
      if (!f.alive) break;
    }
    ms = (performance.now() - t0) / 1800;
    said['a minute of driving'] = `up to ${n(far, 0)} m away, ${n(d.trip, 0)} m driven, ${n(ms, 2)} ms for a step of the whole game`;
    expect(d.trip).toBeGreaterThan(100);
    g.restore();
  });
});
