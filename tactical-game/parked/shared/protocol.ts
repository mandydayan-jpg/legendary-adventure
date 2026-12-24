import type { AirWing } from './air.ts';
import { AIR_STATES } from './air.ts';
import type { Core, Input } from './core.ts';
import { BTN_ALL } from './core.ts';
import { clamp, TAU } from './math.ts';
import type { Faction } from './units.ts';
import type { Ev, Unit, World } from './world.ts';
import { ACTS, ORDERS, STATUSES } from './world.ts';

/** Bumped whenever client and server stop understanding each other. */
export const PROTO = 1;
/** A snapshot leaves every second tick: 15 per second. */
export const SNAP_EVERY = 2;
/** Remote units are drawn this many ticks in the past so there are always two snapshots to blend. */
export const INTERP_TICKS = 4;
export const MAX_MESSAGE_BYTES = 4096;

export type Difficulty = 0 | 1 | 2;
/** Skill multiplier of the opposing bots. */
export const DIFFICULTY_SKILL: readonly number[] = [0.7, 1, 1.3];

export const PHASES = ['LOBBY', 'PLAY', 'END'] as const;
export type Phase = (typeof PHASES)[number];

export type ErrorCode =
  | 'BAD_MESSAGE' | 'VERSION' | 'NO_ROOM' | 'ROOM_FULL' | 'SERVER_FULL' | 'SLOT_TAKEN' | 'NOT_HOST' | 'TOKEN_EXPIRED' | 'RATE_LIMIT' | 'IDLE';

export interface PlayerInfo {
  id: string;
  name: string;
  /** 0 = no unit chosen yet. */
  unit: number;
  online: boolean;
}
export interface RoomInfo {
  code: string;
  phase: Phase;
  host: string;
  difficulty: Difficulty;
  players: PlayerInfo[];
}
export interface StartInfo {
  seed: number;
  /** Checksum of the level geometry. Both ends generate the level and must agree. */
  sum: number;
  tick: number;
  unit: number;
}
export interface ScoreRow {
  unit: number;
  name: string | null;
  kills: number;
  revives: number;
}

/** Messages from the client. Every field is validated on arrival, the types only document the intent. */
export type ClientMessage =
  | ['create', number, string, Difficulty]
  | ['join', number, string, string]
  | ['resume', number, string, string]
  | ['leave']
  | ['slot', number]
  | ['diff', Difficulty]
  | ['start']
  | ['again']
  | ['i', ...number[][]]
  | ['air', number, number, number]
  | ['cmd', number, number, number, number]
  | ['sw', number]
  | ['say', number]
  | ['p', number];

export type ServerMessage =
  | ['hi', string, string, string]
  | ['room', RoomInfo]
  | ['start', StartInfo]
  | ['s', Snapshot]
  | ['end', Faction, ScoreRow[]]
  | ['p', number]
  | ['err', ErrorCode];

export interface Snapshot {
  /** Tick. */
  k: number;
  /** Last processed input number. */
  a: number;
  /** Own unit, see writeMe. */
  m: number[];
  /** Friendly units, FRIEND_STRIDE numbers each. */
  f: number[];
  /** Opponents this side currently sees, FOE_STRIDE numbers each. Hidden ones are simply absent. */
  e: number[];
  /** Goals: time left, capture, contested, launcher, sealed mask, tickets blue, tickets red. */
  o: number[];
  /** Smoke clouds: id, x, y, z, radius, layer, seconds left. */
  s?: number[];
  /** Air support panel, blue only: state, seconds, fuel, ammo per asset. */
  w?: number[];
  /** Aircraft in the air: index, x, y, z, yaw. */
  y?: number[];
  /** Designated point of this side: x, z, seconds left. */
  p?: number[];
  v?: Ev[];
}

export const FLAG = { CROUCH: 1, SPRINT: 2, ADS: 4, DEPLOYED: 8, DOWNED: 16, TUNNEL: 32, RELOAD: 64, HUMAN: 128, DEAD: 256, BUSY: 512 } as const;
export const FRIEND_STRIDE = 11;
export const FOE_STRIDE = 7;

const r = (v: number, k: number): number => Math.round(v * k) / k;
const i = (v: number, k: number): number => Math.round(v * k);

export const flagsOf = (u: Unit): number =>
  (u.core.crouch ? FLAG.CROUCH : 0) | (u.core.sprint ? FLAG.SPRINT : 0) | (u.core.ads ? FLAG.ADS : 0) | (u.core.deployed ? FLAG.DEPLOYED : 0) |
  (u.downed ? FLAG.DOWNED : 0) | (u.core.layer ? FLAG.TUNNEL : 0) | (u.core.reloadT > 0 ? FLAG.RELOAD : 0) | (u.human ? FLAG.HUMAN : 0) |
  (u.dead ? FLAG.DEAD : 0) | (u.act ? FLAG.BUSY : 0);

/** Position, facing and pose in centimetres and milliradians. */
export interface EntState {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  flags: number;
}
export interface FriendState extends EntState {
  hp: number;
  supp: number;
  order: number;
  status: number;
}

const wrap = (a: number): number => {
  const v = a % TAU;
  return v > Math.PI ? v - TAU : v <= -Math.PI ? v + TAU : v;
};
const pushEnt = (out: number[], u: Unit): void => void out.push(u.id, i(u.core.x, 100), i(u.core.y, 100), i(u.core.z, 100), i(wrap(u.input.ay), 1000), i(u.input.ap, 1000), flagsOf(u));

export const readEnt = (a: readonly number[], o: number): EntState => ({ id: a[o]!, x: a[o + 1]! / 100, y: a[o + 2]! / 100, z: a[o + 3]! / 100, yaw: a[o + 4]! / 1000, pitch: a[o + 5]! / 1000, flags: a[o + 6]! });
export const readFriend = (a: readonly number[], o: number): FriendState => ({ ...readEnt(a, o), hp: a[o + 7]!, supp: a[o + 8]!, order: a[o + 9]!, status: a[o + 10]! });

/** Extra facts about the own unit that are shown but not predicted. */
export interface MeExtra {
  unit: number;
  hp: number;
  supp: number;
  downed: boolean;
  dead: boolean;
  bleed: number;
  /** Interaction in progress. */
  act: { k: (typeof ACTS)[number]; t: number; dur: number } | null;
  /** What the use and seal keys would do here. */
  use: { k: (typeof ACTS)[number]; target: number } | null;
  seal: boolean;
}

export function writeMe(w: World, u: Unit): number[] {
  const c = u.core;
  const use = w.useOption(u);
  const act = u.act;
  return [
    u.id, r(c.x, 1e4), r(c.y, 1e4), r(c.z, 1e4), r(c.vx, 1e4), r(c.vz, 1e4), r(c.vy, 1e4), c.layer, c.crouch, c.sprint, c.ads, c.deployed, r(c.stamina, 100), c.ammo, c.reserve,
    r(c.reloadT, 1e4), r(c.fireT, 1e4), r(c.bloom, 1e5), r(c.abilityT, 1e4), c.abilityN, c.prevB,
    Math.ceil(u.hp), Math.round(u.supp), u.dead ? 2 : u.downed ? 1 : 0, Math.ceil(u.bleed),
    act ? ACTS.indexOf(act.k) : -1, act ? r(act.t, 100) : 0, act ? act.dur : 0, use ? ACTS.indexOf(use.k) : -1, use ? use.target : 0, w.sealOption(u) ? 1 : 0,
  ];
}
export const ME_LENGTH = 31;

export function readMe(a: readonly number[], c: Core): MeExtra {
  c.x = a[1]!;
  c.y = a[2]!;
  c.z = a[3]!;
  c.vx = a[4]!;
  c.vz = a[5]!;
  c.vy = a[6]!;
  c.layer = a[7]! as 0 | 1;
  c.crouch = a[8]! as 0 | 1;
  c.sprint = a[9]! as 0 | 1;
  c.ads = a[10]! as 0 | 1;
  c.deployed = a[11]! as 0 | 1;
  c.stamina = a[12]!;
  c.ammo = a[13]!;
  c.reserve = a[14]!;
  c.reloadT = a[15]!;
  c.fireT = a[16]!;
  c.bloom = a[17]!;
  c.abilityT = a[18]!;
  c.abilityN = a[19]!;
  c.prevB = a[20]!;
  const act = a[25]!;
  const use = a[28]!;
  return {
    unit: a[0]!, hp: a[21]!, supp: a[22]!, downed: a[23] === 1, dead: a[23] === 2, bleed: a[24]!,
    act: act >= 0 ? { k: ACTS[act]!, t: a[26]!, dur: a[27]! } : null, use: use >= 0 ? { k: ACTS[use]!, target: a[29]! } : null, seal: a[30] === 1,
  };
}

/**
 * Builds what one side is allowed to know. This is the only place where world state leaves the server, so the
 * fog of war is enforced here: an opponent that nobody on this side sees is not in the message at all.
 */
export function writeSnapshot(w: World, u: Unit, ack: number, events: Ev[]): Snapshot {
  const side = u.p.faction;
  const f: number[] = [];
  const e: number[] = [];
  for (const o of w.units) {
    if (o.p.faction === side) {
      if (o === u) continue;
      pushEnt(f, o);
      f.push(Math.ceil(o.hp), Math.round(o.supp), ORDERS.indexOf(o.human ? 'MANUAL' : o.order), STATUSES.indexOf(w.status(o)));
    } else if (!o.dead && w.seen(o)) pushEnt(e, o);
  }
  const { obj } = w;
  const s: Snapshot = {
    k: w.tick, a: ack, m: writeMe(w, u), f, e,
    o: [i(w.timeLeft, 10), Math.round(obj.capture), obj.contested ? 1 : 0, Math.ceil(obj.launcherHp), obj.sealed.reduce((m, v, n) => m | (v ? 1 << n : 0), 0), w.tickets[0], w.tickets[1]],
  };
  if (w.smokes.length) s.s = w.smokes.flatMap((q) => [q.id, r(q.x, 10), r(q.y, 10), r(q.z, 10), q.r, q.layer, r(q.until - w.now, 10)]);
  if (side === 0) s.w = airPanel(w.air);
  const flying = w.air.assets.flatMap((a, n) => (a.state === 'ON_STATION' || a.state === 'RTB' || (a.state === 'EN_ROUTE' && a.t < 9) ? [n, r(a.x, 10), r(a.y, 10), r(a.z, 10), r(wrap(a.yaw), 1000)] : []));
  if (flying.length) s.y = flying;
  const p = w.pings[side];
  if (p && p.until > w.now) s.p = [r(p.x, 10), r(p.z, 10), Math.ceil(p.until - w.now)];
  if (events.length) s.v = events;
  return s;
}
const airPanel = (air: AirWing): number[] => air.assets.flatMap((a) => [AIR_STATES.indexOf(a.state), Math.ceil(a.t), Math.round(a.fuel), a.ammo]);

// ---- validation of client data ---------------------------------------------------------------------------

export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

/** Checks and clamps one raw input. Returns null for anything malformed. */
export function readInput(v: unknown): Input | null {
  if (!Array.isArray(v) || v.length !== 8 || !v.every(isNum)) return null;
  const [seq, mx, mz, yaw, ay, ap, b, vt] = v as number[];
  if (!isInt(seq, 1, 1e9) || !isInt(b, 0, BTN_ALL)) return null;
  return { seq, mx: clamp(mx!, -1, 1), mz: clamp(mz!, -1, 1), yaw: wrap(yaw!), ay: wrap(ay!), ap: clamp(ap!, -1.5, 1.5), b, vt: clamp(vt!, 0, 1e9) };
}
/** Compact form sent over the wire. The same rounding is applied before the client predicts with it. */
export const packInput = (n: Input): number[] => [n.seq, r(n.mx, 100), r(n.mz, 100), r(wrap(n.yaw), 1e4), r(wrap(n.ay), 1e4), r(n.ap, 1e4), n.b, r(n.vt, 10)];

/** Letters, digits and simple punctuation in any script. Drops pictographs and control characters. */
export function cleanName(v: unknown): string {
  const s = typeof v === 'string' ? v.slice(0, 64).normalize('NFC').replace(/[^\p{L}\p{M}\p{N} '"._-]/gu, '').replace(/\s+/g, ' ').trim() : '';
  return [...s].slice(0, 16).join('') || 'לוחם';
}

export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 5;
export function cleanCode(v: unknown): string {
  if (typeof v !== 'string') return '';
  const s = v.slice(0, 32).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return s.length === CODE_LENGTH && [...s].every((c) => CODE_ALPHABET.includes(c)) ? s : '';
}

/** Token bucket: refills steadily and allows short bursts. */
export class RateLimiter {
  private tokens: number;
  private at: number;
  private readonly perSec: number;
  private readonly burst: number;
  constructor(perSec: number, burst: number, now: number) {
    this.perSec = perSec;
    this.burst = burst;
    this.tokens = burst;
    this.at = now;
  }
  /** now is in seconds. */
  take(now: number, cost = 1): boolean {
    this.tokens = Math.min(this.burst, this.tokens + Math.max(0, now - this.at) * this.perSec);
    this.at = now;
    if (this.tokens < cost) return false;
    this.tokens -= cost;
    return true;
  }
}

/** FNV-1a over the rounded level boxes. */
export function mapSum(data: Float32Array): number {
  let h = 0x811c9dc5;
  for (const v of data) h = Math.imul(h ^ (Math.round(v * 1000) | 0), 0x01000193);
  return h >>> 0;
}
