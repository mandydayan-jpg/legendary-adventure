import { WEAPONS } from './arsenal.ts';
import type { Input } from './core.ts';
import { BTN, DT, eyeOf, idleInput } from './core.ts';
import type { Fighter, Game, GameEvent } from './game.ts';
import { angDiff, clamp, dist, Rng, yawTo } from './math.ts';
import { sightFactor } from './sky.ts';

type State = 'HOLD' | 'MOVE' | 'SEARCH' | 'FIGHT' | 'HIDE' | 'AVOID';

/** How each weapon is used. Distances in metres, times in seconds. */
const STYLE = {
  AK47: { near: 12, far: 55, burst: [3, 6], pause: [0.35, 0.9], show: [1.4, 3], hide: [0.9, 2.2], push: 0.35, turn: 5.2 },
  CARLO: { near: 0, far: 16, burst: [7, 14], pause: [0.2, 0.5], show: [1.6, 3], hide: [0.5, 1.2], push: 0.85, turn: 6 },
  PISTOL: { near: 5, far: 18, burst: [1, 1], pause: [0.24, 0.5], show: [1.4, 2.6], hide: [0.8, 2], push: 0.3, turn: 6 },
  RPG: { near: 24, far: 110, burst: [1, 1], pause: [1.5, 2.5], show: [2.2, 3.2], hide: [1.5, 3], push: 0.1, turn: 3.4 },
} as const;
type Red = keyof typeof STYLE;

/** Something an opponent has seen or heard. */
interface Lead {
  x: number;
  y: number;
  z: number;
  /** Game time of the information. */
  at: number;
  id: number;
}

/** Mind of one opponent: looks, listens, takes cover, fires in bursts and moves on. Produces the same input a person would. */
export class Brain {
  state: State = 'HOLD';
  readonly f: Fighter;
  /** Keeps its post on a roof or behind a window. */
  readonly fixed: boolean;
  private readonly post: { x: number; z: number; yaw: number };
  private readonly rng: Rng;
  private aware = 0;
  private lead: Lead | null = null;
  private seen = false;
  private seenSince = 0;
  private path: number[] | null = null;
  private pi = 0;
  private stuck = 0;
  private stateT = 0;
  private until = 0;
  private up = true;
  private burst = 0;
  private burstT = 0;
  private error = 0.06;
  private wobble = 0;
  private yaw: number;
  private pitch = 0;
  private trigger = false;
  private seq = 0;
  private spread: [number, number] = [0, 0];

  constructor(f: Fighter, fixed: boolean, seed: number) {
    this.f = f;
    this.fixed = fixed;
    this.post = { x: f.core.x, z: f.core.z, yaw: f.yaw };
    this.yaw = f.yaw;
    this.rng = new Rng(seed);
    this.until = this.rng.range(2, 9);
  }

  private get style(): (typeof STYLE)[Red] {
    return STYLE[this.f.kit.weapon as Red] ?? STYLE.AK47;
  }
  private set(s: State, sec: number): void {
    this.state = s;
    this.stateT = 0;
    this.until = sec;
  }

  /** Gunfire, blasts and steps. `loud` is the distance in metres at which it is just heard. */
  hear(g: Game, x: number, z: number, loud: number): void {
    const c = this.f.core;
    const d = dist(c.x, c.z, x, z);
    if (d > loud || !this.f.alive) return;
    const blur = 1 + d * 0.12;
    if (!this.lead || g.time - this.lead.at > 1.5) this.lead = { x: x + this.rng.gauss() * blur, y: g.v.terrain.at(x, z) + 1.2, z: z + this.rng.gauss() * blur, at: g.time, id: 0 };
    this.aware = Math.max(this.aware, 0.45);
    if ((this.state === 'HOLD' || this.state === 'MOVE') && d < loud * 0.7) this.set(this.fixed ? 'FIGHT' : 'SEARCH', 12);
  }

  think(g: Game): Input {
    const f = this.f;
    const c = f.core;
    const input = idleInput(this.yaw);
    input.seq = ++this.seq;
    if (f.brainless) return input;
    this.stateT += DT;
    if ((g.tick + f.id) % 3 === 0) this.look(g);
    this.danger(g);

    switch (this.state) {
      case 'HOLD':
        if (this.stateT > this.until && !this.fixed) this.wander(g);
        else if (this.stateT > this.until) {
          this.post.yaw += this.rng.range(-0.6, 0.6);
          this.set('HOLD', this.rng.range(3, 8));
        }
        break;
      case 'MOVE':
        if (!this.path || this.stateT > 25) this.set('HOLD', this.rng.range(3, 9));
        break;
      case 'SEARCH':
        if (this.lead && !this.path && this.stateT < this.until) {
          const s = this.rng.range(0.4, 0.85);
          this.go(g, c.x + (this.lead.x - c.x) * s, c.z + (this.lead.z - c.z) * s, true);
          if (!this.path) this.set('HOLD', 4);
        }
        if (this.stateT > this.until || (this.lead && dist(c.x, c.z, this.lead.x, this.lead.z) < 5 && !this.seen)) {
          this.lead = null;
          this.path = null;
          this.set('HOLD', this.rng.range(3, 7));
        }
        break;
      case 'FIGHT':
      case 'HIDE':
        this.fight(g);
        break;
      case 'AVOID':
        if (!this.path || this.stateT > this.until) this.set(this.lead ? 'HIDE' : 'HOLD', 1.5);
        break;
    }
    this.steer(g, input);
    this.aim(g, input);
    return input;
  }

  /** Eyes: distance, light, posture, smoke and the field of view decide how fast someone is noticed. */
  private look(g: Game): void {
    const f = this.f;
    const [ex, ey, ez] = g.eye(f);
    let best: Fighter | null = null;
    let bestD = Infinity;
    const range = 150 * sightFactor(g.hour, g.weather) * (f.stun > 0 ? 0.1 : 1);
    for (const o of g.fighters) {
      if (o.side === f.side || !o.alive) continue;
      const t = o.core;
      const d = dist(ex, ez, t.x, t.z);
      let r = range * (t.crouch ? 0.72 : 1);
      if (g.time - o.shotAt < 1) r = Math.max(r * 1.3, 90);
      if (g.flares.some((q) => dist(q.x, q.z, t.x, t.z) < 90)) r = Math.max(r, 120);
      if (d > r || d > bestD) continue;
      const off = Math.abs(angDiff(yawTo(t.x - ex, t.z - ez), f.yaw));
      if (off > (d < 7 ? 1.9 : 1.15) && !(this.seen && this.lead?.id === o.id)) continue;
      const ty = t.y + eyeOf(t);
      if (!g.coll.clear(ex, ey, ez, t.x, ty, t.z) && !g.coll.clear(ex, ey, ez, t.x, ty - 0.45, t.z)) continue;
      if (g.smokeBlocks(ex, ey, ez, t.x, ty, t.z)) continue;
      const speed = Math.sqrt(t.vx * t.vx + t.vz * t.vz);
      this.aware += (0.35 + 2.4 * (1 - d / r)) * (0.6 + speed * 0.14) * (off < 0.5 ? 1.25 : 0.7) * DT * 3;
      best = o;
      bestD = d;
    }
    if (best && this.aware >= 1) {
      if (!this.seen) this.seenSince = g.time;
      this.seen = true;
      this.lead = { x: best.core.x, y: best.core.y + eyeOf(best.core) - 0.28, z: best.core.z, at: g.time, id: best.id };
      if (this.state !== 'FIGHT' && this.state !== 'HIDE' && this.state !== 'AVOID') {
        this.path = null;
        this.error = 0.075;
        this.up = true;
        this.set('FIGHT', this.rng.range(this.style.show[0], this.style.show[1]));
        this.burstT = this.rng.range(0.35, 0.8);
      }
    } else {
      if (this.seen) this.seen = false;
      if (!best) this.aware = Math.max(0, this.aware - 0.22 * DT * 3);
    }
    this.aware = clamp(this.aware, 0, 1.6);
  }

  /** Grenades nearby and fire on the own position. */
  private danger(g: Game): void {
    const c = this.f.core;
    if (this.f.stun > 0.4 || this.state === 'AVOID') return;
    for (const p of g.flyers) {
      if (p.kind !== 'FRAG' || p.side === this.f.side || p.t > 2.6) continue;
      const d = Math.hypot(p.x - c.x, p.z - c.z);
      if (d > 7.5 || Math.abs(p.y - c.y) > 2.5) continue;
      if (this.fixed) return;
      const a = Math.atan2(c.x - p.x, c.z - p.z) + this.rng.range(-0.5, 0.5);
      this.go(g, c.x + Math.sin(a) * 9, c.z + Math.cos(a) * 9, false);
      this.set('AVOID', 2.6);
      return;
    }
  }

  private wander(g: Game): void {
    const c = this.f.core;
    for (let i = 0; i < 6; i++) {
      const a = this.rng.range(0, 6.28);
      const r = this.rng.range(6, 22);
      const x = this.post.x + Math.sin(a) * r;
      const z = this.post.z + Math.cos(a) * r;
      if (!g.v.nav.isFree(x, z) || dist(x, z, c.x, c.z) < 4) continue;
      this.go(g, x, z, true);
      if (this.path) {
        this.set('MOVE', 0);
        return;
      }
    }
    this.set('HOLD', 5);
  }

  private fight(g: Game): void {
    const f = this.f;
    const c = f.core;
    const s = this.style;
    if (!this.lead) {
      this.set('HOLD', 4);
      return;
    }
    const old = g.time - this.lead.at;
    const d = dist(c.x, c.z, this.lead.x, this.lead.z);
    const pressed = f.supp > 58 || f.hp < 42 || c.reloadT > 0;
    if (this.state === 'FIGHT') {
      // Out in the open too long or under fire: down behind something.
      if (this.stateT > this.until || (pressed && this.stateT > 0.5)) {
        this.up = false;
        if (!this.fixed && !this.path && (pressed || this.rng.chance(0.5))) this.cover(g, d);
        this.set('HIDE', this.rng.range(s.hide[0], s.hide[1]) * (pressed ? 1.5 : 1));
      }
      if (!this.seen && old > 2.2 && !this.path && !this.fixed) {
        if (d > s.near + 2 && this.rng.chance(s.push * 0.08)) this.go(g, this.lead.x + this.rng.range(-3, 3), this.lead.z + this.rng.range(-3, 3), true);
      }
      if (this.seen && !this.fixed && !this.path && d > s.far && this.rng.chance(0.03)) this.approach(g, d);
      if (this.seen && this.path && d < s.far * 0.8) this.path = null;
    } else if (this.stateT > this.until && c.reloadT <= 0) {
      this.up = true;
      this.set('FIGHT', this.rng.range(s.show[0], s.show[1]));
      this.burstT = this.rng.range(0.15, 0.4);
    }
    if (old > (this.fixed ? 14 : 9)) {
      this.set(this.fixed ? 'HOLD' : 'SEARCH', 14);
      this.path = null;
    }
  }

  /** Shorter way to the enemy that ends at the range the weapon is made for. */
  private approach(g: Game, d: number): void {
    const c = this.f.core;
    const k = clamp(1 - (this.style.far * 0.7) / d, 0.15, 0.9);
    this.go(g, c.x + (this.lead!.x - c.x) * k + this.rng.range(-6, 6), c.z + (this.lead!.z - c.z) * k + this.rng.range(-6, 6), true);
  }

  /** Nearest free spot with something solid towards the enemy. */
  private cover(g: Game, d: number): void {
    const c = this.f.core;
    const l = this.lead!;
    let best = Infinity;
    let bx = 0;
    let bz = 0;
    for (let i = 0; i < 26; i++) {
      const a = this.rng.range(0, 6.28);
      const r = this.rng.range(1.5, 13);
      const n = g.v.nav.idx(c.x + Math.sin(a) * r, c.z + Math.cos(a) * r);
      if (g.v.nav.blocked[n] || !g.v.nav.cover[n] || g.v.nav.comp[n] !== g.v.nav.mainComp) continue;
      const x = g.v.nav.px(n);
      const z = g.v.nav.pz(n);
      const y = g.v.terrain.at(x, z);
      const low = g.coll.clear(x, y + 0.7, z, l.x, l.y, l.z);
      if (low) continue;
      const high = g.coll.clear(x, y + 1.6, z, l.x, l.y, l.z);
      const dd = dist(x, z, l.x, l.z);
      const cost = r + (high ? 0 : 3) + Math.abs(dd - clamp(d, this.style.near, this.style.far)) * 0.5;
      if (cost < best) {
        best = cost;
        bx = x;
        bz = z;
      }
    }
    if (best < Infinity) this.go(g, bx, bz, false);
  }

  private go(g: Game, x: number, z: number, hug: boolean): void {
    const c = this.f.core;
    // The grid only covers the village and its rim.
    const lim = g.v.nav.half - 2;
    this.path = Math.abs(c.x) < lim && Math.abs(c.z) < lim && Math.abs(x) < lim && Math.abs(z) < lim ? g.v.nav.findPath(c.x, c.z, x, z, hug) : [x, z];
    this.pi = 0;
    this.stuck = 0;
  }

  private steer(g: Game, i: Input): void {
    const c = this.f.core;
    const hidden = (this.state === 'HIDE' && !this.path) || (this.state === 'FIGHT' && !this.up);
    if (hidden || (this.f.supp > 80 && !this.path)) i.b |= BTN.CROUCH;
    if (!this.path) return;
    let tx = this.path[this.pi]!;
    let tz = this.path[this.pi + 1]!;
    while (dist(c.x, c.z, tx, tz) < 0.45) {
      this.pi += 2;
      if (this.pi >= this.path.length) {
        this.path = null;
        return;
      }
      tx = this.path[this.pi]!;
      tz = this.path[this.pi + 1]!;
    }
    const want = yawTo(tx - c.x, tz - c.z);
    const rel = angDiff(want, this.yaw);
    const slow = this.state === 'MOVE' ? 0.42 : this.state === 'SEARCH' ? 0.62 : 1;
    i.mx = -Math.sin(rel) * slow;
    i.mz = Math.cos(rel) * slow;
    if (slow === 1 && Math.abs(rel) < 0.5 && !this.seen) i.b |= BTN.SPRINT;
    // A closed door on the way is opened, without care by someone in a hurry.
    const door = g.doorAhead(c.x, c.y, c.z, -Math.sin(want), -Math.cos(want));
    if (door) g.swing(door, this.f, this.state === 'SEARCH');
    // Without progress for a while: another way.
    this.stuck = Math.hypot(c.vx, c.vz) < 0.3 ? this.stuck + DT : 0;
    if (this.stuck > 1.2) {
      this.path = null;
      this.stuck = 0;
    }
  }

  private aim(g: Game, i: Input): void {
    const f = this.f;
    const c = f.core;
    const w = WEAPONS[f.kit.weapon];
    const s = this.style;
    let yaw = this.post.yaw;
    let pitch = 0;
    const engaged = this.lead && (this.state === 'FIGHT' || this.state === 'HIDE' || this.state === 'AVOID' || this.state === 'SEARCH');
    if (engaged) {
      const l = this.lead!;
      const dy = l.y - g.eye(f)[1];
      const d = Math.max(0.5, dist(c.x, c.z, l.x, l.z));
      yaw = yawTo(l.x - c.x, l.z - c.z);
      pitch = Math.atan2(dy, d);
      if (f.kit.weapon === 'RPG') pitch = Math.atan2(dy - 1, d) + d * 0.00035;
    }
    if (this.path && !(engaged && this.seen)) {
      yaw = yawTo(this.path[this.pi]! - c.x, this.path[this.pi + 1]! - c.z);
      pitch = 0;
    }
    // Aim settles on the target, faster when calm. Stun and near misses shake it off.
    const rest = (this.seen ? 0.0075 : 0.03) + f.supp * 0.00035 + (f.stun > 0 ? 0.35 : 0) + Math.hypot(c.vx, c.vz) * 0.006;
    this.error += (rest - this.error) * (1 - Math.exp(-DT * (this.error > rest ? 1.55 : 9)));
    this.wobble += DT;
    if (this.wobble > 0.32) {
      this.wobble = 0;
      this.spread = [this.rng.gauss(), this.rng.gauss() * 0.6];
    }
    yaw += this.spread[0] * this.error;
    pitch += this.spread[1] * this.error;
    const turn = s.turn * DT * (f.stun > 0 ? 0.3 : 1);
    this.yaw += clamp(angDiff(yaw, this.yaw) * 0.28, -turn, turn);
    this.pitch += clamp((pitch - this.pitch) * 0.28, -turn, turn);
    // Pulls down against the climbing muzzle, but not perfectly.
    i.yaw = this.yaw - c.ky * 0.7;
    i.pitch = clamp(this.pitch - c.kp * 0.72, -1.4, 1.4);

    // Trigger.
    const l = this.lead;
    const exposed = this.state === 'FIGHT' && this.up && l !== null;
    if (exposed && c.reloadT <= 0) i.b |= BTN.ADS;
    this.burstT -= DT;
    const recent = l !== null && g.time - l.at < (w.id === 'AK47' ? 1.4 : 0.25);
    const on = Math.abs(angDiff(yaw, this.yaw)) < 0.09 && Math.abs(pitch - this.pitch) < 0.09;
    let fire = false;
    if (exposed && recent && on && g.time - this.seenSince > 0.3 && this.burstT <= 0 && f.stun <= 0) {
      if (this.burst <= 0) this.burst = this.rng.int(s.burst[0], s.burst[1]);
      const d = dist(c.x, c.z, l.x, l.z);
      if (w.id !== 'RPG' || d > 9) fire = !this.friendAhead(g, d);
    }
    // Single shots need the finger to come off the trigger.
    if (fire && !w.auto) fire = !this.trigger;
    if (this.trigger && !w.auto) this.trigger = false;
    else this.trigger = fire;
    if (fire) i.b |= BTN.FIRE;
    if (g.time - f.shotAt < DT * 1.5 && this.burst > 0 && --this.burst <= 0) this.burstT = this.rng.range(s.pause[0], s.pause[1]) * (w.auto || w.id === 'RPG' ? 1 : 0.7);
    if (c.ammo < w.rounds * 0.35 && this.state === 'HIDE' && c.reloadT <= 0 && c.reserve > 0) i.b |= BTN.RELOAD;
    if (c.ammo === 0 && c.reserve === 0) c.reserve = w.rounds;
  }

  private friendAhead(g: Game, d: number): boolean {
    const f = this.f;
    for (const o of g.fighters) {
      if (o === f || o.side !== f.side || !o.alive) continue;
      const dx = o.core.x - f.core.x;
      const dz = o.core.z - f.core.z;
      const along = -Math.sin(this.yaw) * dx - Math.cos(this.yaw) * dz;
      if (along > 0.5 && along < d && Math.abs(Math.cos(this.yaw) * dx - Math.sin(this.yaw) * dz) < 0.6) return true;
    }
    return false;
  }
}

/** Events that name the fighter who made the noise. */
const OWN = new Set<GameEvent['t']>(['shot', 'launch', 'step', 'climb', 'land']);
/** Distance in metres at which a sound can just be heard, 0 = never. People who crouch hardly make any. */
export function loudness(e: GameEvent): number {
  switch (e.t) {
    case 'shot': return 110;
    case 'boom': return 160;
    case 'launch': return 90;
    case 'glass': return 40;
    case 'step': return e.sprint ? 12 : e.crouch ? 0 : 6;
    case 'climb': return e.quiet ? 3 : 14;
    case 'land': return e.quiet ? 3 : e.hard ? 20 : 10;
    case 'door': return e.quiet ? 3 : e.act === 'SHUT' ? 18 : 12;
    default: return 0;
  }
}

/** Keeps a number of opponents in the village, brings them their noises and replaces the fallen. */
export class Opponents {
  readonly brains = new Map<number, Brain>();
  wanted: number;
  private readonly g: Game;
  private readonly rng: Rng;
  private serial = 0;
  private wait = 0;
  constructor(g: Game, wanted: number, seed = 7) {
    this.g = g;
    this.wanted = wanted;
    this.rng = new Rng(seed);
  }

  /** Where someone can appear: not in view of the player and not close to them. */
  private spot(): { x: number; y: number; z: number; yaw: number; fixed: boolean; far: boolean } | null {
    const { v } = this.g;
    const blue = this.g.fighters.filter((f) => f.side === 'BLUE' && f.alive);
    for (let i = 0; i < 24; i++) {
      const k = this.rng.next();
      const list = k < 0.2 && v.perches.length ? v.perches : k < 0.4 && v.windows.length ? v.windows : v.ambushes;
      const p = this.rng.pick(list);
      const y = list === v.perches ? p.y : v.terrain.at(p.x, p.z);
      if (this.g.fighters.some((f) => f.alive && dist(f.core.x, f.core.z, p.x, p.z) < (f.side === 'RED' ? 5 : 45))) continue;
      if (blue.some((f) => dist(f.core.x, f.core.z, p.x, p.z) < 130 && this.g.coll.clear(f.core.x, f.core.y + 1.6, f.core.z, p.x, y + 1.5, p.z))) continue;
      return { x: p.x, y, z: p.z, yaw: p.yaw, fixed: list !== v.ambushes, far: list === v.perches };
    }
    return null;
  }

  update(): void {
    const { g } = this;
    for (const e of g.events) {
      const loud = loudness(e);
      if (!loud) continue;
      const p = e as { id?: number; x: number; z: number };
      const by = e.t === 'door' ? g.fighter(e.by) : OWN.has(e.t) ? g.fighter(p.id!) : undefined;
      if (by && by.side === 'RED') continue;
      for (const b of this.brains.values()) b.hear(g, p.x, p.z, loud);
    }
    for (const f of [...g.fighters]) {
      if (f.side !== 'RED' || f.role) continue;
      if (!f.alive && f.since > 22) {
        g.remove(f);
        this.brains.delete(f.id);
      }
    }
    const standing = g.fighters.filter((f) => f.side === 'RED' && f.alive && this.brains.has(f.id));
    if (standing.length > this.wanted) {
      const f = standing[standing.length - 1]!;
      g.remove(f);
      this.brains.delete(f.id);
    }
    this.wait -= DT;
    if (standing.length >= this.wanted || this.wait > 0) return;
    const p = this.spot();
    if (!p) return;
    const n = this.serial++;
    // Long views get rifles and rockets, corners everything.
    const weapon = p.far ? (n % 3 === 1 ? 'RPG' : 'AK47') : p.fixed ? 'AK47' : (['AK47', 'CARLO', 'AK47', 'PISTOL', 'AK47', 'CARLO', 'RPG'] as const)[n % 7]!;
    const f = g.addRed(weapon, `אויב ${n + 1}`, p.x, p.z, p.yaw, p.y);
    this.brains.set(f.id, new Brain(f, p.fixed, 1000 + n * 77));
    if (standing.length + 1 >= this.wanted) this.wait = 9;
  }

  input(f: Fighter): Input {
    const b = this.brains.get(f.id);
    return b ? b.think(this.g) : idleInput(f.yaw);
  }
}
