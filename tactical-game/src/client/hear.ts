import type { WeaponId } from '../shared/arsenal.ts';
import { DT } from '../shared/core.ts';
import type { GameEvent, GroundKind } from '../shared/game.ts';
import { clamp, lerp } from '../shared/math.ts';
import { MAT } from '../shared/village.ts';

/**
 * What is heard of everything that happens: which sound, how loud, how late and how dull. Only numbers, so it can be checked without a loudspeaker.
 * Loudness is that of the loudest tenth of a second in dB, weighted like the ear, 0 = as loud as the device gets.
 */

/** Speed of sound in warm air, metres per second. */
export const SOUND_M_S = 343;
/** Quieter than this is not played. */
export const FAINT = -64;

export interface Cue {
  /** Name in the sound pack without the number of the take. */
  name: string;
  /** What it sounds like from far away, if there is a recording of that. */
  far?: string;
  /** Loudness up to `near` metres away. */
  db: number;
  near: number;
  /** How fast it gets quieter: 1 = 6 dB each time the distance doubles, less = it carries further. */
  fade: number;
  /** Place in the world, null = in the player's own hands. */
  at: readonly [number, number, number] | null;
  /** Something loud pushes it into the background for a moment. */
  quiet: boolean;
  /** Share that goes to the walls around and comes back from them. */
  echo: number;
  /** Metres around the place that do not hide it, because it lies on or inside something solid. */
  bare: number;
  rate: number;
  /** Seconds until it begins, besides the way through the air, and seconds that are left out at its start. */
  wait: number;
  skip: number;
  /** -1 = left, 1 = right, for sounds in the own hands. */
  pan: number;
  /** Sounds with the same key follow each other: a new one makes room for itself. */
  key: string;
}
const cue = (name: string, db: number, more: Partial<Cue> = {}): Cue => ({ name, db, near: 2, fade: 1, at: null, quiet: true, echo: 0.4, bare: 0.3, rate: 1, wait: 0, skip: 0, pan: 0, key: '', ...more });

// ---------------------------------------------------------------- on the way to the ear
/** dB that a sound loses over a distance. */
export const falloff = (d: number, near: number, fade: number): number => (d <= near ? 0 : -20 * fade * Math.log10(d / near));
/** Highest pitch in Hz that is left after a way through the air. */
export const dull = (d: number): number => 21000 / (1 + (Math.max(0, d) / 70) ** 1.15);
export const delayOf = (d: number): number => d / SOUND_M_S;
/** From here on a recording from far away takes over, metres from and to. */
const FAR: Readonly<Record<string, readonly [number, number]>> = { blast_far: [45, 150] };
/** Shares of the near and of the far recording. Together they are always equally strong. */
export function takes(far: string, d: number): [near: number, far: number] {
  const [a, b] = FAR[far] ?? [32, 75];
  const k = clamp((d - a) / (b - a), 0, 1);
  return [Math.cos((k * Math.PI) / 2), Math.sin((k * Math.PI) / 2)];
}
/** Behind a wall: dB that are lost and the highest pitch that is left. hidden: 0 = in sight, 1 = nothing but walls between. */
export const behind = (hidden: number): { db: number; cut: number } => ({ db: -8.5 * hidden, cut: 21000 * (800 / 21000) ** hidden });

/** A wall that sends a sound back. d: metres to it. Close walls belong to the room and not to the echo. */
export const wallEcho = (d: number): number => (d >= 110 ? 0 : 0.5 * clamp((d - 2.5) / 4, 0, 1) * (9 / (9 + 2 * d)) * clamp((110 - d) / 30, 0, 1));

/** What a blast close by does to the ears. k: 0 = nothing, 1 = the first moment. */
export const deafened = (k: number): { cut: number; db: number; ring: number } => ({ cut: 21000 * (520 / 21000) ** Math.sqrt(clamp(k, 0, 1)), db: -9 * clamp(k, 0, 1), ring: k > 0.02 ? 0.02 * Math.min(1, k * 1.6) : 0 });

// ---------------------------------------------------------------- weapons
/** Beat of a burst: when its last shot was due, and how much later than due its shots are heard. Seconds. */
export interface Beat {
  due: number;
  lag: number;
}
/**
 * The rules move on in steps, so shots happen a little early or late. Heard like that a burst would stumble. This gives every shot its true moment.
 * now: time of the picture, behind: how long ago the step was due, since: how long ago within the step the shot was due, every: seconds between two shots.
 * Returns when to play it. The first shot of a burst is heard at once.
 */
export function onBeat(last: Beat | undefined, now: number, behind: number, since: number, every: number): Beat & { at: number } {
  const due = now - behind + DT - clamp(since, 0, DT);
  const lag = last && due - last.due < every * 1.8 ? last.lag : Math.max(0, now - due);
  const at = Math.max(now, due + lag);
  return { due, lag: at - due, at };
}

interface Voice {
  name: string;
  far: string;
  db: number;
}
export const GUN: Readonly<Record<Exclude<WeaponId, 'RPG'>, Voice>> = {
  M4: { name: 'm4', far: 'm4_far', db: -14.5 }, M4_LAUNCHER: { name: 'm4', far: 'm4_far', db: -14.5 }, NEGEV: { name: 'negev', far: 'm4_far', db: -14 }, MAG: { name: 'mag', far: 'mag_far', db: -12.5 },
  AK47: { name: 'ak', far: 'ak_far', db: -13.5 }, PISTOL: { name: 'pistol', far: 'smg_far', db: -16.5 }, CARLO: { name: 'carlo', far: 'smg_far', db: -16 },
};
/** What the hands do while they reload: at which share of the time, which sound, how loud. The last one only if the weapon was empty. */
type Hand = readonly [share: number, name: string, db: number, empty?: true];
const MAGAZINE: readonly Hand[] = [[0.1, 'mag_out', -30], [0.56, 'mag_in', -28], [0.86, 'bolt', -28, true]];
const BELT: readonly Hand[] = [[0.08, 'cover_up', -29], [0.36, 'belt', -30], [0.66, 'cover_down', -27], [0.87, 'cock', -27]];
export const RELOAD: Readonly<Record<WeaponId | 'LAUNCHER', readonly Hand[]>> = {
  M4: MAGAZINE, M4_LAUNCHER: MAGAZINE, NEGEV: BELT, MAG: BELT, AK47: [[0.1, 'mag_out', -30], [0.54, 'mag_in', -28], [0.84, 'cock', -27, true]], PISTOL: [[0.1, 'mag_out', -33], [0.52, 'mag_in', -31], [0.84, 'bolt', -30, true]],
  CARLO: [[0.1, 'mag_out', -31], [0.54, 'mag_in', -29], [0.84, 'cock', -28, true]], RPG: [[0.3, 'shell', -29], [0.62, 'tube', -28]], LAUNCHER: [[0.1, 'tube', -28], [0.5, 'shell', -29], [0.86, 'tube', -26]],
};
/** Sounds of a reload between two moments of it, as shares of its time. */
export function handsBetween(list: readonly Hand[], a: number, b: number, empty: boolean): { name: string; db: number }[] {
  return list.filter(([at, , , last]) => at > a && at <= b && (empty || !last)).map(([, name, db]) => ({ name, db }));
}

// ---------------------------------------------------------------- steps
export const STEP: Readonly<Record<GroundKind, string>> = { ASPHALT: 'step_stone', CONCRETE: 'step_stone', TILE: 'step_tile', SAND: 'step_sand', DIRT: 'step_dirt', GRAVEL: 'step_gravel' };
/** Loudness of a step beside the hard streets of the village. */
const SOFT: Readonly<Record<GroundKind, number>> = { ASPHALT: 0, CONCRETE: 0, TILE: 0.5, SAND: -3, DIRT: -1.5, GRAVEL: 2.5 };
export const GAIT = { crouch: -43.5, walk: -35, sprint: -30 } as const;
/** What a foot comes down on, as it sounds: sand and earth swallow what falls on them. */
const yields = (g: GroundKind): boolean => g === 'SAND' || g === 'DIRT';

const HIT: Readonly<Record<number, string>> = {
  [MAT.PLASTER]: 'hit_stone', [MAT.STONE]: 'hit_stone', [MAT.METAL]: 'hit_metal', [MAT.WOOD]: 'hit_wood', [MAT.SAND]: 'hit_sand', [MAT.CLOTH]: 'hit_body', [MAT.RUBBER]: 'hit_wood', [MAT.GLASS]: 'hit_glass',
};

/** Everything that is heard at once when something happens. Lasting sounds, engines, tyres, fire, wind, are not here, see src/client/audio.ts. */
export function cuesOf(q: GameEvent, me: number, ground: (x: number, z: number, y: number) => GroundKind): Cue[] {
  switch (q.t) {
    case 'shot': {
      const g = GUN[q.weapon as Exclude<WeaponId, 'RPG'>];
      if (!g) return [];
      const own = q.id === me;
      return [cue(g.name, g.db, { far: own ? undefined : g.far, near: 7, fade: 0.65, at: own ? null : [q.x, q.y, q.z], quiet: false, echo: 1, bare: 0.8, key: `shot ${q.id}` })];
    }
    case 'launch': {
      const at = q.id === me ? null : ([q.x, q.y, q.z] as const);
      return [q.kind === 'ROCKET' ? cue('rocket', -10, { near: 8, fade: 0.7, at, quiet: false, echo: 1, bare: 0.8 }) : cue('launch', -16, { near: 5, at, quiet: false, echo: 0.9, bare: 0.8 })];
    }
    case 'impact':
      return [cue(HIT[q.mat] ?? 'hit_stone', q.mat === MAT.METAL ? -25 : -27, { near: 5, fade: 0.9, at: [q.x + q.nx * 0.1, q.y + q.ny * 0.1, q.z + q.nz * 0.1], quiet: false, bare: 0.35, key: 'impact' })];
    case 'target':
      // Steel rings a long way.
      return [cue('plate', -25, { near: 9, fade: 0.62, at: [q.x, q.y, q.z], quiet: false, bare: 1.2 })];
    case 'blood':
      return q.id === me ? [cue('hit_body', -19, { quiet: false, echo: 0.1 })] : [cue('hit_body', -30, { near: 4, at: [q.x, q.y, q.z], bare: 0.8 })];
    case 'whiz':
      return q.id === me ? [cue('whiz', -21, { near: 1.5, at: [q.x, q.y, q.z], quiet: false, echo: 0.3 })] : [];
    case 'boom': {
      const at = [q.x, q.y, q.z] as const;
      const loud = { near: 10, fade: 0.7, at, quiet: false, echo: 1, bare: 0.7 };
      if (q.kind === 'STUN') return [cue('stun', -9, { ...loud, near: 7 })];
      if (q.kind === 'SMOKE' || q.kind === 'SHELL_SMOKE' || q.kind === 'ILLUM') return [cue('pop', q.kind === 'ILLUM' ? -22 : -25, { ...loud, near: 6 })];
      const wall = q.kind === 'CHARGE';
      // What was thrown up comes down again a moment later.
      return [cue(wall ? 'charge' : 'blast', wall ? -8.5 : -7.5, wall ? loud : { ...loud, far: 'blast_far' }), cue('debris', wall ? -23 : -27, { near: 7, at, wait: wall ? 0.2 : 0.55, bare: 0.7 })];
    }
    case 'bounce': {
      const g = ground(q.x, q.z, q.y);
      return [cue(yields(g) ? 'bounce_soft' : 'bounce_hard', -29 + 20 * Math.log10(clamp(q.v / 6, 0.12, 1.6)), { near: 2.5, at: [q.x, q.y + 0.1, q.z] })];
    }
    case 'pin':
      return q.id === me ? [cue('pin', -30, { pan: -0.15 })] : [];
    case 'throw':
      return q.id === me ? [cue('throw', -33, { pan: 0.2, echo: 0.1 })] : [];
    case 'door': {
      const at = [q.x, q.y, q.z] as const;
      const how = { near: 1.8, at, bare: 0.9 };
      if (q.act === 'SHUT') return [q.quiet ? cue('door_click', -42, how) : cue('door_shut', -24, { ...how, echo: 0.7 })];
      if (q.act === 'OPEN') return [q.quiet ? cue('door_ease', -42, how) : cue('door_open', -28, how)];
      // The lock is already open: only the hinges are heard.
      return [q.quiet ? cue('door_ease', -46, { ...how, skip: 0.2, rate: 0.95 }) : cue('door_open', -35, { ...how, skip: 0.16, rate: 0.93 })];
    }
    case 'placed':
      return [cue('place', -28, { near: 1.5, at: [q.x, q.y, q.z], bare: 0.6 })];
    case 'beep':
      return [cue('beep', -31, { near: 2.5, at: [q.x, q.y, q.z], bare: 0.6, rate: q.last ? 1.26 : 1, quiet: false })];
    case 'glass':
      return [cue('glass', -21, { near: 5, fade: 0.9, at: [q.x, q.y, q.z], bare: 0.6 })];
    case 'step': {
      const own = q.id === me;
      const g = ground(q.x, q.z, q.y);
      const level = (q.crouch ? GAIT.crouch : q.sprint ? GAIT.sprint : GAIT.walk) + SOFT[g];
      const at = own ? null : ([q.x, q.y + 0.1, q.z] as const);
      const how = { near: 2, at, echo: 0.35, key: '' };
      const step = cue(STEP[g], level, how);
      if (q.crouch) return [step];
      // Belts, magazines and cloth move with the body.
      return [step, cue('kit', level - (q.sprint ? 5 : 11), { ...how, wait: 0.03 })];
    }
    case 'land': {
      const g = ground(q.x, q.z, q.y);
      const at = q.id === me ? null : ([q.x, q.y + 0.1, q.z] as const);
      const db = q.quiet ? -41 : q.hard ? -21 : -27;
      return [cue('land', db, { at }), cue(STEP[g], db - 4 + SOFT[g], { at, wait: 0.012, rate: 0.9 })];
    }
    case 'climb': {
      const at = q.id === me ? null : ([q.x, q.y, q.z] as const);
      return [q.quiet ? cue('creep', q.high ? -40 : -41, { at, echo: 0.2, bare: 0.8, rate: q.high ? 0.86 : 1 }) : cue(q.high ? 'hoist' : 'vault', -25, { at, bare: 0.8 })];
    }
    case 'empty':
      return q.id === me ? [cue('empty', -31, { echo: 0.1 })] : [];
    case 'ride': {
      const at = [q.x, q.y, q.z] as const;
      const how = { near: 1.4, at, bare: 2.2 };
      if (q.act === 'HANDLE') return [cue('car_handle', -31, how)];
      if (q.act === 'OPEN') return [cue('car_open', -29, how)];
      if (q.act === 'SHUT') return [cue('car_shut', -22, { ...how, quiet: false, echo: 0.6 })];
      if (q.act === 'SIT') return [cue('car_sit', -30, { ...how, echo: 0.1 })];
      if (q.act === 'GROUND') return [cue(STEP[ground(q.x, q.z, q.y)], GAIT.walk + 3, how), cue('kit', -38, how)];
      if (q.act === 'STUCK') return [cue('car_handle', -29, how), cue('climb_kerb', -30, { ...how, wait: 0.12 })];
      return [];
    }
    case 'ignition': {
      const at = [q.x, q.y, q.z] as const;
      const how = { near: 2.5, fade: 0.9, at, bare: 2.8, key: `engine ${q.vehicle}` };
      return [q.state === 'CRANK' ? cue('crank', -25, how) : q.state === 'RUN' ? cue('catch', -23, how) : cue('stall', -27, how)];
    }
    case 'crash': {
      const at = [q.x, q.y, q.z] as const;
      const big = q.v > 4.5;
      return [cue(big ? 'crash_big' : 'crash_small', big ? lerp(-15, -9, clamp((q.v - 4.5) / 9, 0, 1)) : lerp(-32, -17, clamp((q.v - 0.4) / 4.1, 0, 1)), { near: 4, fade: 0.9, at, quiet: false, echo: 0.8, bare: 2.8 })];
    }
    // Seen or felt, or heard through something else that happens at the same moment.
    case 'down': case 'smoke': case 'flare': case 'breach': case 'vehicle': case 'engine': case 'reload': case 'stunned': case 'fragments': case 'spawn':
      return [];
  }
}

// ---------------------------------------------------------------- vehicle
/** Revolutions per minute of the engine recordings in the pack. */
export const REVS = [800, 1150, 1600, 2150, 2850, 3700, 4700] as const;
/** How much of each engine loop is heard: first those under full load, then those without. out: 2 x REVS. */
export function engineMix(rpm: number, load: number, out: Float32Array): Float32Array {
  out.fill(0);
  const n = REVS.length;
  let i = 0;
  while (i < n - 2 && rpm > REVS[i + 1]!) i++;
  const k = clamp(Math.log(Math.max(rpm, 1) / REVS[i]!) / Math.log(REVS[i + 1]! / REVS[i]!), 0, 1);
  const a = clamp(load, 0, 1) * (Math.PI / 2);
  for (const [at, share] of [[i, Math.cos((k * Math.PI) / 2)], [i + 1, Math.sin((k * Math.PI) / 2)]] as const) {
    out[at] = share * Math.sin(a);
    out[at + n] = share * Math.cos(a);
  }
  return out;
}
/** Loudness of the engine two metres away. */
export const engineDb = (rpm: number, load: number): number => lerp(-35, -21, clamp((rpm - 800) / 3900, 0, 1) ** 0.75) + 5 * clamp(load, 0, 1);
/** Loudness of the tyres on hard and on loose ground at v m/s, and of the wind around the vehicle. */
export function rolling(v: number, g: GroundKind, wet: number): { road: number; loose: number; gust: number } {
  const s = Math.max(Math.abs(v), 1e-3);
  const level = 26 * Math.log10(s / 20);
  const soft = yields(g) || g === 'GRAVEL';
  return { road: (soft ? -44 : -29 + 2.5 * wet) + level, loose: (soft ? (g === 'GRAVEL' ? -23 : -27) : -60) + 0.8 * level, gust: -29 + 40 * Math.log10(s / 30) };
}
/** Loudness of tyres that slide at s m/s over the ground: they howl on hard ground and plough through loose ground. */
export function sliding(s: number, g: GroundKind, wet: number): { squeal: number; plough: number } {
  if (s < 0.6) return { squeal: -90, plough: -90 };
  const level = 12 * Math.log10(Math.min(s, 9) / 9);
  const soft = yields(g) || g === 'GRAVEL';
  return { squeal: soft ? -90 : -19 - 16 * wet + level, plough: soft ? -20 + level : -32 - 6 * (1 - wet) + level };
}
