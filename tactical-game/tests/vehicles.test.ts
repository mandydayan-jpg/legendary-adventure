import { afterAll, describe, expect, it } from 'vitest';
import type { CarMeta } from '../src/client/render/cars.ts';
import { BTN, DT, idleInput } from '../src/shared/core.ts';
import type { Fighter } from '../src/shared/game.ts';
import { Game } from '../src/shared/game.ts';
import { NavGrid } from '../src/shared/nav.ts';
import { ENGINE_HITS_TO_BURN, SHAPES, SMOKE_SEC, STAGE, STEAM_SEC } from '../src/shared/vehicles.ts';
import { generateVillage } from '../src/shared/village.ts';
import { read } from './fixtures/pack.ts';

const village = generateVillage();
const START = village.vehicles.at(-1)!.z > 200 ? village.vehicles.at(-1)! : village.vehicles[0]!;
const said: Record<string, string> = {};
afterAll(() => console.info(Object.entries(said).map(([k, v]) => `  ${k}: ${v}`).join('\n')));

/** Someone who fires at one point until it is enough. Returns the events of the vehicles and how many rounds were fired. */
function shootAt(g: Game, f: Fighter, x: number, y: number, z: number, enough: () => boolean, most: number): { shots: number; stages: number[]; elsewhere: number } {
  let shots = 0;
  let elsewhere = 0;
  const stages: number[] = [];
  for (let k = 0; k < most && !enough(); k++) {
    const [ex, ey, ez] = g.eye(f);
    const yaw = Math.atan2(-(x - ex), -(z - ez));
    const pitch = Math.atan2(y - ey, Math.hypot(x - ex, z - ez));
    if (f.core.ammo === 0) g.resupply(f);
    g.events = [];
    g.step(() => ({ seq: 0, mx: 0, mz: 0, yaw: yaw - f.core.ky, pitch: pitch - f.core.kp, b: BTN.ADS | (k > 12 ? BTN.FIRE : 0), cmd: 0 }));
    for (const e of g.events) {
      if (e.t === 'shot') shots++;
      if (e.t === 'impact') elsewhere++;
      if (e.t === 'vehicle' && e.id === START.id) stages.push(e.stage);
    }
  }
  return { shots, stages, elsewhere };
}
const wait = (g: Game, sec: number, stages: number[] = []): number[] => {
  for (let t = 0; t < sec; t += DT) {
    g.events = [];
    g.step((f) => idleInput(f.yaw));
    for (const e of g.events) if (e.t === 'vehicle' && e.id === START.id) stages.push(e.stage);
  }
  return stages;
};

describe('vehicles in the village', () => {
  it('are solid exactly where the packed model is', () => {
    const { meta } = read<CarMeta>('cars/pickup.bin');
    const s = SHAPES.PICKUP;
    expect([...s.engine]).toEqual(meta.engine);
    expect(s.body.map((b) => [...b])).toEqual(meta.solids);
    expect([s.wheel.x, s.wheel.front, s.wheel.rear]).toEqual([meta.wheel.x, meta.wheel.front, meta.wheel.rear]);
  });

  it('stand in 33 places, none of them inside of something else', () => {
    expect(village.vehicles.length).toBe(33);
    // The baked light was made with these props, their number and order may not change without a new bake.
    expect(village.props.length).toBe(690);
    const all = new Map(village.vehicles.flatMap((v) => [v.engine, ...v.body].map((s) => [s, v.id] as const)));
    let deepest = 0;
    for (const v of village.vehicles) {
      for (const s of [v.engine, ...v.body]) {
        const a = village.boxes[s]!;
        village.boxes.forEach((b, i) => {
          if (all.get(i) === v.id) return;
          const d = Math.min(a.x1 - b.x0, b.x1 - a.x0, a.y1 - b.y0, b.y1 - a.y0, a.z1 - b.z0, b.z1 - a.z0);
          deepest = Math.max(deepest, d);
        });
      }
    }
    said['deepest overlap of a vehicle with anything else'] = `${(deepest * 1000).toFixed(0)} mm`;
    expect(deepest).toBeLessThan(0.02);
  });
});

describe('paths past vehicles and walls that are gone', () => {
  /** Cells whose piece is not the same as in a grid that is counted from the beginning. The numbers of the pieces may differ. */
  function wrong(a: NavGrid): number {
    const b = new NavGrid(a.half, a.cell, a.blocked, a.cover);
    const there = new Map<number, number>([[0, 0]]);
    const back = new Map<number, number>([[0, 0]]);
    let n = 0;
    a.comp.forEach((p, i) => {
      const q = b.comp[i]!;
      if (!there.has(p)) there.set(p, q);
      if (!back.has(q)) back.set(q, p);
      if (there.get(p) !== q || back.get(q) !== p) n++;
    });
    return n + (there.get(a.mainComp) === b.mainComp ? 0 : 1);
  }
  it('open at once, and join the same places as if the whole village was counted again', () => {
    const v = generateVillage();
    const g = new Game(v, 3);
    const plan = Uint8Array.from(v.nav.blocked);
    let slowest = 0;
    const open = (...solids: number[]): void => {
      for (const s of solids) g.coll.gone[s] = 1;
      const t = performance.now();
      v.nav.refresh(g.coll, ...solids.map((s) => v.boxes[s]!));
      slowest = Math.max(slowest, performance.now() - t);
    };
    for (const q of v.vehicles.slice(0, 12)) open(q.engine, ...q.body);
    expect(wrong(v.nav)).toBe(0);
    for (const b of v.breaches) open(b.solid);
    expect(wrong(v.nav)).toBe(0);
    let freed = 0;
    plan.forEach((was, i) => {
      if (v.nav.blocked[i]! > was) throw new Error('a cell was closed');
      freed += was - v.nav.blocked[i]!;
    });
    expect(freed).toBeGreaterThan(500);
    said['opening paths'] = `${freed} cells of ${plan.length} free again, slowest ${slowest.toFixed(1)} ms`;
    v.nav.restore();
    expect(v.nav.blocked).toEqual(plan);
    expect(wrong(v.nav)).toBe(0);
  });
  it('join two places when the wall between them falls, and the larger one keeps its number', () => {
    // Two rooms, 6 and 9 cells wide, and one cell on its own.
    const n = 20;
    const blocked = new Uint8Array(n * n).fill(1);
    for (let z = 2; z < 18; z++) for (let x = 2; x < 18; x++) if (x !== 8) blocked[z * n + x] = 0;
    const nav = new NavGrid(10, 1, blocked, new Uint8Array(n * n));
    const [left, right] = [nav.comp[5 * n + 4]!, nav.comp[5 * n + 12]!];
    expect([left !== right, nav.mainComp === right]).toEqual([true, true]);
    nav.refresh({ blocked: () => false, terrain: null } as never, { x0: -1.6, x1: -1.4, y0: 0, y1: 2, z0: -5, z1: -4.8 });
    expect(nav.comp[5 * n + 4]).toBe(right);
    expect(nav.comp[5 * n + 8]).toBe(right);
    expect(wrong(nav)).toBe(0);
  });
});

describe('fire in a vehicle', () => {
  // Rounds are fired from beside the vehicle at the slope of its engine cover, from the front.
  const front = (): { g: Game; f: Fighter } => {
    const g = new Game(village, 5);
    return { g, f: g.addBlue('RIFLEMAN', 'x', START.x + 0.2, START.z - 9, Math.PI) };
  };
  it('does not start with 199 rounds in the engine cover, but with 200', () => {
    const { g, f } = front();
    const car = g.vehicles[START.id]!;
    const at = [START.x, START.y + 0.95, START.z - 1.9] as const;
    const a = shootAt(g, f, ...at, () => car.engineHits >= ENGINE_HITS_TO_BURN - 1, 4000);
    expect(car.engineHits).toBe(ENGINE_HITS_TO_BURN - 1);
    wait(g, 60, a.stages);
    expect(car.stage).toBe(STAGE.SMOKE);
    expect(a.stages).toEqual([STAGE.STEAM, STAGE.SMOKE]);
    const b = shootAt(g, f, ...at, () => car.engineHits >= ENGINE_HITS_TO_BURN, 200);
    wait(g, 0.2, b.stages);
    expect(b.stages).toEqual([STAGE.FIRE]);
    wait(g, 45, b.stages);
    expect(b.stages).toEqual([STAGE.FIRE, STAGE.BURNT]);
    said['engine cover'] = `${a.shots} rounds fired for ${ENGINE_HITS_TO_BURN - 1} hits: white steam, dark smoke, no fire for 60 s; round ${ENGINE_HITS_TO_BURN} sets it on fire`;
  });

  it('never starts from rounds in the rest of the body', () => {
    const g = new Game(village, 6);
    const f = g.addBlue('RIFLEMAN', 'x', START.x - 6, START.z + 1.8, -Math.PI / 2);
    const car = g.vehicles[START.id]!;
    const r = shootAt(g, f, START.x - 0.9, START.y + 0.8, START.z + 1.8, () => false, 1500);
    said['cargo bed'] = `${r.shots} rounds fired, ${r.elsewhere} hits, engineHits ${car.engineHits}`;
    expect(r.shots).toBeGreaterThan(400);
    expect(r.elsewhere).toBeGreaterThan(300);
    expect([car.engineHits, car.stage]).toEqual([0, STAGE.OK]);
  });

  it('starts after a blast on it or right next to it, through steam and dark smoke, and not after one further away', () => {
    for (const kind of ['FRAG', 'HE', 'ROCKET', 'CHARGE'] as const) {
      const near = new Game(village, 7);
      near.blast(kind, START.x - 2, START.y + 0.4, START.z, 0);
      const stages = wait(near, STEAM_SEC + SMOKE_SEC - 0.4);
      expect(stages).toEqual([STAGE.STEAM, STAGE.SMOKE]);
      expect(wait(near, 1)).toEqual([STAGE.FIRE]);
      const far = new Game(village, 7);
      far.blast(kind, START.x - 5, START.y + 0.4, START.z, 0);
      expect(wait(far, 10)).toEqual([]);
    }
  });
});
