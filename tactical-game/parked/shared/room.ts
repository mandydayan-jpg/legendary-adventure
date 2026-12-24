import type { Input } from './core.ts';
import { idleInput, TICK_RATE } from './core.ts';
import { generateMap } from './map.ts';
import type { Difficulty, ErrorCode, Phase, RoomInfo, ScoreRow, ServerMessage } from './protocol.ts';
import { cleanName, DIFFICULTY_SKILL, isInt, isNum, mapSum, RateLimiter, readInput, SNAP_EVERY, writeSnapshot } from './protocol.ts';
import type { Faction } from './units.ts';
import { RED } from './units.ts';
import type { Ev, Unit } from './world.ts';
import { ORDERS, SLOTS, SQUAD_ORDERS, World } from './world.ts';

/** One connection as the room sees it. The local mode and the WebSocket server both implement it. */
export interface Link {
  send(msg: ServerMessage): void;
  /** Bytes waiting to leave. Slow receivers skip snapshots instead of piling up a backlog. */
  backlog(): number;
  close(reason: ErrorCode): void;
}

export interface Player {
  id: string;
  token: string;
  name: string;
  unit: number;
  link: Link | null;
  /** Room time when the connection was lost. */
  lostAt: number;
  queue: Input[];
  /** Newest sequence number accepted and newest one processed. */
  seen: number;
  ack: number;
  /** Inputs this player may still consume. Refills in real time, which stops speed hacks. */
  budget: number;
  events: Ev[];
  deadAt: number;
  actions: RateLimiter;
}

export interface RoomOptions {
  code: string;
  seed: number;
  difficulty: Difficulty;
  /** Random id source: crypto on the server. */
  newToken: () => string;
  newSeed: () => number;
}

export const RECONNECT_SECONDS = 120;
/** A bot takes over this long after the connection drops. */
export const BOT_TAKEOVER_SECONDS = 1.5;
const MAX_QUEUE = 12;
const MAX_BACKLOG = 65536;
const MAX_EVENTS = 400;
const AUTO_SWITCH_SECONDS = 5;

export class Room {
  readonly code: string;
  readonly players: Player[] = [];
  phase: Phase = 'LOBBY';
  difficulty: Difficulty;
  seed: number;
  world: World | null = null;
  /** Room clock in seconds, runs in every phase. */
  now = 0;
  private ticks = 0;
  private sum = 0;
  private host = '';
  private nextId = 1;
  private endAt = 0;
  private readonly opts: RoomOptions;

  constructor(opts: RoomOptions) {
    this.opts = opts;
    this.code = opts.code;
    this.seed = opts.seed;
    this.difficulty = opts.difficulty;
  }

  // ---- membership ----------------------------------------------------------------------------------------

  get online(): number {
    return this.players.reduce((n, p) => n + (p.link ? 1 : 0), 0);
  }
  info(): RoomInfo {
    return {
      code: this.code, phase: this.phase, host: this.host, difficulty: this.difficulty,
      players: this.players.map((p) => ({ id: p.id, name: p.name, unit: p.unit, online: p.link !== null })),
    };
  }
  private announce(): void {
    const msg: ServerMessage = ['room', this.info()];
    for (const p of this.players) p.link?.send(msg);
  }

  join(name: unknown, link: Link): Player | null {
    if (this.players.length >= SLOTS.length) return null;
    const p: Player = {
      id: `p${this.nextId++}`, token: this.opts.newToken(), name: cleanName(name), unit: 0, link, lostAt: 0, queue: [], seen: 0, ack: 0, budget: 0, events: [], deadAt: 0,
      actions: new RateLimiter(6, 10, this.now),
    };
    this.players.push(p);
    this.host ||= p.id;
    link.send(['hi', p.id, p.token, this.code]);
    this.announce();
    if (this.phase !== 'LOBBY') this.enter(p);
    return p;
  }

  /** Rebinds a dropped player. The unit is still reserved and the token is the only key to it. */
  resume(token: unknown, link: Link): Player | null {
    const p = typeof token === 'string' ? this.players.find((q) => q.token === token) : undefined;
    if (!p) return null;
    p.link?.close('IDLE');
    p.link = link;
    p.queue = [];
    p.events = [];
    p.seen = p.ack = 0;
    link.send(['hi', p.id, p.token, this.code]);
    this.announce();
    if (this.phase !== 'LOBBY') this.enter(p);
    return p;
  }

  /** The connection is gone but the seat stays reserved. */
  drop(p: Player, link: Link): void {
    if (p.link !== link) return;
    p.link = null;
    p.lostAt = this.now;
    p.queue = [];
    this.passHost();
    this.announce();
  }

  leave(p: Player): void {
    const i = this.players.indexOf(p);
    if (i < 0) return;
    this.players.splice(i, 1);
    this.release(p);
    p.link = null;
    this.passHost();
    this.announce();
  }

  private passHost(): void {
    if (this.players.some((p) => p.id === this.host && p.link)) return;
    this.host = this.players.find((p) => p.link)?.id ?? this.players[0]?.id ?? '';
  }
  private release(p: Player): void {
    const u = this.world?.unit(p.unit);
    if (u?.human === p.id) {
      u.human = null;
      u.input = idleInput(u.input.yaw);
    }
  }
  private holder(unit: number): Player | undefined {
    return this.players.find((p) => p.unit === unit);
  }

  // ---- match flow ----------------------------------------------------------------------------------------

  start(): void {
    const map = generateMap(this.seed);
    this.sum = mapSum(map.coll.data);
    this.world = new World(map, this.seed);
    this.world.skill = [1, 1];
    this.phase = 'PLAY';
    this.endAt = 0;
    this.applySkill();
    this.announce();
    for (const p of this.players) this.enter(p);
  }
  /** Difficulty applies to the bots facing people. When people play red, blue bots get it. */
  private applySkill(): void {
    const w = this.world;
    if (!w) return;
    const k = DIFFICULTY_SKILL[this.difficulty]!;
    const sides = new Set(this.players.map((p) => SLOTS[p.unit - 1]?.p.faction));
    w.skill = sides.has(RED) && !sides.has(0) ? [k, 1] : [1, k];
  }

  /** Puts a player into the running match. */
  private enter(p: Player): void {
    const w = this.world;
    if (!w) return;
    if (!p.unit || (this.holder(p.unit) !== p && this.holder(p.unit))) p.unit = this.freeUnit(p) ?? 0;
    const u = w.unit(p.unit);
    if (u && !u.dead) this.take(p, u);
    p.queue = [];
    p.seen = p.ack = 0;
    p.budget = 3;
    p.events = [];
    p.link?.send(['start', { seed: this.seed, sum: this.sum, tick: w.tick, unit: p.unit }]);
    if (this.phase === 'END') p.link?.send(['end', w.winner as Faction, this.scores()]);
    this.applySkill();
    this.announce();
  }
  private take(p: Player, u: Unit): void {
    const old = this.world?.unit(p.unit);
    if (old && old !== u && old.human === p.id) this.release(p);
    p.unit = u.id;
    p.deadAt = 0;
    u.human = p.id;
    u.order = 'MANUAL';
    u.act = null;
  }
  /** Closest living unit without a player, on the side the player already belongs to. */
  private freeUnit(p: Player): number | null {
    const old = SLOTS[p.unit - 1];
    const side = old?.p.faction ?? 0;
    const from = this.world?.unit(p.unit);
    let best: number | null = null;
    let bd = Infinity;
    for (const s of SLOTS) {
      if (s.p.faction !== side || (this.holder(s.unit) && this.holder(s.unit) !== p)) continue;
      const u = this.world?.unit(s.unit);
      if (u && !this.world!.alive(u)) continue;
      const d = from && u ? (from.core.x - u.core.x) ** 2 + (from.core.z - u.core.z) ** 2 : s.unit;
      if (d < bd) {
        bd = d;
        best = s.unit;
      }
    }
    return best;
  }
  private scores(): ScoreRow[] {
    return this.world!.units.map((u) => ({ unit: u.id, name: this.holder(u.id)?.name ?? null, kills: u.kills, revives: u.revives }));
  }

  // ---- messages ------------------------------------------------------------------------------------------

  /** Handles one message that already passed the size and rate limits. Returns false when it is malformed. */
  receive(p: Player, msg: unknown): boolean {
    if (!Array.isArray(msg) || typeof msg[0] !== 'string') return false;
    const [kind, a, b, c, d] = msg as unknown[];
    if (kind === 'i') return this.inputs(p, msg);
    if (kind === 'p') {
      if (!isNum(a)) return false;
      p.link?.send(['p', a]);
      return true;
    }
    if (!p.actions.take(this.now)) return true;
    const w = this.world;
    const u = w?.unit(p.unit);
    switch (kind) {
      case 'slot':
        if (!isInt(a, 0, SLOTS.length)) return false;
        if (this.phase !== 'LOBBY') return true;
        if (a && this.holder(a) && this.holder(a) !== p) p.link?.send(['err', 'SLOT_TAKEN']);
        else p.unit = a;
        this.announce();
        return true;
      case 'diff':
        if (!isInt(a, 0, 2)) return false;
        if (p.id !== this.host) p.link?.send(['err', 'NOT_HOST']);
        else if (this.phase === 'LOBBY') {
          this.difficulty = a as Difficulty;
          this.announce();
        }
        return true;
      case 'start':
        if (p.id !== this.host) p.link?.send(['err', 'NOT_HOST']);
        else if (this.phase === 'LOBBY') this.start();
        return true;
      case 'again':
        if (p.id !== this.host) p.link?.send(['err', 'NOT_HOST']);
        else if (this.phase === 'END') {
          this.phase = 'LOBBY';
          this.world = null;
          this.seed = this.opts.newSeed();
          this.announce();
        }
        return true;
      case 'air':
        if (!isInt(a, 0, 15) || !isNum(b) || !isNum(c)) return false;
        if (w && u && this.phase === 'PLAY' && u.human === p.id) {
          const no = w.air.call(u, a, b, c);
          if (no) w.tell(u, ['g', no]);
        }
        return true;
      case 'cmd':
        if (!isInt(a, 0, ORDERS.length - 1) || !isNum(b) || !isNum(c) || !isInt(d, 0, SLOTS.length)) return false;
        if (!SQUAD_ORDERS.includes(ORDERS[a]!)) return false;
        if (w && u && this.phase === 'PLAY' && w.alive(u)) {
          if (w.leader(u.p.faction) !== u) w.tell(u, ['g', 'NOT_LEADER']);
          else w.command(u.p.faction, ORDERS[a]!, b, c, d, u);
        }
        return true;
      case 'sw':
        if (!isInt(a, 1, SLOTS.length)) return false;
        if (w && this.phase === 'PLAY') this.switchTo(p, a);
        return true;
      case 'say':
        if (!isInt(a, 0, 7)) return false;
        if (w && u && this.phase === 'PLAY') w.log(1 << u.p.faction, 'SAY', u.callsign, a);
        return true;
      default:
        return false;
    }
  }

  private inputs(p: Player, msg: readonly unknown[]): boolean {
    if (msg.length < 2 || msg.length > 9) return false;
    for (let k = 1; k < msg.length; k++) {
      const i = readInput(msg[k]);
      if (!i) return false;
      // Old numbers are repeats, far future ones are nonsense.
      if (i.seq <= p.seen) continue;
      if (i.seq > p.seen + 600 && p.seen) return false;
      p.seen = i.seq;
      p.queue.push(i);
    }
    if (p.queue.length > MAX_QUEUE) p.queue.splice(0, p.queue.length - MAX_QUEUE);
    return true;
  }

  private switchTo(p: Player, id: number): void {
    const w = this.world!;
    const u = w.unit(id);
    const mine = w.unit(p.unit);
    if (!u || !mine || u === mine) return;
    if (u.p.faction !== mine.p.faction || !w.alive(u) || (this.holder(id) && this.holder(id) !== p)) {
      p.events.push(['g', 'CANNOT_SWITCH']);
      return;
    }
    this.take(p, u);
    p.queue = [];
    this.announce();
  }

  // ---- clock ---------------------------------------------------------------------------------------------

  tick(): void {
    this.now = ++this.ticks / TICK_RATE;
    if (this.ticks % TICK_RATE === 0) this.housekeeping();
    const w = this.world;
    if (!w || this.phase === 'LOBBY') return;
    // The scene keeps moving for a moment after the decision.
    if (this.phase === 'END' && this.now - this.endAt > 6) return;

    for (const p of this.players) {
      p.budget = Math.min(6, p.budget + 1);
      if (!p.link && p.unit && this.now - p.lostAt > BOT_TAKEOVER_SECONDS && w.unit(p.unit)?.human === p.id) this.release(p);
    }
    w.step((u) => this.nextInputs(u));
    for (const p of this.players) {
      const u = w.unit(p.unit);
      if (u?.dead && p.queue.length) {
        p.ack = p.queue[p.queue.length - 1]!.seq;
        p.queue = [];
      }
    }
    this.route(w);
    if (w.tick % SNAP_EVERY === 0) this.broadcast(w);
    if (w.winner !== -1 && this.phase === 'PLAY') {
      this.phase = 'END';
      this.endAt = this.now;
      const rows = this.scores();
      for (const p of this.players) p.link?.send(['end', w.winner, rows]);
      this.announce();
    }
  }

  /** One input per tick keeps the server in step with the client. A longer queue is worked off faster. */
  private nextInputs(u: Unit): readonly Input[] {
    const p = this.players.find((q) => q.id === u.human);
    if (!p) return [];
    const n = Math.min(p.queue.length > 3 ? 2 : 1, p.queue.length, p.budget);
    if (!n) return [];
    p.budget -= n;
    const out = p.queue.splice(0, n);
    p.ack = out[n - 1]!.seq;
    return out;
  }

  /** Sorts world events to the players allowed to know about them. */
  private route(w: World): void {
    for (const q of w.events) {
      for (const p of this.players) {
        if (!p.link) continue;
        const u = w.unit(p.unit);
        if (!u) continue;
        if (q.unit) {
          if (q.unit === u.id) p.events.push(q.e);
          continue;
        }
        const side = u.p.faction;
        if (!(q.aud & (1 << side))) continue;
        const hidden = q.src !== null && q.src.p.faction !== side && !w.seen(q.src);
        const e = hidden ? q.hid : q.e;
        if (e) p.events.push(e);
      }
    }
    w.events.length = 0;
  }

  private broadcast(w: World): void {
    for (const p of this.players) {
      if (!p.link) continue;
      const u = w.unit(p.unit);
      if (!u) continue;
      if (p.link.backlog() > MAX_BACKLOG) {
        if (p.events.length > MAX_EVENTS) p.events.splice(0, p.events.length - MAX_EVENTS);
        continue;
      }
      const ev = p.events;
      p.events = [];
      p.link.send(['s', writeSnapshot(w, u, p.ack, ev)]);
    }
  }

  /** Once a second: expired seats and players whose unit is out of action. */
  private housekeeping(): void {
    for (const p of [...this.players]) if (!p.link && this.now - p.lostAt > RECONNECT_SECONDS) this.leave(p);
    const w = this.world;
    if (!w || this.phase !== 'PLAY') return;
    for (const p of this.players) {
      if (!p.link) continue;
      const u = w.unit(p.unit);
      if (!u) continue;
      if (!u.dead) {
        if (u.human !== p.id) this.take(p, u);
        continue;
      }
      p.deadAt ||= this.now;
      if (this.now - p.deadAt < AUTO_SWITCH_SECONDS) continue;
      const next = this.freeUnit(p);
      if (next && next !== p.unit) this.switchTo(p, next);
    }
  }
}
