import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Beat, Cue } from '../src/client/hear.ts';
import { behind, cuesOf, deafened, delayOf, dull, engineDb, engineMix, falloff, GAIT, GUN, handsBetween, onBeat, RELOAD, REVS, rolling, sliding, STEP, takes, wallEcho } from '../src/client/hear.ts';
import { startOf } from '../src/client/mixer.ts';
import { DT } from '../src/shared/core.ts';
import type { GameEvent, GroundKind } from '../src/shared/game.ts';
import { MAT } from '../src/shared/village.ts';

const at = (file: string): URL => new URL(`../${file}`, import.meta.url);
/** Head of the sound pack: what the game finds when it loads it. */
const pack = ((): { meta: { rate: number; click: number; revs: number[]; sounds: Record<string, [number, number, number?]> }; files: [string, number, number][]; size: number; from: number } => {
  const b = readFileSync(at('public/assets/sound/sounds.bin'));
  expect(b.subarray(0, 4).toString()).toBe('TGB1');
  const n = b.readUInt32LE(4);
  return { ...(JSON.parse(b.subarray(8, 8 + n).toString()) as { meta: never; files: never }), size: b.length, from: 8 + n };
})();
const groups = new Set(Object.keys(pack.meta.sounds).map((n) => n.split('.')[0]!));

const ME = 1;
const p = { x: 3, y: 0, z: -4 };
const GROUNDS = Object.keys(STEP) as GroundKind[];
const yes = [false, true];
/** One of every kind of event that the rules can report, in all variants that sound different. */
const EVENTS: GameEvent[] = [
  ...[ME, 2].flatMap((id): GameEvent[] => [
    ...(['M4', 'M4_LAUNCHER', 'NEGEV', 'MAG', 'AK47', 'PISTOL', 'CARLO'] as const).map((weapon): GameEvent => ({ t: 'shot', id, weapon, ...p, dx: 0, dy: 0, dz: -1, tracer: false })),
    ...(['HE', 'SHELL_SMOKE', 'ILLUM', 'ROCKET'] as const).map((kind): GameEvent => ({ t: 'launch', id, kind, ...p })),
    ...yes.flatMap((sprint) => yes.map((crouch): GameEvent => ({ t: 'step', id, ...p, sprint, crouch }))),
    ...yes.flatMap((hard) => yes.map((quiet): GameEvent => ({ t: 'land', id, hard, quiet, ...p }))),
    ...yes.flatMap((high) => yes.map((quiet): GameEvent => ({ t: 'climb', id, high, quiet, ...p }))),
    ...(['HANDLE', 'OPEN', 'SIT', 'GROUND', 'SHUT', 'BEGIN', 'SEATED', 'OUT', 'STUCK', 'ESCAPE'] as const).map((act): GameEvent => ({ t: 'ride', id, vehicle: 0, act, ...p })),
    { t: 'blood', id, by: 3, ...p, dx: 0, dy: 0, dz: 1, part: 'BODY', dmg: 30 } as unknown as GameEvent,
    { t: 'whiz', id, ...p }, { t: 'pin', id }, { t: 'throw', id, kind: 'FRAG' }, { t: 'empty', id }, { t: 'reload', id, done: true }, { t: 'stunned', id, k: 1 },
  ]),
  ...Object.values(MAT).map((mat) => ({ t: 'impact', ...p, nx: 0, ny: 1, nz: 0, mat, weapon: 'M4' }) as GameEvent),
  ...(['FRAG', 'HE', 'ROCKET', 'CHARGE', 'STUN', 'SMOKE', 'SHELL_SMOKE', 'ILLUM'] as const).map((kind): GameEvent => ({ t: 'boom', kind, ...p, r: 5 })),
  ...(['OPEN', 'CLOSE', 'SHUT'] as const).flatMap((act) => yes.map((quiet): GameEvent => ({ t: 'door', id: 0, by: 1, act, quiet, ...p }))),
  ...(['OFF', 'CRANK', 'RUN'] as const).map((state): GameEvent => ({ t: 'ignition', vehicle: 0, state, ...p })),
  { t: 'bounce', kind: 'FRAG', ...p, v: 6 }, { t: 'crash', vehicle: 0, v: 2, ...p }, { t: 'crash', vehicle: 0, v: 11, ...p }, { t: 'glass', id: 0, ...p },
  { t: 'placed', charge: 0, breach: 0, trigger: 'TIMER', ...p } as unknown as GameEvent, { t: 'beep', charge: 0, ...p, last: false }, { t: 'target', i: 0, range: 50, ...p, dx: 0, dy: 0 },
  { t: 'smoke', id: 0, ...p, r: 5.5, life: 18 }, { t: 'flare', id: 0, ...p, life: 30 }, { t: 'vehicle', id: 0, stage: 1, hits: 70 } as unknown as GameEvent, { t: 'engine', id: 0, hits: 3 }, { t: 'spawn', id: 2 },
];
const all = EVENTS.flatMap((q) => GROUNDS.flatMap((g) => cuesOf(q, ME, () => g)));
const one = (q: GameEvent, g: GroundKind = 'CONCRETE'): Cue => cuesOf(q, ME, () => g)[0]!;

describe('sound pack', () => {
  it('holds whole files, each with its length and loudness', () => {
    let end = 0;
    for (const [name, from, size] of pack.files) {
      expect(from, name).toBe(end);
      end = from + size;
      const [loud, sec, loop] = pack.meta.sounds[name]!;
      expect(loud, name).toBeLessThan(0);
      expect(loud, name).toBeGreaterThan(-30);
      expect(sec, name).toBeGreaterThan(0.03);
      // 64 kbit/s or more, none is cut off.
      expect((size * 8) / sec, name).toBeGreaterThan(60000);
      // Only sounds that go on and on have no number.
      expect(name.includes('.'), name).toBe(loop !== 1);
    }
    expect(pack.from + end).toBe(pack.size);
    expect(pack.files.length).toBe(Object.keys(pack.meta.sounds).length);
    expect(pack.meta.revs).toEqual([...REVS]);
  });
  it('has every sound that the game asks for, and no other', () => {
    const lasting = readFileSync(at('src/client/audio.ts'), 'utf8');
    const used = new Set([...all.flatMap((c) => [c.name, ...(c.far ? [c.far] : [])]), ...Object.values(RELOAD).flatMap((l) => l.map(([, name]) => name))]);
    for (const name of used) expect(groups, name).toContain(name);
    for (const name of groups) expect(used.has(name) || lasting.includes(`'${name}'`) || /^(on|off)[0-6]$/.test(name), name).toBe(true);
    for (const kind of ['on', 'off']) for (let i = 0; i < REVS.length; i++) expect(groups).toContain(`${kind}${i}`);
  });
  it('finds the beginning behind the click, whatever a decoder has put in front', () => {
    for (const front of [0, 1105, 2257]) {
      const x = new Float32Array(48000);
      x.fill(0.002);
      x[front] = 0.8;
      expect(startOf(x, 48000, 0.025)).toBeCloseTo(front / 48000 + 0.025, 6);
    }
    expect(startOf(new Float32Array(48000), 48000, 0.025)).toBe(0);
  });
});

describe('on the way to the ear', () => {
  it('gets weaker, duller and later with the distance', () => {
    expect(falloff(1, 2, 1)).toBe(0);
    expect(falloff(4, 2, 1)).toBeCloseTo(-6.02, 2);
    expect(falloff(40, 2, 1)).toBeCloseTo(-26.02, 2);
    expect(delayOf(343)).toBe(1);
    for (let d = 1; d < 400; d += 7) {
      expect(dull(d + 7)).toBeLessThan(dull(d));
      expect(falloff(d + 7, 2, 0.6)).toBeLessThan(falloff(d, 2, 0.6));
    }
    expect(dull(0)).toBe(21000);
    expect(dull(300)).toBeLessThan(4200);
  });
  it('goes over from the near recording to the far one without a hole or a hill', () => {
    for (const far of ['ak_far', 'blast_far'])
      for (let d = 0; d < 220; d += 3) {
        const [a, b] = takes(far, d);
        expect(a * a + b * b).toBeCloseTo(1, 9);
        expect(a).toBeGreaterThanOrEqual(0);
      }
    expect(takes('ak_far', 30)).toEqual([1, 0]);
    expect(takes('ak_far', 76)[1]).toBe(1);
  });
  it('comes weaker and duller from behind a wall, and least through a village with no way round', () => {
    expect(behind(0)).toEqual({ db: -0, cut: 21000 });
    const [round, none] = [behind(0.45), behind(1)];
    expect(round.db).toBeLessThan(-3);
    expect(none.db).toBeLessThan(round.db);
    expect(none.cut).toBeLessThan(round.cut);
    expect(none.cut).toBeCloseTo(800, 6);
  });
  it('comes back from walls that are some way off, not from those of the room and not from the horizon', () => {
    expect(wallEcho(1)).toBe(0);
    expect(wallEcho(12)).toBeGreaterThan(0.1);
    expect(wallEcho(50)).toBeLessThan(wallEcho(12));
    expect(wallEcho(120)).toBe(0);
  });
  it('is dull and rings after a blast close by, and clears up again', () => {
    expect(deafened(0)).toEqual({ cut: 21000, db: -0, ring: 0 });
    let last = deafened(0);
    for (let k = 0.1; k <= 1; k += 0.1) {
      const now = deafened(k);
      expect(now.cut).toBeLessThan(last.cut);
      expect(now.db).toBeLessThan(last.db);
      expect(now.ring).toBeGreaterThanOrEqual(last.ring);
      last = now;
    }
    expect(last.cut).toBeLessThan(700);
  });
});

describe('what is heard of an event', () => {
  it('comes from the place where it happens, only the own hands have none', () => {
    for (const q of EVENTS)
      for (const c of cuesOf(q, ME, () => 'CONCRETE')) {
        const own = 'id' in q && q.id === ME && !['door', 'ride', 'whiz', 'glass', 'vehicle'].includes(q.t);
        if (own) expect(c.at, `${q.t} ${c.name}`).toBeNull();
        else {
          expect(c.at, `${q.t} ${c.name}`).not.toBeNull();
          expect(Math.hypot(c.at![0] - p.x, c.at![1] - p.y, c.at![2] - p.z), q.t).toBeLessThan(0.25);
        }
      }
  });
  it('stays silent about what only others do with their hands', () => {
    for (const t of ['pin', 'empty'] as const) expect(cuesOf({ t, id: 2 }, ME, () => 'SAND')).toEqual([]);
    expect(cuesOf({ t: 'whiz', id: 2, ...p }, ME, () => 'SAND')).toEqual([]);
  });
  it('is far quieter when somebody takes care: doors, walls, steps and landings', () => {
    const pairs: [GameEvent, GameEvent][] = [
      ...(['OPEN', 'CLOSE', 'SHUT'] as const).map((act): [GameEvent, GameEvent] => [{ t: 'door', id: 0, by: 1, act, quiet: false, ...p }, { t: 'door', id: 0, by: 1, act, quiet: true, ...p }]),
      ...yes.map((high): [GameEvent, GameEvent] => [{ t: 'climb', id: ME, high, quiet: false, ...p }, { t: 'climb', id: ME, high, quiet: true, ...p }]),
      [{ t: 'land', id: ME, hard: false, quiet: false, ...p }, { t: 'land', id: ME, hard: false, quiet: true, ...p }],
      [{ t: 'step', id: ME, ...p, sprint: true, crouch: false }, { t: 'step', id: ME, ...p, sprint: false, crouch: true }],
    ];
    for (const [loud, quiet] of pairs) {
      expect(one(quiet).db, JSON.stringify(quiet)).toBeLessThanOrEqual(one(loud).db - 11);
      expect(one(quiet).quiet).toBe(true);
    }
    // Whoever sneaks also keeps the gear from rattling.
    expect(cuesOf({ t: 'step', id: ME, ...p, sprint: false, crouch: true }, ME, () => 'DIRT').map((c) => c.name)).toEqual(['step_dirt']);
    expect(cuesOf({ t: 'step', id: ME, ...p, sprint: false, crouch: false }, ME, () => 'DIRT').map((c) => c.name)).toEqual(['step_dirt', 'kit']);
    expect(GAIT.crouch).toBeLessThan(GAIT.walk);
    expect(GAIT.walk).toBeLessThan(GAIT.sprint);
  });
  it('is ordered as in the world: blast, shot, door that falls shut, step', () => {
    const blast = one({ t: 'boom', kind: 'FRAG', ...p, r: 15 });
    const shots = Object.values(GUN).map((g) => g.db);
    const door = one({ t: 'door', id: 0, by: 1, act: 'SHUT', quiet: false, ...p });
    expect(blast.db).toBeGreaterThan(Math.max(...shots));
    expect(Math.min(...shots)).toBeGreaterThan(door.db);
    expect(door.db).toBeGreaterThan(GAIT.sprint);
    expect(GUN.MAG.db).toBeGreaterThan(GUN.PISTOL.db);
    // A blast is still louder at the edge of its reach than a step, and loud things push quiet ones back.
    expect(blast.db + falloff(60, blast.near, blast.fade)).toBeGreaterThan(GAIT.sprint);
    expect([blast.quiet, door.quiet]).toEqual([false, true]);
  });
  it('sounds as hard as what is hit', () => {
    expect(one({ t: 'bounce', kind: 'FRAG', ...p, v: 6 }, 'CONCRETE').name).toBe('bounce_hard');
    expect(one({ t: 'bounce', kind: 'FRAG', ...p, v: 6 }, 'SAND').name).toBe('bounce_soft');
    expect(one({ t: 'bounce', kind: 'FRAG', ...p, v: 1 }).db).toBeLessThan(one({ t: 'bounce', kind: 'FRAG', ...p, v: 6 }).db);
    expect(new Set(GROUNDS.map((g) => one({ t: 'step', id: ME, ...p, sprint: false, crouch: false }, g).name)).size).toBe(5);
    expect(one({ t: 'crash', vehicle: 0, v: 11, ...p }).db).toBeGreaterThan(one({ t: 'crash', vehicle: 0, v: 2, ...p }).db + 6);
  });
});

describe('reloading', () => {
  it('lets every hand be heard once and in order, however the time is cut into steps', () => {
    for (const [name, list] of Object.entries(RELOAD))
      for (const step of [0.004, 0.013, 0.031, 0.2]) {
        const heard: string[] = [];
        for (let s = 0; s < 1; s += step) heard.push(...handsBetween(list, s, Math.min(1, s + step), true).map((q) => q.name));
        expect(heard, name).toEqual(list.map(([, n]) => n));
      }
  });
  it('works the bolt only of a weapon that was empty', () => {
    expect(handsBetween(RELOAD.M4, 0, 1, true).map((q) => q.name)).toEqual(['mag_out', 'mag_in', 'bolt']);
    expect(handsBetween(RELOAD.M4, 0, 1, false).map((q) => q.name)).toEqual(['mag_out', 'mag_in']);
    expect(handsBetween(RELOAD.NEGEV, 0, 1, false).map((q) => q.name)).toEqual(['cover_up', 'belt', 'cover_down', 'cock']);
  });
});

describe('bursts', () => {
  /** Pictures of the given length, shots as the rules fire them: when each is heard. */
  function burst(rpm: number, frame: (i: number) => number, shots = 25): { gaps: number[]; steps: number[]; late: number } {
    const every = 60 / rpm;
    let now = 0.01;
    let spare = 0;
    let wait = -1;
    let b: (Beat & { at: number }) | undefined;
    const heard: number[] = [];
    const fired: number[] = [];
    for (let i = 0; heard.length < shots; i++) {
      now += frame(i);
      spare += frame(i);
      for (; spare >= DT; spare -= DT) {
        wait = Math.max(wait - DT, -1);
        if (wait > 0) continue;
        wait = Math.max(wait, -DT) + every;
        b = onBeat(b, now, spare - DT, every - wait, every);
        heard.push(b.at);
        fired.push(now);
      }
    }
    const between = (a: number[]): number[] => a.slice(1).map((v, i) => v - a[i]!);
    return { gaps: between(heard), steps: between(fired), late: Math.max(...heard.map((v, i) => v - fired[i]!)) };
  }
  it('beat evenly although the rules move on in steps', () => {
    for (const rpm of [750, 800, 850]) {
      const { gaps, steps, late } = burst(rpm, () => 1 / 60);
      expect(Math.max(...steps) - Math.min(...steps)).toBeGreaterThan(0.03);
      for (const g of gaps) expect(g).toBeCloseTo(60 / rpm, 6);
      expect(late).toBeLessThan(DT + 0.002);
    }
  });
  it('stay nearly even when the pictures are not, and are never early', () => {
    const { gaps } = burst(800, (i) => (1 / 60) * (0.7 + 0.6 * ((i * 0.618) % 1)));
    for (const g of gaps) {
      expect(g).toBeGreaterThan(0.075 - 1e-9);
      expect(g).toBeLessThan(0.075 + 0.012);
    }
  });
  it('begin at once', () => {
    const now = 10;
    expect(onBeat(undefined, now, 0.004, 0, 0.075).at).toBeLessThan(now + DT);
    // After a pause the next burst has a beat of its own.
    const old = onBeat(undefined, now, 0, 0, 0.075);
    expect(onBeat(old, now + 1, 0.03, DT, 0.075).at).toBe(now + 1);
  });
});

describe('vehicle', () => {
  it('mixes neighbouring recordings of the engine, always equally strong', () => {
    const out = new Float32Array(REVS.length * 2);
    for (let rpm = 600; rpm < 5200; rpm += 50)
      for (const load of [0, 0.3, 1]) {
        engineMix(rpm, load, out);
        expect(out.reduce((a, v) => a + v * v, 0)).toBeCloseTo(1, 5);
        expect(out.filter((v) => v > 1e-6).length).toBeLessThanOrEqual(4);
      }
    engineMix(REVS[3], 1, out);
    expect(out[3]).toBeCloseTo(1, 5);
    engineMix(REVS[3], 0, out);
    expect(out[3 + REVS.length]).toBeCloseTo(1, 5);
  });
  it('gets louder with the revs, under load and with the speed', () => {
    for (let rpm = 800; rpm < 4600; rpm += 200) expect(engineDb(rpm + 200, 0.5)).toBeGreaterThan(engineDb(rpm, 0.5));
    expect(engineDb(2000, 1)).toBeGreaterThan(engineDb(2000, 0) + 3);
    const [slow, fast] = [rolling(5, 'ASPHALT', 0), rolling(25, 'ASPHALT', 0)];
    for (const k of ['road', 'gust'] as const) expect(fast[k]).toBeGreaterThan(slow[k] + 10);
    expect(rolling(15, 'SAND', 0).loose).toBeGreaterThan(rolling(15, 'ASPHALT', 0).loose + 20);
    expect(rolling(0, 'ASPHALT', 0).road).toBeLessThan(-100);
  });
  it('howls only on hard ground, less when it is wet, and ploughs through sand', () => {
    expect(sliding(0.2, 'ASPHALT', 0)).toEqual({ squeal: -90, plough: -90 });
    expect(sliding(5, 'SAND', 0).squeal).toBe(-90);
    expect(sliding(5, 'SAND', 0).plough).toBeGreaterThan(-30);
    expect(sliding(5, 'ASPHALT', 1).squeal).toBeLessThan(sliding(5, 'ASPHALT', 0).squeal - 10);
  });
});
