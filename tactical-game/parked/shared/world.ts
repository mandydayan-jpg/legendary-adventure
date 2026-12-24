import scenario from '../../data/scenario.json' with { type: 'json' };
import { AirWing } from './air.ts';
import type { Brain } from './bots.ts';
import { botInput, makeBrain } from './bots.ts';
import type { CollisionWorld } from './collision.ts';
import type { Core, Input } from './core.ts';
import { BTN, bodyHeight, DT, eyeHeight, idleInput, makeCore, OUT, spreadOf, stepCore, TICK_RATE } from './core.ts';
import type { GameMap, Post } from './map.ts';
import { PROP_SIZE, TUNNEL_H } from './map.ts';
import { angDiff, clamp, dist, dist2, Rng, yawTo } from './math.ts';
import type { NavGrid } from './nav.ts';
import type { Faction, Profile } from './units.ts';
import { BLUE, profileById, RED } from './units.ts';
import type { BlastKind } from './weapons.ts';
import { BLASTS, WEAPON_IDS, WEAPONS } from './weapons.ts';

export const SCENARIO = scenario;
export const MAX_UNITS = 32;

export const STATUSES = ['ACTIVE', 'SUPPRESSED', 'CONCEALED', 'WOUNDED', 'KIA'] as const;
export type Status = (typeof STATUSES)[number];
export const ORDERS = [
  'FOLLOW_SQUAD', 'HOLD_AND_SUPPRESS', 'ADVANCE_COVER', 'OVERWATCH', 'TREAT', 'SEAL_SHAFT', 'AMBUSH', 'OBSERVE', 'INDIRECT_FIRE',
  'RELOCATE', 'DEFEND', 'MANUAL',
] as const;
export type OrderId = (typeof ORDERS)[number];
/** Orders a human leader may issue to bots. */
export const SQUAD_ORDERS: readonly OrderId[] = ['FOLLOW_SQUAD', 'HOLD_AND_SUPPRESS', 'ADVANCE_COVER', 'OVERWATCH'];

export const ACTS = ['REVIVE', 'ENTER', 'EXIT', 'SEAL', 'SABOTAGE', 'RESUPPLY'] as const;
export type ActKind = (typeof ACTS)[number];
export interface Interaction {
  k: ActKind;
  /** Unit id, shaft id or 0. */
  target: number;
  dur: number;
}

export const HISTORY = 16;
/** Longest view delay the server compensates for, in ticks (0.4 s including the interpolation delay). */
export const MAX_REWIND = 12;
export const BLEED_OUT = 40;
export const SUPPRESSED_AT = 60;

export interface Unit {
  id: number;
  p: Profile;
  callsign: string;
  core: Core;
  input: Input;
  hp: number;
  supp: number;
  suppAt: number;
  downed: boolean;
  dead: boolean;
  diedAt: number;
  bleed: number;
  order: OrderId;
  orderX: number;
  orderZ: number;
  /** Player id, or null when a bot is in control. */
  human: string | null;
  still: number;
  concealed: boolean;
  firedAt: number;
  /** Until when the opposing side sees this unit. */
  visUntil: number;
  act: (Interaction & { t: number }) | null;
  hist: Float32Array;
  brain: Brain;
  kills: number;
  revives: number;
  hurtBy: number;
  hurtYaw: number;
  hurtAt: number;
}

export type ProjKind = 'AT' | 'GL40' | 'FRAG' | 'SMOKE';
export const PROJ_KINDS: readonly ProjKind[] = ['AT', 'GL40', 'FRAG', 'SMOKE'];
export interface Projectile {
  id: number;
  kind: ProjKind;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  layer: 0 | 1;
  owner: Unit;
  fuse: number;
}
export interface Smoke {
  id: number;
  x: number;
  y: number;
  z: number;
  r: number;
  layer: 0 | 1;
  until: number;
}
/** Munition already on its way, lands at a fixed time. */
export interface Strike {
  kind: BlastKind;
  x: number;
  z: number;
  at: number;
  owner: Unit | null;
  side: Faction;
}
export interface Ping {
  x: number;
  z: number;
  until: number;
}

export type Ev = (string | number)[];
export interface QueuedEvent {
  /** Bit 0 blue, bit 1 red. Ignored when unit is set. */
  aud: number;
  /** Deliver only to the player controlling this unit, 0 = use aud. */
  unit: number;
  e: Ev;
  /** Reduced copy for opponents who do not see src, or null to withhold it. */
  hid: Ev | null;
  src: Unit | null;
}

export interface Objectives {
  /** Percent. */
  capture: number;
  contested: boolean;
  launcherHp: number;
  sealed: boolean[];
}

export const PROJ_SPEED: Readonly<Record<ProjKind, number>> = { AT: 85, GL40: 55, FRAG: 15.5, SMOKE: 14.5 };
export const PROJ_GRAVITY: Readonly<Record<ProjKind, number>> = { AT: 1.2, GL40: 12, FRAG: 13, SMOKE: 13 };

export interface Slot {
  unit: number;
  p: Profile;
  callsign: string;
}
/** Every controllable unit of the scenario in spawn order. Unit ids start at 1. */
export const SLOTS: readonly Slot[] = [...SCENARIO.roster.blue, ...SCENARIO.roster.red]
  .flatMap((r) => Array.from({ length: r.count }, (_, copy) => ({ p: profileById(r.profile), copy })))
  .map(({ p, copy }, i) => ({ unit: i + 1, p, callsign: p.callsign.replace(/(\d+)$/, (d) => String(Number(d) + copy)) }));

const q1 = (v: number): number => Math.round(v * 10) / 10;
const q2 = (v: number): number => Math.round(v * 100) / 100;

export class World {
  readonly map: GameMap;
  readonly rng: Rng;
  readonly units: Unit[] = [];
  readonly air: AirWing;
  tick = 0;
  now = 0;
  timeLeft = SCENARIO.timeLimitSec;
  tickets: [number, number] = [SCENARIO.tickets.blue, SCENARIO.tickets.red];
  obj: Objectives;
  winner: Faction | -1 = -1;
  projectiles: Projectile[] = [];
  smokes: Smoke[] = [];
  strikes: Strike[] = [];
  /** Position designated by each side (marks, air targets). */
  pings: [Ping | null, Ping | null] = [null, null];
  events: QueuedEvent[] = [];
  /** Bot skill multiplier per side. 1 = normal. */
  skill: [number, number] = [1, 1];
  pathBudget = 0;
  private nextId = 1;
  private penaltyAt = -99;
  private hitT = 0;
  private hitHead = false;

  constructor(map: GameMap, seed: number) {
    this.map = map;
    this.rng = new Rng(seed ^ 0x5bd1e995);
    this.obj = { capture: 0, contested: false, launcherHp: SCENARIO.objectives.launcherHp, sealed: map.shafts.map(() => false) };
    this.air = new AirWing(this);
    const posts = this.redPosts();
    const copies = new Map<string, number>();
    SLOTS.forEach((s, i) => {
      const copy = copies.get(s.p.id) ?? 0;
      copies.set(s.p.id, copy + 1);
      if (s.p.faction === BLUE) this.spawn(s, map.blueSpawns[i % map.blueSpawns.length]!, 0);
      else {
        const { post, layer } = posts(s.p, copy);
        this.spawn(s, post, layer);
      }
    });
  }

  private redPosts(): (p: Profile, i: number) => { post: Post; layer: 0 | 1 } {
    const { map } = this;
    const flat = (x: number, z: number, yaw = Math.PI): Post => ({ x, y: 0, z, yaw });
    return (p, i) => {
      switch (p.role) {
        case 'SNIPER':
          return { post: map.perches[i % map.perches.length]!, layer: 0 };
        case 'SPOTTER':
          return { post: map.perches[(2 + i) % map.perches.length]!, layer: 0 };
        case 'AT_CELL':
          return { post: map.ambushes[(i * 3) % map.ambushes.length]!, layer: 0 };
        case 'ROCKET_TEAM':
          return { post: flat(map.launcher.x + (i ? 3.2 : -3.2), map.launcher.z + 1.5), layer: 0 };
        default: {
          const s = map.shafts[[1, 3, 2, 4, 0, 5][i % 6]!]!;
          return { post: flat(s.x, s.z), layer: 1 };
        }
      }
    };
  }

  private spawn({ unit: id, p, callsign }: Slot, post: Post, layer: 0 | 1): Unit {
    const core = makeCore(p, post.x, post.y, post.z);
    core.layer = layer;
    const u: Unit = {
      id, p, callsign, core, input: idleInput(post.yaw),
      hp: 100, supp: 0, suppAt: -9, downed: false, dead: false, diedAt: 0, bleed: 0, order: p.initialOrder as OrderId, orderX: post.x, orderZ: post.z,
      human: null, still: p.initialStatus === 'CONCEALED' ? 9 : 0, concealed: p.initialStatus === 'CONCEALED', firedAt: -9, visUntil: 0, act: null,
      hist: new Float32Array(HISTORY * 4), brain: makeBrain(post), kills: 0, revives: 0, hurtBy: 0, hurtYaw: 0, hurtAt: -9,
    };
    this.units.push(u);
    this.record(u, true);
    return u;
  }

  // ---- queries -------------------------------------------------------------------------------------------

  coll(layer: number): CollisionWorld {
    return layer ? this.map.tunnelColl : this.map.coll;
  }
  nav(layer: number): NavGrid {
    return layer ? this.map.tunnelNav : this.map.nav;
  }
  unit(id: number): Unit | undefined {
    return this.units[id - 1];
  }
  alive(u: Unit): boolean {
    return !u.dead && !u.downed;
  }
  /** Does the side opposing the unit currently see it? */
  seen(u: Unit): boolean {
    return u.visUntil > this.now;
  }
  status(u: Unit): Status {
    if (u.dead) return 'KIA';
    if (u.downed) return 'WOUNDED';
    if (u.supp >= SUPPRESSED_AT) return 'SUPPRESSED';
    return u.concealed ? 'CONCEALED' : 'ACTIVE';
  }
  leader(side: Faction): Unit | null {
    const mine = this.units.filter((u) => u.p.faction === side && !u.dead);
    return (
      mine.find((u) => u.human && u.p.role === 'SQUAD_COMMANDER') ?? mine.find((u) => u.human) ?? mine.find((u) => u.p.role === 'SQUAD_COMMANDER' && !u.downed) ??
      mine.find((u) => !u.downed) ?? null
    );
  }
  sealedCount(): number {
    return this.obj.sealed.reduce((n, s) => n + (s ? 1 : 0), 0);
  }

  smokeBlocks(layer: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    for (const s of this.smokes) {
      if (s.layer !== layer) continue;
      const dx = bx - ax;
      const dy = by - ay;
      const dz = bz - az;
      const l2 = dx * dx + dy * dy + dz * dz;
      const t = l2 > 0 ? clamp(((s.x - ax) * dx + (s.y - ay) * dy + (s.z - az) * dz) / l2, 0, 1) : 0;
      const ex = ax + dx * t - s.x;
      const ey = ay + dy * t - s.y;
      const ez = az + dz * t - s.z;
      if (ex * ex + ey * ey + ez * ez < s.r * s.r * 0.7) return true;
    }
    return false;
  }

  /** Eye-to-body line of sight: chest first, then head. */
  los(a: Unit, b: Unit): boolean {
    if (a.core.layer !== b.core.layer) return false;
    const c = this.coll(a.core.layer);
    const ey = a.core.y + (a.downed ? 0.4 : eyeHeight(a.core.crouch));
    const h = b.downed ? 0.4 : bodyHeight(b.core.crouch);
    if (this.smokeBlocks(a.core.layer, a.core.x, ey, a.core.z, b.core.x, b.core.y + h * 0.7, b.core.z)) return false;
    return (
      c.clear(a.core.x, ey, a.core.z, b.core.x, b.core.y + h * 0.7, b.core.z) || (!b.downed && c.clear(a.core.x, ey, a.core.z, b.core.x, b.core.y + h - 0.1, b.core.z))
    );
  }

  /**
   * Can this observer notice the target right now? Concealed targets are only noticed at close range, or
   * from further away by somebody who aims straight at them.
   */
  private notices(a: Unit, b: Unit): boolean {
    if (!this.alive(a) || a.core.layer !== b.core.layer) return false;
    const sharp = a.p.role === 'SPOTTER' || a.p.role === 'MARKSMAN' || a.p.role === 'SNIPER';
    let max = b.concealed ? (sharp ? 30 : 17) : sharp ? 175 : 130;
    const d2 = dist2(a.core.x, a.core.z, b.core.x, b.core.z);
    if (b.concealed && a.core.ads && Math.abs(angDiff(yawTo(b.core.x - a.core.x, b.core.z - a.core.z), a.input.ay)) < 0.12) max *= 3.8;
    if (d2 > max * max) return false;
    if (!a.human && d2 > 144) {
      // Bots need the target inside a 200 degree arc.
      const fx = -Math.sin(a.input.yaw);
      const fz = -Math.cos(a.input.yaw);
      if (fx * (b.core.x - a.core.x) + fz * (b.core.z - a.core.z) < -0.17 * Math.sqrt(d2)) return false;
    }
    if (this.los(a, b)) return true;
    // People get the other unit a moment before it comes around the corner, so it does not pop into view.
    return a.human !== null && d2 < 3600 && this.peek(a, b);
  }
  private peek(a: Unit, b: Unit): boolean {
    const t = 0.4;
    const c = this.coll(a.core.layer);
    const { x, z, vx, vz } = a.core;
    const ey = a.core.y + eyeHeight(a.core.crouch);
    const h = b.core.y + (b.downed ? 0.4 : bodyHeight(b.core.crouch)) * 0.7;
    const bx = b.core.x + b.core.vx * t;
    const bz = b.core.z + b.core.vz * t;
    if (!c.clear(x, ey, z, x + vx * t, ey, z + vz * t)) return false;
    return c.clear(x + vx * t, ey, z + vz * t, bx, h, bz) && !this.smokeBlocks(a.core.layer, x, ey, z, bx, h, bz);
  }

  private updateVision(target: Unit): void {
    if (target.dead) return;
    for (const o of this.units) {
      if (o.p.faction === target.p.faction || o.dead) continue;
      if (this.notices(o, target)) {
        target.visUntil = Math.max(target.visUntil, this.now + 0.7);
        return;
      }
    }
  }

  // ---- events --------------------------------------------------------------------------------------------

  emit(aud: number, e: Ev, src: Unit | null = null, hid: Ev | null = null): void {
    this.events.push({ aud, unit: 0, e, hid, src });
  }
  tell(u: Unit, e: Ev): void {
    if (u.human) this.events.push({ aud: 0, unit: u.id, e, hid: null, src: null });
  }
  log(aud: number, code: string, ...params: (string | number)[]): void {
    this.emit(aud, ['g', code, ...params]);
  }

  // ---- main step -----------------------------------------------------------------------------------------

  /** Advances the world by one tick. Inputs for human units come from the callback, bots think for themselves. */
  step(humanInputs: (u: Unit) => readonly Input[]): void {
    this.tick++;
    this.now = this.tick * DT;
    this.pathBudget = 2;
    for (const u of this.units) {
      if (u.dead) continue;
      if (u.human) for (const i of humanInputs(u)) this.stepUnit(u, i);
      else this.stepUnit(u, botInput(this, u));
      this.upkeep(u);
      this.record(u, false);
      if ((u.id + this.tick) % 5 === 0) this.updateVision(u);
    }
    this.stepProjectiles();
    this.air.step();
    if (this.strikes.length) {
      const due = this.strikes.filter((s) => s.at <= this.now);
      if (due.length) {
        this.strikes = this.strikes.filter((s) => s.at > this.now);
        for (const s of due) this.blast(s.kind, s.x, this.map.coll.ground(s.x, 50, s.z, 0.1) + 0.2, s.z, 0, s.owner, s.side);
      }
    }
    if (this.smokes.length) this.smokes = this.smokes.filter((s) => s.until > this.now);
    if (this.tick % 6 === 0) this.stepObjectives(6 * DT);
    if (this.tick % TICK_RATE === 0) this.reinforce();
  }

  private record(u: Unit, all: boolean): void {
    const c = u.core;
    for (let k = all ? 0 : this.tick % HISTORY; k < HISTORY; k++) {
      u.hist.set([c.x, c.y, c.z, c.crouch], k * 4);
      if (!all) break;
    }
  }

  stepUnit(u: Unit, i: Input): void {
    u.input = i;
    const c = u.core;
    const px = c.x;
    const pz = c.z;
    const flags = stepCore(c, i, u.p, { able: this.alive(u), suppression: u.supp }, this.coll(c.layer));
    if (!this.alive(u)) return;
    if (flags & OUT.HARD_LANDING) this.hurt(u, 30, null, 0);
    const moved = dist2(px, pz, c.x, c.z) > 1e-5;
    u.still = moved ? 0 : u.still + DT;
    if (flags & OUT.FIRED) this.fire(u, i);
    if (flags & OUT.ABILITY) this.ability(u, i);
    this.interact(u, i, moved);
  }

  private upkeep(u: Unit): void {
    if (u.downed) {
      u.bleed -= DT;
      if (u.bleed <= 0) this.kill(u, this.unit(u.hurtBy) ?? null);
      return;
    }
    if (this.now - u.suppAt > 0.9) {
      const lead = u.p.faction === BLUE && u.p.role !== 'SQUAD_COMMANDER' && this.units.some((o) => o.p.role === 'SQUAD_COMMANDER' && this.alive(o) && o.core.layer === u.core.layer && dist2(o.core.x, o.core.z, u.core.x, u.core.z) < 225);
      u.supp = Math.max(0, u.supp - (13 + (u.core.crouch ? 7 : 0) + (lead ? 6 : 0)) * DT);
    }
    u.concealed = u.still > 2.5 && this.now - u.firedAt > 4 && (u.core.crouch === 1 || u.order === 'AMBUSH' || u.order === 'OBSERVE' || u.order === 'OVERWATCH') && (u.core.y > 2 || u.core.layer === 1 || this.map.nav.cover[this.map.nav.idx(u.core.x, u.core.z)] === 1);
  }

  // ---- shooting ------------------------------------------------------------------------------------------

  private fire(u: Unit, i: Input): void {
    const c = u.core;
    const w = WEAPONS[u.p.weapon];
    u.firedAt = this.now;
    u.concealed = false;
    if (!this.seen(u)) this.updateVision(u);
    const s = spreadOf(c, u.p, u.supp);
    const yaw = i.ay + this.rng.gauss() * s;
    const pitch = clamp(i.ap + this.rng.gauss() * s, -1.5, 1.5);
    const cp = Math.cos(pitch);
    const dx = -Math.sin(yaw) * cp;
    const dy = Math.sin(pitch);
    const dz = -Math.cos(yaw) * cp;
    const ey = c.y + eyeHeight(c.crouch);
    if (w.projectile) this.launch('AT', u, c.x + dx * 0.6, ey, c.z + dz * 0.6, dx, dy, dz);
    else this.hitscan(u, i, c.x, ey, c.z, dx, dy, dz);
  }

  /** Intersects a shot with a unit's body at the time the shooter saw it. Sets hitT and hitHead. */
  private bodyHit(t: Unit, vt: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number): number {
    const at = clamp(vt, this.tick - MAX_REWIND, this.tick - 1);
    const lo = Math.floor(at);
    const f = at - lo;
    const a = (((lo % HISTORY) + HISTORY) % HISTORY) * 4;
    const b = (((lo + 1) % HISTORY) + HISTORY) % HISTORY * 4;
    const h = t.hist;
    let px = h[a]! + (h[b]! - h[a]!) * f;
    const py = h[a + 1]! + (h[b + 1]! - h[a + 1]!) * f;
    let pz = h[a + 2]! + (h[b + 2]! - h[a + 2]!) * f;
    if (dist2(px, pz, t.core.x, t.core.z) > 9) {
      px = t.core.x; // teleported between layers inside the window
      pz = t.core.z;
    }
    const height = t.downed ? 0.5 : bodyHeight(h[a + 3]!);
    const R = t.downed ? 0.55 : 0.31;
    this.hitT = Infinity;
    const fx = ox - px;
    const fz = oz - pz;
    const A = dx * dx + dz * dz;
    const B = fx * dx + fz * dz;
    const C = fx * fx + fz * fz - R * R;
    const disc = B * B - A * C;
    if (disc > 0 && A > 1e-9) {
      let th = (-B - Math.sqrt(disc)) / A;
      let y = oy + dy * th;
      if (y > py + height && dy < 0) {
        th = (py + height - oy) / dy;
        const cx = fx + dx * th;
        const cz = fz + dz * th;
        y = cx * cx + cz * cz <= R * R ? py + height : -1;
      }
      if (th > 0 && th < max && y >= py && y <= py + height) {
        this.hitT = th;
        this.hitHead = !t.downed && y > py + height - 0.28;
      }
    }
    // Closest approach to the chest, for suppression.
    const cy = py + height * 0.75;
    const tm = clamp((px - ox) * dx + (cy - oy) * dy + (pz - oz) * dz, 0, max);
    const ex = ox + dx * tm - px;
    const ey = oy + dy * tm - cy;
    const ez = oz + dz * tm - pz;
    return Math.sqrt(ex * ex + ey * ey + ez * ez);
  }

  private hitscan(u: Unit, i: Input, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number): void {
    const layer = u.core.layer;
    const coll = this.coll(layer);
    const wall = coll.raycast(ox, oy, oz, dx, dy, dz, 320);
    const hitWall = wall < 320;
    const box = coll.hitBox;
    const vt = u.human ? i.vt : this.tick;
    let best = wall;
    let victim: Unit | null = null;
    let head = false;
    const near: [Unit, number][] = [];
    for (const t of this.units) {
      if (t.p.faction === u.p.faction || t.dead || t.core.layer !== layer) continue;
      const miss = this.bodyHit(t, vt, ox, oy, oz, dx, dy, dz, wall);
      if (this.hitT < best) {
        best = this.hitT;
        victim = t;
        head = this.hitHead;
      }
      if (miss < 2.4) near.push([t, miss]);
    }
    for (const [t, miss] of near) this.suppress(t, u.p.suppressionPower * (u.core.deployed ? 2.6 : 2) * (1 - miss / 2.6), u);
    const hx = ox + dx * best;
    const hy = oy + dy * best;
    const hz = oz + dz * best;
    if (victim) {
      const fall = clamp(1.15 - best / (u.p.range * 1.6), 0.45, 1);
      const dmg = WEAPONS[u.p.weapon].damage * fall * (head ? 2.3 : 1);
      const wasUp = this.alive(victim);
      this.hurt(victim, dmg, u, Math.atan2(-(ox - hx), -(oz - hz)));
      this.tell(u, ['h', wasUp && !this.alive(victim) ? 2 : head ? 1 : 0]);
    } else if (hitWall && layer === 0 && box >= 0) this.scratchLauncher(box, WEAPONS[u.p.weapon].damage * 0.02);
    const wi = WEAPON_IDS.indexOf(u.p.weapon);
    const kind = victim ? 2 : hitWall ? 1 : 0;
    const full: Ev = ['s', u.id, wi, q1(ox), q1(oy), q1(oz), q1(hx), q1(hy), q1(hz), kind, layer];
    this.emit(3, full, u, this.heard(u, wi, hx, hy, hz, kind));
  }

  /** What an opponent who cannot see the shooter learns: the impact and a coarse origin. */
  private heard(u: Unit, wi: number, hx: number, hy: number, hz: number, kind: number): Ev {
    const g = (v: number): number => Math.round(v / 16) * 16;
    return ['s', 0, wi, g(u.core.x), 2, g(u.core.z), q1(hx), q1(hy), q1(hz), kind, u.core.layer];
  }

  suppress(t: Unit, amount: number, by: Unit | null): void {
    if (!this.alive(t) || amount <= 0) return;
    t.supp = Math.min(100, t.supp + amount);
    t.suppAt = this.now;
    if (by) {
      t.hurtBy = by.id;
      t.hurtYaw = Math.atan2(-(by.core.x - t.core.x), -(by.core.z - t.core.z));
      t.hurtAt = this.now;
    }
  }

  hurt(t: Unit, dmg: number, by: Unit | null, yawFrom: number): void {
    if (t.dead || dmg <= 0) return;
    if (by) t.hurtBy = by.id;
    t.hurtYaw = yawFrom;
    t.hurtAt = this.now;
    this.tell(t, ['d', Math.round(dmg), q2(yawFrom)]);
    if (t.downed) {
      t.bleed -= dmg * 0.12;
      if (t.bleed <= 0) this.kill(t, by);
      return;
    }
    t.hp -= dmg;
    this.suppress(t, 18, by);
    if (t.hp > 0) return;
    // Blue has a medic, so a disabling hit wounds. The red side has none and is out of action at once.
    if (t.p.faction === BLUE && t.hp > -90) {
      t.hp = 0;
      t.downed = true;
      t.bleed = BLEED_OUT;
      t.act = null;
      this.log(1, 'DOWN', t.callsign);
      if (by && by.p.faction !== t.p.faction) by.kills++;
    } else {
      if (by && by.p.faction !== t.p.faction) by.kills++;
      this.kill(t, by);
    }
  }

  kill(t: Unit, by: Unit | null): void {
    if (t.dead) return;
    t.dead = true;
    t.downed = false;
    t.hp = 0;
    t.diedAt = this.now;
    t.act = null;
    const c = t.core;
    this.emit(3, ['c', t.id, t.p.index, q2(c.x), q2(c.y), q2(c.z), q2(t.input.ay), c.layer], t, null);
    this.log(3, 'KIA', t.callsign, t.p.faction, by && by !== t ? by.callsign : '');
  }

  // ---- explosives ----------------------------------------------------------------------------------------

  launch(kind: ProjKind, u: Unit, x: number, y: number, z: number, dx: number, dy: number, dz: number): void {
    const v = PROJ_SPEED[kind];
    const p: Projectile = { id: this.nextId++, kind, x, y, z, vx: dx * v, vy: dy * v, vz: dz * v, layer: u.core.layer, owner: u, fuse: kind === 'FRAG' ? 2.6 : kind === 'SMOKE' ? 1.5 : 5 };
    this.projectiles.push(p);
    this.emit(3, ['p', PROJ_KINDS.indexOf(kind), q2(x), q2(y), q2(z), q2(p.vx), q2(p.vy), q2(p.vz), p.layer, q2(p.fuse)], u, null);
  }

  private stepProjectiles(): void {
    if (!this.projectiles.length) return;
    const keep: Projectile[] = [];
    for (const p of this.projectiles) {
      p.fuse -= DT;
      p.vy -= PROJ_GRAVITY[p.kind] * DT;
      const len = Math.sqrt(p.vx * p.vx + p.vy * p.vy + p.vz * p.vz) || 1e-6;
      const step = len * DT;
      const coll = this.coll(p.layer);
      const t = coll.raycast(p.x, p.y, p.z, p.vx / len, p.vy / len, p.vz / len, step);
      const bounce = p.kind === 'FRAG' || p.kind === 'SMOKE';
      let burst = p.fuse <= 0;
      if (t < step) {
        const k = Math.max(0, t - 0.03) / len;
        p.x += p.vx * k;
        p.y += p.vy * k;
        p.z += p.vz * k;
        if (bounce) {
          if (coll.nx) p.vx *= -0.35;
          if (coll.nz) p.vz *= -0.35;
          if (coll.ny) {
            p.vy *= -0.3;
            p.vx *= 0.6;
            p.vz *= 0.6;
          }
        } else burst = true;
      } else {
        p.x += p.vx * DT;
        p.y += p.vy * DT;
        p.z += p.vz * DT;
        if (!bounce) {
          // Direct hit on an opponent's body.
          for (const o of this.units) {
            if (o.p.faction === p.owner.p.faction || o.dead || o.core.layer !== p.layer) continue;
            const h = o.downed ? 0.5 : bodyHeight(o.core.crouch);
            if (p.y > o.core.y - 0.2 && p.y < o.core.y + h + 0.2 && dist2(p.x, p.z, o.core.x, o.core.z) < 0.7) burst = true;
          }
        }
      }
      if (!burst) keep.push(p);
      else if (p.kind === 'SMOKE') this.addSmoke(p.x, p.y, p.z, p.layer);
      else this.blast(p.kind === 'AT' ? 'AT' : p.kind === 'GL40' ? 'GL40' : 'FRAG', p.x, p.y, p.z, p.layer, p.owner, p.owner.p.faction);
    }
    this.projectiles = keep;
  }

  addSmoke(x: number, y: number, z: number, layer: 0 | 1): void {
    this.smokes.push({ id: this.nextId++, x, y: y + 1.6, z, r: layer ? 3 : 5, layer, until: this.now + 16 });
  }

  blast(kind: BlastKind, x: number, y: number, z: number, layer: 0 | 1, owner: Unit | null, side: Faction): void {
    const b = BLASTS[kind];
    const coll = this.coll(layer);
    this.emit(3, ['x', kind, q1(x), q1(y), q1(z), layer]);
    for (const t of this.units) {
      if (t.dead || t.core.layer !== layer) continue;
      const h = t.downed ? 0.3 : bodyHeight(t.core.crouch) * 0.6;
      const dx = t.core.x - x;
      const dy = t.core.y + h - y;
      const dz = t.core.z - z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d > b.r * 2.4) continue;
      const open = coll.clear(x, y + 0.35, z, t.core.x, t.core.y + h, t.core.z);
      if (d < b.r) {
        const dmg = b.dmg * (1 - (d / b.r) * 0.8) * (open ? 1 : 0.18);
        const wasUp = this.alive(t);
        this.hurt(t, dmg, owner, Math.atan2(dx, dz));
        if (owner && t.p.faction !== side) this.tell(owner, ['h', wasUp && !this.alive(t) ? 2 : 0]);
      }
      this.suppress(t, b.supp * (1 - d / (b.r * 2.4)) * (open ? 1 : 0.55), null);
    }
    if (layer === 0) {
      const { launcher, nfa } = this.map;
      if (side === BLUE && this.obj.launcherHp > 0) {
        const d = dist(x, z, launcher.x, launcher.z);
        if (d < b.r + 1.5) this.damageLauncher(b.dmg * (1 - (d / (b.r + 1.5)) * 0.7));
      }
      if (side === BLUE && dist2(x, z, nfa.x, nfa.z) < nfa.r * nfa.r && this.now - this.penaltyAt > 8) {
        this.penaltyAt = this.now;
        this.timeLeft = Math.max(5, this.timeLeft - SCENARIO.noFirePenaltySec);
        this.log(3, 'NFA_VIOLATION', SCENARIO.noFirePenaltySec);
      }
    }
  }

  private damageLauncher(dmg: number): void {
    if (this.obj.launcherHp <= 0) return;
    this.obj.launcherHp = Math.max(0, this.obj.launcherHp - dmg);
    if (this.obj.launcherHp > 0) return;
    this.emit(3, ['x', 'ROCKET', this.map.launcher.x, 1, this.map.launcher.z, 0]);
    this.log(3, 'LAUNCHER_DESTROYED');
  }
  private scratchLauncher(box: number, dmg: number): void {
    const { data } = this.map.coll;
    const { launcher } = this.map;
    const o = box * 6;
    if (launcher.x > data[o]! && launcher.x < data[o + 3]! && launcher.z > data[o + 2]! && launcher.z < data[o + 5]! && Math.abs(data[o + 4]! - PROP_SIZE.launcher[1]) < 0.01) this.damageLauncher(dmg);
  }

  // ---- abilities and interactions ------------------------------------------------------------------------

  /** Point under the aim direction, up to max metres. */
  aimPoint(u: Unit, i: Input, max = 220): { x: number; y: number; z: number; hit: boolean } {
    const c = u.core;
    const cp = Math.cos(i.ap);
    const dx = -Math.sin(i.ay) * cp;
    const dy = Math.sin(i.ap);
    const dz = -Math.cos(i.ay) * cp;
    const ey = c.y + eyeHeight(c.crouch);
    const t = this.coll(c.layer).raycast(c.x, ey, c.z, dx, dy, dz, max);
    return { x: c.x + dx * t, y: ey + dy * t, z: c.z + dz * t, hit: t < max };
  }

  private ability(u: Unit, i: Input): void {
    const c = u.core;
    const ey = c.y + eyeHeight(c.crouch);
    const cp = Math.cos(i.ap);
    const dx = -Math.sin(i.ay) * cp;
    const dy = Math.sin(i.ap);
    const dz = -Math.cos(i.ay) * cp;
    switch (u.p.ability) {
      case 'SMOKE':
      case 'FRAG':
      case 'GL40':
        u.firedAt = this.now;
        this.launch(u.p.ability, u, c.x + dx * 0.4, ey, c.z + dz * 0.4, dx, u.p.ability === 'GL40' ? dy + 0.03 : dy + 0.22, dz);
        break;
      case 'HEAL': {
        let best: Unit | null = null;
        for (const o of this.units) {
          if (o.p.faction !== u.p.faction || !this.alive(o) || o.hp >= 100 || o.core.layer !== c.layer) continue;
          if (dist2(o.core.x, o.core.z, c.x, c.z) < 12 && (!best || o.hp < best.hp)) best = o;
        }
        if (!best) {
          c.abilityN = c.abilityN < 0 ? -1 : c.abilityN + 1;
          c.abilityT = 0.5;
          this.tell(u, ['g', 'NOBODY_TO_HEAL']);
          break;
        }
        best.hp = Math.min(100, best.hp + 50);
        this.log(1 << u.p.faction, 'HEALED', u.callsign, best.callsign);
        break;
      }
      case 'MARK': {
        let best: Unit | null = null;
        let bestA = 0.995;
        for (const o of this.units) {
          if (o.p.faction === u.p.faction || o.dead || !this.seen(o) || o.core.layer !== c.layer) continue;
          const ox = o.core.x - c.x;
          const oy = o.core.y + 1 - ey;
          const oz = o.core.z - c.z;
          const dot = (ox * dx + oy * dy + oz * dz) / Math.sqrt(ox * ox + oy * oy + oz * oz);
          if (dot > bestA) {
            bestA = dot;
            best = o;
          }
        }
        if (best) {
          best.visUntil = Math.max(best.visUntil, this.now + 10);
          this.pings[u.p.faction] = { x: best.core.x, z: best.core.z, until: this.now + 14 };
          this.log(1 << u.p.faction, 'MARKED', u.callsign, best.p.displayName);
        } else {
          const p = this.aimPoint(u, i);
          if (p.hit) this.pings[u.p.faction] = { x: p.x, z: p.z, until: this.now + 14 };
          this.log(1 << u.p.faction, 'PING', u.callsign);
        }
        break;
      }
      case 'SALVO': {
        const p = this.pings[u.p.faction];
        const a = this.aimPoint(u, i);
        const target = p && p.until > this.now ? p : a.hit ? a : null;
        if (!this.salvo(u, target)) c.abilityT = 1;
        break;
      }
      default:
        break;
    }
  }

  /** Red indirect fire: three rockets around the target, announced to everyone a few seconds ahead. */
  salvo(u: Unit, target: { x: number; z: number } | null): boolean {
    const { launcher } = this.map;
    const near = dist2(u.core.x, u.core.z, launcher.x, launcher.z) < 196;
    if (!target || this.obj.launcherHp <= 0 || !near || u.core.layer) {
      this.tell(u, ['g', this.obj.launcherHp <= 0 ? 'LAUNCHER_GONE' : near ? 'NO_TARGET' : 'TOO_FAR_FROM_LAUNCHER']);
      return false;
    }
    for (let i = 0; i < 3; i++) {
      const x = clamp(target.x + this.rng.gauss() * 6, -96, 96);
      const z = clamp(target.z + this.rng.gauss() * 6, -96, 96);
      const at = this.now + 4.2 + i * 0.7;
      this.strikes.push({ kind: 'ROCKET', x, z, at, owner: u, side: u.p.faction });
      this.emit(3, ['i', 'ROCKET', q1(x), q1(z), q2(at - this.now)]);
    }
    u.firedAt = this.now;
    this.emit(3, ['l', q1(launcher.x), q1(launcher.z)]);
    this.log(3, 'INDIRECT_WARNING');
    return true;
  }

  /** What the use key would do here, if anything. */
  useOption(u: Unit): Interaction | null {
    const c = u.core;
    if (!this.alive(u)) return null;
    let patient: Unit | null = null;
    for (const o of this.units) if (o.downed && o.p.faction === u.p.faction && o.core.layer === c.layer && Math.abs(o.core.y - c.y) < 1.2 && dist2(o.core.x, o.core.z, c.x, c.z) < 4.4) patient = o;
    if (patient) return { k: 'REVIVE', target: patient.id, dur: u.p.role === 'MEDIC' ? 2.6 : 5.5 };
    const { launcher, shafts } = this.map;
    if (u.p.faction === BLUE && c.layer === 0 && this.obj.launcherHp > 0 && dist2(c.x, c.z, launcher.x, launcher.z) < 9.5) return { k: 'SABOTAGE', target: 0, dur: 4.5 };
    for (const s of shafts) if (!this.obj.sealed[s.id] && c.y < 0.6 && dist2(c.x, c.z, s.x, s.z) < 3.4) return { k: c.layer ? 'EXIT' : 'ENTER', target: s.id, dur: u.p.role === 'TUNNEL_FIGHTER' ? 0.9 : 1.8 };
    if (u.p.faction === BLUE && c.layer === 0 && (c.reserve < u.p.magazine * u.p.reserveMags || (u.p.abilityCount !== null && c.abilityN < u.p.abilityCount)))
      for (const p of this.map.props) if (p.k === 'apc' && dist2(c.x, c.z, p.x, p.z) < 26) return { k: 'RESUPPLY', target: 0, dur: 2 };
    return null;
  }
  sealOption(u: Unit): Interaction | null {
    const c = u.core;
    if (u.p.faction !== BLUE || c.layer || c.y > 0.6 || !this.alive(u)) return null;
    for (const s of this.map.shafts) if (!this.obj.sealed[s.id] && dist2(c.x, c.z, s.x, s.z) < 5.3) return { k: 'SEAL', target: s.id, dur: u.p.role === 'POINT_FIGHTER' || u.p.role === 'GRENADIER' ? 3.4 : 5.2 };
    return null;
  }

  private interact(u: Unit, i: Input, moved: boolean): void {
    const want = i.b & BTN.USE ? this.useOption(u) : i.b & BTN.SEAL ? this.sealOption(u) : null;
    if (!want || (moved && want.k !== 'ENTER' && want.k !== 'EXIT')) {
      u.act = null;
      return;
    }
    if (!u.act || u.act.k !== want.k || u.act.target !== want.target) u.act = { ...want, t: 0 };
    u.act.t += DT;
    if (u.act.t < u.act.dur) return;
    u.act = null;
    const c = u.core;
    switch (want.k) {
      case 'REVIVE': {
        const o = this.unit(want.target);
        if (!o?.downed) return;
        o.downed = false;
        o.hp = u.p.role === 'MEDIC' ? 70 : 40;
        o.supp = 0;
        u.revives++;
        this.log(1 << u.p.faction, 'REVIVED', u.callsign, o.callsign);
        break;
      }
      case 'ENTER':
      case 'EXIT': {
        const s = this.map.shafts[want.target]!;
        c.layer = want.k === 'ENTER' ? 1 : 0;
        c.x = s.x;
        c.z = s.z;
        c.y = 0;
        c.vx = c.vz = c.vy = 0;
        u.visUntil = 0;
        u.still = 0;
        c.prevB = i.b;
        break;
      }
      case 'SEAL':
        this.obj.sealed[want.target] = true;
        this.emit(3, ['x', 'SEAL', this.map.shafts[want.target]!.x, 0.2, this.map.shafts[want.target]!.z, 0]);
        this.log(3, 'SHAFT_SEALED', want.target + 1, this.sealedCount(), SCENARIO.objectives.shaftsToSeal);
        break;
      case 'SABOTAGE':
        this.damageLauncher(9999);
        break;
      case 'RESUPPLY':
        c.reserve = u.p.magazine * u.p.reserveMags;
        c.abilityN = u.p.abilityCount ?? -1;
        this.tell(u, ['g', 'RESUPPLIED']);
        break;
    }
  }

  // ---- scenario ------------------------------------------------------------------------------------------

  private stepObjectives(dt: number): void {
    if (this.winner !== -1) return;
    this.timeLeft = Math.max(0, this.timeLeft - dt);
    const { junction: j } = this.map;
    let blue = 0;
    let red = 0;
    for (const u of this.units) {
      if (!this.alive(u) || u.core.layer || dist2(u.core.x, u.core.z, j.x, j.z) > j.r * j.r) continue;
      if (u.p.faction === BLUE) blue++;
      else red++;
    }
    this.obj.contested = blue > 0 && red > 0;
    if (this.obj.capture < 100 && blue > 0 && red === 0) {
      this.obj.capture = Math.min(100, this.obj.capture + (100 / SCENARIO.objectives.captureSec) * dt * Math.min(1.5, 0.7 + blue * 0.15));
      if (this.obj.capture >= 100) this.log(3, 'JUNCTION_TAKEN');
    }
    if (this.obj.capture >= 100 && this.obj.launcherHp <= 0 && this.sealedCount() >= SCENARIO.objectives.shaftsToSeal) this.finish(BLUE);
    else if (this.timeLeft <= 0) this.finish(RED);
    else if (this.tickets[BLUE] <= 0 && !this.units.some((u) => u.p.faction === BLUE && this.alive(u))) this.finish(RED);
  }

  private finish(side: Faction): void {
    this.winner = side;
    this.log(3, side === BLUE ? 'BLUE_WINS' : 'RED_WINS');
  }

  /** Red returns through open shafts, blue returns with the assault helicopter. Runs once a second. */
  private reinforce(): void {
    if (this.winner !== -1 || this.tickets[RED] <= 0) return;
    const u = this.units.find((o) => o.p.faction === RED && o.dead && this.now - o.diedAt > 22);
    if (!u) return;
    const open = this.map.shafts.filter((s) => !this.obj.sealed[s.id] && !this.units.some((o) => o.p.faction === BLUE && !o.dead && dist2(o.core.x, o.core.z, s.x, s.z) < 400));
    if (!open.length) return;
    this.tickets[RED]--;
    this.revive(u, this.rng.pick(open), 1);
  }

  revive(u: Unit, at: { x: number; z: number }, layer: 0 | 1): void {
    const c = makeCore(u.p, at.x, 0, at.z);
    c.layer = layer;
    c.prevB = u.core.prevB;
    Object.assign(u.core, c);
    u.dead = u.downed = false;
    u.hp = 100;
    u.supp = 0;
    u.visUntil = 0;
    u.still = 0;
    u.order = u.p.initialOrder as OrderId;
    u.brain = makeBrain({ x: at.x, y: 0, z: at.z, yaw: 0 });
    this.record(u, true);
    this.log(1 << u.p.faction, 'REINFORCED', u.callsign);
  }

  // ---- commands from players -----------------------------------------------------------------------------

  /** Orders bots of one side. unitId 0 addresses the whole squad. */
  command(side: Faction, order: OrderId, x: number, z: number, unitId: number, by: Unit): void {
    let n = 0;
    for (const u of this.units) {
      if (u.p.faction !== side || u.human || u.dead || (unitId && u.id !== unitId)) continue;
      u.order = u.brain.base = order;
      u.orderX = clamp(x, -96, 96);
      u.orderZ = clamp(z, -96, 96);
      u.brain.think = 0;
      u.brain.path = null;
      u.brain.cover = null;
      n++;
    }
    if (n) this.log(1 << side, 'ORDER', by.callsign, order);
  }
}

/** Highest point of the tunnel interior, used by the client for lighting and the camera. */
export const TUNNEL_CEILING = TUNNEL_H;
