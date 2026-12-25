import * as THREE from 'three';
import { WEAPONS } from '../shared/arsenal.ts';
import { DT } from '../shared/core.ts';
import type { Drive } from '../shared/drive.ts';
import { poseAt, speedOf } from '../shared/drive.ts';
import { place } from '../shared/fleet.ts';
import type { Fighter, Game, GameEvent } from '../shared/game.ts';
import { clamp, lerp } from '../shared/math.ts';
import { doorAt } from '../shared/ride.ts';
import type { Weather } from '../shared/sky.ts';
import { STAGE } from '../shared/vehicles.ts';
import type { Beat, Cue } from './hear.ts';
import { behind, cuesOf, delayOf, dull, engineDb, FAINT, falloff, handsBetween, onBeat, RELOAD, rolling, sliding, takes } from './hear.ts';
import type { Bank } from './mixer.ts';
import { Desk, gainOf, Hum, Motor, placer, put, Space } from './mixer.ts';
import type { Seat } from './seat.ts';

/** One sound that is being played. */
interface Voice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  /** Last nodes on its way: cut off when it is over. */
  ends: AudioNode[];
  /** Loudness at the ear and gain at the start, when it began and when it will be over. */
  db: number;
  full: number;
  from: number;
  to: number;
  key: string;
  /** How many of the same kind have begun since. */
  after: number;
}
/** Hands that reload: time that it takes, how much of it is over, and what is heard. */
interface Reloading {
  total: number;
  was: number;
  empty: boolean;
  list: (typeof RELOAD)['M4'];
}
interface Running {
  motor: Motor;
  /** Seconds since the engine has caught. */
  t: number;
}
/** What hides a lasting sound, measured a few times per second. */
interface Hidden {
  v: number;
  at: number;
}

export interface Around {
  bank: Bank;
  game: Game;
  me: Fighter;
  seat: Seat;
  camera: THREE.Camera;
  /** 0 = weak phone, 2 = desktop. */
  tier: number;
}

/** Everything the player hears. The browser allows sound only after a click, so nothing is set up before start(). */
export class Sound {
  private readonly p: Around;
  private desk: Desk | null = null;
  private space: Space | null = null;
  private readonly voices: Voice[] = [];
  private readonly hums = new Map<string, Hum>();
  private readonly wanted = new Set<string>();
  private readonly motors = new Map<number, Running>();
  private readonly hides = new Map<string, Hidden>();
  private readonly reloads = new Map<number, Reloading>();
  private readonly beats = new Map<number, Beat>();
  /** How long ago the step that is being heard was due, seconds. */
  late = 0;
  private readonly ear = new THREE.Vector3();
  private level = 0.8;
  private paused = true;
  private failed = '';
  private deaf = 0;
  /** 1 = the player sits in a vehicle with closed doors. */
  private shut = 0;
  private foot = 1;
  /** Heights of the ground under the wheels, handbrake and time of the last blow, one step ago. */
  private readonly floors = [0, 0, 0, 0];
  private hand = 0;
  private blow = 0;

  constructor(p: Around) {
    this.p = p;
  }

  /** Call it from a click or a key: browsers stay silent until then. Later calls wake it up again. */
  start(): void {
    if (this.desk) {
      void this.desk.ctx.resume().catch(() => undefined);
      return;
    }
    if (typeof AudioContext === 'undefined' || this.p.bank.all.size === 0) return;
    try {
      const ctx = new AudioContext({ latencyHint: 'interactive' });
      const desk = new Desk(ctx);
      this.space = new Space(desk, this.p.tier > 0);
      this.desk = desk;
      desk.volume(this.level);
      desk.pause(this.paused);
      // The tables for hearing directions are loaded with the first of these.
      if (this.p.tier > 0) placer(ctx, true).connect(desk.world);
      void ctx.resume().catch(() => undefined);
      document.addEventListener('visibilitychange', () => void (document.hidden ? ctx.suspend() : ctx.resume()).catch(() => undefined));
    } catch (err) {
      this.failed = String(err);
    }
  }
  volume(v: number): void {
    this.level = v;
    this.desk?.volume(v);
  }
  pause(on: boolean): void {
    this.paused = on;
    this.desk?.pause(on);
  }
  /** One sound for the slider in the menu. */
  sample(): void {
    this.start();
    if (!this.desk) return;
    this.desk.pause(false);
    this.voice('m4', -20, 21000, null, 0, 0.6, this.desk.own, 0, 0, 1, 'sample');
    setTimeout(() => this.desk!.pause(this.paused), 900);
  }
  /** For the status window. */
  get state(): string {
    const { bank, tier } = this.p;
    if (this.failed || bank.problem) return this.failed || bank.problem;
    if (!this.desk) return 'מתחיל עם הכניסה לשטח';
    const { state } = this.desk.ctx;
    if (state !== 'running') return state === 'suspended' ? 'מושהה' : state;
    return `פעיל, ${this.voices.length + this.hums.size} קולות, ${this.motors.size} מנועים, כיווניות ${tier > 0 ? 'HRTF' : 'סטריאו'}`;
  }
  private get live(): Desk | null {
    return this.desk?.ctx.state === 'running' ? this.desk : null;
  }

  // ---------------------------------------------------------------- what happens
  on(q: GameEvent): void {
    const desk = this.live;
    if (!desk) return;
    const { game, me } = this.p;
    if (q.t === 'reload') {
      this.reload(q.id, q.done);
      return;
    }
    const car = me.ride?.vehicle;
    // The own door is right beside the ear, the engine works behind the wall of the cabin.
    const mine = q.t === 'ride' && q.id === me.id ? 'door' : (q.t === 'ignition' || q.t === 'crash') && q.vehicle === car ? 'engine' : null;
    const wait = q.t === 'shot' ? this.beat(q.id, 60 / WEAPONS[q.weapon].rpm, desk.ctx.currentTime) : 0;
    for (const c of cuesOf(q, me.id, (x, z, y) => game.ground(x, z, y))) {
      // One foot after the other.
      if (q.t === 'step' && q.id === me.id && c.name !== 'kit') c.pan = 0.14 * (this.foot = -this.foot);
      c.wait += wait;
      this.play(c, mine);
    }
  }
  /** Seconds that a shot has to wait to be in time with the burst it belongs to. */
  private beat(id: number, every: number, now: number): number {
    const f = this.p.game.fighters.find((q) => q.id === id);
    if (!f) return 0;
    const b = onBeat(this.beats.get(id), now, this.late, every - f.core.fireT, every);
    this.beats.set(id, b);
    return b.at - now;
  }
  /** After every step of the rules: things that only show as numbers there. */
  step(): void {
    const desk = this.live;
    if (!desk) return;
    const { game, seat } = this.p;
    for (const [id, r] of this.reloads) {
      const f = game.fighters.find((q) => q.id === id);
      const left = f?.core.reloadT ?? 0;
      // Somebody who throws, climbs or changes the weapon stops reloading.
      if (left <= 0) this.reloads.delete(id);
      else this.hands(f!, r, 1 - left / r.total);
    }
    const d = seat.drive;
    if (!d) return;
    const now = desk.ctx.currentTime;
    const v = Math.abs(speedOf(d));
    let hard = 0;
    d.wheels.forEach((w, i) => {
      if (w.load > 0) hard = Math.max(hard, (w.up - w.was) / DT);
      if (w.load > 0 && Math.abs(w.floor - this.floors[i]!) > 0.07 && v > 0.8 && now - this.blow > 0.09) {
        this.blow = now;
        this.inside('climb_kerb', -28 + 14 * Math.log10(clamp(v / 4, 0.4, 4)));
      }
      this.floors[i] = w.floor;
    });
    if (hard > 0.7 && now - this.blow > 0.16) {
      this.blow = now;
      this.inside('bump', -29 + 20 * Math.log10(clamp(hard / 0.7, 1, 4)));
    }
    if (seat.phase === 'seat' && d.hand > 0 !== this.hand > 0) this.inside('handbrake', d.hand > 0 ? -31 : -39, d.hand > 0 ? 1 : 1.22);
    this.hand = d.hand;
  }
  /** Something at the vehicle around the player. */
  private inside(name: string, db: number, rate = 1): void {
    this.voice(name, db, lerp(12000, 2600, this.shut), null, 0, 0.15, this.desk!.car, 0, 0, rate, name);
  }
  private reload(id: number, done: boolean): void {
    const f = this.p.game.fighters.find((q) => q.id === id);
    if (!f) return;
    const { core: c, kit } = f;
    if (done) {
      const r = this.reloads.get(id);
      if (r) this.hands(f, r, 1);
      this.reloads.delete(id);
    } else this.reloads.set(id, { total: c.reloadT, was: 0, empty: c.mode === 1 || c.ammo === 0, list: RELOAD[c.mode ? 'LAUNCHER' : kit.weapon] });
  }
  private hands(f: Fighter, r: Reloading, share: number): void {
    const own = f === this.p.me;
    const { x, y, z } = f.core;
    for (const { name, db } of handsBetween(r.list, r.was, share, r.empty))
      this.play({ name, db: db - (own ? 0 : 6), near: 1.5, fade: 1, at: own ? null : [x, y + 1.3, z], quiet: true, echo: 0.2, bare: 0.8, rate: 1, wait: 0, skip: 0, pan: -0.1, key: '' }, null);
    r.was = share;
  }

  private play(c: Cue, mine: 'door' | 'engine' | null): void {
    const desk = this.desk!;
    const { ear } = this;
    const { at } = c;
    const d = at ? Math.hypot(at[0] - ear.x, at[1] - ear.y, at[2] - ear.z) : 0;
    const wall = behind(at && !mine ? this.hidden(at, c.bare, d) : 0);
    const db = c.db + falloff(d, c.near, c.fade) + wall.db;
    const to = mine ? desk.car : at ? (c.quiet ? desk.worldQuiet : desk.world) : c.quiet ? desk.ownQuiet : desk.own;
    const cut = mine === 'engine' ? lerp(21000, 2800, this.shut) : mine ? 21000 : Math.min(dull(d), wall.cut);
    const [near, far] = c.far ? takes(c.far, d) : [1, 0];
    const wait = c.wait + delayOf(d);
    const echo = c.echo * (1 + Math.min(1, d / 60));
    if (near > 0.06) this.voice(c.name, db + 20 * Math.log10(near), cut, at, c.pan, echo, to, wait, c.skip, c.rate, c.key);
    if (far > 0.06) this.voice(c.far!, db + 20 * Math.log10(far), cut, at, c.pan, echo, to, wait, 0, c.rate, `${c.key} far`);
    // The louder it is, the deeper everything quiet sinks for a moment.
    if (!c.quiet && db > -24) desk.hush(Math.min(18, (db + 24) * 0.95), wait + (db > -11 ? 0.35 : 0.06), db > -11 ? 0.6 : 0.2);
  }

  private voice(name: string, db: number, cut: number, at: Cue['at'], pan: number, echo: number, to: AudioNode, wait: number, skip: number, rate: number, key: string): void {
    const { desk, voices, space, p: { bank, tier } } = this;
    if (db < FAINT) return;
    const { ctx } = desk!;
    const now = ctx.currentTime;
    if (!this.room(db, now)) return;
    const take = bank.pick(name);
    if (!take) return;
    const begin = now + wait;
    if (key) this.follow(key, begin);
    const r = rate * (1 + (Math.random() - 0.5) * 0.05);
    // What has no side comes from both sides at once, twice as strong as from one.
    const full = Math.min(4, gainOf(db - take.loud + (Math.random() - 0.5) * 1.4)) * (at || pan ? 1 : Math.SQRT1_2);
    const src = new AudioBufferSourceNode(ctx, { buffer: take.buffer, playbackRate: r });
    const gain = new GainNode(ctx, { gain: full });
    if (cut < 15000) src.connect(new BiquadFilterNode(ctx, { type: 'lowpass', frequency: cut, Q: 0.4 })).connect(gain);
    else src.connect(gain);
    const ends: AudioNode[] = [gain];
    if (at) {
      const spot = placer(ctx, tier > 0 && voices.length < (tier > 1 ? 26 : 12));
      put(spot, ...at);
      gain.connect(spot).connect(to);
      ends.push(spot);
    } else if (pan) {
      const side = new StereoPannerNode(ctx, { pan });
      gain.connect(side).connect(to);
      ends.push(side);
    } else gain.connect(to);
    if (echo > 0) {
      const send = new GainNode(ctx, { gain: echo });
      gain.connect(send).connect(desk!.echo);
      ends.push(send);
    }
    if (skip > 0) {
      gain.gain.setValueAtTime(0, now);
      gain.gain.setValueAtTime(0, begin);
      gain.gain.linearRampToValueAtTime(full, begin + 0.012);
    }
    // The tail of a shot was recorded in the open. In a room its walls answer instead.
    if (key.startsWith('shot') && !at && space!.inside > 0.4) gain.gain.setTargetAtTime(full * 0.25, begin + 0.12, 0.07);
    src.start(begin, take.start + skip, take.sec - skip);
    voices.push({ src, gain, ends, db, full, from: begin, to: begin + (take.sec - skip) / r + 0.05, key, after: 0 });
  }
  /** The next shot of a burst makes the tails of the ones before quieter, so that they do not pile up. An engine that catches ends the starter. */
  private follow(key: string, at: number): void {
    const engine = key.startsWith('engine');
    const most = key.startsWith('shot') ? 3 : key === 'impact' ? 7 : 2;
    for (const v of this.voices) {
      if (v.key !== key || v.to < at) continue;
      v.after++;
      if (engine || v.after > most) this.end(v, at, 0.05);
      else if (key.startsWith('shot')) v.gain.gain.setTargetAtTime(v.full * (v.after === 1 ? 0.5 : 0.2), at + 0.01, 0.03);
    }
  }
  private end(v: Voice, at: number, sec: number): void {
    v.gain.gain.setTargetAtTime(0, at, sec / 3);
    v.src.stop(at + sec * 1.5);
    v.to = Math.min(v.to, at + sec * 1.5);
  }
  /** A device plays only so many sounds at once. The quietest one makes room for a louder one. */
  private room(db: number, now: number): boolean {
    const { voices, p: { tier } } = this;
    if (voices.length < (tier > 1 ? 56 : tier > 0 ? 36 : 24)) return true;
    let low: Voice | null = null;
    let lowest = db;
    for (const v of voices) {
      const left = v.db - v.after * 8 - Math.max(0, now - v.from) * 18;
      if (left < lowest) {
        low = v;
        lowest = left;
      }
    }
    if (low) this.end(low, now, 0.02);
    return low !== null;
  }

  /** How much walls hide a place: 0 = in sight, 1 = there is no way round. Sound comes over a wall and round a corner, only weaker and duller. */
  private hidden(at: readonly [number, number, number], bare: number, d: number): number {
    const { ear } = this;
    // Whoever sits in a vehicle hears past its own body.
    const skip = this.p.seat.share > 0.3 ? 2.2 : 0;
    if (d < bare + skip + 0.5) return 0;
    const { coll } = this.p.game;
    const free = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, from: number, to: number): boolean => {
      const x = bx - ax;
      const y = by - ay;
      const z = bz - az;
      const l = Math.hypot(x, y, z);
      const m = l - from - to;
      return m <= 0 || coll.raycast(ax + (x / l) * from, ay + (y / l) * from, az + (z / l) * from, x / l, y / l, z / l, m) >= m - 1e-3;
    };
    const [x, y, z] = at;
    if (free(ear.x, ear.y, ear.z, x, y, z, skip, bare)) return 0;
    const flat = Math.max(0.1, Math.hypot(x - ear.x, z - ear.z));
    const up = Math.min(7, 1.6 + d * 0.22);
    const wide = clamp(d * 0.3, 1.5, 9);
    const sx = ((z - ear.z) / flat) * wide;
    const sz = (-(x - ear.x) / flat) * wide;
    for (const [ox, oy, oz] of [[0, up, 0], [sx, 0.5, sz], [-sx, 0.5, -sz]] as const) {
      const mx = (ear.x + x) / 2 + ox;
      const my = (ear.y + y) / 2 + oy;
      const mz = (ear.z + z) / 2 + oz;
      if (free(ear.x, ear.y, ear.z, mx, my, mz, skip, 0) && free(mx, my, mz, x, y, z, 0, bare)) return 0.45;
    }
    return 1;
  }
  /** The same for something that goes on. */
  private veil(key: string, at: readonly [number, number, number], bare: number, d: number, now: number): number {
    const h = this.hides.get(key);
    if (h && now - h.at < 0.22) return h.v;
    const v = this.hidden(at, bare, d);
    this.hides.set(key, { v, at: now });
    return v;
  }

  // ---------------------------------------------------------------- every picture
  /** After the camera has been put in its place. k: share of the last step that the picture shows. */
  update(dt: number, k: number, running: boolean, sky: { weather: Weather; rain: number }): void {
    const desk = this.live;
    if (!desk) return;
    const { game, me, seat, camera } = this.p;
    const space = this.space!;
    const { ear, voices } = this;
    const now = desk.ctx.currentTime;
    ear.copy(camera.position);
    AHEAD.set(0, 0, -1).applyQuaternion(camera.quaternion);
    ABOVE.set(0, 1, 0).applyQuaternion(camera.quaternion);
    this.turn(desk.ctx.listener);
    for (let i = voices.length - 1; i >= 0; i--) {
      if (voices[i]!.to >= now) continue;
      for (const n of voices[i]!.ends) n.disconnect();
      voices.splice(i, 1);
    }

    const { phase, t, share } = seat;
    this.shut = share * (1 - doorAt(phase, t));
    const seated = share > 0.3;
    const from = seated ? 2.2 : 0;
    space.probe((x, y, z, most) => from + game.coll.raycast(ear.x + x * from, ear.y + y * from, ear.z + z * from, x, y, z, most));
    space.update(dt, now, Math.atan2(-AHEAD.x, -AHEAD.z));

    // The blast itself is still heard, then the ears close.
    const hurt = me.alive ? Math.max(clamp(me.shock / 4.5, 0, 1), 0.9 * dazed(me)) : 0.8;
    this.deaf += (hurt - this.deaf) * (1 - Math.exp(-dt * (hurt > this.deaf ? 7 : 3)));
    desk.listen(this.shut, this.deaf);

    this.wanted.clear();
    this.weather(now, sky);
    if (running) {
      this.engines(now, dt, k);
      this.tyres(now, seat.drive);
      this.spots(now);
    }
    for (const [key, h] of this.hums) {
      if (this.wanted.has(key)) continue;
      h.stop(now, 0.4);
      this.hums.delete(key);
      this.hides.delete(key);
    }
  }
  private turn(l: AudioListener): void {
    const { ear } = this;
    if (l.positionX === undefined) {
      // Firefox only has the older way.
      l.setPosition(ear.x, ear.y, ear.z);
      l.setOrientation(AHEAD.x, AHEAD.y, AHEAD.z, ABOVE.x, ABOVE.y, ABOVE.z);
      return;
    }
    l.positionX.value = ear.x;
    l.positionY.value = ear.y;
    l.positionZ.value = ear.z;
    l.forwardX.value = AHEAD.x;
    l.forwardY.value = AHEAD.y;
    l.forwardZ.value = AHEAD.z;
    l.upX.value = ABOVE.x;
    l.upY.value = ABOVE.y;
    l.upZ.value = ABOVE.z;
  }

  /** Keeps a lasting sound going as long as it is asked for in every picture. */
  private hum(key: string, name: string, to: AudioNode, pan: number | null, db: number, now: number, rate = 1, cut = 21000, at: readonly [number, number, number] | null = null, sec = 0.05): void {
    let h = this.hums.get(key);
    if (!h) {
      const take = db > -62 ? this.p.bank.all.get(name) : undefined;
      if (!take) return;
      this.hums.set(key, (h = new Hum(this.desk!.ctx, take, to, pan, this.p.tier > 0)));
    }
    if (db > -72) this.wanted.add(key);
    h.set(now, db, rate, cut, at, sec);
  }
  private weather(now: number, { weather, rain }: { weather: Weather; rain: number }): void {
    const { air, car } = this.desk!;
    const roof = this.space!.inside;
    const wind = (weather === 'DUST' ? -40 : weather === 'RAIN' ? -46 : -53) - 9 * roof;
    const cut = 21000 * (1500 / 21000) ** roof;
    this.hum('wind left', 'wind', air, -0.7, wind, now, 0.94, cut, null, 0.6);
    this.hum('wind right', 'wind', air, 0.7, wind, now, 1.06, cut, null, 0.6);
    if (rain <= 0) return;
    const wet = 20 * Math.log10(rain);
    this.hum('rain left', 'rain', air, -0.75, -36 + wet - 8 * roof, now, 0.97, cut, null, 0.6);
    this.hum('rain right', 'rain', air, 0.75, -36 + wet - 8 * roof, now, 1.05, cut, null, 0.6);
    // Drops on the sheet metal above the head.
    if (this.shut > 0) this.hum('rain on the roof', 'rain', car, 0, -36 + wet + 20 * Math.log10(this.shut), now, 0.62, 2300, null, 0.2);
  }

  private engines(now: number, dt: number, k: number): void {
    const { game, me, seat, bank, tier } = this.p;
    const { ear, motors, desk } = this;
    for (const d of game.v.fleet.list) {
      const m = motors.get(d.id);
      if (d.engine !== 'RUN') {
        if (m) {
          m.motor.stop(now, 0.06);
          motors.delete(d.id);
        }
        continue;
      }
      const at = place(poseAt(d, k), 0, 0.95, -1.7);
      const far = Math.hypot(at[0] - ear.x, at[1] - ear.y, at[2] - ear.z);
      const mine = me.ride?.vehicle === d.id;
      const rpm = Math.max(500, (d.revs * 30) / Math.PI);
      let r = m;
      if (!r) {
        if (far > 140 || motors.size > 1 || !bank.all.has('on0')) continue;
        motors.set(d.id, (r = { motor: new Motor(desk!.ctx, bank, desk!.world, rpm, tier > 0), t: 0 }));
      }
      r.t += dt;
      // The recording of the moment when it catches goes over into the loops.
      const born = clamp((r.t - 0.35) / 0.65, 0, 1);
      const wall = behind(mine ? 0 : this.veil(`engine ${d.id}`, at, 2.8, far, now));
      const load = d.shift > 0 ? 0 : d.throttle;
      const db = engineDb(rpm, load) + falloff(far, 2.5, 0.95) + wall.db + 20 * Math.log10(Math.max(1e-3, Math.sin((born * Math.PI) / 2)));
      r.motor.set(now, rpm, load, db, mine ? this.shut : 0, mine && seat.share > 0.5 ? desk!.car : desk!.world, ...at, Math.min(9000, dull(far), wall.cut));
    }
  }
  /** Tyres and wind of the vehicle the player drives. */
  private tyres(now: number, d: Drive | null): void {
    if (!d || this.p.seat.share < 0.3) return;
    const { car } = this.desk!;
    const { shut } = this;
    const v = speedOf(d);
    const g = d.wheels[2].ground;
    const down = d.wheels.some((w) => w.load > 200);
    const { wet } = this.p.game;
    const roll = rolling(v, g, wet);
    const rate = 0.72 + Math.min(Math.abs(v), 45) / 42;
    const off = down ? 0 : -40;
    this.hum('road', 'road', car, 0, roll.road + off, now, rate, lerp(7000, 1100, shut));
    this.hum('loose', 'loose', car, 0, roll.loose + off, now, 0.8 + Math.min(Math.abs(v), 30) / 60, lerp(12000, 2600, shut));
    this.hum('gust', 'gust', car, 0, roll.gust, now, 0.8 + Math.min(Math.abs(v), 45) / 90, lerp(6000, 1800, shut));
    let slip = 0;
    for (const w of d.wheels) if (w.load > 300) slip = Math.max(slip, w.slide);
    const s = sliding(slip, g, wet);
    this.hum('squeal', 'squeal', car, 0, s.squeal, now, 0.9 + 0.02 * Math.min(slip, 10), lerp(16000, 3400, shut), null, 0.03);
    this.hum('plough', 'plough', car, 0, s.plough, now, 0.85 + 0.03 * Math.min(slip, 10), lerp(12000, 2600, shut), null, 0.04);
  }
  /** Fire and steam of vehicles, grenades that give off smoke, burning flares. */
  private spots(now: number): void {
    const { game } = this.p;
    const { ear, desk } = this;
    const one = (key: string, name: string, at: readonly [number, number, number], db: number, near: number, bare: number, rate: number): void => {
      const d = Math.hypot(at[0] - ear.x, at[1] - ear.y, at[2] - ear.z);
      const open = db + falloff(d, near, 1);
      if (open < -62) return;
      const wall = behind(this.veil(key, at, bare, d, now));
      this.hum(key, name, desk!.worldQuiet, null, open + wall.db, now, rate, Math.min(dull(d), wall.cut), at, 0.12);
    };
    for (const q of game.vehicles) {
      if (q.stage === STAGE.OK || q.stage === STAGE.BURNT) continue;
      const at = place(game.v.fleet.list[q.id]!.at, 0, 1.2, -1.7);
      if (q.stage === STAGE.FIRE) one(`fire ${q.id}`, 'fire', at, -24, 3, 2.8, 0.92);
      else one(`steam ${q.id}`, 'hiss', at, q.stage === STAGE.STEAM ? -38 : -42, 2, 2.8, 0.8);
    }
    // Only smoke grenades hiss, the dust of a broken wall does not.
    for (const c of game.clouds) if (c.r > 4 && c.t < 9) one(`smoke ${c.id}`, 'hiss', [c.x, c.y + 0.1, c.z], -33 - 14 * clamp((c.t - 5) / 4, 0, 1), 2.5, 0.4, 0.9);
    for (const f of game.flares) one(`flare ${f.id}`, 'hiss', [f.x, f.y, f.z], -38, 12, 0.3, 0.7);
  }
}
/** Share of a stun grenade that is still felt. */
const dazed = (f: Fighter): number => (f.stun > 0 ? clamp(f.stun / f.stunMax, 0, 1) : 0);
const AHEAD = new THREE.Vector3();
const ABOVE = new THREE.Vector3();
